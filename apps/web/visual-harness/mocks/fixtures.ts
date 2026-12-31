import { CONTRACT_SELECTORS, CURRENT_VAULT_FACTORY_ADDRESS, CUSDC_MOCK_ADDRESS } from "../../src/lib/contracts/constants";

export type HarnessScenario = "populated" | "empty" | "loading" | "error";

export const VISUAL_HARNESS_MARKER = "EVERKEEP_ISOLATED_VISUAL_HARNESS_STATIC_FIXTURE";

// Strictly fabricated synthetic addresses — never real wallets or live vaults.
export const MOCK_OWNER_ADDRESS = "0x111111111111111111111111111111111111aaaa";
export const MOCK_VAULT_ADDRESS = "0x222222222222222222222222222222222222bbbb";
export const MOCK_BENEFICIARY_1 = "0x333333333333333333333333333333333333cccc";
export const MOCK_BENEFICIARY_2 = "0x444444444444444444444444444444444444dddd";

const NOW = Math.floor(Date.now() / 1000);
const LAST_CHECKIN = NOW - 2 * 86400; // 2 days ago
const INTERVAL_SEC = 14 * 86400;
const GRACE_SEC = 7 * 86400;
const DEADLINE = LAST_CHECKIN + INTERVAL_SEC + GRACE_SEC;

export const MOCK_USER = {
  userId: "visual-fixture-user-001",
  walletAddress: MOCK_OWNER_ADDRESS,
  emailMasked: "qa***@example.test",
  emailVerified: true,
  vaultAddress: MOCK_VAULT_ADDRESS,
};

const MOCK_VAULT = {
  vaultAddress: MOCK_VAULT_ADDRESS,
  factoryAddress: CURRENT_VAULT_FACTORY_ADDRESS,
  tokenAddress: CUSDC_MOCK_ADDRESS,
  status: "active",
  reserveBps: 7000,
  intervalSeconds: INTERVAL_SEC,
  graceSeconds: GRACE_SEC,
  lastCheckInAt: LAST_CHECKIN,
  deadlineAt: DEADLINE,
  onchainNonce: "1",
  depositsPaused: false,
  withdrawalsPaused: false,
  successionPaused: false,
  beneficiaryCount: 2,
  createdBlock: 150900100,
  lastSyncedBlock: 150912345,
};

const MOCK_READINESS = {
  ownerEmailVerified: true,
  beneficiariesCount: 2,
  allBeneficiaryEmailsVerified: true,
  allBeneficiaryWalletsBound: false,
  allBeneficiariesConfirmedOnchain: true,
  readyToActivate: true,
};

const MOCK_BENEFICIARIES = [
  {
    id: "ben-fixture-1",
    walletAddress: MOCK_BENEFICIARY_1,
    position: 0,
    emailMasked: "a***@family.test",
    emailVerified: true,
    walletBound: false,
    confirmedOnchain: true,
    lifecycleStatus: "onchain_confirmed",
    isActive: true,
  },
  {
    id: "ben-fixture-2",
    walletAddress: MOCK_BENEFICIARY_2,
    position: 1,
    emailMasked: "b***@family.test",
    emailVerified: true,
    walletBound: true,
    confirmedOnchain: true,
    lifecycleStatus: "active",
    isActive: true,
  },
];

const MOCK_TRANSACTIONS = [
  {
    txHash: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa0001",
    kind: "check_in",
    status: "confirmed",
    blockNumber: 150912300,
    blockHash: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb0001",
    confirmations: 12,
    createdAt: LAST_CHECKIN,
  },
  {
    txHash: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa0002",
    kind: "withdraw_available",
    status: "confirmed",
    blockNumber: 150911000,
    blockHash: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb0002",
    confirmations: 45,
    createdAt: NOW - 4 * 86400,
  },
  {
    txHash: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa0003",
    kind: "deposit_confidential",
    status: "confirmed",
    blockNumber: 150910500,
    blockHash: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb0003",
    confirmations: 68,
    createdAt: NOW - 5 * 86400,
  },
  {
    txHash: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa0004",
    kind: "create_vault",
    status: "confirmed",
    blockNumber: 150900100,
    blockHash: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb0004",
    confirmations: 120,
    createdAt: NOW - 8 * 86400,
  },
];

const MOCK_CHECKIN_HISTORY = [
  {
    id: "chk-fixture-1",
    mode: "direct",
    status: "confirmed",
    txHash: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa0001",
    createdAt: LAST_CHECKIN,
  },
];

const MOCK_NOTIFICATIONS = [
  {
    id: "notif-fixture-1",
    vaultAddress: MOCK_VAULT_ADDRESS,
    category: "check_in",
    title: "Check-in confirmed on BNB Smart Chain Testnet",
    template: "check_in_confirmed",
    status: "delivered",
    scheduledFor: LAST_CHECKIN,
    sentAt: LAST_CHECKIN + 5,
    deliveredAt: LAST_CHECKIN + 12,
    readAt: null,
    isRead: false,
  },
  {
    id: "notif-fixture-2",
    vaultAddress: MOCK_VAULT_ADDRESS,
    category: "lifecycle",
    title: "FamilyVault activated with 2 confirmed beneficiaries",
    template: "vault_activated",
    status: "sent",
    scheduledFor: NOW - 6 * 86400,
    sentAt: NOW - 6 * 86400 + 8,
    deliveredAt: null,
    readAt: NOW - 5 * 86400,
    isRead: true,
  },
];

function padWord(num: number | bigint): string {
  return "0x" + BigInt(num).toString(16).padStart(64, "0");
}

function padAddress(addr: string): string {
  return "0x" + addr.replace(/^0x/i, "").toLowerCase().padStart(64, "0");
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export function getActiveScenario(): HarnessScenario {
  const param = new URLSearchParams(window.location.search).get("state");
  if (param === "empty" || param === "loading" || param === "error") return param;
  return "populated";
}

export function installIsolatedMocks(): void {
  const scenario = getActiveScenario();
  const originalFetch = window.fetch.bind(window);
  let notifications = MOCK_NOTIFICATIONS.map((n) => ({ ...n }));

  const resolveEthCall = (dataRaw: unknown): string => {
    const data = String(dataRaw ?? "").toLowerCase();
    const selector = data.slice(0, 10);
    if (selector === CONTRACT_SELECTORS.vaultOf) {
      return scenario === "empty" ? padWord(0) : padAddress(MOCK_VAULT_ADDRESS);
    }
    if (selector === CONTRACT_SELECTORS.vaultCount) {
      return padWord(scenario === "empty" ? 0 : 1);
    }
    if (selector === CONTRACT_SELECTORS.status) return padWord(1);
    if (selector === CONTRACT_SELECTORS.lastCheckIn) return padWord(LAST_CHECKIN);
    if (selector === CONTRACT_SELECTORS.deadline) return padWord(DEADLINE);
    if (selector === CONTRACT_SELECTORS.intervalSeconds) return padWord(INTERVAL_SEC);
    if (selector === CONTRACT_SELECTORS.graceSeconds) return padWord(GRACE_SEC);
    if (selector === CONTRACT_SELECTORS.beneficiaryCount) return padWord(scenario === "empty" ? 0 : 2);
    if (selector === CONTRACT_SELECTORS.owner) return padAddress(MOCK_OWNER_ADDRESS);
    if (selector === CONTRACT_SELECTORS.token) return padAddress(CUSDC_MOCK_ADDRESS);
    if (
      selector === CONTRACT_SELECTORS.depositsPaused ||
      selector === CONTRACT_SELECTORS.withdrawalsPaused ||
      selector === CONTRACT_SELECTORS.successionPaused
    ) {
      return padWord(0);
    }
    if (selector === CONTRACT_SELECTORS.proposalId) return padWord(1);
    if (selector === CONTRACT_SELECTORS.pendingExists) return padWord(0);
    if (
      selector === CONTRACT_SELECTORS.protectedHandle ||
      selector === CONTRACT_SELECTORS.availableHandle ||
      selector === CONTRACT_SELECTORS.confidentialBalanceOf
    ) {
      return "0x" + "1".repeat(64);
    }
    return padWord(0);
  };

  // Read-only mock MetaMask provider — explicitly blocks all signing/transaction methods.
  const blockedWrite = async (method: string) => {
    throw new Error(`Visual harness blocked wallet write method: ${method}`);
  };
  const mockProvider = {
    isMetaMask: true,
    request: async ({ method, params }: { method: string; params?: unknown[] }) => {
      if (method === "eth_accounts" || method === "eth_requestAccounts") {
        return [MOCK_OWNER_ADDRESS];
      }
      if (method === "eth_chainId") {
        return "0x61";
      }
      if (method === "eth_blockNumber") {
        return "0x" + (150912345).toString(16);
      }
      if (method === "eth_call") {
        const callObj = (params?.[0] ?? {}) as { data?: unknown };
        return resolveEthCall(callObj.data);
      }
      return blockedWrite(method);
    },
    on: () => {},
    removeListener: () => {},
  };

  Object.defineProperty(window, "ethereum", {
    configurable: true,
    writable: true,
    value: mockProvider,
  });

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;

    // Pass through Vite dev server module/asset fetches on localhost:5174.
    if (url.startsWith("http://127.0.0.1:5174") || url.startsWith("/@") || url.startsWith("/src/") || url.startsWith("/node_modules/")) {
      return originalFetch(input, init);
    }

    // Loading state: hold API/RPC responses pending so spinners/skeletons are visibly inspectable.
    if (scenario === "loading" && (url.includes("/api/v1/") || url.includes("bnbchain.org"))) {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
      });
    }

    // Intercept read-only JSON-RPC calls — NEVER touch live BNB Testnet.
    if (url.includes("bnbchain.org") || url.includes("bsc-testnet")) {
      if (scenario === "error") {
        return jsonResponse({ error: { code: -32000, message: "Simulated RPC failure" } }, 503);
      }
      const payload = init?.body ? JSON.parse(String(init.body)) : {};
      const method = payload?.method;
      if (method === "eth_chainId") {
        return jsonResponse({ jsonrpc: "2.0", id: payload.id ?? 1, result: "0x61" });
      }
      if (method === "eth_blockNumber") {
        return jsonResponse({ jsonrpc: "2.0", id: payload.id ?? 1, result: "0x" + (150912345).toString(16) });
      }
      if (method === "eth_call") {
        const data: string = String(payload?.params?.[0]?.data ?? "").toLowerCase();
        const selector = data.slice(0, 10);
        let result = padWord(0);
        if (selector === CONTRACT_SELECTORS.vaultOf) {
          result = scenario === "empty" ? padWord(0) : padAddress(MOCK_VAULT_ADDRESS);
        } else if (selector === CONTRACT_SELECTORS.vaultCount) {
          result = padWord(scenario === "empty" ? 0 : 1);
        } else if (selector === CONTRACT_SELECTORS.status) {
          result = padWord(1); // Active
        } else if (selector === CONTRACT_SELECTORS.lastCheckIn) {
          result = padWord(LAST_CHECKIN);
        } else if (selector === CONTRACT_SELECTORS.deadline) {
          result = padWord(DEADLINE);
        } else if (selector === CONTRACT_SELECTORS.intervalSeconds) {
          result = padWord(INTERVAL_SEC);
        } else if (selector === CONTRACT_SELECTORS.graceSeconds) {
          result = padWord(GRACE_SEC);
        } else if (selector === CONTRACT_SELECTORS.beneficiaryCount) {
          result = padWord(scenario === "empty" ? 0 : 2);
        } else if (selector === CONTRACT_SELECTORS.owner) {
          result = padAddress(MOCK_OWNER_ADDRESS);
        } else if (selector === CONTRACT_SELECTORS.token) {
          result = padAddress(CUSDC_MOCK_ADDRESS);
        } else if (
          selector === CONTRACT_SELECTORS.depositsPaused ||
          selector === CONTRACT_SELECTORS.withdrawalsPaused ||
          selector === CONTRACT_SELECTORS.successionPaused
        ) {
          result = padWord(0);
        } else if (selector === CONTRACT_SELECTORS.proposalId) {
          result = padWord(1);
        } else if (selector === CONTRACT_SELECTORS.pendingExists) {
          result = padWord(0);
        } else if (
          selector === CONTRACT_SELECTORS.protectedHandle ||
          selector === CONTRACT_SELECTORS.availableHandle ||
          selector === CONTRACT_SELECTORS.confidentialBalanceOf
        ) {
          result = "0x" + "1".repeat(64);
        }
        return jsonResponse({ jsonrpc: "2.0", id: payload.id ?? 1, result });
      }
      return jsonResponse({ jsonrpc: "2.0", id: payload.id ?? 1, result: "0x0" });
    }

    // Intercept all /api/v1/* routes — NEVER touch local or production Worker/D1.
    if (url.includes("/api/v1/")) {
      if (scenario === "error") {
        return jsonResponse(
          { error: { code: "SIMULATED_ERROR", message: "Simulated backend error state for visual QA." } },
          500,
        );
      }

      const pathOnly = url.split("?")[0];
      if (pathOnly.endsWith("/api/v1/me")) {
        return jsonResponse(scenario === "empty" ? { ...MOCK_USER, vaultAddress: null } : MOCK_USER);
      }
      if (pathOnly.endsWith("/api/v1/auth/csrf")) {
        return jsonResponse({ csrfToken: "visual-harness-csrf-static" });
      }
      if (pathOnly.endsWith("/api/v1/vaults/mine")) {
        if (scenario === "empty") {
          return jsonResponse({ error: { code: "NOT_FOUND", message: "No vault registered." } }, 404);
        }
        return jsonResponse(MOCK_VAULT);
      }
      if (pathOnly.endsWith("/api/v1/vaults/mine/readiness")) {
        return jsonResponse(
          scenario === "empty"
            ? {
                ownerEmailVerified: false,
                beneficiariesCount: 0,
                allBeneficiaryEmailsVerified: false,
                allBeneficiaryWalletsBound: false,
                allBeneficiariesConfirmedOnchain: false,
                readyToActivate: false,
              }
            : MOCK_READINESS,
        );
      }
      if (pathOnly.endsWith("/api/v1/vaults/mine/beneficiaries")) {
        return jsonResponse({ items: scenario === "empty" ? [] : MOCK_BENEFICIARIES });
      }
      if (pathOnly.endsWith("/api/v1/vaults/mine/transactions")) {
        return jsonResponse({ items: scenario === "empty" ? [] : MOCK_TRANSACTIONS });
      }
      if (pathOnly.endsWith("/api/v1/vaults/mine/activity")) {
        return jsonResponse({
          items: scenario === "empty" ? [] : MOCK_TRANSACTIONS,
          total: scenario === "empty" ? 0 : MOCK_TRANSACTIONS.length,
          limit: 25,
          offset: 0,
          hasMore: false,
        });
      }
      if (pathOnly.endsWith("/api/v1/vaults/mine/check-in/history")) {
        return jsonResponse({ items: scenario === "empty" ? [] : MOCK_CHECKIN_HISTORY });
      }
      if (pathOnly.endsWith("/api/v1/notifications")) {
        const items = scenario === "empty" ? [] : notifications;
        const unreadCount = items.filter((i) => !i.isRead).length;
        return jsonResponse({
          items,
          total: items.length,
          unreadCount,
          limit: 25,
          offset: 0,
          hasMore: false,
        });
      }
      if (pathOnly.endsWith("/api/v1/notifications/read-all")) {
        notifications = notifications.map((n) => ({ ...n, isRead: true, readAt: NOW }));
        return jsonResponse({ ok: true, updatedCount: notifications.length });
      }
      if (/\/api\/v1\/notifications\/[^/]+\/read$/.test(pathOnly)) {
        const id = decodeURIComponent(pathOnly.split("/").slice(-2)[0]);
        notifications = notifications.map((n) => (n.id === id ? { ...n, isRead: true, readAt: NOW } : n));
        return jsonResponse({ id, readAt: NOW, isRead: true });
      }
      if (pathOnly.endsWith("/api/v1/vaults/mine/sync")) {
        return jsonResponse({ ok: true, vault: MOCK_VAULT });
      }

      return jsonResponse({ ok: true });
    }

    return originalFetch(input, init);
  };
}
