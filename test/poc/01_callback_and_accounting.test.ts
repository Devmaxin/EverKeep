import { expect } from "chai";
import { ethers, fhevm } from "hardhat";
import { FhevmType } from "@fhevm/hardhat-plugin";

describe("POC-01..04: FHEVM Environment, ERC-7984 Callback & Encrypted Accounting", function () {
  beforeEach(function () {
    if (!fhevm.isMock) {
      this.skip();
    }
  });

  async function deployFixture(reserveBps = 7000) {
    const [owner, other] = await ethers.getSigners();
    const Token = await ethers.getContractFactory("MockERC7984Token");
    const token = await Token.deploy();
    await token.waitForDeployment();

    const Harness = await ethers.getContractFactory("PocCallbackAndAccounting");
    const harness = await Harness.deploy(await token.getAddress(), owner.address, reserveBps);
    await harness.waitForDeployment();

    return { owner, other, token, harness };
  }

  it("POC-01/03/04: accepts confidentialTransferAndCall, splits deposit with euint128 math, and grants owner ACL", async function () {
    const { owner, other, token, harness } = await deployFixture(7000);
    const depositAmount = 1_000_000n; // 1.000000 (6 decimals)

    await (await token.mintForTest(owner.address, depositAmount)).wait();

    const harnessAddr = await harness.getAddress();
    const encInput = await fhevm
      .createEncryptedInput(await token.getAddress(), owner.address)
      .add64(depositAmount)
      .encrypt();

    const tx = await token
      .connect(owner)
      ["confidentialTransferAndCall(address,bytes32,bytes,bytes)"](
        harnessAddr,
        encInput.handles[0],
        encInput.inputProof,
        "0x"
      );
    const receipt = await tx.wait();
    console.log("    [gas] callback deposit + euint128 split:", receipt?.gasUsed.toString());

    expect(await harness.callbackCount()).to.equal(1n);

    const protHandle = await harness.protectedBalanceHandle();
    const availHandle = await harness.availableBalanceHandle();

    const protClear = await fhevm.userDecryptEuint(FhevmType.euint64, protHandle, harnessAddr, owner);
    const availClear = await fhevm.userDecryptEuint(FhevmType.euint64, availHandle, harnessAddr, owner);

    expect(protClear).to.equal(700_000n);
    expect(availClear).to.equal(300_000n);
    expect(protClear + availClear).to.equal(depositAmount);

    // Unauthorized account cannot decrypt owner's protected balance handle
    let unauthFailed = false;
    try {
      await fhevm.userDecryptEuint(FhevmType.euint64, protHandle, harnessAddr, other);
    } catch {
      unauthFailed = true;
    }
    expect(unauthFailed).to.equal(true);
  });

  it("POC-03: revert in callback rolls back atomically; encrypted false triggers refund", async function () {
    const { owner, token, harness } = await deployFixture(7000);
    const tokenAddr = await token.getAddress();
    const harnessAddr = await harness.getAddress();
    const amount = 500_000n;

    await (await token.mintForTest(owner.address, amount)).wait();

    // Case A: pause / revert mode
    await (await harness.setDepositsPaused(true)).wait();
    const enc1 = await fhevm.createEncryptedInput(tokenAddr, owner.address).add64(amount).encrypt();
    await expect(
      token.connect(owner)["confidentialTransferAndCall(address,bytes32,bytes,bytes)"](
        harnessAddr,
        enc1.handles[0],
        enc1.inputProof,
        "0x"
      )
    ).to.be.revertedWith("Deposit rejected");
    expect(await harness.callbackCount()).to.equal(0n);

    // Case B: return encrypted false -> best-effort refund
    await (await harness.setDepositsPaused(false)).wait();
    await (await harness.setRejectMode(2)).wait();
    const enc2 = await fhevm.createEncryptedInput(tokenAddr, owner.address).add64(amount).encrypt();
    await (
      await token.connect(owner)["confidentialTransferAndCall(address,bytes32,bytes,bytes)"](
        harnessAddr,
        enc2.handles[0],
        enc2.inputProof,
        "0x"
      )
    ).wait();

    expect(await harness.callbackCount()).to.equal(0n);
    const ownerBalHandle = await token.confidentialBalanceOf(owner.address);
    const ownerBal = await fhevm.userDecryptEuint(FhevmType.euint64, ownerBalHandle, tokenAddr, owner);
    expect(ownerBal).to.equal(amount);
  });

  it("POC-03: ordinary confidentialTransfer bypasses receiver callback even when paused", async function () {
    const { owner, token, harness } = await deployFixture(7000);
    const tokenAddr = await token.getAddress();
    const harnessAddr = await harness.getAddress();
    const amount = 250_000n;

    await (await token.mintForTest(owner.address, amount)).wait();
    await (await harness.setDepositsPaused(true)).wait();

    const enc = await fhevm.createEncryptedInput(tokenAddr, owner.address).add64(amount).encrypt();
    await (
      await token.connect(owner)["confidentialTransfer(address,bytes32,bytes)"](
        harnessAddr,
        enc.handles[0],
        enc.inputProof
      )
    ).wait();

    // Callback did NOT execute even though tokens moved to harness
    expect(await harness.callbackCount()).to.equal(0n);
    const protClear = await fhevm.userDecryptEuint(
      FhevmType.euint64,
      await harness.protectedBalanceHandle(),
      harnessAddr,
      owner
    );
    expect(protClear).to.equal(0n);
  });

  it("POC-04: future-only reserve updates, large euint64 non-overflow, and available-only withdrawal", async function () {
    const { owner, token, harness } = await deployFixture(7000);
    const tokenAddr = await token.getAddress();
    const harnessAddr = await harness.getAddress();

    // Large deposit that would overflow euint64 when multiplied by 7000: 10^16 > 2^64 / 7000
    const largeDeposit = 10_000_000_000_000_000n;
    await (await token.mintForTest(owner.address, largeDeposit)).wait();

    const enc1 = await fhevm.createEncryptedInput(tokenAddr, owner.address).add64(largeDeposit).encrypt();
    await (
      await token.connect(owner)["confidentialTransferAndCall(address,bytes32,bytes,bytes)"](
        harnessAddr,
        enc1.handles[0],
        enc1.inputProof,
        "0x"
      )
    ).wait();

    // Update reserve to 50% — must affect ONLY future deposits
    await (await harness.setReserveBps(5000)).wait();
    const secondDeposit = 1_000_000n;
    await (await token.mintForTest(owner.address, secondDeposit)).wait();
    const enc2 = await fhevm.createEncryptedInput(tokenAddr, owner.address).add64(secondDeposit).encrypt();
    await (
      await token.connect(owner)["confidentialTransferAndCall(address,bytes32,bytes,bytes)"](
        harnessAddr,
        enc2.handles[0],
        enc2.inputProof,
        "0x"
      )
    ).wait();

    const expectedProt = 7_000_000_000_000_000n + 500_000n;
    const expectedAvail = 3_000_000_000_000_000n + 500_000n;

    expect(
      await fhevm.userDecryptEuint(FhevmType.euint64, await harness.protectedBalanceHandle(), harnessAddr, owner)
    ).to.equal(expectedProt);
    expect(
      await fhevm.userDecryptEuint(FhevmType.euint64, await harness.availableBalanceHandle(), harnessAddr, owner)
    ).to.equal(expectedAvail);

    // Attempt over-withdrawal (should clamp to 0 and leave protected + available intact)
    const encOver = await fhevm
      .createEncryptedInput(harnessAddr, owner.address)
      .add64(expectedAvail + 1n)
      .encrypt();
    await (await harness.connect(owner).withdrawAvailable(encOver.handles[0], encOver.inputProof)).wait();

    expect(
      await fhevm.userDecryptEuint(FhevmType.euint64, await harness.availableBalanceHandle(), harnessAddr, owner)
    ).to.equal(expectedAvail);

    // Valid withdrawal of 200_000 from available
    const encValid = await fhevm.createEncryptedInput(harnessAddr, owner.address).add64(200_000n).encrypt();
    const wTx = await harness.connect(owner).withdrawAvailable(encValid.handles[0], encValid.inputProof);
    const wReceipt = await wTx.wait();
    console.log("    [gas] available-only withdrawal:", wReceipt?.gasUsed.toString());

    expect(
      await fhevm.userDecryptEuint(FhevmType.euint64, await harness.availableBalanceHandle(), harnessAddr, owner)
    ).to.equal(expectedAvail - 200_000n);
    expect(
      await fhevm.userDecryptEuint(FhevmType.euint64, await harness.protectedBalanceHandle(), harnessAddr, owner)
    ).to.equal(expectedProt);
  });
});
