import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  APPROVED_BUILD_INFO_DIR,
  APPROVED_BUILD_INFO_FILE,
  APPROVED_BUILD_INFO_SHA256,
  APPROVED_BUILD_INFO_SIZE_BYTES,
  APPROVED_BYTECODE_HEX_SHA256,
  APPROVED_BYTECODE_SHA256,
  APPROVED_CANDIDATE_DIR,
  APPROVED_RUNTIME_BYTECODE_SHA256,
  APPROVED_RUNTIME_HEX_SHA256,
  EXPECTED_ENCODED_CONSTRUCTOR_ARG,
  VERIFIED_CUSDC_MOCK,
  encodeAndVerifyConstructorArg,
  sha256BytecodeHex,
  verifyArtifactIntegrity,
  verifyBuildInfo,
  verifyBuildInfoRawHash,
} from "./preflight.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..");
const HOST = "127.0.0.1";
const PORT = Number(process.env.PORT || 4175);

// Strictly pinned M7 candidate paths (NEVER falls back to canonical artifacts/)
const CANDIDATE_ROOT = path.join(REPO_ROOT, ...APPROVED_CANDIDATE_DIR.split("/"));
const ARTIFACT_PATH = path.join(CANDIDATE_ROOT, "VaultFactory.json");
const CREATION_HEX_PATH = path.join(CANDIDATE_ROOT, "VaultFactory.creation.hex");
const RUNTIME_HEX_PATH = path.join(CANDIDATE_ROOT, "VaultFactory.runtime.hex");
const APPROVED_BUILD_INFO_PATH = path.join(
  REPO_ROOT,
  ...APPROVED_BUILD_INFO_DIR.split("/"),
  APPROVED_BUILD_INFO_FILE
);
const ETHERS_ESM_PATH = path.join(REPO_ROOT, "node_modules", "ethers", "dist", "ethers.min.js");

class ArtifactRefusalError extends Error {
  constructor(publicMessage, internalDetail) {
    super(publicMessage);
    this.name = "ArtifactRefusalError";
    this.publicMessage = publicMessage;
    this.internalDetail = internalDetail || publicMessage;
  }
}

export async function loadVerifiedArtifactBundle({
  artifactPath = ARTIFACT_PATH,
  creationHexPath = CREATION_HEX_PATH,
  runtimeHexPath = RUNTIME_HEX_PATH,
  buildInfoPath = APPROVED_BUILD_INFO_PATH,
  buildInfoFileName = APPROVED_BUILD_INFO_FILE,
  buildInfoDir = APPROVED_BUILD_INFO_DIR,
  constructorTokenAddress = VERIFIED_CUSDC_MOCK,
} = {}) {
  // Never allow fallback to legacy canonical artifact paths.
  const normArt = path.resolve(artifactPath).replace(/\\/g, "/");
  const normBi = path.resolve(buildInfoPath).replace(/\\/g, "/");
  if (normArt.includes("/artifacts/contracts/") || normBi.includes("/artifacts/build-info/")) {
    throw new ArtifactRefusalError(
      "Legacy canonical artifact paths are forbidden for M7 deployment.",
      `Refused legacy canonical path: art=${normArt}, bi=${normBi}`
    );
  }

  for (const [label, filePath] of [
    ["M7 VaultFactory artifact", artifactPath],
    ["M7 creation bytecode file", creationHexPath],
    ["M7 runtime bytecode file", runtimeHexPath],
    [`Approved M7 build-info "${buildInfoFileName}"`, buildInfoPath],
  ]) {
    if (!fs.existsSync(filePath)) {
      throw new ArtifactRefusalError(
        `${label} is missing. Refusing to fall back to canonical artifacts.`,
        `${label} missing at ${filePath}.`
      );
    }
  }

  // Verify raw bytes of build-info BEFORE parsing JSON.
  const rawBuildInfoBytes = fs.readFileSync(buildInfoPath);
  const rawHashRes = await verifyBuildInfoRawHash(rawBuildInfoBytes);
  if (!rawHashRes.ok) {
    throw new ArtifactRefusalError(
      `Build-info raw SHA-256 verification failed: ${rawHashRes.errors.join(" ")}`,
      `Build-info raw hash mismatch for ${buildInfoPath}: ${rawHashRes.errors.join(" ")}`
    );
  }

  // Verify creation & runtime .hex files match artifact and pinned decoded-byte hashes.
  const creationHex = fs.readFileSync(creationHexPath, "utf8").trim();
  const runtimeHex = fs.readFileSync(runtimeHexPath, "utf8").trim();
  const creationFileSha = await sha256BytecodeHex(creationHex);
  const runtimeFileSha = await sha256BytecodeHex(runtimeHex);
  if (creationFileSha !== APPROVED_BYTECODE_SHA256) {
    throw new ArtifactRefusalError(
      `Creation bytecode file SHA-256 mismatch: actual=${creationFileSha}, expected=${APPROVED_BYTECODE_SHA256}.`,
      `Creation hex file mismatch at ${creationHexPath}.`
    );
  }
  if (runtimeFileSha !== APPROVED_RUNTIME_BYTECODE_SHA256) {
    throw new ArtifactRefusalError(
      `Runtime bytecode file SHA-256 mismatch: actual=${runtimeFileSha}, expected=${APPROVED_RUNTIME_BYTECODE_SHA256}.`,
      `Runtime hex file mismatch at ${runtimeHexPath}.`
    );
  }

  const ctorCheck = encodeAndVerifyConstructorArg(constructorTokenAddress);
  if (!ctorCheck.ok) {
    throw new ArtifactRefusalError(
      `Constructor argument verification failed: ${ctorCheck.error}`,
      ctorCheck.error
    );
  }

  const artifact = JSON.parse(fs.readFileSync(artifactPath, "utf8"));
  const buildInfo = JSON.parse(rawBuildInfoBytes.toString("utf8"));

  if ((artifact.bytecode || "").trim().toLowerCase() !== creationHex.toLowerCase()) {
    throw new ArtifactRefusalError(
      "VaultFactory.json bytecode does not match VaultFactory.creation.hex.",
      `Creation bytecode mismatch between ${artifactPath} and ${creationHexPath}.`
    );
  }
  if ((artifact.deployedBytecode || "").trim().toLowerCase() !== runtimeHex.toLowerCase()) {
    throw new ArtifactRefusalError(
      "VaultFactory.json deployedBytecode does not match VaultFactory.runtime.hex.",
      `Runtime bytecode mismatch between ${artifactPath} and ${runtimeHexPath}.`
    );
  }

  const artRes = await verifyArtifactIntegrity(artifact);
  if (!artRes.ok) {
    throw new ArtifactRefusalError(
      `VaultFactory artifact integrity verification failed: ${artRes.errors.join(" ")}`,
      `Artifact integrity failure at ${artifactPath}: ${artRes.errors.join(" ")}`
    );
  }

  const biRes = verifyBuildInfo(buildInfo, buildInfoFileName, artifact, buildInfoDir);
  if (!biRes.ok) {
    throw new ArtifactRefusalError(
      `Build-info verification failed: ${biRes.errors.join(" ")}`,
      `Build-info verification failure at ${buildInfoPath}: ${biRes.errors.join(" ")}`
    );
  }

  return {
    artifact,
    metadata: {
      profile: "M7_CANDIDATE",
      bytecodeSha256: artRes.actualSha256,
      expectedBytecodeSha256: APPROVED_BYTECODE_SHA256,
      creationHexSha256: APPROVED_BYTECODE_HEX_SHA256,
      runtimeBytecodeSha256: artRes.actualRuntimeSha256,
      expectedRuntimeBytecodeSha256: APPROVED_RUNTIME_BYTECODE_SHA256,
      runtimeHexSha256: APPROVED_RUNTIME_HEX_SHA256,
      initcodeBytes: ((artifact.bytecode || "0x").length - 2) / 2,
      runtimeBytes: ((artifact.deployedBytecode || "0x").length - 2) / 2,
      fullInitcodeWithArgBytes: ((artifact.bytecode || "0x").length - 2) / 2 + 32,
      constructorTokenAddress: VERIFIED_CUSDC_MOCK,
      encodedConstructorArg: ctorCheck.encoded,
      expectedEncodedConstructorArg: EXPECTED_ENCODED_CONSTRUCTOR_ARG,
      buildInfoDir: APPROVED_BUILD_INFO_DIR,
      buildInfoFile: buildInfoFileName,
      buildInfoSizeBytes: rawBuildInfoBytes.byteLength,
      expectedBuildInfoSizeBytes: APPROVED_BUILD_INFO_SIZE_BYTES,
      buildInfoSha256: rawHashRes.actualSha256,
      expectedBuildInfoSha256: APPROVED_BUILD_INFO_SHA256,
      solcLongVersion: buildInfo.solcLongVersion,
      evmVersion: buildInfo.input.settings.evmVersion,
      viaIR: buildInfo.input.settings.viaIR,
      optimizer: buildInfo.input.settings.optimizer,
    },
  };
}

function sendText(res, status, message) {
  res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
  res.end(message);
}

export function createDeploymentServer(bundleOptions = {}) {
  return http.createServer(async (req, res) => {
    if (req.method !== "GET" && req.method !== "HEAD") {
      return sendText(res, 405, "Method Not Allowed — read-only local server");
    }

    // Never accept client-supplied artifact filenames or paths.
    const urlObj = new URL(req.url || "/", `http://${HOST}:${PORT}`);
    const pathname = urlObj.pathname;
    if (pathname.includes("..") || pathname.includes("\0")) {
      return sendText(res, 403, "Forbidden");
    }

    try {
      if (pathname === "/" || pathname === "/index.html") {
        const data = fs.readFileSync(path.join(__dirname, "index.html"));
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
        return res.end(req.method === "HEAD" ? undefined : data);
      }
      if (pathname === "/preflight.mjs") {
        const data = fs.readFileSync(path.join(__dirname, "preflight.mjs"));
        res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-store" });
        return res.end(req.method === "HEAD" ? undefined : data);
      }
      if (pathname === "/artifact.json") {
        const bundle = await loadVerifiedArtifactBundle(bundleOptions);
        const body = JSON.stringify(bundle);
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        return res.end(req.method === "HEAD" ? undefined : body);
      }
      if (pathname === "/vendor/ethers.min.js") {
        const data = fs.readFileSync(ETHERS_ESM_PATH);
        res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-store" });
        return res.end(req.method === "HEAD" ? undefined : data);
      }
      return sendText(res, 404, "Not Found");
    } catch (err) {
      const internalDetail =
        err instanceof ArtifactRefusalError
          ? err.internalDetail
          : err instanceof Error
            ? err.stack || err.message
            : String(err);
      console.error(`[deploy-metamask] Refused ${pathname}: ${internalDetail}`);

      const publicMsg =
        err instanceof ArtifactRefusalError
          ? `Artifact verification refused: ${err.publicMessage}`
          : "Artifact verification refused: internal artifact loading error.";
      return sendText(res, 500, publicMsg);
    }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const server = createDeploymentServer();
  server.listen(PORT, HOST, () => {
    console.log("Everkeep M7 — Local MetaMask VaultFactory Candidate Deployment Interface");
    console.log(`Listening at: http://${HOST}:${PORT}`);
    console.log(`Candidate Dir     : ${APPROVED_CANDIDATE_DIR}`);
    console.log(`Pinned Build-Info : ${APPROVED_BUILD_INFO_FILE}`);
    console.log(`Pinned Build SHA  : ${APPROVED_BUILD_INFO_SHA256}`);
    console.log(`Pinned Creation   : ${APPROVED_BYTECODE_SHA256} (decoded bytes)`);
    console.log(`Pinned Runtime    : ${APPROVED_RUNTIME_BYTECODE_SHA256} (decoded bytes)`);
    console.log("Signer: MetaMask ONLY (zero private keys, Chain ID 97 ONLY)");
    console.log("Press Ctrl+C to stop.");
  });
}
