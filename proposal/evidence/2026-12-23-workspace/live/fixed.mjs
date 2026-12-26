import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { renameSync } from 'node:fs';
import { join } from 'node:path';
import { version } from '../../../../code/kernel/gen/change.mjs';
import { productDesign } from '../../../../code/kernel/gen/design.mjs';
import { replay } from '../../../../code/kernel/runtime/replay.mjs';
import { digest } from '../../../../code/kernel/runtime/storage.mjs';
import { action, checkedInstance, iso, journal, kernelDir, manifest, report, save, sha, usage,
  workbench, workingFile } from './fieldwork.mjs';

await checkedInstance();
const fixed = manifest('fixed');
const live = manifest('live');
const baseline = version(workingFile(fixed.id));
const observed = version(workingFile(live.id));
assert.equal(digest(baseline.contract),fixed.contractHash);
assert.equal(digest(observed.contract),fixed.contractHash);
assert.equal(usage(fixed.id).length,0);
const view = await workbench(fixed.id);
const filename = join(kernelDir(fixed.id),'conversation.json');
const prior = journal(fixed.id);

function fixedBrief(contract) {
  const design = structuredClone(baseline.design);
  design.tasks.find(task=>task.role==='manager').task = '查看待点头报销，处理仍在待办的旧单和新单';
  design.flow.find(step=>step.command==='submitClaim').step = '填写事由和金额。新单 500 元以内直接通过；超过 500 元需负责人点头。';
  design.flow.find(step=>step.query==='pendingApprovals').step = '负责人查看待点头单据；原来待批的旧单照常办理。';
  design.layout = '同事填写事由和金额，提交键位于金额右侧，结果显示在本人列表。负责人查看待点头单据的提交人、事由和金额，并可点头通过。';
  assert.deepEqual(productDesign(contract,design),design);
  return design;
}

function writeJournal(value) {
  const next = `${filename}.${randomUUID()}.tmp`;
  save(next,value);
  renameSync(next,filename);
}

if (process.argv[2] === 'align-display') {
  const head = prior.preview?.at(-1);
  assert.equal(head?.requestId,'fixed-expense-500');
  assert.equal(view.preview?.request,head.requestId);
  const instance = await checkedInstance();
  assert.equal(instance.active,0);
  const before = head.spec.design;
  const after = fixedBrief(head.spec.contract);
  assert.notDeepEqual(before,after);
  head.spec.design = after;
  writeJournal(prior);
  report('fixed-display-alignment.json',{ at:iso(), mode:'display correction in fixed replay only', before,after,
    project:fixed.id,contract:digest(head.spec.contract),page:sha(head.spec.html),modelCalls:0 });
  console.log(JSON.stringify({ aligned:'fixed replay display', id:fixed.id, originalContractAndPagePreserved:true }));
  process.exit(0);
}

const adoptedAppearance = observed.appearances?.at(-1);
const unadoptedAppearance = journal(live.id).preview?.find(step => step.requestId === 'expense-live-layout');
const layout = adoptedAppearance ? observed.html : unadoptedAppearance?.spec.html ?? baseline.html;
const replacements = [
  ['200 元以内提交即通过，超过 200 元进入待负责人点头。','新单 500 元以内提交即通过，超过 500 元进入待负责人点头。'],
  ['金额超过 200 元的报销由负责人点头；先点头者即生效。','已在待点头的旧单仍由负责人处理；先点头者即生效。'],
];
let html = layout;
for (const [old, next] of replacements) {
  assert.ok(html.includes(old), `Cannot locate the original page sentence: ${old}`);
  html = html.replace(old,next);
}

const contract = structuredClone(baseline.contract);
const sourceId = 's_fixed_future';
contract.sources.push({ id:sourceId, text:'从现在起500元以内提交就过，只改新单' });
const submit = contract.commands.find(command => command.id === 'submitClaim');
const approval = contract.commands.find(command => command.id === 'approveClaim');
const pending = contract.queries.find(query => query.id === 'pendingApprovals');
assert.deepEqual(submit.effects[0].set.status,['if',['lte',['input','amount'],200],'approved','pending']);
assert.deepEqual(submit.ensures[0],['eq',['row','status'],['if',['lte',['row','amount'],200],'approved','pending']]);
submit.effects[0].set.status[1][2] = 500;
submit.ensures[0][2][1][2] = 500;
approval.guard = ['eq',['row','status'],'pending'];
pending.where = ['eq',['row','status'],'pending'];
for (const operation of [submit,approval,pending]) operation.sources.push(sourceId);

const author = { id:'fixture-a', roles:['colleague'] };
const lead = { id:'fixture-manager', roles:['manager'] };
const now = '2026-12-23T03:00:00.000Z';
const old = { _id:1, _createdBy:author.id, _createdAt:now, _rev:1, reason:'旧单', amount:300, status:'pending' };
const mine = (id,reason,amount,status) => ({ _id:id, reason, amount, status });
const todo = claim => ({ ...claim, _createdBy:author.id });
contract.scenarios = [{ id:'fixedFutureThreshold', sources:[sourceId], initial:{ claim:[old] }, steps:[
  { actor:author, command:'submitClaim', input:{ reason:'新三百',amount:300 }, expect:{ status:'ok',id:2 } },
  { actor:author, command:'submitClaim', input:{ reason:'新五百零一',amount:501 }, expect:{ status:'ok',id:3 } },
  { actor:lead, query:'pendingApprovals', expect:{ status:'ok',rows:[todo(mine(1,'旧单',300,'pending')),todo(mine(3,'新五百零一',501,'pending'))] } },
  { actor:lead, command:'approveClaim', input:{ claimId:1 }, expect:{ status:'ok',id:1 } },
  { actor:author, query:'myClaims', expect:{ status:'ok',rows:[mine(1,'旧单',300,'approved'),mine(2,'新三百',300,'approved'),mine(3,'新五百零一',501,'pending')] } },
] }];
const proof = replay(contract, contract.scenarios,{ now });
assert.ok(proof.passed, JSON.stringify(proof));

assert.ok(!prior.preview && !prior.candidate && !view.preview);
const candidate = { base:1, requestId:'fixed-expense-500', spec:{ contract, html,
  extern:baseline.extern, labels:baseline.labels, design:fixedBrief(contract) } };
writeJournal({ ...prior,candidate });
const result = await action(fixed.id,{ method:'preview' });
report('fixed-preview.result.json',{ at:iso(), mode:'fixed-contract-and-page-text-replay', id:fixed.id, url:fixed.deepLink,
  modelCalls:usage(fixed.id).length, userConfirmation:false, approval:'preview-only', http:result.http, error:result.data.error,
  liveAppearanceSource:adoptedAppearance ?? unadoptedAppearance?.requestId, layoutHash:sha(layout), pageHash:sha(html),
  active:result.data.kernel?.preview?.request, base:digest(baseline.contract), preview:digest(contract), proof });
assert.equal(result.http,200,result.data.error);
assert.equal(result.data.kernel.preview.request,'fixed-expense-500');
assert.equal(usage(fixed.id).length,0);
console.log(JSON.stringify({ id:fixed.id,url:fixed.deepLink,active:result.data.kernel.preview.request,fixedChecks:proof.passed }));
