import { AlertTriangle, ArrowDown, ArrowRight, CheckCircle2, Copy, Check } from "lucide-react";
import { useState } from "react";
import { Footer } from "../components/Footer";
import { PageHero } from "../components/PageHero";

interface DocsPageProps {
  onNavigate: (path: string) => void;
}

const TOC_ITEMS = [
  { id: "introduction", label: "Introduction" },
  { id: "architecture", label: "Architecture overview" },
  { id: "bnb-chain", label: "BNB Chain integration" },
  { id: "zama-fhe", label: "Zama confidential computing" },
  { id: "smart-contracts", label: "Smart contract architecture" },
  { id: "backend", label: "Backend architecture" },
  { id: "authentication", label: "Wallet authentication" },
  { id: "beneficiaries-email", label: "Beneficiary & email security" },
  { id: "lifecycle", label: "Check-in & succession lifecycle" },
  { id: "developer-setup", label: "Developer setup" },
  { id: "testing", label: "Testing" },
  { id: "contracts", label: "Contract addresses" },
  { id: "limitations", label: "Known limitations" },
];

const ARCH_LAYERS = [
  {
    title: "User / MetaMask",
    detail: "Signs SIWE login, EIP-712 check-in signatures, and all vault transactions directly.",
    tone: "blue",
  },
  {
    title: "Everkeep Frontend (apps/web)",
    detail: "React 19 + Vite + Tailwind v4 SPA with @zama-fhe/sdk@3.10.0 client-side FHE encryption/decryption, public info & demo routes, account-free /beneficiary inspection, and authenticated /app workspace.",
    tone: "slate",
  },
  {
    title: "Backend API (apps/api)",
    detail: "Cloudflare Workers + Hono REST API enforcing SIWE sessions, rate limits, and validation.",
    tone: "slate",
  },
  {
    title: "Zero-Cost Cloud Services",
    detail: "Cloudflare D1 (SQLite) and Queues/Cron triggers; live outbound Resend email delivery is deferred until a sending domain is configured.",
    tone: "slate",
  },
  {
    title: "BNB Smart Chain Testnet (Chain ID 97)",
    detail: "Public settlement layer running VaultFactory, per-owner FamilyVault, and cUSDCMock.",
    tone: "navy",
  },
  {
    title: "Zama FHEVM (Protocol ID 10001)",
    detail: "Encrypted euint64 balances, euint16 beneficiary shares, ACL enforcement, and KMS proofs.",
    tone: "blue",
  },
];

function CopyAddress({ address }: { address: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="mt-1.5 flex items-center gap-2">
      <code className="break-all rounded-md bg-[#F5F7FB] px-2.5 py-1 font-mono-tech text-[12.5px] text-[#17233B]">
        {address}
      </code>
      <button
        type="button"
        onClick={handleCopy}
        aria-label={`Copy address ${address}`}
        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[#E2E8F2] bg-white text-[#5B6B86] transition-colors hover:border-[#2563EB] hover:text-[#2563EB]"
      >
        {copied ? <Check size={14} className="text-[#15803D]" /> : <Copy size={14} />}
      </button>
    </div>
  );
}

function CodeBlock({ children }: { children: string }) {
  return (
    <pre className="mt-4 overflow-x-auto rounded-xl border border-[#1E293B] bg-[#0F172A] p-4 font-mono-tech text-[12.5px] leading-[1.65] text-[#E2E8F0]">
      <code>{children}</code>
    </pre>
  );
}

export function DocsPage({ onNavigate }: DocsPageProps) {
  return (
    <div className="min-h-screen bg-[#F5F7FB] text-[#17233B]">
      <PageHero
        eyebrow="Technical documentation"
        title="How Everkeep is built on BNB Chain and Zama FHE."
        subtitle="Architecture, smart contract design, backend services, security boundaries, local setup, and verified BNB Smart Chain Testnet deployments."
        onNavigate={onNavigate}
      />

      <main className="py-14 md:py-20">
        <div className="ek-container grid grid-cols-1 gap-10 lg:grid-cols-[240px_1fr]">
          {/* Sticky sidebar TOC */}
          <aside className="hidden lg:block">
            <nav
              aria-label="Documentation sections"
              className="sticky top-8 rounded-2xl border border-[#E2E8F2] bg-white p-5"
            >
              <p className="font-mono-tech text-[11px] font-medium uppercase tracking-[0.08em] text-[#6C7A94]">
                On this page
              </p>
              <ul className="mt-3 space-y-2 text-[13.5px]">
                {TOC_ITEMS.map((item) => (
                  <li key={item.id}>
                    <a
                      href={`#${item.id}`}
                      className="block rounded-md px-2 py-1 text-[#4A5975] transition-colors hover:bg-[#F5F7FB] hover:text-[#123C78]"
                    >
                      {item.label}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
          </aside>

          {/* Main documentation article */}
          <article className="min-w-0 space-y-12">
            {/* 1. Introduction */}
            <section id="introduction" className="scroll-mt-8 rounded-2xl border border-[#E2E8F2] bg-white p-7 md:p-9">
              <p className="font-mono-tech text-[11.5px] font-medium uppercase tracking-[0.08em] text-[#2563EB]">
                01 · Overview
              </p>
              <h2 className="mt-2 font-display text-[26px] font-semibold">Introduction</h2>
              <p className="mt-4 text-[15px] leading-[1.7] text-[#4A5975]">
                Everkeep is a confidential family financial-protection vault built for the BNB Chain Privacy Hackathon.
                It lets a wallet owner lock confidential stablecoin reserves inside a dedicated, non-upgradeable{" "}
                <code className="rounded bg-[#F5F7FB] px-1.5 py-0.5 font-mono-tech text-[13px] text-[#17233B]">
                  FamilyVault
                </code>{" "}
                smart contract, split deposits into Protected and Available buckets, register up to five beneficiaries
                with encrypted basis-point shares, and trigger atomic succession if check-ins and the grace period expire.
              </p>
              <p className="mt-3 text-[15px] leading-[1.7] text-[#4A5975]">
                The current deployment targets{" "}
                <strong className="text-[#17233B]">BNB Smart Chain Testnet (Chain ID 97)</strong> exclusively, using
                mock assets and a strict zero-cost (₦0 / $0) Cloudflare Free-tier backend architecture.
              </p>
            </section>

            {/* 2. Architecture overview */}
            <section id="architecture" className="scroll-mt-8 rounded-2xl border border-[#E2E8F2] bg-white p-7 md:p-9">
              <p className="font-mono-tech text-[11.5px] font-medium uppercase tracking-[0.08em] text-[#2563EB]">
                02 · System design
              </p>
              <h2 className="mt-2 font-display text-[26px] font-semibold">Architecture overview</h2>
              <p className="mt-3 text-[15px] leading-[1.7] text-[#4A5975]">
                Everkeep separates wallet-signed financial authority from off-chain coordination. The backend never
                custodies user private keys, never stores plaintext financial amounts, and relays only bounded
                owner-signed check-in signatures or succession execution triggers.
              </p>

              <div className="mt-6 flex flex-col items-stretch gap-2">
                {ARCH_LAYERS.map((layer, idx) => {
                  const boxClass =
                    layer.tone === "navy"
                      ? "border-[#123C78] bg-[#123C78] text-white"
                      : layer.tone === "blue"
                        ? "border-[#BFDBFE] bg-[#EFF6FF] text-[#123C78]"
                        : "border-[#E2E8F2] bg-[#F8FAFC] text-[#17233B]";
                  const subClass =
                    layer.tone === "navy" ? "text-white/80" : "text-[#4A5975]";

                  return (
                    <div key={layer.title}>
                      <div className={`rounded-xl border px-5 py-3.5 ${boxClass}`}>
                        <div className="font-display text-[15px] font-semibold">{layer.title}</div>
                        <p className={`mt-1 text-[13.5px] leading-relaxed ${subClass}`}>{layer.detail}</p>
                      </div>
                      {idx < ARCH_LAYERS.length - 1 && (
                        <div className="flex justify-center py-1 text-[#94A3B8]" aria-hidden="true">
                          <ArrowDown size={16} />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>

            {/* 3. BNB Chain integration */}
            <section id="bnb-chain" className="scroll-mt-8 rounded-2xl border border-[#E2E8F2] bg-white p-7 md:p-9">
              <p className="font-mono-tech text-[11.5px] font-medium uppercase tracking-[0.08em] text-[#2563EB]">
                03 · Network
              </p>
              <h2 className="mt-2 font-display text-[26px] font-semibold">BNB Chain integration</h2>
              <p className="mt-3 text-[15px] leading-[1.7] text-[#4A5975]">
                All on-chain deployment and indexing target BNB Smart Chain Testnet (Chain ID{" "}
                <code className="rounded bg-[#F5F7FB] px-1.5 py-0.5 font-mono-tech text-[13px] text-[#17233B]">97</code>
                ). Contracts are compiled with Solidity{" "}
                <code className="rounded bg-[#F5F7FB] px-1.5 py-0.5 font-mono-tech text-[13px] text-[#17233B]">0.8.27</code>
                , EVM target{" "}
                <code className="rounded bg-[#F5F7FB] px-1.5 py-0.5 font-mono-tech text-[13px] text-[#17233B]">cancun</code>
                , optimizer enabled (200 runs), and{" "}
                <code className="rounded bg-[#F5F7FB] px-1.5 py-0.5 font-mono-tech text-[13px] text-[#17233B]">viaIR: true</code>
                .
              </p>
              <ul className="mt-4 space-y-2 text-[14.5px] leading-relaxed text-[#4A5975]">
                <li>• <strong className="text-[#17233B]">Custom FHEVM config:</strong> dual-mode network selection supports local Hardhat (<code className="font-mono-tech text-[12.5px]">31337</code>) and live BNB Testnet (<code className="font-mono-tech text-[12.5px]">97</code>) host contracts.</li>
                <li>• <strong className="text-[#17233B]">Gas &amp; HCU budget:</strong> measured five-beneficiary <code className="font-mono-tech text-[12.5px]">executeSuccession()</code> used 15,222,512 global HCU (limit 20,000,000) and 4,148,064 sequential depth (limit 5,000,000).</li>
                <li>• <strong className="text-[#17233B]">Event indexing:</strong> bounded <code className="font-mono-tech text-[12.5px]">eth_getLogs</code> scanning tracks <code className="font-mono-tech text-[12.5px]">VaultCreated</code> and vault lifecycle events with confirmation depth and cursor persistence.</li>
              </ul>
            </section>

            {/* 4. Zama confidential computing */}
            <section id="zama-fhe" className="scroll-mt-8 rounded-2xl border border-[#E2E8F2] bg-white p-7 md:p-9">
              <p className="font-mono-tech text-[11.5px] font-medium uppercase tracking-[0.08em] text-[#2563EB]">
                04 · Confidentiality
              </p>
              <h2 className="mt-2 font-display text-[26px] font-semibold">Zama confidential computing</h2>
              <p className="mt-3 text-[15px] leading-[1.7] text-[#4A5975]">
                Everkeep integrates Zama FHEVM (confidential protocol ID{" "}
                <code className="rounded bg-[#F5F7FB] px-1.5 py-0.5 font-mono-tech text-[13px] text-[#17233B]">10001</code>
                ) and ERC-7984 confidential tokens (<code className="font-mono-tech text-[13px]">cUSDCMock</code>, 6 decimals).
                Deposits, reserve/available splits, beneficiary percentages, and succession payouts are computed directly
                on encrypted handles.
              </p>
              <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="rounded-xl border border-[#E2E8F2] bg-[#F8FAFC] p-4">
                  <div className="font-display text-[14.5px] font-semibold text-[#17233B]">Encrypted state</div>
                  <p className="mt-1.5 text-[13.5px] leading-relaxed text-[#4A5975]">
                    Balances use <code className="font-mono-tech text-[12px]">euint64</code> handles. Beneficiary shares
                    use <code className="font-mono-tech text-[12px]">euint16</code> handles.
                  </p>
                </div>
                <div className="rounded-xl border border-[#E2E8F2] bg-[#F8FAFC] p-4">
                  <div className="font-display text-[14.5px] font-semibold text-[#17233B]">KMS validity proofs</div>
                  <p className="mt-1.5 text-[13.5px] leading-relaxed text-[#4A5975]">
                    Beneficiary confirmation decrypts only the 1-bit validity check (every share &gt; 0 and sum equals
                    10,000 bps) without revealing individual shares.
                  </p>
                </div>
              </div>
            </section>

            {/* 5. Smart contract architecture */}
            <section id="smart-contracts" className="scroll-mt-8 rounded-2xl border border-[#E2E8F2] bg-white p-7 md:p-9">
              <p className="font-mono-tech text-[11.5px] font-medium uppercase tracking-[0.08em] text-[#2563EB]">
                05 · Solidity
              </p>
              <h2 className="mt-2 font-display text-[26px] font-semibold">Smart contract architecture</h2>
              <p className="mt-3 text-[15px] leading-[1.7] text-[#4A5975]">
                Everkeep uses a non-upgradeable, one-vault-per-owner architecture. Each owner deploys an isolated{" "}
                <code className="font-mono-tech text-[13px]">FamilyVault</code> via{" "}
                <code className="font-mono-tech text-[13px]">VaultFactory</code>.
              </p>
              <ul className="mt-4 space-y-2.5 text-[14.5px] leading-relaxed text-[#4A5975]">
                <li>• <strong className="text-[#17233B]">VaultFactory:</strong> deploys one dedicated <code className="font-mono-tech text-[12.5px]">FamilyVault</code> per owner and emits <code className="font-mono-tech text-[12.5px]">VaultCreated</code>. The M7 deployment embeds the updated vault creation bytecode (18,073 bytes) enforcing <code className="font-mono-tech text-[12.5px]">MAX_CHECK_IN_SIG_LIFETIME = 900</code> seconds on-chain.</li>
                <li>• <strong className="text-[#17233B]">FamilyVault:</strong> accepts ERC-7984 <code className="font-mono-tech text-[12.5px]">confidentialTransferAndCall</code> deposits, tracks Protected vs Available encrypted buckets, enforces owner-only ACL decryption, supports EIP-712 relayed check-ins, and executes atomic succession payouts.</li>
                <li>• <strong className="text-[#17233B]">Direct deposit reconciliation:</strong> <code className="font-mono-tech text-[12.5px]">reconcileDirectDeposits()</code> uses encrypted <code className="font-mono-tech text-[12.5px]">FHE.select</code> logic to safely absorb surpluses without decrypting or emitting misleading events.</li>
              </ul>
            </section>

            {/* 6. Backend architecture */}
            <section id="backend" className="scroll-mt-8 rounded-2xl border border-[#E2E8F2] bg-white p-7 md:p-9">
              <p className="font-mono-tech text-[11.5px] font-medium uppercase tracking-[0.08em] text-[#2563EB]">
                06 · API &amp; jobs
              </p>
              <h2 className="mt-2 font-display text-[26px] font-semibold">Backend architecture</h2>
              <p className="mt-3 text-[15px] leading-[1.7] text-[#4A5975]">
                The Stage 2 backend (<code className="font-mono-tech text-[13px]">apps/api</code>) runs on Cloudflare
                Workers Free tier using Hono, Drizzle ORM over Cloudflare D1 (SQLite), Cloudflare Queues and Cron
                triggers, and Resend for outbound email notifications.
              </p>
              <ul className="mt-4 space-y-2 text-[14.5px] leading-relaxed text-[#4A5975]">
                <li>• <strong className="text-[#17233B]">D1 database:</strong> stores non-custodial user sessions, encrypted email records, verification token envelopes, event sync cursors, job ledger state, notification attempts, and rate-limit buckets.</li>
                <li>• <strong className="text-[#17233B]">Queue execution:</strong> queue messages carry only <code className="font-mono-tech text-[12.5px]">{"{ jobId }"}</code>; consumers claim an authoritative D1 lease before executing handlers, preventing duplicate execution.</li>
                <li>• <strong className="text-[#17233B]">Lifecycle notifications:</strong> check-in reminders and vault lifecycle alerts are recorded idempotently in D1; live outbound Resend email delivery is deferred until a sending domain is configured.</li>
              </ul>
            </section>

            {/* 7. Wallet authentication */}
            <section id="authentication" className="scroll-mt-8 rounded-2xl border border-[#E2E8F2] bg-white p-7 md:p-9">
              <p className="font-mono-tech text-[11.5px] font-medium uppercase tracking-[0.08em] text-[#2563EB]">
                07 · Auth
              </p>
              <h2 className="mt-2 font-display text-[26px] font-semibold">Wallet authentication</h2>
              <p className="mt-3 text-[15px] leading-[1.7] text-[#4A5975]">
                Authentication uses Sign-In with Ethereum (SIWE) against Chain ID 97 with server-controlled domain and
                URI validation, single-use nonce consumption, low-s signature enforcement, and HTTP-only session cookies.
                Sessions never grant custody of funds or signing authority over MetaMask transactions.
              </p>
            </section>

            {/* 8. Beneficiary & email security */}
            <section id="beneficiaries-email" className="scroll-mt-8 rounded-2xl border border-[#E2E8F2] bg-white p-7 md:p-9">
              <p className="font-mono-tech text-[11.5px] font-medium uppercase tracking-[0.08em] text-[#2563EB]">
                08 · Off-chain privacy
              </p>
              <h2 className="mt-2 font-display text-[26px] font-semibold">Beneficiary &amp; email security</h2>
              <p className="mt-3 text-[15px] leading-[1.7] text-[#4A5975]">
                Email addresses and temporary verification delivery tokens are encrypted at rest with{" "}
                <strong className="text-[#17233B]">AES-256-GCM</strong> envelope encryption using unique IVs and
                context-bound Additional Authenticated Data (AAD) so ciphertexts cannot be substituted across users,
                beneficiaries, or vaults. Key-version fields support rotation, and terminal verification tokens are wiped
                after completion or expiration.
              </p>
            </section>

            {/* 9. Check-in & succession lifecycle */}
            <section id="lifecycle" className="scroll-mt-8 rounded-2xl border border-[#E2E8F2] bg-white p-7 md:p-9">
              <p className="font-mono-tech text-[11.5px] font-medium uppercase tracking-[0.08em] text-[#2563EB]">
                09 · Protection flow
              </p>
              <h2 className="mt-2 font-display text-[26px] font-semibold">Check-in &amp; succession lifecycle</h2>
              <ol className="mt-4 space-y-2.5 text-[14.5px] leading-relaxed text-[#4A5975]">
                <li>1. <strong className="text-[#17233B]">Vault activation:</strong> owner configures check-in interval, grace period, and reserve ratio.</li>
                <li>2. <strong className="text-[#17233B]">Active check-ins:</strong> owner checks in directly on-chain via <code className="font-mono-tech text-[12.5px]">checkIn()</code> (the EIP-712 <code className="font-mono-tech text-[12.5px]">checkInBySig()</code> 900-second expiry cap is enforced in the M7 contract while its relayer UI remains deferred).</li>
                <li>3. <strong className="text-[#17233B]">Missed check-in &amp; grace period:</strong> late check-ins remain accepted throughout the grace window and anytime prior to execution; reminder records are tracked in D1 (live outbound email delivery deferred).</li>
                <li>4. <strong className="text-[#17233B]">Atomic succession:</strong> triggered strictly by owner inactivity once both windows expire (not legal death verification). Anyone may call <code className="font-mono-tech text-[12.5px]">executeSuccession()</code> permissionlessly, and beneficiaries can inspect received funds account-free at <code className="font-mono-tech text-[12.5px]">/beneficiary</code>.</li>
              </ol>
            </section>

            {/* 10. Developer setup */}
            <section id="developer-setup" className="scroll-mt-8 rounded-2xl border border-[#E2E8F2] bg-white p-7 md:p-9">
              <p className="font-mono-tech text-[11.5px] font-medium uppercase tracking-[0.08em] text-[#2563EB]">
                10 · Local setup
              </p>
              <h2 className="mt-2 font-display text-[26px] font-semibold">Developer setup</h2>
              <p className="mt-3 text-[15px] leading-[1.7] text-[#4A5975]">
                Run the frontend and backend locally without provisioning paid infrastructure or supplying real secrets.
                Never commit private keys, seed phrases, or API tokens to the repository.
              </p>
              <CodeBlock>{`# Start the frontend (Vite dev server on port 5173)
npm --prefix apps/web run dev

# Build and typecheck the frontend
npm --prefix apps/web run typecheck
npm --prefix apps/web run build

# Run the backend locally with Cloudflare D1 (local env)
npm --prefix apps/api run d1:migrate:local
npm --prefix apps/api run dev:local`}</CodeBlock>
            </section>

            {/* 11. Testing */}
            <section id="testing" className="scroll-mt-8 rounded-2xl border border-[#E2E8F2] bg-white p-7 md:p-9">
              <p className="font-mono-tech text-[11.5px] font-medium uppercase tracking-[0.08em] text-[#2563EB]">
                11 · Verification
              </p>
              <h2 className="mt-2 font-display text-[26px] font-semibold">Testing</h2>
              <p className="mt-3 text-[15px] leading-[1.7] text-[#4A5975]">
                Automated checks cover backend authentication, envelope encryption, indexing, queue execution, and
                Hardhat smart-contract regression suites (including five-beneficiary HCU measurements).
              </p>
              <CodeBlock>{`# Backend TypeScript check & Node test suite (69/69 passing)
npm --prefix apps/api run typecheck
npm --prefix apps/api test

# Frontend TypeScript check, Node test suite (115/115 passing) & build
npm --prefix apps/web run typecheck
node --test apps/web/test/*.test.mjs
npm --prefix apps/web run build

# Smart contract tests (24/24 passing in local Hardhat FHEVM Chain 31337)`}</CodeBlock>
            </section>

            {/* 12. Contract addresses */}
            <section id="contracts" className="scroll-mt-8 rounded-2xl border border-[#E2E8F2] bg-white p-7 md:p-9">
              <p className="font-mono-tech text-[11.5px] font-medium uppercase tracking-[0.08em] text-[#2563EB]">
                12 · Deployments
              </p>
              <h2 className="mt-2 font-display text-[26px] font-semibold">Contract addresses</h2>
              <p className="mt-3 text-[15px] leading-[1.7] text-[#4A5975]">
                Verified deployments on <strong className="text-[#17233B]">BNB Smart Chain Testnet (Chain ID 97)</strong>.
                Do not send mainnet assets to these addresses.
              </p>

              <div className="mt-6 space-y-4">
                <div className="rounded-xl border border-[#BFDBFE] bg-[#F8FBFF] p-5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-display text-[15.5px] font-semibold text-[#17233B]">
                      VaultFactory (Current — M7)
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#DCFCE7] px-2.5 py-0.5 text-[11px] font-semibold text-[#166534]">
                      <CheckCircle2 size={12} /> Active
                    </span>
                  </div>
                  <CopyAddress address="0x30a904308e8bd903E236E93B4E09342B0A09D08F" />
                  <p className="mt-2 text-[13px] leading-relaxed text-[#4A5975]">
                    Deployed at block <code className="font-mono-tech">150871573</code> · Tx{" "}
                    <code className="break-all font-mono-tech text-[11.5px]">
                      0xf9b95bffdbf2259203543bcc5395e94045313703240d2eeb88f28add3f89806f
                    </code>
                    . Enforces <code className="font-mono-tech">MAX_CHECK_IN_SIG_LIFETIME = 900</code> seconds. BscScan
                    source verification is <strong className="text-[#17233B]">pending</strong> (standard-JSON package
                    prepared in <code className="font-mono-tech text-[12px]">m7/bscscan-verification/</code>).
                  </p>
                </div>

                <div className="rounded-xl border border-[#E2E8F2] bg-white p-5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-display text-[15.5px] font-semibold text-[#17233B]">
                      cUSDCMock (ERC-7984 Confidential Token)
                    </span>
                    <span className="rounded-full bg-[#E8F0FE] px-2.5 py-0.5 text-[11px] font-semibold text-[#123C78]">
                      Mock token
                    </span>
                  </div>
                  <CopyAddress address="0xbD875FBC6048461f703691793049Da082CeF9e78" />
                  <p className="mt-2 text-[13px] text-[#4A5975]">
                    6 decimals · Zama confidential protocol ID <code className="font-mono-tech">10001</code> · Mock
                    testnet asset wrapping <code className="font-mono-tech">USDCMock</code>.
                  </p>
                </div>

                <div className="rounded-xl border border-[#E2E8F2] bg-white p-5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-display text-[15.5px] font-semibold text-[#17233B]">
                      USDCMock (Underlying Testnet Mock Token)
                    </span>
                    <span className="rounded-full bg-[#E8F0FE] px-2.5 py-0.5 text-[11px] font-semibold text-[#123C78]">
                      Mock token
                    </span>
                  </div>
                  <CopyAddress address="0xF468c93b4f9c5fc72698D0674b7c5C61CeD124DC" />
                  <p className="mt-2 text-[13px] text-[#4A5975]">
                    Underlying standard mock asset wrapped into <code className="font-mono-tech">cUSDCMock</code> on Chain ID 97.
                  </p>
                </div>

                <div className="rounded-xl border border-[#BFDBFE] bg-[#F8FBFF] p-5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-display text-[15.5px] font-semibold text-[#17233B]">
                      FamilyVault (Verified Live Testnet Instance)
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#DCFCE7] px-2.5 py-0.5 text-[11px] font-semibold text-[#166534]">
                      <CheckCircle2 size={12} /> Active
                    </span>
                  </div>
                  <CopyAddress address="0xb29d2b4b77795516a849da94a5fcdb1396ad18d4" />
                  <p className="mt-2 text-[13px] leading-relaxed text-[#4A5975]">
                    First verified <code className="font-mono-tech">FamilyVault</code> deployed from the M7 factory (Active,
                    70% reserve, 14-day interval, 7-day grace, 2 confirmed beneficiaries). Each new owner receives their own
                    dedicated, non-upgradeable vault address upon creation.
                  </p>
                </div>

                <div className="rounded-xl border border-[#E2E8F2] bg-[#F8FAFC] p-5 opacity-90">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-display text-[15.5px] font-semibold text-[#4A5975]">
                      VaultFactory (Previous — Legacy)
                    </span>
                    <span className="rounded-full bg-[#E2E8F2] px-2.5 py-0.5 text-[11px] font-semibold text-[#4A5975]">
                      Legacy
                    </span>
                  </div>
                  <CopyAddress address="0x5f4AE696aC5ba2456B3F5BEAC07CB83eFa3d4B94" />
                  <p className="mt-2 text-[13px] text-[#5B6B86]">
                    Preserved untouched for history. Predates the on-chain 900-second{" "}
                    <code className="font-mono-tech">checkInBySig</code> expiry cap; do not use for new vaults.
                  </p>
                </div>
              </div>
            </section>

            {/* 13. Known limitations */}
            <section id="limitations" className="scroll-mt-8 rounded-2xl border border-[#FDE68A] bg-[#FFFBEB] p-7 md:p-9">
              <div className="flex items-center gap-2.5 text-[#92400E]">
                <AlertTriangle size={20} />
                <h2 className="font-display text-[24px] font-semibold">Known limitations</h2>
              </div>
              <ul className="mt-4 space-y-2.5 text-[14.5px] leading-relaxed text-[#78350F]">
                <li>• <strong className="text-[#451A03]">Testnet only:</strong> runs strictly on BNB Smart Chain Testnet (Chain ID 97) with mock assets. Mainnet is out of scope.</li>
                <li>• <strong className="text-[#451A03]">No external security audit:</strong> Everkeep is hackathon software and has not undergone an independent third-party audit.</li>
                <li>• <strong className="text-[#451A03]">Pending explorer verification:</strong> the M7 <code className="font-mono-tech text-[12.5px]">VaultFactory</code> BscScan source verification package is prepared locally but has not yet been submitted.</li>
                <li>• <strong className="text-[#451A03]">Public blockchain metadata:</strong> wallet addresses, transaction hashes, timestamps, gas costs, lifecycle events, and reserve/schedule settings remain publicly visible on-chain.</li>
                <li>• <strong className="text-[#451A03]">Deferred features:</strong> live outbound Resend email delivery (no sending domain configured yet) and the relayed EIP-712 <code className="font-mono-tech text-[12.5px]">checkInBySig()</code> UI flow remain deferred.</li>
                <li>• <strong className="text-[#451A03]">Succession verification scope:</strong> live succession has intentionally not been executed on the active Chain 97 demo vault (<code className="font-mono-tech text-[12.5px]">0xb29d2b4b...</code>); full atomic succession and beneficiary decryption are verified in the local Hardhat FHEVM test suite (Chain ID 31337).</li>
              </ul>
            </section>

            {/* Bottom CTA */}
            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => onNavigate("/how-it-works")}
                className="ek-btn-press inline-flex items-center gap-2 rounded-full bg-[#2563EB] px-6 py-3 text-[14px] font-semibold text-white transition-colors hover:bg-[#1D4ED8]"
              >
                Explore how it works <ArrowRight size={16} />
              </button>
              <button
                type="button"
                onClick={() => onNavigate("/privacy")}
                className="ek-btn-press inline-flex items-center gap-2 rounded-full border border-[#CBD5E1] bg-white px-6 py-3 text-[14px] font-semibold text-[#17233B] transition-colors hover:border-[#2563EB] hover:text-[#123C78]"
              >
                Privacy &amp; security
              </button>
            </div>
          </article>
        </div>
      </main>

      <Footer onNavigate={onNavigate} />
    </div>
  );
}
