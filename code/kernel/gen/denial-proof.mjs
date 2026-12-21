import { mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { compileContract, validValue } from '../runtime/contract.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { openStorage } from '../runtime/storage.mjs';
import { rowHashes } from '../row-hashes.mjs';
import { replay } from '../runtime/replay.mjs';

// Derive an alternate denial from the public input declaration and independent steps.
// The write set only narrows eligibility by requiring a subsequent read of every affected entity.
// A returned error code by itself is never evidence of the intended reason for rejection.
function denialControl(spec, scenario, index, now) {
  const { command, actor, input = {}, expect } = scenario.steps[index];
  if (!command || expect.ruleId !== command || !['TYPE','GUARD'].includes(expect.code)) return;
  const op = spec.commands.find(c => c.id === command);
  if (!op.roles.some(r => actor.roles.includes(r)) || Object.keys(input).some(k => !op.input.some(f => f.id === k))) return;
  const reads = [];
  for (const step of scenario.steps.slice(index+1)) {
    if (step.command && step.expect.status === 'ok') break;
    if (step.query && step.expect.status === 'ok') reads.push(step);
  }
  const observes = (q, entity) => spec.queries.some(x => x.id === q.query && x.entity === entity);
  const invalid = op.input.filter(f => !validValue(f, Object.hasOwn(input,f.id) ? input[f.id] : f.default ?? null));
  if (op.target) {
    // The same actor already executed this operation on this exact record. The oracle must
    // independently require it hidden from that actor but still present for another reader.
    if (index===0 && !invalid.length && expect.code==='GUARD') return seededTransition(spec,scenario,op,reads,now);
    const prior = scenario.steps[index-1], id = input[op.target.by];
    if (invalid.length || expect.code !== 'GUARD' || prior?.command !== command || prior.expect.status !== 'ok'
      || prior.expect.id !== id || !isDeepStrictEqual(prior.actor,actor) || !isDeepStrictEqual(prior.input,input)) return;
    const same = reads.filter(q => observes(q,op.target.entity) && (q.id === undefined || q.id === id));
    if (!same.some(q => isDeepStrictEqual(q.actor,actor) && !Object.keys(q.input ?? {}).length && !q.expect.rows.length)
      || !same.some(q => q.actor.id !== actor.id && q.expect.rows.some(row => row._id === id))) return;
    return {code:'TARGET', repeatedTarget:id};
  }
  const affected = new Set(op.modifies.map(key => key.split('.')[0]));
  if (!affected.size || ![...affected].every(entity => reads.some(q => observes(q,entity) && isDeepStrictEqual(q.actor,actor)))) return;
  // Only a single declared boundary may explain a TYPE result. Missing fields, wrong primitive
  // types, target visibility and authorization failures cannot stand in for a business condition.
  const typeError = expect.code === 'GUARD';
  if (invalid.length !== (typeError ? 1 : 0)) return;
  const positives = spec.scenarios.flatMap(s => s.steps).filter(step => step.command === command && step.expect.status === 'ok');
  for (const field of typeError ? invalid : op.input) {
    const key = field.id, value = input[key];
    const numeric = field.type === 'integer' && Number.isSafeInteger(value);
    const textLimit = field.type === 'text' && (typeError ? typeof value === 'string' : value === '');
    if (!numeric && !textLimit) continue;
    const sample = positives.find(step => step.input?.[key] !== value && validValue(field,step.input?.[key]));
    if (sample) return {code:typeError ? 'TYPE' : 'GUARD', controlField:key, value:sample.input[key]};
  }
}

// Two independently seeded cases can describe the same transition. Change only one state
// value on the negative row, prove it becomes visible and actionable, then recover the exact
// original row (apart from the revision). No inspection of the generated guard is involved.
function seededTransition(spec, scenario, op, reads, now) {
  const {actor, command, input} = scenario.steps[0];
  const {entity,by} = op.target, id = input[by];
  const row = scenario.initial?.[entity]?.find(r=>r._id===id);
  if (!row || row._createdBy !== actor.id) return;
  const projections = spec.queries.filter(q=>q.entity === entity && q.roles.some(r=>actor.roles.includes(r)));
  if (!projections.length || projections.some(q=>q.limit || q.input?.length || !q.fields.includes('_id'))) return;
  const sameRead = (step,q)=> step?.query===q.id && step.expect.status==='ok' && isDeepStrictEqual(step.actor,actor)
    && (step.id===undefined || step.id===id) && !Object.keys(step.input ?? {}).length;
  if (!projections.every(q=>reads.some(s=>sameRead(s,q) && !s.expect.rows.some(r=>r._id===id)))) return;
  for (const other of spec.scenarios) {
    const sample = other.initial?.[entity]?.find(r=>r._id===id && r._createdBy===actor.id);
    if (!sample || other.id===scenario.id) continue;
    const i = other.steps.findIndex(s=>s.command);
    const action = other.steps[i];
    if (action?.command!==command || action.expect.status!=='ok' || action.expect.id!==id ||
      !isDeepStrictEqual(action.actor,actor) || !isDeepStrictEqual(action.input,input)) continue;
    if (!projections.some(q=>other.steps.slice(0,i).some(s=>sameRead(s,q) && s.expect.rows.some(r=>r._id===id)) &&
      other.steps.slice(i+1).some(s=>sameRead(s,q) && !s.expect.rows.some(r=>r._id===id)))) continue;
    if (!replay(spec,[other],{now}).passed) continue;
    const fields=spec.entities.find(e=>e.id===entity).fields.filter(f=>['boolean','enum'].includes(f.type) && row[f.id]!==sample[f.id]);
    if (fields.length!==1) continue;
    const field=fields[0].id;
    return {code:'TARGET', stateControl:{entity,field,id,source:other.id}, value:sample[field]};
  }
}

// Run in a different file from the original negative probe, including the exact unrelated rows.
function confirmTransition(spec, scenario, control, now, path) {
  const {entity,field,id}=control.stateControl;
  const {actor,command,input}=scenario.steps[0];
  const seed = structuredClone(scenario.initial);
  seed[entity].find(r=>r._id===id)[field] = control.value;
  const store = openStorage(spec,path);
  try {
    seedRows(store,seed);
    const before = store.transaction(store.snapshot);
    // The counterfactual itself must be attainable under the same global constraints.
    const ctx={state:before,actor,now};
    if (!compileContract(spec).invariants.every(rule=>rule.check(ctx))) return false;
    const target=before[entity].find(r=>r._id===id);
    target[field]=scenario.initial[entity].find(r=>r._id===id)[field];
    target._rev++;
    using app=openKernel(spec,{filename:path,now});
    const queries = spec.queries.filter(q=>q.entity===entity && q.roles.some(r=>actor.roles.includes(r)));
    const seen=q=>app.query(q.id,actor,{}, {id}).rows.some(r=>r._id===id);
    if (!queries.some(seen)) return false;
    const success=app.command(command,actor,input);
    if (success.status!=='ok' || success.id!==id || queries.some(seen)) return false;
    return isDeepStrictEqual(store.transaction(store.snapshot),before);
  } finally { store.close(); }
}

function seedRows(store,initial) {
  store.transaction(() => {
    for (const [entity,rows] of Object.entries(initial ?? {})) {
      for (const row of rows) store.write('insert',entity,undefined,row);
    }
  }, {write:true});
  if (!store.validRefs()) throw new Error('Invalid reference');
}


// Reproduce the entire prefix in an isolated trial. Compare every table, including hidden rows.
// Run a one-field positive control with the original actor at the exact pre-rejection state.
function proveDenial(spec, scenario, index, result, control, now) {
  using scratch = mkdtempDisposableSync(join(tmpdir(),'rdl-proof-'));
  const filename = join(scratch.path,'state.sqlite');
  const store = openStorage(spec, filename);
  try {
    seedRows(store,scenario.initial);
  } finally { store.close(); }
  using kernel = openKernel(spec,{filename,now});
  for (const [i,step] of scenario.steps.slice(0,index+1).entries()) {
    const {command, actor, input, query, id} = step;
    const before = step.command && step.expect.status !== 'ok' && rowHashes(filename);
    const actual = command ? kernel.command(command,actor,input) : kernel.query(query,actor,input,{id});
    if (!isDeepStrictEqual(result.steps[i].actual,actual)) return false;
    if (before && !isDeepStrictEqual(before,rowHashes(filename))) return false;
  }
  if (control.stateControl) return confirmTransition(spec,scenario,control,now,join(scratch.path,'positive.sqlite'));
  if (control.repeatedTarget !== undefined) return true;
  const {command,actor,input} = scenario.steps[index];
  return kernel.command(command,actor,{...input,[control.controlField]:control.value}).status === 'ok';
}

export function checkLayers(spec, scenario, result, now) {
  if (spec.commands.some(c => c.impl) || spec.queries.some(q => q.impl)) return;
  const revised = structuredClone(scenario), differences=[];
  for (const [i,{expected,actual,passed,unchanged}] of result.steps.entries()) {
    if (unchanged===false) return;
    if (passed) continue;
    const control = denialControl(spec,scenario,i,now);
    if (!control) return;
    const {code,controlField,repeatedTarget} = control;
    const prediction = {status:code==='TYPE' ? 'invalid' : 'denied',code,ruleId:scenario.steps[i].command};
    if (!isDeepStrictEqual(actual,prediction) || !proveDenial(spec,scenario,i,result,control,now)) return;
    differences.push({scenario:scenario.id,step:i+1,expected,actual,unchanged:true,
      ...(control.stateControl ? {stateControl:control.stateControl} : controlField ? {controlField} : {repeatedTarget})});
    revised.steps[i].expect = prediction;
  }
  // The exported version must itself pass unmodified, strict replay on a fresh in-memory kernel.
  if (replay(spec,[revised],{now}).passed) return {revised,differences};
}
