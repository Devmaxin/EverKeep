import { AlertTriangle, ArrowRight, Eye, KeyRound, Lock, Mail, Server, ShieldCheck } from "lucide-react";
import { Footer } from "../components/Footer";
import { PageHero } from "../components/PageHero";

interface PrivacyPageProps {
  onNavigate: (path: string) => void;
}

export function PrivacyPage({ onNavigate }: PrivacyPageProps) {
  return (
    <div className="min-h-screen bg-[#F5F7FB] text-[#17233B]">
      <PageHero
        eyebrow="Privacy & security"
        title="Privacy is not an afterthought. It's part of the architecture."
        subtitle="A clear, technically honest breakdown of what Zama FHE encrypts on-chain, what our backend encrypts in storage, and what remains publicly visible on BNB Smart Chain Testnet."
        onNavigate={onNavigate}
      />

      {/* Confidential computing intro */}
      <main>
      <section className="border-b border-[#E2E8F2] bg-white py-16 md:py-20">
        <div className="ek-container grid grid-cols-1 items-start gap-10 lg:grid-cols-[1.05fr_1fr]">
          <div>
            <p className="font-mono-tech text-[12px] font-medium uppercase tracking-[0.08em] text-[#2563EB]">
              Zama FHEVM
            </p>
            <h2 className="mt-2 font-display text-[28px] font-semibold sm:text-[36px]">
              Computation on encrypted values.
            </h2>
          </div>
          <p className="text-[15.5px] leading-[1.7] text-[#4A5975]">
            Everkeep uses Zama&apos;s Fully Homomorphic Encryption (FHEVM) and the ERC-7984 confidential token standard (
            <code className="rounded bg-[#F5F7FB] px-1.5 py-0.5 font-mono-tech text-[13px] text-[#17233B]">cUSDCMock</code>, protocol ID{" "}
            <code className="rounded bg-[#F5F7FB] px-1.5 py-0.5 font-mono-tech text-[13px] text-[#17233B]">10001</code>). Smart contracts can split deposits into Protected and Available buckets, check that beneficiary allocations sum to 10,000 basis points, and execute succession payouts — all while operating on encrypted{" "}
            <code className="rounded bg-[#F5F7FB] px-1.5 py-0.5 font-mono-tech text-[13px] text-[#17233B]">euint</code> values rather than plaintext amounts.
          </p>
        </div>
      </section>

      {/* Confidential vs Public comparison */}
      <section className="py-16 md:py-20">
        <div className="ek-container grid grid-cols-1 gap-6 md:grid-cols-2">
          <div className="rounded-2xl border border-[#BFDBFE] bg-white p-7">
            <div className="flex items-center gap-2.5 text-[#123C78]">
              <Lock size={20} className="text-[#2563EB]" />
              <h2 className="font-display text-[22px] font-semibold">What remains confidential</h2>
            </div>
            <ul className="mt-5 space-y-3 text-[14.5px] leading-relaxed text-[#4A5975]">
              <li>• <strong className="text-[#17233B]">Protected &amp; available vault balances:</strong> stored as encrypted <code className="rounded bg-[#F5F7FB] px-1 py-0.5 font-mono-tech text-[12.5px] text-[#17233B]">euint64</code> handles with owner-only ACL decryption permissions.</li>
              <li>• <strong className="text-[#17233B]">Deposit, withdrawal &amp; payout amounts:</strong> never emitted in Solidity events and never stored in backend D1 tables.</li>
              <li>• <strong className="text-[#17233B]">Individual beneficiary shares:</strong> stored as encrypted <code className="rounded bg-[#F5F7FB] px-1 py-0.5 font-mono-tech text-[12.5px] text-[#17233B]">euint16</code> handles; only a 1-bit validity result (<code className="rounded bg-[#F5F7FB] px-1 py-0.5 font-mono-tech text-[12px] text-[#17233B]">all &gt; 0 &amp;&amp; sum == 10,000</code>) is publicly verified by KMS.</li>
              <li>• <strong className="text-[#17233B]">Stored email addresses &amp; relay signatures:</strong> encrypted in D1 before persistence with AES-256-GCM.</li>
            </ul>
          </div>

          <div className="rounded-2xl border border-[#E2E8F2] bg-white p-7">
            <div className="flex items-center gap-2.5 text-[#17233B]">
              <Eye size={20} className="text-[#6C7A94]" />
              <h2 className="font-display text-[22px] font-semibold">What remains public</h2>
            </div>
            <ul className="mt-5 space-y-3 text-[14.5px] leading-relaxed text-[#4A5975]">
              <li>• <strong className="text-[#17233B]">Wallet &amp; contract addresses:</strong> owner, beneficiary, VaultFactory, and FamilyVault addresses are public on-chain.</li>
              <li>• <strong className="text-[#17233B]">Transaction metadata:</strong> hashes, timestamps, block numbers, gas usage, and caller addresses are always public on BNB Smart Chain.</li>
              <li>• <strong className="text-[#17233B]">Lifecycle events:</strong> <code className="rounded bg-[#F5F7FB] px-1 py-0.5 font-mono-tech text-[12.5px] text-[#17233B]">VaultActivated</code>, <code className="rounded bg-[#F5F7FB] px-1 py-0.5 font-mono-tech text-[12.5px] text-[#17233B]">DepositAccepted(from)</code>, <code className="rounded bg-[#F5F7FB] px-1 py-0.5 font-mono-tech text-[12.5px] text-[#17233B]">AvailableWithdrawn</code>, <code className="rounded bg-[#F5F7FB] px-1 py-0.5 font-mono-tech text-[12.5px] text-[#17233B]">CheckedIn</code>, <code className="rounded bg-[#F5F7FB] px-1 py-0.5 font-mono-tech text-[12.5px] text-[#17233B]">BeneficiariesConfirmed</code>, and <code className="rounded bg-[#F5F7FB] px-1 py-0.5 font-mono-tech text-[12.5px] text-[#17233B]">SuccessionExecuted</code>.</li>
              <li>• <strong className="text-[#17233B]">Configuration parameters:</strong> reserve ratio (<code className="rounded bg-[#F5F7FB] px-1 py-0.5 font-mono-tech text-[12.5px] text-[#17233B]">reserveBps</code>), check-in interval, grace period, and pause flags.</li>
            </ul>
          </div>
        </div>
      </section>

      {/* Architecture defense layers */}
      <section className="border-t border-[#E2E8F2] bg-white py-16 md:py-20">
        <div className="ek-container">
          <div className="mb-12 max-w-[620px]">
            <p className="font-mono-tech text-[12px] font-medium uppercase tracking-[0.08em] text-[#2563EB]">
              Backend &amp; wallet security
            </p>
            <h2 className="mt-2 font-display text-[28px] font-semibold sm:text-[36px]">
              Layered protection without holding your keys.
            </h2>
          </div>

          <div className="grid grid-cols-1 gap-8 md:grid-cols-2">
            {[
              {
                icon: KeyRound,
                title: "Wallet security & ownership",
                body: "Authentication uses EIP-191 personal_sign bound to Chain ID 97, single-use server nonces, hashed session tokens in HttpOnly Secure __Host- cookies, CSRF tokens, and Origin checks. Everkeep never requests, receives, or stores your wallet private key or seed phrase.",
              },
              {
                icon: Mail,
                title: "Email privacy & verification",
                body: "Optional owner and beneficiary emails are encrypted with AES-256-GCM (random 12-byte IV, per-record AAD binding, versioned keys) plus keyed HMAC digests for scoped lookups. Live outbound Resend email delivery is deferred until a sending domain is configured.",
              },
              {
                icon: Server,
                title: "Relayer & transaction safety",
                body: "Direct wallet checkIn() is active in the UI today. Optional gas-sponsored EIP-712 checkInBySig() signatures (scoped to ACTION_CHECK_IN with a 900-second expiry cap) are enforced in the M7 contract, while the relayed check-in UI remains deferred.",
              },
              {
                icon: ShieldCheck,
                title: "Backend envelope encryption",
                body: "Versioned AES-256-GCM key classes cover email_enc, verif_token_enc, checkin_enc, relayer_tx_enc, and email_hmac, supporting optimistic-concurrency rotation, quarantine on decrypt failure, and key-retirement readiness gates.",
              },
            ].map((item) => (
              <div key={item.title} className="border-t border-[#E2E8F2] pt-5">
                <div className="flex items-center gap-2.5 text-[#17233B]">
                  <item.icon size={18} className="text-[#2563EB]" />
                  <h3 className="font-display text-[19px] font-semibold">{item.title}</h3>
                </div>
                <p className="mt-2.5 text-[14.5px] leading-[1.7] text-[#5B6B86]">{item.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Honest limitations */}
      <section className="py-16 md:py-20">
        <div className="ek-container">
          <div className="rounded-2xl border border-[#FDE68A] bg-[#FFFBEB] p-7">
            <div className="flex items-center gap-2.5 text-[#92400E]">
              <AlertTriangle size={20} />
              <h2 className="font-display text-[22px] font-semibold">Security boundaries &amp; current limitations</h2>
            </div>
            <ul className="mt-4 space-y-2.5 text-[14.5px] leading-relaxed text-[#78350F]">
              <li>• <strong>Testnet only:</strong> Everkeep currently runs exclusively on BNB Smart Chain Testnet (Chain ID 97) with mock assets (<code className="font-mono-tech text-[12.5px]">USDCMock</code> / <code className="font-mono-tech text-[12.5px]">cUSDCMock</code>). It is NOT deployed for mainnet or real-value assets.</li>
              <li>• <strong>No external third-party audit:</strong> Smart contracts and backend code have undergone internal automated and read-only reviews only — not an independent paid audit or certification.</li>
              <li>• <strong>Backend metadata visibility:</strong> While the backend never stores plaintext emails, amounts, or balance handles, it processes operational metadata (wallet addresses, tx hashes, lifecycle timestamps, and HMAC lookup digests).</li>
              <li>• <strong>Testnet verification status:</strong> Live vault creation, beneficiary confirmation, activation, confidential deposit, confidential withdrawal, and direct check-in are verified on BNB Smart Chain Testnet (Chain ID 97). Live succession has intentionally not been executed on the active demo vault and is verified end-to-end in the local Hardhat FHEVM suite (Chain ID 31337). The M7 Factory BscScan verification package is prepared locally (<code className="font-mono-tech text-[12.5px]">m7/bscscan-verification/</code>) and pending submission.</li>
              <li>• <strong>Account-free beneficiary inspection:</strong> After succession executes, designated beneficiaries can decrypt only their own received <code className="font-mono-tech text-[12.5px]">cUSDCMock</code> balance client-side at <code className="font-mono-tech text-[12.5px]">/beneficiary</code> without an Everkeep account or backend exposure.</li>
              <li>• <strong>No absolute guarantees:</strong> Software cannot eliminate every risk. Always verify transaction details directly inside MetaMask before signing.</li>
            </ul>
          </div>

          <div className="mt-10 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#E2E8F2] bg-white p-7">
            <div>
              <h3 className="font-display text-[22px] font-semibold text-[#17233B]">Want to inspect the architecture?</h3>
              <p className="mt-1 text-[14.5px] text-[#5B6B86]">Explore the technical documentation overview or browse common questions.</p>
            </div>
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => onNavigate("/docs")}
                className="ek-btn-press inline-flex items-center gap-2 rounded-full bg-[#2563EB] px-6 py-3 text-[14px] font-semibold text-white hover:bg-[#1D4ED8]"
              >
                Read documentation <ArrowRight size={15} />
              </button>
              <button
                type="button"
                onClick={() => onNavigate("/faq")}
                className="ek-btn-press inline-flex items-center rounded-full border border-[#DCE4F0] bg-[#F5F7FB] px-6 py-3 text-[14px] font-semibold text-[#17233B] hover:bg-[#E8F0FE]"
              >
                View FAQ
              </button>
            </div>
          </div>
        </div>
      </section>
      </main>

      <Footer onNavigate={onNavigate} />
    </div>
  );
}
