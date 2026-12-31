// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {FHE, ebool, euint16, euint64, euint128, externalEuint16, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";

/// @notice Isolated POC harness covering:
/// - POC-05: Encrypted beneficiary allocation validation (all > 0 && sum == 10000)
///           using single-bit public decryptability while individual BPS stay encrypted.
/// - POC-06: Atomic multi-recipient confidential distribution (up to 5 recipients)
///           with remainder assigned to final recipient to avoid rounding dust.
contract PocAllocationAndDistribution is ZamaEthereumConfig {
    IERC7984 public immutable token;
    address public immutable owner;

    address[] public recipients;
    euint16[] private _allocationsBps;
    ebool private _lastValidityHandle;
    euint64 private _totalPool;
    bool public distributed;

    event ValidityHandleComputed(bytes32 handle);
    event Distributed(uint256 recipientCount);

    constructor(address token_, address owner_) {
        token = IERC7984(token_);
        owner = owner_;
        _totalPool = FHE.asEuint64(0);
        FHE.allowThis(_totalPool);
    }

    function seedPool(externalEuint64 encAmount, bytes calldata inputProof) external {
        euint64 amount = FHE.fromExternal(encAmount, inputProof);
        _totalPool = FHE.add(_totalPool, amount);
        FHE.allowThis(_totalPool);
        FHE.allow(_totalPool, owner);
    }

    /// @notice Stores encrypted allocations and marks ONLY the single-bit validity flag publicly decryptable.
    function setEncryptedAllocations(
        address[] calldata addrs,
        externalEuint16[] calldata encBps,
        bytes calldata inputProof
    ) external returns (ebool) {
        require(msg.sender == owner, "Only owner");
        require(addrs.length >= 1 && addrs.length <= 5, "Count 1..5");
        require(addrs.length == encBps.length, "Length mismatch");

        delete recipients;
        delete _allocationsBps;

        euint16 sum = FHE.asEuint16(0);
        ebool allNonZero = FHE.asEbool(true);

        for (uint256 i = 0; i < addrs.length; i++) {
            recipients.push(addrs[i]);
            euint16 bps = FHE.fromExternal(encBps[i], inputProof);
            FHE.allowThis(bps);
            FHE.allow(bps, owner);
            _allocationsBps.push(bps);

            sum = FHE.add(sum, bps);
            allNonZero = FHE.and(allNonZero, FHE.gt(bps, uint16(0)));
        }

        ebool validSum = FHE.eq(sum, uint16(10000));
        ebool isValid = FHE.and(allNonZero, validSum);
        FHE.allowThis(isValid);
        FHE.makePubliclyDecryptable(isValid);
        _lastValidityHandle = isValid;

        emit ValidityHandleComputed(ebool.unwrap(isValid));
        return isValid;
    }

    /// @notice Verifies KMS proof for the single validity bit without exposing individual BPS.
    function verifyValidityProof(
        bytes memory abiEncodedCleartexts,
        bytes memory decryptionProof
    ) external returns (bool) {
        bytes32[] memory handles = new bytes32[](1);
        handles[0] = ebool.unwrap(_lastValidityHandle);
        FHE.checkSignatures(handles, abiEncodedCleartexts, decryptionProof);
        return abi.decode(abiEncodedCleartexts, (bool));
    }

    function getAllocationHandle(uint256 index) external view returns (euint16) {
        return _allocationsBps[index];
    }

    function lastValidityHandle() external view returns (ebool) {
        return _lastValidityHandle;
    }

    /// @notice Atomic distribution to up to 5 recipients; final recipient receives exact remainder.
    function distributeAtomic() external {
        require(!distributed, "Already distributed");
        require(recipients.length >= 1 && recipients.length <= 5, "Invalid count");

        distributed = true;
        euint64 total = _totalPool;
        euint64 distributedSoFar = FHE.asEuint64(0);
        euint128 total128 = FHE.asEuint128(total);

        for (uint256 i = 0; i < recipients.length; i++) {
            euint64 share;
            if (i == recipients.length - 1) {
                share = FHE.sub(total, distributedSoFar);
            } else {
                euint128 share128 = FHE.div(
                    FHE.mul(total128, FHE.asEuint128(_allocationsBps[i])),
                    10000
                );
                share = FHE.asEuint64(share128);
                distributedSoFar = FHE.add(distributedSoFar, share);
            }

            FHE.allowTransient(share, address(token));
            token.confidentialTransfer(recipients[i], share);
        }

        _totalPool = FHE.asEuint64(0);
        FHE.allowThis(_totalPool);
        emit Distributed(recipients.length);
    }
}
