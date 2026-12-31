import { expect } from "chai";
import { ethers, fhevm } from "hardhat";
import {
  setup, fundViaCallback, sendDirect, proposeAndConfirm, advance, dec, tokenBalance, BPS_SETS, DAY,
} from "./helpers";

describe("VAL-L04: direct confidential transfer accounting", function () {
  beforeEach(function () {
    if (!fhevm.isMock) this.skip();
  });

  const buckets = async (vault: any) => ({
    protected: await dec(await vault.protectedHandle()),
    available: await dec(await vault.availableHandle()),
  });

  it("direct transfer bypasses callback accounting; reconcile splits surplus by the active reserve", async function () {
    const { owner, token, vault } = await setup();
    await (await fundViaCallback(token, vault, owner, 1_000_000n)).wait();
    expect(await buckets(vault)).to.deep.equal({ protected: 700_000n, available: 300_000n });

    await (await sendDirect(token, vault, owner, 500_000n)).wait();
    expect(await buckets(vault)).to.deep.equal({ protected: 700_000n, available: 300_000n }); // unaccounted
    expect(await tokenBalance(token, await vault.getAddress())).to.equal(1_500_000n);

    await (await vault.connect(owner).reconcileDirectDeposits()).wait();
    expect(await buckets(vault)).to.deep.equal({ protected: 1_050_000n, available: 450_000n });
    // reconciling again is a no-op (no double counting)
    await (await vault.connect(owner).reconcileDirectDeposits()).wait();
    expect(await buckets(vault)).to.deep.equal({ protected: 1_050_000n, available: 450_000n });
  });

  it("deposit pause: callback is rejected, reconcile is rejected, withdraw cannot touch unreconciled funds", async function () {
    const { owner, token, vault } = await setup();
    await (await fundViaCallback(token, vault, owner, 1_000_000n)).wait();
    await (await vault.connect(owner).setDepositsPaused(true)).wait();

    await expect(fundViaCallback(token, vault, owner, 100_000n)).to.be.revertedWithCustomError(vault, "DepositsPaused");
    await (await sendDirect(token, vault, owner, 500_000n)).wait(); // pause cannot stop this
    await expect(vault.connect(owner).reconcileDirectDeposits()).to.be.revertedWithCustomError(vault, "DepositsPaused");

    // owner tries to pull 400,000 (> 300,000 available): clamps to zero, nothing leaves, accounting unchanged
    const before = await tokenBalance(token, owner.address);
    const enc = await fhevm.createEncryptedInput(await vault.getAddress(), owner.address).add64(400_000n).encrypt();
    await (await vault.connect(owner).withdrawAvailable(enc.handles[0], enc.inputProof)).wait();
    expect(await tokenBalance(token, owner.address)).to.equal(before);
    expect(await buckets(vault)).to.deep.equal({ protected: 700_000n, available: 300_000n });

    await (await vault.connect(owner).setDepositsPaused(false)).wait();
    await (await vault.connect(owner).reconcileDirectDeposits()).wait();
    expect(await buckets(vault)).to.deep.equal({ protected: 1_050_000n, available: 450_000n });
  });

  it("encrypted deficit (token balance < accounted) never corrupts accounting; later surplus is netted against it", async function () {
    const { owner, token, vault } = await setup();
    const vaultAddr = await vault.getAddress();
    await (await fundViaCallback(token, vault, owner, 1_000_000n)).wait();
    await (await sendDirect(token, vault, owner, 500_000n)).wait();
    await (await vault.connect(owner).reconcileDirectDeposits()).wait();
    expect(await buckets(vault)).to.deep.equal({ protected: 1_050_000n, available: 450_000n });

    await (await token.burnForTest(vaultAddr, 300_000n)).wait(); // simulate a token-side deficit
    expect(await tokenBalance(token, vaultAddr)).to.equal(1_200_000n);

    await (await vault.connect(owner).reconcileDirectDeposits()).wait();
    expect(await buckets(vault)).to.deep.equal({ protected: 1_050_000n, available: 450_000n }); // untouched, no wrap

    await (await sendDirect(token, vault, owner, 100_000n)).wait(); // still below accounted (1,300,000 < 1,500,000)
    await (await vault.connect(owner).reconcileDirectDeposits()).wait();
    expect(await buckets(vault)).to.deep.equal({ protected: 1_050_000n, available: 450_000n });

    await (await sendDirect(token, vault, owner, 400_000n)).wait(); // 1,700,000 vs accounted 1,500,000 -> surplus 200,000
    await (await vault.connect(owner).reconcileDirectDeposits()).wait();
    expect(await buckets(vault)).to.deep.equal({ protected: 1_190_000n, available: 510_000n });
    const b = await buckets(vault);
    expect(b.protected + b.available).to.equal(await tokenBalance(token, vaultAddr)); // fully reconciled again
  });

  it("withdrawal during a deficit debits accounting only by what the token actually moved", async function () {
    const { owner, token, vault } = await setup();
    const vaultAddr = await vault.getAddress();
    await (await fundViaCallback(token, vault, owner, 1_000_000n)).wait(); // 700k / 300k
    await (await token.burnForTest(vaultAddr, 900_000n)).wait(); // vault holds only 100k now
    const before = await tokenBalance(token, owner.address);
    const enc = await fhevm.createEncryptedInput(vaultAddr, owner.address).add64(250_000n).encrypt();
    await (await vault.connect(owner).withdrawAvailable(enc.handles[0], enc.inputProof)).wait();
    const got = (await tokenBalance(token, owner.address)) - before;
    expect(got).to.equal(0n); // token refused (insufficient real balance) -> zero moved
    expect((await buckets(vault)).available).to.equal(300_000n); // accounting NOT debited for a transfer that did not happen
  });

  it("succession sweeps the real token balance, including unreconciled direct transfers", async function () {
    const { owner, keeper, benes, token, vault } = await setup();
    const addrs = benes.slice(0, 3).map((b) => b.address);
    await proposeAndConfirm(vault, owner, addrs, BPS_SETS[3]);
    await (await fundViaCallback(token, vault, owner, 1_000_000n)).wait();
    await (await sendDirect(token, vault, owner, 250_000n)).wait(); // never reconciled
    await advance(30 * DAY);
    await (await vault.connect(keeper).executeSuccession()).wait();

    let sum = 0n;
    for (const a of addrs) sum += await tokenBalance(token, a);
    expect(sum).to.equal(1_250_000n);
    expect(await tokenBalance(token, await vault.getAddress())).to.equal(0n);
  });

  it("owner cannot use direct-transfer + reconcile to dodge the reserve (withdrawable never exceeds the available bucket)", async function () {
    const { owner, token, vault } = await setup();
    await (await sendDirect(token, vault, owner, 1_000_000n)).wait(); // all via the bypass route
    const enc1 = await fhevm.createEncryptedInput(await vault.getAddress(), owner.address).add64(1_000_000n).encrypt();
    await (await vault.connect(owner).withdrawAvailable(enc1.handles[0], enc1.inputProof)).wait();
    expect(await tokenBalance(token, owner.address)).to.equal(0n); // nothing withdrawable before reconcile

    await (await vault.connect(owner).reconcileDirectDeposits()).wait();
    const enc2 = await fhevm.createEncryptedInput(await vault.getAddress(), owner.address).add64(1_000_000n).encrypt();
    await (await vault.connect(owner).withdrawAvailable(enc2.handles[0], enc2.inputProof)).wait();
    expect(await tokenBalance(token, owner.address)).to.equal(0n); // 1,000,000 > available 300,000 -> clamped
    const enc3 = await fhevm.createEncryptedInput(await vault.getAddress(), owner.address).add64(300_000n).encrypt();
    await (await vault.connect(owner).withdrawAvailable(enc3.handles[0], enc3.inputProof)).wait();
    expect(await tokenBalance(token, owner.address)).to.equal(300_000n); // only the 30% available share
    expect((await buckets(vault)).protected).to.equal(700_000n);
  });

  it("access control: only the owner can reconcile/withdraw; third parties cannot call the callback or move funds", async function () {
    const { owner, attacker, token, vault } = await setup();
    await expect(vault.connect(attacker).reconcileDirectDeposits()).to.be.revertedWithCustomError(vault, "NotOwner");
    const enc = await fhevm.createEncryptedInput(await vault.getAddress(), attacker.address).add64(1n).encrypt();
    // Use staticCall to avoid @fhevm/hardhat-plugin@0.4.2 bug in FhevmProviderExtender._handleEthSendTransaction:114
    await expect(
      vault.connect(attacker).withdrawAvailable.staticCall(enc.handles[0], enc.inputProof),
    ).to.be.revertedWithCustomError(vault, "NotOwner");
    await expect(
      vault.connect(attacker).onConfidentialTransferReceived(attacker.address, attacker.address, ethers.ZeroHash, "0x"),
    ).to.be.revertedWithCustomError(vault, "UnauthorizedToken");
  });

  it("no administrative withdrawal / rescue / sweep / upgrade backdoor exists in the ABI (static check)", async function () {
    const { vault } = await setup();
    const names = vault.interface.fragments.filter((f: any) => f.type === "function").map((f: any) => f.name);
    const banned = /rescue|sweep|recover|emergency|admin|withdrawAll|upgrade|setOwner|transferOwnership|execute(?!Succession|d$)|call/i;
    const offenders = names.filter((n: string) => banned.test(n));
    console.log("    [ABI] functions:", names.join(", "));
    expect(offenders, "unexpected privileged functions: " + offenders.join(",")).to.deep.equal([]);
    // the only functions that can move tokens out of the vault:
    const movers = ["withdrawAvailable", "executeSuccession"];
    for (const m of movers) expect(names).to.include(m);
  });
});
