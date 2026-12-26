import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verificationSummary, verifyExpectations } from '../../../../code/kernel/gen/expectation.mjs';
import { replay, testContract } from '../../../../code/kernel/runtime/replay.mjs';

const archive = '../studio/lab-r3/requests/df5b9193-23ff-4f9e-8329-267bd29f7f20/';
const model = 'model/e608044a-b71e-471c-8fd7-d8af8ad7152f/';
const files = {
  raw: `${model}raw/05.txt`,
  usage: `${model}usage.jsonl`,
  signature: 'generation/expectation-input.json',
  strictPlan: 'generation/expectations.json',
  originalContract: 'generation/contract-before-alignment.json',
  revisedContract: 'generation/contract.json',
  snapshot: 'snapshot/verification.json',
};
const url = path => new URL(archive + path, import.meta.url);
const read = path => readFileSync(url(path), 'utf8');
const load = path => JSON.parse(read(path));
const encode = value => JSON.stringify(value, null, 2) + '\n';
const raw = read(files.raw);
const signature = load(files.signature);
const original = JSON.parse(raw);

// Prepare the alternate document using only the authored examples and public
// types, before replaying or reading any of the observed results.
const fixtureDate = '2026-01-02';
const corrected = structuredClone(original);
const edits = [];
function fixTimes(values, fields, path) {
  for (const {id,type} of fields) {
    if (type !== 'time' || !/^\d\d:\d\d$/u.test(values[id])) continue;
    const before = values[id];
    values[id] = `${fixtureDate}T${before}:00.000Z`;
    edits.push({path:`${path}.${id}`,before,after:values[id]});
  }
}
for (const [s,scenario] of corrected.scenarios.entries()) {
  for (const [i,step] of scenario.steps.entries()) {
    const path = `$.scenarios[${s}].steps[${i}]`;
    const operation = step.command ? signature.commands.find(op=>op.id===step.command)
      : signature.queries.find(op=>op.id===step.query);
    if (step.input) fixTimes(step.input, operation.input ?? [], `${path}.input`);
    if (step.expect.rows) {
      const fields = signature.entities.find(e=>e.id===operation.entity).fields;
      for (const [n,row] of step.expect.rows.entries()) fixTimes(row, fields, `${path}.expect.rows[${n}]`);
    }
  }
}
const restored = structuredClone(corrected);
for (const {path,before} of edits) {
  const keys = path.match(/[^.$[\]]+/gu);
  const field = keys.pop();
  keys.reduce((value,key)=>value[key],restored)[field] = before;
}
assert.deepEqual(restored,original);

const candidate = load(files.originalContract);
const revised = load(files.revisedContract);
const snapshot = load(files.snapshot);
const strictPlan = load(files.strictPlan);
const oldUsage = read(files.usage).trim().split(/\r?\n/u).map(line=>JSON.parse(line));
const archivedExpectation = oldUsage.filter(entry=>entry.stage==='expectation' && entry.event==='call');
assert.deepEqual(archivedExpectation.map(({call,retry,output})=>({call,retry,output})),[
  {call:5,retry:0,output:'raw/05.txt'},
]);

function strictReplay(contract, plan) {
  const result = replay(testContract(contract,plan),undefined,{now:plan.now});
  const scenarios = result.scenarios.map(({id,passed,steps})=>({id,passed,steps:steps.length,
    failed:steps.flatMap((step,i)=>step.passed ? [] : [{step:i+1,expected:step.expected.status,
      ...(step.expected.code && {expectedCode:step.expected.code}),actual:step.actual.status,
      ...(step.actual.code && {actualCode:step.actual.code})}]),
  }));
  return {passed:scenarios.filter(s=>s.passed).length,total:scenarios.length,scenarios};
}

async function replayAuthor(root,name,{contract,publicInput,outputs}) {
  const dir = join(root,name);
  mkdirSync(dir);
  const calls = [], revisions = [];
  let outcome, verification;
  try {
    const result = await verifyExpectations({dir,candidate:{contract},sources:publicInput.sources,
      ask:async (stage,_prompt,publicData,retry)=>{
        assert.deepEqual(publicData,publicInput);
        assert.equal(existsSync(join(dir,'observations-1.json')),false);
        calls.push({stage,retry});
        assert.equal(typeof outputs[retry],'string',`Unexpected author call ${name}:${retry}`);
        return outputs[retry];
      },
      revise:async failure=>{
        revisions.push(failure.code);
        return {error:'OFFLINE_NO_CONTRACT_REVISION'};
      },
    });
    assert.equal(result.contract,contract);
    verification = result.verification;
    outcome = {verification:verificationSummary(verification)};
  } catch (error) {
    if (error.code!=='EXPECTATION_INVALID') throw error;
    outcome = {error:error.code,attempts:error.attempts};
  }
  const failurePath = join(dir,'expectation-failure-1.json');
  const rejected = existsSync(failurePath) ? JSON.parse(readFileSync(failurePath,'utf8')) : undefined;
  if (rejected) assert.equal(rejected.previousOutput,outputs[0]);
  return {verification,report:{...outcome,calls,contractRevisionCalls:revisions.length,revisions,
    replayed:existsSync(join(dir,'observations-1.json')),...(rejected && {diagnostics:rejected.diagnostics})}};
}

using temp = mkdtempDisposableSync(fileURLToPath(new URL('run-',import.meta.url)));
const replayLab = (name,retry)=>replayAuthor(temp.path,name,{contract:candidate,publicInput:signature,outputs:[raw,retry]});
const expectedRetry = [{stage:'expectation',retry:0},{stage:'expectation',retry:1}];
const unchanged = await replayLab('unchanged',raw);
assert.equal(unchanged.report.error,'EXPECTATION_INVALID');
assert.equal(unchanged.report.replayed,false);
assert.deepEqual(unchanged.report.calls,expectedRetry);
assert.equal(unchanged.report.contractRevisionCalls,0);
assert.deepEqual(unchanged.report.diagnostics.map(issue=>issue.path).sort(),edits.map(edit=>edit.path).sort());
const fixed = await replayLab('corrected',encode(corrected));
assert.equal(fixed.report.replayed,true);
assert.deepEqual(fixed.report.calls,expectedRetry);
assert.equal(fixed.report.contractRevisionCalls,0);
assert.equal(fixed.report.verification.passed,6);

const archivedOriginal = strictReplay(candidate,strictPlan);
const archivedRevised = strictReplay(revised,strictPlan);
assert.equal(snapshot.passed,1);
assert.equal(snapshot.total,6);
assert.equal(archivedOriginal.passed,snapshot.passed);
assert.equal(archivedRevised.passed,snapshot.passed);

const controls = [
  {id:'points-r5', request:'points-r5-live/requests/28772d21-5002-42e1-93c4-8e5c8b9ab832/',
    model:'9f4f9953-f31e-4b2e-964e-c35795b0cad7', contract:'contract.json', passed:7, total:7, revisions:0},
  {id:'lab-r2', request:'lab-r2/requests/7763cf33-3191-41f8-9148-26ca0e6ab1ae/',
    model:'903263d8-4fcc-4df1-85b8-1a8ee79d7de5', contract:'contract-before-alignment.json', passed:8, total:9, revisions:1},
];
const archivedControls = {};
for (const control of controls) {
  const base = `../studio/${control.request}`;
  const modelBase = `model/${control.model}/`;
  const controlRead = path=>readFileSync(new URL(base+path,import.meta.url),'utf8');
  const entries = controlRead(modelBase+'usage.jsonl').trim().split(/\r?\n/u).map(line=>JSON.parse(line));
  const calls = entries.filter(entry=>entry.stage==='expectation' && entry.event==='call');
  assert.equal(calls.length,1);
  const authoredPath = modelBase+calls[0].output;
  const result = await replayAuthor(temp.path,control.id,{
    publicInput:JSON.parse(controlRead(files.signature)),
    contract:JSON.parse(controlRead(`generation/${control.contract}`)),
    outputs:[controlRead(authoredPath)],
  });
  assert.deepEqual(result.report.calls,[{stage:'expectation',retry:0}]);
  assert.equal(result.report.verification.passed,control.passed);
  assert.equal(result.report.verification.total,control.total);
  assert.equal(result.report.contractRevisionCalls,control.revisions);
  archivedControls[control.id] = {archive:base,authored:authoredPath,...result.report};
}

const report = {
  sources: Object.fromEntries(Object.entries(files).map(([key,path])=>[key,{
    path:archive+path,sha256:createHash('sha256').update(readFileSync(url(path))).digest('hex'),
  }])),
  originalSnapshot: {passed:snapshot.passed,total:snapshot.total,expectationCalls:archivedExpectation.length},
  archiveStrictReplay: {beforeAlignment:archivedOriginal,afterAlignment:archivedRevised},
  unchangedRetry: unchanged.report,
  typeOnlyRetry: {fixtureDate,edits:edits.length,...fixed.report,
    beforeAlignment:strictReplay(candidate,fixed.verification),afterAlignment:strictReplay(revised,fixed.verification)},
  archivedControls,
  newModelCalls: 0,
};
if (process.argv.includes('--write')) {
  writeFileSync(new URL('lab-r3-corrected.json',import.meta.url),encode(corrected));
  writeFileSync(new URL('lab-r3-replay.json',import.meta.url),encode(report));
}
process.stdout.write(encode(report));
