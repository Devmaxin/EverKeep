import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  EXPECTED_CHAIN_ID,
  EXPECTED_ENCODED_CONSTRUCTOR_ARG,
  VERIFIED_CUSDC_MOCK,
  MIN_DEPLOYER_TBNB_WEI,
  APPROVED_CANDIDATE_DIR,
  APPROVED_BUILD_INFO_DIR,
  APPROVED_BUILD_INFO_FILE,
  APPROVED_BUILD_INFO_SIZE_BYTES,
  APPROVED_BUILD_INFO_SHA256,
  APPROVED_BYTECODE_SHA256,
  APPROVED_RUNTIME_BYTECODE_SHA256,
  UNREMAPPED_LOCAL_KMS_31337,
  applyGasBuffer,
  encodeAndVerifyConstructorArg,
  runPreflight,
  sha256BytecodeHex,
  validateFeeDataAndBalance,
  verifyArtifactIntegrity,
  verifyBuildInfo,
  verifyBuildInfoRawHash,
} from "./preflight.mjs";
import { createDeploymentServer, loadVerifiedArtifactBundle } from "./server.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..");
const CANDIDATE_ROOT = path.join(REPO_ROOT, ...APPROVED_CANDIDATE_DIR.split("/"));
const ARTIFACT_PATH = path.join(CANDIDATE_ROOT, "VaultFactory.json");
const BUILD_INFO_PATH = path.join(
  REPO_ROOT,
  ...APPROVED_BUILD_INFO_DIR.split("/"),
  APPROVED_BUILD_INFO_FILE
);
const CANONICAL_ARTIFACT_PATH = path.join(REPO_ROOT, "artifacts", "contracts", "VaultFactory.sol", "VaultFactory.json");
const CANONICAL_BUILD_INFO_PATH = path.join(REPO_ROOT, "artifacts", "build-info", "6a7a1f40add5adacfd444ce7beecceec.json");

const realArtifact = JSON.parse(fs.readFileSync(ARTIFACT_PATH, "utf8"));
const realBuildInfo = JSON.parse(fs.readFileSync(BUILD_INFO_PATH, "utf8"));

function baseValidInput() {
  return {
    connectedAddress: "0x96079047dFA1378A8f36837f119fd23cD9173F48",
    chainId: EXPECTED_CHAIN_ID,
    balanceWei: 99_525_572_000_000_000n,
    tokenAddress: VERIFIED_CUSDC_MOCK,
    tokenCode: "0x6080604052",
    decimals: 6,
    protocolId: 10001n,
    supportsErc7984: true,
    artifact: realArtifact,
    constructorArgs: [VERIFIED_CUSDC_MOCK],
  };
}

// ---- M7 Candidate Artifact & Decoded-Byte SHA-256 Tests ----

test("passes all 10 preflight checks with exact approved M7 VaultFactory candidate hashes", async () => {
  const res = await runPreflight(baseValidInput());
  assert.equal(res.ok, true, `Unexpected errors: ${res.errors.join("; ")}`);
  assert.equal(res.checks.length, 10);
  assert.equal(res.actualSha256, APPROVED_BYTECODE_SHA256);
  assert.equal(res.expectedSha256, APPROVED_BYTECODE_SHA256);
  assert.equal(res.actualRuntimeSha256, APPROVED_RUNTIME_BYTECODE_SHA256);
  assert.equal(res.expectedRuntimeSha256, APPROVED_RUNTIME_BYTECODE_SHA256);
  assert.deepEqual(res.constructorArgs, [VERIFIED_CUSDC_MOCK]);
  assert.equal(res.encodedConstructorArg, EXPECTED_ENCODED_CONSTRUCTOR_ARG);
});

test("rejects modified creation bytecode and modified runtime bytecode", async () => {
  const tamperedCreation = { ...realArtifact, bytecode: realArtifact.bytecode + "00" };
  const creationRes = await verifyArtifactIntegrity(tamperedCreation);
  assert.equal(creationRes.ok, false);
  assert.notEqual(creationRes.actualSha256, APPROVED_BYTECODE_SHA256);
  assert.ok(creationRes.errors.some((e) => e.includes("Creation bytecode SHA-256")));

  const tamperedRuntime = { ...realArtifact, deployedBytecode: realArtifact.deployedBytecode + "00" };
  const runtimeRes = await verifyArtifactIntegrity(tamperedRuntime);
  assert.equal(runtimeRes.ok, false);
  assert.notEqual(runtimeRes.actualRuntimeSha256, APPROVED_RUNTIME_BYTECODE_SHA256);
  assert.ok(runtimeRes.errors.some((e) => e.includes("Runtime bytecode SHA-256")));
});

test("rejects legacy canonical VaultFactory artifact (missing 900s SignatureExpiryTooFar selector)", async () => {
  const legacyArtifact = JSON.parse(fs.readFileSync(CANONICAL_ARTIFACT_PATH, "utf8"));
  const res = await verifyArtifactIntegrity(legacyArtifact);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes("SignatureExpiryTooFar")));
});

test("rejects wrong contract identity, unresolved linkReferences, and remapped mock KMS", async () => {
  const familyVaultPath = path.join(CANDIDATE_ROOT, "FamilyVault.json");
  const familyVaultArtifact = JSON.parse(fs.readFileSync(familyVaultPath, "utf8"));
  assert.equal((await verifyArtifactIntegrity(familyVaultArtifact)).ok, false);

  const linked = { ...realArtifact, linkReferences: { "lib.sol": { Foo: [] } } };
  assert.equal((await verifyArtifactIntegrity(linked)).ok, false);

  const remapped = {
    ...realArtifact,
    bytecode: realArtifact.bytecode.toLowerCase().replaceAll(UNREMAPPED_LOCAL_KMS_31337, "be0e383937d564d7ff0bc3b46c51f0bf8d5c311a"),
  };
  assert.equal((await verifyArtifactIntegrity(remapped)).ok, false);
});

// ---- Deterministic M7 Build-Info Tests ----

test("verifies the exact approved M7 build-info raw SHA-256, size, and server loader", async () => {
  const rawBytes = fs.readFileSync(BUILD_INFO_PATH);
  assert.equal(rawBytes.byteLength, APPROVED_BUILD_INFO_SIZE_BYTES);
  const rawRes = await verifyBuildInfoRawHash(rawBytes);
  assert.equal(rawRes.ok, true, `Unexpected raw hash errors: ${rawRes.errors.join("; ")}`);
  assert.equal(rawRes.actualSha256, APPROVED_BUILD_INFO_SHA256);

  const biRes = verifyBuildInfo(realBuildInfo, APPROVED_BUILD_INFO_FILE, realArtifact, APPROVED_BUILD_INFO_DIR);
  assert.equal(biRes.ok, true, `Unexpected build-info errors: ${biRes.errors.join("; ")}`);

  const bundle = await loadVerifiedArtifactBundle();
  assert.equal(bundle.metadata.profile, "M7_CANDIDATE");
  assert.equal(bundle.metadata.buildInfoFile, APPROVED_BUILD_INFO_FILE);
  assert.equal(bundle.metadata.buildInfoSha256, APPROVED_BUILD_INFO_SHA256);
  assert.equal(bundle.metadata.bytecodeSha256, APPROVED_BYTECODE_SHA256);
  assert.equal(bundle.metadata.runtimeBytecodeSha256, APPROVED_RUNTIME_BYTECODE_SHA256);
  assert.equal(bundle.metadata.encodedConstructorArg, EXPECTED_ENCODED_CONSTRUCTOR_ARG);
});

test("rejects 1-byte modified M7 build-info raw bytes", async () => {
  const rawBytes = fs.readFileSync(BUILD_INFO_PATH);
  const modified = Buffer.from(rawBytes);
  modified[modified.length - 1] = modified[modified.length - 1] === 0x20 ? 0x0a : 0x20;

  const rawRes = await verifyBuildInfoRawHash(modified);
  assert.equal(rawRes.ok, false);
  assert.notEqual(rawRes.actualSha256, APPROVED_BUILD_INFO_SHA256);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "everkeep-m7-bi-"));
  const fakePath = path.join(tmpDir, APPROVED_BUILD_INFO_FILE);
  try {
    fs.writeFileSync(fakePath, modified);
    await assert.rejects(
      () => loadVerifiedArtifactBundle({ buildInfoPath: fakePath }),
      /Build-info raw SHA-256 mismatch/
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("rejects wrong build-info filename, wrong directory, missing file, and canonical artifact fallback", async () => {
  assert.equal(verifyBuildInfo(realBuildInfo, "6a7a1f40add5adacfd444ce7beecceec.json", realArtifact).ok, false);
  assert.equal(
    verifyBuildInfo(realBuildInfo, APPROVED_BUILD_INFO_FILE, realArtifact, "artifacts/build-info").ok,
    false
  );

  await assert.rejects(
    () => loadVerifiedArtifactBundle({ buildInfoPath: path.join(CANDIDATE_ROOT, "build-info", "missing.json") }),
    /Refusing to fall back/
  );

  await assert.rejects(
    () =>
      loadVerifiedArtifactBundle({
        artifactPath: CANONICAL_ARTIFACT_PATH,
        buildInfoPath: CANONICAL_BUILD_INFO_PATH,
      }),
    /Legacy canonical artifact paths are forbidden/
  );
});

test("rejects incorrect compiler version, EVM, viaIR, optimizer, remappings, or bytecode mismatch", () => {
  assert.equal(
    verifyBuildInfo({ ...realBuildInfo, solcLongVersion: "0.8.26+commit.8a97fa7a" }, APPROVED_BUILD_INFO_FILE, realArtifact).ok,
    false
  );
  assert.equal(
    verifyBuildInfo(
      { ...realBuildInfo, input: { ...realBuildInfo.input, settings: { ...realBuildInfo.input.settings, evmVersion: "paris" } } },
      APPROVED_BUILD_INFO_FILE,
      realArtifact
    ).ok,
    false
  );
  assert.equal(
    verifyBuildInfo(
      { ...realBuildInfo, input: { ...realBuildInfo.input, settings: { ...realBuildInfo.input.settings, viaIR: false } } },
      APPROVED_BUILD_INFO_FILE,
      realArtifact
    ).ok,
    false
  );
  assert.equal(
    verifyBuildInfo(
      { ...realBuildInfo, input: { ...realBuildInfo.input, settings: { ...realBuildInfo.input.settings, optimizer: { enabled: true, runs: 1000 } } } },
      APPROVED_BUILD_INFO_FILE,
      realArtifact
    ).ok,
    false
  );
  assert.equal(
    verifyBuildInfo(
      { ...realBuildInfo, input: { ...realBuildInfo.input, settings: { ...realBuildInfo.input.settings, remappings: ["@fhevm/=fhevmTemp/@fhevm/"] } } },
      APPROVED_BUILD_INFO_FILE,
      realArtifact
    ).ok,
    false
  );
  assert.equal(verifyBuildInfo(realBuildInfo, APPROVED_BUILD_INFO_FILE, { ...realArtifact, bytecode: realArtifact.bytecode + "ff" }).ok, false);
});

// ---- Constructor Encoding & Typo Rejection Tests ----

test("enforces exact cUSDCMock constructor arg and rejects known typo ...cefe9e78", async () => {
  const ok = encodeAndVerifyConstructorArg(VERIFIED_CUSDC_MOCK);
  assert.equal(ok.ok, true);
  assert.equal(ok.encoded, EXPECTED_ENCODED_CONSTRUCTOR_ARG);

  // Known prompt typo ...cefe9e78 MUST be rejected
  assert.equal(encodeAndVerifyConstructorArg("0xbd875fbc6048461f703691793049da082cefe9e78").ok, false);

  for (const badArgs of [
    undefined,
    null,
    VERIFIED_CUSDC_MOCK,
    [],
    [VERIFIED_CUSDC_MOCK, VERIFIED_CUSDC_MOCK],
    ["0xbd875fbc6048461f703691793049da082cefe9e78"],
    ["0x0000000000000000000000000000000000000001"],
  ]) {
    const input = baseValidInput();
    if (badArgs === undefined) delete input.constructorArgs;
    else input.constructorArgs = badArgs;
    const res = await runPreflight(input);
    assert.equal(res.ok, false);
    assert.equal(res.checks.find((c) => c.id === "constructorArgs").passed, false);
    assert.equal(res.constructorArgs, null);
  }
});

test("deployment transaction data equals M7 creation bytecode + exact encoded constructor arg", async () => {
  const bundle = await loadVerifiedArtifactBundle();
  const fullData = bundle.artifact.bytecode + bundle.metadata.encodedConstructorArg;
  assert.equal((fullData.length - 2) / 2, 19_676);
  assert.equal(bundle.metadata.fullInitcodeWithArgBytes, 19_676);
  assert.ok(fullData.endsWith(EXPECTED_ENCODED_CONSTRUCTOR_ARG));
  assert.equal(await sha256BytecodeHex(bundle.artifact.bytecode), APPROVED_BYTECODE_SHA256);
});

// ---- Network, Wallet, Balance & Fee Regression Tests ----

test("rejects disconnected wallet, wrong network, insufficient balance, and invalid token checks", async () => {
  assert.equal((await runPreflight({ ...baseValidInput(), connectedAddress: null })).ok, false);
  for (const badChain of [1, 56, 137, 11155111, 31337]) {
    assert.equal((await runPreflight({ ...baseValidInput(), chainId: badChain })).ok, false);
  }
  assert.equal((await runPreflight({ ...baseValidInput(), balanceWei: MIN_DEPLOYER_TBNB_WEI - 1n })).ok, false);
  assert.equal((await runPreflight({ ...baseValidInput(), tokenAddress: "0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC" })).ok, false);
  assert.equal((await runPreflight({ ...baseValidInput(), tokenCode: "0x" })).ok, false);
  assert.equal((await runPreflight({ ...baseValidInput(), decimals: 18 })).ok, false);
  assert.equal((await runPreflight({ ...baseValidInput(), protocolId: 99999n })).ok, false);
  assert.equal((await runPreflight({ ...baseValidInput(), supportsErc7984: false })).ok, false);
});

// ---- HTTP Server /artifact.json Tests ----

async function withServer(bundleOptions, fn) {
  const srv = createDeploymentServer(bundleOptions);
  await new Promise((resolve) => srv.listen(0, "127.0.0.1", resolve));
  const { port } = srv.address();
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve) => srv.close(resolve));
  }
}

test("HTTP GET /artifact.json serves verified M7 candidate and returns sanitized 500 on tampering or missing files", async () => {
  await withServer({}, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/artifact.json`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.metadata.profile, "M7_CANDIDATE");
    assert.equal(body.metadata.buildInfoFile, APPROVED_BUILD_INFO_FILE);
    assert.equal(body.metadata.buildInfoSha256, APPROVED_BUILD_INFO_SHA256);
    assert.equal(body.metadata.bytecodeSha256, APPROVED_BYTECODE_SHA256);
    assert.equal(body.metadata.runtimeBytecodeSha256, APPROVED_RUNTIME_BYTECODE_SHA256);
    assert.equal(body.metadata.encodedConstructorArg, EXPECTED_ENCODED_CONSTRUCTOR_ARG);
  });

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "everkeep-m7-http-"));
  try {
    const rawBytes = fs.readFileSync(BUILD_INFO_PATH);
    const modified = Buffer.from(rawBytes);
    modified[modified.length - 1] = modified[modified.length - 1] === 0x20 ? 0x0a : 0x20;
    const tamperedBi = path.join(tmpDir, APPROVED_BUILD_INFO_FILE);
    fs.writeFileSync(tamperedBi, modified);

    await withServer({ buildInfoPath: tamperedBi }, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/artifact.json`);
      assert.equal(res.status, 500);
      const text = await res.text();
      assert.ok(text.includes("Build-info raw SHA-256 mismatch"));
      assert.equal(text.includes(tmpDir), false);
      assert.equal(/[A-Za-z]:\\/.test(text), false);
      assert.throws(() => JSON.parse(text));
    });

    await withServer({ buildInfoPath: path.join(tmpDir, "missing.json") }, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/artifact.json`);
      assert.equal(res.status, 500);
      const text = await res.text();
      assert.ok(text.includes("Refusing to fall back"));
      assert.equal(/[A-Za-z]:\\/.test(text), false);
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("validateFeeDataAndBalance and applyGasBuffer enforce fail-closed fee checks and +20% buffer", () => {
  const gasEst = 4_000_000n;
  const buffered = applyGasBuffer(gasEst);
  assert.equal(buffered, 4_800_000n);
  assert.throws(() => applyGasBuffer(0n));

  const richBalance = 99_525_572_000_000_000n;
  for (const badFee of [undefined, null, {}, { gasPrice: null }, { gasPrice: 0n }, { gasPrice: -1n }]) {
    assert.equal(validateFeeDataAndBalance(badFee, buffered, richBalance).ok, false);
  }
  assert.equal(validateFeeDataAndBalance({ gasPrice: 100_000_000n }, 0n, richBalance).ok, false);
  assert.equal(validateFeeDataAndBalance({ gasPrice: 100_000_000n }, buffered, 100n).ok, false);
  assert.equal(validateFeeDataAndBalance({ gasPrice: 100_000_000n }, buffered, richBalance).ok, true);
});
