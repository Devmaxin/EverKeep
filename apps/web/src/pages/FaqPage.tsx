import { useMemo, useState } from "react";
import { ChevronDown, Search } from "lucide-react";
import { Footer } from "../components/Footer";
import { PageHero } from "../components/PageHero";

interface FaqPageProps {
  onNavigate: (path: string) => void;
}

interface FaqItem {
  q: string;
  a: string;
}

interface FaqCategory {
  title: string;
  items: FaqItem[];
}

const FAQ_DATA: FaqCategory[] = [
  {
    title: "Getting started",
    items: [
      {
        q: "What is Everkeep?",
        a: "Everkeep is a confidential family financial-protection vault built on BNB Smart Chain Testnet using Zama FHEVM and ERC-7984 confidential tokens. It lets an owner protect assets today and configure clear, encrypted succession rules for their family.",
      },
      {
        q: "Who is Everkeep designed for?",
        a: "Families and individuals who want a calm, owner-controlled way to prepare digital assets for loved ones without exposing balances or individual beneficiary shares publicly on-chain.",
      },
      {
        q: "Do I need a wallet?",
        a: "Yes. Your wallet is your identity and signing authority. Everkeep uses wallet signatures for login and on-chain vault actions — there are no passwords or custodial accounts.",
      },
      {
        q: "Which wallet is supported?",
        a: "MetaMask is the primary and exclusive signing wallet supported for the current BNB Smart Chain Testnet (Chain ID 97) workflow.",
      },
    ],
  },
  {
    title: "Vaults and funds",
    items: [
      {
        q: "What is a FamilyVault?",
        a: "A FamilyVault is a dedicated, non-upgradeable smart contract created strictly for your wallet by VaultFactory. There is at most one FamilyVault per owner wallet.",
      },
      {
        q: "Who controls the vault?",
        a: "Only the owner wallet that created it. There are no admin keys, no team multisig overrides, no rescue/sweep functions, and no proxy upgradeability.",
      },
      {
        q: "What token does the testnet version use?",
        a: "It uses mock tokens on BNB Smart Chain Testnet: USDCMock as the underlying standard mock asset and cUSDCMock (6 decimals, ERC-7984, Zama protocol ID 10001) as the confidential wrapper token. Real USDC is not used.",
      },
      {
        q: "Can I deposit and withdraw?",
        a: "Yes. Deposits sent via confidentialTransferAndCall split into encrypted Protected and Available buckets. While your vault is active and withdrawals are unpaused, you can withdraw up to your encrypted Available balance.",
      },
      {
        q: "What is the reserve percentage?",
        a: "The reserve ratio (configurable between 10% and 90%, default 70%) determines how much of each future deposit or reconciliation goes into the Protected bucket reserved for succession.",
      },
    ],
  },
  {
    title: "Beneficiaries",
    items: [
      {
        q: "How many beneficiaries can I add?",
        a: "Up to five unique active beneficiary wallets per FamilyVault.",
      },
      {
        q: "Do beneficiaries need an Everkeep account, verified email, or wallet binding?",
        a: "No. Beneficiaries do not need an Everkeep account or mandatory wallet-binding signature to be confirmed on-chain, activate a vault, or receive inherited funds. Email verification and wallet binding are optional off-chain features (and live outbound email delivery is currently deferred until a sending domain is configured). After succession executes, any designated beneficiary can visit /beneficiary with MetaMask to inspect their own confidential cUSDCMock balance.",
      },
      {
        q: "Can I change beneficiaries?",
        a: "Yes, any time before succession is executed. Updates use a two-step proposal and KMS-verified confirmation so the active set is never replaced by invalid or zero-sum allocations.",
      },
      {
        q: "How does succession distribution work?",
        a: "When eligible and triggered, the vault sweeps 100% of its confidential token balance across all verified beneficiaries in one atomic transaction according to their encrypted shares. If any transfer fails, the whole transaction rolls back.",
      },
    ],
  },
  {
    title: "Check-ins and succession",
    items: [
      {
        q: "What is a check-in?",
        a: "A lightweight proof-of-life action that updates your vault's lastCheckIn timestamp and extends your upcoming deadline. Direct wallet checkIn() is live in the app today; the EIP-712 gas-sponsored checkInBySig() contract path (900-second expiry cap) is deployed while its relayer UI remains deferred.",
      },
      {
        q: "How frequently must I check in?",
        a: "You choose a check-in interval between 7 and 90 days (default 14 days), plus a grace period between 3 and 30 days (default 7 days).",
      },
      {
        q: "What happens if I miss a check-in?",
        a: "Even after the interval passes, you still have the entire grace period — and late check-ins remain accepted any time before succession executes. Reminder events are tracked in the backend notification ledger (live outbound email delivery is deferred until a sending domain is configured).",
      },
      {
        q: "What is the grace period?",
        a: "An extra buffer (3–30 days) added after your check-in interval before succession becomes eligible, giving you extra time if you are traveling or away.",
      },
      {
        q: "Who can execute succession, and is this a legal will?",
        a: "Once both the check-in interval and grace period expire while succession is unpaused, anyone may call executeSuccession() permissionlessly. Succession is strictly inactivity-based (not legal death verification or a legal will), and funds always go strictly to the confirmed beneficiary wallets configured on-chain.",
      },
    ],
  },
  {
    title: "Privacy and security",
    items: [
      {
        q: "What does Zama do?",
        a: "Zama provides the FHEVM infrastructure (ACL, executor, and KMS verifier) that lets Everkeep smart contracts store and compute over encrypted balances and beneficiary allocation shares.",
      },
      {
        q: "Can Everkeep see my confidential balance?",
        a: "No. Balance handles are encrypted on-chain with owner-only ACL decryption permissions. The Everkeep backend never receives or stores plaintext balances or amounts.",
      },
      {
        q: "Are wallet addresses public?",
        a: "Yes. Wallet addresses, vault addresses, transaction hashes, timestamps, lifecycle events, reserve ratio, and check-in schedules are public on BNB Smart Chain.",
      },
      {
        q: "Does Everkeep store private keys?",
        a: "No. Everkeep never asks for, receives, or stores your wallet private key or seed phrase. You remain the sole signing authority in MetaMask.",
      },
      {
        q: "How are emails protected?",
        a: "Emails are encrypted with AES-256-GCM before storage in Cloudflare D1 using versioned keys and per-record AAD binding, with temporary verification tokens wiped after Resend accepts delivery.",
      },
    ],
  },
  {
    title: "Testnet and demo",
    items: [
      {
        q: "Is this mainnet?",
        a: "No. Everkeep runs exclusively on BNB Smart Chain Testnet (Chain ID 97) for the BNB Chain Privacy Hackathon. Mainnet is out of scope.",
      },
      {
        q: "Do I need real money?",
        a: "No. Only testnet tBNB for gas and mock tokens (USDCMock / cUSDCMock) are used.",
      },
      {
        q: "How do I obtain testnet tokens?",
        a: "Use a standard BNB Smart Chain Testnet faucet for tBNB gas, then mint USDCMock and wrap it into cUSDCMock on Chain ID 97.",
      },
      {
        q: "How do I test Everkeep?",
        a: "Open /demo to try the no-wallet Guided Preview simulation or inspect live Chain 97 contracts, open /app with MetaMask on BNB Smart Chain Testnet to create and manage a vault, or visit /beneficiary for account-free beneficiary inspection.",
      },
    ],
  },
];

export function FaqPage({ onNavigate }: FaqPageProps) {
  const [query, setQuery] = useState("");
  const [openKey, setOpenKey] = useState<string | null>("Getting started:0");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return FAQ_DATA;
    return FAQ_DATA.map((cat) => ({
      ...cat,
      items: cat.items.filter(
        (item) => item.q.toLowerCase().includes(q) || item.a.toLowerCase().includes(q) || cat.title.toLowerCase().includes(q)
      ),
    })).filter((cat) => cat.items.length > 0);
  }, [query]);

  return (
    <div className="min-h-screen bg-[#F5F7FB] text-[#17233B]">
      <PageHero
        eyebrow="FAQ"
        title="Frequently asked questions."
        subtitle="Clear answers about how Everkeep protects family assets, handles privacy on BNB Smart Chain Testnet, and keeps you in control."
        onNavigate={onNavigate}
      />

      <main className="py-14 md:py-20">
        <div className="ek-container max-w-[860px]">
          {/* Search box */}
          <div className="relative mb-12">
            <label htmlFor="faq-search" className="sr-only">
              Search frequently asked questions
            </label>
            <Search size={18} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[#6C7A94]" />
            <input
              id="faq-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search questions (e.g. check-in, Zama, grace period, cUSDCMock)..."
              className="w-full rounded-2xl border border-[#DCE4F0] bg-white py-3.5 pl-12 pr-4 text-[15px] text-[#17233B] shadow-xs placeholder:text-[#8A97AE] focus:border-[#2563EB] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20"
            />
          </div>

          {filtered.length === 0 ? (
            <div className="rounded-2xl border border-[#E2E8F2] bg-white p-10 text-center">
              <p className="font-display text-[20px] font-semibold text-[#17233B]">No matching questions found</p>
              <p className="mt-2 text-[14.5px] text-[#5B6B86]">
                Try a different keyword or clear your search to browse all categories.
              </p>
              <button
                type="button"
                onClick={() => setQuery("")}
                className="ek-btn-press mt-5 rounded-full bg-[#2563EB] px-5 py-2.5 text-[13.5px] font-semibold text-white hover:bg-[#1D4ED8]"
              >
                Clear search
              </button>
            </div>
          ) : (
            <div className="space-y-10">
              {filtered.map((cat) => (
                <div key={cat.title}>
                  <h2 className="mb-4 font-display text-[22px] font-semibold text-[#17233B]">{cat.title}</h2>
                  <div className="divide-y divide-[#E2E8F2] overflow-hidden rounded-2xl border border-[#E2E8F2] bg-white">
                    {cat.items.map((item, idx) => {
                      const key = `${cat.title}:${idx}`;
                      const isOpen = openKey === key;
                      return (
                        <div key={item.q}>
                          <button
                            type="button"
                            aria-expanded={isOpen}
                            onClick={() => setOpenKey(isOpen ? null : key)}
                            className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left transition-colors hover:bg-[#F8FAFD] md:px-6"
                          >
                            <span className="text-[15px] font-semibold text-[#17233B]">{item.q}</span>
                            <ChevronDown
                              size={18}
                              className={`shrink-0 text-[#6C7A94] transition-transform duration-200 ${isOpen ? "rotate-180 text-[#2563EB]" : ""}`}
                            />
                          </button>
                          <div className="ek-accordion-grid" data-open={isOpen ? "true" : "false"} aria-hidden={!isOpen}>
                            <div className="ek-accordion-inner">
                              <div className="border-t border-[#F1F5F9] bg-[#FAFBFD] px-5 py-4 text-[14.5px] leading-[1.7] text-[#4A5975] md:px-6">
                                {item.a}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </main>

      <Footer onNavigate={onNavigate} />
    </div>
  );
}
