import { isDeepStrictEqual as equal } from 'node:util';
import { compileContract, validValue } from '../runtime/contract.mjs';
import { replay, testContract } from '../runtime/replay.mjs';

const valueOf = (input, field) => Object.hasOwn(input,field.id) ? input[field.id] : field.default ?? null;
const allows = (op, actor) => op.roles.some(role=>actor.roles.includes(role));
const denial = (code, ruleId) => ({status:code==='TYPE' ? 'invalid' : 'denied', code, ruleId});
const explicitDenialCode = /\b(?:TYPE|ROLE|TARGET|GUARD|INVARIANT|ENSURES)\b/u;

export function inputProblems(op,input={}) {
  const fields=op.input ?? [];
  const unknown=Object.keys(input).filter(key=>!fields.some(f=>f.id===key)).map(key=>({key}));
  const invalid=fields.filter(f=>!validValue(f,valueOf(input,f)));
  return [...unknown,...invalid.map(field=>({key:field.id,field}))];
}

function insertionControl({spec,scenario,observed,index}, op, step) {
  const {steps}=scenario;
  const entity=op.effects[0].entity;
  const isControl=i=>steps[i]?.command===step.command && equal(steps[i].actor,step.actor) && observed[i].passed;
  const isRead=(s,i,control)=>s.query && observed[i].passed && equal(s.actor,step.actor) &&
    s.expect.rows?.some(row=>row._id===steps[control].expect.id) && spec.queries.some(q=>q.id===s.query && q.entity===entity);
  const successfulWrite=s=>s.command && s.expect.status==='ok';
  const next=steps.findIndex((s,i)=>i>index && successfulWrite(s));
  if (isControl(next)) {
    const readback=steps.findIndex((s,i)=>i>next && isRead(s,i,next));
    if (readback>=0 && observed.slice(index+1,readback).every(s=>s.passed) &&
        !steps.slice(next+1,readback).some(successfulWrite)) return {control:next,readback};
  }

  // When the good write came first, require the same independently asserted read
  // on both sides of the rejection. The stored record stays in place for both reads.
  const previous=steps.findLastIndex((s,i)=>i<index && successfulWrite(s));
  if (!isControl(previous)) return;
  const before=steps.findLastIndex((s,i)=>i>previous && i<index && isRead(s,i,previous));
  if (before<0) return;
  const prior=steps[before];
  const readback=steps.findIndex((s,i)=>i>index && isRead(s,i,previous) && s.query===prior.query &&
    s.id===prior.id && equal(s.input ?? {},prior.input ?? {}) && equal(s.expect,prior.expect));
  if (readback<0 || steps.slice(previous+1,readback).some(successfulWrite) ||
      observed.slice(index+1,readback).some(s=>!s.passed)) return;
  return {control:previous,before,readback};
}

// The projected bounds come from required guard terms and the public input.
// The independent successful submission and its readback establish a control.
function integerBoundary(context, op, step) {
  const {spec,compiled,scenario,observed,index,environment}=context;
  const {command, input={}, expect}=step;
  if (!equal(expect,denial('TYPE',command)) || op.target || op.impl ||
      op.effects?.length!==1 || op.effects[0].op!=='insert' ||
      !equal(observed[index].actual,denial('GUARD',command)) || observed[index].unchanged!==true) return;
  const bounds=compiled.commands.find(c=>c.id===command).bounds ?? {};
  const fields=op.input.filter(f=>{
    const value=input[f.id], {min,max}=bounds[f.id] ?? {};
    return f.type==='integer' && Number.isSafeInteger(value) && (value<min || value>max);
  });
  if (fields.length!==1) return;
  const coordinates=insertionControl(context,op,step);
  if (!coordinates) return;
  const {control,before,readback}=coordinates;
  const sample=scenario.steps[control];
  const field=fields[0], value=valueOf(sample.input ?? {},field);
  if (!Number.isSafeInteger(value)) return;
  const inputControl={...input,[field.id]:value};
  const probe={...scenario,steps:[...scenario.steps.slice(0,index),{...step,input:inputControl,expect:sample.expect}]};
  const [result]=replay(spec,[probe],environment).scenarios;
  const controlResult=result.steps[index];
  // With a prior insert the counterfactual creates its own id. The already
  // proven id belongs to the original control, and stays in the readback.
  if (before===undefined ? !result.passed :
      controlResult.actual.status!=='ok' || result.steps.slice(0,index).some(s=>!s.passed)) return;
  return {kind:'integerGuard', step:{...step,expect:denial('GUARD',command)},
    proof:{field:field.id,bounds:bounds[field.id],unchanged:true,controlStep:control+1,readbackStep:readback+1,
      ...(before!==undefined && {beforeReadStep:before+1}),controlInput:inputControl,controlResult:controlResult.actual}};
}

function recoverRepeatedOverflow(good, bad) {
  if (!bad.length || bad.length > good.length) return;
  const hasMarker = bad.length > 1 && bad.at(-1) !== good[bad.length - 1];
  const body = hasMarker ? bad.slice(0, -1) : bad;
  if (body.length < Math.ceil(good.length / 2)) return;
  if (body.some((ch, i) => ch !== good[i])) return;
  const maxHeader = Math.min(body.length, Math.floor(good.length / 2));
  for (let h = 0; h <= maxHeader; h++) {
    const tailLen = good.length - h;
    const maxPeriod = Math.floor(tailLen / 2);
    for (let p = 1; p <= maxPeriod; p++) {
      if (body.length < h + p) continue;
      let repeats = true;
      for (let i = p; i < tailLen; i++) {
        if (good[h + i] !== good[h + (i % p)]) { repeats = false; break; }
      }
      if (repeats) return good.join('') + (hasMarker ? bad.at(-1) : good[h]);
    }
  }
}

// Recover a miscounted repeated-text literal from an authored length pair.
// Works across expanded reads, multi-chunk drops, uniform repeats, and targeted updates.
function textBoundary({spec,scenario,index}, op, step) {
  const {command,actor,input={},expect}=step, {steps}=scenario;
  const effect = op.effects?.length === 1 && ['insert','update'].includes(op.effects[0].op) ? op.effects[0] : undefined;
  if (!equal(expect,denial('TYPE',command)) || op.impl || !effect) return;
  const successfulWrite = s => s?.command && s.expect?.status === 'ok';
  const controlIndex = steps.findLastIndex((s, i) => i < index && successfulWrite(s));
  if (controlIndex < 0) return;
  const control = steps[controlIndex];
  if (control.command !== command || !equal(control.actor, actor)) return;

  const field=op.input.find(f=>f.type==='text' && Number.isSafeInteger(f.maxLength) &&
    typeof input[f.id]==='string' && typeof control.input?.[f.id]==='string' &&
    input[f.id]!==control.input[f.id] && equal({...input,[f.id]:control.input[f.id]},control.input));
  if (!field) return;
  const {id,maxLength}=field;
  const value=control.input[id];
  const good=[...value], bad=[...input[id]];
  if (good.length!==maxLength) return;

  const isEntityQuery = s => s?.query && equal(s.actor, actor) &&
    spec.queries.some(q => q.id === s.query && q.entity === effect.entity);
  const nextWrite = steps.findIndex((s, i) => i > index && successfulWrite(s));
  const afterLimit = nextWrite < 0 ? steps.length : nextWrite;
  let beforeIndex = -1, afterIndex = -1;
  for (let i = index - 1; i > controlIndex; i--) {
    const before = steps[i];
    if (!isEntityQuery(before) || !before.expect.rows?.some(row => row._id === control.expect.id && row[id] === value)) continue;
    const match = steps.findIndex((s, j) => j > index && j < afterLimit && equal(s, before));
    if (match >= 0) { beforeIndex = i; afterIndex = match; break; }
  }
  if (beforeIndex < 0) return;

  const recovered = recoverRepeatedOverflow(good, bad);
  if (!recovered) return;
  return {kind:'textLengthSample',step:{...step,input:{...input,[id]:recovered}},
    proof:{field:id,maxLength,originalLength:bad.length,correctedLength:maxLength+1,
      controlStep:controlIndex+1,beforeReadStep:beforeIndex+1,readbackStep:afterIndex+1}};
}

// Optional null is valid at the input layer. It can still fail in a business
// rule or at storage. Only ask about a TYPE sample that succeeded and has a
// paired, one-field violation of the public input in the same negative flow.
function nullableSample({scenario,observed,index}, op, step) {
  const {command, actor, input={}, expect}=step;
  if (op.impl || op.target || !equal(expect,denial('TYPE',command)) ||
      observed[index].actual.status!=='ok' || observed[index].unchanged!==false) return;
  const nullable=op.input.filter(f=>!f.type.startsWith('ref(') && input[f.id]===null);
  const control=scenario.steps[index-1];
  if (nullable.length!==1 || control?.command!==command || !equal(control.actor,actor) ||
      !equal(control.expect,expect) || observed[index-1].unchanged!==true || !observed[index-1].passed) return;
  const field=nullable[0], {id}=field;
  const problems=inputProblems(op,control.input);
  if (problems.length!==1 || problems[0].key!==id || !equal({...control.input,[id]:null},input)) return;
  return {field,controlType:typeof control.input[id],controlStep:index};
}

// A retry supplies only a replacement scalar. The old call, identity,
// rejection, source and readback never enter the model's edit surface.
function typeEdits(reply, pending) {
  if (!reply || Object.keys(reply).length!==1 || !Array.isArray(reply.fixes)) return new Map();
  const edits=new Map();
  for (const fix of reply.fixes) {
    if (!fix || Object.keys(fix).length!==4 || !Object.hasOwn(fix,'value')) return new Map();
    const probe=pending.find(p=>p.scenario===fix.scenario && p.step===fix.step && p.field===fix.field);
    if (!probe || edits.has(probe)) return new Map();
    const {value}=fix;
    if (!(typeof value==='string' || typeof value==='boolean' || Number.isSafeInteger(value)) ||
        typeof value===probe.controlType || validValue(probe.declaration,value)) return new Map();
    edits.set(probe,value);
  }
  return edits;
}

export async function correctSamples(candidate,plan,observations,correctTypes) {
  const {contract,externDir}=candidate;
  const spec=testContract(contract,plan), environment={now:plan.now,externDir};
  const compiled=compileContract(spec), pending=[], proposals=[];
  for (const [n,scenario] of spec.scenarios.entries()) {
    const observed=observations[n].steps;
    if (!observed || observations[n].passed) continue;
    const declaredCodes=plan.scenarios[n].sources.some(id=>explicitDenialCode.test(plan.sources.find(s=>s.id===id)?.text));
    if (declaredCodes) continue;
    for (const [index,step] of scenario.steps.entries()) {
      if (observed[index].passed || !step.command) continue;
      const operation=spec.commands.find(op=>op.id===step.command);
      if (!operation || inputProblems(operation,step.input).length) continue;
      const context={spec,compiled,scenario,observed,index,environment};
      if (!allows(operation,step.actor)) continue;
      const edit=textBoundary(context,operation,step) ?? integerBoundary(context,operation,step);
      if (edit) proposals.push({n,index,...edit});
      const sample=nullableSample(context,operation,step);
      if (sample) pending.push({scenario:scenario.id,step:index+1,field:sample.field.id,
        declaration:sample.field,controlStep:sample.controlStep,controlType:sample.controlType,n,index});
    }
  }
  if (pending.length && correctTypes) {
    const reply=await correctTypes(pending.map(({n,index,...probe})=>probe));
    for (const [probe,value] of typeEdits(reply,pending)) {
      const {n,index,field,controlStep}=probe, step=spec.scenarios[n].steps[index];
      proposals.push({n,index,kind:'nullableTypeSample',step:{...step,input:{...step.input,[field]:value}},
        proof:{field,controlStep}});
    }
  }

  const checks=[], accepted=new Set();
  const scenarios=plan.scenarios.map((scenario,n)=>{
    const edits=proposals.filter(edit=>edit.n===n);
    if (!edits.length) return scenario;
    const steps=[...scenario.steps];
    for (const edit of edits) steps[edit.index]=edit.step;
    const [report]=replay(spec,[{...spec.scenarios[n],steps}],environment).scenarios;
    if (!report.passed) return scenario;
    for (const {index,kind,step,proof} of edits) {
      accepted.add(`${n}:${index}`);
      checks.push({scenario:scenario.id,sources:scenario.sources,step:index+1,kind,
        original:scenario.steps[index],observation:observations[n].steps[index],corrected:step,
        verified:report.steps[index],proof});
    }
    return {...scenario,steps};
  });
  const unresolved=pending.filter(({n,index})=>!accepted.has(`${n}:${index}`))
    .map(({n,index,controlType,...probe})=>probe);
  for (const {n,index,kind,proof} of proposals) if (kind==='textLengthSample' && !accepted.has(`${n}:${index}`)) {
    unresolved.push({scenario:plan.scenarios[n].id,step:index+1,kind,...proof});
  }
  return {plan:{...plan,scenarios},checks,unresolved};
}
