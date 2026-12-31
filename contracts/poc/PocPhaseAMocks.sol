// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {ERC7984} from "@openzeppelin/confidential-contracts/token/ERC7984/ERC7984.sol";
import {FHE, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {CoprocessorConfig} from "@fhevm/solidity/lib/Impl.sol";
import {EverkeepBnbFhevmConfig, EverkeepBnbConfigLib} from "./EverkeepBnbFhevmConfig.sol";

/// @notice LOCAL TEST-ONLY ERC-7984 token. Adds mint/burn and a configurable blocked receiver so
/// the harness can simulate a token-level transfer failure (e.g. an ACL deny-listed recipient) and an
/// encrypted balance deficit. Never deployed anywhere.
contract PocMockToken is ERC7984, EverkeepBnbFhevmConfig {
    error PocBlockedReceiver(address receiver);

    address public blockedReceiver;

    constructor() ERC7984("Mock cUSDC", "mcUSDC", "") {}

    function mintForTest(address to, uint64 amount) external {
        _mint(to, FHE.asEuint64(amount));
    }

    function burnForTest(address from, uint64 amount) external {
        _burn(from, FHE.asEuint64(amount));
    }

    function setBlockedReceiver(address receiver) external {
        blockedReceiver = receiver;
    }

    function _update(address from, address to, euint64 amount) internal override returns (euint64) {
        if (to != address(0) && to == blockedReceiver) revert PocBlockedReceiver(to);
        return super._update(from, to, amount);
    }
}

/// @notice Exposes the chain-resolved config for an arbitrary chain id so the chain-97 and
/// unsupported-chain branches can be tested locally without any live network or hre.fhevm call.
contract PocConfigProbe is EverkeepBnbFhevmConfig {
    function configFor(
        uint256 chainId
    ) external view returns (address acl, address executor, address kms, uint256 protocolId) {
        CoprocessorConfig memory c = EverkeepBnbConfigLib.coprocessorConfigFor(chainId);
        return (c.ACLAddress, c.CoprocessorAddress, c.KMSVerifierAddress, EverkeepBnbConfigLib.protocolIdFor(chainId));
    }
}
