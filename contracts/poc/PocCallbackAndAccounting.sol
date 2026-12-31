// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";
import {IERC7984Receiver} from "@openzeppelin/confidential-contracts/interfaces/IERC7984Receiver.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {FHE, ebool, euint64, euint128, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";

/// @notice Isolated POC harness covering:
/// - POC-01: FHEVM types, encrypted input/output, ACLs
/// - POC-03: ERC-7984 callback acceptance, revert rollback, encrypted-false refund
/// - POC-04: euint128 reserve split accounting, future-only reserve updates, available-only withdrawal
contract PocCallbackAndAccounting is IERC7984Receiver, ZamaEthereumConfig {
    IERC7984 public immutable token;
    address public immutable owner;

    euint64 private _protectedBalance;
    euint64 private _availableBalance;
    uint16 public reserveBps;
    bool public depositsPaused;
    uint8 public rejectMode; // 0 = accept, 1 = revert, 2 = return encrypted false
    uint256 public callbackCount;

    event CallbackAccepted(uint256 count);
    event ReserveUpdated(uint16 reserveBps);

    constructor(address token_, address owner_, uint16 initialReserveBps_) {
        token = IERC7984(token_);
        owner = owner_;
        reserveBps = initialReserveBps_;
        _protectedBalance = FHE.asEuint64(0);
        _availableBalance = FHE.asEuint64(0);
        FHE.allowThis(_protectedBalance);
        FHE.allowThis(_availableBalance);
        FHE.allow(_protectedBalance, owner_);
        FHE.allow(_availableBalance, owner_);
    }

    function setRejectMode(uint8 mode) external {
        require(msg.sender == owner, "Only owner");
        rejectMode = mode;
    }

    function setDepositsPaused(bool paused) external {
        require(msg.sender == owner, "Only owner");
        depositsPaused = paused;
    }

    function setReserveBps(uint16 newReserveBps) external {
        require(msg.sender == owner, "Only owner");
        require(newReserveBps >= 1000 && newReserveBps <= 9000, "Out of bounds");
        reserveBps = newReserveBps;
        emit ReserveUpdated(newReserveBps);
    }

    function onConfidentialTransferReceived(
        address,
        address,
        euint64 amount,
        bytes calldata
    ) external override returns (ebool) {
        require(msg.sender == address(token), "Unauthorized token");

        if (depositsPaused || rejectMode == 1) {
            revert("Deposit rejected");
        }
        if (rejectMode == 2) {
            ebool nope = FHE.asEbool(false);
            FHE.allowTransient(nope, address(token));
            return nope;
        }

        // POC-04: euint128 intermediate math to prevent euint64 overflow on D * R
        euint128 widened = FHE.asEuint128(amount);
        euint128 protectedAdd128 = FHE.div(FHE.mul(widened, uint128(reserveBps)), 10000);
        euint64 protectedAdd = FHE.asEuint64(protectedAdd128);
        euint64 availableAdd = FHE.sub(amount, protectedAdd);

        _protectedBalance = FHE.add(_protectedBalance, protectedAdd);
        _availableBalance = FHE.add(_availableBalance, availableAdd);

        FHE.allowThis(_protectedBalance);
        FHE.allowThis(_availableBalance);
        FHE.allow(_protectedBalance, owner);
        FHE.allow(_availableBalance, owner);

        callbackCount += 1;
        emit CallbackAccepted(callbackCount);

        ebool ok = FHE.asEbool(true);
        FHE.allowTransient(ok, address(token));
        return ok;
    }

    /// @notice POC-04: Encrypted available-only withdrawal (clamps over-withdrawal to 0).
    function withdrawAvailable(externalEuint64 encAmount, bytes calldata inputProof) external {
        require(msg.sender == owner, "Only owner");
        euint64 requested = FHE.fromExternal(encAmount, inputProof);
        ebool canWithdraw = FHE.le(requested, _availableBalance);
        euint64 actual = FHE.select(canWithdraw, requested, FHE.asEuint64(0));

        _availableBalance = FHE.sub(_availableBalance, actual);
        FHE.allowThis(_availableBalance);
        FHE.allow(_availableBalance, owner);

        FHE.allowTransient(actual, address(token));
        token.confidentialTransfer(owner, actual);
    }

    function protectedBalanceHandle() external view returns (euint64) {
        return _protectedBalance;
    }

    function availableBalanceHandle() external view returns (euint64) {
        return _availableBalance;
    }
}
