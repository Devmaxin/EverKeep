// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {ERC7984} from "@openzeppelin/confidential-contracts/token/ERC7984/ERC7984.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {FHE, euint64} from "@fhevm/solidity/lib/FHE.sol";

/// @notice Minimal isolated ERC-7984 test token for local Hardhat FHEVM POCs ONLY.
/// NOT deployed to testnet and NOT part of the Everkeep product.
contract MockERC7984Token is ERC7984, ZamaEthereumConfig {
    constructor() ERC7984("Mock cUSDC", "mcUSDC", "") {}

    function mintForTest(address to, uint64 amount) external {
        _mint(to, FHE.asEuint64(amount));
    }
}
