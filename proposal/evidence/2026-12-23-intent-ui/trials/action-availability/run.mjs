import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { parseUnique } from '../../../../../code/kernel/parse-unique.mjs';
import { validateContract, validValue } from '../../../../../code/kernel/runtime/contract.mjs';
import { openKernel } from '../../../../../code/kernel/runtime/runtime.mjs';

const evidence = new URL('../../', import.meta.url);
const read = (path, base = evidence) => readFileSync(new URL(path, base), 'utf8');
const json = (path, base = evidence) => JSON.parse(read(path, base).replace(/^\uFEFF/u, ''));
const sha = text => createHash('sha256').update(text).digest('hex');
const original = ['frame','advice','points','expense','tools','shipment','practice','lab'];
const followups = { 'points-r5':'points-r5-live', 'lab-r3':'lab-r3' };

function probeQuery(kernel, query, actor, from, id) {
  const args = Object.fromEntries((query.input ?? []).filter(field => Object.hasOwn(from, field.id))
    .map(field => [field.id, from[field.id]]));
  const unbound = (query.input ?? []).filter(field =>
    !validValue(field, Object.hasOwn(args, field.id) ? args[field.id] : field.default ?? null)).map(field => field.id);
  if (unbound.length) return { args, unbound };
  const result = kernel.query(query.id, actor, args, { id });
  return { args, status:result.status, ...(result.code && {code:result.code}), rows:result.rows?.length };
}

function probeTarget(kernel, contract, op, step) {
  const { actor, input = {} } = step;
  const before = kernel.stateDigest();
  const capInputs = {};
  const submitInputs = {};
  for (const field of op.input) {
    if (!field.required || Object.hasOwn(field, 'default')) capInputs[field.id] = field.default ?? null;
    submitInputs[field.id] = Object.hasOwn(input,field.id) ? input[field.id] : field.default ?? null;
  }
  const id = submitInputs[op.target.by];
  capInputs[op.target.by] = id;
  const cap = kernel.caps(actor).commands.find(command => command.id === op.id);
  const listsId = !!cap?.ids?.includes(id);
  const dependencies = contract.queries.filter(query => query.entity === op.target.entity &&
    query.roles.some(role => actor.roles.includes(role))).map(query => ({ query:query.id,
    projectsId:query.fields.includes('_id'), caps:probeQuery(kernel,query,actor,capInputs,id),
    submit:probeQuery(kernel,query,actor,submitInputs,id) }));
  const requestedIds = !listsId && Number.isSafeInteger(id) ?
    kernel.caps(actor,{ids:[id]}).commands.find(command=>command.id===op.id)?.ids : undefined;
  assert.equal(kernel.stateDigest(), before, 'Capability and query probes changed the scenario state');
  return { id, entity:op.target.entity, by:op.target.by, before, listsCommand:!!cap, listsId,
    capsIds:cap?.ids, availability:cap?.availability, requestedIds, dependencies };
}

export function audit(contract, { now, externDir } = {}) {
  validateContract(contract);
  const commands = new Map(contract.commands.map(op=>[op.id,op]));
  const scenarios = contract.scenarios.map(scenario => {
    using kernel = openKernel(contract,{ now,externDir,scenarioId:scenario.id });
    const steps = scenario.steps.map((step,index) => {
      const { actor,command,query,id,input,expect } = step;
      const before = command && expect.status !== 'ok' ? kernel.stateDigest() : undefined;
      const op = commands.get(command);
      const target = op?.target ? probeTarget(kernel,contract,op,step) : undefined;
      const actual = command ? kernel.command(command,actor,input) : kernel.query(query,actor,input,{id});
      if (target && actual.status==='ok') assert.equal(actual.id,target.id);
      const unchanged = before === undefined ? undefined : before === kernel.stateDigest();
      return { step:index+1, actor, command, query, input, expected:expect, actual, unchanged, target,
        matched:unchanged!==false && isDeepStrictEqual(actual,expect) };
    });
    return { id:scenario.id, steps };
  });
  const all = scenarios.flatMap(scenario=>scenario.steps);
  const targets = all.filter(step=>step.target);
  const successful = targets.filter(step=>step.actual.status==='ok');
  const missing = successful.filter(step=>!step.target.listsId);
  return { testSteps:all.length, matched:all.filter(step=>step.matched).length,
    targetCommands:contract.commands.filter(op=>op.target).map(({id,target})=>({id,...target})),
    targetAttempts:targets.length, successfulTargets:successful.length, missingTargets:missing.length,
    missingCommands:missing.filter(step=>!step.target.listsCommand).length,
    expectedSuccessfulButRejected:targets.filter(step=>step.expected.status==='ok'&&step.actual.status!=='ok').length,
    queries:contract.queries.map(({id,entity,roles,input=[],fields,where,impl})=>({id,entity,roles,input,fields,where,impl})),
    scenarios };
}

function installed(name, archiveName = name) {
  const group = name===archiveName && original.includes(name) ? 'first V1' : 'follow-up V1';
  const dir = `studio/${archiveName}/`;
  const receipt = json(dir+'receipt.json');
  const archive = receipt.requests.find(request=>request.status==='prototype' && request.steps?.some(step=>step.key==='install'));
  if (receipt.currentVersion !== 1 || !archive) {
    return { name,group,status:'no-installed-v1',source:dir+'receipt.json',
      failures:receipt.requests.flatMap(request=>request.failure?[request.failure.code]:[]) };
  }
  const request = `${dir}requests/${archive.requestId}/`;
  const source = request+'snapshot/contract.json';
  if (!existsSync(new URL(source,evidence))) return { name,group,status:'missing-snapshot',source };
  const text = read(source);
  const contract = parseUnique(text);
  const now = archive.steps.find(step=>step.key==='received').at;
  const externNames = new Set([...contract.commands,...contract.queries].flatMap(op=>op.impl?[op.impl.extern]:[]));
  if (!externNames.size) return { name,group,status:'replayed',source,sha256:sha(text),now,...audit(contract,{now}) };

  // This is the installed frame revision. Its raw response is the only archived source of its extern.
  const rawPath = request+'model/808accbd-2f7f-4327-a7ea-d879040792e7/raw/06.txt';
  assert.equal(name,'frame');
  const raw = parseUnique(read(rawPath));
  assert.deepEqual(raw.contract, contract);
  using scratch = mkdtempDisposableSync(join(tmpdir(),'aisep-action-availability-'));
  for (const key of externNames) {
    assert.match(key,/^[a-z0-9_]+$/iu);
    writeFileSync(join(scratch.path,key+'.mjs'),raw.extern[key],{flag:'wx'});
  }
  return { name,group,status:'replayed',source,sha256:sha(text),now,externSource:rawPath,
    ...audit(contract,{now,externDir:scratch.path}) };
}

function controls() {
  const reference = json('contract-time/filtered-action/result.json');
  const source = 'studio/poll-slots-reanswer/requests/e871cbfa-af47-4379-8db9-8ea45947c960/model/8473e0e8-f97e-4b4e-abdc-1b3ee7101e15/raw/02.txt';
  const raw = read(source);
  assert.equal(sha(raw),reference.archived.raw02Sha256);
  const { contract:A, extern } = parseUnique(raw);
  assert.equal(extern, undefined);
  const B = structuredClone(A);
  const { commands,input,changedInputPaths } = reference.changes.B;
  for (const command of B.commands.filter(op=>commands.includes(op.id))) {
    assert.deepEqual(command.input.map(field=>field.id),['slotId']);
    command.input.push(structuredClone(input));
  }
  const replacements = [];
  B.scenarios.forEach((scenario,i)=>{
    const parents = new Set(scenario.steps.filter(step=>step.query==='viewSlots').map(step=>step.input.pollId));
    assert.equal(parents.size,1);
    const [selected] = parents;
    scenario.steps.forEach((step,j)=>{
      if (!commands.includes(step.command)) return;
      assert.equal(Object.hasOwn(step.input,input.id),false);
      step.input[input.id] = selected;
      replacements.push({path:`scenarios[${i}].steps[${j}].input.${input.id}`,selected});
    });
  });
  assert.deepEqual(replacements,changedInputPaths);
  return Object.entries({A,B}).map(([name,contract])=>{
    const result = audit(contract,{now:reference.now});
    const archived = reference.reports[name].scenarios.map(({id,steps})=>({id,steps}));
    const observed = result.scenarios.map(({id,steps})=>({id,steps:steps.map(({expected,actual,matched,unchanged})=>
      ({expected,actual,passed:matched,...(unchanged!==undefined&&{unchanged})}))}));
    return { name,source,sha256:sha(raw),now:reference.now,matchesArchivedSelfTests:isDeepStrictEqual(observed,archived),...result };
  });
}

if (import.meta.main) {
  const cases = [...original.map(name=>[name,name]),...Object.entries(followups)].map(([name,archiveName])=>{
    try { return installed(name,archiveName); }
    catch (error) { return { name,status:'replay-error',error:error.stack }; }
  });
  const reference = controls();
  const result = { finishedAt:new Date().toISOString(),mode:'archived contract scenarios in fresh in-memory SQLite',
    node:process.version,modelCalls:0,browserRuns:0,cases,reference };
  writeFileSync(new URL('result.json',import.meta.url),JSON.stringify(result,null,2)+'\n');
  for (const row of [...cases,...reference]) console.log(row.name,row.status??'control',
    `${row.successfulTargets??'—'} successful targets, ${row.missingTargets??'—'} missing, ${row.matched??'—'}/${row.testSteps??'—'} steps`);
  assert.ok(reference.every(row=>row.matchesArchivedSelfTests));
  assert.equal(reference[1].matched,31);
  assert.ok(reference[1].missingTargets>0,'B must expose a missing successful target');
  assert.ok(cases.every(row=>['replayed','no-installed-v1'].includes(row.status)));
}
