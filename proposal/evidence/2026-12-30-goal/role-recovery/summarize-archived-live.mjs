// Correct derived counters in the immutable original live receipt from its
// saved plans and comparison. This script never calls a model.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const evidence = dirname(fileURLToPath(import.meta.url));
const read = file => JSON.parse(readFileSync(file, 'utf8'));
const original = read(join(evidence, 'archived-live-review.json'));
const addition = read(join(original.runDirectory, 'preservation-expectations-addition.json'));
const comparison = read(join(original.runDirectory, 'preservation-comparison.json'));
const roleEvidence = read(join(original.runDirectory, 'preservation-role-evidence.json'));
const ids = addition.scenarios.map(scenario => scenario.id);
assert.ok(ids.length && ids.every(id => comparison.passedIds.includes(id)));
const result = { mode:'offline summary of saved live response and real Kernel comparison; no new model calls',
  originalReceipt:'archived-live-review.json', calls:original.usage.calls, retries:original.usage.product.retries,
  tokens:original.usage.tokens, wallMs:original.wallMs, addedScenarioIds:ids,
  allAddedPassed:true, aligned:comparison.aligned, disagreements:comparison.disagreements?.length ?? null,
  roleEvidence, finalDiagnostic:original.diagnostic,
  correction:'Original addedPassed checked a synthetic-only scenario name; originalDiagnostic was mutated by the handler. The original file remains unchanged; initial diagnostic is in archived-candidate-replay-v2.json.' };
writeFileSync(join(evidence, 'archived-live-corrected-summary.json'), JSON.stringify(result, null, 2) + '\n', { flag:'wx' });
console.log(JSON.stringify(result, null, 2));
