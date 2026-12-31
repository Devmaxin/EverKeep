import { expect } from "chai";
import { ethers } from "hardhat";

describe("POC-07..08: EIP-712 Check-in Authorization & Minimal Factory Uniqueness", function () {
  async function deployCheckIn() {
    const [owner, relayer, attacker] = await ethers.getSigners();
    const CheckIn = await ethers.getContractFactory("PocCheckInAuth");
    const checkIn = await CheckIn.deploy(owner.address, 14, 7);
    await checkIn.waitForDeployment();
    return { owner, relayer, attacker, checkIn };
  }

  it("POC-07: verifies EIP-712 relayed check-in, rejects replay/expired/wrong-signer, and supports direct fallback", async function () {
    const { owner, relayer, attacker, checkIn } = await deployCheckIn();
    const vaultAddr = await checkIn.getAddress();
    const network = await ethers.provider.getNetwork();

    const domain = {
      name: "EverkeepCheckInPOC",
      version: "1",
      chainId: network.chainId,
      verifyingContract: vaultAddr,
    };

    const types = {
      CheckIn: [
        { name: "owner", type: "address" },
        { name: "vault", type: "address" },
        { name: "nonce", type: "uint256" },
        { name: "expiry", type: "uint256" },
        { name: "action", type: "bytes32" },
      ],
    };

    const ACTION_CHECK_IN = ethers.keccak256(ethers.toUtf8Bytes("CHECK_IN"));
    const now = await ethers.provider.getBlock("latest").then((b) => b!.timestamp);
    const expiry = now + 3600;

    // Valid relayed check-in
    const value = {
      owner: owner.address,
      vault: vaultAddr,
      nonce: 0n,
      expiry,
      action: ACTION_CHECK_IN,
    };
    const sig = await owner.signTypedData(domain, types, value);
    await (await checkIn.connect(relayer).checkInBySig(expiry, 0n, sig)).wait();
    expect(await checkIn.nonce()).to.equal(1n);

    // Replay rejected (stale nonce)
    await expect(checkIn.connect(relayer).checkInBySig(expiry, 0n, sig)).to.be.revertedWith("Invalid nonce");

    // Wrong signer rejected
    const badSig = await attacker.signTypedData(domain, types, { ...value, nonce: 1n });
    await expect(checkIn.connect(relayer).checkInBySig(expiry, 1n, badSig)).to.be.revertedWith("Invalid signer");

    // Expired signature rejected
    const expiredTs = now - 10;
    const expiredSig = await owner.signTypedData(domain, types, { ...value, nonce: 1n, expiry: expiredTs });
    await expect(checkIn.connect(relayer).checkInBySig(expiredTs, 1n, expiredSig)).to.be.revertedWith(
      "Signature expired"
    );

    // Direct owner fallback works even after deadline (before execution)
    const oldDeadline = await checkIn.deadline();
    await ethers.provider.send("evm_increaseTime", [22 * 86400]);
    await ethers.provider.send("evm_mine", []);
    await (await checkIn.connect(owner).checkIn()).wait();
    expect(await checkIn.deadline()).to.be.greaterThan(oldDeadline);

    // After execution, check-in reverts
    await ethers.provider.send("evm_increaseTime", [22 * 86400]);
    await ethers.provider.send("evm_mine", []);
    await (await checkIn.markExecutedForTest()).wait();
    await expect(checkIn.connect(owner).checkIn()).to.be.revertedWith("Executed");
  });

  it("POC-08: minimal factory enforces one instance per owner", async function () {
    const [owner1, owner2] = await ethers.getSigners();
    const Factory = await ethers.getContractFactory("PocMinimalFactory");
    const factory = await Factory.deploy();
    await factory.waitForDeployment();

    await (await factory.connect(owner1).createInstance()).wait();
    const first = await factory.instanceOf(owner1.address);
    expect(first).to.not.equal(ethers.ZeroAddress);

    // Second creation by same owner reverts
    await expect(factory.connect(owner1).createInstance()).to.be.revertedWith("Instance already exists");
    expect(await factory.instanceOf(owner1.address)).to.equal(first);

    // Different owner succeeds
    await (await factory.connect(owner2).createInstance()).wait();
    const second = await factory.instanceOf(owner2.address);
    expect(second).to.not.equal(ethers.ZeroAddress);
    expect(second).to.not.equal(first);
  });
});
