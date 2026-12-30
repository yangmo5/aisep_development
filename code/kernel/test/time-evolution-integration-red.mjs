// Intentionally excluded from *.test.mjs: this is the still-failing production
// integration acceptance, not a passing unit test or a real model review.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { preserveBusiness } from '../../server/core/kernel-preservation.mjs';
import { replay, testContract } from '../runtime/replay.mjs';
import { recoverCommandCheckpoints } from '../gen/preservation-command-checkpoints.mjs';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/time-preservation-live-20261230.json', import.meta.url), 'utf8'));
const change = '每次预约固定30分钟，同一台设备的两次预约之间至少间隔10分钟；已有预约保持不变，其他设备不受影响。';

test('mock-reviewed controls still need production preservation integration', async () => {
  const { before, after, verification, priorVerification } = structuredClone(fixture);
  assert.equal(replay(before).passed, true);
  assert.equal(replay(testContract(after, verification), verification.scenarios, { now: verification.now }).passed, true);
  const previous = { number: 1, request: null, contract: before, verification: priorVerification };
  const candidate = await recoverCommandCheckpoints({ previous, candidate: { contract: after, verification }, originals: [change],
    trustedVersion: number => number === 1 ? previous : undefined, trustedOriginals: () => [],
    // This mock is only a deterministic test double. It is not a model call or
    // evidence that an independent reviewer actually approved these probes.
    ask: async (_stage, _prompt, input) => JSON.stringify({ answers: input.probes.map(({ id }) =>
      ({ id, outcome: 'deny', source: 's8', quote: '每次预约固定30分钟' })) }) });
  try {
    preserveBusiness(previous, candidate, { originals: [change] });
  } catch (error) {
    console.error(JSON.stringify({ code: error.code, diagnostic: error.diagnostic }));
    throw error;
  }
});
