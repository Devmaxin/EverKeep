import { ethers, fhevm } from "hardhat";
import { FhevmType } from "@fhevm/hardhat-plugin";

export const BPS_SETS: Record<number, number[]> = {
  1: [10000],
  2: [6000, 4000],
  3: [3333, 3333, 3334],
  4: [2500, 2500, 2500, 2500],
  5: [3333, 1667, 2000, 1500, 1500],
};

export async function setup(opts: { reserveBps?: number; intervalDays?: number; graceDays?: number } = {}) {
  const signers = await ethers.getSigners();
  const [owner, keeper, relayer, attacker, ...rest] = signers;
  const benes = rest.slice(0, 5);

  const Token = await ethers.getContractFactory("PocMockToken");
  const token: any = await Token.deploy();
  await token.waitForDeployment();

  const Vault = await ethers.getContractFactory("PocSuccessionHarness");
  const vault: any = await Vault.deploy(
    await token.getAddress(),
    owner.address,
    opts.reserveBps ?? 7000,
    opts.intervalDays ?? 14,
    opts.graceDays ?? 7,
  );
  await vault.waitForDeployment();

  return { owner, keeper, relayer, attacker, benes, token, vault };
}

/** Test oracle: decrypts any euint64 handle through the mock debugger (mock-only, no ACL needed). */
export async function dec(handle: string): Promise<bigint> {
  return fhevm.debugger.decryptEuint(FhevmType.euint64, handle);
}

export async function tokenBalance(token: any, who: string): Promise<bigint> {
  const h = await token.confidentialBalanceOf(who);
  if (BigInt(h) === 0n) return 0n;
  return dec(h);
}

/** Callback-enabled funding (confidentialTransferAndCall). Proof is bound to (token, sender). */
export async function fundViaCallback(token: any, vault: any, from: any, amount: bigint, doMint = true) {
  if (doMint) await (await token.mintForTest(from.address, amount)).wait();
  const enc = await fhevm.createEncryptedInput(await token.getAddress(), from.address).add64(amount).encrypt();
  return token
    .connect(from)
    ["confidentialTransferAndCall(address,bytes32,bytes,bytes)"](
      await vault.getAddress(),
      enc.handles[0],
      enc.inputProof,
      "0x",
    );
}

/** Ordinary confidentialTransfer: bypasses the receiver callback. */
export async function sendDirect(token: any, vault: any, from: any, amount: bigint, doMint = true) {
  if (doMint) await (await token.mintForTest(from.address, amount)).wait();
  const enc = await fhevm.createEncryptedInput(await token.getAddress(), from.address).add64(amount).encrypt();
  return token
    .connect(from)
    ["confidentialTransfer(address,bytes32,bytes)"](await vault.getAddress(), enc.handles[0], enc.inputProof);
}

export async function mint(token: any, to: string, amount: bigint) {
  await (await token.mintForTest(to, amount)).wait();
}

export async function propose(vault: any, owner: any, addrs: string[], bps: number[]) {
  const input = fhevm.createEncryptedInput(await vault.getAddress(), owner.address);
  bps.forEach((b) => input.add16(b));
  const enc = await input.encrypt();
  return vault.connect(owner).proposeBeneficiaries(addrs, enc.handles, enc.inputProof);
}

export async function kmsProof(vault: any) {
  const handle = await vault.pendingValidityHandle();
  return fhevm.publicDecrypt([handle]);
}

export async function proposeAndConfirm(vault: any, owner: any, addrs: string[], bps: number[]) {
  await (await propose(vault, owner, addrs, bps)).wait();
  const id = await vault.proposalId();
  const p = await kmsProof(vault);
  return (await vault.connect(owner).confirmBeneficiaries(id, p.abiEncodedClearValues, p.decryptionProof)).wait();
}

export async function advance(seconds: number) {
  await ethers.provider.send("evm_increaseTime", [seconds]);
  await ethers.provider.send("evm_mine", []);
}

export async function mineAt(timestamp: number) {
  await ethers.provider.send("evm_setNextBlockTimestamp", [timestamp]);
}

export const DAY = 86400;
export const HCU_GLOBAL_LIMIT = 20_000_000;
export const HCU_DEPTH_LIMIT = 5_000_000;

export function hcuOf(receipt: any) {
  const info: any = fhevm.computeTransactionHCU(receipt);
  return { globalHCU: Number(info.globalHCU), maxHCUDepth: Number(info.maxHCUDepth) };
}

export function logHcu(label: string, receipt: any) {
  const h = hcuOf(receipt);
  console.log(
    `    [HCU] ${label}: global=${h.globalHCU} (${((100 * h.globalHCU) / HCU_GLOBAL_LIMIT).toFixed(1)}% of 20M) ` +
      `depth=${h.maxHCUDepth} (${((100 * h.maxHCUDepth) / HCU_DEPTH_LIMIT).toFixed(1)}% of 5M) gas=${receipt.gasUsed}`,
  );
  return h;
}
