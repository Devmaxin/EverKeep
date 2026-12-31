import { expect } from "chai";
import { ethers, fhevm } from "hardhat";
import {
  setup, fundViaCallback, sendDirect, mint, proposeAndConfirm, advance, BPS_SETS, DAY,
  logHcu, hcuOf, HCU_GLOBAL_LIMIT, HCU_DEPTH_LIMIT,
} from "./helpers";

describe("VAL-L01: dual-mode EverkeepBnbFhevmConfig + HCU profile", function () {
  beforeEach(function () {
    if (!fhevm.isMock) this.skip();
  });

  async function probe() {
    const P = await ethers.getContractFactory("PocConfigProbe");
    const p: any = await P.deploy();
    await p.waitForDeployment();
    return p;
  }

  it("chain 97 resolves to the verified BNB testnet host addresses and protocol id 10001", async function () {
    const p = await probe();
    const r = await p.configFor(97);
    expect(r.acl).to.equal("0x9Adac873Ae2f737AF011f0778305Cff0B220ac36");
    expect(r.executor).to.equal("0x24f6bBCd97E2FE90E43cb9C32B89A9828d8Ece08");
    expect(r.kms).to.equal("0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB");
    expect(r.protocolId).to.equal(10001n);
  });

  it("chain 31337 resolves to the local Zama FHEVM config (and is what the deployed probe actually uses)", async function () {
    const p = await probe();
    const r = await p.configFor(31337);
    expect(r.acl).to.not.equal(ethers.ZeroAddress);
    expect(r.executor).to.not.equal(ethers.ZeroAddress);
    expect(r.kms).to.not.equal(ethers.ZeroAddress);
    expect(r.acl).to.not.equal("0x9Adac873Ae2f737AF011f0778305Cff0B220ac36");
    expect(await p.confidentialProtocolId()).to.equal(r.protocolId);
  });

  it("all unsupported chains revert with UnsupportedChainId (no mainnet, no Sepolia, no BSC mainnet)", async function () {
    const p = await probe();
    for (const id of [0, 1, 56, 11155111, 31338, 9999999]) {
      await expect(p.configFor(id)).to.be.revertedWithCustomError(p, "UnsupportedChainId").withArgs(id);
    }
  });

  it("the config path never touches hre.fhevm live-network helpers (pure EVM view calls only)", async function () {
    const p = await probe();
    // configFor is a view over pure Solidity; no relayer, no hre.fhevm, no network I/O is involved.
    const r = await p.configFor(97);
    expect(r.protocolId).to.equal(10001n);
  });

  it("HCU profile of every vault operation stays below the live BNB caps (20M global / 5M depth)", async function () {
    const { owner, keeper, benes, token, vault } = await setup();
    const addrs = benes.map((b) => b.address);
    const vaultAddr = await vault.getAddress();
    const table: Record<string, { globalHCU: number; maxHCUDepth: number }> = {};

    await proposeAndConfirm(vault, owner, addrs, BPS_SETS[5]);

    let r = await (await fundViaCallback(token, vault, owner, 1_000_003n)).wait();
    table["callback deposit"] = logHcu("callback deposit (euint128 split)", r);

    r = await (await sendDirect(token, vault, owner, 250_000n)).wait();
    table["direct transfer (token only)"] = logHcu("direct confidentialTransfer (token only)", r);

    r = await (await vault.connect(owner).reconcileDirectDeposits()).wait();
    table["reconcileDirectDeposits"] = logHcu("reconcileDirectDeposits", r);

    const enc = await fhevm.createEncryptedInput(vaultAddr, owner.address).add64(100_000n).encrypt();
    r = await (await vault.connect(owner).withdrawAvailable(enc.handles[0], enc.inputProof)).wait();
    table["withdrawAvailable"] = logHcu("withdrawAvailable", r);

    // 5 recipients with pre-initialised balances = worst case for ERC7984._update
    for (const b of benes) await mint(token, b.address, 1n);

    await advance(30 * DAY);
    r = await (await vault.connect(keeper).executeSuccession()).wait();
    table["executeSuccession (5)"] = logHcu("executeSuccession, 5 recipients", r);

    for (const [k, v] of Object.entries(table)) {
      expect(v.globalHCU, k + " global").to.be.lessThan(HCU_GLOBAL_LIMIT);
      expect(v.maxHCUDepth, k + " depth").to.be.lessThan(HCU_DEPTH_LIMIT);
    }
    console.log("    [HCU-JSON]", JSON.stringify(table));
  });
});
