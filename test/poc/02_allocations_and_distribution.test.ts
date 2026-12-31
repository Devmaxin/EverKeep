import { expect } from "chai";
import { ethers, fhevm } from "hardhat";
import { FhevmType } from "@fhevm/hardhat-plugin";

describe("POC-05..06: Encrypted Allocation Validation & 5-Recipient Atomic Distribution", function () {
  beforeEach(function () {
    if (!fhevm.isMock) {
      this.skip();
    }
  });

  async function deployFixture() {
    const signers = await ethers.getSigners();
    const owner = signers[0];
    const beneficiaries = signers.slice(1, 6);

    const Token = await ethers.getContractFactory("MockERC7984Token");
    const token = await Token.deploy();
    await token.waitForDeployment();

    const Dist = await ethers.getContractFactory("PocAllocationAndDistribution");
    const dist = await Dist.deploy(await token.getAddress(), owner.address);
    await dist.waitForDeployment();

    return { owner, beneficiaries, token, dist };
  }

  it("POC-05: validates encrypted allocations (nonzero & sum == 10000) via single-bit public decryption", async function () {
    const { owner, beneficiaries, dist } = await deployFixture();
    const distAddr = await dist.getAddress();
    const addrs = beneficiaries.map((b) => b.address);

    // Valid: 2000 + 2000 + 2000 + 2000 + 2000 = 10000
    const encValid = await fhevm
      .createEncryptedInput(distAddr, owner.address)
      .add16(2000)
      .add16(2000)
      .add16(2000)
      .add16(2000)
      .add16(2000)
      .encrypt();

    const tx = await dist.connect(owner).setEncryptedAllocations(addrs, encValid.handles, encValid.inputProof);
    const receipt = await tx.wait();
    console.log("    [gas] setEncryptedAllocations (5 beneficiaries):", receipt?.gasUsed.toString());

    const validityHandle = await dist.lastValidityHandle();
    const isValidClear = await fhevm.publicDecryptEbool(validityHandle);
    expect(isValidClear).to.equal(true);

    // Invalid (zero allocation): 0 + 2500 + 2500 + 2500 + 2500 = 10000
    const encZero = await fhevm
      .createEncryptedInput(distAddr, owner.address)
      .add16(0)
      .add16(2500)
      .add16(2500)
      .add16(2500)
      .add16(2500)
      .encrypt();

    await (await dist.connect(owner).setEncryptedAllocations(addrs, encZero.handles, encZero.inputProof)).wait();
    expect(await fhevm.publicDecryptEbool(await dist.lastValidityHandle())).to.equal(false);

    // Invalid (sum != 10000): 2000 + 2000 + 2000 + 2000 + 1999 = 9999
    const encSum = await fhevm
      .createEncryptedInput(distAddr, owner.address)
      .add16(2000)
      .add16(2000)
      .add16(2000)
      .add16(2000)
      .add16(1999)
      .encrypt();

    await (await dist.connect(owner).setEncryptedAllocations(addrs, encSum.handles, encSum.inputProof)).wait();
    expect(await fhevm.publicDecryptEbool(await dist.lastValidityHandle())).to.equal(false);
  });

  it("POC-06: distributes atomically to 5 recipients with final-beneficiary rounding remainder (no dust)", async function () {
    const { owner, beneficiaries, token, dist } = await deployFixture();
    const tokenAddr = await token.getAddress();
    const distAddr = await dist.getAddress();
    const addrs = beneficiaries.map((b) => b.address);

    // Odd total amount to force rounding dust: 1_000_003 across [3333, 1667, 2000, 1500, 1500]
    const totalAmount = 1_000_003n;
    await (await token.mintForTest(distAddr, totalAmount)).wait();

    const encPool = await fhevm.createEncryptedInput(distAddr, owner.address).add64(totalAmount).encrypt();
    await (await dist.seedPool(encPool.handles[0], encPool.inputProof)).wait();

    const encAlloc = await fhevm
      .createEncryptedInput(distAddr, owner.address)
      .add16(3333)
      .add16(1667)
      .add16(2000)
      .add16(1500)
      .add16(1500)
      .encrypt();
    await (await dist.connect(owner).setEncryptedAllocations(addrs, encAlloc.handles, encAlloc.inputProof)).wait();

    const tx = await dist.distributeAtomic();
    const receipt = await tx.wait();
    console.log("    [gas] distributeAtomic (5 recipients):", receipt?.gasUsed.toString());

    const expected = [
      (totalAmount * 3333n) / 10000n,
      (totalAmount * 1667n) / 10000n,
      (totalAmount * 2000n) / 10000n,
      (totalAmount * 1500n) / 10000n,
      0n,
    ];
    expected[4] = totalAmount - (expected[0] + expected[1] + expected[2] + expected[3]);

    let sumReceived = 0n;
    for (let i = 0; i < 5; i++) {
      const balHandle = await token.confidentialBalanceOf(beneficiaries[i].address);
      const balClear = await fhevm.userDecryptEuint(FhevmType.euint64, balHandle, tokenAddr, beneficiaries[i]);
      expect(balClear).to.equal(expected[i]);
      sumReceived += balClear;
    }

    expect(sumReceived).to.equal(totalAmount);
    expect(await dist.distributed()).to.equal(true);
  });
});
