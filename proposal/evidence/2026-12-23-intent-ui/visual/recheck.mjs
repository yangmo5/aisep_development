import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { validateUi } from '../../../../code/kernel/ui-check.mjs';
import { evidence, hash, isolateTemp, readJson, repo, repoPath, writeJson } from '../visual.mjs';

// Validate archived final HTML against current CSS and synthetic-record checks without entering the author loop.
const run = resolve(process.argv[2]);
const manifest = readJson(join(run, 'manifest.json'));
assert.ok(manifest.round === 2 && run === join(evidence,basename(run)));
isolateTemp();
const out = mkdtempSync(join(run,'layout-'));
console.log(repoPath(out));
const read = file=>readFileSync(file,'utf8');
const retained = ['code/kernel/gen/prompts.mjs','code/kernel/gen/view-design.mjs','code/kernel/client/aisep-base.css','code/kernel/ui-check.mjs','code/kernel/ui-display.mjs'];
for (const file of retained) {
  if (file.endsWith('prompts.mjs') && manifest.sourceProof.authorSection) {
    const section=read(join(repo,manifest.sourceProof.authorSection));
    assert.equal(hash(section.split('export const uiVisualGuidance = ')[1]),manifest.sourceProof.currentUiSection);
    writeFileSync(join(out,'ui-section.txt'),section,{flag:'wx'});
    continue;
  }
  const content = readFileSync(join(repo,file));
  assert.equal(hash(content),manifest.sources[file]);
  if (file.endsWith('prompts.mjs')) {
    const part = content.toString('utf8').split('export const uiVisualGuidance = ')[1];
    assert.equal(hash(part),manifest.sourceProof.currentUiSection);
    writeFileSync(join(out,'ui-section.txt'),'export const uiVisualGuidance = '+part,{flag:'wx'});
  } else writeFileSync(join(out,basename(file)+'.txt'),content,{flag:'wx'});
}
const cells=[];
for (const cell of manifest.plan) {
  const dir = join(run,cell.case,cell.arm);
  const detail = readJson(join(dir,'result.json'));
  const record={case:cell.case,arm:cell.arm,origin:detail.origin};
  cells.push(record);
  if (detail.status!=='generated') {record.skip=detail.code??detail.status; continue;}
  const html=read(join(dir,'ui','index.html'));
  assert.equal(hash(html),detail.htmlHash);
  const contract=readJson(join(run,cell.case,'contract.json'));
  try {
    const checked = await validateUi(contract,html,{externDir:join(run,cell.case,'extern')});
    const name=`${cell.case}-${cell.arm}.json`;
    writeJson(join(out,name),checked);
    record.measured = checked.display.viewports.every(view=>Boolean(view.observations));
    record.file=name;
    record.issues=checked.display.viewports.flatMap(view=>view.issues.map(issue=>({width:view.width,code:issue.code})));
  } catch(error) {
    record.failure=String(error.message).slice(0,500);
  }
}
writeJson(join(out,'summary.json'),{ cells, cssHash:manifest.sources['code/kernel/client/aisep-base.css'],mode:'offline',actualCalls:0 });
console.log(JSON.stringify(cells));
if (cells.some(cell=>cell.failure || cell.measured===false)) process.exitCode=1;
