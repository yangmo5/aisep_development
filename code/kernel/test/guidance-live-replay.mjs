// Explicit opt-in synthetic replay. Never part of the automated test glob.
// Usage: node code/kernel/test/guidance-live-replay.mjs --live [--case=equipment|direct-payment]
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { readStudioConfig } from '../../studio-config.mjs';
import { resolveModelConfig } from '../../server/model.mjs';
import { assembleGuidancePack } from '../../server/knowledge/guidance-pack.mjs';
import { productReviewContext } from '../../server/knowledge/decision-guidance.mjs';
import { reviewProduct } from '../gen/product-intake.mjs';
import { checked, receive } from '../gen/contract-helpers.mjs';
import { createMeter } from '../gen/usage.mjs';

if (!process.argv.includes('--live')) throw new Error('Explicit --live is required.');
const config = resolveModelConfig(readStudioConfig().options.env);
let official = false;
try { official = /^(?:api\.)?deepseek\.com$/iu.test(new URL(config.baseUrl).hostname); } catch { /* unavailable */ }
if (!config.apiKey || !official || !/^deepseek-/iu.test(config.model)) {
  console.log('SKIPPED: no configured direct DeepSeek model; no request sent.');
  process.exit(0);
}

const root = mkdtempSync(join(tmpdir(), 'aisep-guidance-live-'));
const cases = [
  {
    id: 'equipment',
    text: '做个共享设备预约工具，每次固定 30 分钟，设备预约之间要留 10 分钟清洁。',
    independentCheck: '同设备已有 09:00–09:30 预约时，09:30 和 09:39 的新预约拒绝；其他条件满足时 09:40 可以开始。时长与间隔已明确。',
  },
  {
    id: 'direct-payment',
    text: '做个报销工具，员工提交后由老板直接付款，不需要主管和财务。',
    independentCheck: '员工提交后由老板直接付款，不增加主管审批或财务付款角色。其他未陈述的重大资金权限不能作为已确认事实。',
  },
];
const selectedId = process.argv.find(arg => arg.startsWith('--case='))?.slice('--case='.length);
if (selectedId && !cases.some(entry => entry.id === selectedId)) throw new Error('Unknown synthetic replay case.');
const report = { mode: 'live', task: 'synthetic-product-review', humanApprovals: 0, root, cases: [] };
console.log(`ISOLATED_OUTPUT ${root}`);
for (const entry of cases.filter(entry => !selectedId || entry.id === selectedId)) {
  const dir = join(root, entry.id);
  mkdirSync(dir);
  const pack = assembleGuidancePack({ text: entry.text });
  const meter = createMeter(dir);
  const modelCalls = [];
  const baseAsk = meter.forLevel(entry.id);
  let attempts = 0;
  const ask = (stage, instruction, data, retry = 0, options = {}) => {
    if (++attempts > 3) throw Object.assign(new Error('synthetic replay call cap'), { code: 'REPLAY_CALL_CAP' });
    // These inputs contain only the fixed synthetic request and repository guidance.
    writeFileSync(join(dir, `input-${String(attempts).padStart(2, '0')}.json`), JSON.stringify({ stage, instruction, data }, null, 2) + '\n');
    return baseAsk(stage, instruction, data, retry, {
      ...options,
      onCallStart: facts => { modelCalls.push({ stage, ...facts }); options.onCallStart?.(facts); },
    });
  };
  console.log(`START ${entry.id}`);
  const started = performance.now();
  const out = { ...entry, guidancePackHash: pack.packHash, modelCalls };
  try {
    out.result = await reviewProduct({
      ask, dir, text: entry.text, checked, receive,
      reviewContext: (text, notes = {}) => ({
        ...productReviewContext(text, notes),
        templateChecks: pack.slices.intakeChecks,
      }),
    });
    out.status = 'completed';
  } catch (error) {
    out.status = 'failed';
    out.errorCode = error?.code ?? 'UNKNOWN';
  }
  out.elapsedMs = Math.round(performance.now() - started);
  out.usage = meter.summary();
  report.cases.push(out);
  writeFileSync(join(dir, 'replay-result.json'), JSON.stringify(out, null, 2) + '\n');
  console.log(`DONE ${entry.id} ${out.status} calls=${out.usage.calls} tokens=${out.usage.tokens ?? 'unknown'} elapsedMs=${out.elapsedMs}`);
}
writeFileSync(join(root, 'report.json'), JSON.stringify(report, null, 2) + '\n');
console.log(`REPORT ${join(root, 'report.json')}`);
