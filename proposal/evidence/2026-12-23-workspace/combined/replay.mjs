import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempDisposableSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { verifyExpectations } from '../../../../code/kernel/gen/expectation.mjs';

const intent = resolve(import.meta.dirname, '../../2026-12-23-intent-ui');
const lab = join(intent, 'studio/lab-r3/requests/df5b9193-23ff-4f9e-8329-267bd29f7f20');
const timeOnly = join(intent, 'expectation-input/time-only/live');
const oldProduct = resolve(import.meta.dirname, '../product/native/main');
const actorRepair = resolve(import.meta.dirname, '../product/actor-repair-01');
const hash = text => createHash('sha256').update(text).digest('hex');
const read = (dir, path, sha) => {
  const raw = readFileSync(join(dir, path), 'utf8');
  if (sha) assert.equal(hash(raw), sha, path);
  return raw;
};
const json = (dir, path, sha) => JSON.parse(read(dir, path, sha));
const raw = read(lab, 'model/e608044a-b71e-471c-8fd7-d8af8ad7152f/raw/05.txt',
  '90680c7ac628e7be013088f8e720f04a254266725045a90bf2ed2c9ef2a486f2');
const corrected = read(timeOnly, 'raw/01.txt', 'f6a8ba8d9fb8dd47c3e70b2861dbf717ef2a9f5cfae91d537a0c5ac3c045cbd6');
const short = read(intent, 'expectation-input/live-correction/live/raw/01.txt',
  '8aa08e5faa8e2a4880b2c03f3378b1636d4fedcd6ae3d70a8b935fdeca4ea03b');
const baseline = json(lab, 'generation/contract-before-alignment.json',
  '43764de4813ed0db7054f8772d1e05e0ed94b5721a1c7fb615aa92761a39291f');
const snapshot = json(lab, 'snapshot/contract.json', '7f2f809833861712428cb002b28478f0ac287230dfdc18c4aba978b48f88f928');
const signature = json(lab, 'generation/expectation-input.json',
  'b93c430e4bc7a06588f88ab62248b2259bc710154a323bada7bbdf9ba8712eea');
assert.deepEqual(json(timeOnly,'expectation-input.json',
  'b93c430e4bc7a06588f88ab62248b2259bc710154a323bada7bbdf9ba8712eea'),signature);
const [frozenPrompt, frozenData] = json(timeOnly, 'request-body.json',
  '17247c214c1add90de5386bca3a8d9c6b9d8ce84b7be0afab662fa8c5dccc79f').messages;
const {correction:frozenTimeCorrection,...frozenSignature} = JSON.parse(frozenData.content);
assert.deepEqual(frozenSignature,signature);
assert.equal(frozenTimeCorrection.previousOutput,raw);
const fields = frozenTimeCorrection.fields;
const archivedInstruction = frozenPrompt.content.split('\ncorrection.previousOutput')[0];
assert.equal(hash(archivedInstruction),'8a14d33d224edabd8e29154bc93dfe280e078b9161ac00cc474fe482ba5ec566');
assert.equal(hash(frozenPrompt.content),'5d98e788edb6bb2d6d10ce847a8fd7d44e65e993709cf1b6f97a23bfdd10c445');

const prior = JSON.parse(raw);
const timeReply = JSON.parse(corrected);
const times = {};
for (const path of fields) {
  const [,n,i,row,key] = /^\$\.scenarios\[(\d+)\]\.steps\[(\d+)\]\.(?:input|expect\.rows\[(\d+)\])\.(\w+)$/u.exec(path);
  const target = doc => row===undefined ? doc.scenarios[n].steps[i].input : doc.scenarios[n].steps[i].expect.rows[row];
  const before = target(prior)[key];
  const after = target(timeReply)[key];
  assert.match(before,/^\d\d:\d\d$/u,path);
  assert.equal(after.slice(11,16),before,path);
  times[path]=after;
  target(timeReply)[key]=before;
}
assert.deepEqual(timeReply,prior);
assert.equal(new Set(fields).size,56);
assert.equal(fields.filter(path=>path.includes('.input.')).length,30);

// This reader comes from the original Studio plan, where the old explicit
// scenario-default protocol resolved the omission. The patch reply is synthetic.
const authored = json(lab, 'generation/expectations.json', 'b0691c38d2b2250f3f398a0c642d39c31716e396e1b9796361fa05a5df98c7c0');
const actorPath = '$.scenarios[4].steps[4].actor';
const scene = prior.scenarios[4];
const reader = authored.scenarios[4].steps[4].actor.id;
assert.equal(scene.id,'different_instruments');
assert.equal(Object.hasOwn(scene.steps[4],'actor'),false);
assert.equal(scene.steps[3].actor,'b');
assert.equal(scene.steps[5].actor,'b');
assert.equal(reader,'a');
assert.equal(authored.scenarios[4].steps[4].query,scene.steps[4].query);
assert.deepEqual(authored.scenarios[4].steps[4].input,scene.steps[4].input);
const assignments = {[actorPath]:reader};
const patch = JSON.stringify({assignments,times});
const combined = {previousOutput:raw,actorFields:[actorPath],fields};
const initialHash = '95209a67e44bab1079912b4fa61e7e17bbda8e32d411dd912ef33bce701e975c';

async function run(name, {contract=baseline, input=signature, draft=raw, correction, response,
  archived=false, mismatch=false, rejectedPath}={}) {
  using work = mkdtempDisposableSync(join(tmpdir(),'aisep-combined-'));
  const load = path => json(work.path, path+'.json');
  const calls = [];
  const revisions = [];
  const verify = verifyExpectations({dir:work.path,candidate:{contract},sources:input.sources,
    ...(archived && {archivedScenarioActorInstruction:archivedInstruction}),
    ask(stage,prompt,data,retry) {
      assert.equal(stage,'expectation');
      assert.equal(calls.length,retry);
      calls.push(hash(prompt));
      assert.deepEqual(data,retry ? {...input,correction} : input);
      if (!retry) {
        assert.equal(calls[0],archived ? hash(archivedInstruction) : initialHash,name);
        return draft;
      }
      assert.equal(retry,1);
      assert.equal(correction.previousOutput,draft);
      if (archived) assert.equal(prompt,frozenPrompt.content);
      return response;
    },
    revise(failure) {
      assert.equal(mismatch,true,name);
      revisions.push(failure);
      return {error:'OFFLINE_NEGATIVE_CONTROL'};
    },
  });
  const row = {name,sourceReplies:correction ? 2 : 1};
  if (rejectedPath) {
    await assert.rejects(verify,error=>{
      assert.equal(error.code,'EXPECTATION_INVALID',name);
      assert.equal(error.attempts,2);
      assert(error.diagnostics.some(issue=>issue.path===rejectedPath),JSON.stringify(error.diagnostics));
      row.diagnostics=error.diagnostics;
      return true;
    });
    assert.equal(calls.length,2);
    assert.equal(revisions.length,0);
    assert.equal(existsSync(join(work.path,'observations-1.json')),false);
    return {row:{...row,observed:false,code:'EXPECTATION_INVALID'}};
  }
  const {verification} = await verify;
  assert.equal(calls.length,row.sourceReplies);
  assert.equal(revisions.length,Number(mismatch));
  assert.deepEqual(load('expectation-input'),input);
  if (correction) assert.equal(load('expectation-failure-1').previousOutput,draft);
  const has = path => existsSync(join(work.path,path+'.json'));
  const observations = load(has('observations-corrected') ? 'observations-corrected' : 'observations-1');
  const checks = observations.flatMap(scenario=>scenario.steps);
  const artifacts = Object.fromEntries(['expectation-failure-1','expectation-actor-retry','expectations','expectations-corrected',
    'observations-1','observations-corrected','comparison','expectation-sample-corrections'].filter(has).map(key=>[key,load(key)]));
  return {artifacts,observations,row:{...row,scenes:observations.length,passedScenes:verification.passedIds.length,
    steps:checks.length,passedSteps:checks.filter(step=>step.passed).length,revisionRequests:revisions.length,
    promptHashes:calls,disagreements:verification.disagreements}};
}

const report = [];
function record({row}, passedScenes, scenes, passedSteps, steps) {
  assert.deepEqual([row.passedScenes,row.scenes,row.passedSteps,row.steps],[passedScenes,scenes,passedSteps,steps],row.name);
  report.push(row);
}
const labObservations = json(timeOnly,'observations-1.json','c0c0076887e69e9795ec1745033aa34c6bec0542af8dac83ca6913dc6145778d');
const labExpectations = json(timeOnly,'expectations.json','fc26b847c8d80bc6884331dd9ea155dd676bcc1ee4aaf0f0527b0c93482a6065');
for (const [name,contract] of [['before-alignment',baseline],['studio-snapshot',snapshot]]) {
  const result = await run(name,{contract,correction:combined,response:patch});
  assert.deepEqual(result.artifacts.expectations,labExpectations);
  assert.deepEqual(result.observations,labObservations);
  const failure = result.artifacts['expectation-failure-1'];
  assert.deepEqual(failure.diagnostics.filter(issue=>!issue.timeField).map(issue=>issue.path),[actorPath]);
  assert.deepEqual(failure.diagnostics.flatMap(issue=>issue.timeField ?? []),fields);
  assert.deepEqual(result.artifacts['expectation-actor-retry'],{assignments,times,raw:patch});
  record(result,6,6,36,36);
}

const faulty = structuredClone(baseline);
faulty.commands.find(op=>op.id==='bookInstrument').guard[3][1][2].push(['eq',['row','booker'],['actor.id']]);
const negative = await run('blocks-only-the-same-person',{contract:faulty,correction:combined,response:patch,mismatch:true});
const expectedNegative = structuredClone(labObservations);
const conflict = expectedNegative.find(item=>item.id==='cross_person_conflict');
conflict.passed=false;
conflict.steps[2]={actual:{status:'denied',code:'INVARIANT',ruleId:'booking_no_overlap'},passed:false,unchanged:true};
assert.deepEqual(negative.observations,expectedNegative);
assert.deepEqual(negative.row.disagreements.map(item=>[item.scenario,item.step,item.expected.code,item.actual.code]),
  [['cross_person_conflict',3,'GUARD','INVARIANT']]);
record(negative,5,6,35,36);

const explicitActor = '$.scenarios[4].steps[3].actor';
const shortened = JSON.parse(short);
assert.deepEqual([shortened.scenarios.length,shortened.scenarios.flatMap(s=>s.steps).length],[4,36]);
for (const [name,response,rejectedPath] of [
  ['deleted-scenarios',short,'$'],
  ['deleted-scenarios-with-patch',JSON.stringify({assignments,times,scenarios:shortened.scenarios}),'$'],
  ['replaced-explicit-actor',JSON.stringify({assignments:{...assignments,[explicitActor]:'a'},times}),explicitActor],
  ['times-without-reader',JSON.stringify({assignments:{},times}),actorPath],
]) report.push((await run(name,{correction:combined,response,rejectedPath})).row);

const historical = await run('declared-legacy-time-only',{archived:true,correction:frozenTimeCorrection,response:corrected});
assert.deepEqual(historical.artifacts.expectations,labExpectations);
assert.deepEqual(historical.observations,labObservations);
assert.deepEqual(historical.artifacts['expectation-failure-1'],json(timeOnly,'expectation-failure-1.json',
  '7c2fc416088413c2bfd2b074502ef55d6a576b74a762f58755c084dc468aec2c'));
assert.deepEqual(historical.artifacts.comparison,json(timeOnly,'comparison.json',
  '67032ad4a86486b5d85ef4158d559fedd52139386e231db61b66c3e43f28a807'));
record(historical,6,6,36,36);
report.push((await run('declared-legacy-time-only-deleted-scenes',{archived:true,correction:frozenTimeCorrection,
  response:short,rejectedPath:'$.scenarios'})).row);

const expenseOriginal = read(oldProduct,'6f46d9b9-adcd-4dbc-8108-7e0ba7fafc88/raw/02.txt',
  'c710d855c56ac1e02c799851caa4f9f4ec56085faf849d84e0321c51e1aa8d03');
const expense = join(oldProduct,'df0ee945-e730-49dc-bd9d-117db3b90172');
const expenseOptions = {draft:expenseOriginal,input:json(expense,'expectation-input.json'),
  contract:json(expense,'contract-before-alignment.json','a71c01418a4002de580be5cc0c1e43cb6a85a7c655f4cf6d1f793439fd2332e4')};
const expenseArchive = join(actorRepair,'replay-after-02/actor-reply');
const expenseReply = json(expenseArchive,'expectation-actor-retry.json','849bce67bf772141e272b20621d420e1f941bcefbfe26d9392011ddcfe73fadf');
const expenseCorrection = {previousOutput:expenseOriginal,actorFields:Object.keys(expenseReply.assignments)};
assert.equal(expenseCorrection.actorFields.length,8);
const expenseResult = await run('expense-actors-only',{...expenseOptions,correction:expenseCorrection,response:expenseReply.raw});
for (const [key,value] of Object.entries(expenseResult.artifacts)) assert.deepEqual(value,json(expenseArchive,key+'.json'),key);
record(expenseResult,6,6,70,70);
report.push((await run('expense-overwrites-explicit-actor',{...expenseOptions,correction:expenseCorrection,
  response:JSON.stringify({assignments:{...expenseReply.assignments,'$.scenarios[0].steps[4].actor':'c1'}}),
  rejectedPath:'$.scenarios[0].steps[4].actor'})).row);

const expenseLive = join(actorRepair,'native/main/db85017f-f0b7-4cac-aaaf-671f1bd8d3f5');
const expenseLiveResult = await run('expense-native-explicit-actors',{
  draft:read(actorRepair,'native/main/98b4220c-2788-40ea-a928-4321f1303964/raw/02.txt',
    '072ff8bf3b5e24336901cf204681d4d7d6c15fb761bb697819b4c19b64423aab'),
  input:json(expenseLive,'expectation-input.json'),contract:json(expenseLive,'contract.json'),
});
record(expenseLiveResult,4,4,64,64);
assert.deepEqual(expenseLiveResult.artifacts.comparison,json(expenseLive,'comparison.json',
  '9c166fed0d1ada552b7626f26e71379c95607316199a6d17305c5b6577a382a4'));

const history = json(lab,'snapshot/verification.json','99420b0048a2cfd5a6abcba45870b458f2c530c071234b4c1ad9699397738bc3');
assert.deepEqual([history.passed,history.total],[1,6]);
const expectationSource = readFileSync(new URL('../../../../code/kernel/gen/expectation.mjs',import.meta.url),'utf8');
process.stdout.write(JSON.stringify({externalModelCalls:0,expectationSourceSha256:hash(expectationSource),
  rawSha256:hash(raw),timeReplySha256:hash(corrected),
  syntheticPatchSha256:hash(patch),history:{passed:history.passed,total:history.total},
  preservation:{assignments,inputTimes:30,projectedTimes:26,sceneSteps:prior.scenarios.map(scene=>scene.steps.length)},
  cases:report},null,2)+'\n');
