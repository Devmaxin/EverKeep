// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE} from "@fhevm/solidity/lib/FHE.sol";
import {CoprocessorConfig} from "@fhevm/solidity/lib/Impl.sol";
import {ZamaConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// @notice Stage 0.75 POC: chain-resolved FHEVM configuration.
/// - 97    : BNB Smart Chain Testnet, host addresses from the official Zama protocol registry
///           (cross-checked against live RPC cross-references in STAGE_0_75_ARCHITECTURAL_FINDINGS.md).
/// - 31337 : local Hardhat FHEVM mock (delegates to ZamaConfig so the plugin's fhevmTemp remap still applies).
/// - other : revert.
library EverkeepBnbConfigLib {
    error UnsupportedChainId(uint256 chainId);

    address internal constant BNB_TESTNET_ACL = 0x9Adac873Ae2f737AF011f0778305Cff0B220ac36;
    address internal constant BNB_TESTNET_EXECUTOR = 0x24f6bBCd97E2FE90E43cb9C32B89A9828d8Ece08;
    address internal constant BNB_TESTNET_KMS_VERIFIER = 0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB;
    uint256 internal constant BNB_TESTNET_PROTOCOL_ID = 10001;

    function coprocessorConfigFor(uint256 chainId) internal view returns (CoprocessorConfig memory) {
        if (chainId == 97) {
            return
                CoprocessorConfig({
                    ACLAddress: BNB_TESTNET_ACL,
                    CoprocessorAddress: BNB_TESTNET_EXECUTOR,
                    KMSVerifierAddress: BNB_TESTNET_KMS_VERIFIER
                });
        }
        if (chainId == 31337) {
            return ZamaConfig.getEthereumCoprocessorConfig();
        }
        revert UnsupportedChainId(chainId);
    }

    function protocolIdFor(uint256 chainId) internal view returns (uint256) {
        if (chainId == 97) return BNB_TESTNET_PROTOCOL_ID;
        if (chainId == 31337) return ZamaConfig.getConfidentialProtocolId();
        revert UnsupportedChainId(chainId);
    }
}

abstract contract EverkeepBnbFhevmConfig {
    constructor() {
        FHE.setCoprocessor(EverkeepBnbConfigLib.coprocessorConfigFor(block.chainid));
    }

    function confidentialProtocolId() public view returns (uint256) {
        return EverkeepBnbConfigLib.protocolIdFor(block.chainid);
    }
}
