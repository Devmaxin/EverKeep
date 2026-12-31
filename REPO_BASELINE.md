# Everkeep — Repository Baseline (Stage 0.5)

**Initialized:** 2026-12-22  
**Branch:** `master` (fresh local Git repo; no remote configured)  
**Stage:** 0.5 — Technical Proof of Concept (NOT product implementation)

## Repository Structure

```text
Everkeep/
├── .gitignore
├── package.json
├── package-lock.json
├── hardhat.config.ts
├── tsconfig.json
├── REPO_BASELINE.md
├── STAGE_0_RECONNAISSANCE_REPORT.md
├── contracts/poc/              # Isolated POC contracts ONLY (no Vault/Factory product code)
├── test/poc/                   # Isolated Hardhat FHEVM POC tests
└── docs/
    ├── specifications/         # Authoritative product/architecture/security specs (13 files)
    └── verification/
        ├── BNB_TESTNET_ADDRESSES.md
        ├── DEPENDENCY_COMPATIBILITY.md
        └── POC_TEST_PLAN.md
```

## Toolchain Versions

- **Node.js:** `v24.22.1`
- **npm:** `11.19.1` (primary package manager for Stage 0.5)
- **Git:** `2.56.0.windows.2`
- **Hardhat:** `2.30.0` (Foundry intentionally not installed in Stage 0.5)
- **Solidity:** `0.8.27` (configured via Hardhat)

## Key Pinned Dependencies

See [DEPENDENCY_COMPATIBILITY.md](docs/verification/DEPENDENCY_COMPATIBILITY.md) for the complete compatibility rationale (especially why `hardhat@2.30.0` and `@fhevm/solidity@0.11.1` are pinned).

## Development Commands

```bash
npm run compile          # Compile isolated POC contracts
npm run test:poc         # Run Hardhat FHEVM POC test suite
```

## Environment Requirements

- BNB Smart Chain Testnet only (`CHAIN_ID=97`).
- RPC: `https://bsc-testnet-dataseed.bnbchain.org` (read-only verification requires no keys).
- Live write transactions require a dedicated testnet-only wallet funded with `tBNB` and `USDCMock` (wrapped to `cUSDCMock`). Never store or commit `.env` files.

## Git & Security Conventions

- `.gitignore` excludes `node_modules/`, `artifacts/`, `cache/`, `typechain-types/`, and all `.env*` files except `.env.example`.
- Never commit secrets, private keys, API keys, or plaintext confidential values.
- Never deploy to mainnet or use real-value assets.
- Do not modify files in `docs/specifications/` without owner approval.
