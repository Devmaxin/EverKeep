// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

/// @title IVaultFactory
/// @notice External interface for Everkeep's one-vault-per-owner factory.
interface IVaultFactory {
    error ZeroTokenAddress();
    error InvalidTokenCode();
    error VaultAlreadyExists(address owner, address existingVault);
    error InvalidReserve();
    error InvalidSchedule();
    error TokenMismatchForBnbTestnet(address expected, address actual);

    event VaultCreated(address indexed owner, address indexed vault, uint256 indexed vaultIndex);

    function token() external view returns (address);
    function vaultOf(address owner) external view returns (address);
    function vaultCount() external view returns (uint256);
    function createVault(uint16 reserveBps, uint256 intervalDays, uint256 graceDays) external returns (address vault);
    function createDefaultVault() external returns (address vault);
}
