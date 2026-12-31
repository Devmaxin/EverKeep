# Token and Funding Specification

## 1. Approved asset path

- Chain: BNB Smart Chain testnet, chain ID 97 (verify from authoritative chain configuration before deployment).
- Underlying test asset: `USDCMock` (public mock token).
- Confidential asset: `cUSDCMock` (ERC-7984 confidential wrapper).
- cUSDCMock is the only asset accepted by the vault.
- No real USDC, no mainnet, no other token, no cross-chain flow.
- Test tokens have no real monetary value.

## 2. Address handling

Previously discussed candidate addresses are **not approved for hardcoding without fresh verification**. The currently surfaced Zama registry search result was for Ethereum Sepolia, not BNB testnet, so it must not be copied into BNB config. At Stage 0, retrieve the BNB testnet protocol registry and official BNB testnet address page from Zama's current documentation/repository; verify chain-specific token addresses, bytecode, decimals, wrapper/underlying relationship, interfaces and deployment status. Save evidence in `docs/verification/BNB_TESTNET_ADDRESSES.md`.

## 3. User funding journey

1. Connect MetaMask.
2. Detect chain; prompt switch to BNB testnet if necessary.
3. Explain test-token-only environment.
4. Guide user to official USDCMock acquisition method (no custom faucet unless later explicitly approved).
5. Guide user through wrapping/shielding USDCMock into cUSDCMock using current Zama SDK-supported flow.
6. User enters amount in app.
7. App prepares confidential input and `confidentialTransferAndCall()` to the vault.
8. Wallet presents transaction for user approval.
9. App waits for receipt and confirms callback/accounting event/state where safely available.
10. Dashboard updates from verified chain state; do not display invented plaintext balance.

## 4. Callback funding gate

Before committing to callback funding, build a minimal receiver POC against the actual BNB testnet cUSDCMock deployment:
- Confirm `supportsInterface(IERC7984Receiver)` or equivalent interface behaviour.
- Confirm exact `confidentialTransferAndCall` overloads and SDK support.
- Confirm callback is invoked with expected operator/from/amount/data.
- Confirm callback return `ebool` ACL requirement.
- Confirm callback false/revert behaviour and whether the deployed token actually refunds/rolls back.
- Confirm callback cannot be spoofed by another token.
- Confirm callback amount can be used for encrypted reserve accounting.
- Confirm deposit pause rejects callback path and leaves sender/vault balances as expected.

OpenZeppelin ERC-7984 documentation describes callback behaviour and says a false return causes the token contract to attempt a refund; this must not be assumed to prove the deployed BNB token has identical behaviour. See sources in handoff references.

## 5. Direct transfers and recovery

Ordinary `confidentialTransfer` may move tokens to a vault without invoking its receiver callback. Such transfers may be unaccounted and may bypass deposit pause. MVP policy:
- UI must only present the callback-enabled in-app funding route.
- Clearly label direct wallet sends to the vault as unsupported.
- Do not advertise that deposit pause blocks all transfers unless token-level restrictions are proven.
- Do not add owner/admin rescue that permits arbitrary withdrawals or custody.
- POC must determine whether accidental direct transfer is recoverable safely. If no safe recovery exists, disclose that unsupported direct sends may be unrecoverable in MVP and add a warning before activation/funding.

## 6. Wrapping/shielding

Verify current Zama SDK method and wrapper registry. Do not hand-roll encryption, proof construction, approval or wrapper calls if the current SDK's `Token`/`WrappedToken` APIs orchestrate the flow. Pin exact versions after a clean minimal test. Keep the old `@zama-fhe/relayer-sdk` out of new code unless official migration docs explicitly require a compatibility exception.

## 7. Configuration controls

- Token address and factory address are environment-specific constants, not user input.
- Runtime chain guard must reject any chain other than 97.
- Contract constructor should pin immutable token address.
- Deployment script must assert chain ID and bytecode at the token address before deploying.
- CI should fail if production/mainnet RPC or token config is accidentally introduced into MVP build.

## 8. Funding acceptance tests

- Underlying USDCMock can be acquired through documented testnet path.
- Wrap/shield flow produces cUSDCMock visible to wallet/app.
- In-app callback funding succeeds.
- Wrong token callback reverts.
- Deposits paused: callback funding rejected and no balance/accounting change.
- Callback failure/refund behaviour matches observed deployed implementation.
- Direct confidential transfer bypass behaviour is tested and documented.
- Funding amount is never exposed in app logs or email.
