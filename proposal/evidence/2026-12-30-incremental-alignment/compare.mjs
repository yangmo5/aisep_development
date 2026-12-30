// Offline comparison of the pre-sprint authoring request and the current
// targeted request. The responder is simulated; no model or user data is used.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createCandidateChecker } from '../../../code/kernel/gen/contract-helpers.mjs';
import { contractPrompt } from '../../../code/kernel/gen/prompts.mjs';
import { applyRuleEdits, localRuleContext } from '../../../code/kernel/gen/route-turn.mjs';
import { reviseContractForAlignment as current } from '../../../code/kernel/gen/plan-and-revise.mjs';
import { alice, example, now } from '../../../code/kernel/test/example.mjs';

const root = resolve(import.meta.dirname, '../../..');
const genDir = join(root, 'code/kernel/gen');
const beforeSource = execFileSync('git', ['show', '90cac835:code/kernel/gen/plan-and-revise.mjs'], { cwd: root, encoding: 'utf8' });
const resolvedSource = beforeSource.replace(/from '(\.\.?\/[^']+)'/gu,
  (_, name) => `from '${pathToFileURL(resolve(genDir, name)).href}'`);
const { reviseContractForAlignment: before } = await import(`data:text/javascript;base64,${Buffer.from(resolvedSource).toString('base64')}`);

const text = 'Allow up to six items.';
const spec = example();
spec.sources[0].text = 'Members can add up to four items and read their own entries.';
spec.commands[0].guard = ['lte', ['input', 'qty'], 4];
spec.commands[0].ensures = [['lte', ['row', 'qty'], 4]];
spec.queries[0].fields = ['_id', 'qty'];
const denied = { status: 'denied', code: 'GUARD', ruleId: 'create' };
const ok = { status: 'ok', id: 1 };
spec.scenarios = [{ id: 'existing', sources: ['request'], steps: [
  { actor: alice, command: 'create', input: { qty: 6 }, expect: denied },
] }];
const previous = { contract: spec, extern: {} };
const original = [
  { at: ['commands', 'create', 'guard', 2], from: 4, to: 5 },
  { at: ['commands', 'create', 'ensures', 0, 2], from: 4, to: 5 },
];
const repair = [
  { at: ['commands', 'create', 'guard', 2], from: 5, to: 6 },
  { at: ['commands', 'create', 'ensures', 0, 2], from: 5, to: 6 },
  { at: ['scenarios', 'existing', 'steps', 0, 'expect'], from: denied, to: ok },
];
const active = applyRuleEdits(previous, { ruleEdits: original }, [text]);
const fixed = structuredClone(active.contract);
fixed.commands[0].guard[2] = 6;
fixed.commands[0].ensures[0][2] = 6;
fixed.scenarios[0].steps[0].expect = ok;
const failure = { code: 'EXPECTATION_MISMATCH', disagreements: [{ scenario: 'boundary', step: 1,
  actor: alice, command: 'create', input: { qty: 6 }, expected: ok, actual: denied, sources: [text] }],
  scenarios: [{ id: 'boundary', sources: ['s2'], steps: [
    { actor: alice, command: 'create', input: { qty: 6 }, expect: ok },
    { actor: alice, command: 'create', input: { qty: 7 }, expect: denied },
    { actor: alice, query: 'own', expect: { status: 'ok', rows: [{ _id: 1, qty: 6 }] } },
  ] }] };

async function run(revise, reply) {
  const dir = mkdtempSync(join(tmpdir(), 'aisep-alignment-cost-'));
  try {
    const state = { submitted: { ruleEdits: original }, refreshUi: false, authoredAiDefaults: [] };
    const data = { text, previous: localRuleContext(previous) };
    const check = createCandidateChecker({ orchestration: {}, interactive: true, thin: false,
      previous, text, data, conversation: true, dir, now, state });
    const calls = [];
    const result = await revise({ failure, current: active, result: active, state, orchestration: {},
      compact: true, thin: false, data, fullContext: () => ({ previous }), effectiveFullPrompt: contractPrompt,
      ready: true, answered: '', citation: '', guidanceRules: '', planNote: '', drafting: contractPrompt, dir, check,
      async send(stage, prompt, payload, retry, options) {
        const output = JSON.stringify(reply);
        calls.push({ stage, requestBytes: Buffer.byteLength(JSON.stringify({ prompt, data: payload })),
          responseBytes: Buffer.byteLength(output), retry, effort: options?.effort });
        return output;
      },
    });
    assert.equal(result.contract.commands[0].guard[2], 6);
    assert.equal(result.contract.commands[0].ensures[0][2], 6);
    assert.deepEqual(result.contract.scenarios[0].steps[0].expect, ok);
    return calls;
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

console.log(JSON.stringify({
  baselineCommit: '90cac835',
  mode: 'simulated responses; real candidate checker and replay; no model calls',
  before: await run(before, { contract: fixed, extern: {} }),
  after: await run(current, { ruleEdits: repair }),
}, null, 2));
