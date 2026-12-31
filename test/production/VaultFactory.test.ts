import { expect } from "chai";
import { ethers } from "hardhat";

describe("Production — VaultFactory", function () {
  async function deployFactoryFixture() {
    const [owner1, owner2, attacker] = await ethers.getSigners();
    const Token = await ethers.getContractFactory("PocMockToken");
    const token = await Token.deploy();
    await token.waitForDeployment();

    const Factory = await ethers.getContractFactory("VaultFactory");
    const factory = await Factory.deploy(await token.getAddress());
    await factory.waitForDeployment();

    return { owner1, owner2, attacker, token, factory };
  }

  it("rejects zero token address and EOA token address", async function () {
    const [owner1] = await ethers.getSigners();
    const Factory = await ethers.getContractFactory("VaultFactory");
    await expect(Factory.deploy(ethers.ZeroAddress)).to.be.revertedWithCustomError(Factory, "ZeroTokenAddress");
    await expect(Factory.deploy(owner1.address)).to.be.revertedWithCustomError(Factory, "InvalidTokenCode");
  });

  it("creates a default vault (70% reserve, 14d interval, 7d grace) bound to msg.sender", async function () {
    const { owner1, token, factory } = await deployFactoryFixture();
    const tx = await factory.connect(owner1).createDefaultVault();
    const receipt = await tx.wait();

    const vaultAddr = await factory.vaultOf(owner1.address);
    expect(vaultAddr).to.not.equal(ethers.ZeroAddress);
    expect(await factory.vaultCount()).to.equal(1n);
    expect(await factory.vaultAt(0)).to.equal(vaultAddr);

    await expect(tx).to.emit(factory, "VaultCreated").withArgs(owner1.address, vaultAddr, 0n);

    const vault = await ethers.getContractAt("FamilyVault", vaultAddr);
    expect(await vault.owner()).to.equal(owner1.address);
    expect(await vault.factory()).to.equal(await factory.getAddress());
    expect(await vault.token()).to.equal(await token.getAddress());
    expect(await vault.status()).to.equal(0n); // VaultStatus.Created
    expect(await vault.reserveBps()).to.equal(7000);
    expect(await vault.intervalSeconds()).to.equal(14n * 86400n);
    expect(await vault.graceSeconds()).to.equal(7n * 86400n);
    expect(receipt?.status).to.equal(1);
  });

  it("creates custom vaults within bounds and rejects out-of-range settings", async function () {
    const { owner1, owner2, factory } = await deployFactoryFixture();

    await expect(factory.connect(owner1).createVault(999, 14, 7)).to.be.revertedWithCustomError(
      factory,
      "InvalidReserve"
    );
    await expect(factory.connect(owner1).createVault(9001, 14, 7)).to.be.revertedWithCustomError(
      factory,
      "InvalidReserve"
    );
    await expect(factory.connect(owner1).createVault(5000, 6, 7)).to.be.revertedWithCustomError(
      factory,
      "InvalidSchedule"
    );
    await expect(factory.connect(owner1).createVault(5000, 91, 7)).to.be.revertedWithCustomError(
      factory,
      "InvalidSchedule"
    );
    await expect(factory.connect(owner1).createVault(5000, 14, 2)).to.be.revertedWithCustomError(
      factory,
      "InvalidSchedule"
    );
    await expect(factory.connect(owner1).createVault(5000, 14, 31)).to.be.revertedWithCustomError(
      factory,
      "InvalidSchedule"
    );

    await (await factory.connect(owner1).createVault(1000, 7, 3)).wait();
    await (await factory.connect(owner2).createVault(9000, 90, 30)).wait();
    expect(await factory.vaultCount()).to.equal(2n);
  });

  it("enforces strictly one vault per owner", async function () {
    const { owner1, factory } = await deployFactoryFixture();
    await (await factory.connect(owner1).createDefaultVault()).wait();
    const existing = await factory.vaultOf(owner1.address);

    await expect(factory.connect(owner1).createDefaultVault())
      .to.be.revertedWithCustomError(factory, "VaultAlreadyExists")
      .withArgs(owner1.address, existing);
    await expect(factory.connect(owner1).createVault(5000, 30, 10))
      .to.be.revertedWithCustomError(factory, "VaultAlreadyExists")
      .withArgs(owner1.address, existing);
  });

  it("isolates multiple owners and never exposes a createVaultFor(other) path", async function () {
    const { owner1, owner2, factory } = await deployFactoryFixture();
    await (await factory.connect(owner1).createDefaultVault()).wait();
    await (await factory.connect(owner2).createDefaultVault()).wait();

    const v1 = await factory.vaultOf(owner1.address);
    const v2 = await factory.vaultOf(owner2.address);
    expect(v1).to.not.equal(v2);

    const fnNames = factory.interface.fragments
      .filter((f: any) => f.type === "function")
      .map((f: any) => f.name)
      .sort();
    expect(fnNames).to.deep.equal(["createDefaultVault", "createVault", "token", "vaultAt", "vaultCount", "vaultOf"]);
  });

  it("verifies production EverkeepFhevmConfigLib directly (97 BNB, 31337 local, unsupported reverts)", async function () {
    const Probe = await ethers.getContractFactory("ProductionConfigProbe");
    const probe = await Probe.deploy();
    await probe.waitForDeployment();

    // Chain 97 — verified BNB Smart Chain Testnet hosts & protocol ID 10001
    const cfg97 = await probe.configFor(97);
    expect(cfg97.acl).to.equal("0x9Adac873Ae2f737AF011f0778305Cff0B220ac36");
    expect(cfg97.executor).to.equal("0x24f6bBCd97E2FE90E43cb9C32B89A9828d8Ece08");
    expect(cfg97.kms).to.equal("0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB");
    expect(cfg97.protocolId).to.equal(10001n);

    // Chain 31337 — local Hardhat FHEVM mock config matches deployed probe
    const cfgLocal = await probe.configFor(31337);
    expect(cfgLocal.acl).to.not.equal(ethers.ZeroAddress);
    expect(cfgLocal.executor).to.not.equal(ethers.ZeroAddress);
    expect(cfgLocal.kms).to.not.equal(ethers.ZeroAddress);
    expect(await probe.confidentialProtocolId()).to.equal(cfgLocal.protocolId);

    // Unsupported chains (including Ethereum mainnet, BSC mainnet, Polygon, Sepolia)
    for (const badId of [0, 1, 56, 137, 11155111, 31338]) {
      await expect(probe.configFor(badId)).to.be.revertedWithCustomError(probe, "UnsupportedChainId");
    }
  });
});
