// Replay the saved synthetic request through the current meter policy only.
// The client is injected and returns a synthetic response: no network call.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createMeter } from '../../../../code/kernel/gen/usage.mjs';

const root = import.meta.dirname, dir = join(root, 'output-budget-replay');
mkdirSync(dir);
const original = JSON.parse(readFileSync(join(root, 'studio', 'wire-04.json'), 'utf8'));
assert.equal(original.model, 'deepseek-flash');
const [system, user] = original.messages;
assert.equal(system.role, 'system');
assert.equal(user.role, 'user');
let sent;
const meter = createMeter(dir, { model:original.model, async chat(_messages, _tools, options) {
  sent = options;
  return { content:'{}', finishReason:'stop', usage:{ prompt_tokens:1, completion_tokens:1, total_tokens:2 } };
} });
await meter.forLevel('replay')('contract', system.content, JSON.parse(user.content), 0,
  { effort:'high', effortDecision:{ source:'strategy', reason:'clarified' } });
const call = JSON.parse(readFileSync(join(dir, 'usage.jsonl'), 'utf8').trim());
assert.equal(call.effortReason, 'output-budget-risk');
assert.equal(sent.reasoningEffort, 'low');
const result = { mode:'injected-policy-replay', actualModelCalls:0, originalWireEffort:original.reasoning_effort,
  originalMaxTokens:original.max_tokens, estimatedInputAllowance:call.estimatedInputAllowance,
  requestedEffort:call.requestedEffort, effectiveEffort:call.effectiveEffort,
  effortReason:call.effortReason, routeEffortReason:call.routeEffortReason };
writeFileSync(join(dir, 'result.json'), JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result));
