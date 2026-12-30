// Explicit, metered synthetic intake replay; not part of the automated test glob.
// node code/kernel/test/intake-outcome-live-replay.mjs --live --run=01 --case=purchase
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { readStudioConfig } from '../../studio-config.mjs';
import { resolveModelConfig } from '../../server/model.mjs';
import { assembleGuidancePack } from '../../server/knowledge/guidance-pack.mjs';
import { productReviewContext } from '../../server/knowledge/decision-guidance.mjs';
import { reviewProduct } from '../gen/product-intake.mjs';
import { checked, receive } from '../gen/contract-helpers.mjs';
import { createMeter } from '../gen/usage.mjs';

const cases = {
  purchase: '我们小公司想做个采购和库存管理工具，采购员下单，主管批准后按订购量入库，仓库登记到货。',
  choir: 'A coordinator marks each rehearsal complete and records attendance. Add its hours to each attending musician’s lifetime practice total only when completed; cancelled rehearsals never count. Musicians may view only their own totals.',
  utility: '做个个人温度换算工具，输入摄氏度，显示对应华氏度。',
  risk: '做个团队费用报销工具，员工提交报销，付款后通知员工。',
};
const arg = name => process.argv.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3);
const selected = arg('case'), run = arg('run');
if (!process.argv.includes('--live') || !Object.hasOwn(cases, selected ?? '') || !/^0[1-4]$/u.test(run ?? '')) {
  throw new Error('Explicit --live, --run=01..04 and a known --case are required.');
}
const root = resolve(import.meta.dirname, '../../../proposal/evidence/2026-12-30-goal/intake');
if (!existsSync(join(root, 'fixed-cases.md'))) throw new Error('Freeze the independent checks before replay.');
const runs = join(root, 'runs');
mkdirSync(runs, { recursive: true });
if (readdirSync(runs).filter(name => /^run-0[1-4]-/u.test(name)).length >= 4 ||
    readdirSync(runs).some(name => name.startsWith(`run-${run}-`))) throw new Error('Replay run already used or four-run cap reached.');
const config = resolveModelConfig(readStudioConfig().options.env);
let official = false;
try { official = /^(?:api\.)?deepseek\.com$/iu.test(new URL(config.baseUrl).hostname); } catch { /* unavailable */ }
if (!config.apiKey || !official || !/^deepseek-/iu.test(config.model)) {
  console.log('SKIPPED: configured direct DeepSeek model unavailable; no request sent.');
  process.exit(0);
}
const dir = join(runs, `run-${run}-${selected}`);
mkdirSync(dir); // never overwrite a previous attempt
const text = cases[selected];
const pack = assembleGuidancePack({ text });
writeFileSync(join(dir, 'guidance-pack.json'), JSON.stringify(pack, null, 2) + '\n', { flag: 'wx' });
const meter = createMeter(dir);
const baseAsk = meter.forLevel(`g2-${selected}`);
const modelCalls = [];
let attempts = 0;
const ask = async (stage, instruction, data, retry = 0, options = {}) => {
  if (++attempts > 4) throw Object.assign(new Error('synthetic replay call cap'), { code: 'REPLAY_CALL_CAP' });
  const tag = String(attempts).padStart(2, '0');
  writeFileSync(join(dir, `input-${tag}.json`), JSON.stringify({ stage, instruction, data, retry }, null, 2) + '\n', { flag: 'wx' });
  try {
    const output = await baseAsk(stage, instruction, data, retry, {
      ...options, onCallStart: facts => { modelCalls.push({ stage, ...facts }); options.onCallStart?.(facts); },
    });
    writeFileSync(join(dir, `output-${tag}.json`), JSON.stringify({ stage, output }, null, 2) + '\n', { flag: 'wx' });
    return output;
  } catch (error) {
    writeFileSync(join(dir, `output-${tag}.json`), JSON.stringify({ stage, error: error?.code ?? 'UNKNOWN',
      ...(typeof error?.previousOutput === 'string' && { previousOutput: error.previousOutput }) }, null, 2) + '\n', { flag: 'wx' });
    throw error;
  }
};
const started = performance.now();
const result = { mode: 'live', run, case: selected, text, humanApprovals: 0, guidancePackHash: pack.packHash, modelCalls };
try {
  result.intake = await reviewProduct({ ask, dir, text, checked, receive, coordination: true,
    reviewContext: (value, notes = {}) => ({ ...productReviewContext(value, notes), templateChecks: pack.slices.intakeChecks }),
  });
  result.status = 'completed';
} catch (error) {
  result.status = 'failed';
  result.errorCode = error?.code ?? 'UNKNOWN';
}
result.elapsedMs = Math.round(performance.now() - started);
result.usage = meter.summary();
writeFileSync(join(dir, 'result.json'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
console.log(`DONE run=${run} case=${selected} status=${result.status} calls=${result.usage.calls} tokens=${result.usage.tokens ?? 'unknown'} elapsedMs=${result.elapsedMs}`);
