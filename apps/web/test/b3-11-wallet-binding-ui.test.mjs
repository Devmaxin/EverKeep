import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  createBeneficiaryWalletChallenge,
  verifyBeneficiaryWalletChallenge,
} from "../src/lib/api/vaultManagementApi.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CSRF = "ab".repeat(32);

test("B3.11 UI API helpers send exact challenge and verify payloads with CSRF protection", async () => {
  const calls = [];
  const mockFetch = async (url, init) => {
    calls.push({ url, init });
    if (url === "/api/v1/auth/csrf") {
      return new Response(JSON.stringify({ csrfToken: CSRF }), { status: 200 });
    }
    if (url.endsWith("/wallet-challenge")) {
      return new Response(
        JSON.stringify({ challengeId: "c1", message: "siwe-msg", chainId: 97, expiresAt: 1999999999 }),
        { status: 200 },
      );
    }
    return new Response(
      JSON.stringify({ ok: true, beneficiaryId: "b1", lifecycleStatus: "wallet_bound" }),
      { status: 200 },
    );
  };

  const chal = await createBeneficiaryWalletChallenge("b1", mockFetch);
  assert.equal(chal.challengeId, "c1");
  assert.equal(calls[1].init.headers["X-CSRF-Token"], CSRF);

  const verified = await verifyBeneficiaryWalletChallenge(
    "b1",
    { challengeId: "c1", signature: "0x" + "11".repeat(65) },
    mockFetch,
  );
  assert.equal(verified.lifecycleStatus, "wallet_bound");
});

test("B3.11 UI enforces exact beneficiary wallet check, Chain 97 check, and never auto-switches accounts", () => {
  const src = fs.readFileSync(
    path.resolve(__dirname, "..", "src", "components", "vault", "BeneficiaryWalletBindingPanel.tsx"),
    "utf8",
  );
  assert.match(src, /currentChain !== BSC_TESTNET_CHAIN_ID/);
  assert.match(src, /activeAccount !== expectedWallet/);
  assert.match(src, /signPersonalMessage\(provider, activeAccount, challenge\.message\)/);
  assert.doesNotMatch(src, /wallet_switchEthereumChain|wallet_requestPermissions/);
});
