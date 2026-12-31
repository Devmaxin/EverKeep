export const EXPECTED_CHAIN_ID = 97;
export const VERIFIED_CUSDC_MOCK = "0xbD875FBC6048461f703691793049Da082CeF9e78";
export const EXPECTED_ENCODED_CONSTRUCTOR_ARG =
  "000000000000000000000000bd875fbc6048461f703691793049da082cef9e78";
export const EXPECTED_DECIMALS = 6;
export const EXPECTED_PROTOCOL_ID = 10001n;
export const ERC7984_INTERFACE_ID = "0x4958f2a4";
export const MIN_DEPLOYER_TBNB_WEI = 15_000_000_000_000_000n; // 0.015 tBNB
export const GAS_LIMIT_BUFFER_NUM = 120n; // +20% conservative safety buffer
export const GAS_LIMIT_BUFFER_DEN = 100n;

// Approved M7 VaultFactory candidate identity (NEVER falls back to canonical artifacts/)
export const APPROVED_CANDIDATE_DIR = "m7/factory-candidate";
export const APPROVED_BUILD_INFO_DIR = "m7/factory-candidate/build-info";
export const APPROVED_BUILD_INFO_FILE = "2974d71ebea524c31d85e1980763518a.json";
export const APPROVED_BUILD_INFO_SIZE_BYTES = 16_667_104;
export const APPROVED_BUILD_INFO_SHA256 =
  "2ab5f341822922db08b1b122acaa8cce0822ae61937dac09dde17e75270665ec";

// Creation bytecode SHA-256 (decoded bytes & UTF-8 0x-prefixed hex string)
export const APPROVED_BYTECODE_SHA256 =
  "ed25a9df7dda80efa524f637ce09efb4686ccc25db82ad24a2574d36c8666898";
export const APPROVED_BYTECODE_HEX_SHA256 =
  "11a5158ac4b216803d3556d9cef4d437c7c67af039e8e9140291adfab0060dc2";

// Runtime bytecode SHA-256 (decoded bytes & UTF-8 0x-prefixed hex string)
export const APPROVED_RUNTIME_BYTECODE_SHA256 =
  "36e916a9c41e362b790c9156735a70b7876208696b2ef84896cd42d9363f51e1";
export const APPROVED_RUNTIME_HEX_SHA256 =
  "d6a461e565acbf64eb0216b08f39594394aab0b74e74baac883453a211fe58a3";

export const APPROVED_SOLC_LONG_VERSION = "0.8.27+commit.40a35a09";
export const APPROVED_EVM_VERSION = "cancun";
export const APPROVED_OPTIMIZER_RUNS = 200;
export const SIGNATURE_EXPIRY_TOO_FAR_SELECTOR = "85dd73cb";

export const HISTORICAL_CANONICAL_FACTORY = "0x5f4AE696aC5ba2456B3F5BEAC07CB83eFa3d4B94";

export const BNB_HOST_ADDRESSES = Object.freeze({
  acl: "0x9adac873ae2f737af011f0778305cff0b220ac36",
  executor: "0x24f6bbcd97e2fe90e43cb9c32b89a9828d8ece08",
  kms: "0x1f7cad0c05fded5f988683adfdb4f242b310cdcb",
  cusdc: "0xbd875fbc6048461f703691793049da082cef9e78",
});
export const UNREMAPPED_LOCAL_KMS_31337 = "901f8942346f7ab3a01f6d7613119bca447bb030";

/**
 * Validates and decodes an even-length hex string (with optional `0x` prefix) into bytes.
 */
export function decodeBytecodeHex(hexStr) {
  if (typeof hexStr !== "string") {
    throw new Error("Bytecode must be a string.");
  }
  const trimmed = hexStr.trim();
  const clean = trimmed.startsWith("0x") || trimmed.startsWith("0X") ? trimmed.slice(2) : trimmed;
  if (clean.length === 0 || clean.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(clean)) {
    throw new Error("Bytecode is not valid even-length hexadecimal.");
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/**
 * Encodes and strictly validates the sole VaultFactory constructor argument (`address token_`).
 * Rejects any address other than VERIFIED_CUSDC_MOCK (including known typo ...cefe9e78).
 */
export function encodeAndVerifyConstructorArg(tokenAddress) {
  if (typeof tokenAddress !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(tokenAddress.trim())) {
    return { ok: false, encoded: null, error: `Invalid constructor token address: ${String(tokenAddress)}.` };
  }
  const clean = tokenAddress.trim().toLowerCase();
  if (clean !== VERIFIED_CUSDC_MOCK.toLowerCase()) {
    return {
      ok: false,
      encoded: null,
      error: `Constructor token address mismatch: got ${tokenAddress}, expected ${VERIFIED_CUSDC_MOCK}.`,
    };
  }
  const encoded = clean.slice(2).padStart(64, "0");
  if (encoded !== EXPECTED_ENCODED_CONSTRUCTOR_ARG) {
    return {
      ok: false,
      encoded: null,
      error: `Encoded constructor arg mismatch: got ${encoded}, expected ${EXPECTED_ENCODED_CONSTRUCTOR_ARG}.`,
    };
  }
  return { ok: true, encoded, error: null };
}

/**
 * Applies a conservative +20% gas limit safety buffer (rounded up).
 */
export function applyGasBuffer(gasEst) {
  const est = BigInt(gasEst);
  if (est <= 0n) throw new Error("Gas estimate must be positive.");
  return (est * GAS_LIMIT_BUFFER_NUM + (GAS_LIMIT_BUFFER_DEN - 1n)) / GAS_LIMIT_BUFFER_DEN;
}

/**
 * Fail-closed validator for live fee data, gas estimate, and deployer balance.
 */
export function validateFeeDataAndBalance(feeData, gasEst, balanceWei) {
  const rawPrice = feeData && typeof feeData === "object" ? (feeData.gasPrice ?? feeData.maxFeePerGas) : null;
  if (rawPrice === null || rawPrice === undefined) {
    return {
      ok: false,
      error: "Deployment fee data could not be verified (gas price is missing or unavailable).",
    };
  }
  let gasPrice;
  try {
    gasPrice = BigInt(rawPrice);
  } catch {
    return {
      ok: false,
      error: "Deployment fee data could not be verified (gas price is invalid).",
    };
  }
  if (gasPrice <= 0n) {
    return {
      ok: false,
      error: "Deployment fee data could not be verified (gas price must be greater than 0).",
    };
  }

  let estGas;
  try {
    estGas = BigInt(gasEst);
  } catch {
    return {
      ok: false,
      error: "Deployment gas estimate could not be verified.",
    };
  }
  if (estGas <= 0n) {
    return {
      ok: false,
      error: "Deployment gas estimate must be greater than 0.",
    };
  }

  let balWei;
  try {
    balWei = BigInt(balanceWei);
  } catch {
    return {
      ok: false,
      error: "Deployer tBNB balance could not be verified.",
    };
  }

  const estFeeWei = estGas * gasPrice;
  if (balWei < estFeeWei) {
    return {
      ok: false,
      gasPrice,
      estFeeWei,
      error: `Insufficient tBNB for estimated deployment fee (balance wei: ${balWei.toString()} < estimated fee wei: ${estFeeWei.toString()}).`,
    };
  }

  return { ok: true, gasPrice, estFeeWei, error: null };
}

/**
 * Computes lowercase hex SHA-256 of raw bytes (Uint8Array / Buffer) without reserialization.
 */
export async function sha256BytesHex(rawBytes) {
  const bytes = rawBytes instanceof Uint8Array ? rawBytes : new TextEncoder().encode(String(rawBytes));
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Computes lowercase hex SHA-256 of a UTF-8 string using Web Crypto API.
 */
export async function sha256Hex(value) {
  return sha256BytesHex(new TextEncoder().encode(String(value)));
}

/**
 * Hashes the decoded binary bytes of a bytecode hex string (`0x` prefix optional).
 */
export async function sha256BytecodeHex(hexStr) {
  return sha256BytesHex(decodeBytecodeHex(hexStr));
}

/**
 * Verifies the raw bytes of the approved M7 build-info JSON file against the pinned SHA-256 and size.
 */
export async function verifyBuildInfoRawHash(rawBytes) {
  if (!(rawBytes instanceof Uint8Array) || rawBytes.byteLength === 0) {
    return {
      ok: false,
      actualSha256: null,
      expectedSha256: APPROVED_BUILD_INFO_SHA256,
      errors: [`Build-info raw bytes missing or empty (expected=${APPROVED_BUILD_INFO_SHA256}).`],
    };
  }
  const actualSha256 = await sha256BytesHex(rawBytes);
  if (actualSha256 !== APPROVED_BUILD_INFO_SHA256) {
    return {
      ok: false,
      actualSha256,
      expectedSha256: APPROVED_BUILD_INFO_SHA256,
      errors: [
        `Build-info raw SHA-256 mismatch: actual=${actualSha256}, expected=${APPROVED_BUILD_INFO_SHA256}.`,
      ],
    };
  }
  return {
    ok: true,
    actualSha256,
    expectedSha256: APPROVED_BUILD_INFO_SHA256,
    errors: [],
  };
}

export function verifyBuildInfo(buildInfo, fileName, artifact, buildInfoDir = APPROVED_BUILD_INFO_DIR) {
  const errors = [];
  if (fileName !== APPROVED_BUILD_INFO_FILE) {
    errors.push(`Build-info file mismatch: got "${String(fileName)}", expected "${APPROVED_BUILD_INFO_FILE}".`);
  }
  const normalizedDir = String(buildInfoDir || "").replace(/\\/g, "/").replace(/\/+$/, "");
  if (normalizedDir !== APPROVED_BUILD_INFO_DIR) {
    errors.push(`Build-info directory mismatch: got "${normalizedDir}", expected "${APPROVED_BUILD_INFO_DIR}".`);
  }
  if (!buildInfo || typeof buildInfo !== "object") {
    return { ok: false, errors: [...errors, "Build-info JSON is missing or invalid."] };
  }
  if (buildInfo.solcLongVersion !== APPROVED_SOLC_LONG_VERSION) {
    errors.push(
      `Unexpected solcLongVersion: got "${String(buildInfo.solcLongVersion)}", expected "${APPROVED_SOLC_LONG_VERSION}".`
    );
  }

  const settings = buildInfo.input?.settings || {};
  if (settings.evmVersion !== APPROVED_EVM_VERSION) {
    errors.push(`Unexpected evmVersion: got "${String(settings.evmVersion)}", expected "${APPROVED_EVM_VERSION}".`);
  }
  if (settings.viaIR !== true) {
    errors.push(`Unexpected viaIR setting: got ${String(settings.viaIR)}, expected true.`);
  }
  if (settings.optimizer?.enabled !== true || settings.optimizer?.runs !== APPROVED_OPTIMIZER_RUNS) {
    errors.push(
      `Unexpected optimizer settings: got ${JSON.stringify(settings.optimizer)}, expected {"enabled":true,"runs":${APPROVED_OPTIMIZER_RUNS}}.`
    );
  }

  const remappings = Array.isArray(settings.remappings) ? settings.remappings : [];
  if (remappings.length > 0 || remappings.some((r) => String(r).includes("fhevmTemp"))) {
    errors.push(`Unexpected remappings present: ${JSON.stringify(remappings)}.`);
  }

  const sources = buildInfo.input?.sources || {};
  if (!sources["contracts/VaultFactory.sol"]) {
    errors.push("Build-info missing source contracts/VaultFactory.sol.");
  }
  const zamaSource = sources["@fhevm/solidity/config/ZamaConfig.sol"]?.content || "";
  if (!zamaSource.toLowerCase().includes(UNREMAPPED_LOCAL_KMS_31337)) {
    errors.push(
      "Build-info ZamaConfig.sol missing un-remapped local KMS constant (0x901F...b030); appears compiled with local mock plugin remap."
    );
  }

  if (artifact && typeof artifact.bytecode === "string") {
    const compiledObj =
      buildInfo.output?.contracts?.["contracts/VaultFactory.sol"]?.VaultFactory?.evm?.bytecode?.object;
    const expectedNoPrefix = artifact.bytecode.startsWith("0x") ? artifact.bytecode.slice(2) : artifact.bytecode;
    if (!compiledObj || compiledObj.toLowerCase() !== expectedNoPrefix.toLowerCase()) {
      errors.push("Build-info compiled creation bytecode output does not match VaultFactory.json artifact bytecode.");
    }
    if (typeof artifact.deployedBytecode === "string") {
      const compiledRuntime =
        buildInfo.output?.contracts?.["contracts/VaultFactory.sol"]?.VaultFactory?.evm?.deployedBytecode?.object;
      const expectedRuntimeNoPrefix = artifact.deployedBytecode.startsWith("0x")
        ? artifact.deployedBytecode.slice(2)
        : artifact.deployedBytecode;
      if (!compiledRuntime || compiledRuntime.toLowerCase() !== expectedRuntimeNoPrefix.toLowerCase()) {
        errors.push("Build-info compiled runtime bytecode output does not match VaultFactory.json deployedBytecode.");
      }
    }
  }

  return { ok: errors.length === 0, errors };
}

export async function verifyArtifactIntegrity(artifact) {
  const errors = [];
  if (!artifact || typeof artifact !== "object") {
    return {
      ok: false,
      errors: ["Artifact missing or invalid JSON."],
      actualSha256: null,
      expectedSha256: APPROVED_BYTECODE_SHA256,
      actualRuntimeSha256: null,
      expectedRuntimeSha256: APPROVED_RUNTIME_BYTECODE_SHA256,
    };
  }
  if (artifact.contractName !== "VaultFactory") {
    errors.push(`Unexpected contractName: ${String(artifact.contractName)} (expected VaultFactory).`);
  }
  if (artifact.sourceName !== "contracts/VaultFactory.sol") {
    errors.push(`Unexpected sourceName: ${String(artifact.sourceName)} (expected contracts/VaultFactory.sol).`);
  }
  const ctor = Array.isArray(artifact.abi)
    ? artifact.abi.find((item) => item && item.type === "constructor")
    : null;
  if (!ctor || !Array.isArray(ctor.inputs) || ctor.inputs.length !== 1 || ctor.inputs[0].type !== "address") {
    errors.push("ABI constructor does not match expected signature VaultFactory(address token_).");
  }
  if (typeof artifact.bytecode !== "string" || !artifact.bytecode.startsWith("0x") || artifact.bytecode.length < 10) {
    errors.push("Artifact creation bytecode is missing or malformed.");
  }
  if (
    typeof artifact.deployedBytecode !== "string" ||
    !artifact.deployedBytecode.startsWith("0x") ||
    artifact.deployedBytecode.length < 10
  ) {
    errors.push("Artifact runtime bytecode (deployedBytecode) is missing or malformed.");
  }

  const linkRefs = Object.keys(artifact.linkReferences || {});
  const deployedLinkRefs = Object.keys(artifact.deployedLinkReferences || {});
  if (linkRefs.length > 0 || deployedLinkRefs.length > 0) {
    errors.push(`Artifact has unresolved library links (${[...linkRefs, ...deployedLinkRefs].join(", ")}).`);
  }

  const lowerBytecode = (artifact.bytecode || "").toLowerCase();
  for (const [label, addr] of Object.entries(BNB_HOST_ADDRESSES)) {
    const bare = addr.slice(2).toLowerCase();
    if (!lowerBytecode.includes(bare)) {
      errors.push(`Artifact bytecode missing expected Chain 97 ${label.toUpperCase()} address.`);
    }
  }
  if (!lowerBytecode.includes(UNREMAPPED_LOCAL_KMS_31337)) {
    errors.push(
      "Artifact appears compiled with @fhevm/hardhat-plugin local mock remap (missing un-remapped ZamaConfig 31337 KMS 0x901F...b030)."
    );
  }
  if (!lowerBytecode.includes(SIGNATURE_EXPIRY_TOO_FAR_SELECTOR)) {
    errors.push(
      `Artifact missing M7 SignatureExpiryTooFar selector (0x${SIGNATURE_EXPIRY_TOO_FAR_SELECTOR}); refusing legacy VaultFactory bytecode.`
    );
  }

  let actualSha256 = null;
  try {
    actualSha256 = await sha256BytecodeHex(artifact.bytecode);
  } catch (err) {
    errors.push(`Creation bytecode invalid hex: ${err.message}`);
  }
  if (actualSha256 !== APPROVED_BYTECODE_SHA256) {
    errors.push(
      `Creation bytecode SHA-256 (decoded bytes) mismatch: actual=${String(actualSha256)}, expected=${APPROVED_BYTECODE_SHA256}.`
    );
  }

  let actualRuntimeSha256 = null;
  try {
    actualRuntimeSha256 = await sha256BytecodeHex(artifact.deployedBytecode);
  } catch (err) {
    errors.push(`Runtime bytecode invalid hex: ${err.message}`);
  }
  if (actualRuntimeSha256 !== APPROVED_RUNTIME_BYTECODE_SHA256) {
    errors.push(
      `Runtime bytecode SHA-256 (decoded bytes) mismatch: actual=${String(actualRuntimeSha256)}, expected=${APPROVED_RUNTIME_BYTECODE_SHA256}.`
    );
  }

  return {
    ok: errors.length === 0,
    errors,
    actualSha256,
    expectedSha256: APPROVED_BYTECODE_SHA256,
    actualRuntimeSha256,
    expectedRuntimeSha256: APPROVED_RUNTIME_BYTECODE_SHA256,
  };
}

export async function runPreflight(input) {
  const checks = [];
  const add = (id, label, passed, detail) => {
    checks.push({ id, label, passed: Boolean(passed), detail });
  };

  // 1. Connected wallet exists
  const validAddr =
    typeof input.connectedAddress === "string" &&
    /^0x[0-9a-fA-F]{40}$/.test(input.connectedAddress) &&
    input.connectedAddress.toLowerCase() !== "0x0000000000000000000000000000000000000000";
  add(
    "wallet",
    "Connected wallet exists",
    validAddr,
    validAddr ? input.connectedAddress : "No MetaMask wallet connected."
  );

  // 2. Chain ID is exactly 97
  const chainOk = Number(input.chainId) === EXPECTED_CHAIN_ID;
  add(
    "chain",
    "Chain ID is exactly 97 (BNB Smart Chain Testnet)",
    chainOk,
    chainOk ? "Chain ID 97 verified." : `Connected Chain ID ${String(input.chainId)} is not allowed (must be 97).`
  );

  // 3. Wallet has sufficient tBNB
  let balWei = 0n;
  try {
    balWei = BigInt(input.balanceWei ?? 0n);
  } catch {
    balWei = 0n;
  }
  const balOk = balWei >= MIN_DEPLOYER_TBNB_WEI;
  add(
    "balance",
    "Deployer has sufficient tBNB (>= 0.015 tBNB)",
    balOk,
    balOk
      ? `Balance wei: ${balWei.toString()}`
      : `Insufficient balance (wei: ${balWei.toString()}, need >= ${MIN_DEPLOYER_TBNB_WEI.toString()}).`
  );

  // 4. cUSDCMock address exact match
  const tokenAddrOk =
    typeof input.tokenAddress === "string" &&
    input.tokenAddress.toLowerCase() === VERIFIED_CUSDC_MOCK.toLowerCase();
  add(
    "tokenAddress",
    "cUSDCMock address matches verified deployment",
    tokenAddrOk,
    tokenAddrOk
      ? VERIFIED_CUSDC_MOCK
      : `Address mismatch: got ${String(input.tokenAddress)}, expected ${VERIFIED_CUSDC_MOCK}.`
  );

  // 5. cUSDCMock has deployed bytecode
  const hasCode = typeof input.tokenCode === "string" && input.tokenCode.startsWith("0x") && input.tokenCode.length > 2;
  add(
    "tokenCode",
    "cUSDCMock contract has deployed bytecode",
    hasCode,
    hasCode ? `${(input.tokenCode.length - 2) / 2} bytes` : "No contract bytecode at target address."
  );

  // 6. Decimals equal 6
  const decOk = Number(input.decimals) === EXPECTED_DECIMALS;
  add(
    "decimals",
    "cUSDCMock decimals equal 6",
    decOk,
    decOk ? "6 decimals" : `Unexpected decimals: ${String(input.decimals)} (expected 6).`
  );

  // 7. Confidential protocol ID equals 10001
  let protoOk = false;
  try {
    protoOk = BigInt(input.protocolId ?? -1) === EXPECTED_PROTOCOL_ID;
  } catch {
    protoOk = false;
  }
  add(
    "protocolId",
    "Confidential protocol ID equals 10001",
    protoOk,
    protoOk ? "10001" : `Unexpected protocol ID: ${String(input.protocolId)} (expected 10001).`
  );

  // 8. ERC-7984 interface support
  const erc7984Ok = input.supportsErc7984 === true;
  add(
    "erc7984",
    `ERC-7984 interface supported (${ERC7984_INTERFACE_ID})`,
    erc7984Ok,
    erc7984Ok ? "supportsInterface(0x4958f2a4) == true" : "ERC-7984 interface check failed."
  );

  // 9. M7 Artifact integrity (creation + runtime decoded-byte SHA-256 & 900s selector)
  const artCheck = await verifyArtifactIntegrity(input.artifact);
  add(
    "artifact",
    "Loaded M7 VaultFactory candidate & pinned SHA-256 verified",
    artCheck.ok,
    artCheck.ok
      ? `Creation bytes SHA-256 ${artCheck.actualSha256}; runtime bytes SHA-256 ${artCheck.actualRuntimeSha256}; 900s selector verified.`
      : `${artCheck.errors.join(" ")}`
  );

  // 10. Constructor arguments & ABI encoding match approved production config (FAIL CLOSED)
  const hasArgs = Array.isArray(input.constructorArgs);
  const encRes =
    hasArgs && input.constructorArgs.length === 1
      ? encodeAndVerifyConstructorArg(input.constructorArgs[0])
      : { ok: false, encoded: null, error: "Expected exactly 1 constructor argument." };
  const ctorOk = encRes.ok;
  add(
    "constructorArgs",
    "Constructor argument matches verified cUSDCMock",
    ctorOk,
    ctorOk
      ? `[${VERIFIED_CUSDC_MOCK}] (encoded: ${encRes.encoded})`
      : `Invalid or missing constructor arguments: ${hasArgs ? JSON.stringify(input.constructorArgs) : String(input.constructorArgs)}. ${encRes.error || ""}`.trim()
  );

  const errors = checks.filter((c) => !c.passed).map((c) => `${c.label}: ${c.detail}`);
  return {
    ok: errors.length === 0,
    checks,
    errors,
    constructorArgs: ctorOk ? [VERIFIED_CUSDC_MOCK] : null,
    encodedConstructorArg: ctorOk ? encRes.encoded : null,
    actualSha256: artCheck.actualSha256,
    expectedSha256: artCheck.expectedSha256,
    actualRuntimeSha256: artCheck.actualRuntimeSha256,
    expectedRuntimeSha256: artCheck.expectedRuntimeSha256,
  };
}
