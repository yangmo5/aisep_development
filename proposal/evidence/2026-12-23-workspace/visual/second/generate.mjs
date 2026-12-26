import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { generateUi } from '../../../../../code/kernel/gen/pipeline.mjs';
import { createMeter } from '../../../../../code/kernel/gen/usage.mjs';
import { validateUi } from '../../../../../code/kernel/ui-check.mjs';
import { archived, json, local, read, root, save, sha, snapshot } from '../cases.mjs';
import { composeFirstView, firstViewPrompt } from './first-view.mjs';

const [id] = process.argv.slice(2);
assert.ok(['expense', 'practice', 'score'].includes(id), 'Run exactly one of the three preselected archived cases');
const item = archived(id);
const dir = join(import.meta.dirname, 'runs', id);
mkdirSync(join(import.meta.dirname, 'runs'), { recursive:true });
mkdirSync(dir);
const meter = createMeter(dir);
const send = meter.forLevel(id);
const oldLane = id === 'practice' ? 'transfer' : 'first';
const oldRun = join(root, 'runs', oldLane, id);
const { scenarios, ...publicContract } = item.contract;
const plan = {
  id, maxModelCalls:1, effort:'project autoEffort', inputs:item.inputs,
  contract:sha(JSON.stringify(item.contract)), previousFirst:local(join(oldRun, 'result.json')),
  previousFirstMaxTokens:json(join(oldRun, 'usage.jsonl')).maxTokens,
};
save(join(dir, 'plan.json'), plan);

let page;
let result;
let format;
let compositionFailure;
try {
  page = await generateUi({
    contract:item.contract, labels:item.labels, design:item.design, dir,
    inspect:(contract, html, options) => validateUi(contract, html, { ...options, checkCreate:true, sampleTargets:true }),
    async ask(stage, _instruction, ordinary, retry) {
      if (retry || meter.summary().calls > 0) throw Object.assign(new Error('ONE_CALL_PER_CASE'), { code:'ONE_CALL_PER_CASE' });
      const { instruction, data } = firstViewPrompt({ ...ordinary, contract:publicContract });
      save(join(dir, 'prompt.json'), { instruction, data, hash:sha(JSON.stringify([instruction, data])),
        instructionBytes:Buffer.byteLength(instruction), payloadBytes:Buffer.byteLength(JSON.stringify(data)) });
      // Only the local effort selector sees the usual contract shape. It is not sent in the prompt.
      const raw = await send(stage, instruction, data, retry, { autoEffort:true, contract:publicContract });
      try {
        const candidate = composeFirstView(raw, data.lang);
        format = candidate.format;
        return candidate.html;
      } catch (error) {
        compositionFailure = { code:'INCOMPLETE_DOCUMENT', reason:error.message };
        throw error;
      }
    },
  });
  const full = item.verification && Array.isArray(item.verification.scenarios) && Array.isArray(item.verification.passedIds);
  snapshot(join(dir, 'snapshot'), { ...item, verification:full ? item.verification : undefined }, page.uiFile);
  result = 'HTML_CHECKED';
} catch (cause) {
  result = cause.code ?? cause.name;
}

const failurePath = join(dir, 'ui-failure-1.json');
const failure = existsSync(failurePath) ? json(failurePath).failure : compositionFailure;
if (failure?.code && result !== 'HTML_CHECKED') result = failure.code;
const usage = read(join(dir, 'usage.jsonl')).trim().split(/\r?\n/u).filter(Boolean).map(line => JSON.parse(line));
const detail = { ...plan, result, failure, format, ...(page && { html:local(page.uiFile), sha256:sha(page.html) }),
  usage, meter:meter.summary() };
save(join(dir, 'result.json'), detail);
console.log(JSON.stringify({ id, result, failure, format:detail.format, usage }));
if (!page) process.exitCode = 1;
