export const BSC_TESTNET_CHAIN_ID = 97;
export const BSC_TESTNET_CHAIN_ID_HEX = "0x61";
export const BSC_TESTNET_RPC_URL = "https://bsc-testnet-dataseed.bnbchain.org";
export const BSC_TESTNET_EXPLORER_URL = "https://testnet.bscscan.com";

/**
 * Current deployed M7 VaultFactory (enforces MAX_CHECK_IN_SIG_LIFETIME = 900s on-chain).
 * Do NOT substitute the legacy pre-M7 factory (0x5f4AE696aC5ba2456B3F5BEAC07CB83eFa3d4B94).
 */
export const CURRENT_VAULT_FACTORY_ADDRESS = "0x30a904308e8bd903E236E93B4E09342B0A09D08F";

/**
 * Legacy pre-M7 VaultFactory preserved for historical reference only.
 */
export const LEGACY_VAULT_FACTORY_ADDRESS = "0x5f4AE696aC5ba2456B3F5BEAC07CB83eFa3d4B94";

/**
 * Verified ERC-7984 confidential mock token (6 decimals, Zama protocol ID 10001).
 */
export const CUSDC_MOCK_ADDRESS = "0xbD875FBC6048461f703691793049Da082CeF9e78";
export const CUSDC_MOCK_DECIMALS = 6;
export const ZAMA_PROTOCOL_ID = 10001;
export const MAX_BENEFICIARIES = 5;

export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

/**
 * Verified 4-byte ABI function selectors computed from VaultFactory / FamilyVault interfaces.
 */
export const CONTRACT_SELECTORS = {
  vaultOf: "0x0709df45", // vaultOf(address)
  vaultCount: "0xa7c6a100", // vaultCount()
  token: "0xfc0c546a", // token()
  protectedHandle: "0xc18ef1ba", // protectedHandle()
  availableHandle: "0x54393d80", // availableHandle()
  status: "0x200d2ed2", // status()
  deadline: "0x29dcb0cf", // deadline()
  proposalId: "0x2dfca445", // proposalId()
  pendingExists: "0x3bb2ea81", // pendingExists()
  pendingValidityHandle: "0x841f31a7", // pendingValidityHandle()
  beneficiaryCount: "0x734b2a7c", // beneficiaryCount()
  confidentialBalanceOf: "0x344ff101", // confidentialBalanceOf(address)
  successionPaused: "0x768b4a0e", // successionPaused()
  lastCheckIn: "0xdb78dabd", // lastCheckIn()
  intervalSeconds: "0x7d1cd04f", // intervalSeconds()
  graceSeconds: "0xe052b544", // graceSeconds()
  depositsPaused: "0x60da3e83", // depositsPaused()
  withdrawalsPaused: "0xe9f2838e", // withdrawalsPaused()
  owner: "0x8da5cb5b", // owner()
  getBeneficiaries: "0x913b722c", // getBeneficiaries()
} as const;

export const FUNDING_EVENT_TOPICS = {
  depositAccepted: "0x6bd7e24c7e0958f2c7d0d93a925aa217edc3d145462c6660d392a017cc2a2603", // DepositAccepted(address)
  availableWithdrawn: "0x99bf4dae6ab079a49175cb1c9f1ec88189f8c8be8ecabe75ce28eca115018d17", // AvailableWithdrawn(uint256)
} as const;

export const OWNER_CONTROL_EVENT_TOPICS = {
  checkedIn: "0xc779d3bb7515d5e8b1b9c61d6b720deb223364499e04415579ddba8ea2350608", // CheckedIn(uint256,uint256,bool)
  pauseFlagUpdated: "0xd9549cf83e3de39f5fe951bc8da62b4cba003db361c8dced242a7ff839805423", // PauseFlagUpdated(bytes32,bool)
  reserveUpdated: "0x22cc6f1617f0282fc39975dac0cacc7cdb1a35e723b2cafb3e5185fa307346d9", // ReserveUpdated(uint16)
  scheduleUpdated: "0x4445165560cf3e67802ebec1c76caa3daf590cfe7d01099a8fc20303be6f46db", // ScheduleUpdated(uint256,uint256,uint256)
} as const;

export const PAUSE_FLAG_KEYS = {
  deposits: "0x060f7dbd2e60e0a1bb9200b679c40310d2f53ed6d73444cbc43ddc928c1a287b", // keccak256("DEPOSITS")
  withdrawals: "0x7bce24265eb4aa6f8ab4c3067fa988918451b4747436d2ee996ddf7c375cbd0b", // keccak256("WITHDRAWALS")
  succession: "0xddfea6294c0436ba9643050e352585bd043dc36875e9de78bbadb7fcb0c20522", // keccak256("SUCCESSION")
} as const;

export const SUCCESSION_EVENT_TOPICS = {
  successionExecuted: "0x20d5bfbc7f5d4fcab15d2a50c061f34002aa505f586385138fc22754de3d4253", // SuccessionExecuted(uint256,uint256,address)
} as const;

export const BENEFICIARY_EVENT_TOPICS = {
  proposed: "0xfee031473d17fc308f7ae29a248302871ab167a342bf7cda4fa43b7c355de1e2", // BeneficiariesProposed(uint64,uint256)
  confirmed: "0x62abe4b3f4ed789089d6be340bc7d1aa6005c011f901742e932c24b34b9f8109", // BeneficiariesConfirmed(uint64,uint256,address[])
  activated: "0x07e9defb501fce2fc7e57a59f65e4258f7bf1b4b1931f6cbc5574573a0790f8a", // VaultActivated(uint256,uint256,uint256)
} as const;

export function explorerAddressUrl(address: string): string {
  return `${BSC_TESTNET_EXPLORER_URL}/address/${address}`;
}

export function explorerTxUrl(txHash: string): string {
  return `${BSC_TESTNET_EXPLORER_URL}/tx/${txHash}`;
}
