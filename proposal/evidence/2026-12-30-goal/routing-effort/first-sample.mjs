// One explicit high-effort first understanding of the frozen synthetic case.
// This deliberately stops before any contract or page build.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readStudioConfig } from '../../../../code/studio-config.mjs';
import { resolveModelConfig } from '../../../../code/server/model.mjs';
import { assembleGuidancePack } from '../../../../code/server/knowledge/guidance-pack.mjs';
import { productReviewContext } from '../../../../code/server/knowledge/decision-guidance.mjs';
import { reviewProduct } from '../../../../code/kernel/gen/product-intake.mjs';
import { checked, receive } from '../../../../code/kernel/gen/contract-helpers.mjs';
import { createMeter } from '../../../../code/kernel/gen/usage.mjs';

if (!process.argv.includes('--live')) throw new Error('Explicit --live is required.');
const root = import.meta.dirname, dir = join(root, 'first-high');
if (existsSync(dir)) throw new Error('The first sample has already been attempted.');
const text = /^## 用户首轮原话\s*\n\s*\n(.+)$/mu.exec(readFileSync(join(root, 'frozen-case.md'), 'utf8'))?.[1];
if (!text) throw new Error('Frozen user input missing.');
const isolatedData = join(root, 'isolated-data'), projectDir = join(isolatedData, 'comparison-project');
const config = resolveModelConfig(readStudioConfig({ frontend:'react', overrides:{ dataDir:isolatedData, port:0 } }).options.env);
let official = false;
try { official = /^(?:api\.)?deepseek\.com$/iu.test(new URL(config.baseUrl).hostname); } catch { /* no live route */ }
if (!config.apiKey || !official || !/^deepseek-/iu.test(config.model)) {
  console.log('SKIPPED: no configured direct DeepSeek client; no request sent.');
  process.exit(0);
}
mkdirSync(projectDir, { recursive:true });
mkdirSync(dir);
const originalFetch = globalThis.fetch;
let wire = 0;
globalThis.fetch = async (url, init) => {
  if (typeof init?.body === 'string' && init?.headers?.Authorization) {
    const { model, messages, reasoning_effort, thinking, response_format, max_tokens, temperature, seed } = JSON.parse(init.body);
    const record = { model, messages, reasoning_effort, thinking, response_format, max_tokens, temperature, seed };
    writeFileSync(join(dir, `wire-${String(++wire).padStart(2, '0')}.json`), JSON.stringify(record, null, 2) + '\n', { flag:'wx' });
    console.log(`sent first-understanding call ${wire}`);
  }
  return originalFetch(url, init);
};
const meter = createMeter(dir), send = meter.forLevel('first-high');
let attempts = 0;
const ask = async (stage, prompt, data, retry = 0, options = {}) => {
  if (++attempts > 4 || !['productDraft','productReview'].includes(stage)) {
    throw Object.assign(new Error('sample call cap'), { code:'SAMPLE_CALL_CAP' });
  }
  return send(stage, prompt, data, retry, options);
};
const started = performance.now();
const result = { text, mode:'live', sample:'first-high', requestedEffort:'high', humanApprovals:0 };
try {
  result.intake = await reviewProduct({ ask, dir, text, coordination:true, effort:'high', receive, checked,
    reviewContext: (value, notes = {}) => {
      const pack = assembleGuidancePack({ text, turns:[{ text }], concepts:notes.concepts ?? [], projectDir, dataRoot:isolatedData });
      return { ...productReviewContext(value, { ...notes, promotedPractices:[], projectLocalRules:[] }),
        templateChecks:pack.slices.intakeChecks };
    },
  });
  result.status = result.intake?.first ? 'unreviewed-draft' : 'completed';
} catch (error) {
  result.status = 'failed';
  result.errorCode = error?.code ?? 'UNKNOWN';
} finally {
  globalThis.fetch = originalFetch;
  result.elapsedMs = Math.round(performance.now() - started);
  result.usage = meter.summary();
  writeFileSync(join(dir, 'result.json'), JSON.stringify(result, null, 2) + '\n', { flag:'wx' });
}
console.log(`first understanding ${result.status}; calls=${result.usage.calls}; tokens=${result.usage.tokens ?? 'unknown'}`);
