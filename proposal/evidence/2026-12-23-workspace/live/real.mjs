import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { version } from '../../../../code/kernel/gen/change.mjs';
import { digest } from '../../../../code/kernel/runtime/storage.mjs';
import { action, api, append, checkedInstance, command, evidence, iso, journal, manifest, origin, projectPath, query,
  read, report, save, sha, slot, usage, workbench, workingFile } from './fieldwork.mjs';

const turns = {
  layout:'把金额输入放大，把「提交报销」放在金额输入右侧，保持同一行。只调整这两处布局，保留已有业务规则和其他交互。',
  note:'加个选填备注。',
  remove:'去掉备注，保留刚才的样式。',
  future:'从现在起500元以内提交就过，只改新单',
};
const [phase] = process.argv.slice(2);
const fixed = phase === 'fixed-cases';
const project = manifest(fixed ? 'fixed' : 'live');
const { id } = project;
const endpoint = projectPath(id);
const baseReceipt = read(join(evidence, fixed ? 'baseline-fixed.json' : 'baseline-live.json'));
const originalContract = project.contractHash;
const known = new Set(Object.keys(turns));

function fact(row) {
  return row && Object.fromEntries(['mode','level','stage','group','retry','event','call','ms','model','reasoningEffort',
    'tokens','promptTokens','completionTokens','reasoningTokens','reportedTokens','finish','error','transport','responseFailure',
    'status','maxTokens','output','stop']
    .filter(key => Object.hasOwn(row,key)).map(key => [key,row[key]]));
}

async function expenseRows() {
  return {
    colleague1:await query(id,'colleague-1','myClaims'), colleague2:await query(id,'colleague-2','myClaims'),
    manager1:await query(id,'manager-1','pendingApprovals'), manager2:await query(id,'manager-2','pendingApprovals'),
  };
}

function states(result) {
  return result.rows?.map(row => ({ id:row._id, amount:row.amount, state:row.status }));
}

async function snapshot() {
  const state = await workbench(id);
  const spec = version(workingFile(id));
  const hash = sha(spec.html);
  if (state.preview) {
    const frame = await fetch(`${origin}${endpoint}/kernel-frame?session=${encodeURIComponent(state.session)}`, { redirect:'error' });
    assert.equal(frame.status, 200);
    const html = await frame.text();
    const pending = journal(id).preview?.at(-1);
    const sourceHtml = pending?.html ?? pending?.spec?.html;
    return {
      currentNumber:state.current.number, currentHash:digest(state.current.contract), currentPageHash:hash,
      appearances:state.current.appearances ?? [], currentRequestId:state.current.request,
      preview:{ ...state.preview, previewFrameHash:sha(html), sourcePageHash:sourceHtml && sha(sourceHtml) },
    };
  }
  return { currentNumber:state.current.number, currentHash:digest(state.current.contract), currentPageHash:hash,
    appearances:state.current.appearances ?? [], currentRequestId:state.current.request, unimplemented:state.unimplemented };
}

function saved(name) { return read(join(evidence, `${name}.result.json`)); }

async function submit(name) {
  const correction = name === 'correction';
  const [previous, clarification] = process.argv.slice(3);
  const text = correction ? clarification : turns[name];
  assert.ok(text && (!correction || known.has(previous)));
  const state = await workbench(id);
  if (name === 'layout') assert.equal(state.preview, undefined);
  if (name === 'note' || name === 'remove') assert.ok(state.preview, 'The continued turn requires the previous active preview.');
  if (name === 'future') {
    assert.equal(state.preview, undefined, 'The threshold request needs an adopted base.');
    assert.equal(state.current.number, 1);
    assert.equal(digest(state.current.contract), originalContract);
  }
  if (correction) assert.ok(existsSync(join(evidence,`${previous}.result.json`)), 'Record the first attempt before a correction.');
  const requestId = `expense-live-${name}`;
  const request = { requestId, projectId:id, text, startedAt:iso(), corrects:correction ? previous : undefined,
    base:state.working, previewRequestId:state.preview?.request, instance:instanceSummary() };
  report(`${name}.request.json`, request);
  console.log(JSON.stringify({ requestId, text, startedAt:request.startedAt, preview:request.previewRequestId }));
  let result;
  try {
    result = await api(`${endpoint}/conversation`, { requestId, text, session:state.session,
      working:state.working, previewRequestId:state.preview?.request }, 720_000);
  } catch (error) {
    append('transport-failures.jsonl',{ requestId, at:iso(), name:error.name, code:error.cause?.code });
    throw error;
  }
  save(join(slot,`${name}.response.json`), result);
  const after = await snapshot();
  const turn = result.data.turn;
  const attempts = usage(id).filter(row => row.level === requestId).map(fact);
  const entry = { ...request, endedAt:iso(), http:result.http, elapsedMs:result.elapsedMs,
    status:turn?.status, error:result.data.error, message:result.data.message,
    steps:turn?.workSteps, trialWork:turn?.result?.trialWork,
    questionCard:turn?.result?.clarification, stageSummary:turn?.result?.stageSummary,
    preservation:turn?.result?.preservation, after, attempts, rows:await expenseRows(),
  };
  report(`${name}.result.json`, entry);
  console.log(JSON.stringify({ phase:name, http:entry.http, status:entry.status, code:entry.error,
    elapsedMs:entry.elapsedMs, trialWork:entry.trialWork, stages:attempts.map(row => [row.stage, row.event]),
    head:after.preview?.request, chain:after.preview?.stepCount, presentationOnly:after.preview?.presentationOnly,
    changes:after.preview?.changes, questionCount:entry.questionCard?.questions?.length }));
}

function instanceSummary() {
  const info = read(join(slot,'studio-instance.json'));
  return { id:info.id, pid:info.pid, origin:info.origin, source:info.source };
}

async function recover() {
  const name = process.argv[3];
  assert.ok(known.has(name) || name === 'correction');
  const request = read(join(evidence,`${name}.request.json`));
  const progress = await api(`${endpoint}/conversation?progress=${encodeURIComponent(request.requestId)}`);
  assert.equal(progress.http,200);
  assert.equal(progress.data.running,false,'The original submission is still running.');
  const conversation = await api(`${endpoint}/conversation`);
  assert.equal(conversation.http,200);
  const turn = conversation.data.turns.find(item => item.requestId === request.requestId);
  const after = await snapshot();
  const attempts = usage(id).filter(row => row.level === request.requestId).map(fact);
  report(`${name}.result.json`,{ ...request, observedAt:iso(), status:turn?.status, http:null, responseLost:true,
    recoveredFrom:'read-only progress, conversation, workbench and product usage',
    durableTurn:!!turn, steps:turn?.workSteps, trialWork:turn?.result?.trialWork, attempts, after,
    clarification:turn?.result?.clarification, rows:await expenseRows() });
  console.log(JSON.stringify({ phase:name, durableTurn:!!turn, status:turn?.status, head:after.preview?.request,
    calls:attempts.filter(item => item.event === 'call').length }));
}

async function adopt() {
  const current = await snapshot();
  const { preview } = current;
  assert.ok(preview?.presentationOnly, 'Only the net appearance preview can be adopted in this drill.');
  assert.equal(current.currentHash, originalContract);
  assert.equal(digest(preview.contract), originalContract);
  assert.equal(preview.changes.length, 0);
  assert.ok(preview.sourcePageHash && preview.sourcePageHash !== saved('layout').after.currentPageHash);
  const visibleBefore = await expenseRows();
  const baselineIds = new Set(baseReceipt.applicant.rows.map(row => row._id));
  assert.deepEqual(visibleBefore.colleague1.rows.filter(row => baselineIds.has(row._id)), baseReceipt.applicant.rows);
  report('adoption.request.json',{ at:iso(), intent:'scripted approval in isolated project', userConfirmation:false,
    requestId:preview.request, chain:preview.stepCount });
  const response = await action(id,{ method:'adopt', previewRequestId:preview.request });
  const after = await snapshot();
  const rows = await expenseRows();
  report('adoption.result.json',{ http:response.http, code:response.data.error, before:current, after,
    visibleBefore, rows, userConfirmation:false, scriptedAction:true });
  assert.equal(response.http, 200, response.data.error);
  assert.equal(after.currentNumber,1);
  assert.equal(after.currentHash,originalContract);
  assert.notEqual(after.currentPageHash,project.originalPageHash);
  assert.deepEqual(after.appearances,[preview.request]);
  assert.deepEqual(rows.colleague1.rows,baseReceipt.applicant.rows);
  assert.deepEqual(rows.colleague2.rows,baseReceipt.second.rows);
  assert.deepEqual(rows.manager1.rows,baseReceipt.manager.rows);
  console.log(JSON.stringify({ adopted:preview.request, appearance:after.appearances, version:after.currentNumber, userConfirmation:false }));
}

async function noteCases() {
  const state = await workbench(id);
  const draft = state.preview;
  assert.ok(draft && ['expense-live-note','expense-live-correction'].includes(draft.request), 'Require an installed note preview.');
  const oldFields = new Set(state.current.contract.entities.find(entity => entity.id === 'claim').fields.map(field => field.id));
  const additions = draft.contract.entities.find(entity => entity.id === 'claim').fields.filter(field => !oldFields.has(field.id));
  assert.equal(additions.length,1);
  const [field] = additions;
  assert.equal(field.type,'text');
  assert.notEqual(field.required,true);
  const start = await expenseRows();
  report('note-cases.request.json',{ at:iso(), preview:draft.request, field });
  const samples = [
    { reason:'备注预览｜填写备注', amount:301, [field.id]:'仅预览的数据' },
    { reason:'备注预览｜留白提交', amount:199 },
  ];
  const writes=[];
  for(const input of samples) writes.push(await command(id,'colleague-1','submitClaim',input,`note-probe-${input.amount}`));
  const rows = await expenseRows();
  const hasNote = rows.colleague1.rows.find(row => row.reason === samples[0].reason);
  const noNote = rows.colleague1.rows.find(row => row.reason === samples[1].reason);
  const checks = {
    oldRowsPreserved:start.colleague1.rows.length === 2 && start.colleague1.rows.every(row => row[field.id] == null || row[field.id] === ''),
    bothWritesOk:writes.every(result => result.status === 'ok'),
    selfReadBack:hasNote?.[field.id] === samples[0][field.id] && !!noNote && (noNote[field.id] == null || noNote[field.id] === ''),
    otherColleagueCanOnlySeeOwn:rows.colleague2.rows.length === 1 && rows.colleague2.rows[0].amount === 422,
    managerSawNoteOnlyForPending:rows.manager1.rows.some(row => row._id === hasNote?._id && row[field.id] === samples[0][field.id]) &&
      !rows.manager1.rows.some(row => row._id === noNote?._id),
  };
  report('note-cases.result.json',{ field,checks,start,writes,rows });
  console.log(JSON.stringify({ field:field.id, checks }));
  assert.ok(Object.values(checks).every(Boolean));
}

async function futureCases() {
  const state = await workbench(id);
  const test = fixed ? 'fixed-cases' : 'future-cases';
  assert.equal(state.preview?.request,fixed ? 'fixed-expense-500' : 'expense-live-future');
  assert.equal(state.preview.clearedRows,0);
  assert.equal(digest(state.current.contract),originalContract);
  report(`${test}.request.json`,{ at:iso(), preview:state.preview.request, mode:fixed ? 'fixed-replay' : 'live-model-preview' });
  const before = await expenseRows();
  const commands = [];
  for (const amount of [200,201,300,500,501]) {
    const values = { amount, reason:`预览｜新单 ${amount} 元` };
    commands.push({ actor:'colleague-1', values,
      result:await command(id,'colleague-1','submitClaim',values,`threshold-preview-${amount}`) });
  }
  const after = await expenseRows();
  const old = baseReceipt.applicant.rows.find(row => row.amount === 300);
  const caps = await Promise.all(['manager-1','manager-2'].map(async actor => (await action(id, { method:'caps', actor })).data));
  const unauthorized = await command(id,'colleague-1','approveClaim',{ claimId:old._id },'threshold-unauthorized-old');
  const managerSubmit = await command(id,'manager-1','submitClaim',{ reason:'预览｜负责人非法提交',amount:300 },'threshold-manager-submit');
  const afterDenied = await expenseRows();
  const next = (result, amount) => result.rows?.find(row => row.reason === `预览｜新单 ${amount} 元`);
  const checks = {
    old300StayedPending:before.colleague1.rows?.find(row => row._id === old._id)?.status === 'pending' &&
      after.colleague1.rows?.find(row => row._id === old._id)?.status === 'pending',
    new200_201_300_500Approved:[200,201,300,500].every(amount => next(after.colleague1,amount)?.status === 'approved'),
    new501Pending:next(after.colleague1,501)?.status === 'pending',
    bothManagersSawOld300AndNew501:[after.manager1,after.manager2].every(result =>
      result.rows?.some(row => row._id === old._id) && next(result,501)?.status === 'pending' && !next(result,300)),
    onlySelf:after.colleague2.rows?.length === 1 && after.colleague2.rows[0].amount === 422 &&
      !after.colleague1.rows?.some(row => row.amount === 422),
    rejectsLeaveRowsIntact:unauthorized.status === 'denied' && managerSubmit.status === 'denied' &&
      digest(after) === digest(afterDenied),
    oldAndNewPendingAreActionable:caps.every(result => {
      const ids = result.commands?.find(command => command.id === 'approveClaim')?.ids ?? [];
      return ids.includes(old._id) && ids.includes(next(after.manager1,501)?._id) && !ids.includes(next(after.colleague1,300)?._id);
    }),
  };
  report(`${test}.result.json`,{ checks, before, commands, after, caps, unauthorized, managerSubmit, afterDenied,
    adoptedBase:await snapshot(), approvalExecuted:false, mode:fixed ? 'fixed-replay' : 'live-model-preview' });
  console.log(JSON.stringify({ checks, before:states(before.colleague1), after:states(after.colleague1),
    manager:states(after.manager1) }));
  assert.ok(Object.values(checks).every(Boolean));
}

await checkedInstance();
if (known.has(phase) || phase === 'correction') await submit(phase);
else if (phase === 'recover') await recover();
else if (phase === 'adopt') await adopt();
else if (phase === 'note-cases') await noteCases();
else if (phase === 'future-cases' || phase === 'fixed-cases') await futureCases();
else if (phase === 'status') {
  const view = await workbench(id);
  const turns = read(join(evidence,'install-live.json'));
  const steps = usage(id).map(fact);
  console.log(JSON.stringify({ id, mode:turns.mode, version:view.current.number, preview:view.preview?.request, steps },null,2));
} else throw new Error('Expected a named live phase.');
