// Local, synthetic evidence only. Never reads configuration or private data.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';

const evidence = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(evidence, '../../../..');
const scratch = path.join(root, 'tmp/goal-20261230/board-round2');
const project = (store, id) => path.join(scratch, store, 'projects', id, 'kernel');
const newKernel = project('studio', 'p_20261229_758d69');
const oldKernel = project('studio-old', 'p_20261229_f0e090');
const baseline = JSON.parse(fs.readFileSync(path.join(evidence, 'old-copy-manifest.json'), 'utf8'));
const oldUsage = new Set(baseline.files.map(item => item.path.replaceAll('\\', '/')));
const collect = (kernel, exclude = new Set()) => fs.readdirSync(kernel, {withFileTypes:true})
  .filter(item => item.isDirectory())
  .map(item => ({path:`kernel/${item.name}/usage.jsonl`, file:path.join(kernel, item.name, 'usage.jsonl')}))
  .filter(item => fs.existsSync(item.file) && !exclude.has(item.path))
  .flatMap(item => fs.readFileSync(item.file, 'utf8').split(/\r?\n/u).filter(Boolean)
    .map(line => ({...JSON.parse(line), file:item.path})))
  .filter(item => item.event === 'call');
const select = calls => ({
  calls: calls.map(({stage, retry, model, ms, promptTokens, completionTokens, tokens, file}) =>
    ({stage, retry, model, ms, promptTokens, completionTokens, tokens, file})),
  totals: calls.reduce((out, item) => ({
    calls:out.calls + 1, retries:out.retries + Number((item.retry ?? 0) > 0),
    modelMs:out.modelMs + (item.ms ?? 0), promptTokens:out.promptTokens + (item.promptTokens ?? 0),
    completionTokens:out.completionTokens + (item.completionTokens ?? 0), tokens:out.tokens + (item.tokens ?? 0),
    unknownTokenCalls:out.unknownTokenCalls + Number(item.tokens == null),
  }), {calls:0,retries:0,modelMs:0,promptTokens:0,completionTokens:0,tokens:0,unknownTokenCalls:0}),
});
const usage = {at:new Date().toISOString(), newL0:select(collect(newKernel)),
  oldCopyCorrection:select(collect(oldKernel, oldUsage)),
  limitation:'Call durations are sums, not wall time. Baseline old-copy usage files are excluded; no cost or cache split is inferred.'};
fs.writeFileSync(path.join(evidence, 'usage-round2.json'), JSON.stringify(usage, null, 2) + '\n');

const paths = ['code/kernel/runtime/expression.mjs','code/kernel/runtime/contract.schema.json',
  'code/kernel/gen/product-intake.mjs','code/kernel/gen/product-review.mjs','code/kernel/gen/prompts.mjs',
  'code/kernel/gen/route-turn.mjs','code/shared/studio/kernel-understanding.js',
  'code/kernel/test/g4-intake-access.test.mjs','code/kernel/test/g4-text-expression.test.mjs'];
const sha = file => fs.existsSync(file) ? crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') : null;
const hashes = {at:new Date().toISOString(), note:'Snapshot used for real Studio tests predates final prompt and suffix-parser edits.',
  files:paths.map(item => ({path:item, current:sha(path.join(root,item)),
    snapshot01:sha(path.join(scratch,'snapshot-01',item))}))};
fs.writeFileSync(path.join(evidence, 'scope-hashes.json'), JSON.stringify(hashes, null, 2) + '\n');
console.log(JSON.stringify({newL0:usage.newL0.totals,oldCopyCorrection:usage.oldCopyCorrection.totals,hashedFiles:hashes.files.length}));
