// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {EverkeepFhevmConfigLib} from "./config/EverkeepFhevmConfig.sol";
import {IVaultFactory} from "./interfaces/IVaultFactory.sol";
import {FamilyVault} from "./FamilyVault.sol";

/// @title VaultFactory
/// @notice Non-upgradeable factory deploying exactly one dedicated {FamilyVault} per owner wallet.
/// @dev Enforces:
///      - `msg.sender` is always the immutable vault owner (cannot deploy on behalf of another wallet).
///      - At most one vault per owner (`vaultOf[msg.sender] == address(0)`).
///      - Chain ID 97 strictly requires the verified BNB Smart Chain Testnet cUSDCMock address.
///      - Zero admin key, zero upgradeability, zero asset custody.
contract VaultFactory is IVaultFactory {
    address public immutable token;
    mapping(address => address) public vaultOf;
    address[] private _allVaults;

    constructor(address token_) {
        if (token_ == address(0)) revert ZeroTokenAddress();
        if (token_.code.length == 0) revert InvalidTokenCode();
        if (
            block.chainid == EverkeepFhevmConfigLib.BNB_TESTNET_CHAIN_ID &&
            token_ != EverkeepFhevmConfigLib.BNB_TESTNET_CUSDC_MOCK
        ) {
            revert TokenMismatchForBnbTestnet(EverkeepFhevmConfigLib.BNB_TESTNET_CUSDC_MOCK, token_);
        }
        // Fail fast on unsupported chains (only 97 and 31337 permitted).
        EverkeepFhevmConfigLib.protocolIdFor(block.chainid);

        token = token_;
    }

    /// @notice Deploys a dedicated {FamilyVault} for `msg.sender` with default reserve (70%)
    ///         and default schedule (14-day interval, 7-day grace).
    function createDefaultVault() external returns (address vault) {
        return _createVault(msg.sender, 7000, 14, 7);
    }

    /// @notice Deploys a dedicated {FamilyVault} for `msg.sender` with custom validated settings.
    function createVault(
        uint16 reserveBps,
        uint256 intervalDays,
        uint256 graceDays
    ) external returns (address vault) {
        return _createVault(msg.sender, reserveBps, intervalDays, graceDays);
    }

    function _createVault(
        address vaultOwner,
        uint16 reserveBps,
        uint256 intervalDays,
        uint256 graceDays
    ) internal returns (address vault) {
        address existing = vaultOf[vaultOwner];
        if (existing != address(0)) revert VaultAlreadyExists(vaultOwner, existing);

        if (reserveBps < 1000 || reserveBps > 9000) revert InvalidReserve();
        if (intervalDays < 7 || intervalDays > 90 || graceDays < 3 || graceDays > 30) {
            revert InvalidSchedule();
        }

        FamilyVault deployed = new FamilyVault(token, vaultOwner, address(this), reserveBps, intervalDays, graceDays);
        vault = address(deployed);

        uint256 index = _allVaults.length;
        vaultOf[vaultOwner] = vault;
        _allVaults.push(vault);

        emit VaultCreated(vaultOwner, vault, index);
    }

    function vaultCount() external view returns (uint256) {
        return _allVaults.length;
    }

    function vaultAt(uint256 index) external view returns (address) {
        return _allVaults[index];
    }
}
