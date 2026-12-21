import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { generateContract, generateUi } from '../../gen/pipeline.mjs';
import { createMeter, limits } from '../../gen/usage.mjs';
import { validateUi } from '../../ui-check.mjs';
import { digest } from '../../runtime/storage.mjs';
import { bindRevision } from './binding.mjs';
import level from '../board/L5.json' with { type: 'json' };

// The only application inputs sent to the provider are the adopted specification and this turn.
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
    const spec = await generateContract({ dir, ask, text: level.text, previous: { contract, extern: {} },
      answer: questions => { result.questions = questions.length; return level.intent; } });
    result.contractAttempts = spec.attempts;
    assert.deepEqual(spec.contract.gaps, []);
    const ui = await generateUi({ dir, ask, inspect, contract: spec.contract, externDir: spec.externDir });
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
