import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { verificationSummary, publicInput } from '../../gen/expectation.mjs';
import { generateContract, generateUi } from '../../gen/pipeline.mjs';
import { createMeter, limits } from '../../gen/usage.mjs';
import { validateUi } from '../../ui-check.mjs';
import { digest } from '../../runtime/storage.mjs';
import { bindRevision } from './binding.mjs';
import levels from '../board/levels.json' with { type: 'json' };
import change from '../board/L3.json' with { type: 'json' };
import level from '../board/L5.json' with { type: 'json' };

// The fixed V4 predates independent cases. Reconstruct its exact questions and confirmed answers.
const evidence = path => readFileSync(new URL(`../../../../proposal/evidence/2026-12-21-${path}`,import.meta.url),'utf8');
export function previousSources() {
  const questions = JSON.parse(evidence('K6/live-2/raw/01.txt')).decisions;
  return [levels[0].say, ...questions.map(q=>q.text), levels[0].answer.replace('，','，\n'),
    levels[1].say, levels[2].say, change.say].map(text=>({text}));
}

// Old archives without a matching K9 run keep their original scope. Do not transfer cases across hashes.
export function archivedVerification(contract) {
  const read = path => evidence(`K9/independent-2/${path}`);
  const record = JSON.parse(read('summary.json')).levels.find(r=>r.level===level.id);
  if (record.hash!==digest(contract)) return;
  assert.ok(record.unchanged && record.aligned);
  const input = publicInput(contract,[...previousSources(),{text:level.text}]);
  assert.deepEqual(input,JSON.parse(read('L5/expectation-input.json')));
  const call = read('usage.jsonl').trim().split('\n').map(JSON.parse).findLast(r=>r.level===level.id && r.stage==='expectation');
  const plan = JSON.parse(read('L5/expectations.json'));
  assert.deepEqual(plan.scenarios,JSON.parse(read(call.output)).scenarios);
  assert.deepEqual(plan.sources,input.sources);
  return {...plan, ...JSON.parse(read('L5/comparison.json'))};
}

export const inspect = (c, html, options) => validateUi(c, html, { ...options, checkCreate: true });
export async function generate(base, dir) {
  const contract = JSON.parse(readFileSync(join(base, 'contract.json')));
  assert.equal(digest(contract), level.base.hash);
  assert.deepEqual(limits, level.budget);
  mkdirSync(dir, { recursive: true });
  assert.equal(readdirSync(dir).length, 0);
  const meter = createMeter(dir), ask = meter.forLevel(level.id);
  const result = { base: level.base.hash, level: level.id, passed: false, questions: 0 };
  try {
    const spec = await generateContract({ dir, ask, text: level.text, sources: previousSources(), previous: { contract, extern: {} },
      answer: questions => { result.questions = questions.length; return level.intent; } });
    result.contractAttempts = spec.attempts;
    result.verification = verificationSummary(spec.verification);
    assert.deepEqual(spec.contract.gaps, []);
    const ui = await generateUi({ dir, ask, inspect, contract: spec.contract, labels:spec.labels, design:spec.design, externDir: spec.externDir });
    result.uiAttempts = ui.attempts;
    result.hash = digest(spec.contract);
    await bindRevision({ ask, dir, contract: spec.contract, html: ui.html, externDir: spec.externDir });
    result.passed = true;
  } catch (error) {
    result.error = error.code ?? 'GENERATION_ERROR';
    throw error;
  } finally {
    result.usage = meter.summary();
    writeFileSync(join(dir, 'generation.json'), JSON.stringify(result, null, 2) + '\n');
    console.log(JSON.stringify(result));
  }
}
if (import.meta.main) await generate(...process.argv.slice(2));
