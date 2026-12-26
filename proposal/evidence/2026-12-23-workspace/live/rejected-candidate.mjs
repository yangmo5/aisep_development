import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { diffRules, previewChange, startTrial, version } from '../../../../code/kernel/gen/change.mjs';
import { canPreserveLayout } from '../../../../code/kernel/runtime/layout.mjs';
import { openKernel } from '../../../../code/kernel/runtime/runtime.mjs';
import { digest } from '../../../../code/kernel/runtime/storage.mjs';
import { evidence, kernelDir, manifest, read, repo, report, slot, workingFile } from './fieldwork.mjs';

const project = manifest('live');
const root = kernelDir(project.id);
const files = {
  note:'79f4853b-41be-48c9-8286-1570dab187d8',
  correction:'176ebfc4-0db0-4054-a2d3-8ed2dd373ded',
  future:'c847e363-38af-475c-bd5b-183e7c9271ba',
};
const diagnostics = {};
for (const [name,folder] of Object.entries(files)) {
  const directory = join(root,folder);
  const files = readdirSync(directory).filter(file=>/^comparison(?:-\d+)?\.json$/u.test(file));
  const intent = read(join(directory,'request.json'));
  const receipt = read(join(evidence,`${name}.request.json`));
  assert.equal(intent.text,receipt.text);
  diagnostics[name] = { directory:relative(repo,directory).replaceAll('\\','/'), comparisons:files.map(file=>{
    const comparison = read(join(directory,file));
    return { file, aligned:comparison.aligned, passed:comparison.passedIds, disagreements:comparison.disagreements };
  }) };
}

const base = version(workingFile(project.id));
assert.equal(digest(base.contract),project.contractHash);
const contract = read(join(root,files.future,'contract.json'));
const columns = contract.entities.find(entity=>entity.id==='claim').fields;
const now = '2026-12-23T03:47:00.000Z';
const actors = {
  colleague1:{ id:'candidate-a', roles:['colleague'] },
  colleague2:{ id:'candidate-b', roles:['colleague'] },
  manager1:{ id:'candidate-m1', roles:['manager'] },
  manager2:{ id:'candidate-m2', roles:['manager'] },
};
const directory = join(slot,'rejected-candidate');
assert.ok(!existsSync(directory));
mkdirSync(directory);
const filename = join(directory,'baseline.sqlite');
const fn = current => openKernel(current, { filename, now:() => now });
{
  using kernel = fn(base.contract);
  assert.equal(kernel.command('submitClaim',actors.colleague1,{ reason:'门禁外对照｜旧 300',amount:300 }).status,'ok');
  assert.equal(kernel.command('submitClaim',actors.colleague2,{ reason:'门禁外对照｜乙 422',amount:422 }).status,'ok');
}
startTrial(filename,base);
const preserveRows = canPreserveLayout(base.contract,contract,filename);
const change = previewChange({ filename, candidate:{ ...base, contract, verification:undefined }, actors, now,
  copy:join(directory,'candidate.sqlite'), preserveRows });
let checks, results;
try {
  using kernel = openKernel(contract,{ filename:change.filename, now:()=>now });
  const pending = () => [actors.manager1,actors.manager2].map(actor=>kernel.query('pendingApprovals',actor).rows);
  const self = () => kernel.query('myClaims',actors.colleague1).rows;
  const beforePending = pending(), beforeSelf = self();
  const actions = [200,201,300,500,501].map(amount=>kernel.command('submitClaim',actors.colleague1,{ reason:`门禁外对照｜新 ${amount}`,amount }));
  const afterPending = pending(), afterSelf = self();
  const another = kernel.query('myClaims',actors.colleague2).rows;
  const caps = kernel.caps(actors.manager1).commands.find(operation=>operation.id==='approveClaim').ids;
  const invalid = kernel.command('submitClaim',actors.colleague1,{ reason:'零元报销',amount:0 });
  const closed = kernel.command('approveClaim',actors.manager1,{ claimId:1 });
  const finalSelf = self();
  checks = {
    compatible:preserveRows && change.preservedRows===2 && change.clearedRows===0,
    beforeHadHistoricalPending:beforeSelf.some(row=>row._id===1 && row.status==='pending') && beforePending.every(rows=>rows.some(row=>row._id===1)),
    created:actions.every(result=>result.status==='ok'),
    boundaries:[200,201,300,500].every(amount=>afterSelf.some(row=>row.reason===`门禁外对照｜新 ${amount}` && row.status==='approved')) &&
      afterSelf.some(row=>row.reason==='门禁外对照｜新 501' && row.status==='pending'),
    managerReadback:afterPending.every(rows=>rows.map(row=>row.amount).join(',')==='300,422,501'),
    ownOnly:another.length===1 && another[0].amount===422 && !afterSelf.some(row=>row.amount===422),
    approval:closed.status==='ok' && caps.includes(1) && finalSelf.some(row=>row._id===1 && row.status==='approved'),
    preservedZeroDenial:invalid.status==='denied' && invalid.code==='GUARD',
  };
  results = { beforePending,beforeSelf,actions,afterPending,afterSelf,another,caps,invalid,closed,finalSelf };
} finally { change.close(); }
report('rejected-candidate.json',{ mode:'offline replay of the rejected live-authored contract on fresh data',
  studioPreview:false, additionalModelCalls:0, generatedThresholdPage:false,
  checks,results,diagnostics, candidateContract:digest(contract),
  changedRules:diffRules(base,{ ...base, contract }).map(({ group,id,kind })=>({ group,id,kind })),
  addedFields:columns.filter(field=>!base.contract.entities.find(entity=>entity.id==='claim').fields.some(old=>old.id===field.id)) });
console.log(JSON.stringify(checks));
assert.ok(Object.values(checks).every(Boolean),JSON.stringify(checks));
