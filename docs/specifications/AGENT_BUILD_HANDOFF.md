# Agent Build Handoff — Confidential Family Vault MVP

## 0. Your role and operating rules

You are the implementation agent for a testnet-only confidential family vault prototype. You must work **one stage at a time**. Do not receive or execute the entire project as one uncontrolled build task. The owner will authorize each stage separately.

Before changing files:
1. Inspect the repository, git status, existing architecture, scripts, tests and runtime versions.
2. Preserve existing working code. Never overwrite or delete files without understanding them.
3. Create a baseline report and commit/checkpoint only when explicitly allowed by the owner. Do not commit, push, deploy or spend funds without approval.
4. Read this handoff and the relevant specification files.
5. Identify conflicts between repository reality and these specs; report before making irreversible changes.

### Mandatory execution behaviour
- Work in small, reviewable increments.
- Never start a later stage until the current stage's acceptance criteria pass and the owner authorizes continuation.
- Do not invent missing addresses, API keys, contract behaviour, SDK methods or environment values.
- Do not mark tests passed without running them and showing evidence.
- Do not downgrade a privacy/security requirement silently.
- Do not make broad refactors outside the active stage.
- Do not commit, push, deploy, publish, or modify production services unless specifically authorized.
- After each stage, produce `docs/stage-reports/STAGE_N_REPORT.md` with files changed, commands run, test results, risks, decisions needed, and exact next-stage recommendation.
- Keep this pack and stage reports as the persistent source of truth. At the start of every new stage, read the handoff, relevant specs and all previous stage reports. Do not rely on chat memory alone.

## 1. Product baseline

Build a mobile-first confidential test-token vault on BNB Smart Chain testnet. Owner creates one dedicated vault contract, designates 1–5 beneficiaries with public wallet addresses and verified offchain emails, configures a future-deposit reserve split and check-in/grace schedule, funds using cUSDCMock through the supported confidential callback flow, and checks in periodically. After deadline, if succession is not paused, anyone can execute atomic distribution to beneficiaries. This is not proof of death, a legal will, or a production financial service.

Read all `docs` specs. Approved product decisions are authoritative. The ten Section 2A clarifications are approved:
1. MetaMask primary wallet; other wallets only after testing.
2. One dedicated vault contract per owner, deployed by factory.
3. Direct owner-wallet check-in fallback if relayer unavailable.
4. Permissionless succession execution after eligibility and if not paused.
5. Beneficiary notification when designated and when succession executes.
6. Owner and beneficiary emails verified before activation.
7. Guide users through USDCMock acquisition and cUSDCMock wrapping; no custom faucet.
8. BNB Smart Chain testnet only.
9. Restricted recovery/migration strategy without arbitrary admin custody.
10. Keep allocations encrypted, subject to technical feasibility; no silent plaintext downgrade.

## 2. Critical technical cautions

- Verify BNB testnet-specific token addresses and bytecode. Do not copy Ethereum Sepolia addresses.
- Current Zama SDK direction is `@zama-fhe/sdk` and `@zama-fhe/react-sdk`; legacy `@zama-fhe/relayer-sdk` is deprecated. Verify exact versions, chain configuration and API against current official docs before coding.
- ERC-7984 callback documentation does not prove deployed cUSDCMock callback/refund behaviour. Test it.
- Callback funding may not prevent ordinary direct confidential transfers. Do not claim deposit pause blocks all transfers unless token-level proof exists.
- Solidity cannot use encrypted booleans directly in ordinary `require`. Prove allocation nonzero/sum validation without revealing values.
- Prove FHE ACLs, encrypted accounting, available-only withdrawal, atomic up-to-five payouts, rounding and gas/FHE limits.
- Never use backend plaintext balances or private keys.
- No admin sweep, upgrade, owner override or arbitrary rescue function.

## 3. Stage plan and authorization gates

### Stage 0 — Repository reconnaissance and technical spike plan
**Scope:** inspect repository and environment; do not build product features.
Tasks:
- Report framework, package manager, runtime, compiler, Foundry/Hardhat, dependency versions, folder structure, tests, environment variables and deployment configuration.
- Record git status and protect existing work.
- Verify official BNB testnet config and current Zama SDK docs.
- Resolve exact BNB cUSDCMock/USDCMock addresses from official BNB testnet registry; verify chain ID, bytecode, decimals, interfaces.
- Prepare isolated spike plan and minimal contract test harness.
Acceptance:
- `REPO_BASELINE.md` and `BNB_TESTNET_ADDRESSES.md` exist with evidence.
- No existing working files changed except documentation explicitly requested.
- POC plan is ordered by critical dependency.

### Stage 1 — Token and FHE proof of concept
**Scope:** isolated test harness only. No full vault or polished UI.
Tasks:
- Install pinned current SDK/dependencies only after compatibility validation.
- Prove USDCMock → cUSDCMock wrapping.
- Deploy minimal IERC7984Receiver test contract to BNB testnet if necessary.
- Prove callback, false/revert, refund, pause rejection, direct-transfer bypass and ACL behaviour.
- Test encrypted amount operations needed for reserve split.
- Test whether allocation validation can remain encrypted.
- Test a small confidential transfer/payout and failure rollback.
Acceptance:
- Update POC report with evidence for each test.
- No product implementation begins until funding/accounting/allocation/payout architecture is decided.
- Any blocker escalated to owner with options, consequences and recommended choice.

### Stage 2 — Contract architecture and implementation
**Prerequisite:** owner approves Stage 1 POC results and architecture.
Tasks:
- Implement factory and dedicated vault.
- Implement lifecycle, beneficiaries, encrypted allocations if proven, reserve accounting, withdrawal, pauses, check-in and succession.
- Add unit, fuzz, invariant and adversarial tests.
Acceptance:
- All contract invariants and tests pass locally.
- No unapproved admin powers.
- Max-five payout and atomicity demonstrated on target testnet.
- Deployment scripts assert chain ID 97 and verified token address.

### Stage 3 — Backend foundation
**Prerequisite:** contract interfaces and event model stable.
Tasks:
- Contact encryption and verification.
- Wallet-signature owner authentication.
- Notification queue and Resend integration.
- Reorg-aware event indexer.
- EIP-712 check-in relayer with strict action scope.
- Permissionless keeper/monitoring.
Acceptance:
- Backend cannot change settings or move assets.
- Email tokens are hashed/expiring/single-use.
- Notifications idempotent and amount-free.
- Relayer replay and unauthorized-action tests pass.

### Stage 4 — Design system and UX foundation
**Prerequisite:** user approves design references and design direction.
Tasks:
- Inspect provided inspiration; extract design principles, not copy protected UI/assets.
- Create tokens, typography, spacing, layout, responsive rules, component inventory and key screens in a design prototype or isolated frontend branch.
- Build interaction prototypes before wiring chain operations.
Acceptance:
- Owner approves visual direction and primary flows before full UI implementation.
- Design is mobile-first, polished, accessible and consistent with privacy/testnet disclosures.

### Stage 5 — Frontend implementation and integration
**Prerequisite:** contracts/backend APIs stable and design approved.
Tasks:
- Implement wallet/network guard, onboarding, vault creation, beneficiary setup, email verification, settings, funding, dashboard, check-in, activity and error states.
- Integrate Zama SDK, contract clients and backend.
- Add transaction-state handling and privacy-safe telemetry.
Acceptance:
- All critical user journeys work on BNB testnet.
- No mock success states in real integration.
- UI reflects chain state and handles unknown/pending states honestly.

### Stage 6 — End-to-end security and testnet release candidate
**Prerequisite:** Stages 2–5 pass.
Tasks:
- End-to-end tests, threat review, dependency scan, static analysis, fuzz/invariant run, gas/FHE measurement, secrets review and deployment rehearsal.
- Fix critical/high findings; document residual risk.
Acceptance:
- Security release blockers in `SECURITY_REQUIREMENTS.md` cleared.
- Owner reviews demo/testnet environment and approves release.
- No mainnet deployment or real funds.

### Stage 7 — Demo and submission support
**Prerequisite:** owner authorizes after stable release candidate.
Tasks:
- Prepare scripted user journey and screen capture checklist.
- Capture real testnet flows; no fabricated balances/transactions.
- Prepare architecture/privacy/security explanation and known limitations.
Acceptance:
- Demo accurately represents the deployed build and clearly states testnet/mock token status.

## 4. Stage prompt protocol

At each stage the owner will provide a short prompt containing:
- Stage number and scope.
- The relevant spec files.
- Stage report(s) to read.
- Allowed files/actions.
- Explicitly forbidden actions.

You must not infer authorization to start the next stage. When done, stop and report.

## 5. Required output after every stage

Create/update `docs/stage-reports/STAGE_N_REPORT.md` containing:
1. Stage objective and scope.
2. Repository baseline/commit hash.
3. Files created/modified/deleted.
4. Exact commands executed.
5. Test results with pass/fail counts and logs.
6. Testnet transaction hashes and verified addresses, if any.
7. Security/privacy observations.
8. Unresolved issues and blockers.
9. Decisions required from owner.
10. Whether acceptance criteria passed.
11. Recommended next stage, without starting it.

## 6. Git and environment safety

- No destructive cleanup, mass formatting, dependency upgrades or folder restructuring without approval.
- Do not commit or push unless asked.
- Do not deploy or send transactions without approval.
- Use `.env.example` with placeholders only; `.env` must be gitignored.
- Check `git diff` and `git status` before and after every stage.
- Keep build artifacts and secrets out of commits.
- Use a single package manager and lockfile consistent with repository.

## 7. Environment configuration template

Use placeholders until verified; never invent values:

```env
CHAIN_ID=97
BNB_TESTNET_RPC_URL=
EXPLORER_BASE_URL=
USDC_MOCK_ADDRESS=
CUSDC_MOCK_ADDRESS=
VAULT_FACTORY_ADDRESS=
DATABASE_URL=
RESEND_API_KEY=
EMAIL_ENCRYPTION_KEY_REFERENCE=
RELAYER_PRIVATE_KEY=
KEEPER_PRIVATE_KEY=
APP_BASE_URL=
```

Separate deployer key from relayer and keeper keys. Keep all private keys server-side or in secure local secret storage. Never expose them as `NEXT_PUBLIC_` or `VITE_` variables.

## 8. Definition of build-ready

The project is ready for staged implementation when:
- Product decisions are closed and reflected in docs.
- Architecture and user journeys are specified.
- Security/privacy boundaries are explicit.
- Technical unknowns have ordered POC gates and measurable acceptance criteria.
- Agent has clear stage-by-stage authorization rules.

This handoff achieves specification readiness, **not proof that all technical gates have passed**. The first agent assignment is Stage 0 only. Do not ask the agent to build the complete application in one pass.

## 9. Primary references to re-check at implementation time

- Zama SDK: https://github.com/zama-ai/sdk
- Zama SDK docs: https://docs.zama.org/protocol/sdk
- Zama legacy Relayer SDK deprecation/migration: https://github.com/zama-ai/relayer-sdk
- OpenZeppelin ERC-7984 token docs: https://docs.openzeppelin.com/confidential-contracts/token
- OpenZeppelin ERC-7984 API: https://docs.openzeppelin.com/confidential-contracts/api/token
- OpenZeppelin IERC7984Receiver interface: https://docs.openzeppelin.com/confidential-contracts/api/interfaces
- Zama protocol registry: https://github.com/zama-ai/protocol-registry
- Zama BNB Chain developer materials: https://www.zama.org/post/zama-developer-program-mainnet-season-6-build-confidential-finance-on-bnb-chain

Always verify the current BNB testnet-specific registry file and SDK chain support before coding. Do not use Ethereum Sepolia addresses for BNB testnet.
