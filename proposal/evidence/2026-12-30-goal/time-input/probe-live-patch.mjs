// One explicitly bounded, synthetic local P-only model request. No product
// project or business data is written; the raw reply and usage remain evidence.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readStudioConfig } from '../../../../code/studio-config.mjs';
import { resolveModelConfig } from '../../../../code/server/model.mjs';
import { createMeter } from '../../../../code/kernel/gen/usage.mjs';
import { generateNativePresentation } from '../../../../code/kernel/gen/presentation-gen.mjs';
import { walkPresentationNode } from '../../../../code/kernel/dsl/presentation.mjs';
import { archivedFixture } from '../../../../code/kernel/test/g7-time-fixture.mjs';

if (!process.argv.includes('--live')) throw new Error('Explicit --live required');
const dir = join(import.meta.dirname, 'live-local-patch');
if (existsSync(dir)) throw new Error('The one allowed live probe was already attempted');
const config = resolveModelConfig(readStudioConfig({ frontend: 'react', overrides: { dataDir: join(import.meta.dirname, '../../../../tmp/goal-20261230/time-input/live'), port: 0 } }).options.env);
let official = false;
try { official = /^(?:api\.)?deepseek\.com$/iu.test(new URL(config.baseUrl).hostname); } catch {}
if (!config.apiKey || !official || !/^deepseek-/iu.test(config.model)) {
  console.log('SKIPPED: direct DeepSeek client unavailable; no request sent.');
  process.exit(0);
}
mkdirSync(dir);
const { contract, presentation, labels } = archivedFixture();
const request = '开始和结束都按时分显示和选择，这两个整数是从当天零点起的分钟数；列表和详情也按时分显示，其他数字、业务规则和已有内容保持不变。';
const meter = createMeter(dir), send = meter.forLevel('g7-local-patch');
let calls = 0;
const ask = async (...args) => {
  if (++calls > 1) throw Object.assign(new Error('One-call limit'), { code: 'ONE_CALL_LIMIT' });
  return send(...args);
};
const result = { request, mode: 'live-local-patch', humanApprovals: 0 };
const start = performance.now();
try {
  const out = await generateNativePresentation({ ask, contract, labels: structuredClone(labels),
    previous: { contract, presentation, labels }, request, cosmetic: true });
  result.status = 'completed';
  result.mode = out.mode;
  result.attempts = out.attempts;
  result.diagnostics = out.diagnostics;
  const bindings = [];
  for (const view of out.presentation.views || []) walkPresentationNode(view.root, node => {
    if (node.type === 'form') for (const field of node.fields || []) {
      if (field.widget === 'minute-of-day') bindings.push({ kind: 'input', command: node.command, field: field.name });
    }
    if (node.type === 'table') for (const column of node.columns || []) {
      if (column.kind === 'minute-of-day') bindings.push({ kind: 'column', query: node.query, field: column.field });
    }
  });
  result.bindings = bindings;
  writeFileSync(join(dir, 'presentation.json'), JSON.stringify(out.presentation, null, 2) + '\n', { flag: 'wx' });
} catch (error) {
  result.status = 'failed';
  result.error = error?.code || 'UNKNOWN';
} finally {
  result.elapsedMs = Math.round(performance.now() - start);
  result.usage = meter.summary();
  writeFileSync(join(dir, 'result.json'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
}
console.log(JSON.stringify({ status: result.status, mode: result.mode, bindings: result.bindings,
  calls: result.usage.calls, tokens: result.usage.tokens, elapsedMs: result.elapsedMs }));
