# Product Architecture

## 1. Architecture principles

1. Onchain contract state is authoritative for ownership, balances, pause flags, timing, beneficiary wallet configuration, and succession status.
2. Backend is an operational support layer, not a custody or policy authority.
3. Every backend action that can affect a contract must be owner-authorized by a cryptographic signature and constrained by contract validation.
4. Prefer simple, non-upgradeable contracts for the MVP. No hidden administrator powers.
5. Prove the deployed test token's actual behaviour before designing around it.

## 2. Logical components

### Web application
- Next.js/React or the repository's existing compatible frontend stack; do not replace a working stack without documenting why.
- Wallet connection: MetaMask first. Chain guard enforces chain ID 97.
- Zama SDK current supported packages for browser-side encryption/authorization and confidential token interactions. Use the core SDK plus React SDK if React; verify current docs and exact versions before installation.
- Contract client (viem or ethers, choose one primary library and avoid dual stacks unless required by SDK).
- TanStack Query for server/chain query caching if compatible with selected SDK.
- UI must expose pending, confirmed, rejected, failed, and unknown transaction states.

### Smart contracts
- `VaultFactory`: deploys one dedicated `FamilyVault` per owner; enforces one-vault-per-owner; emits indexed creation event.
- `FamilyVault`: immutable owner/token/factory references; owner settings; beneficiary list; encrypted accounting; check-in and pause state; succession execution.
- `IERC7984Receiver` integration: receives callback-enabled confidential deposits. Callback must authenticate the configured token and validate pause/execution state.
- No upgrade proxy. No arbitrary owner/admin transfer method.

### Backend
- API service for owner/beneficiary email verification and encrypted-at-rest contact storage.
- Notification worker for reminders and lifecycle messages.
- Relayer service for EIP-712 check-in only.
- Chain monitor/indexer for factory/vault events and state reconciliation.
- Keeper service that calls permissionless succession execution after verifying eligibility. Keeper is optional for liveness because anyone can call.
- Operational database stores contact/verification records, event cursors, notification delivery state, relayer nonces/observations, and audit metadata. It does not store decrypted balances or private keys belonging to users.

## 3. Trust boundaries

- Browser ↔ wallet: user approves all signing and transactions.
- Browser ↔ Zama relayer/protocol: ciphertext and FHE operations; treat relayer availability as external dependency.
- Browser ↔ backend: HTTPS; authenticated owner session should be wallet-signature based; email verification tokens are short-lived and single-use.
- Backend ↔ chain: relayer key may submit only signed check-ins; keeper key may submit public execution calls; neither key can move funds outside contract rules.
- Vault ↔ cUSDCMock: external token is a critical dependency. Verify exact code and callback semantics on BNB testnet.
- Email provider: sees destination email and message content at send time. Do not send financial secrets.

## 4. Recommended repository layout

```text
/apps/web                 # user-facing application
/apps/api                 # API service (if separate)
/apps/worker              # reminders, indexing and keeper processes
/contracts                # Foundry contracts and tests
/packages/chain           # shared ABIs, addresses, chain config
/packages/domain          # shared types and validation
/packages/ui              # design system/components if monorepo
/docs                     # this specification pack and stage logs
/scripts                  # deployment, verification and ops scripts
```

Keep repository structure aligned to the existing project once inspected. Do not restructure blindly.

## 5. Onchain/offchain split

| Concern | Source of truth | Backend role |
|---|---|---|
| Owner and vault address | Factory/vault | Index and display |
| Token balances | Confidential token + vault encrypted accounting | No plaintext balance storage |
| Beneficiary wallet | Vault | Mirror public address/event |
| Beneficiary email | Encrypted DB | Verification and notifications |
| Allocations | Encrypted contract state if feasible | Never persist plaintext allocations |
| Check-in/deadline | Vault | Reminders and monitoring |
| Pause flags | Vault | Display only |
| Succession | Vault transaction | Observe and notify |
| Email delivery | Provider + delivery log | Operational record only |

## 6. Deployment topology

- BNB Smart Chain testnet only.
- Contract deployment by controlled deployer key kept out of source control; document secure local secret handling.
- Frontend public config may contain chain ID, RPC URL, factory/token addresses after verification. No private key or email encryption key in public config.
- Backend secrets stored in deployment platform secret manager/environment, never committed.
- Separate dev/test and demo deployment configurations; never point a demo build at mainnet.

## 7. Observability

- Structured logs with request IDs and event transaction hashes.
- Never log decrypted amounts, encrypted input plaintext, email verification tokens, signatures beyond what is necessary, private keys, or full email content.
- Monitor relayer failure, reminder backlog, event indexing lag, failed email delivery, keeper errors, and RPC availability.
- Backend must reconcile event stream with contract state after reorgs/restarts.

## 8. Architectural decision records required during Stage 0

- Selected framework/runtime and exact versions.
- Selected chain client (viem or ethers).
- Exact Zama SDK packages and version compatibility.
- Exact cUSDCMock interface and callback semantics.
- Whether accounting is callback-driven or balance-delta-driven. Prefer callback-driven only if actual token behaviour and ACL model prove safe.
- Whether encrypted allocation sum/nonzero validation is feasible. If not, stop and propose privacy-preserving alternatives; do not quietly expose allocations.
- Whether token supports all-or-nothing confidential multi-recipient payout in one transaction within gas/FHE limits.
