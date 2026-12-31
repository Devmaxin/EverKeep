// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";
import {IERC7984Receiver} from "@openzeppelin/confidential-contracts/interfaces/IERC7984Receiver.sol";
import {FHE, ebool, euint16, euint32, euint64, euint128, externalEuint16, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {EverkeepBnbFhevmConfig} from "./EverkeepBnbFhevmConfig.sol";

/// @notice STAGE 0.75 PHASE A VALIDATION HARNESS. NOT the production FamilyVault and NOT a factory.
/// It only exists to exercise the architecture decisions under test (VAL-L01..L05):
///  - dual-mode FHEVM config, callback deposits, reserve split, available-only withdrawal
///  - direct-transfer reconciliation and total-balance sweep at succession
///  - two-step KMS-verified encrypted beneficiary proposal/confirmation
///  - EIP-712 check-in, pauses, permissionless succession with <=5 atomic confidential payouts
/// There is intentionally NO rescue/sweep/admin function.
contract PocSuccessionHarness is EverkeepBnbFhevmConfig, IERC7984Receiver, EIP712 {
    error NotOwner();
    error AlreadyExecuted();
    error DepositsPaused();
    error WithdrawalsPaused();
    error SuccessionPaused();
    error NotEligible();
    error NoBeneficiaries();
    error InvalidSchedule();
    error InvalidReserve();
    error InvalidBeneficiaries();
    error NoPendingProposal();
    error StaleProposal(uint64 expected, uint64 current);
    error InvalidAllocations();
    error UnauthorizedToken();
    error SignatureExpired();
    error InvalidNonce();
    error InvalidSigner();

    bytes32 public constant CHECK_IN_TYPEHASH =
        keccak256("CheckIn(address owner,address vault,uint256 nonce,uint256 expiry,bytes32 action)");
    bytes32 public constant ACTION_CHECK_IN = keccak256("CHECK_IN");

    struct Pending {
        bool exists;
        ebool validity;
        address[] addrs;
        euint16[] bps;
    }

    IERC7984 public immutable token;
    address public immutable owner;

    euint64 private _protected;
    euint64 private _available;
    uint16 public reserveBps;
    bool public depositsPaused;
    bool public withdrawalsPaused;
    bool public successionPaused;
    bool public executed;

    uint256 public intervalSeconds;
    uint256 public graceSeconds;
    uint256 public lastCheckIn;
    uint256 public nonce;

    address[] public beneficiaries;
    euint16[] private _bps;
    Pending private _pending;
    uint64 public proposalId;

    event CheckedIn(uint256 timestamp, uint256 deadline, bool viaRelayer);
    event DirectDepositsReconciled();
    event BeneficiariesProposed(uint64 indexed id);
    event BeneficiariesConfirmed(uint64 indexed id);
    event Executed(uint256 recipientCount);

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    constructor(
        address token_,
        address owner_,
        uint16 reserveBps_,
        uint256 intervalDays_,
        uint256 graceDays_
    ) EIP712("EverkeepPocVault", "1") {
        if (reserveBps_ < 1000 || reserveBps_ > 9000) revert InvalidReserve();
        if (intervalDays_ < 7 || intervalDays_ > 90 || graceDays_ < 3 || graceDays_ > 30) revert InvalidSchedule();
        token = IERC7984(token_);
        owner = owner_;
        reserveBps = reserveBps_;
        intervalSeconds = intervalDays_ * 1 days;
        graceSeconds = graceDays_ * 1 days;
        lastCheckIn = block.timestamp;
        _protected = FHE.asEuint64(0);
        _available = FHE.asEuint64(0);
        _grantBuckets();
    }

    // ------------------------------------------------------------------ settings
    function setDepositsPaused(bool v) external onlyOwner {
        depositsPaused = v;
    }

    function setWithdrawalsPaused(bool v) external onlyOwner {
        withdrawalsPaused = v;
    }

    function setSuccessionPaused(bool v) external onlyOwner {
        successionPaused = v;
    }

    function setReserveBps(uint16 v) external onlyOwner {
        if (executed) revert AlreadyExecuted();
        if (v < 1000 || v > 9000) revert InvalidReserve();
        reserveBps = v;
    }

    function setSchedule(uint256 intervalDays, uint256 graceDays) external onlyOwner {
        if (executed) revert AlreadyExecuted();
        if (intervalDays < 7 || intervalDays > 90 || graceDays < 3 || graceDays > 30) revert InvalidSchedule();
        intervalSeconds = intervalDays * 1 days;
        graceSeconds = graceDays * 1 days;
    }

    // ------------------------------------------------------------------ check-in
    function deadline() public view returns (uint256) {
        return lastCheckIn + intervalSeconds + graceSeconds;
    }

    function checkIn() external onlyOwner {
        if (executed) revert AlreadyExecuted();
        lastCheckIn = block.timestamp;
        emit CheckedIn(block.timestamp, deadline(), false);
    }

    function checkInBySig(uint256 expiry, uint256 expectedNonce, bytes calldata signature) external {
        if (executed) revert AlreadyExecuted();
        if (block.timestamp > expiry) revert SignatureExpired();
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

    // ------------------------------------------------------------------ funding / accounting
    function onConfidentialTransferReceived(
        address,
        address,
        euint64 amount,
        bytes calldata
    ) external returns (ebool) {
        if (msg.sender != address(token)) revert UnauthorizedToken();
        if (executed) revert AlreadyExecuted();
        if (depositsPaused) revert DepositsPaused();
        _credit(amount);
        ebool ok = FHE.asEbool(true);
        FHE.allowTransient(ok, address(token));
        return ok;
    }

    /// @dev Moves an encrypted amount into protected/available using the CURRENT reserveBps.
    function _credit(euint64 amount) internal {
        euint128 wide = FHE.asEuint128(amount);
        euint64 p = FHE.asEuint64(FHE.div(FHE.mul(wide, uint128(reserveBps)), 10000));
        euint64 a = FHE.sub(amount, p);
        _protected = FHE.add(_protected, p);
        _available = FHE.add(_available, a);
        _grantBuckets();
    }

    /// @notice Accounts for confidential tokens that reached the vault WITHOUT the receiver callback.
    /// surplus = max(0, tokenBalance - (protected + available)). A deficit never changes accounting.
    function reconcileDirectDeposits() external onlyOwner {
        if (executed) revert AlreadyExecuted();
        if (depositsPaused) revert DepositsPaused();
        euint64 actual = token.confidentialBalanceOf(address(this));
        if (!FHE.isInitialized(actual)) return;
        euint64 accounted = FHE.add(_protected, _available);
        ebool hasSurplus = FHE.ge(actual, accounted);
        euint64 surplus = FHE.select(hasSurplus, FHE.sub(actual, accounted), FHE.asEuint64(0));
        _credit(surplus);
        emit DirectDepositsReconciled();
    }

    function withdrawAvailable(externalEuint64 encAmount, bytes calldata inputProof) external onlyOwner {
        if (executed) revert AlreadyExecuted();
        if (withdrawalsPaused) revert WithdrawalsPaused();
        euint64 requested = FHE.fromExternal(encAmount, inputProof);
        ebool ok = FHE.le(requested, _available);
        euint64 amt = FHE.select(ok, requested, FHE.asEuint64(0));
        FHE.allowTransient(amt, address(token));
        // Debit accounting by what the token ACTUALLY moved, never by what was requested.
        euint64 sent = token.confidentialTransfer(owner, amt);
        _available = FHE.sub(_available, sent);
        _grantBuckets();
    }

    function _grantBuckets() internal {
        FHE.allowThis(_protected);
        FHE.allowThis(_available);
        FHE.allow(_protected, owner);
        FHE.allow(_available, owner);
    }

    // ------------------------------------------------------------------ beneficiaries (2-step)
    function proposeBeneficiaries(
        address[] calldata addrs,
        externalEuint16[] calldata encBps,
        bytes calldata inputProof
    ) external onlyOwner returns (uint64) {
        if (executed) revert AlreadyExecuted();
        uint256 n = addrs.length;
        if (n == 0 || n > 5 || n != encBps.length) revert InvalidBeneficiaries();

        delete _pending.addrs;
        delete _pending.bps;

        // euint32 accumulator: five uint16 values can never wrap (5 * 65535 < 2^32).
        euint32 sum = FHE.asEuint32(0);
        ebool allNonZero = FHE.asEbool(true);
        for (uint256 i = 0; i < n; i++) {
            if (addrs[i] == address(0)) revert InvalidBeneficiaries();
            for (uint256 j = 0; j < i; j++) {
                if (addrs[j] == addrs[i]) revert InvalidBeneficiaries();
            }
            _pending.addrs.push(addrs[i]);
            euint16 b = FHE.fromExternal(encBps[i], inputProof);
            FHE.allowThis(b);
            FHE.allow(b, owner);
            _pending.bps.push(b);
            sum = FHE.add(sum, FHE.asEuint32(b));
            allNonZero = FHE.and(allNonZero, FHE.gt(b, uint16(0)));
        }
        ebool valid = FHE.and(allNonZero, FHE.eq(sum, uint32(10000)));
        FHE.allowThis(valid);
        FHE.makePubliclyDecryptable(valid);
        _pending.validity = valid;
        _pending.exists = true;
        proposalId += 1;
        emit BeneficiariesProposed(proposalId);
        return proposalId;
    }

    function confirmBeneficiaries(
        uint64 expectedId,
        bytes calldata abiEncodedCleartexts,
        bytes calldata decryptionProof
    ) external onlyOwner {
        if (executed) revert AlreadyExecuted();
        if (!_pending.exists) revert NoPendingProposal();
        if (expectedId != proposalId) revert StaleProposal(expectedId, proposalId);

        // The handle is ALWAYS read from storage, never from calldata.
        bytes32[] memory handles = new bytes32[](1);
        handles[0] = ebool.unwrap(_pending.validity);
        FHE.checkSignatures(handles, abiEncodedCleartexts, decryptionProof);
        if (abiEncodedCleartexts.length != 32 || !abi.decode(abiEncodedCleartexts, (bool))) revert InvalidAllocations();

        delete beneficiaries;
        delete _bps;
        uint256 n = _pending.addrs.length;
        for (uint256 i = 0; i < n; i++) {
            beneficiaries.push(_pending.addrs[i]);
            _bps.push(_pending.bps[i]);
        }
        delete _pending.addrs;
        delete _pending.bps;
        _pending.exists = false;
        emit BeneficiariesConfirmed(expectedId);
    }

    // ------------------------------------------------------------------ succession
    function executeSuccession() external {
        if (executed) revert AlreadyExecuted();
        if (successionPaused) revert SuccessionPaused();
        if (block.timestamp < deadline()) revert NotEligible();
        uint256 n = beneficiaries.length;
        if (n == 0) revert NoBeneficiaries();
        executed = true;

        // Sweep the token's REAL balance (accounted + unreconciled direct transfers).
        euint64 total = token.confidentialBalanceOf(address(this));
        if (!FHE.isInitialized(total)) total = FHE.asEuint64(0);

        euint128 total128 = FHE.asEuint128(total);
        euint64[5] memory buf;
        euint64[5] memory shares;
        for (uint256 i = 0; i + 1 < n; i++) {
            shares[i] = FHE.asEuint64(FHE.div(FHE.mul(total128, FHE.asEuint128(_bps[i])), 10000));
            buf[i] = shares[i];
        }
        // Binary-tree summation keeps the sequential HCU depth low.
        uint256 len = n - 1;
        while (len > 1) {
            uint256 j;
            for (uint256 i = 0; i + 1 < len; i += 2) {
                buf[j++] = FHE.add(buf[i], buf[i + 1]);
            }
            if (len % 2 == 1) buf[j++] = buf[len - 1];
            len = j;
        }
        euint64 sumAll = len == 1 ? buf[0] : FHE.asEuint64(0);
        shares[n - 1] = FHE.sub(total, sumAll);

        for (uint256 i = 0; i < n; i++) {
            FHE.allowTransient(shares[i], address(token));
            token.confidentialTransfer(beneficiaries[i], shares[i]);
        }

        _protected = FHE.asEuint64(0);
        _available = FHE.asEuint64(0);
        _grantBuckets();
        emit Executed(n);
    }

    // ------------------------------------------------------------------ views
    function beneficiaryCount() external view returns (uint256) {
        return beneficiaries.length;
    }

    function pendingExists() external view returns (bool) {
        return _pending.exists;
    }

    function pendingValidityHandle() external view returns (ebool) {
        return _pending.validity;
    }

    function allocationHandle(uint256 i) external view returns (euint16) {
        return _bps[i];
    }

    function protectedHandle() external view returns (euint64) {
        return _protected;
    }

    function availableHandle() external view returns (euint64) {
        return _available;
    }
}
