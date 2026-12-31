import { expect } from "chai";
import { ethers, fhevm } from "hardhat";
import {
  setup, fundViaCallback, proposeAndConfirm, advance, mineAt, BPS_SETS, DAY, tokenBalance,
} from "./helpers";

describe("VAL-L05: check-in and succession", function () {
  beforeEach(function () {
    if (!fhevm.isMock) this.skip();
  });

  const types = {
    CheckIn: [
      { name: "owner", type: "address" },
      { name: "vault", type: "address" },
      { name: "nonce", type: "uint256" },
      { name: "expiry", type: "uint256" },
      { name: "action", type: "bytes32" },
    ],
  };
  const ACTION = ethers.keccak256(ethers.toUtf8Bytes("CHECK_IN"));

  async function domain(vault: any, overrides: any = {}) {
    const net = await ethers.provider.getNetwork();
    return {
      name: "EverkeepPocVault",
      version: "1",
      chainId: net.chainId,
      verifyingContract: await vault.getAddress(),
      ...overrides,
    };
  }
  async function sign(signer: any, vault: any, nonce: bigint, expiry: number, action = ACTION, dom: any = null) {
    return signer.signTypedData(dom ?? (await domain(vault)), types, {
      owner: (await vault.owner()),
      vault: await vault.getAddress(),
      nonce,
      expiry,
      action,
    });
  }
  async function now() {
    return (await ethers.provider.getBlock("latest"))!.timestamp;
  }

  /** active vault: 2 confirmed beneficiaries + funded */
  async function active() {
    const ctx = await setup();
    await proposeAndConfirm(ctx.vault, ctx.owner, ctx.benes.slice(0, 2).map((b) => b.address), BPS_SETS[2]);
    await (await fundViaCallback(ctx.token, ctx.vault, ctx.owner, 1_000_000n)).wait();
    return ctx;
  }

  it("direct owner check-in updates lastCheckIn/deadline; non-owner cannot", async function () {
    const { owner, attacker, vault } = await active();
    const d0 = await vault.deadline();
    await advance(3 * DAY);
    await (await vault.connect(owner).checkIn()).wait();
    expect(await vault.deadline()).to.be.greaterThan(d0);
    expect(await vault.deadline()).to.equal((await vault.lastCheckIn()) + 21n * BigInt(DAY));
    await expect(vault.connect(attacker).checkIn()).to.be.revertedWithCustomError(vault, "NotOwner");
  });

  it("valid relayed EIP-712 check-in: relayer pays gas, nonce increments, replay fails", async function () {
    const { owner, relayer, vault } = await active();
    const expiry = (await now()) + 3600;
    const sig = await sign(owner, vault, 0n, expiry);
    await (await vault.connect(relayer).checkInBySig(expiry, 0n, sig)).wait();
    expect(await vault.nonce()).to.equal(1n);
    await expect(vault.connect(relayer).checkInBySig(expiry, 0n, sig)).to.be.revertedWithCustomError(vault, "InvalidNonce");
  });

  it("invalid signatures: wrong signer, wrong action, wrong vault, wrong chain, future nonce, expired", async function () {
    const { owner, relayer, attacker, vault, token } = await active();
    const expiry = (await now()) + 3600;

    await expect(vault.connect(relayer).checkInBySig(expiry, 0n, await sign(attacker, vault, 0n, expiry))).to.be
      .revertedWithCustomError(vault, "InvalidSigner");

    const wrongAction = ethers.keccak256(ethers.toUtf8Bytes("SET_PAUSE"));
    await expect(vault.connect(relayer).checkInBySig(expiry, 0n, await sign(owner, vault, 0n, expiry, wrongAction))).to.be
      .revertedWithCustomError(vault, "InvalidSigner");

    // signature made for ANOTHER vault instance (same owner) must not work here
    const Vault = await ethers.getContractFactory("PocSuccessionHarness");
    const other: any = await Vault.deploy(await token.getAddress(), owner.address, 7000, 14, 7);
    await other.waitForDeployment();
    await expect(vault.connect(relayer).checkInBySig(expiry, 0n, await sign(owner, other, 0n, expiry))).to.be
      .revertedWithCustomError(vault, "InvalidSigner");

    // signature made for a different chain id
    const dom = await domain(vault, { chainId: 11155111 });
    await expect(vault.connect(relayer).checkInBySig(expiry, 0n, await sign(owner, vault, 0n, expiry, ACTION, dom))).to.be
      .revertedWithCustomError(vault, "InvalidSigner");

    await expect(vault.connect(relayer).checkInBySig(expiry, 5n, await sign(owner, vault, 5n, expiry))).to.be
      .revertedWithCustomError(vault, "InvalidNonce");

    const past = (await now()) - 10;
    await expect(vault.connect(relayer).checkInBySig(past, 0n, await sign(owner, vault, 0n, past))).to.be
      .revertedWithCustomError(vault, "SignatureExpired");

    expect(await vault.nonce()).to.equal(0n);
  });

  it("late check-in: accepted after the interval (during grace) and even after the deadline before execution", async function () {
    const { owner, keeper, vault } = await active();
    await advance(16 * DAY); // interval(14d) passed, still inside grace (21d)
    const d1 = await vault.deadline();
    await (await vault.connect(owner).checkIn()).wait();
    expect(await vault.deadline()).to.be.greaterThan(d1);

    await advance(25 * DAY); // now overdue, but nobody executed
    await (await vault.connect(owner).checkIn()).wait(); // still accepted
    await expect(vault.connect(keeper).executeSuccession()).to.be.revertedWithCustomError(vault, "NotEligible");
  });

  it("succession is rejected before eligibility (deadline-1) and accepted exactly at the deadline, by anyone", async function () {
    const { keeper, attacker, vault } = await active();
    const dl = Number(await vault.deadline());
    await mineAt(dl - 1);
    await expect(vault.connect(keeper).executeSuccession({ gasLimit: 15_000_000 })).to.be.revertedWithCustomError(
      vault,
      "NotEligible",
    );
    await mineAt(dl);
    await (await vault.connect(attacker).executeSuccession({ gasLimit: 15_000_000 })).wait(); // unprivileged caller
    expect(await vault.executed()).to.equal(true);
  });

  it("paused succession: blocked while overdue (deadline keeps advancing); unpausing an overdue vault makes it immediately executable", async function () {
    const { owner, keeper, vault } = await active();
    const dl = await vault.deadline();
    await (await vault.connect(owner).setSuccessionPaused(true)).wait();
    await advance(40 * DAY);
    await expect(vault.connect(keeper).executeSuccession()).to.be.revertedWithCustomError(vault, "SuccessionPaused");
    expect(await vault.deadline()).to.equal(dl); // pause did not alter the deadline
    await (await vault.connect(owner).setSuccessionPaused(false)).wait();
    await (await vault.connect(keeper).executeSuccession()).wait();
    expect(await vault.executed()).to.equal(true);
  });

  it("race A: late check-in mined first -> succession reverts", async function () {
    const { owner, keeper, vault } = await active();
    await advance(25 * DAY);
    await (await vault.connect(owner).checkIn()).wait();
    await expect(vault.connect(keeper).executeSuccession()).to.be.revertedWithCustomError(vault, "NotEligible");
    expect(await vault.executed()).to.equal(false);
  });

  it("race B: succession mined first -> direct and relayed check-ins and every owner action revert", async function () {
    const { owner, keeper, relayer, vault } = await active();
    await advance(25 * DAY);
    await (await vault.connect(keeper).executeSuccession()).wait();
    await expect(vault.connect(owner).checkIn()).to.be.revertedWithCustomError(vault, "AlreadyExecuted");
    const expiry = (await now()) + 3600;
    await expect(vault.connect(relayer).checkInBySig(expiry, 0n, await sign(owner, vault, 0n, expiry))).to.be
      .revertedWithCustomError(vault, "AlreadyExecuted");
    await expect(vault.connect(owner).setSchedule(30, 10)).to.be.revertedWithCustomError(vault, "AlreadyExecuted");
    await expect(vault.connect(keeper).executeSuccession()).to.be.revertedWithCustomError(vault, "AlreadyExecuted");
  });

  it("pause independence: deposit/withdraw pauses never block check-in or succession; succession pause never blocks the rest", async function () {
    const a = await active();
    // deposits + withdrawals paused: check-in and succession still work
    await (await a.vault.connect(a.owner).setDepositsPaused(true)).wait();
    await (await a.vault.connect(a.owner).setWithdrawalsPaused(true)).wait();
    await (await a.vault.connect(a.owner).checkIn()).wait();
    const enc = await fhevm.createEncryptedInput(await a.vault.getAddress(), a.owner.address).add64(1n).encrypt();
    await expect(a.vault.connect(a.owner).withdrawAvailable(enc.handles[0], enc.inputProof)).to.be
      .revertedWithCustomError(a.vault, "WithdrawalsPaused");
    await advance(30 * DAY);
    await (await a.vault.connect(a.keeper).executeSuccession()).wait();
    expect(await a.vault.executed()).to.equal(true);

    // succession paused: deposits, withdrawals and check-in still work
    const b = await active();
    await (await b.vault.connect(b.owner).setSuccessionPaused(true)).wait();
    await (await fundViaCallback(b.token, b.vault, b.owner, 10_000n)).wait();
    const enc2 = await fhevm.createEncryptedInput(await b.vault.getAddress(), b.owner.address).add64(1_000n).encrypt();
    await (await b.vault.connect(b.owner).withdrawAvailable(enc2.handles[0], enc2.inputProof)).wait();
    expect(await tokenBalance(b.token, b.owner.address)).to.equal(1_000n);
    await (await b.vault.connect(b.owner).checkIn()).wait();
  });

  it("schedule changes recalculate the deadline from lastCheckIn (not from the settings transaction time)", async function () {
    const { owner, vault } = await active();
    const last = await vault.lastCheckIn();
    await advance(5 * DAY);
    await (await vault.connect(owner).setSchedule(30, 10)).wait();
    expect(await vault.lastCheckIn()).to.equal(last);
    expect(await vault.deadline()).to.equal(last + 40n * BigInt(DAY));
    await expect(vault.connect(owner).setSchedule(6, 10)).to.be.revertedWithCustomError(vault, "InvalidSchedule");
    await expect(vault.connect(owner).setSchedule(14, 31)).to.be.revertedWithCustomError(vault, "InvalidSchedule");
  });

  it("succession requires at least one verified beneficiary", async function () {
    const { keeper, vault } = await setup();
    await advance(40 * DAY);
    await expect(vault.connect(keeper).executeSuccession()).to.be.revertedWithCustomError(vault, "NoBeneficiaries");
  });
});
