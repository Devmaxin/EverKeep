// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {ebool, euint16, euint64} from "@fhevm/solidity/lib/FHE.sol";

/// @title IFamilyVault
/// @notice External interface, lifecycle enum, custom errors, and privacy-safe events for Everkeep FamilyVault.
/// @dev Events MUST NEVER contain plaintext deposit/withdrawal/payout amounts, allocation BPS, or email addresses.
interface IFamilyVault {
    enum VaultStatus {
        Created,
        Active,
        Executed
    }

    // ---- Custom Errors ----
    error NotOwner();
    error InvalidOwner();
    error InvalidToken();
    error InvalidFactory();
    error AlreadyActive();
    error NotActive();
    error AlreadyExecuted();
    error DepositsPaused();
    error WithdrawalsPaused();
    error SuccessionPaused();
    error NotEligible();
    error NoBeneficiaries();
    error InvalidReserve();
    error InvalidSchedule();
    error InvalidBeneficiaries();
    error DuplicateBeneficiary(address beneficiary);
    error ZeroBeneficiary();
    error NoPendingProposal();
    error StaleProposal(uint64 expected, uint64 current);
    error InvalidAllocations();
    error UnauthorizedToken();
    error InvalidCallbackData();
    error SignatureExpired();
    error SignatureExpiryTooFar();
    error InvalidNonce();
    error InvalidSigner();
    error InvalidBeneficiaryIndex(uint256 index);

    // ---- Privacy-Safe Events (No amounts, no allocations, no emails) ----
    event VaultActivated(uint256 timestamp, uint256 deadline, uint256 beneficiaryCount);
    event DepositAccepted(address indexed from);
    event DirectDepositsReconciled(uint256 timestamp);
    event AvailableWithdrawn(uint256 timestamp);
    event ReserveUpdated(uint16 newReserveBps);
    event ScheduleUpdated(uint256 intervalSeconds, uint256 graceSeconds, uint256 newDeadline);
    event PauseFlagUpdated(bytes32 indexed flag, bool paused);
    event CheckedIn(uint256 timestamp, uint256 deadline, bool viaRelayer);
    event BeneficiariesProposed(uint64 indexed proposalId, uint256 count);
    event BeneficiariesConfirmed(uint64 indexed proposalId, uint256 count, address[] wallets);
    event SuccessionExecuted(uint256 recipientCount, uint256 timestamp, address indexed caller);

    // ---- Views ----
    function status() external view returns (VaultStatus);
    function owner() external view returns (address);
    function factory() external view returns (address);
    function deadline() external view returns (uint256);
    function beneficiaryCount() external view returns (uint256);
    function getBeneficiaries() external view returns (address[] memory);
    function pendingExists() external view returns (bool);
    function pendingValidityHandle() external view returns (ebool);
    function allocationHandle(uint256 index) external view returns (euint16);
    function protectedHandle() external view returns (euint64);
    function availableHandle() external view returns (euint64);
}
