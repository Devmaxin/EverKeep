import { expect } from "chai";
import { ethers, fhevm } from "hardhat";
import { FhevmType } from "@fhevm/hardhat-plugin";
import {
  BPS_SETS,
  DAY,
  HCU_DEPTH_LIMIT,
  HCU_GLOBAL_LIMIT,
  advance,
  dec,
  hcuOf,
  kmsProof,
  logHcu,
  mineAt,
  mint,
  propose,
  proposeAndConfirm,
  sendDirect,
  tokenBalance,
} from "../poc/helpers";

async function deployProdVault(opts: { reserveBps?: number; intervalDays?: number; graceDays?: number; activate?: boolean; beneCount?: number } = {}) {
  const signers = await ethers.getSigners();
  const [owner, keeper, relayer, attacker, ...rest] = signers;
  const benes = rest.slice(0, 5);

  const Token = await ethers.getContractFactory("PocMockToken");
  const token: any = await Token.deploy();
  await token.waitForDeployment();

  const Factory = await ethers.getContractFactory("VaultFactory");
  const factory: any = await Factory.deploy(await token.getAddress());
  await factory.waitForDeployment();

  await (
    await factory
      .connect(owner)
      .createVault(opts.reserveBps ?? 7000, opts.intervalDays ?? 14, opts.graceDays ?? 7)
  ).wait();

  const vaultAddr = await factory.vaultOf(owner.address);
  const vault: any = await ethers.getContractAt("FamilyVault", vaultAddr);

  if (opts.activate) {
    const n = opts.beneCount ?? 1;
    await proposeAndConfirm(
      vault,
      owner,
      benes.slice(0, n).map((b) => b.address),
      BPS_SETS[n]
    );
    await (await vault.connect(owner).activate()).wait();
  }

  return { owner, keeper, relayer, attacker, benes, token, factory, vault };
}

async function fundCallback(token: any, vault: any, from: any, amount: bigint, data = "0x", doMint = true) {
  if (doMint) await mint(token, from.address, amount);
  const enc = await fhevm.createEncryptedInput(await token.getAddress(), from.address).add64(amount).encrypt();
  return token
    .connect(from)
    ["confidentialTransferAndCall(address,bytes32,bytes,bytes)"](
      await vault.getAddress(),
      enc.handles[0],
      enc.inputProof,
      data
    );
}

async function signCheckIn(vault: any, signer: any, opts: { nonce?: bigint; expiry?: bigint; vaultAddr?: string; chainId?: bigint; action?: string } = {}) {
  const net = await ethers.provider.getNetwork();
  const domain = {
    name: "EverkeepFamilyVault",
    version: "1",
    chainId: opts.chainId ?? net.chainId,
    verifyingContract: opts.vaultAddr ?? (await vault.getAddress()),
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
  const latest = await ethers.provider.getBlock("latest");
  const value = {
    owner: await vault.owner(),
    vault: opts.vaultAddr ?? (await vault.getAddress()),
    nonce: opts.nonce ?? (await vault.nonce()),
    expiry: opts.expiry ?? BigInt(latest!.timestamp + 600),
    action: opts.action ?? (await vault.ACTION_CHECK_IN()),
  };
  const signature = await signer.signTypedData(domain, types, value);
  return { signature, value };
}

describe("Production — FamilyVault", function () {
  describe("1. Lifecycle & access control", function () {
    it("starts in Created state, blocks activation without beneficiaries, and transitions once to Active", async function () {
      const { owner, attacker, benes, vault } = await deployProdVault();
      expect(await vault.status()).to.equal(0n);

      await expect(vault.connect(owner).activate()).to.be.revertedWithCustomError(vault, "NoBeneficiaries");
      await expect(vault.connect(attacker).activate.staticCall()).to.be.revertedWithCustomError(vault, "NotOwner");

      await proposeAndConfirm(vault, owner, [benes[0].address], [10000]);
      const tx = await vault.connect(owner).activate();
      await expect(tx).to.emit(vault, "VaultActivated");
      expect(await vault.status()).to.equal(1n);

      await expect(vault.connect(owner).activate()).to.be.revertedWithCustomError(vault, "AlreadyActive");
    });

    it("rejects deposits, withdrawals, check-ins, and succession while in Created state", async function () {
      const { owner, token, vault, keeper } = await deployProdVault();
      await mint(token, owner.address, 1_000_000n);
      const depEnc = await fhevm.createEncryptedInput(await token.getAddress(), owner.address).add64(1_000_000n).encrypt();
      await expect(
        token
          .connect(owner)
          ["confidentialTransferAndCall(address,bytes32,bytes,bytes)"].staticCall(
            await vault.getAddress(),
            depEnc.handles[0],
            depEnc.inputProof,
            "0x"
          )
      ).to.be.revertedWithCustomError(vault, "NotActive");
      await expect(vault.connect(owner).checkIn.staticCall()).to.be.revertedWithCustomError(vault, "NotActive");
      await expect(vault.connect(keeper).executeSuccession.staticCall()).to.be.revertedWithCustomError(vault, "NotActive");

      const enc = await fhevm.createEncryptedInput(await vault.getAddress(), owner.address).add64(100n).encrypt();
      await expect(
        vault.connect(owner).withdrawAvailable.staticCall(enc.handles[0], enc.inputProof)
      ).to.be.revertedWithCustomError(vault, "NotActive");
    });

    it("blocks unauthorized accounts from every owner-only action", async function () {
      const { attacker, vault } = await deployProdVault({ activate: true });
      await expect(vault.connect(attacker).setDepositsPaused.staticCall(true)).to.be.revertedWithCustomError(vault, "NotOwner");
      await expect(vault.connect(attacker).setWithdrawalsPaused.staticCall(true)).to.be.revertedWithCustomError(vault, "NotOwner");
      await expect(vault.connect(attacker).setSuccessionPaused.staticCall(true)).to.be.revertedWithCustomError(vault, "NotOwner");
      await expect(vault.connect(attacker).setReserveBps.staticCall(5000)).to.be.revertedWithCustomError(vault, "NotOwner");
      await expect(vault.connect(attacker).setSchedule.staticCall(30, 10)).to.be.revertedWithCustomError(vault, "NotOwner");
      await expect(vault.connect(attacker).checkIn.staticCall()).to.be.revertedWithCustomError(vault, "NotOwner");
      await expect(vault.connect(attacker).reconcileDirectDeposits.staticCall()).to.be.revertedWithCustomError(vault, "NotOwner");
    });
  });

  describe("2. Callback funding, accounting, reserve splits & withdrawals", function () {
    it("accepts empty and versioned (0x01) callbacks, splits with euint128 math, and grants owner ACL", async function () {
      const { owner, token, vault } = await deployProdVault({ activate: true, reserveBps: 7000 });
      const D1 = 100_000_000n; // 100 tokens
      const D2 = 123_456_789n; // non-divisible test vector

      const tx1 = await fundCallback(token, vault, owner, D1, "0x");
      await expect(tx1).to.emit(vault, "DepositAccepted").withArgs(owner.address);
      const tx2 = await fundCallback(token, vault, owner, D2, "0x01");
      await expect(tx2).to.emit(vault, "DepositAccepted").withArgs(owner.address);

      const p1 = (D1 * 7000n) / 10000n;
      const a1 = D1 - p1;
      const p2 = (D2 * 7000n) / 10000n;
      const a2 = D2 - p2;

      const pHandle = await vault.protectedHandle();
      const aHandle = await vault.availableHandle();
      expect(await dec(pHandle)).to.equal(p1 + p2);
      expect(await dec(aHandle)).to.equal(a1 + a2);
      expect((await dec(pHandle)) + (await dec(aHandle))).to.equal(D1 + D2);

      // Owner can user-decrypt their own buckets
      const ownerP = await fhevm.userDecryptEuint(FhevmType.euint64, pHandle, await vault.getAddress(), owner);
      const ownerA = await fhevm.userDecryptEuint(FhevmType.euint64, aHandle, await vault.getAddress(), owner);
      expect(ownerP).to.equal(p1 + p2);
      expect(ownerA).to.equal(a1 + a2);
    });

    it("rejects unauthorized token caller, malformed callback payload, and paused deposits", async function () {
      const { owner, attacker, token, vault } = await deployProdVault({ activate: true });

      // Unauthorized caller directly invoking callback
      const enc = await fhevm.createEncryptedInput(await vault.getAddress(), attacker.address).add64(100n).encrypt();
      await expect(
        vault.connect(attacker).onConfidentialTransferReceived.staticCall(attacker.address, attacker.address, enc.handles[0], "0x")
      ).to.be.revertedWithCustomError(vault, "UnauthorizedToken");

      // Malformed callback data
      await expect(fundCallback(token, vault, owner, 1_000_000n, "0x02")).to.be.revertedWithCustomError(
        vault,
        "InvalidCallbackData"
      );
      await expect(fundCallback(token, vault, owner, 1_000_000n, "0x0102")).to.be.revertedWithCustomError(
        vault,
        "InvalidCallbackData"
      );

      // Paused deposits roll back atomically
      await (await vault.connect(owner).setDepositsPaused(true)).wait();
      await mint(token, owner.address, 5_000_000n);
      await expect(fundCallback(token, vault, owner, 5_000_000n, "0x", false)).to.be.revertedWithCustomError(
        vault,
        "DepositsPaused"
      );
      expect(await tokenBalance(token, await vault.getAddress())).to.equal(0n);
      // Owner retains all 7M minted across the 2 rejected malformed-data calls (1M each) + paused call (5M)
      expect(await tokenBalance(token, owner.address)).to.equal(7_000_000n);
    });

    it("blocks reentrant callback attacks via ReentrancyGuard", async function () {
      const [owner, deployer, bene] = await ethers.getSigners();
      const Mal = await ethers.getContractFactory("ReentrantCallbackToken");
      const mal: any = await Mal.deploy();
      await mal.waitForDeployment();

      const Vault = await ethers.getContractFactory("FamilyVault");
      const vault: any = await Vault.deploy(await mal.getAddress(), owner.address, deployer.address, 7000, 14, 7);
      await vault.waitForDeployment();
      await proposeAndConfirm(vault, owner, [bene.address], [10000]);
      await (await vault.connect(owner).activate()).wait();

      // Test nonReentrant on withdrawAvailable calling back into onConfidentialTransferReceived
      const enc = await fhevm.createEncryptedInput(await vault.getAddress(), owner.address).add64(100n).encrypt();
      // First trigger callback flag on malicious token
      await (await mal.triggerReentrantDeposit(await vault.getAddress(), owner.address, 1000n)).wait();
      // When withdrawAvailable calls mal.confidentialTransfer, mal attempts reentrant callback -> must fail
      await (await vault.connect(owner).withdrawAvailable(enc.handles[0], enc.inputProof)).wait();
      expect(await mal.reentrantCallFailed()).to.equal(true);
    });

    it("applies reserve updates strictly to future deposits and clamps withdrawals to available balance", async function () {
      const { owner, token, vault } = await deployProdVault({ activate: true, reserveBps: 7000 });
      await (await fundCallback(token, vault, owner, 10_000_000n)).wait(); // 7M P, 3M A

      await (await vault.connect(owner).setReserveBps(3000)).wait();
      await (await fundCallback(token, vault, owner, 10_000_000n)).wait(); // +3M P, +7M A

      expect(await dec(await vault.protectedHandle())).to.equal(10_000_000n);
      expect(await dec(await vault.availableHandle())).to.equal(10_000_000n);

      // Withdraw more than available -> encrypted clamp sends 0, protected untouched
      const tooMuch = await fhevm.createEncryptedInput(await vault.getAddress(), owner.address).add64(10_000_001n).encrypt();
      await (await vault.connect(owner).withdrawAvailable(tooMuch.handles[0], tooMuch.inputProof)).wait();
      expect(await dec(await vault.availableHandle())).to.equal(10_000_000n);
      expect(await dec(await vault.protectedHandle())).to.equal(10_000_000n);

      // Valid partial withdrawal
      const okAmt = await fhevm.createEncryptedInput(await vault.getAddress(), owner.address).add64(6_000_000n).encrypt();
      await (await vault.connect(owner).withdrawAvailable(okAmt.handles[0], okAmt.inputProof)).wait();
      expect(await dec(await vault.availableHandle())).to.equal(4_000_000n);
      expect(await dec(await vault.protectedHandle())).to.equal(10_000_000n);
      expect(await tokenBalance(token, owner.address)).to.equal(6_000_000n);

      // Withdrawal pause blocks withdrawal
      await (await vault.connect(owner).setWithdrawalsPaused(true)).wait();
      const blocked = await fhevm.createEncryptedInput(await vault.getAddress(), owner.address).add64(1_000_000n).encrypt();
      await expect(vault.connect(owner).withdrawAvailable(blocked.handles[0], blocked.inputProof)).to.be.revertedWithCustomError(
        vault,
        "WithdrawalsPaused"
      );
    });

    it("handles direct confidential transfers, reconciliation quarantine during pause, and encrypted deficit safety", async function () {
      const { owner, attacker, benes, token, vault } = await deployProdVault({ activate: true, reserveBps: 7000 });
      await (await fundCallback(token, vault, owner, 10_000_000n)).wait(); // 7M P, 3M A

      // Ordinary direct transfer bypasses callback
      await (await sendDirect(token, vault, attacker, 10_000_000n)).wait();
      expect(await dec(await vault.protectedHandle())).to.equal(7_000_000n);
      expect(await dec(await vault.availableHandle())).to.equal(3_000_000n);

      // Paused deposits block reconciliation (quarantined)
      await (await vault.connect(owner).setDepositsPaused(true)).wait();
      await expect(vault.connect(owner).reconcileDirectDeposits()).to.be.revertedWithCustomError(vault, "DepositsPaused");

      // Unpause & reconcile splits surplus 70/30
      await (await vault.connect(owner).setDepositsPaused(false)).wait();
      await (await vault.connect(owner).reconcileDirectDeposits()).wait();
      expect(await dec(await vault.protectedHandle())).to.equal(14_000_000n);
      expect(await dec(await vault.availableHandle())).to.equal(6_000_000n);

      // Idempotent second reconcile (exact balance equality, no surplus)
      await (await vault.connect(owner).reconcileDirectDeposits()).wait();
      expect(await dec(await vault.protectedHandle())).to.equal(14_000_000n);
      expect(await dec(await vault.availableHandle())).to.equal(6_000_000n);

      // Simulate genuine encrypted deficit (actual balance < accounted balance) via burnForTest
      await (await token.burnForTest(await vault.getAddress(), 5_000_000n)).wait(); // actual=15M < accounted=20M
      expect(await tokenBalance(token, await vault.getAddress())).to.equal(15_000_000n);

      // Reconciling under deficit creates zero additional protected/available funds and never underflows
      await (await vault.connect(owner).reconcileDirectDeposits()).wait();
      expect(await dec(await vault.protectedHandle())).to.equal(14_000_000n);
      expect(await dec(await vault.availableHandle())).to.equal(6_000_000n);

      // Repeated reconciliation without new deposits still cannot manufacture funds
      await (await vault.connect(owner).reconcileDirectDeposits()).wait();
      expect(await dec(await vault.protectedHandle())).to.equal(14_000_000n);
      expect(await dec(await vault.availableHandle())).to.equal(6_000_000n);

      // Unreconciled direct send of 10M: 5M nets against the deficit, leaving only 5M real surplus (70/30 split)
      await (await sendDirect(token, vault, attacker, 10_000_000n)).wait(); // actual=25M vs accounted=20M
      await (await vault.connect(owner).reconcileDirectDeposits()).wait();
      expect(await dec(await vault.protectedHandle())).to.equal(14_000_000n + 3_500_000n);
      expect(await dec(await vault.availableHandle())).to.equal(6_000_000n + 1_500_000n);

      // Final unreconciled direct send before succession is swept in full at execution
      await (await sendDirect(token, vault, attacker, 5_000_000n)).wait();
      await advance(22 * DAY);
      await (await vault.connect(attacker).executeSuccession()).wait();
      expect(await tokenBalance(token, benes[0].address)).to.equal(30_000_000n);
      expect(await tokenBalance(token, await vault.getAddress())).to.equal(0n);
    });

    it("returns early with no event when vault token balance is uninitialized, and prevents negative accounting during deficit withdrawal", async function () {
      const { owner, token, vault } = await deployProdVault({ activate: true, reserveBps: 7000 });

      // Uninitialized token balance handle -> early return, no DirectDepositsReconciled event emitted
      const txEmpty = await vault.connect(owner).reconcileDirectDeposits();
      await expect(txEmpty).to.not.emit(vault, "DirectDepositsReconciled");

      // Fund 10M (7M P, 3M A), then burn 9M to create severe deficit (actual=1M < available=3M)
      await (await fundCallback(token, vault, owner, 10_000_000n)).wait();
      await (await token.burnForTest(await vault.getAddress(), 9_000_000n)).wait();
      expect(await tokenBalance(token, await vault.getAddress())).to.equal(1_000_000n);

      // Reconcile under deficit cannot manufacture funds
      await (await vault.connect(owner).reconcileDirectDeposits()).wait();
      expect(await dec(await vault.protectedHandle())).to.equal(7_000_000n);
      expect(await dec(await vault.availableHandle())).to.equal(3_000_000n);

      // Owner requests 2M (<= accounted available 3M, but > actual 1M): ERC7984 moves 0, accounting debits 0
      const enc = await fhevm.createEncryptedInput(await vault.getAddress(), owner.address).add64(2_000_000n).encrypt();
      await (await vault.connect(owner).withdrawAvailable(enc.handles[0], enc.inputProof)).wait();
      expect(await dec(await vault.availableHandle())).to.equal(3_000_000n);
      expect(await dec(await vault.protectedHandle())).to.equal(7_000_000n);
      expect(await tokenBalance(token, owner.address)).to.equal(0n);
    });
  });

  describe("3. Encrypted beneficiary proposal & validation", function () {
    it("supports add, modify, reorder, remove, and blocks >5, 0, duplicate, zero-address, invalid sum, and uint16 wrap", async function () {
      const { owner, benes, vault } = await deployProdVault();
      const all5 = benes.map((b) => b.address);

      await expect(propose(vault, owner, [], [])).to.be.revertedWithCustomError(vault, "InvalidBeneficiaries");
      const six = [...all5, owner.address];
      const sixIn = fhevm.createEncryptedInput(await vault.getAddress(), owner.address);
      [2000, 2000, 2000, 2000, 1000, 1000].forEach((b) => sixIn.add16(b));
      const sixEnc = await sixIn.encrypt();
      await expect(vault.connect(owner).proposeBeneficiaries(six, sixEnc.handles, sixEnc.inputProof)).to.be.revertedWithCustomError(
        vault,
        "InvalidBeneficiaries"
      );

      await expect(propose(vault, owner, [benes[0].address, ethers.ZeroAddress], [5000, 5000])).to.be.revertedWithCustomError(
        vault,
        "ZeroBeneficiary"
      );
      await expect(propose(vault, owner, [benes[0].address, benes[0].address], [5000, 5000])).to.be.revertedWithCustomError(
        vault,
        "DuplicateBeneficiary"
      );

      // Valid 5 beneficiaries
      await proposeAndConfirm(vault, owner, all5, BPS_SETS[5]);
      expect(await vault.beneficiaryCount()).to.equal(5n);

      // Invalid sum (9999) with genuine KMS proof of false
      await (await propose(vault, owner, all5, [3333, 1666, 2000, 1500, 1500])).wait();
      let id = await vault.proposalId();
      let p = await kmsProof(vault);
      await expect(
        vault.connect(owner).confirmBeneficiaries(id, p.abiEncodedClearValues, p.decryptionProof)
      ).to.be.revertedWithCustomError(vault, "InvalidAllocations");

      // Zero allocation (sum still 10000)
      await (await propose(vault, owner, [benes[0].address, benes[1].address], [10000, 0])).wait();
      id = await vault.proposalId();
      p = await kmsProof(vault);
      await expect(
        vault.connect(owner).confirmBeneficiaries(id, p.abiEncodedClearValues, p.decryptionProof)
      ).to.be.revertedWithCustomError(vault, "InvalidAllocations");

      // uint16 wrap attack: 10000 + 65536 = 75536
      await (await propose(vault, owner, [benes[0].address, benes[1].address], [45536, 30000])).wait();
      id = await vault.proposalId();
      p = await kmsProof(vault);
      await expect(
        vault.connect(owner).confirmBeneficiaries(id, p.abiEncodedClearValues, p.decryptionProof)
      ).to.be.revertedWithCustomError(vault, "InvalidAllocations");

      // Active set unchanged (still 5)
      expect(await vault.beneficiaryCount()).to.equal(5n);

      // Reorder & shrink to 2
      await proposeAndConfirm(vault, owner, [benes[4].address, benes[1].address], [6000, 4000]);
      expect(await vault.getBeneficiaries()).to.deep.equal([benes[4].address, benes[1].address]);
    });

    it("rejects stale proposals, proof replay, and keeps individual BPS handles non-public", async function () {
      const { owner, attacker, benes, vault } = await deployProdVault();
      await (await propose(vault, owner, [benes[0].address], [10000])).wait();
      const id1 = await vault.proposalId();
      const p1 = await kmsProof(vault);

      await (await propose(vault, owner, [benes[1].address], [10000])).wait();
      const id2 = await vault.proposalId();

      await expect(
        vault.connect(owner).confirmBeneficiaries(id1, p1.abiEncodedClearValues, p1.decryptionProof)
      ).to.be.revertedWithCustomError(vault, "StaleProposal");

      await expect(
        vault.connect(owner).confirmBeneficiaries(id2, p1.abiEncodedClearValues, p1.decryptionProof)
      ).to.be.reverted;

      const p2 = await kmsProof(vault);
      await (await vault.connect(owner).confirmBeneficiaries(id2, p2.abiEncodedClearValues, p2.decryptionProof)).wait();

      // Consumed replay rejected
      await expect(
        vault.connect(owner).confirmBeneficiaries(id2, p2.abiEncodedClearValues, p2.decryptionProof)
      ).to.be.revertedWithCustomError(vault, "NoPendingProposal");

      // Individual allocation handle NOT publicly decryptable and NOT readable by attacker
      const h0 = await vault.allocationHandle(0);
      let pubFailed = false;
      try {
        await fhevm.publicDecrypt([h0]);
      } catch {
        pubFailed = true;
      }
      expect(pubFailed).to.equal(true);
      let userFailed = false;
      try {
        await fhevm.userDecryptEuint(FhevmType.euint16, h0, await vault.getAddress(), attacker);
      } catch {
        userFailed = true;
      }
      expect(userFailed).to.equal(true);
    });
  });

  describe("4. Check-ins, EIP-712 relay, pauses & succession races", function () {
    it("supports direct and EIP-712 relayed check-ins, rejecting replay, expiry, wrong signer/action/vault/chain", async function () {
      const { owner, relayer, attacker, vault } = await deployProdVault({ activate: true });

      const good = await signCheckIn(vault, owner);
      await expect(vault.connect(relayer).checkInBySig(good.value.expiry, good.value.nonce, good.signature))
        .to.emit(vault, "CheckedIn");
      expect(await vault.nonce()).to.equal(1n);

      // Replay fails
      await expect(
        vault.connect(relayer).checkInBySig(good.value.expiry, good.value.nonce, good.signature)
      ).to.be.revertedWithCustomError(vault, "InvalidNonce");

      // Wrong signer
      const badSigner = await signCheckIn(vault, attacker);
      await expect(
        vault.connect(relayer).checkInBySig(badSigner.value.expiry, badSigner.value.nonce, badSigner.signature)
      ).to.be.revertedWithCustomError(vault, "InvalidSigner");

      // Wrong action
      const badAction = await signCheckIn(vault, owner, { action: ethers.id("SET_RESERVE") });
      await expect(
        vault.connect(relayer).checkInBySig(badAction.value.expiry, badAction.value.nonce, badAction.signature)
      ).to.be.revertedWithCustomError(vault, "InvalidSigner");

      // Wrong chain
      const badChain = await signCheckIn(vault, owner, { chainId: 97n });
      await expect(
        vault.connect(relayer).checkInBySig(badChain.value.expiry, badChain.value.nonce, badChain.signature)
      ).to.be.revertedWithCustomError(vault, "InvalidSigner");

      // Expired (past timestamp)
      const expired = await signCheckIn(vault, owner, { expiry: 1n });
      await expect(
        vault.connect(relayer).checkInBySig(expired.value.expiry, expired.value.nonce, expired.signature)
      ).to.be.revertedWithCustomError(vault, "SignatureExpired");
    });

    it("enforces exact checkInBySig expiry window (block.timestamp < expiry <= block.timestamp + 900) and updates lastCheckIn", async function () {
      const { owner, relayer, vault } = await deployProdVault({ activate: true });
      expect(await vault.MAX_CHECK_IN_SIG_LIFETIME()).to.equal(900n);

      const base = (await ethers.provider.getBlock("latest"))!.timestamp;

      // 1. Expired signature (strictly before current block timestamp)
      const pastTs = base + 10;
      const pastSig = await signCheckIn(vault, owner, { expiry: BigInt(pastTs - 1) });
      await mineAt(pastTs);
      await expect(
        vault.connect(relayer).checkInBySig(pastSig.value.expiry, pastSig.value.nonce, pastSig.signature)
      ).to.be.revertedWithCustomError(vault, "SignatureExpired");

      // 2. Expiring exactly at current block timestamp -> rejected
      const eqTs = (await ethers.provider.getBlock("latest"))!.timestamp + 10;
      const eqSig = await signCheckIn(vault, owner, { expiry: BigInt(eqTs) });
      await mineAt(eqTs);
      await expect(
        vault.connect(relayer).checkInBySig(eqSig.value.expiry, eqSig.value.nonce, eqSig.signature)
      ).to.be.revertedWithCustomError(vault, "SignatureExpired");

      // 3. Exceeding maximum permitted lifetime (block.timestamp + 901) -> rejected
      const farTs = (await ethers.provider.getBlock("latest"))!.timestamp + 10;
      const farSig = await signCheckIn(vault, owner, { expiry: BigInt(farTs + 901) });
      await mineAt(farTs);
      await expect(
        vault.connect(relayer).checkInBySig(farSig.value.expiry, farSig.value.nonce, farSig.signature)
      ).to.be.revertedWithCustomError(vault, "SignatureExpiryTooFar");

      // 4. Valid signature within permitted window -> accepted and updates lastCheckIn
      const okTs = (await ethers.provider.getBlock("latest"))!.timestamp + 10;
      const okSig = await signCheckIn(vault, owner, { expiry: BigInt(okTs + 300) });
      await mineAt(okTs);
      await expect(vault.connect(relayer).checkInBySig(okSig.value.expiry, okSig.value.nonce, okSig.signature))
        .to.emit(vault, "CheckedIn");
      expect(await vault.lastCheckIn()).to.equal(BigInt(okTs));
      expect(await vault.nonce()).to.equal(1n);

      // 5. Nonce replay protection remains intact
      await expect(
        vault.connect(relayer).checkInBySig(okSig.value.expiry, okSig.value.nonce, okSig.signature)
      ).to.be.revertedWithCustomError(vault, "InvalidNonce");

      // 6. Expiring exactly at maximum permitted boundary (block.timestamp + 900) -> accepted
      const maxTs = (await ethers.provider.getBlock("latest"))!.timestamp + 10;
      const maxSig = await signCheckIn(vault, owner, { expiry: BigInt(maxTs + 900) });
      await mineAt(maxTs);
      await expect(vault.connect(relayer).checkInBySig(maxSig.value.expiry, maxSig.value.nonce, maxSig.signature))
        .to.emit(vault, "CheckedIn");
      expect(await vault.lastCheckIn()).to.equal(BigInt(maxTs));
      expect(await vault.nonce()).to.equal(2n);
    });

    it("enforces exact deadline boundary, late check-in, pause independence, and freezes everything after Executed", async function () {
      const { owner, keeper, benes, token, vault } = await deployProdVault({
        activate: true,
        intervalDays: 14,
        graceDays: 7,
      });
      await (await fundCallback(token, vault, owner, 5_000_000n)).wait();

      const dl = Number(await vault.deadline());
      await mineAt(dl - 1);
      await expect(vault.connect(keeper).executeSuccession()).to.be.revertedWithCustomError(vault, "NotEligible");

      // Schedule change recalculates from lastCheckIn, not block.timestamp
      const last = await vault.lastCheckIn();
      await (await vault.connect(owner).setSchedule(7, 3)).wait();
      expect(await vault.deadline()).to.equal(last + 10n * BigInt(DAY));

      // Late check-in after deadline accepted before execution
      await advance(30 * DAY);
      await (await vault.connect(owner).checkIn()).wait();
      await expect(vault.connect(keeper).executeSuccession()).to.be.revertedWithCustomError(vault, "NotEligible");

      // Succession pause blocks execution while overdue; unpausing makes it immediately executable
      await (await vault.connect(owner).setSuccessionPaused(true)).wait();
      await advance(15 * DAY);
      await expect(vault.connect(keeper).executeSuccession()).to.be.revertedWithCustomError(vault, "SuccessionPaused");

      await (await vault.connect(owner).setSuccessionPaused(false)).wait();
      await expect(vault.connect(keeper).executeSuccession()).to.emit(vault, "SuccessionExecuted");
      expect(await vault.status()).to.equal(2n); // Executed
      expect(await tokenBalance(token, benes[0].address)).to.equal(5_000_000n);

      // Everything is frozen permanently after Executed
      await expect(vault.connect(keeper).executeSuccession.staticCall()).to.be.revertedWithCustomError(vault, "AlreadyExecuted");
      await expect(vault.connect(owner).checkIn.staticCall()).to.be.revertedWithCustomError(vault, "AlreadyExecuted");
      await expect(vault.connect(owner).setDepositsPaused.staticCall(true)).to.be.revertedWithCustomError(vault, "AlreadyExecuted");
      await expect(vault.connect(owner).setWithdrawalsPaused.staticCall(true)).to.be.revertedWithCustomError(vault, "AlreadyExecuted");
      await expect(vault.connect(owner).setSuccessionPaused.staticCall(true)).to.be.revertedWithCustomError(vault, "AlreadyExecuted");
      await expect(vault.connect(owner).setReserveBps.staticCall(5000)).to.be.revertedWithCustomError(vault, "AlreadyExecuted");
      await expect(vault.connect(owner).setSchedule.staticCall(14, 7)).to.be.revertedWithCustomError(vault, "AlreadyExecuted");
    });
  });

  describe("5. Five-beneficiary atomic distribution, rollback & HCU budget", function () {
    it("distributes atomically to 5 recipients with final-beneficiary remainder within Chain 97 HCU limits", async function () {
      const { owner, keeper, benes, token, vault } = await deployProdVault({ activate: true, beneCount: 5 });
      const total = 100_000_003n; // odd number to verify remainder routing

      // Pre-initialize all 5 recipient balances for worst-case HCU measurement
      for (const b of benes) await mint(token, b.address, 1n);
      await (await fundCallback(token, vault, owner, total)).wait();
      await advance(22 * DAY);

      const receipt = await (await vault.connect(keeper).executeSuccession()).wait();
      const h = logHcu("PROD FamilyVault executeSuccession (5 recipients, worst-case)", receipt);
      expect(h.globalHCU).to.be.lt(HCU_GLOBAL_LIMIT);
      expect(h.maxHCUDepth).to.be.lt(HCU_DEPTH_LIMIT);

      const bps = BPS_SETS[5];
      let sumNonFinal = 0n;
      for (let i = 0; i < 4; i++) {
        const expected = (total * BigInt(bps[i])) / 10000n;
        sumNonFinal += expected;
        expect(await tokenBalance(token, benes[i].address)).to.equal(1n + expected);
      }
      expect(await tokenBalance(token, benes[4].address)).to.equal(1n + (total - sumNonFinal));
      expect(await tokenBalance(token, await vault.getAddress())).to.equal(0n);
    });

    it("rolls back all 4 prior transfers and status when the 5th recipient reverts", async function () {
      const { owner, keeper, benes, token, vault } = await deployProdVault({ activate: true, beneCount: 5 });
      await (await fundCallback(token, vault, owner, 50_000_000n)).wait();
      await (await token.setBlockedReceiver(benes[4].address)).wait();
      await advance(22 * DAY);

      await expect(vault.connect(keeper).executeSuccession()).to.be.revertedWithCustomError(
        token,
        "PocBlockedReceiver"
      );

      // Entire tx rolled back: vault remains Active and holds full balance
      expect(await vault.status()).to.equal(1n);
      expect(await tokenBalance(token, await vault.getAddress())).to.equal(50_000_000n);
      for (let i = 0; i < 5; i++) {
        expect(await tokenBalance(token, benes[i].address)).to.equal(0n);
      }

      // Clean retry after unblocking succeeds
      await (await token.setBlockedReceiver(ethers.ZeroAddress)).wait();
      await (await vault.connect(keeper).executeSuccession()).wait();
      expect(await vault.status()).to.equal(2n);
      expect(await tokenBalance(token, await vault.getAddress())).to.equal(0n);
    });

    it("exposes zero admin/rescue/sweep/upgrade functions and leaks zero amounts/emails in events", async function () {
      const { vault } = await deployProdVault();
      const fnNames = vault.interface.fragments
        .filter((f: any) => f.type === "function")
        .map((f: any) => f.name.toLowerCase());
      for (const forbidden of ["rescue", "sweep", "admin", "upgrade", "emergency", "withdrawall", "transferownership"]) {
        expect(fnNames.some((n: string) => n.includes(forbidden))).to.equal(false);
      }

      const eventInputs = vault.interface.fragments
        .filter((f: any) => f.type === "event")
        .flatMap((e: any) => e.inputs.map((i: any) => `${e.name}.${i.name}`.toLowerCase()));
      for (const bad of ["amount", "email", "balance", "allocation"]) {
        expect(eventInputs.some((n: string) => n.includes(bad))).to.equal(false);
      }
    });
  });

  describe("6. Succession lifecycle hardening (M8)", function () {
    it("enforces grace period, executes at exact deadline, zeroes buckets, and restricts beneficiary user-decryption", async function () {
      const { owner, keeper, attacker, benes, token, vault } = await deployProdVault({
        activate: true,
        reserveBps: 7000,
        intervalDays: 14,
        graceDays: 7,
        beneCount: 2,
      });
      const total = 100_000_000n; // 100 cUSDC (70M Protected / 30M Available)
      await (await fundCallback(token, vault, owner, total)).wait();

      const lastCheckIn = await vault.lastCheckIn();
      const intervalSeconds = await vault.intervalSeconds();
      const dl = await vault.deadline();
      expect(dl).to.equal(lastCheckIn + intervalSeconds + (await vault.graceSeconds()));

      // A. Grace period enforcement: reverts right after interval elapses and at deadline - 1
      await mineAt(Number(lastCheckIn + intervalSeconds + 1n));
      await expect(vault.connect(keeper).executeSuccession()).to.be.revertedWithCustomError(vault, "NotEligible");

      await mineAt(Number(dl - 1n));
      await expect(vault.connect(keeper).executeSuccession()).to.be.revertedWithCustomError(vault, "NotEligible");

      // B. Exact deadline boundary: set next block timestamp to exactly deadline()
      await ethers.provider.send("evm_setNextBlockTimestamp", [Number(dl)]);
      const execTx = await vault.connect(keeper).executeSuccession();
      await expect(execTx).to.emit(vault, "SuccessionExecuted");
      const execBlock = await ethers.provider.getBlock(execTx.blockNumber!);
      expect(BigInt(execBlock!.timestamp)).to.equal(dl);

      // C. Post-execution bucket state & exact payouts
      expect(await vault.status()).to.equal(2n); // Executed
      expect(await dec(await vault.protectedHandle())).to.equal(0n);
      expect(await dec(await vault.availableHandle())).to.equal(0n);
      expect(await tokenBalance(token, await vault.getAddress())).to.equal(0n);
      expect(await tokenBalance(token, benes[0].address)).to.equal(60_000_000n);
      expect(await tokenBalance(token, benes[1].address)).to.equal(40_000_000n);

      // D. Beneficiary decryption authorization: each beneficiary can user-decrypt their own balance; attacker cannot
      const tokenAddr = await token.getAddress();
      const expected = [60_000_000n, 40_000_000n];
      for (let i = 0; i < 2; i++) {
        const handle = await token.confidentialBalanceOf(benes[i].address);
        const clear = await fhevm.userDecryptEuint(FhevmType.euint64, handle, tokenAddr, benes[i]);
        expect(clear).to.equal(expected[i]);

        let attackerBlocked = false;
        try {
          await fhevm.userDecryptEuint(FhevmType.euint64, handle, tokenAddr, attacker);
        } catch {
          attackerBlocked = true;
        }
        expect(attackerBlocked).to.equal(true);
      }
    });
  });
});
