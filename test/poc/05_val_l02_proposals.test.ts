import { expect } from "chai";
import { ethers, fhevm } from "hardhat";
import { FhevmType } from "@fhevm/hardhat-plugin";
import { setup, propose, kmsProof, proposeAndConfirm, BPS_SETS } from "./helpers";

describe("VAL-L02: two-step KMS-verified encrypted beneficiary proposal", function () {
  beforeEach(function () {
    if (!fhevm.isMock) this.skip();
  });

  const flipByte = (hex: string, index: number) => {
    const b = ethers.getBytes(hex);
    b[index] ^= 0xff;
    return ethers.hexlify(b);
  };

  it("valid allocations: proposal alone changes nothing; verified confirmation activates all five", async function () {
    const { owner, benes, vault } = await setup();
    const addrs = benes.map((b) => b.address);
    await (await propose(vault, owner, addrs, BPS_SETS[5])).wait();
    expect(await vault.beneficiaryCount()).to.equal(0n); // unverified proposal is inert
    expect(await vault.pendingExists()).to.equal(true);

    const p = await kmsProof(vault);
    expect(p.clearValues[await vault.pendingValidityHandle()]).to.equal(true);
    await (await vault.connect(owner).confirmBeneficiaries(1, p.abiEncodedClearValues, p.decryptionProof)).wait();

    expect(await vault.beneficiaryCount()).to.equal(5n);
    for (let i = 0; i < 5; i++) expect(await vault.beneficiaries(i)).to.equal(addrs[i]);
    expect(await vault.pendingExists()).to.equal(false);
  });

  it("invalid proof: corrupted signature / forged cleartext / empty proof all revert; active set untouched", async function () {
    const { owner, benes, vault } = await setup();
    const addrs = benes.map((b) => b.address);
    await proposeAndConfirm(vault, owner, addrs.slice(0, 2), BPS_SETS[2]); // active baseline
    await (await propose(vault, owner, addrs, BPS_SETS[5])).wait();
    const id = await vault.proposalId();
    const p = await kmsProof(vault);

    await expect(vault.connect(owner).confirmBeneficiaries(id, p.abiEncodedClearValues, flipByte(p.decryptionProof, 5))).to.be
      .reverted;
    await expect(vault.connect(owner).confirmBeneficiaries(id, p.abiEncodedClearValues, "0x")).to.be.reverted;
    const forged = ethers.zeroPadValue("0x00", 32); // claim "false" with a proof made for "true"
    await expect(vault.connect(owner).confirmBeneficiaries(id, forged, p.decryptionProof)).to.be.reverted;

    expect(await vault.beneficiaryCount()).to.equal(2n);
    expect(await vault.beneficiaries(0)).to.equal(addrs[0]);
    expect(await vault.pendingExists()).to.equal(true);
  });

  it("forging 'true' for an invalid allocation fails signature verification", async function () {
    const { owner, benes, vault } = await setup();
    await (await propose(vault, owner, benes.map((b) => b.address), [2000, 2000, 2000, 2000, 1999])).wait();
    const id = await vault.proposalId();
    const p = await kmsProof(vault);
    const forgedTrue = ethers.zeroPadValue("0x01", 32);
    await expect(vault.connect(owner).confirmBeneficiaries(id, forgedTrue, p.decryptionProof)).to.be.reverted;
    expect(await vault.beneficiaryCount()).to.equal(0n);
  });

  it("stale proposal id and cross-proposal proof reuse are rejected", async function () {
    const { owner, benes, vault } = await setup();
    const addrs = benes.map((b) => b.address);
    await (await propose(vault, owner, addrs, BPS_SETS[5])).wait();
    const proof1 = await kmsProof(vault);
    await (await propose(vault, owner, addrs, [5000, 5000, 0, 0, 0].slice(0, 5).map((x, i) => (i < 2 ? x : 0)))).wait();
    // second proposal is invalid (zeros) but is the current one
    expect(await vault.proposalId()).to.equal(2n);

    await expect(vault.connect(owner).confirmBeneficiaries(1, proof1.abiEncodedClearValues, proof1.decryptionProof))
      .to.be.revertedWithCustomError(vault, "StaleProposal")
      .withArgs(1, 2);
    // current id + proof generated for the OLD handle: the handle is read from storage, so the signature check fails
    await expect(vault.connect(owner).confirmBeneficiaries(2, proof1.abiEncodedClearValues, proof1.decryptionProof)).to.be
      .reverted;
    expect(await vault.beneficiaryCount()).to.equal(0n);
  });

  it("a consumed proposal cannot be replayed", async function () {
    const { owner, benes, vault } = await setup();
    await (await propose(vault, owner, benes.map((b) => b.address), BPS_SETS[5])).wait();
    const p = await kmsProof(vault);
    await (await vault.connect(owner).confirmBeneficiaries(1, p.abiEncodedClearValues, p.decryptionProof)).wait();
    await expect(
      vault.connect(owner).confirmBeneficiaries(1, p.abiEncodedClearValues, p.decryptionProof),
    ).to.be.revertedWithCustomError(vault, "NoPendingProposal");
  });

  const invalidCases: [string, number[]][] = [
    ["total 9999 (below)", [2000, 2000, 2000, 2000, 1999]],
    ["total 10001 (above)", [2000, 2000, 2000, 2000, 2001]],
    ["zero allocation (sum still 10000)", [0, 2500, 2500, 2500, 2500]],
    ["uint16 wrap attack: sum = 10000 + 65536", [15107, 15107, 15107, 15107, 15108]],
  ];
  for (const [name, bps] of invalidCases) {
    it(`invalid allocation rejected with a genuine KMS proof of 'false': ${name}`, async function () {
      const { owner, benes, vault } = await setup();
      const addrs = benes.map((b) => b.address);
      await proposeAndConfirm(vault, owner, addrs.slice(0, 2), BPS_SETS[2]); // active baseline
      await (await propose(vault, owner, addrs, bps)).wait();
      const id = await vault.proposalId();
      const p = await kmsProof(vault);
      expect(p.clearValues[await vault.pendingValidityHandle()]).to.equal(false);
      await expect(
        vault.connect(owner).confirmBeneficiaries(id, p.abiEncodedClearValues, p.decryptionProof),
      ).to.be.revertedWithCustomError(vault, "InvalidAllocations");
      // active beneficiaries are unchanged
      expect(await vault.beneficiaryCount()).to.equal(2n);
      expect(await vault.beneficiaries(0)).to.equal(addrs[0]);
      expect(await vault.beneficiaries(1)).to.equal(addrs[1]);
    });
  }

  it("maximum five beneficiaries; six, zero, duplicate and zero-address entries are rejected at proposal", async function () {
    const { owner, benes, vault } = await setup();
    const signers = await ethers.getSigners();
    const six = signers.slice(4, 10).map((s) => s.address);
    await expect(propose(vault, owner, six, [2000, 2000, 2000, 2000, 1000, 1000])).to.be.revertedWithCustomError(
      vault,
      "InvalidBeneficiaries",
    );
    await expect(propose(vault, owner, [], [])).to.be.revertedWithCustomError(vault, "InvalidBeneficiaries");
    const a = benes.map((b) => b.address);
    await expect(propose(vault, owner, [a[0], a[0]], [5000, 5000])).to.be.revertedWithCustomError(vault, "InvalidBeneficiaries");
    await expect(propose(vault, owner, [a[0], ethers.ZeroAddress], [5000, 5000])).to.be.revertedWithCustomError(
      vault,
      "InvalidBeneficiaries",
    );
    await proposeAndConfirm(vault, owner, a, BPS_SETS[5]);
    expect(await vault.beneficiaryCount()).to.equal(5n);
  });

  it("only the owner can propose or confirm", async function () {
    const { owner, attacker, benes, vault } = await setup();
    const encAtk = await fhevm
      .createEncryptedInput(await vault.getAddress(), attacker.address)
      .add16(2000).add16(2000).add16(2000).add16(2000).add16(2000)
      .encrypt();
    // Use staticCall to avoid @fhevm/hardhat-plugin@0.4.2 bug in FhevmProviderExtender._handleEthSendTransaction:114
    await expect(
      vault.connect(attacker).proposeBeneficiaries.staticCall(benes.map((b) => b.address), encAtk.handles, encAtk.inputProof),
    ).to.be.revertedWithCustomError(vault, "NotOwner");
    await (await propose(vault, owner, benes.map((b) => b.address), BPS_SETS[5])).wait();
    const p = await kmsProof(vault);
    await expect(
      vault.connect(attacker).confirmBeneficiaries.staticCall(1, p.abiEncodedClearValues, p.decryptionProof),
    ).to.be.revertedWithCustomError(vault, "NotOwner");
  });

  it("individual allocations stay private: not publicly decryptable and not decryptable by an outsider", async function () {
    const { owner, attacker, benes, vault } = await setup();
    await proposeAndConfirm(vault, owner, benes.map((b) => b.address), BPS_SETS[5]);
    const h = await vault.allocationHandle(0);
    await expect(fhevm.publicDecryptEuint(FhevmType.euint16, h)).to.be.rejected;
    await expect(fhevm.userDecryptEuint(FhevmType.euint16, h, await vault.getAddress(), attacker)).to.be.rejected;
    // owner (explicitly allowed) can decrypt their own configuration
    expect(await fhevm.userDecryptEuint(FhevmType.euint16, h, await vault.getAddress(), owner)).to.equal(3333n);
  });
});
