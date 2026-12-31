// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, ebool, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {IERC7984Receiver} from "@openzeppelin/confidential-contracts/interfaces/IERC7984Receiver.sol";
import {EverkeepFhevmConfig} from "../config/EverkeepFhevmConfig.sol";

/// @notice Test-only adversarial mock attempting reentrant calls into FamilyVault's callback.
contract ReentrantCallbackToken is EverkeepFhevmConfig {
    bool public reenter;
    bool public reentrantCallFailed;

    function triggerReentrantDeposit(address vault, address from, uint64 amount) external {
        reenter = true;
        euint64 enc = FHE.asEuint64(amount);
        FHE.allowTransient(enc, vault);
        IERC7984Receiver(vault).onConfidentialTransferReceived(msg.sender, from, enc, "");
    }

    function confidentialBalanceOf(address) external pure returns (euint64) {
        return euint64.wrap(bytes32(0));
    }

    function confidentialTransfer(address to, euint64 amount) external returns (euint64) {
        if (reenter) {
            reenter = false;
            try IERC7984Receiver(msg.sender).onConfidentialTransferReceived(msg.sender, to, amount, "") returns (
                ebool
            ) {
                reentrantCallFailed = false;
            } catch {
                reentrantCallFailed = true;
            }
        }
        FHE.allowTransient(amount, msg.sender);
        return amount;
    }
}
