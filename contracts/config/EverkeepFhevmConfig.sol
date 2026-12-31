// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE} from "@fhevm/solidity/lib/FHE.sol";
import {CoprocessorConfig} from "@fhevm/solidity/lib/Impl.sol";
import {ZamaConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// @title EverkeepFhevmConfigLib
/// @notice Chain-resolved Zama FHEVM host configuration for Everkeep.
/// @dev Strictly permits:
///      - Chain ID 97    (BNB Smart Chain Testnet — verified Zama host deployments)
///      - Chain ID 31337 (Local Hardhat FHEVM mock — delegates to ZamaConfig for fhevmTemp remap)
///      All other chains (including any mainnet) revert with {UnsupportedChainId}.
library EverkeepFhevmConfigLib {
    error UnsupportedChainId(uint256 chainId);

    /// @notice Verified BNB Smart Chain Testnet Zama host contract addresses.
    /// @dev Cross-checked against Zama official protocol-registry and live Chain 97 RPC.
    address internal constant BNB_TESTNET_ACL = 0x9Adac873Ae2f737AF011f0778305Cff0B220ac36;
    address internal constant BNB_TESTNET_EXECUTOR = 0x24f6bBCd97E2FE90E43cb9C32B89A9828d8Ece08;
    address internal constant BNB_TESTNET_KMS_VERIFIER = 0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB;
    uint256 internal constant BNB_TESTNET_PROTOCOL_ID = 10001;

    /// @notice Verified BNB Smart Chain Testnet confidential token address (cUSDCMock ERC-1967 proxy).
    address internal constant BNB_TESTNET_CUSDC_MOCK = 0xbD875FBC6048461f703691793049Da082CeF9e78;

    uint256 internal constant BNB_TESTNET_CHAIN_ID = 97;
    uint256 internal constant LOCAL_HARDHAT_CHAIN_ID = 31337;

    function coprocessorConfigFor(uint256 chainId) internal view returns (CoprocessorConfig memory) {
        if (chainId == BNB_TESTNET_CHAIN_ID) {
            return
                CoprocessorConfig({
                    ACLAddress: BNB_TESTNET_ACL,
                    CoprocessorAddress: BNB_TESTNET_EXECUTOR,
                    KMSVerifierAddress: BNB_TESTNET_KMS_VERIFIER
                });
        }
        if (chainId == LOCAL_HARDHAT_CHAIN_ID) {
            return ZamaConfig.getEthereumCoprocessorConfig();
        }
        revert UnsupportedChainId(chainId);
    }

    function protocolIdFor(uint256 chainId) internal view returns (uint256) {
        if (chainId == BNB_TESTNET_CHAIN_ID) {
            return BNB_TESTNET_PROTOCOL_ID;
        }
        if (chainId == LOCAL_HARDHAT_CHAIN_ID) {
            return ZamaConfig.getConfidentialProtocolId();
        }
        revert UnsupportedChainId(chainId);
    }
}

/// @title EverkeepFhevmConfig
/// @notice Base contract configuring Zama FHEVM coprocessor hosts for Chain ID 97 and 31337 only.
abstract contract EverkeepFhevmConfig {
    constructor() {
        FHE.setCoprocessor(EverkeepFhevmConfigLib.coprocessorConfigFor(block.chainid));
    }

    /// @notice Returns the confidential protocol ID for the active chain.
    function confidentialProtocolId() public view returns (uint256) {
        return EverkeepFhevmConfigLib.protocolIdFor(block.chainid);
    }
}
