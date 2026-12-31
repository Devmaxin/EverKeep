// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {CoprocessorConfig} from "@fhevm/solidity/lib/Impl.sol";
import {EverkeepFhevmConfig, EverkeepFhevmConfigLib} from "../config/EverkeepFhevmConfig.sol";

/// @notice Test-only probe directly exercising production {EverkeepFhevmConfigLib}.
contract ProductionConfigProbe is EverkeepFhevmConfig {
    function configFor(
        uint256 chainId
    ) external view returns (address acl, address executor, address kms, uint256 protocolId) {
        CoprocessorConfig memory cfg = EverkeepFhevmConfigLib.coprocessorConfigFor(chainId);
        return (
            cfg.ACLAddress,
            cfg.CoprocessorAddress,
            cfg.KMSVerifierAddress,
            EverkeepFhevmConfigLib.protocolIdFor(chainId)
        );
    }
}
