#!/usr/bin/env node
/**
 * Everkeep — Strictly Read-Only BNB Smart Chain Testnet & Zama Relayer Check
 *
 * SAFETY GUARANTEES:
 * - Zero state-changing transactions (`eth_sendTransaction` / `eth_sendRawTransaction` never called).
 * - Zero private keys loaded, generated, or printed (`BSC_TESTNET_PRIVATE_KEY` is explicitly ignored).
 * - Enforces Chain ID === 97 (BNB Smart Chain Testnet). Mainnet is rejected.
 */

import fs from "node:fs";
import path from "node:path";
import { ethers } from "ethers";

const EXPECTED_CHAIN_ID = 97n;
const EXPECTED_USDC_MOCK = "0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC";
const EXPECTED_CUSDC_MOCK = "0xbD875FBC6048461f703691793049Da082CeF9e78";
const EXPECTED_CUSDC_IMPL = "0xc2200ccdb8900a7678f0223528536332c2496795";
const EXPECTED_PROTOCOL_ID = 10001n;
const ERC1967_IMPL_SLOT = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";

function loadSafePublicEnv() {
  const envPath = path.resolve(process.cwd(), ".env");
  const parsed = {};
  if (fs.existsSync(envPath)) {
    for (const rawLine of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      const eq = line.indexOf("=");
      if (eq === -1) continue;
      const key = line.slice(0, eq).trim();
      // Explicitly refuse to load any secret/private-key variable in this read-only script
      if (key.includes("PRIVATE") || key.includes("SECRET") || key.includes("MNEMONIC") || key.includes("API_KEY")) {
        continue;
      }
      parsed[key] = line.slice(eq + 1).trim().replace(/^['"]|['"]$/g, "");
    }
  }
  return {
    rpcUrl: process.env.BSC_TESTNET_RPC_URL || parsed.BSC_TESTNET_RPC_URL || "https://bsc-testnet-dataseed.bnbchain.org",
    chainIdEnv: process.env.BSC_TESTNET_CHAIN_ID || parsed.BSC_TESTNET_CHAIN_ID || "97",
    relayerUrl: (process.env.ZAMA_RELAYER_URL || parsed.ZAMA_RELAYER_URL || "https://relayer.testnet.zama.org").replace(
      /\/+$/,
      "",
    ),
    chainPreset: process.env.ZAMA_CHAIN_PRESET || parsed.ZAMA_CHAIN_PRESET || "bscTestnet",
    publicAddress: process.env.BSC_TESTNET_PUBLIC_ADDRESS || parsed.BSC_TESTNET_PUBLIC_ADDRESS || "",
  };
}

async function checkZamaSdkPreset(expectedPreset) {
  try {
    const chainsMod = await import("@zama-fhe/sdk/chains");
    const preset = chainsMod[expectedPreset];
    if (!preset) {
      return { status: "FAIL", detail: `Preset '${expectedPreset}' not exported by @zama-fhe/sdk/chains` };
    }
    return {
      status: "VERIFIED",
      chainId: preset.chainId ?? preset.id ?? null,
      keys: Object.keys(preset),
      summary: JSON.stringify(preset),
    };
  } catch (err) {
    return {
      status: "UNTESTED",
      detail: `@zama-fhe/sdk not loadable locally (${err.code || err.message})`,
    };
  }
}

async function checkZamaRelayerReadOnly(relayerUrl) {
  // Non-mutating HTTP GET against standard Zama Relayer public key-url metadata endpoint (/v1/keyurl and /v2/keyurl)
  const candidates = [`${relayerUrl}/v1/keyurl`, `${relayerUrl}/v2/keyurl`, `${relayerUrl}/healthz`, relayerUrl];
  const results = [];
  for (const url of candidates) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 12000);
    try {
      const res = await fetch(url, { method: "GET", headers: { Accept: "application/json" }, signal: ctrl.signal });
      clearTimeout(timer);
      const text = await res.text();
      results.push({ url, httpStatus: res.status, ok: res.ok, bodyPreview: text.slice(0, 220) });
      if (res.ok) {
        return { status: "VERIFIED", matchedEndpoint: url, httpStatus: res.status, bodyPreview: text.slice(0, 220) };
      }
    } catch (err) {
      clearTimeout(timer);
      results.push({ url, error: err.message });
    }
  }
  const anyHttpResponse = results.find((r) => typeof r.httpStatus === "number");
  if (anyHttpResponse) {
    return {
      status: "REACHABLE_NON_2XX",
      note: "TLS/HTTP connection to Zama relayer succeeded without state mutation",
      attempts: results,
    };
  }
  return { status: "FAIL", attempts: results };
}

async function main() {
  const cfg = loadSafePublicEnv();
  console.log("=== Everkeep Read-Only BNB Smart Chain Testnet Connectivity Check ===");
  console.log(`RPC URL          : ${cfg.rpcUrl}`);
  console.log(`Configured Chain : ${cfg.chainIdEnv}`);
  console.log(`Zama Relayer URL : ${cfg.relayerUrl}`);
  console.log(`Zama Preset      : ${cfg.chainPreset}`);

  if (cfg.chainIdEnv !== "97") {
    throw new Error(`Configured BSC_TESTNET_CHAIN_ID must be 97; got ${cfg.chainIdEnv}`);
  }

  const provider = new ethers.JsonRpcProvider(cfg.rpcUrl);
  const network = await provider.getNetwork();
  if (network.chainId !== EXPECTED_CHAIN_ID) {
    throw new Error(`RPC chainId mismatch! Expected 97, got ${network.chainId.toString()}`);
  }
  const latestBlock = await provider.getBlock("latest");
  console.log(`[PASS] RPC Chain ID     : ${network.chainId.toString()} (0x${network.chainId.toString(16)})`);
  console.log(`[PASS] Latest Block     : #${latestBlock.number} (timestamp=${latestBlock.timestamp})`);

  // 1. USDCMock read-only check
  const usdcCode = await provider.getCode(EXPECTED_USDC_MOCK);
  const usdcBytes = (usdcCode.length - 2) / 2;
  if (usdcBytes <= 0) throw new Error(`No bytecode at USDCMock ${EXPECTED_USDC_MOCK}`);
  const usdc = new ethers.Contract(
    EXPECTED_USDC_MOCK,
    [
      "function name() view returns (string)",
      "function symbol() view returns (string)",
      "function decimals() view returns (uint8)",
      "function totalSupply() view returns (uint256)",
      "function balanceOf(address) view returns (uint256)",
    ],
    provider,
  );
  const [usdcName, usdcSymbol, usdcDecimals, usdcSupply] = await Promise.all([
    usdc.name(),
    usdc.symbol(),
    usdc.decimals(),
    usdc.totalSupply(),
  ]);
  if (Number(usdcDecimals) !== 6) throw new Error(`USDCMock decimals expected 6, got ${usdcDecimals}`);
  console.log(
    `[PASS] USDCMock         : ${EXPECTED_USDC_MOCK} (${usdcBytes} B, ${usdcName} [${usdcSymbol}], decimals=${usdcDecimals}, totalSupply=${ethers.formatUnits(usdcSupply, 6)})`,
  );

  // 2. cUSDCMock proxy + ERC-1967 implementation + ERC-7984 protocol metadata
  const cusdcProxyCode = await provider.getCode(EXPECTED_CUSDC_MOCK);
  const cusdcProxyBytes = (cusdcProxyCode.length - 2) / 2;
  if (cusdcProxyBytes <= 0) throw new Error(`No bytecode at cUSDCMock ${EXPECTED_CUSDC_MOCK}`);

  const implSlotRaw = await provider.getStorage(EXPECTED_CUSDC_MOCK, ERC1967_IMPL_SLOT);
  const implAddr = ethers.getAddress("0x" + implSlotRaw.slice(26));
  const implCode = await provider.getCode(implAddr);
  const implBytes = (implCode.length - 2) / 2;
  if (implBytes <= 0) throw new Error(`No bytecode at cUSDCMock implementation ${implAddr}`);

  const cusdc = new ethers.Contract(
    EXPECTED_CUSDC_MOCK,
    [
      "function name() view returns (string)",
      "function symbol() view returns (string)",
      "function decimals() view returns (uint8)",
      "function underlying() view returns (address)",
      "function rate() view returns (uint256)",
      "function confidentialProtocolId() view returns (uint256)",
      "function supportsInterface(bytes4) view returns (bool)",
      "function confidentialBalanceOf(address) view returns (bytes32)",
    ],
    provider,
  );
  const [cName, cSymbol, cDecimals, cUnderlying, cRate, cProtoId, hasErc165, hasErc7984] = await Promise.all([
    cusdc.name(),
    cusdc.symbol(),
    cusdc.decimals(),
    cusdc.underlying(),
    cusdc.rate(),
    cusdc.confidentialProtocolId(),
    cusdc.supportsInterface("0x01ffc9a7"),
    cusdc.supportsInterface("0x4958f2a4"),
  ]);

  if (Number(cDecimals) !== 6) throw new Error(`cUSDCMock decimals expected 6, got ${cDecimals}`);
  if (ethers.getAddress(cUnderlying) !== EXPECTED_USDC_MOCK) {
    throw new Error(`cUSDCMock underlying mismatch: ${cUnderlying}`);
  }
  if (cProtoId !== EXPECTED_PROTOCOL_ID) {
    throw new Error(`cUSDCMock confidentialProtocolId expected 10001, got ${cProtoId}`);
  }
  if (!hasErc165 || !hasErc7984) {
    throw new Error(`cUSDCMock supportsInterface failed (ERC165=${hasErc165}, ERC7984=${hasErc7984})`);
  }

  console.log(
    `[PASS] cUSDCMock Proxy  : ${EXPECTED_CUSDC_MOCK} (${cusdcProxyBytes} B, ${cName} [${cSymbol}], decimals=${cDecimals})`,
  );
  console.log(
    `[PASS] cUSDCMock Impl   : ${implAddr} (${implBytes} B, matches baseline=${implAddr.toLowerCase() === EXPECTED_CUSDC_IMPL})`,
  );
  console.log(
    `[PASS] Wrapper Metadata : underlying=${cUnderlying}, rate=${cRate.toString()}, confidentialProtocolId=${cProtoId.toString()}, ERC165=${hasErc165}, ERC7984=${hasErc7984}`,
  );

  // 3. Optional read-only public wallet balance check (if BSC_TESTNET_PUBLIC_ADDRESS provided)
  if (cfg.publicAddress) {
    if (!ethers.isAddress(cfg.publicAddress)) {
      throw new Error(`BSC_TESTNET_PUBLIC_ADDRESS is not a valid EVM address: ${cfg.publicAddress}`);
    }
    const [tbnb, usdcBal, cusdcHandle] = await Promise.all([
      provider.getBalance(cfg.publicAddress),
      usdc.balanceOf(cfg.publicAddress),
      cusdc.confidentialBalanceOf(cfg.publicAddress),
    ]);
    console.log(
      `[INFO] Public Wallet    : ${cfg.publicAddress} | tBNB=${ethers.formatEther(tbnb)} | USDCMock=${ethers.formatUnits(usdcBal, 6)} | cUSDCMock handleInitialized=${BigInt(cusdcHandle) !== 0n}`,
    );
  } else {
    console.log(`[INFO] Public Wallet    : Not supplied (BSC_TESTNET_PUBLIC_ADDRESS empty — skipped)`);
  }

  // 4. @zama-fhe/sdk preset check
  const sdkCheck = await checkZamaSdkPreset(cfg.chainPreset);
  console.log(`[${sdkCheck.status}] @zama-fhe/sdk preset:`, JSON.stringify(sdkCheck));

  // 5. Zama Testnet Relayer safe non-mutating GET check
  const relayerCheck = await checkZamaRelayerReadOnly(cfg.relayerUrl);
  console.log(`[${relayerCheck.status}] Zama Relayer GET  :`, JSON.stringify(relayerCheck));
}

main().catch((err) => {
  console.error("[FAIL]", err.message || err);
  process.exit(1);
});
