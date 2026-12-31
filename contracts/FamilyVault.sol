// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";
import {IERC7984Receiver} from "@openzeppelin/confidential-contracts/interfaces/IERC7984Receiver.sol";
import {
    FHE,
    ebool,
    euint16,
    euint32,
    euint64,
    euint128,
    externalEuint16,
    externalEuint64
} from "@fhevm/solidity/lib/FHE.sol";
import {EverkeepFhevmConfig} from "./config/EverkeepFhevmConfig.sol";
import {IFamilyVault} from "./interfaces/IFamilyVault.sol";

/// @title FamilyVault
/// @notice Non-upgradeable confidential family financial-protection vault on BNB Smart Chain Testnet.
/// @dev Enforces:
///      - Immutable owner, factory, and ERC-7984 token (cUSDCMock on Chain 97).
///      - Explicit monotonic lifecycle: Created -> Active -> Executed (irreversible).
///      - Encrypted protected and available balance buckets with euint128 intermediate math.
///      - Reserve split (10%-90%, default 70%) applying only to future deposits / reconciliations.
///      - Owner withdrawals strictly capped by available balance (protected bucket unreachable).
///      - Two-step KMS-verified encrypted beneficiary allocations (1-5 unique nonzero addresses,
///        nonzero encrypted BPS summing to exactly 10,000 using euint32 to prevent uint16 wrap).
///      - Independent owner-controlled pause flags (deposits, withdrawals, succession).
///      - Direct and EIP-712 gas-sponsored check-ins with nonce replay protection & bounded expiry.
///      - Permissionless atomic succession execution with binary-tree summation & final-recipient
///        rounding remainder, sweeping the vault's actual token balance.
///      - Zero admin, operator rescue, sweep, or upgrade backdoors.
contract FamilyVault is EverkeepFhevmConfig, IERC7984Receiver, EIP712, ReentrancyGuard, IFamilyVault {
    // ---- Protocol Constants ----
    uint16 public constant DEFAULT_RESERVE_BPS = 7000;
    uint16 public constant MIN_RESERVE_BPS = 1000;
    uint16 public constant MAX_RESERVE_BPS = 9000;
    uint256 public constant BPS_DENOMINATOR = 10_000;

    uint256 public constant DEFAULT_INTERVAL_DAYS = 14;
    uint256 public constant MIN_INTERVAL_DAYS = 7;
    uint256 public constant MAX_INTERVAL_DAYS = 90;

    uint256 public constant DEFAULT_GRACE_DAYS = 7;
    uint256 public constant MIN_GRACE_DAYS = 3;
    uint256 public constant MAX_GRACE_DAYS = 30;

    uint256 public constant MAX_BENEFICIARIES = 5;
    uint256 public constant MAX_CHECK_IN_SIG_LIFETIME = 900;
    uint8 public constant CALLBACK_VERSION = 0x01;

    bytes32 public constant PAUSE_FLAG_DEPOSITS = keccak256("DEPOSITS");
    bytes32 public constant PAUSE_FLAG_WITHDRAWALS = keccak256("WITHDRAWALS");
    bytes32 public constant PAUSE_FLAG_SUCCESSION = keccak256("SUCCESSION");

    bytes32 public constant CHECK_IN_TYPEHASH =
        keccak256("CheckIn(address owner,address vault,uint256 nonce,uint256 expiry,bytes32 action)");
    bytes32 public constant ACTION_CHECK_IN = keccak256("CHECK_IN");

    struct PendingProposal {
        bool exists;
        ebool validity;
        address[] addrs;
        euint16[] bps;
    }

    // ---- Immutables ----
    IERC7984 public immutable token;
    address public immutable owner;
    address public immutable factory;

    // ---- Lifecycle & Pause State ----
    VaultStatus public status;
    bool public depositsPaused;
    bool public withdrawalsPaused;
    bool public successionPaused;

    // ---- Schedule & Reserve State ----
    uint16 public reserveBps;
    uint256 public intervalSeconds;
    uint256 public graceSeconds;
    uint256 public lastCheckIn;
    uint256 public nonce;

    // ---- Confidential Accounting Buckets (owner ACL only) ----
    euint64 private _protected;
    euint64 private _available;

    // ---- Beneficiary State (addresses public, allocations encrypted) ----
    address[] private _beneficiaries;
    euint16[] private _bps;
    PendingProposal private _pending;
    uint64 public proposalId;

    // ---- Modifiers ----
    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier notExecuted() {
        if (status == VaultStatus.Executed) revert AlreadyExecuted();
        _;
    }

    modifier onlyActive() {
        if (status == VaultStatus.Executed) revert AlreadyExecuted();
        if (status != VaultStatus.Active) revert NotActive();
        _;
    }

    constructor(
        address token_,
        address owner_,
        address factory_,
        uint16 reserveBps_,
        uint256 intervalDays_,
        uint256 graceDays_
    ) EIP712("EverkeepFamilyVault", "1") {
        if (token_ == address(0)) revert InvalidToken();
        if (owner_ == address(0)) revert InvalidOwner();
        if (factory_ == address(0)) revert InvalidFactory();
        if (reserveBps_ < MIN_RESERVE_BPS || reserveBps_ > MAX_RESERVE_BPS) revert InvalidReserve();
        if (
            intervalDays_ < MIN_INTERVAL_DAYS ||
            intervalDays_ > MAX_INTERVAL_DAYS ||
            graceDays_ < MIN_GRACE_DAYS ||
            graceDays_ > MAX_GRACE_DAYS
        ) revert InvalidSchedule();

        token = IERC7984(token_);
        owner = owner_;
        factory = factory_;
        status = VaultStatus.Created;
        reserveBps = reserveBps_;
        intervalSeconds = intervalDays_ * 1 days;
        graceSeconds = graceDays_ * 1 days;
        lastCheckIn = block.timestamp;

        _protected = FHE.asEuint64(0);
        _available = FHE.asEuint64(0);
        _grantBuckets();
    }

    // ------------------------------------------------------------------ lifecycle & settings

    /// @notice Activates the vault once at least one verified beneficiary set is confirmed.
    /// @dev Offchain email verification and wallet confirmation gates are enforced by the frontend/backend
    ///      before the owner submits this transaction.
    function activate() external onlyOwner {
        if (status == VaultStatus.Executed) revert AlreadyExecuted();
        if (status == VaultStatus.Active) revert AlreadyActive();
        if (_beneficiaries.length == 0) revert NoBeneficiaries();

        status = VaultStatus.Active;
        lastCheckIn = block.timestamp;
        emit VaultActivated(block.timestamp, deadline(), _beneficiaries.length);
    }

    function setDepositsPaused(bool paused) external onlyOwner notExecuted {
        depositsPaused = paused;
        emit PauseFlagUpdated(PAUSE_FLAG_DEPOSITS, paused);
    }

    function setWithdrawalsPaused(bool paused) external onlyOwner notExecuted {
        withdrawalsPaused = paused;
        emit PauseFlagUpdated(PAUSE_FLAG_WITHDRAWALS, paused);
    }

    function setSuccessionPaused(bool paused) external onlyOwner notExecuted {
        successionPaused = paused;
        emit PauseFlagUpdated(PAUSE_FLAG_SUCCESSION, paused);
    }

    /// @notice Updates reserve BPS for FUTURE deposits and reconciliations only.
    function setReserveBps(uint16 newReserveBps) external onlyOwner notExecuted {
        if (newReserveBps < MIN_RESERVE_BPS || newReserveBps > MAX_RESERVE_BPS) revert InvalidReserve();
        reserveBps = newReserveBps;
        emit ReserveUpdated(newReserveBps);
    }

    /// @notice Updates check-in interval and grace period.
    /// @dev Deadline is always recalculated from `lastCheckIn`, not from `block.timestamp`.
    function setSchedule(uint256 intervalDays, uint256 graceDays) external onlyOwner notExecuted {
        if (
            intervalDays < MIN_INTERVAL_DAYS ||
            intervalDays > MAX_INTERVAL_DAYS ||
            graceDays < MIN_GRACE_DAYS ||
            graceDays > MAX_GRACE_DAYS
        ) revert InvalidSchedule();
        intervalSeconds = intervalDays * 1 days;
        graceSeconds = graceDays * 1 days;
        emit ScheduleUpdated(intervalSeconds, graceSeconds, deadline());
    }

    // ------------------------------------------------------------------ check-in

    function deadline() public view returns (uint256) {
        return lastCheckIn + intervalSeconds + graceSeconds;
    }

    /// @notice Direct owner check-in fallback. Accepted while Active (including late before succession executes).
    function checkIn() external onlyOwner onlyActive {
        lastCheckIn = block.timestamp;
        emit CheckedIn(block.timestamp, deadline(), false);
    }

    /// @notice Gas-sponsored EIP-712 check-in executed by any relayer holding an owner signature.
    /// @dev Strictly scoped to ACTION_CHECK_IN; cannot alter settings, pauses, or funds.
    ///      Enforces `block.timestamp < expiry <= block.timestamp + MAX_CHECK_IN_SIG_LIFETIME`.
    function checkInBySig(uint256 expiry, uint256 expectedNonce, bytes calldata signature) external onlyActive {
        if (expiry <= block.timestamp) revert SignatureExpired();
        if (expiry > block.timestamp + MAX_CHECK_IN_SIG_LIFETIME) revert SignatureExpiryTooFar();
        if (expectedNonce != nonce) revert InvalidNonce();

        bytes32 structHash = keccak256(
            abi.encode(CHECK_IN_TYPEHASH, owner, address(this), expectedNonce, expiry, ACTION_CHECK_IN)
        );
        address signer = ECDSA.recover(_hashTypedDataV4(structHash), signature);
        if (signer != owner) revert InvalidSigner();

        nonce += 1;
        lastCheckIn = block.timestamp;
        emit CheckedIn(block.timestamp, deadline(), true);
    }

    // ------------------------------------------------------------------ funding & encrypted accounting

    /// @notice ERC-7984 receiver callback for confidentialTransferAndCall deposits.
    /// @dev Accepts empty `data` or single version byte `0x01`. Reverts on unauthorized token,
    ///      inactive/executed vault, paused deposits, or malformed callback payload so the transfer
    ///      rolls back atomically without relying on external refund semantics.
    function onConfidentialTransferReceived(
        address,
        address from,
        euint64 amount,
        bytes calldata data
    ) external nonReentrant onlyActive returns (ebool) {
        if (msg.sender != address(token)) revert UnauthorizedToken();
        if (depositsPaused) revert DepositsPaused();
        if (data.length > 0 && (data.length != 1 || data[0] != bytes1(CALLBACK_VERSION))) {
            revert InvalidCallbackData();
        }

        _credit(amount);
        emit DepositAccepted(from);

        ebool accepted = FHE.asEbool(true);
        FHE.allowTransient(accepted, address(token));
        return accepted;
    }

    /// @notice Accounts for confidential tokens that arrived via ordinary `confidentialTransfer`
    ///         (bypassing `onConfidentialTransferReceived`).
    /// @dev Computes `surplus = max(0, actual - (protected + available))` and splits it using the
    ///      current `reserveBps`. If an encrypted deficit exists (`actual < accounted`), accounting
    ///      is left completely untouched. Quarantined while deposits are paused.
    function reconcileDirectDeposits() external onlyOwner nonReentrant onlyActive {
        if (depositsPaused) revert DepositsPaused();

        euint64 actual = token.confidentialBalanceOf(address(this));
        if (!FHE.isInitialized(actual)) return;

        euint64 accounted = FHE.add(_protected, _available);
        ebool hasSurplus = FHE.ge(actual, accounted);
        euint64 surplus = FHE.select(hasSurplus, FHE.sub(actual, accounted), FHE.asEuint64(0));
        _credit(surplus);
    }

    /// @notice Withdraws up to the vault's encrypted available balance to the immutable owner.
    /// @dev Uses encrypted clamping (`requested <= _available ? requested : 0`) and debits only the
    ///      actual `sent` amount returned by `token.confidentialTransfer`. Protected funds are never reachable.
    function withdrawAvailable(
        externalEuint64 encAmount,
        bytes calldata inputProof
    ) external onlyOwner nonReentrant onlyActive {
        if (withdrawalsPaused) revert WithdrawalsPaused();

        euint64 requested = FHE.fromExternal(encAmount, inputProof);
        ebool canWithdraw = FHE.le(requested, _available);
        euint64 amountToSend = FHE.select(canWithdraw, requested, FHE.asEuint64(0));
        FHE.allowTransient(amountToSend, address(token));

        euint64 sent = token.confidentialTransfer(owner, amountToSend);
        _available = FHE.sub(_available, sent);
        _grantBuckets();

        emit AvailableWithdrawn(block.timestamp);
    }

    /// @dev Splits `amount` into protected/available using `euint128` widening to prevent overflow.
    ///      Conserves `protectedAdd + availableAdd == amount` with zero rounding dust.
    function _credit(euint64 amount) internal {
        euint128 wide = FHE.asEuint128(amount);
        euint64 protectedAdd = FHE.asEuint64(FHE.div(FHE.mul(wide, uint128(reserveBps)), uint128(BPS_DENOMINATOR)));
        euint64 availableAdd = FHE.sub(amount, protectedAdd);
        _protected = FHE.add(_protected, protectedAdd);
        _available = FHE.add(_available, availableAdd);
        _grantBuckets();
    }

    function _grantBuckets() internal {
        FHE.allowThis(_protected);
        FHE.allowThis(_available);
        FHE.allow(_protected, owner);
        FHE.allow(_available, owner);
    }

    // ------------------------------------------------------------------ beneficiaries (2-step KMS-verified)

    /// @notice Submits a candidate beneficiary set with encrypted basis-point allocations.
    /// @dev Does NOT modify the active beneficiary set until `confirmBeneficiaries` verifies a KMS
    ///      public decryption proof that all allocations are > 0 and sum to exactly 10,000 BPS.
    ///      Uses an `euint32` accumulator so five `uint16` values cannot wrap (`5 * 65535 < 2^32`).
    function proposeBeneficiaries(
        address[] calldata addrs,
        externalEuint16[] calldata encBps,
        bytes calldata inputProof
    ) external onlyOwner notExecuted returns (uint64) {
        uint256 n = addrs.length;
        if (n == 0 || n > MAX_BENEFICIARIES || n != encBps.length) revert InvalidBeneficiaries();

        delete _pending.addrs;
        delete _pending.bps;

        euint32 sum = FHE.asEuint32(0);
        ebool allNonZero = FHE.asEbool(true);

        for (uint256 i = 0; i < n; i++) {
            address beneficiary = addrs[i];
            if (beneficiary == address(0)) revert ZeroBeneficiary();
            for (uint256 j = 0; j < i; j++) {
                if (addrs[j] == beneficiary) revert DuplicateBeneficiary(beneficiary);
            }

            _pending.addrs.push(beneficiary);
            euint16 bps = FHE.fromExternal(encBps[i], inputProof);
            FHE.allowThis(bps);
            FHE.allow(bps, owner);
            _pending.bps.push(bps);

            sum = FHE.add(sum, FHE.asEuint32(bps));
            allNonZero = FHE.and(allNonZero, FHE.gt(bps, uint16(0)));
        }

        ebool valid = FHE.and(allNonZero, FHE.eq(sum, uint32(BPS_DENOMINATOR)));
        FHE.allowThis(valid);
        FHE.makePubliclyDecryptable(valid);

        _pending.validity = valid;
        _pending.exists = true;
        proposalId += 1;

        emit BeneficiariesProposed(proposalId, n);
        return proposalId;
    }

    /// @notice Activates the pending beneficiary proposal after KMS-verifying its 1-bit validity handle.
    /// @dev Always reads the validity handle from storage (`_pending.validity`), never from calldata,
    ///      to block cross-proposal proof reuse. Single-use: clears `_pending` upon confirmation.
    function confirmBeneficiaries(
        uint64 expectedProposalId,
        bytes calldata abiEncodedCleartexts,
        bytes calldata decryptionProof
    ) external onlyOwner notExecuted {
        if (!_pending.exists) revert NoPendingProposal();
        if (expectedProposalId != proposalId) revert StaleProposal(expectedProposalId, proposalId);

        bytes32[] memory handles = new bytes32[](1);
        handles[0] = ebool.unwrap(_pending.validity);
        FHE.checkSignatures(handles, abiEncodedCleartexts, decryptionProof);

        if (abiEncodedCleartexts.length != 32 || !abi.decode(abiEncodedCleartexts, (bool))) {
            revert InvalidAllocations();
        }

        delete _beneficiaries;
        delete _bps;
        uint256 n = _pending.addrs.length;
        address[] memory wallets = new address[](n);
        for (uint256 i = 0; i < n; i++) {
            wallets[i] = _pending.addrs[i];
            _beneficiaries.push(_pending.addrs[i]);
            _bps.push(_pending.bps[i]);
        }

        delete _pending.addrs;
        delete _pending.bps;
        _pending.exists = false;

        emit BeneficiariesConfirmed(expectedProposalId, n, wallets);
    }

    // ------------------------------------------------------------------ succession

    /// @notice Permissionlessly distributes 100% of the vault's confidential token balance once eligible.
    /// @dev Sweeps `token.confidentialBalanceOf(address(this))` directly so unreconciled direct deposits
    ///      are never stranded. Uses binary-tree share summation to stay well inside the 5M sequential
    ///      HCU depth cap on BNB Smart Chain Testnet. Final beneficiary receives any rounding remainder.
    ///      Reverting any transfer rolls back the entire transaction including `status = Executed`.
    function executeSuccession() external nonReentrant onlyActive {
        if (successionPaused) revert SuccessionPaused();
        if (block.timestamp < deadline()) revert NotEligible();

        uint256 n = _beneficiaries.length;
        if (n == 0) revert NoBeneficiaries();

        // Effects before interactions (rolls back atomically if any transfer reverts).
        status = VaultStatus.Executed;

        euint64 total = token.confidentialBalanceOf(address(this));
        if (!FHE.isInitialized(total)) {
            total = FHE.asEuint64(0);
        }

        euint128 total128 = FHE.asEuint128(total);
        euint64[5] memory buf;
        euint64[5] memory shares;

        for (uint256 i = 0; i + 1 < n; i++) {
            shares[i] = FHE.asEuint64(FHE.div(FHE.mul(total128, FHE.asEuint128(_bps[i])), uint128(BPS_DENOMINATOR)));
            buf[i] = shares[i];
        }

        // Binary-tree summation minimizes sequential HCU depth (depth 2 for 4 non-final shares).
        uint256 len = n - 1;
        while (len > 1) {
            uint256 j = 0;
            for (uint256 i = 0; i + 1 < len; i += 2) {
                buf[j++] = FHE.add(buf[i], buf[i + 1]);
            }
            if (len % 2 == 1) {
                buf[j++] = buf[len - 1];
            }
            len = j;
        }
        euint64 sumNonFinal = len == 1 ? buf[0] : FHE.asEuint64(0);
        shares[n - 1] = FHE.sub(total, sumNonFinal);

        // Zero accounting buckets before external transfers.
        _protected = FHE.asEuint64(0);
        _available = FHE.asEuint64(0);
        _grantBuckets();

        for (uint256 i = 0; i < n; i++) {
            FHE.allowTransient(shares[i], address(token));
            token.confidentialTransfer(_beneficiaries[i], shares[i]);
        }

        emit SuccessionExecuted(n, block.timestamp, msg.sender);
    }

    // ------------------------------------------------------------------ views

    function beneficiaryCount() external view returns (uint256) {
        return _beneficiaries.length;
    }

    function getBeneficiaries() external view returns (address[] memory) {
        return _beneficiaries;
    }

    function pendingExists() external view returns (bool) {
        return _pending.exists;
    }

    function pendingValidityHandle() external view returns (ebool) {
        return _pending.validity;
    }

    function allocationHandle(uint256 index) external view returns (euint16) {
        if (index >= _bps.length) revert InvalidBeneficiaryIndex(index);
        return _bps[index];
    }

    function protectedHandle() external view returns (euint64) {
        return _protected;
    }

    function availableHandle() external view returns (euint64) {
        return _available;
    }
}
