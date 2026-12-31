# Confidential Family Vault — Stage 1 Build-Ready Specification Pack

**Status:** Product decisions closed; implementation has not started. Technical proof gates are mandatory.

## Package contents

1. `PRODUCT_REQUIREMENTS.md` — product scope, actors, rules, requirements and acceptance criteria.
2. `PRODUCT_ARCHITECTURE.md` — system boundaries, components, trust boundaries and deployment topology.
3. `PRIVACY_MODEL.md` — public/private data, threat assumptions, metadata leakage and privacy promises.
4. `SMART_CONTRACT_SPEC.md` — factory, vault, state machine, roles, accounting, check-in and succession interfaces.
5. `TOKEN_AND_FUNDING_SPEC.md` — BNB testnet, USDCMock/cUSDCMock, wrapping and callback funding gates.
6. `CHECKIN_AND_SUCCESSION_SPEC.md` — timing, EIP-712, relayer, fallback and execution semantics.
7. `DATA_MODEL.md` — onchain/offchain entities, schemas, indexes and retention.
8. `USER_JOURNEYS.md` — primary flows, failure states, lifecycle messaging and UX requirements.
9. `SECURITY_REQUIREMENTS.md` — threat model, controls, test matrix and release blockers.
10. `TECHNICAL_PROOF_OF_CONCEPT_REPORT.md` — current evidence status and mandatory POC experiments.
11. `AGENT_BUILD_HANDOFF.md` — staged instructions and acceptance gates for the coding agent.

## Read order

Read `AGENT_BUILD_HANDOFF.md` first, then the other documents it references. Do not implement every stage from one prompt. Give the agent only the active stage, its acceptance criteria, and the relevant source documents. Keep the whole pack in the repository as the project source of truth.

## Decision status

All ten clarifications in Section 2A have been approved. See the explicit decisions in the individual documents. Anything marked **POC REQUIRED**, **OPEN TECHNICAL DECISION**, or **BLOCKER** is not an approved capability and must not be represented as working until tested.

## Important scope statement

This is a hackathon/testnet MVP. It uses BNB Smart Chain testnet and cUSDCMock only. It does not handle real funds, is not a legally valid will, and does not prove death. It is a prototype for distributing a confidential test-token balance after a configured period of owner unavailability, subject to the onchain rules.
