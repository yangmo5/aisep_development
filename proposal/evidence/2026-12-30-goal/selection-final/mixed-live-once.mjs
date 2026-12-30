import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { generateCandidate } from '../../../../code/kernel/gen/pipeline.mjs';
import { createMeter } from '../../../../code/kernel/gen/usage.mjs';
import { deriveFallbackPresentation } from '../../../../code/kernel/dsl/index.mjs';
import { renderPresentationHtml } from '../../../../code/kernel/render/index.mjs';
import { openKernel } from '../../../../code/kernel/runtime/runtime.mjs';
import { example } from '../../../../code/kernel/test/example.mjs';

const root = resolve(import.meta.dirname, 'mixed-live');
mkdirSync(root, { recursive:false }); // Refuse to overwrite or repeat this frozen attempt.
const resultFile = resolve(import.meta.dirname, 'mixed-live-result.json');
const report = { input:'增加至少两件，同时按钮变蓝', selectedTarget:'btn_own_change::button', networkLimit:1,
  startedAt:new Date().toISOString(), calls:0, status:'started' };
const save = () => writeFileSync(resultFile, JSON.stringify(report, null, 2) + '\n');
save();
try {
  const contract = example();
  contract.scenarios = [{ id:'created', sources:['request'], steps:[
    { actor:{ id:'a', roles:['member'] }, command:'create', input:{ qty:1 }, expect:{ status:'ok', id:1 } },
  ] }];
  const presentation = deriveFallbackPresentation(contract, {});
  const previous = { contract, presentation, html:renderPresentationHtml({ contract, presentation }), extern:{} };
  const meter = createMeter(root), send = meter.forLevel('mixed-live');
  const ask = async (...args) => {
    if (report.calls >= 1) throw Object.assign(new Error('One real request limit'), { code:'ONE_REQUEST_LIMIT' });
    report.calls++;
    save();
    return send(...args);
  };
  let candidate;
  try {
    candidate = await generateCandidate({ text:report.input, previous,
      selectedTarget:{ target:report.selectedTarget }, conversation:true, orchestration:{}, dir:root, ask });
    report.status = candidate.decisions?.length ? 'clarification' : candidate.planProposal ? 'plan' : candidate.contract ? 'candidate' : 'no-candidate';
    report.view = candidate.route?.view ?? null;
    if (candidate.contract) {
      const patch = candidate.route?.view?.nativePatch?.styleOverrides ?? [];
      report.pageIntent = patch.some(item => item.target === report.selectedTarget &&
        Object.values(item.style ?? {}).some(value => typeof value === 'string' && /blue|#(?:00f|0000ff|2563eb)|rgb\(\s*0\s*,\s*0\s*,\s*255\s*\)/iu.test(value)));
      report.changeGuard = candidate.contract.commands.find(item => item.id === 'change')?.guard ?? null;
      const kernel = openKernel(candidate.contract, { filename:':memory:' });
      try {
        const actor = { id:'a', roles:['member'] };
        const created = kernel.command('create', actor, { qty:3 });
        const before = kernel.query('own', actor, {}).rows;
        const rejected = kernel.command('change', actor, { id:created.id, delta:1 });
        const afterReject = kernel.query('own', actor, {}).rows;
        const accepted = kernel.command('change', actor, { id:created.id, delta:2 });
        const after = kernel.query('own', actor, {}).rows;
        report.behavior = { create:created.status, reject:rejected.code ?? rejected.status,
          unchanged:JSON.stringify(before) === JSON.stringify(afterReject), accept:accepted.status, final:after?.[0]?.qty ?? null };
        report.businessPass = created.status === 'ok' && rejected.status !== 'ok' && report.behavior.unchanged &&
          accepted.status === 'ok' && report.behavior.final === 5;
      } finally { kernel.close(); }
    }
  } catch (error) { report.status = 'failed'; report.error = error?.code ?? 'RUN_FAILED'; }
  report.usage = meter.summary();
} catch (error) { report.status = 'failed'; report.error = error?.code ?? 'SETUP_FAILED'; }
report.finishedAt = new Date().toISOString();
save();
console.log(JSON.stringify(report));
