// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";

/// @notice Isolated POC-07 harness for EIP-712 check-in authorization, replay protection,
/// signature expiry, direct fallback, and deadline recalculation.
contract PocCheckInAuth is EIP712 {
    bytes32 public constant CHECK_IN_TYPEHASH =
        keccak256("CheckIn(address owner,address vault,uint256 nonce,uint256 expiry,bytes32 action)");
    bytes32 public constant ACTION_CHECK_IN = keccak256("CHECK_IN");

    address public immutable owner;
    uint256 public intervalSeconds;
    uint256 public graceSeconds;
    uint256 public lastCheckIn;
    uint256 public nonce;
    bool public executed;

    event CheckedIn(uint256 timestamp, uint256 deadline, bool viaRelayer);

    constructor(address owner_, uint256 intervalDays_, uint256 graceDays_)
        EIP712("EverkeepCheckInPOC", "1")
    {
        require(intervalDays_ >= 7 && intervalDays_ <= 90, "Invalid interval");
        require(graceDays_ >= 3 && graceDays_ <= 30, "Invalid grace");
        owner = owner_;
        intervalSeconds = intervalDays_ * 1 days;
        graceSeconds = graceDays_ * 1 days;
        lastCheckIn = block.timestamp;
    }

    function deadline() public view returns (uint256) {
        return lastCheckIn + intervalSeconds + graceSeconds;
    }

    function checkIn() external {
        require(msg.sender == owner, "Only owner");
        require(!executed, "Executed");
        lastCheckIn = block.timestamp;
        emit CheckedIn(block.timestamp, deadline(), false);
    }

    function checkInBySig(uint256 expiry, uint256 expectedNonce, bytes calldata signature) external {
        require(!executed, "Executed");
        require(block.timestamp <= expiry, "Signature expired");
        require(expectedNonce == nonce, "Invalid nonce");

        bytes32 structHash = keccak256(
            abi.encode(CHECK_IN_TYPEHASH, owner, address(this), expectedNonce, expiry, ACTION_CHECK_IN)
        );
        bytes32 digest = _hashTypedDataV4(structHash);
        address signer = ECDSA.recover(digest, signature);
        require(signer == owner, "Invalid signer");

        nonce += 1;
        lastCheckIn = block.timestamp;
        emit CheckedIn(block.timestamp, deadline(), true);
    }

    function markExecutedForTest() external {
        require(block.timestamp >= deadline(), "Not eligible");
        executed = true;
    }
}

/// @notice Isolated POC-08 harness proving one-instance-per-owner factory uniqueness.
contract PocMinimalChild {
    address public immutable owner;
    address public immutable factory;

    constructor(address owner_) {
        owner = owner_;
        factory = msg.sender;
    }
}

contract PocMinimalFactory {
    mapping(address => address) public instanceOf;

    event InstanceCreated(address indexed owner, address indexed instance);

    function createInstance() external returns (address instance) {
        require(instanceOf[msg.sender] == address(0), "Instance already exists");
        instance = address(new PocMinimalChild(msg.sender));
        instanceOf[msg.sender] = instance;
        emit InstanceCreated(msg.sender, instance);
    }
}
