import {peerObservation} from '../../../core/rdl-v2/peer-observation.mjs';
import {visibilityFacts} from '../../../core/rdl-v2/visibility.mjs';
import {compileTrialContract} from '../../../core/rdl-v2/contract.mjs';
import {trialBackend,loadTrialSession,saveTrialSession,withTrialTransaction} from '../../../core/rdl-v2/storage.mjs';
import {executeContract,projectCapabilities} from '../../../core/rdl-v2/runtime.mjs';
import {denialLabels,reviewHint} from '../drafting/denial-messages.mjs';
import {clockInput,localBusinessDate,clientInputs} from '../../calendar.mjs';
import {calendarGates,dateControl} from './calendar-gates.mjs';
import {listBusinessVersions} from './business-versions.mjs';
import {checkBusinessRules,currentAmountChecks} from './business-checks.mjs';
import {randomUUID} from 'node:crypto';
import {serviceOrderNumber,businessDay} from '../orders.mjs';
import {custodyRegistration} from '../custody.mjs';
import {calculationFacts} from './native-rule-labels.mjs';
import {planLinkedRecords,projectLinkedRecords,projectLinkedDetail} from './linked-records.mjs';
import {amountColumn,amountUnits} from '../activity.mjs';
import {measureSeries} from '../../../../ui/shared/activity-data.js';
import {measureIntent} from '../../../core/activity-constraints.mjs';
import {activityFor,calendarDate,processDisplay,selectedKey} from './process-fields.mjs';
import {processExampleKind,runProcessChecks,sampleAvailability} from './process-examples.mjs';
import fs from 'node:fs';
import {installedPractices} from './installed-practices.mjs';
import {practiceDisplay,probeStockRetry} from '../../../knowledge/practices.mjs';
import path from 'node:path';

import {nowIso, writeJsonAtomic} from '../../../store.mjs';
import {canonicalHash, computeImplementationHash} from '../../identity.mjs';
import {compileRequirementSpecification} from '../../specification.mjs';
import {evaluateExpressionV2} from '../../value-language-v2.mjs';
import {requirementSymbols} from '../../model.mjs';
import {directTextLimits} from '../../text-limits.mjs';
import {registerOperationInput} from '../register.mjs';
import {effectiveRegister} from '../register-business.mjs';
import {flowPeople} from '../flow.mjs';
import {compareTrialAction} from './preview-comparison.mjs';
import {previewIdentity,planTrialPeople,permitsTrialRole,trialOperation,checkTrialFlows} from './trial-flow.mjs';
import {buildCandidates} from '../materialize.mjs';
import {buildInitialState, candidateSpecification} from '../projectors.mjs';
import {listSpaceSnapshots, readSpaceRecord, readSpaceSnapshot, spaceDir} from '../space-store.mjs';
import {workingIdentity} from './governance.mjs';
import {chooseWorkingCandidate} from './projection.mjs';
import {executeQueryWithRecordRules} from './record-rules.mjs';
import {bindTrialCommandInput, describeTrialStateInputs, readTrialContext, resolveTrialPersona} from './trial-context.mjs';
import {planRecordBoard,projectRecordBoard,originalReceipt} from './record-board.mjs';
import {presentationReference} from './release-workbench.mjs';
import {projectMatrix} from '../matrix.mjs';
import {sheetValues,checkWorksheetState} from '../worksheet.mjs';
import {applyCollectionRows} from '../../../../ui/shared/collection-batch.js';
import {recordExtensions,withRepeatFacts} from '../../../core/record-extensions.mjs';
import {optionalColumnInputs,rowsId as collectionRowsId} from '../../../core/collection-columns.mjs';

const schema = 'aisep-prototype-trial-session/1';
const trialRuntimeHash = computeImplementationHash();
const idPattern = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/;
function fail(status, code, message, extra = {}) {
  return Object.assign(new Error(message), {status, code}, extra);
}
function read(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}
const fileFor = (projectDir, kind, key) => path.join(spaceDir(projectDir), kind, `${canonicalHash(key)}.json`);

function readLegacyTrial(projectDir, comparison, side, workingHash) {
  const directory = path.join(spaceDir(projectDir), 'prototype-trials');
  let names;
  try { names = fs.readdirSync(directory); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  let latest = null;
  for (const name of names.filter(name => /^[a-f0-9]{64}\.json$/u.test(name)).sort()) {
    const record = read(path.join(directory, name));
    if (record?.schema === schema && `${canonicalHash([comparison, side, record.version, workingHash])}.json` === name &&
        (!latest || record.revision > latest.revision)) latest = record;
  }
  return latest;
}

function carryCompatibleValue(previous, current, value, blankColumns) {
  if (canonicalHash(previous) === canonicalHash(current)) return structuredClone(value);
  if (value === null && current.nullable) return null;
  const a = previous.valueType, b = current.valueType;
  if (previous.nullable !== current.nullable || previous.nonEmpty !== current.nonEmpty || a.kind !== b.kind) throw new Error('field type changed');
  if (a.kind === 'list') {
    return value.map(row => carryCompatibleValue({valueType: a.elementType}, {valueType: b.elementType}, row, blankColumns));
  }
  if (a.kind === 'record') {
    if (a.fields.some(field => !b.fields.some(other => other.id === field.id))) throw new Error('existing record field removed');
    return Object.fromEntries(b.fields.map(field => {
      const prior = a.fields.find(item => item.id === field.id);
      if (prior) return [field.id, carryCompatibleValue(prior, field, value[field.id])];
      if (blankColumns?.has(field.id) && field.valueType.kind === 'text' && !field.nonEmpty) return [field.id, ''];
      if (!field.nullable) throw new Error('new record field requires a value');
      return [field.id, null];
    }));
  }
  throw new Error('scalar type changed');
}

export function readPrototypeComparison(projectDir, id) {
  return read(fileFor(projectDir, 'comparisons', id));
}

export function savePrototypeComparison(projectDir, id, before, after, display) {
  if (typeof id !== 'string' || !idPattern.test(id)) throw fail(400, 'TRIAL_COMPARISON_INVALID', "Invalid comparison ID.");
  const file = fileFor(projectDir, 'comparisons', id);
  const prior = read(file);
  if (prior) {
    if (workingIdentity(prior.old).hash === workingIdentity(before).hash && workingIdentity(prior.new).hash === workingIdentity(after).hash) return;
    throw fail(409, 'TRIAL_COMPARISON_EXISTS', "This comparison is already pinned to different versions.");
  }
  writeJsonAtomic(file, {id, old: before, new: after,...(display?{display}:{})});
}

function trialFile(projectDir, space, comparison, side) {
  const {revision, hash} = workingIdentity(space);
  const key = comparison ? [comparison, side, hash] : [comparison, side, revision, hash];
  return fileFor(projectDir, 'prototype-trials', key);
}

function savedTrial(projectDir, space, comparison, side) {
  const {hash} = workingIdentity(space);
  const file=trialFile(projectDir,space,comparison,side);
  const scoped = loadTrialSession(projectDir,file) ?? read(file);
  if (scoped) return scoped;
  const previous = read(fileFor(projectDir, 'prototype-trials', [comparison, side, hash]));
  return previous ?? readLegacyTrial(projectDir, comparison, side, hash);
}

function instantiateTrial(projectDir, space, comparison, side, saved, {extendSpecification,externs} = {}) {
  const candidate = chooseWorkingCandidate(buildCandidates(space, {implementationHash: trialRuntimeHash}), space);
  if (!candidate) throw fail(409, 'TRIAL_SPEC_INVALID', "This version cannot instantiate a validated specification.");
  const base = candidateSpecification(candidate);
  const specification = extendSpecification ? {...base.specification, ...extendSpecification(space, candidate),
    model: base.specification.model, queryModule: base.specification.queryModule} : base.specification;
  const specIdentity = extendSpecification
    ? compileRequirementSpecification(specification, {implementationHash: base.specIdentity.implementationHash}).identity
    : base.specIdentity;
  if (!specIdentity) throw fail(422, 'TRIAL_SPEC_INVALID', "The trial specification's scenarios or presentation bindings failed validation.");
  const version = specIdentity.specHash;
  const initial = buildInitialState(space, candidate, space.trajectories[0] ?? null);
  const roles = candidate.model.roles.map(({id, name}) => ({id, name}));
  const roleId = candidate.model.actions[0]?.allowedRoles[0] ?? roles[0]?.id ?? null;
  // 模拟主体上下文：只有服务端安装过、且与当前工作身份 / 候选一致时才启用 persona 模式。
  const context = readTrialContext(projectDir, {working: workingIdentity(space), candidate});
  const record = saved ? {...saved, version, ...(saved.version !== version ? {last: null} : {})} :
    {schema, version, revision: 0, roleId, world: initial, history: [], submissions: {}, inputs: {}, last: null};
  // 上下文 / 角色集合变化后不静默继承旧主体会话：清空主体依赖的活动结果，保留世界数据。
  if (context && saved && saved.contextHash && saved.contextHash !== context.hash) {
    record.personaId = null;
    record.history = [];
    record.inputs = {};
    record.inputOwners = {};
    record.inputRoles = {};
    record.last = null;
  }
  if (context) {
    record.contextHash = context.hash;
    if (record.personaId && !resolveTrialPersona(context, record.personaId)) record.personaId = null;
    record.personaId ??= context.personas[0]?.personaId ?? null;
  }
  const linked=trialBackend(projectDir)==='rdl-v2';
  const people=context ? {plans:[],participants:[]} : planTrialPeople(space,candidate,{compact:linked,prior:saved});
  if(people.participants.length){
    record.participant??=1;
    if(record.participant!==1 && !people.participants.some(p=>p.roleId===record.roleId && p.number===record.participant))
      throw fail(409,'TRIAL_ROLE_STALE','The current trial participant is unavailable.');
    // Migrate only forms with a known owner. Legacy unassigned forms stay private.
    if(!record.forms){
      record.forms={};
      for(const [id,values] of Object.entries(record.inputs))if(Object.hasOwn(record.inputRoles??{},id)){
        const key=JSON.stringify([record.inputRoles[id],1]);
        record.forms[key]={...record.forms[key],[id]:values};
      }
    }
  }
  const resolved={...people,file: trialFile(projectDir, space, comparison, side), saved, space, practices:installedPractices(projectDir,space,{legacy:true}), initial, candidate, specification, specIdentity, record, roles, initialRoleId: roleId, context};
  if(linked)resolved.ir=compileTrialContract(resolved,externs);
  return resolved;
}

function resolve(projectDir, {comparison = null, side = null} = {}, options = {}, {resetFor = null} = {}) {
  if (comparison !== null && (!idPattern.test(comparison) || !['old', 'new'].includes(side))) {
    throw fail(400, 'TRIAL_COMPARISON_INVALID', "Select the old or new version of the comparison.");
  }
  if (!comparison) side = null;
  const pair = comparison ? readPrototypeComparison(projectDir, comparison) : null;
  const space = comparison ? pair?.[side] : readSpaceRecord(projectDir)?.space;
  if (!space) throw fail(404, 'TRIAL_SPACE_MISSING', "No version is currently available for trial.");
  const working = resetFor ? workingIdentity(space) : null;
  if (resetFor && (comparison || resetFor.revision !== working.revision || resetFor.hash !== working.hash)) {
    throw fail(409, 'TRIAL_STALE', 'The working version changed. Refresh before starting a trial.');
  }
  const saved = savedTrial(projectDir, space, comparison, side);
  const current = instantiateTrial(projectDir, space, comparison, side, saved, options);
  attachOutcomeBaseline(projectDir,current,side==='new'?pair?.old:null);
  if (side==='new'&&pair?.display) current.comparisonDisplay=pair.display;
  if (comparison || saved) return current;
  // Only working revisions inherit from one another. Comparison runs live under their own keys.
  for (const revision of listSpaceSnapshots(projectDir).reverse()) {
    if (revision >= space.revision || revision < (options.minWorkingRevision ?? 0)) continue;
    const earlier = readSpaceSnapshot(projectDir, revision)?.space;
    if (!earlier) continue;
    const prior = savedTrial(projectDir, earlier, null, null);
    if (!prior) continue;
    const previous = instantiateTrial(projectDir, earlier, null, null, prior, options);
    try {
      return {...current, saved: prior, record: carryThroughSnapshots(projectDir,previous,current,options)};
    } catch (error) {
      if (error?.code !== 'TRIAL_CONTINUATION_INCOMPATIBLE') throw error;
      if (resetFor) return {...current, freshReset: true};
      throw Object.assign(error, {trialReset: {working: workingIdentity(space), version: current.record.version, revision: current.record.revision}});
    }
  }
  return current;
}

// A user can adopt several changes without writing a trial row between
// them. Replay the actual intermediate declarations in memory. A later
// conditional default (such as teacher publication) cannot supply the old
// value of a field first added by an earlier revision (pending review).
function carryThroughSnapshots(projectDir,previous,current,options){
  const workspace='space.llm.workspace';
  if(previous.space.id!==workspace||current.space.id!==workspace||current.space.revision<=previous.space.revision+1)return carryTrial(previous,current);
  let prior=previous;
  for(let revision=previous.space.revision+1;revision<current.space.revision;revision++){
    const step=readSpaceSnapshot(projectDir,revision)?.space;
    if(step?.id!==workspace)return carryTrial(previous,current);
    if(canonicalHash(step.base.model.entities)===canonicalHash(prior.space.base.model.entities))continue;
    const next=instantiateTrial(projectDir,step,null,null,null,options);
    next.record=carryTrial(prior,next);prior=next;
  }
  return carryTrial(prior,current);
}

function optionalRegisterColumns(next){
  const plan=next.space.presentation?.surface;
  if(next.space.id!=='space.llm.interaction'||plan?.kind!=='register')return null;
  const extra=new Set();
  for(const f of plan.fields.filter(f=>f.optional&&f.type==='text')){
    const actions=next.candidate.model.actions.filter(a=>['action.interaction.create','action.interaction.edit'].includes(a.id));
    const inputs=actions.map(a=>a.inputFields.find(v=>v.id===a.id.split('.').at(-1)+'.'+f.key));
    if(inputs.length&&inputs.every(input=>input?.valueType.kind==='text'&&!input.nonEmpty&&input.name===f.label&&
      input.sourceRefs?.some(id=>/^source\.evolution\.surface-[a-f0-9]{24}$/u.test(id)&&next.space.sources.some(s=>s.id===id&&s.kind==='feedback'&&s.text.includes(f.label)))))extra.add(f.key);
  }
  return extra;
}
// Empty forms and role switches do not constitute business records. Never
// infer emptiness from a single role's (potentially filtered) query.
const unchangedWorld=resolved=>canonicalHash(resolved.record.world)===canonicalHash(resolved.initial);
export function emptyPrototypeWorld(dir,expected){
  const old=resolve(dir);
  return unchangedWorld(old)&&canonicalHash(old.record.world)===expected;
}
function carryTrial(previous, next) {
  if(next.space.events.some(e=>e.kind==='space-evolution-adopted'&&e.candidateId?.startsWith('reframe-')&&e.atRevision>=previous.space.revision)){
    if(!unchangedWorld(previous))throw fail(422,'TRIAL_CONTINUATION_INCOMPATIBLE','This earlier trial contains business records.');
    return {...next.record,revision:previous.record.revision+1};
  }
  const beforeMeasure=previous.space.presentation?.activity?.measure,afterMeasure=next.space.presentation?.activity?.measure;
  if(beforeMeasure&&afterMeasure&&previous.record.world['field.collection.rows']?.length&&
    ((beforeMeasure.precision??0)!==(afterMeasure.precision??0)||canonicalHash(beforeMeasure.unit)!==canonicalHash(afterMeasure.unit))){
    throw fail(422,'TRIAL_CONTINUATION_INCOMPATIBLE','Existing measurements need an explicit unit or precision conversion.');
  }
  const oldFields = new Map(previous.candidate.model.entities.flatMap(entity => entity.fields).map(field => [field.id, field]));
  const newFields = new Map(next.candidate.model.entities.flatMap(entity => entity.fields).map(field => [field.id, field]));
  const roleId = previous.record.roleId;
  if (roleId && !next.roles.some(role => role.id === roleId)) throw fail(422, 'TRIAL_CONTINUATION_INCOMPATIBLE', "The existing trial role cannot be used in the new slice.");
  // Existing mutable state comes from the current session; only genuinely new fields use the candidate defaults.
  const world = {...next.initial};
  const extensions=recordExtensions(previous.candidate.model,next.candidate.model);
  const fees=historicalCharges(previous.candidate.model,next.candidate.model);
  const activityEvolution=previous.space.id==='space.llm.activity'&&next.space.id==='space.llm.activity';
  for (const [id, field] of oldFields) {
    try {
      const target = newFields.get(id);
      if (activityEvolution && !target && ['field.activity.minutes','field.activity.enabled','field.activity.goal','field.activity.quick'].includes(id)) {
        delete world[id];
        continue;
      }
      if (!target || !Object.hasOwn(previous.record.world, id)) throw new Error('missing field');
      if (activityEvolution && ['field.activity.minutes','field.activity.goal','field.activity.quick'].includes(id) && next.initial[id] !== previous.initial[id]) {
        world[id] = next.initial[id];
        continue;
      }
      const declaration = ({valueType, nullable, nonEmpty}) => ({valueType, nullable, nonEmpty});
      const blankColumns = id === collectionRowsId && previous.space.id === 'space.llm.collection'
        ? optionalColumnInputs(next.space, next.candidate) : (id==='field.interaction.rows'||id==='field.interaction.changes'&&next.space.presentation?.surface?.history)?optionalRegisterColumns(next):null;
      const extension=extensions.find(entry=>entry.store===id);
      if(extension){
        world[id]=previous.record.world[id].map(row=>({...row,...extension.defaults}));
      }else if(fees.has(id)){
        world[id]=previous.record.world[id].map(row=>({...row,appliedBaseFee:fees.get(id)}));
      }else world[id] = carryCompatibleValue(declaration(field), declaration(target), previous.record.world[id], blankColumns);
    } catch {
      throw fail(422, 'TRIAL_CONTINUATION_INCOMPATIBLE', `Existing trial field "${field.name}" has an incompatible type or reference in the new version.`);
    }
  }
  const values = Object.fromEntries(Object.entries(world).map(([id, value]) => [id, value === null ? {kind: 'null'} : {kind: 'known', value}]));
  const context = {symbols: requirementSymbols(next.candidate.model), values, actor: {roles: roleId ? [roleId] : []}};
  for (const field of newFields.values()) {
    const result = evaluateExpressionV2({op: 'field', id: field.id}, context);
    if (result.kind === 'blocked' || result.value?.kind === 'missing') throw fail(422, 'TRIAL_CONTINUATION_INCOMPATIBLE', `The trial value for field "${field.name}" cannot be preserved.`);
  }
  for (const constraint of next.candidate.model.constraints) {
    const evaluated = constraint.condition && evaluateExpressionV2(constraint.condition, context);
    if (evaluated?.value?.kind !== 'known' || evaluated.value.value !== true) {
      throw fail(422, 'TRIAL_CONTINUATION_INCOMPATIBLE', `Existing trial data does not satisfy "${constraint.text}". Resolve the current trial data first.`);
    }
  }
  const distance = Math.max(1, next.space.revision - previous.space.revision);
  const carried = {...previous.record, version: next.record.version, revision: previous.record.revision + distance,
    world, last: null, continuedFrom: previous.record.continuedFrom ??
      {working: workingIdentity(previous.space), version: previous.record.version, revision: previous.record.revision}};
  // Preparing the local draft may add capability declarations. Preserve the
  // actor's submission receipt only across this one server-owned projection,
  // with identical linked operations, checks, actors and sources. Keep the
  // historical revision intact and never reuse its review or approval state.
  delete carried.sameRulesRevision;
  const event=next.space.events.at(-1);
  if(previous.ir&&next.ir&&next.space.revision===previous.space.revision+1&&
     event?.kind==='space_capabilities_projected'&&event.acceptedBy==='server'&&event.atRevision===previous.space.revision&&
     canonicalHash({...previous.ir,spec:next.ir.spec})===canonicalHash(next.ir)){
    carried.sameRulesRevision=previous.space.revision;
  }
  // 延续时重新解析主体：上下文变化（工作版 / 候选 / 角色集合）后不静默继承失效权限。
  if (next.context) {
    carried.contextHash = next.context.hash;
    if (!resolveTrialPersona(next.context, carried.personaId)) carried.personaId = next.context.personas[0]?.personaId ?? null;
  } else {
    delete carried.personaId;
    delete carried.contextHash;
  }
  if(next.participants.length){
    if((carried.participant??1)>1 && !next.participants.some(p=>p.roleId===roleId && p.number===carried.participant))
      throw fail(422,'TRIAL_CONTINUATION_INCOMPATIBLE','The selected trial participant is missing from this version.');
    carried.participant??=1;
    carried.forms??={};
  }else if(previous.participants.length){
    delete carried.participant;delete carried.forms;
    carried.inputs={};
  }
  return carried;
}

// Bind a change to its actual predecessor, never to user-entered trial rows.
// Reading a receipt needs only the frozen predecessor identity, not a replay.
function attachOutcomeBaseline(dir,next,preview){
  if(next.space.id!=='space.llm.rules')return;
  const source=next.space.sources.findLast(s=>s.kind==='feedback');
  if(!source)return;
  const event=next.space.events.findLast(e=>e.kind==='space-evolution-adopted'&&source.id==='source.evolution.'+e.candidateId);
  const old=preview&&!preview.sources.some(s=>s.id===source.id)?preview:null;
  const key=old?workingIdentity(old):event?.expectedWorking;
  if(!key)return;
  next.outcomeBaseline={key,
    load(){
      const space=old??readSpaceSnapshot(dir,key.revision)?.space;
      if(!space||workingIdentity(space).hash!==key.hash)return null;
      return instantiateTrial(dir,space,null,null,null);
    },
    carry(previous,world){return carryTrial({...previous,record:{...previous.record,world}},next).world;}
  };
}

// Comparison sessions get their own native state. Rehearsals and user input
// in a preview never become the source of the next working revision.
export function forkWorkingTrial(projectDir,id,nextSpace,display,transactionAction){
  const old=resolve(projectDir),next=instantiateTrial(projectDir,nextSpace,id,'new',null);
  const flow=old.space.presentation?.surface?.kind==='flow'&&next.space.presentation?.surface?.kind==='flow';
  const activity=old.space.id==='space.llm.activity'&&next.space.id==='space.llm.activity';
  const rules=old.space.id==='space.llm.rules'&&next.space.id==='space.llm.rules';
  const transaction=transactionAction&&old.space.id===next.space.id&&nextSpace.base.model.actions.some(a=>a.id===transactionAction&&a.effects.some(e=>e.value?.right?.items?.[0]?.fields?.appliedBaseFee));
  const expanded=old.space.id===next.space.id&&recordExtensions(old.candidate.model,next.candidate.model).length>0;
  if(old.context||next.context||(!flow&&!activity&&!rules&&!transaction&&!expanded&&old.space.id!=='space.llm.workspace'))throw fail(409,'TRIAL_CONTEXT_INVALID','Use the full review for this version.');
  next.record=carryTrial(old,next);
  attachOutcomeBaseline(projectDir,next,old.space);
  const result=checkTrialFlows(next);
  if(result.status!=='passed')throw fail(422,'TRIAL_CHECK_FAILED','The proposed rule did not pass the trial. Your current records are unchanged.');
  if(display)next.comparisonDisplay=display;
  savePrototypeComparison(projectDir,id,old.space,nextSpace,display);
  if(rules){
    // The old side is a separate trial too. Start from the same work in
    // progress, not the empty specification or another person's form state.
    const {roleId,participant,world,version}=old.record;
    saveTrialSession(projectDir,trialFile(projectDir,old.space,id,'old'),{
      schema,version,roleId,...(participant?{participant}:{}),world,
      revision:0,history:[],submissions:{},inputs:{},last:null,
    });
  }
  saveTrialSession(projectDir,next.file,next.record);
  const business=checkBusinessRules(next,trialOperation,{directory:projectDir,save:true});
  return {trial:view(next,projectDir),checks:{status:result.status,count:result.scenarios.length,
    ...(business?{businessStatus:business.status}:{})}};
}

export function continueWorkingPrototypeTrial(projectDir, nextSpace) {
  const previous = resolve(projectDir);
  if (!previous.saved) return null;
  const next = instantiateTrial(projectDir, nextSpace, null, null, null);
  const record = carryTrial(previous, next);
  return {previous: record.continuedFrom, nextVersion: record.version, nextRevision: record.revision, worldHash: canonicalHash(record.world)};
}

function inputControl({id, name, valueType, nullable, nonEmpty}) {
  return {id, name: name ?? id, type: valueType.kind, valueType: structuredClone(valueType),
    unit: valueType.unit ?? null, nullable, nonEmpty: nonEmpty === true};
}

// The compact form submits amounts in business units. Detailed RDL controls
// already use the declared integer column. Never accept both representations.
function activityEntry(measure,op,input,state){
  const deny=(code,message)=>({denied:{status:'denied',state,reasonCodes:[code],notices:[message]}});
  const values={...input},key=`${op}.amount`,column=`${op}.${amountColumn(measure)}`;
  const date=values[`${op}.date`];
  if(!calendarDate(date)||date.startsWith('0000'))return deny('INVALID_DATE','YYYY-MM-DD');
  if(column!==key&&Object.hasOwn(values,key)){
    if(Object.hasOwn(values,column))return deny('INPUT_INVALID','Supply one measurement.');
    values[column]=amountUnits(values[key],measure.precision);delete values[key];
  }
  const units=values[column];
  if(!Number.isSafeInteger(units)||amountUnits(units/10**(measure.precision??0),measure.precision)!==units)
    return deny('INVALID_AMOUNT',`Enter a number with at most ${measure.precision??0} decimal places.`);
  if(measure.aggregate==='meter-delta'){
    const device=values[`${op}.device`],minute=values[`${op}.minute`];
    if(typeof device!=='string'||!device.trim()||!Number.isInteger(minute)||minute<0||minute>=1440)
      return deny('INVALID_METER','Enter a meter ID and a local time.');
    values[`${op}.device`]=device.trim();
    const duplicate=state['field.collection.rows'].some(row=>row.device===device.trim()&&row.date===date&&row.minute===minute&&
      (op!=='edit'||row.rowId!==values['edit.rowId']));
    if(duplicate)return deny('DUPLICATE_READING','Correct the reading already recorded for this meter and time.');
  }
  return {values};
}

// Read the same authorized query as the detailed trial. An interval is
// anchored only by a successful settings action, never by rendering or logging.
function projectActivity({space,candidate,record,context,specification,specIdentity}) {
  const plan=space.presentation?.activity;
  if(!plan||context||space.id!=='space.llm.activity'||record.roleId!=='role.owner')return null;
  if(!candidate.model.actions.every(action=>permitsTrialRole(action,[record.roleId])))return null;
  const original=space.sources.find(s=>s.id==='source.user.1'&&s.kind==='user_stated')?.text;
  const view={...plan,original,deliveryChecks:(candidate.model.qualities??[]).map(q=>q.text)};
  if(plan.measure){
    const {result}=executeQueryWithRecordRules({candidate,queryId:'query.collection.list',specification,specIdentity,
      world:record.world,input:{},actorRoles:[record.roleId]},{previewActorId:`trial.actor.${record.roleId}`});
    if(result.status!=='allowed')return null;
    const m=plan.measure,scale=10**(m.precision??0);
    const display=n=>Number.isSafeInteger(n)?n/scale:null;
    view.measure={...m,quick:display(m.quick),goal:display(m.goal)};
    view.rows=result.rows.map(({amountMinor,...row})=>m.precision?{...row,amount:display(amountMinor)}:row);
    // A pre-v3 binding can describe a level as a daily sum. Preserve the
    // installed binding and rows. Only preview the raw points until reviewed.
    const suggested=m.precision===undefined&&measureIntent(original??m.quote);
    if(suggested&&suggested!==m.aggregate)view.suggestedAggregate=suggested;
    view.series=measureSeries(view.rows,view.suggestedAggregate?{aggregate:'observations'}:m);
    view.edit=candidate.model.actions.some(action=>action.id==='action.collection.edit');
    view.quick=display(record.world['field.activity.quick']??m.quick);
    view.editQuick=candidate.model.actions.some(action=>action.id==='action.activity.quick');
    view.goal=display(record.world['field.activity.goal']);
  }
  if(plan.reminder){
    view.minutes=record.world['field.activity.minutes'];
    view.enabled=record.world['field.activity.enabled'];
    const last=record.history.findLast(h=>h.operationId==='action.activity.interval'&&h.status==='allowed');
    view.startedAt=view.enabled?last?.at??null:null;
  }
  return view;
}

// Resolve the same time input as the deterministic scenario runner. The UI never supplies the clock.
function sessionTimer({space,record,context,candidate}){
  if(context||space.id!=='space.llm.session-timer'||record.roleId!=='role.owner'||!candidate.model.actions.some(a=>a.id==='action.timer.notify'))return null;
  const value=k=>record.world['field.timer.'+k];const phase=value('phase'),clock=Math.floor(Date.now()/1000);
  return {phase,elapsed:value('elapsed')+(phase===1?Math.max(0,clock-value('last')):0),clock,
    target:value('target'),enabled:value('enabled')===1,notified:value('notified')===1};
}
function projectSurface({space,candidate,record,context,specification,specIdentity}){
  const plan=effectiveRegister(space.presentation?.surface,space.sources);
  if(!plan||context||!record.roleId)return null;
  if(space.id==='space.llm.interaction'){
    const values={};
    for(const q of candidate.queryModule?.queries??[]){
      if(!q.id.startsWith('query.interaction.') || q.inputFields?.length || !q.allowedRoles.includes(record.roleId))continue;
      const {result}=executeQueryWithRecordRules({candidate,queryId:q.id,specification,specIdentity,
        world:record.world,input:{},actorRoles:[record.roleId]},{previewActorId:previewIdentity(record.roleId,record.participant)});
      if(result.status!=='allowed')return null;
      values[q.id.slice('query.interaction.'.length)]=result.rows;
    }
    if(plan.kind==='register'&&plan.signals?.some(s=>s.adjustable)){
      values.limits=plan.signals.map((s,i)=>s.adjustable?record.world['field.interaction.threshold'+(i+1)]:s.value);
    }
    if(plan.kind==='sharedDraft')values.me=previewIdentity(record.roleId,record.participant);
    if(plan.kind==='flow'){
      values.people=flowPeople(plan,previewIdentity);
      values.me=previewIdentity(record.roleId,record.participant);
    }
    return values.rows?{plan,...values}:null;
  }
  if(space.id!=='space.llm.allocation'||record.roleId!=='role.owner')return null;
  const {result}=executeQueryWithRecordRules({candidate,queryId:'query.allocation.list',specification,specIdentity,
    world:record.world,input:{},actorRoles:[record.roleId]},{previewActorId:`trial.actor.${record.roleId}`});
  return result.status==='allowed'?{plan,rows:result.rows}:null;
}
import {linkedConditions} from './linked-records.mjs';
import {transactionFacts,historicalCharges} from '../../../core/transaction-change.mjs';
export function refreshBusinessEvidence(projectDir,target={}){
  try{return checkBusinessRules(resolve(projectDir,target),trialOperation,{directory:projectDir,save:true});}
  catch{return {status:'unmeasured',reason:'unavailable'};}
}
// Unlike a trial command, a user-requested recheck touches only evidence.
// No trial row, role, form, history, business version or approval changes.
export function recheckBusinessEvidence(projectDir,body){
  const current=resolve(projectDir);
  const {hash,revision}=workingIdentity(current.space);
  const expected=checkBusinessRules(current,trialOperation,{directory:projectDir,readOnly:true});
  if(!expected||expected.subjectKey!==body?.subjectKey||body?.working?.hash!==hash||body?.working?.revision!==revision){
    throw fail(409,'TRIAL_STALE','This check belongs to a different working version.');
  }
  const businessCheck=checkBusinessRules(current,trialOperation,{directory:projectDir,save:true});
  return {businessCheck};
}
function view(resolved,projectDir,{readOnlyChecks=false}={}) {
  const {candidate, record, roles, space, context}=resolved;
  const activity=projectActivity(resolved),timer=sessionTimer(resolved);
  const recordBoard=activity||space.id==='space.llm.rules'?null:projectRecordBoard(resolved);
  if(recordBoard?.form && processExampleKind(resolved))recordBoard.samples=sampleAvailability(resolved);
  const persona = context ? resolveTrialPersona(context, record.personaId) : null;
  const effectiveRoleIds = persona ? [...persona.roleIds] : (record.roleId ? [record.roleId] : []);
  const managed=new Set();
  if(['space.llm.workspace','space.llm.rules'].includes(space.id))for(const table of planLinkedRecords(candidate,space)){
    for(const plan of [table,...table.related]){
      for(const c of plan.create)if(c.auto)managed.add(c.inputId);
      for(const link of plan.links)managed.add(link.inputId);
    }
  }
  const surfacePlan=space.presentation?.surface;
  const localOnly=surfacePlan?.kind==='pulse'&&!surfacePlan.save;
  const commands = (localOnly?[]:candidate.model.actions).map(action => {
    const limits = directTextLimits(action);
    const stateBindings = new Map(describeTrialStateInputs({context, declaration: action}).map(binding => [binding.inputFieldId, binding]));
    return {id: action.id, name: action.name, allowedRoles: action.allowedRoles,
      inputs: clientInputs(action).map(field => {
        const binding = stateBindings.get(field.id);
        const display=space.id==='space.llm.process'?processDisplay(space.presentation.recordForm,field.id):null;
        return {...inputControl(field), ...dateControl(action,field), ...(managed.has(field.id)?{managed:true}:{}), ...(display?{display}:{}), ...(Object.hasOwn(limits, field.id) ? {textLimits:limits[field.id]} : {}),
          ...(binding ? {binding: {kind: 'state', bindingId: binding.bindingId, source: binding.source}} : {})};
      })};
  });
  const presentation = presentationReference();
  const labels = presentation.content.businessControls?.columnLabels ?? {};
  const queries = (candidate.queryModule?.queries ?? []).map(({id, name, allowedRoles, inputFields, resultType}) => ({id, name, allowedRoles,
    inputs: inputFields.map(inputControl), columns: resultType.elementType.fields.map(field => inputControl({...field, name: space.presentation.queryLabels?.[id]?.[field.id] ?? labels[field.id] ?? field.name}))}));
  if(resolved.ir)for(const query of candidate.queryModule.queries){
    const projected=queries.find(q=>q.id===query.id);
    const facts=visibilityFacts(candidate,query,projected.columns);
    if(facts?.length)projected.access=facts;
  }
  // 主体可见投影：history / inputs / last 只保留当前模拟主体自己的记录；服务端完整审计历史仍在 record 内。
  const multi=resolved.participants.length>0;
  const scopedByRole=recordBoard||roles.length>1||record.roleId===null;
  const visible = entry => context ? entry.personaId === record.personaId : multi
    ? !entry.personaId && entry.roleId===record.roleId && (entry.participant??1)===record.participant
    : entry.participant ? entry.roleId===record.roleId && entry.participant===1 : !scopedByRole || entry.roleId === record.roleId;
  const surface=projectSurface(resolved);
  if(surface?.plan.kind==='worksheet'){
    const checks=currentAmountChecks(space);
    if(checks.length)surface.amountChecks=checks;
  }
  const linkedRecords=activity||recordBoard||surface?null:projectLinkedRecords(resolved,queries,projectDir);
  // Design facts come from the working definition. Neither queries nor another
  // trial user's forms/rows are needed to explain the project to its designer.
  const businessRules=!context && !space.presentation?.surface && !space.presentation?.activity
    ? withRepeatFacts(candidate.model,[...transactionFacts(candidate.model,queries),...linkedConditions(candidate,queries)]) : [];
  if(space.id==='space.llm.rules'&&!context&&!space.presentation?.surface&&!space.presentation?.activity){
    businessRules.push(...calculationFacts(candidate,queries), ...calendarGates(candidate,queries));
    for(const c of candidate.model.constraints??[]){
      if(c.text&&!c.id.startsWith('invariant.date.'))businessRules.push({kind:'invariant',id:c.id,label:c.text});
    }
    for(const action of candidate.model.actions??[]){
      const hint=reviewHint(action,space.sources);
      denialLabels(action).forEach((message,i)=>{
        if(!message.trim()||/^(?:编号已存在|请填写|找不到对应的|请重新选择|An entry with this ID|Enter |Referenced |Select distinct)/iu.test(message))return;
        businessRules.push({kind:'guard',id:`${action.id}.n${i}`,actionId:action.id,label:action.name,message,...(message===hint?{hint:true}:{})});
      });
    }
  }
  const definition={};
  if(!context && !surface && space.presentation?.surface){
    const plan=effectiveRegister(space.presentation.surface,space.sources);
    definition.surface={plan};
  }
  if(!context && !activity && space.presentation?.activity){
    const {measure,reminder}=space.presentation.activity;
    const scale=10**(measure?.precision??0);
    definition.activity={reminder,...(measure?{measure:{...measure,quick:measure.quick/scale,goal:measure.goal/scale}}:{})};
  }
  const scopedHistory = record.history.filter(visible);
  if(recordBoard?.form && space.id==='space.llm.process')recordBoard.activity=activityFor(recordBoard,scopedHistory);
  const practices=resolved.practices.map(practiceDisplay).map(({id,version,hash,origin,title,check,sources})=>{
    const retry=scopedHistory.findLast(e=>e.workingRevision===space.revision&&e.practiceCheck?.hash===hash)?.practiceCheck;
    return {id,version,hash,origin,title,check,sources,...(retry?{retry}:{})};
  });
  const scopedLast = record.last && visible(record.last) ? record.last : null;
  const scopedInputs = multi ? record.forms[JSON.stringify([record.roleId,record.participant])]??{} : context || scopedByRole
    ? Object.fromEntries(Object.entries(record.inputs).filter(([id]) => context
      ? record.inputOwners?.[id] === record.personaId
      : record.inputRoles?.[id] === record.roleId))
    : record.inputs;
  return {schema, version: record.version, revision: record.revision, title: space.title, scope: space.scope.description,
    presentation: {id: presentation.id, version: presentation.version, hash: presentation.hash},
    ...(space.id==='space.llm.collection'?{collectionEpoch:record.collectionEpoch??0}:{}),
    ...(candidate.model.actions.some(clockInput)?{businessDate:localBusinessDate()}:{}),
    working: workingIdentity(space), assignment: candidate.assignment, candidateId: candidate.id,
    ...(!context&&listBusinessVersions(space).length?{businessVersions:listBusinessVersions(space)}:{}),
    mode: context ? 'persona' : 'role',
    flowCheck:checkTrialFlows(resolved),businessCheck:checkBusinessRules(resolved,trialOperation,{directory:projectDir,readOnly:readOnlyChecks}),
    ...(multi?{participants:resolved.participants,participant:record.participant}:{}),
    roleId: context ? null : record.roleId, roles: context ? [] : roles,
    ...(context ? {
      contextHash: context.hash,
      caseId: context.caseId,
      personaId: persona?.personaId ?? null,
      persona: persona ? {personaId: persona.personaId, label: persona.label, roleIds: [...persona.roleIds], simulated: true} : null,
      personas: context.personas.map(entry => ({personaId: entry.personaId, label: entry.label, roleIds: [...entry.roleIds], simulated: true})),
      personaGaps: Array.isArray(context.gaps) ? context.gaps : [],
      bindings: (context.inputBindings ?? []).map(entry => ({id: entry.id, purpose: entry.purpose, source: entry.source,
        required: entry.required === true, status: entry.status ?? null, resolvedInputFields: (entry.resolvedInputFields ?? []).map(field => field.inputFieldId)})),
    } : {}),
    ...(resolved.ir?{contract:{...projectCapabilities(resolved,linkedRecords),peerCheck:peerObservation(resolved,queries),
      ...(record.sameRulesRevision!==undefined?{sameRulesRevision:record.sameRulesRevision}:{})}}:{}),
    commands, queries, ...(space.id==='space.llm.rules'?{composableRules:true}:{}), ...(Object.keys(definition).length?{definition}:{}), ...(businessRules.length?{businessRules}:{}), ...(surface?{surface}:{}), ...(timer?{timer}:{}), ...(linkedRecords ? {linkedRecords}:{}), ...(activity ? {activity} : {}), ...(recordBoard ? {recordBoard} : {}),
    enums: (candidate.model.terms ?? []).filter(term => Array.isArray(term.members)).map(({id, members}) => ({id, members: [...members]})),
    ...(practices.length?{practices}:{}),inputs: scopedInputs, history: scopedHistory, last: scopedLast,
    ...(record.continuedFrom ? {continuedFrom: record.continuedFrom} : {}),
    provisional: space.holes.filter(hole => hole.status !== 'resolved' && Object.hasOwn(candidate.assignment, hole.id)).map(hole => ({
      id: hole.id, name: hole.title, value: candidate.assignment[hole.id], basis: candidate.proposalBasis?.[hole.id] ?? null,
      label: hole.alternatives?.find(option => option.id === candidate.assignment[hole.id])?.label
        ?? hole.domain?.find(option => option.value === candidate.assignment[hole.id])?.label ?? String(candidate.assignment[hole.id]),
    })),
    facts: candidate.model.entities.flatMap(entity => {
      const permitted = candidate.model.actions.some(action => action.entityId === entity.id && permitsTrialRole(action, effectiveRoleIds));
      return permitted ? entity.fields.filter(field => ['integer', 'bool', 'text'].includes(field.valueType.kind)).map(field => ({
        ...inputControl(field), value: record.world[field.id], entityName: entity.name,
      })) : [];
    }),
    worldHash: canonicalHash(record.world),
  };
}

function processChecks(resolved){
  const kind=processExampleKind(resolved);
  if(!kind)throw fail(409,'TRIAL_EXAMPLES_UNAVAILABLE','No example flow is available for this prototype.');
  try {return runProcessChecks(resolved,kind);}
  catch {throw fail(422,'TRIAL_EXAMPLES_FAILED','The example no longer matches this workflow. Review the current business rules.');}
}
export function checkPrototypeProcess(projectDir){
  const resolved=resolve(projectDir);
  return {working:workingIdentity(resolved.space),checks:processChecks(resolved).checks};
}

export function prototypeReadiness(projectDir){
  try{
    const resolved=resolve(projectDir);
    const {status,scenarios}=checkTrialFlows(resolved);
    const business=checkBusinessRules(resolved,trialOperation,{directory:projectDir,save:true});
    return {status,...(business?{businessStatus:business.status}:{}),working:workingIdentity(resolved.space),count:scenarios.length,passed:scenarios.filter(s=>s.status==='passed').length};
  }catch(error){return {status:'failed',reason:error.code??'TRIAL_CHECK_FAILED'};}
}

export function readPrototypeDetail(projectDir,target,selection){
  const resolved=resolve(projectDir,target);
  return projectLinkedDetail(resolved,view(resolved,projectDir,{readOnlyChecks:true}),selection);
}
export function readTrialContract(projectDir,target={},options={}) {
  return resolve(projectDir,target,options).ir??null;
}
export function readPrototypeTrial(projectDir, target, options) {
  return view(resolve(projectDir, target, options),projectDir,options);
}

// Only the current personal list may travel with an export. A trial also holds
// inputs, past results and deleted values. Those must stay in the project.
export function collectionSnapshot(projectDir, worldHash) {
  const {space, record, context} = resolve(projectDir);
  if (space.id !== 'space.llm.collection' || context || record.roleId !== 'role.owner') {
    throw fail(409, 'COLLECTION_UNAVAILABLE', 'Only the owner of a personal collection can copy these records.');
  }
  if (canonicalHash(record.world) !== worldHash) {
    throw fail(409, 'COLLECTION_RECORDS_STALE', 'Records changed. Refresh before downloading.');
  }
  return {'field.collection.rows': record.world['field.collection.rows'],
    'field.collection.lastId': record.world['field.collection.lastId']};
}

export function updatePrototypeTrial(projectDir, target, body, options) {
  return withTrialTransaction(projectDir,()=>applyTrialOperation(projectDir,target,body,options));
}
function applyTrialOperation(projectDir,target,body,options) {
  if (!body || typeof body !== 'object' || (typeof body.requestId !== 'string' || !idPattern.test(body.requestId)) || !['command', 'query', 'role', 'reset', 'persona','examples'].includes(body.kind)) {
    throw fail(400, 'TRIAL_INPUT_INVALID', "An explicit trial operation and request ID are required.");
  }
  const resetFor = body.kind === 'reset' && Number.isSafeInteger(body.expectedWorkingRevision)
    && /^[a-f0-9]{64}$/u.test(body.expectedWorkingHash ?? '')
    ? {revision: body.expectedWorkingRevision, hash: body.expectedWorkingHash} : null;
  const resolved = resolve(projectDir, target, options, {resetFor});
  const {record, file, candidate, initial, roles, initialRoleId, context} = resolved;
  const orderIntake=resolved.space.id==='space.llm.interaction'&&resolved.space.presentation?.surface?.kind==='serviceOrders'&&body.actionId==='action.interaction.register';
  const sharedExpense=resolved.space.id==='space.llm.interaction'&&resolved.space.presentation?.surface?.kind==='sharing'&&body.actionId==='action.interaction.expense';
  const stripIntake=resolved.space.id==='space.llm.interaction'&&resolved.space.presentation?.surface?.kind==='strip'&&body.actionId==='action.interaction.board';
  const batchAdd=stripIntake||sharedExpense||orderIntake||(resolved.space.id==='space.llm.collection' && body.actionId==='action.collection.add') ||
    (resolved.space.id==='space.llm.interaction' && resolved.space.presentation?.surface?.kind==='split' && body.actionId==='action.interaction.pack') ||
    (resolved.space.id==='space.llm.interaction' && resolved.space.presentation?.surface?.kind==='sequence' && body.actionId==='action.interaction.entry') ||
    (resolved.space.id==='space.llm.interaction' && ['apportion','scale'].includes(resolved.space.presentation?.surface?.kind) && body.actionId==='action.interaction.part') ||
    (resolved.space.id==='space.llm.interaction' && ['reconcile','merge','cards'].includes(resolved.space.presentation?.surface?.kind) && body.actionId==='action.interaction.line');
  if(Object.hasOwn(body,'batch') && (body.kind!=='command' || !batchAdd || target?.comparison || context || record.roleId!=='role.owner' ||
    Object.hasOwn(body,'input') || !Array.isArray(body.batch) || !body.batch.length || body.batch.length>256 ||
    body.batch.some(row=>!row || typeof row!=='object' || Array.isArray(row)))) {
    throw fail(400,'TRIAL_BATCH_INVALID','Paste 1 to 256 rows into the current personal collection.');
  }
  if (Object.hasOwn(body,'working')) {
    const working=workingIdentity(resolved.space);
    if(body.working?.hash!==working.hash || body.working?.revision!==working.revision)
      throw fail(409, 'TRIAL_STALE', 'The working version changed. Refresh before continuing.');
  }
  const multi=resolved.participants.length>0;
  const hash = canonicalHash(body);
  const prior = Object.hasOwn(record.submissions, body.requestId) ? record.submissions[body.requestId] : undefined;
  if (Object.hasOwn(record.submissions, body.requestId)) {
    if (prior !== hash) throw fail(409, 'TRIAL_REQUEST_CONFLICT', "This trial request was already used with different input.");
    // 主体切换后重用别的主体的 requestId：明确冲突，不重放、不泄漏旧回执。
    const owner = record.submissionOwners?.[body.requestId] ?? null;
    if(multi && owner && ((owner.participant??1)!==record.participant || Object.hasOwn(owner,'roleId') && owner.roleId!==record.roleId))
      throw fail(409,'TRIAL_REQUEST_CONFLICT','Another participant submitted this request.');
    if (context && owner && (owner.contextHash !== context.hash || owner.personaId !== record.personaId)) {
      throw fail(409, 'TRIAL_REQUEST_CONFLICT', "This trial request belongs to another persona or an expired context and cannot be replayed.");
    }
    return view(resolved,projectDir,{readOnlyChecks:options?.readOnlyChecks});
  }
  if (resetFor && !resolved.freshReset) {
    throw fail(409, 'TRIAL_STALE', 'This working version no longer requires a new trial. Refresh first.');
  }
  if (body.version !== record.version || body.expectedRevision !== record.revision) {
    throw fail(409, 'TRIAL_STALE', "The prototype version or trial progress changed; refresh first.");
  }
  const persona = context ? resolveTrialPersona(context, record.personaId ?? body.personaId ?? null) : null;
  if (context && body.kind !== 'persona' && body.kind !== 'reset' && !persona) {
    throw fail(409, 'TRIAL_PERSONA_REQUIRED', "Select a persona before performing an operation.");
  }
  if (context && (body.kind === 'command' || body.kind === 'query')) {
    const contextHash = typeof body.contextHash === 'string' ? body.contextHash : null;
    if (contextHash !== context.hash) {
      throw fail(409, 'TRIAL_CONTEXT_STALE', "Persona context changed (working version, candidate or role set); refresh and retry.");
    }
  }
  const roleId = body.kind === 'role' && body.roleId === null ? null : (body.roleId ?? record.roleId);
  if (!context && roleId !== null && !roles.some(role => role.id === roleId)) throw fail(400, 'TRIAL_ROLE_UNKNOWN', "This role does not belong to the trial version.");
  if (body.kind === 'role') {
    // 已安装 persona 上下文的项目拒绝旧角色改写：不能让旧入口绕过服务端人员 / 角色集合。
    if (context) throw fail(409, 'TRIAL_ROLE_MODE_RETIRED', "This trial uses persona context; switch personas instead of switching roles.");
    if(multi){
      const number=Object.hasOwn(body,'participant')?body.participant:1;
      if(!(roleId===null && number===1) && !resolved.participants.some(p=>p.roleId===roleId && p.number===number))
        throw fail(400,'TRIAL_PARTICIPANT_UNKNOWN','Choose a participant from the current role.');
      record.participant=number;
      record.last=null;
    }else if(Object.hasOwn(body,'participant'))throw fail(400,'TRIAL_PARTICIPANT_UNKNOWN','This role has no participants.');
    record.roleId = roleId;
    // Query results are bound to the actor who performed them. Switching actor clears the active read result.
    if (record.last?.kind === 'query') record.last = null;
  } else if (body.kind === 'persona') {
    if (!context) throw fail(400, 'TRIAL_CONTEXT_MISSING', "No persona context is installed for this project.");
    const nextPersona = resolveTrialPersona(context, body.personaId);
    if (!nextPersona) throw fail(400, 'TRIAL_PERSONA_UNKNOWN', "This persona is not in the current trial context.");
    record.personaId = nextPersona.personaId;
    if (record.last?.kind === 'query') record.last = null;
  } else if (body.kind === 'examples') {
    if(target?.comparison || !body.working || !sampleAvailability(resolved).available ||
      Object.keys(body).some(key=>!['kind','requestId','version','expectedRevision','working'].includes(key)))
      throw fail(409,'TRIAL_EXAMPLES_UNAVAILABLE','Examples can only be loaded into an empty current trial.');
    const {world,checks,rows,plan}=processChecks(resolved);
    if(!checks.length || checks.some(c=>!c.passed))throw fail(422,'TRIAL_EXAMPLES_FAILED','Resolve the failed business checks before loading examples.');
    record.world=world;
    record.examples={count:rows.length};
    record.last=null;
    if(resolved.space.presentation.approvalThreshold)record.createdIn=rows.map(row=>({queryId:plan.query.id,key:row[plan.idColumn],revision:resolved.space.revision}));
  } else if (body.kind === 'reset') {
    // Authoritative row IDs start again at one. Do not resolve an old
    // reference to a replacement entry, even if every visible field matches.
    if(resolved.space.id==='space.llm.collection')record.collectionEpoch=(record.collectionEpoch??0)+1;
    delete record.examples;
    delete record.createdIn;
    if(multi){record.participant=1;record.forms={};}
    record.roleId = initialRoleId;
    record.world = initial;
    record.inputs = {};
    record.inputOwners = {};
    record.inputRoles = {};
    record.history = [];
    record.last = null;
  } else {
    if (!context && (roleId !== record.roleId || Object.hasOwn(body,'participant') && body.participant!==record.participant)) throw fail(409, 'TRIAL_ROLE_STALE', "Switch the role on this side before performing an operation.");
    // persona 模式：角色集合与人员 / 客户 / 公司身份都来自服务端上下文，客户端只能选择 personaId。
    const actorRoles = persona ? [...persona.roleIds] : (roleId ? [roleId] : []);
    const actor = persona ? {...persona.actor} : null;
    const acting={actor,actorRoles,roleId,number:record.participant??1,calendar:localBusinessDate()};
    let input = body.input ?? {};
    let bindingReceipt = null;
    const before = canonicalHash(record.world);
    let result, declaration, practiceCheck, recordRef, ruleComparison;
    if (body.kind === 'command') {
      const surface=resolved.space.presentation?.surface;
      if(surface?.kind==='pulse'&&!surface.save)throw fail(400,'TRIAL_ACTION_LOCAL','Playback is local to the open view.');
      declaration = candidate.model.actions.find(action => action.id === body.actionId);
      if (!declaration) throw fail(400, 'TRIAL_ACTION_UNKNOWN', "The command is not in this trial version.");
      if (context) {
        try {
          const bound = bindTrialCommandInput({context, persona, declaration: {id: declaration.id, entityId: declaration.entityId},
            input: body.input ?? {}, world: record.world});
          input = bound.input;
          bindingReceipt = {personaId: persona.personaId, contextHash: context.hash, bindings: bound.bindings};
        } catch (error) {
          const code = typeof error?.code === 'string' && error.code.startsWith('TRIAL_') ? error.code : 'TRIAL_INPUT_BINDING_UNRESOLVED';
          throw fail(422, code, error?.message ?? "Server identity input could not be resolved; the operation is denied.", {
            diagnostics: error?.diagnostics ?? [], personaId: persona?.personaId ?? null,
          });
        }
      }
      const plan=!context && resolved.space.presentation?.recordForm ? planRecordBoard(candidate) : null;
      if(sessionTimer(resolved)&&declaration.id.startsWith('action.timer.')){
        input={...input,[declaration.id.slice('action.timer.'.length)+'.at']:Math.floor(Date.now()/1000)};
      }
      const form=resolved.space.id==='space.llm.process'?resolved.space.presentation.recordForm:null;
      if(form && !body.batch)recordRef=selectedKey(plan,declaration.id,input);
      if(resolved.space.presentation?.surface?.kind==='apportion'&&declaration.id==='action.interaction.settle'){
        input={...input,'settle.last':resolved.space.presentation.surface.lastFirst};
      }
      const surfaceKind=resolved.space.presentation?.surface?.kind;
      if(surfaceKind==='interval'&&surface.stepMinutes&&declaration.id==='action.allocation.reserve'){
        const minutes=input['reserve.end']-input['reserve.start'];
        input={...input,'reserve.blocks':Math.floor(minutes/surface.stepMinutes)};
      }
      if(surfaceKind==='register'){
        input=registerOperationInput(declaration.id.split('.').at(-1),input,resolved.space.presentation.surface.history);
      }
      if(surfaceKind==='schedule'&&declaration.id==='action.interaction.confirm'||
         ['custody','placement','occupancy','reviewForm','transfer'].includes(surfaceKind)||
         surfaceKind==='fulfillment'&&(declaration.id==='action.interaction.pay'||resolved.space.presentation.surface.mode==='inputs')){
        const op=declaration.id.split('.').at(-1);
        input={...input,[op+'.at']:Math.floor(Date.now()/60000)};
      }
      const execute=(state,values)=>{
        const sheet=resolved.space.presentation?.surface;
        if(sheet?.kind==='custody'&&declaration.id==='action.interaction.book'&&roleId==='role.owner'&&!custodyRegistration(sheet,state['field.interaction.rows'],values)){
          return {status:'denied',state,reasonCodes:['BOOKING_INVALID'],notices:['Check contact, day and next order number.']};
        }
        if(sheet?.kind==='worksheet'&&['action.interaction.run','action.interaction.edit'].includes(declaration.id)){
          const op=declaration.id.split('.').at(-1),rows=state['field.interaction.rows'];
          const deny=message=>({status:'denied',state,reasonCodes:['ESTIMATE_INVALID'],notices:[message]});
          const firstCount=rows.findIndex(row=>row.credit);
          if(op==='edit'&&firstCount>=0&&rows.findIndex(row=>row.id===values['edit.id'])>firstCount)return deny('Stock has been consumed. Save a new estimate.');
          try{sheetValues(sheet,{...Object.fromEntries(sheet.inputs.map(f=>[f.key,values[op+'.'+f.key]])),
            day:values[op+'.day'],rateEdition:op==='edit'?rows.find(r=>r.id===values['edit.id'])?.rateEdition:undefined});}catch(error){return deny(error.message);}
        }
        const measure=resolved.space.presentation?.activity?.measure;
        if(measure&&!context&&roleId==='role.owner'&&['action.collection.add','action.collection.edit'].includes(declaration.id)){
          const entry=activityEntry(measure,declaration.id.split('.').at(-1),values,state);
          if(entry.denied)return entry.denied;
          values=entry.values;
        }
        const result=resolved.ir
          ?executeContract(projectDir,resolved,{acting,declaration,state,input:values},options?.externs)
          :trialOperation(resolved,{...acting,declaration,state,input:values});
        if(sheet?.kind==='matrix'&&roleId==='role.owner'&&declaration.id==='action.interaction.stroke'&&
           result.reasonCodes?.includes('GUARD_DENIED')&&['brush','fill'].includes(values['stroke.tool'])&&
           !state['field.interaction.colors'].some(c=>c.id===values['stroke.tone']&&c.board===values['stroke.board'])){
          return {...result,reasonCodes:['GRID_COLOR_UNAVAILABLE'],notices:['Choose an existing color on this grid.']};
        }
        if(result.status==='allowed'&&sheet?.kind==='matrix'){
          const op=declaration.id.split('.').at(-1),target=values[op+(op==='board'?'.id':'.board')];
          const table=k=>result.state['field.interaction.'+k];
          try{projectMatrix({plan:sheet,rows:table('rows'),colors:table('colors'),strokes:table('strokes')},target);}
          catch{return {status:'denied',state,reasonCodes:['GRID_INVALID'],notices:['Check the grid, colors and operation.']};}
        }
        if(result.status==='allowed'&&sheet?.kind==='worksheet'){
          try{checkWorksheetState(sheet,result.state);}
          catch(error){return {status:'denied',state,reasonCodes:['ESTIMATE_INVALID'],notices:[error.message]};}
        }
        const receipt=originalReceipt(plan,declaration,values,result,roleId);
        return receipt?{...result,response:receipt}:result;
      };
      if(stripIntake){
        const header=body.batch?.[0],line=candidate.model.actions.find(a=>a.id==='action.interaction.block');
        const invalid=()=>({status:'denied',state:record.world,reasonCodes:['LAYOUT_INVALID']});
        if(!header||body.batch.length<2||!line)result=invalid();
        else result=applyCollectionRows(record.world,body.batch,(state,values)=>{
          if(values===header)return execute(state,values);
          if(values['block.board']!==header['board.id'])return invalid();
          return trialOperation(resolved,{...acting,declaration:line,state,input:values});
        });
      }else if(surfaceKind==='sharing'&&(sharedExpense||declaration.id==='action.interaction.part')){
        // Participant links and their expense commit once. An isolated line, a
        // different book or a failed header must not leave any pending shares.
        const header=body.batch?.at(-1),line=candidate.model.actions.find(a=>a.id==='action.interaction.part');
        const invalid=()=>({status:'denied',state:record.world,reasonCodes:['SHARES_INVALID']});
        if(!sharedExpense||!line||!header||body.batch.length<2||!businessDay(header['expense.day']))result=invalid();
        else result=applyCollectionRows(record.world,body.batch,(state,values)=>{
          if(values===header)return execute(state,values);
          if(values['part.entry']!==header['expense.id']||values['part.book']!==header['expense.book'])return invalid();
          return trialOperation(resolved,{...acting,declaration:line,state,input:values});
        });
      }else if(resolved.space.presentation?.surface?.kind==='serviceOrders'){
        const area=resolved.space.presentation.surface,op=declaration.id.split('.').at(-1),now=Math.floor(Date.now()/60000);
        const invalid=()=>({status:'denied',state:record.world,reasonCodes:['ORDER_INVALID']});
        if(orderIntake){
          // The final row is the header. Materialize lines and re-evaluate
          // the order in memory, retaining the old world on any failure.
          const header=body.batch?.at(-1),id=header?.['register.id'],day=header?.['register.day'];
          const line=candidate.model.actions.find(a=>a.id==='action.interaction.line');
          if(!line||!businessDay(day)||body.batch?.length<2||id!==serviceOrderNumber(area,record.world['field.interaction.rows'],day))result=invalid();
          else result=applyCollectionRows(record.world,body.batch,(state,values)=>{
            if(values===header)return execute(state,{...values,'register.at':now});
            if(values['line.order']!==id)return invalid();
            return trialOperation(resolved,{...acting,declaration:line,state,input:values});
          });
        }else if(op==='line'||op!=='advance'&&!businessDay(input[op+'.day']))result=invalid();
        else result=execute(record.world,{...input,[op+'.at']:now});
      }else result=body.batch ? applyCollectionRows(record.world,body.batch,execute) : execute(record.world,input);
      if(!body.batch)practiceCheck=probeStockRetry({practice:resolved.practices.find(p=>p.id==='stock-retry'),
        action:declaration,sources:resolved.space.sources,first:result,input,execute});
      if(body.batch)input=body.batch[(result.batch?.failedRow??body.batch.length)-1];
      if(!context && result.status==='allowed' && resolved.space.presentation?.approvalThreshold?.submitId===declaration.id) {
        const plan=planRecordBoard(candidate);
        if(plan?.create.actionId===declaration.id) (record.createdIn??=[]).push({queryId:plan.query.id,
          key:input[plan.create.inputId],revision:resolved.space.revision});
      }
      if(target?.comparison && target.side==='new'){
        ruleComparison=compareTrialAction(resolved,acting,declaration,input,result,carryTrial);
      }
      record.world = result.state;
    } else {
      declaration = candidate.queryModule?.queries.find(query => query.id === body.queryId);
      if (!declaration) throw fail(400, 'TRIAL_QUERY_UNKNOWN', "The query is not in this trial version.");
      result=trialOperation(resolved,{...acting,declaration,state:record.world,input,query:true});
    }
    const entry = {id: body.requestId, kind: body.kind, workingRevision:resolved.space.revision, at: nowIso(), roleId: persona ? null : roleId,
      ...(multi?{participant:record.participant}:{}),
      ...(persona ? {personaId: persona.personaId, personaLabel: persona.label, contextHash: context.hash} : {}),
      ...(bindingReceipt ? {inputBindings: bindingReceipt.bindings} : {}),
      ...(recordRef?{recordRef}:{}),
      ...(result.execution?{execution:result.execution}:{}),
      ...(result.response?{receipt:result.response}:{}),
      ...(practiceCheck?{practiceCheck}:{}),operationId: declaration.id, ...(result.batch?{batch:result.batch}:{}),
      label: declaration.name, status: result.status, before, after: canonicalHash(record.world),
      notices: result.notices ?? [], reasonCodes: result.reasonCodes ?? [], diagnostics: result.diagnostics ?? []};
    if(multi){
      const key=JSON.stringify([roleId,record.participant]);
      record.forms[key]={...record.forms[key],[declaration.id]:input};
    }else record.inputs[declaration.id] = input;
    if (!context) record.inputRoles = {...record.inputRoles, [declaration.id]: roleId};
    record.inputOwners = {...(record.inputOwners ?? {}), [declaration.id]: persona?.personaId ?? null};
    record.last = {...entry, ...(ruleComparison?{ruleComparison}:{}), ...(body.kind === 'query' && result.status === 'allowed' ? {rows: result.rows} : {})};
    record.history.push(entry);
    record.submissionOwners = {...(record.submissionOwners ?? {}), [body.requestId]: {...(multi?{roleId,participant:record.participant}:{}),personaId: persona?.personaId ?? null, contextHash: context?.hash ?? null}};
  }
  record.revision += 1;
  Object.defineProperty(record.submissions, body.requestId, {value: hash, enumerable: true});
  saveTrialSession(projectDir,file,record);
  return view(resolved,projectDir,{readOnlyChecks:options?.readOnlyChecks});
}
