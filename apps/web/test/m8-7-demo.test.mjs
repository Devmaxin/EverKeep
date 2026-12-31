import assert from "node:assert/strict";
import test from "node:test";
import {
  DEMO_MODE_LABELS,
  DEMO_SIMULATION_BADGE,
  DEMO_STEPS,
  INITIAL_DEMO_STATE,
  computeBeneficiaryTotal,
  computeIllustrativeSplit,
  createFreshDemoState,
  hasNoFakeTxIdentifiers,
} from "../src/lib/demo/demoState.ts";
import {
  BSC_TESTNET_CHAIN_ID,
  CURRENT_VAULT_FACTORY_ADDRESS,
  CUSDC_MOCK_ADDRESS,
  LEGACY_VAULT_FACTORY_ADDRESS,
} from "../src/lib/contracts/constants.ts";
import { defaultBalanceDecryptor } from "../src/lib/fhe/confidentialBalance.ts";

test("demo defines two explicitly separated modes with clear simulation badge", () => {
  assert.match(DEMO_MODE_LABELS.guided_preview, /Simulation/i);
  assert.match(DEMO_MODE_LABELS.live_testnet, /Chain 97/i);
  assert.match(DEMO_SIMULATION_BADGE, /Simulation only/i);
  assert.match(DEMO_SIMULATION_BADGE, /No wallet or blockchain transactions/i);
});

test("Guided Preview contains all 6 core stages and starts cleanly without wallet", () => {
  assert.equal(DEMO_STEPS.length, 6);
  const ids = DEMO_STEPS.map((s) => s.id);
  assert.deepEqual(ids, ["vault", "reserve", "beneficiaries", "checkin", "succession", "privacy"]);
  assert.equal(INITIAL_DEMO_STATE.stepIndex, 0);
  assert.equal(INITIAL_DEMO_STATE.revealIllustrativeBalance, false);
});

test("Guided Preview split calculation and beneficiary total validation work accurately", () => {
  assert.deepEqual(computeIllustrativeSplit(1000, 70), {
    protectedAmount: 700,
    availableAmount: 300,
  });
  assert.deepEqual(computeIllustrativeSplit(500, 10), {
    protectedAmount: 50,
    availableAmount: 450,
  });
  assert.deepEqual(computeIllustrativeSplit(-100, 70), {
    protectedAmount: 0,
    availableAmount: 0,
  });
  assert.equal(computeBeneficiaryTotal(INITIAL_DEMO_STATE.beneficiaries), 100);
});

test("createFreshDemoState returns an isolated copy for safe reset and replay", () => {
  const fresh = createFreshDemoState();
  fresh.stepIndex = 4;
  fresh.beneficiaries[0].sharePercent = 99;
  assert.equal(INITIAL_DEMO_STATE.stepIndex, 0);
  assert.equal(INITIAL_DEMO_STATE.beneficiaries[0].sharePercent, 60);
});

test("Guided Preview contains no fake 32-byte transaction hashes", () => {
  const serialized = JSON.stringify({ DEMO_STEPS, INITIAL_DEMO_STATE, DEMO_SIMULATION_BADGE });
  assert.equal(hasNoFakeTxIdentifiers(serialized), true);
  assert.equal(hasNoFakeTxIdentifiers("0x" + "a".repeat(64)), false);
});

test("Live Testnet mode uses Chain 97, M7 Factory, cUSDCMock, and honest unavailable Zama state", () => {
  assert.equal(BSC_TESTNET_CHAIN_ID, 97);
  assert.equal(CURRENT_VAULT_FACTORY_ADDRESS, "0x30a904308e8bd903E236E93B4E09342B0A09D08F");
  assert.notEqual(CURRENT_VAULT_FACTORY_ADDRESS, LEGACY_VAULT_FACTORY_ADDRESS);
  assert.equal(CUSDC_MOCK_ADDRESS, "0xbD875FBC6048461f703691793049Da082CeF9e78");
  assert.equal(defaultBalanceDecryptor.isAvailable(), false);
});
