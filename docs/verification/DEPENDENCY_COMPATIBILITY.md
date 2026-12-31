# Dependency Compatibility Matrix (Stage 0.5)

**Verified Date:** 2026-12-22  
**Registry:** npm (`https://registry.npmjs.org`)  
**Runtime:** Node.js `v24.22.1`, npm `11.19.1`

## Critical Compatibility Findings

1. **Hardhat v3 is NOT compatible with `@fhevm/hardhat-plugin@0.4.2`.**
   - Latest npm `hardhat` is `3.25.0`, whereas `@fhevm/hardhat-plugin@0.4.2` declares peer dependency `"hardhat": "^2.0.0"`.
   - **Decision:** Pin **`hardhat@2.30.0`** (latest Hardhat 2.x).
2. **`@fhevm/solidity@0.13.4` conflicts with `@openzeppelin/confidential-contracts@0.5.3` and `@fhevm/hardhat-plugin@0.4.2`.**
   - `@openzeppelin/confidential-contracts@0.5.3` requires exact `"@fhevm/solidity": "0.11.1"`.
   - `@fhevm/hardhat-plugin@0.4.2` requires `"@fhevm/solidity": "^0.11.1"`.
   - **Decision:** Pin **`@fhevm/solidity@0.11.1`** so both libraries share one exact compatible version.
3. **Legacy `@zama-fhe/relayer-sdk` is an internal peer dependency of `@fhevm/hardhat-plugin@0.4.2`.**
   - Although `@zama-fhe/relayer-sdk` is deprecated for **application/frontend** code (which must use `@zama-fhe/sdk@3.10.0` and `@zama-fhe/react-sdk@3.10.0`), the Hardhat plugin `0.4.2` still declares `"@zama-fhe/relayer-sdk": "0.4.1"` as a peer dependency for its local/test harness.
   - **Decision:** Keep `@zama-fhe/sdk@3.10.0` for app/SDK verification and allow `@zama-fhe/relayer-sdk@0.4.1` strictly as a `devDependency` required by `@fhevm/hardhat-plugin@0.4.2`. Never import `@zama-fhe/relayer-sdk` in application code.

## Pinned Stage 0.5 Versions

| Package | Latest on npm | Pinned Version (Stage 0.5) | Reason |
|---|---|---|---|
| `hardhat` | `3.25.0` | `2.30.0` | `@fhevm/hardhat-plugin@0.4.2` requires Hardhat `^2.0.0` |
| `@fhevm/hardhat-plugin` | `0.4.2` | `0.4.2` | Current official Hardhat FHEVM plugin |
| `@fhevm/solidity` | `0.13.4` | `0.11.1` | Exact match required by `@openzeppelin/confidential-contracts@0.5.3` & plugin `^0.11.1` |
| `@openzeppelin/confidential-contracts` | `0.5.3` | `0.5.3` | Official ERC-7984 / `IERC7984Receiver` contracts |
| `@openzeppelin/contracts` | — | `5.6.1` | Matches peer dep `^5.6.1` |
| `@openzeppelin/contracts-upgradeable` | — | `5.6.1` | Matches peer dep `^5.6.1` |
| `@zama-fhe/sdk` | `3.10.0` | `3.10.0` | Current core Zama SDK (`bscTestnet` chain config) |
| `ethers` | `6.18.0` | `6.18.0` | Matches `^6.16.0` |
| `@nomicfoundation/hardhat-ethers` | — | `3.1.3` | Matches plugin peer dep `^3.1.3` |
| `@fhevm/mock-utils` | — | `0.4.2` | Exact match for `@fhevm/hardhat-plugin@0.4.2` |
| `@zama-fhe/relayer-sdk` | deprecated | `0.4.1` | Dev-only peer dep of `@fhevm/hardhat-plugin@0.4.2` |
| `encrypted-types` | — | `0.0.4` | Matches plugin peer dep `^0.0.4` |
