import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { generateUi } from '../../../../code/kernel/gen/pipeline.mjs';
import { createMeter } from '../../../../code/kernel/gen/usage.mjs';
import { validateUi } from '../../../../code/kernel/ui-check.mjs';
import { replay } from '../../../../code/kernel/runtime/replay.mjs';
import { archived, fieldRequest, json, layoutRequest, loadSnapshot, local, read, root, save, sha, snapshot, withOptionalField } from './cases.mjs';

const [run, id, baseRun, effort = 'low'] = process.argv.slice(2);
assert.match(run, /^[a-z0-9-]+$/u);
assert.ok(['low', 'high'].includes(effort));
const revision = ['expense-layout','expense-field','booking-redraw'].includes(id);
const business = id === 'expense-field';
const parent = { 'expense-layout':'expense', 'expense-field':'expense-layout', 'booking-redraw':'booking' }[id];
if (revision) assert.match(baseRun, /^[a-z0-9-]+$/u);
const previous = !revision ? undefined : baseRun === 'archive' ? archived(parent)
  : loadSnapshot(join(root, 'runs', baseRun, parent, 'snapshot'));
const item = business ? withOptionalField(previous) : previous ?? archived(id);
const request = business ? fieldRequest : id === 'expense-layout' ? layoutRequest
  : id === 'booking-redraw' ? '沿用所有既有命令和读取。只在页面里选一次仪器。选定后先看到这台的已占用时段，再在旁边填起止时间。空库可登记，有仪器时把登记收在次要入口。冲突提示留在时间输入旁。保留任意同事可登记及预约。' : undefined;
const dir = join(root, 'runs', run, id);
mkdirSync(join(root, 'runs', run), { recursive:true });
mkdirSync(dir);
const meter = createMeter(dir);
const send = meter.forLevel(id);
const plan = { id, effort, maxCalls:1, inputs:item.inputs, request, source:baseRun, previousHtml:previous && sha(previous.html),
  contract:sha(JSON.stringify(item.contract)) };
save(join(dir, 'plan.json'), plan);

let result;
let error;
try {
  if (business) assert.ok(replay(item.contract, item.contract.scenarios).passed);
  result = await generateUi({ contract:item.contract, labels:item.labels, design:item.design, previous,
    request, dir, uiRequested:revision, cosmetic:false,
    inspect:(contract, html, options) => validateUi(contract, html, { ...options, checkCreate:true, sampleTargets:true }),
    ask(stage, instruction, data, retry) {
      if (retry) throw Object.assign(new Error('ONE_CALL_PER_CANDIDATE'), { code:'ONE_CALL_PER_CANDIDATE' });
      save(join(dir, 'prompt.json'), { hash:sha(JSON.stringify([instruction, data])), instructionBytes:Buffer.byteLength(instruction),
        payloadBytes:Buffer.byteLength(JSON.stringify(data)), previousHtml:data.previousHtml && sha(data.previousHtml),
        revision:data.revision, request:data.request });
      return send(stage, instruction, data, retry, { effort });
    },
  });
  snapshot(join(dir, 'snapshot'), item, result.uiFile);
} catch (cause) {
  error = cause.code ?? cause.name;
}
const first = join(dir, 'ui-failure-1.json');
const diagnostic = existsSync(first) ? json(first).failure : undefined;
const out = { ...plan, result:error ?? 'HTML_CHECKED', diagnostic, meter:meter.summary(),
  ...(result && { html:local(result.uiFile), sha256:sha(result.html), format:read(join(dir, 'raw/01.txt')).trimStart().startsWith('{') ? 'patch' : 'html' }) };
save(join(dir, 'result.json'), out);
console.log(JSON.stringify({ id, result:out.result, diagnostic:diagnostic?.code ?? diagnostic, meter:out.meter.product, format:out.format }));
