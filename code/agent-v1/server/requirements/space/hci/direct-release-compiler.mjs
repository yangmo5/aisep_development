import {required as requiredTerms} from './record-target.mjs';
import {refreshBusinessEvidence} from './prototype-trials.mjs';
import {worksheetFormula,worksheetRates} from '../../../../ui/studio/trial-guide.js';
import {nativeRuleLabels,queryScopeCriterion} from './native-rule-labels.mjs';
import {trialCaption} from '../../../../ui/studio/trial-caption.js';
import {projectedCapacity} from '../../../core/workspace-rules.mjs';
import {registerBusinessChecks,effectiveRegister,restoreRegisterRule} from '../register-business.mjs';
import {reviewReadback,expectedExampleSteps,workspaceReads,checkedWorkspaceRead} from './review-readback.mjs';
import {withReplayValidationScope} from '../../replay-validation.mjs';
// Deterministic direct-release compiler (0 LLM calls).
//
// The slim pipeline replaces the model-backed review stages (`suggest-review` →
// acceptance → summary → access → capture, then a second pass after the adopted
// engineering environment) with one deterministic compiler that:
//   1. projects one capability per already-declared native operation into the
//      Space (a structural projection validated by the native Space validator);
//   2. derives the review packet a reviewer would otherwise re-type: semantic
//      plans, presentation bindings, independent scenarios, acceptance entries
//      and query-access declarations;
//   3. seals revision r1 through the native review state machine;
//   4. compiles the default local Web+SQLite engineering contract and adopts it
//      through the native evolution candidate protocol (r2);
//   5. seals r2, confirms the release and hands off through the native
//      development-input builders.
//
// Nothing here bypasses a native gate: every step calls the same production
// functions the interactive workbench calls, and any structural gap is reported
// as an explicit error code instead of being fabricated.
import {canonicalHash} from '../../identity.mjs';
import {nowIso} from '../../../store.mjs';
import {readSpaceRecord, mutateSpaceRecord} from '../space-store.mjs';
import {clientInputs} from '../../calendar.mjs';
import {reviewControls,reviewComparison} from './review-controls.mjs';
import {reversibleExamples} from './round-trip.mjs';
import {buildCandidates, candidateDefaults} from '../materialize.mjs';
import {validateSpace} from '../schema.mjs';
import {buildInitialState, runTrajectory} from '../projectors.mjs';
import {workingIdentity} from './governance.mjs';
import {chooseWorkingCandidate} from './projection.mjs';
import {readQueryAccessHistory} from './query-access-review.mjs';
import {boundedId, directSlug as slug, operationCapabilityId as capabilityIdFor, requireMatchingReplay} from './expectation-evidence.mjs';
import {actReleaseReview, readReleaseReview, readReleaseSuggestion, recordReleaseSuggestion} from './release-workbench.mjs';
import {prepareRequirementsReviewSuggestion} from '../requirements-release/review-preflight.mjs';
import {requirementsQueryAccessPolicyBasis} from '../requirements-release/access-policy.mjs';
import {isLocalApplicationSource, readApplicationEnvironmentAuthoringContext, readApplicationEnvironmentContract, prepareApplicationEnvironmentFromWorking,
  adoptApplicationEnvironmentContract} from './application-environment-contract.mjs';
import {trustedDefaults, completeContract} from './application-environment-authoring.mjs';
import {readSpaceDevelopmentSource} from '../development-handoff.mjs';
import {writeDevelopmentInput} from '../../../engine2/requirements-package-adapter.mjs';
import {projectPresentationEffects} from '../../../engine2/presentation-effects.mjs';

const fail = (code, message, extra = {}) => Object.assign(new Error(message), {code, ...extra});
const clone = value => structuredClone(value);
const list = value => (Array.isArray(value) ? value : []);
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const same = (left, right) => canonicalHash(left) === canonicalHash(right);
const BLANK_PROVENANCE = Object.freeze({schema: 'aisep-rdl-provenance/1', obligations: null, interpretations: [], sourceRelations: []});
const CONTROL_BY_KIND = Object.freeze({bool: 'switch', integer: 'number', text: 'text', enum: 'select', entityRef: 'reference', list: 'list'});
const firstBlocker = blockers => list(blockers)[0] ?? null;

/** Ensure domain errors raised inside direct-release carry an HTTP status (never leak as 500). */
function normalizeDirectReleaseStatus(error) {
  if (!error || typeof error !== 'object' || Number.isInteger(error.status)) return error;
  const code = String(error.code ?? '');
  if (code === 'SPACE_NOT_FOUND') error.status = 404;
  else if (/^(?:APPLICATION_ENVIRONMENT_SOURCE_EXISTS|.*(?:_STALE|_CONFLICT|_NOT_ADOPTED|_BLOCKED|_FAILED)|EVOLUTION_.*)$/u.test(code)) error.status = 409;
  else if (/^(?:.*(?:_INVALID|_MISSING|_REQUIRED))$/u.test(code)) error.status = 400;
  else if (/^(?:DIRECT_RELEASE_|APPLICATION_ENVIRONMENT_|REQUIREMENTS_)/u.test(code)) error.status = 409;
  return error;
}
// The native evolution/contract seams accept exactly {revision, hash}.
const workingCell = identity => (identity ? {revision: identity.revision, hash: identity.hash} : null);

const operationsOf = candidate => [
  ...list(candidate?.model?.actions).map(operation => ({kind: 'command', operation})),
  ...list(candidate?.queryModule?.queries).map(operation => ({kind: 'query', operation})),
];
const fieldIdsOf = candidate => list(candidate?.model?.entities).flatMap(entity => list(entity.fields).map(field => field.id));
const acceptanceIdFor = operationId => boundedId(`acceptance.direct.${slug(operationId)}`);
const presentationBindingIdFor = operationId => boundedId(`bind.direct.${slug(operationId)}`);
const refText = value => String(value ?? '').replace(/[`*_>#-]+/gu, ' ').replace(/\s+/gu, ' ').trim().slice(0, 200);

export {capabilityIdFor as operationCapabilityId};

function operationSourceBasis(space, operation) {
  const available = new Set(list(space.sources).map(source => source.id));
  const declared = list(operation.sourceRefs).filter(id => available.has(id));
  if (declared.length) return [...new Set(declared)].sort();
  return [...new Set(list(space.scope?.sourceIds).filter(id => available.has(id)))].sort();
}

function readCurrent(projectDir) {
  const space = readSpaceRecord(projectDir)?.space;
  if (!space) throw fail('SPACE_NOT_FOUND', 'This project has no requirements working version.');
  const working = workingIdentity(space);
  const candidate = chooseWorkingCandidate(buildCandidates(space), space);
  if (!candidate) throw fail('DIRECT_RELEASE_CANDIDATE_MISSING', 'The working version cannot be materialized into a complete candidate.');
  return {space, working, candidate};
}

/** Require the caller's pinned working revision/hash to be current (409 otherwise). */
export function requireDirectReleaseWork(projectDir, body) {
  const current = readCurrent(projectDir);
  if (body?.workingRevision !== current.working.revision || body?.workingHash !== current.working.hash) {
    throw fail('REQUIREMENTS_WORK_STALE', 'The working version changed. Review the release scope again.', {status: 409});
  }
  return current;
}

/**
 * Project one capability per declared operation when the Space carries none.
 * Each capability keeps only the operation's own source references; the native
 * Space validator approves the result before it is persisted.
 */
export function projectOperationCapabilities(projectDir, expectedWorking) {
  const current = readCurrent(projectDir);
  if (expectedWorking?.revision !== current.working.revision || expectedWorking?.hash !== current.working.hash) {
    throw fail('REQUIREMENTS_WORK_STALE', 'The working version changed. Refresh and confirm the direct release again.', {status: 409});
  }
  const {space: next, added} = projectedCapabilities(current);
  if (!added.length) return {...current, added};
  const {space} = mutateSpaceRecord(projectDir, {expectedRevision: current.space.revision}, () => next);
  refreshBusinessEvidence(projectDir);
  return materializedProjection(space, added);
}

function materializedProjection(space, added) {
  const candidate = chooseWorkingCandidate(buildCandidates(space), space);
  if (!candidate) throw fail('DIRECT_RELEASE_CANDIDATE_MISSING', 'The capability projection left no materializable candidate.');
  return {space, working: workingIdentity(space), candidate, added};
}

function projectedCapabilities(current) {
  const operations = operationsOf(current.candidate);
  if (!operations.length) throw fail('DIRECT_RELEASE_SCOPE_MISSING', 'The working version declares no executable command or query to release.');
  const existing = new Set(list(current.space.base.capabilities).map(capability => capability?.id));
  const declared = new Set(list(current.space.scope?.deliveryCapabilityIds));
  const missing = operations.filter(({operation}) => !existing.has(capabilityIdFor(operation.id)) || !declared.has(capabilityIdFor(operation.id)));
  if (!missing.length) return {...current, added: []};
  const next = clone(current.space);
  const added = [];
  for (const {operation} of missing) {
    const id = capabilityIdFor(operation.id);
    const basis = operationSourceBasis(current.space, operation);
    if (!basis.length) {
      throw fail('DIRECT_RELEASE_SOURCE_BASIS_MISSING',
        `Operation ${operation.id} has no source reference, so its capability cannot be projected without inventing a basis.`, {objectId: operation.id});
    }
    if (!existing.has(id)) { next.base.capabilities.push({id, kind: 'business-operation', basis}); existing.add(id); }
    if (!declared.has(id)) { next.scope.deliveryCapabilityIds.push(id); declared.add(id); }
    added.push(id);
  }
  next.events.push({id: `event.capability-projection.${current.space.revision + 1}`, kind: 'space_capabilities_projected',
    acceptedBy: 'server', atRevision: current.space.revision, recordedAt: nowIso(), capabilityIds: [...added].sort(),
    basis: 'one structural capability per declared native operation; no new business meaning'});
  const checked = validateSpace(next);
  if (!checked.valid) throw fail('DIRECT_RELEASE_CAPABILITY_PROJECTION_INVALID',
    'The projected capability declarations violate the native Space contract.', {diagnostics: checked.diagnostics});
  return {space: next, added};
}

function locateClauseSpan(space, clause) {
  for (const sourceId of list(clause.sourceIds)) {
    const source = list(space.sources).find(item => item.id === sourceId);
    if (!source || typeof source.text !== 'string') continue;
    const start = source.text.indexOf(clause.text);
    if (start < 0) continue;
    return {sourceId, start, end: start + clause.text.length, text: clause.text};
  }
  return null;
}

function mappingAnchorFor({kind, operation}) {
  if (kind === 'command') {
    if (list(operation.effects).length) return {slot: 'writes', path: '/effects/0'};
    if (record(operation.guard)) return {slot: 'allows', path: '/guard'};
    return null;
  }
  if (record(operation.projection)) return {slot: 'observes', path: '/projection'};
  return null;
}

export function directPresentationBinding({kind, operation}) {
  const controlsFor = fields => list(fields).flatMap(field => {
    const control = CONTROL_BY_KIND[field?.valueType?.kind] ?? null;
    return control ? [{controlId: boundedId(`control.direct.${slug(operation.id)}.${slug(field.id)}`), fieldId: field.id, control}] : [];
  });
  const inputs = controlsFor(clientInputs(operation))
    .map(({controlId, fieldId, control}) => ({controlId, inputFieldId: fieldId, control}));
  const results = kind === 'query' ? controlsFor(operation.resultType?.elementType?.fields) : [];
  return {schema: 'aisep-rdl-presentation-binding/1', id: presentationBindingIdFor(operation.id),
    kind: kind === 'query' ? 'query-list' : 'command-form', controlId: boundedId(`control.direct.${slug(operation.id)}`),
    label: operation.name ?? operation.id, targetObjectId: operation.id,
    actionId: kind === 'command' ? operation.id : null, queryId: kind === 'query' ? operation.id : null,
    inputFields: inputs, resultFields: results, columnFieldIds: results.map(field => field.fieldId), messageEntries: []};
}

// Keep criteria the reviewer has already edited when a new application source is added.
function processAcceptance(space, operation, kind, controls) {
  const zh = /\p{Script=Han}/u.test(space.sources[0]?.text ?? '');
  const label=value=>trialCaption(value,{locale:zh?'zh-CN':'en'});
  const name = label(refText(operation.name ?? operation.id));
  const roles = list(operation.allowedRoles).map(id => label(space.base.model.roles.find(role => role.id === id)?.name ?? id));
  const audience = roles.join(zh ? '、' : ', ') || (zh ? '所有人' : 'Anyone');
  if(kind==='query'&&!roles.length)return zh?`游客可直接查看「${name}」，查询不会改动记录。`:
    `Anyone can view “${name}” without signing in. A read leaves the records unchanged.`;
  const surface=space.presentation?.surface;
  if(surface?.kind==='transfer'){
    const op=operation.id.split('.').at(-1),keys=surface.keys.join(zh?'、':', '),date=surface.inTransit;
    if(op.startsWith('stock'))return zh?`${audience}按${keys}区分库存，入库数量须为正整数。保留每笔流水和时间。`:
      `${audience} checks in positive whole units by ${keys}. Keep a dated journal for every entry.`;
    if(op.startsWith('move'))return zh?`${audience}调拨到其他地点，${date?'先扣出并记在途，收货才入账':'同时扣减来源库存和增加对方库存'}。库存不足、数量无效或同地调拨均不记账。`:
      `${audience} transfers to another location. ${date?'Debit now, credit only on receipt.':'Debit and credit together.'} Reject insufficient stock, invalid quantities and same-site transfers without writing.`;
    if(op.startsWith('receive'))return zh?`仅${audience}可接收发往本地的在途库存。按原调拨数量收货，不能重复入账，已完成的调拨不变。`:
      `Only ${audience} can receive an incoming shipment here, once and in full. Completed transfers remain settled.`;
  }
  if(surface?.kind==='reviewForm'){
    const tr=(cn,en)=>zh?cn:en;
    const op=operation.id.split('.').at(-1),{editor,reviewer,key,item,fields,recheck,approved}=surface;
    if(op==='register'&&surface.direct)return tr(`${editor}填写${[key,...fields.map(f=>f.name)].join('、')}后提交给${reviewer}。${key}不能重复，每次提交保留版本。`,
      `${editor} submits ${item} to ${reviewer}. Keep ${key} unique and preserve each submitted version.`);
    if(op==='return')return tr(`${reviewer}退回待审${item}须填写原因，每次退回意见都可查看。空白原因不改变状态。`,`${reviewer} returns a pending ${item} with a required reason. Retain every note. A blank reason changes nothing.`);
    if(op==='submit')return tr('仅原经办人可修改后重新提交。其他记录不受影响。','Only the original editor may revise and resubmit. Other records stay intact.');
    if(op==='approve')return tr(`仅${reviewer}能通过待审${item}，通过后标为「${approved??'已通过'}」。`, `Only ${reviewer} can approve a pending ${item}. Mark it ${approved??'approved'}.`);
    if(op==='revise'&&recheck)return tr(`只有原提交人能修改已通过的${item}。${recheck.join('、')}实际变化后须重新送审，其他修改和原样保存保留通过状态。`,
      `Only the author can edit an approved ${item}. Actual changes to ${recheck.join(', ')} require another review. Keep approval for other edits or unchanged values.`);
    if(op==='save')return tr('原经办人可保存修改。送审后的内容只读。','The original editor may save edits. Pending entries are read-only.');
  }
  if(surface?.kind==='pulse'){
    const tr=(cn,en)=>zh?cn:en;
    if(kind==='query')return surface.save?tr(`${audience}可重新载入已保存的组合。同名组合各自保留。`,`${audience} can load each saved pattern, including namesakes.`):
      tr('打开时不会自动播放，也没有以前的播放记录。','Opening does not start playback or load past patterns.');
    return tr(`${audience}选择 ${surface.steps} 格中的亮格，${surface.adjustable?'可调整速度，初始':'速度为'}每分钟 ${surface.bpm} 格，${surface.loop?'循环播放':'播放一轮后停止'}。${surface.sound?'亮格发声，可静音。':'只亮灯，不发声。'}${surface.save?'填写名称后才能另存组合。':'仅在当前页面播放，不保存组合。'}`,
      `${audience} chooses active steps among ${surface.steps}. ${surface.adjustable?'Adjust the rate from an initial':'Fixed rate of'} ${surface.bpm} steps per minute. ${surface.loop?'Repeat until stopped.':'Stop after one pass.'} ${surface.sound?'Active steps sound unless muted.':'Lights only.'} ${surface.save?'Save only after entering a name.':'Play locally without storing patterns.'}`);
  }
  if(surface?.kind==='worksheet'&&!surface.journal){
    const tr=(cn,en)=>zh?cn:en;
    if(operation.id==='action.interaction.run'){
      const fields=surface.inputs.map(f=>f.label+(f.whole?tr('（整数）',' (whole)'):'')+(f.min!=null?` ≥ ${f.min}`:'')+(f.max!=null?` ≤ ${f.max}`:'')).join(tr('、',', '));
      const formulas=surface.outputs.map(o=>`${o.label} = ${worksheetFormula(surface,o.formula,tr)}`).join(tr('。','. '));
      return tr(`${audience}填写${fields}即可试算。确认才保存，输入不符不写入。`,`${audience} enters ${fields} to calculate. Save only on confirmation. Invalid inputs leave records unchanged. `)+formulas;
    }
    if(operation.id==='action.interaction.edit')return tr('修改选中的方案后重新计算，同名方案不受影响。','Recalculate the selected estimate, leaving namesakes unchanged.');
    if(operation.id==='query.interaction.rows')return tr('查看每份已保存的方案和试算结果，刷新后保留。','Read saved estimates and results after a refresh.');
  }
  if(surface?.kind==='worksheet'&&surface.journal){
    const tr=(cn,en)=>zh?cn:en;
    const {journal,inputs,outputs,rateSchedule}=surface;
    if(operation.id==='action.interaction.run'){
      const labels=inputs.map(f=>f.label+(f.whole?tr('（整数）',' (whole)'):'')+(f.min!=null&&f.max!=null?` ${f.min}–${f.max}`:'')).join(tr('、',', '));
      const day=rateSchedule?.at(-1)?.dayLabel??journal.date;
      const formulas=outputs.map(o=>`${o.label} = ${worksheetFormula(surface,o.formula,tr)}`).join(tr('。','. '));
      const base=rateSchedule?tr('原价按以下规则计算。','Initial calculation. '):'';
      return [tr(`${audience}填写${journal.item}名称、${day}和${labels}。输入不符不记账。`,`${audience} enters a ${journal.item} name, ${day} and ${labels}. Reject invalid entries.`),
        base+formulas,...worksheetRates(surface,tr),...(rateSchedule?[tr('已结算记录保持原金额','Keep prior charges unchanged')]:[])].join(' ');
    }
    if(operation.id==='action.interaction.edit')return tr(`${audience}只修改选中的${journal.item}，同名记录分别保留。`+(rateSchedule?'修改时沿用原有计价版本。':''),
      `${audience} edits only the selected ${journal.item}. Keep namesakes distinct.`+(rateSchedule?' Keep the original pricing version.':''));
    if(operation.id==='query.interaction.rows'&&journal.total){
      const item=outputs.find(o=>o.key===journal.total);
      return tr(`${audience}可查看每笔${journal.item}，按每笔显示的${item.label}合计，刷新后保留。`,`${audience} can read saved ${journal.item} records and the total of displayed ${item.label} after refresh.`);
    }
  }
  if(controls&&kind==='command'){
    const form=controls.describe(operation,label);
    return zh?`${audience}${form?form+'，':''}执行「${name}」。条件不符时拒绝，原记录不变。`:
      `${audience}: ${form?form+'; ':''}perform “${name}”. Refuse unmet conditions without changing records.`;
  }
  const workspace=space.id==='space.llm.workspace';
  const fields = clientInputs(operation).filter(f=>!operation.id.startsWith('action.collection.')||!f.id.endsWith('.rowId')).filter(f=>workspace?!/\.(?:id|parentId)$/u.test(f.id):!['flow','register'].includes(surface?.kind)||!/[.](?:id|event|at)$/u.test(f.id))
    .map(field => label(field.name)).filter(Boolean).join(zh ? '、' : ', ');
  if(workspace&&kind==='command'&&operation.inputFields?.some(f=>f.id.endsWith('.parentId'))){
    const model=space.base.model,index=Number(operation.id.split('add').at(-1));
    const parent=model.entities.find(e=>e.id==='entity.work.r0')?.name;
    const rule=projectedCapacity(model,index);
    const field=(i,key)=>model.actions.find(a=>a.id===`action.work.add${i}`)?.inputFields.find(f=>f.id===`add${i}.${key}`)?.name;
    const cap=rule?.limit??(rule?.limitField?field(0,rule.limitField):null);
    const measure=rule?.sum?field(index,rule.sum):null;
    const limit=cap?zh?`每个「${parent}」${measure?`累计「${measure}」`:'的明细数'}最多 ${cap}，超出时拒绝写入，其他记录不受影响。`:
      `Limit ${measure?`total “${measure}”`:'entry count'} to ${cap} per “${parent}”. Reject excess without affecting other records.`:'';
    const excluded=rule?.excludeFlag?(zh?'已标记为排除状态的明细不计入上限。':'Exclude entries in the exempt state from this limit.'):'';
    if(parent)return zh?`${audience}可为所选「${parent}」执行「${name}」，填写${fields}。找不到对应记录时不写入。${limit}${excluded}`:
      `${audience} can perform “${name}” for the selected “${parent}” with ${fields}. Refuse a missing parent. ${limit} ${excluded}`.trim();
  }
  if(workspace&&kind==='query'&&operation.inputFields?.some(f=>f.id.endsWith('.parentId'))){
    const parent=space.base.model.entities.find(e=>e.id==='entity.work.r0')?.name;
    if(parent)return zh?`${audience}可查看所选「${parent}」的「${name}」，同名记录各自独立，未授权访问应被拒绝。`:
      `${audience} can see “${name}” for the selected “${parent}” only. Keep same-name records separate and refuse unauthorized access.`;
  }
  if(surface?.kind==='register'&&operation.id.startsWith('action.interaction.threshold')){
    const signal=surface.signals[Number(operation.id.split('threshold').at(-1))-1];
    return zh?`${audience}可调整「${signal.label}」的阈值，初始值为 ${signal.value}。修改后按新值判断，已有记录保持不变。`:
      `${audience} can adjust the threshold for “${signal.label}” from its initial value of ${signal.value}. Reevaluate the indicator without changing saved entries.`;
  }
  if (kind === 'query') return zh ? `${audience}可查看「${name}」，查询结果应反映最新操作，未授权访问应被拒绝。`
    : `${audience} can view “${name}”. Show the latest results and refuse unauthorized access.`;
  return zh ? `${audience}可执行「${name}」${fields ? `，填写${fields}` : ''}。角色或业务条件不符时拒绝操作，保留原有数据。`
    : `${audience} can perform “${name}”${fields ? ` with ${fields}` : ''}. Refuse the wrong role or unmet conditions without changing data.`;
}

/** Provisional criteria derived from the same specification, for review. */
// An operation keeps its ID across revisions. A later source can change its
// fields or guards. Replace only words traceable to the local suggestion the
// reviewer saw. Never infer ownership from an acceptance ID or its wording.
function reviewedDefaults(projectDir,space){
  if(!projectDir)return new Map();
  const event=list(space.events).findLast(e=>e.kind==='space_acceptance_reviewed');
  const saved=readReleaseSuggestion(projectDir,event?.suggestionHash);
  if(!saved||saved.model?.provider!=='local'||saved.model?.model!=='process-compiler')return new Map();
  const {hash,...record}=saved;
  if(hash!==event.suggestionHash||canonicalHash(record)!==hash)return new Map();
  return new Map(list(saved.contract?.acceptance).map(item=>[item.id,item.text]));
}

function directAcceptance({space, candidate, operations, sources,projectDir}) {
  const zh=/\p{Script=Han}/u.test(space.sources[0]?.text??'');
  const controls=reviewControls(space,candidate,zh);
  const rules=space.presentation?.surface||space.presentation?.activity?new Map():nativeRuleLabels(candidate,zh);
  let defaults;
  return operations.map(({kind, operation}) => {
    const declared = list(operation.sourceRefs).filter(id => sources.has(id));
    const sourceRefs = declared.length ? declared : list(space.scope.sourceIds).filter(id => sources.has(id));
    const id = acceptanceIdFor(operation.id);
    const previous = list(space.base.model.acceptance).find(entry => entry.id === id);
    if(previous && !sourceRefs.some(ref=>sources.get(ref)?.kind==='feedback'&&!previous.sourceRefs.includes(ref)))return clone(previous);
    const notes=[...new Set([...(controls?.lines.get(operation.id)??[]),...(rules.get(operation.id)??[])])].map(line=>line.replace(/[.。]+$/u,''));
    const scope=space.id==='space.llm.rules'&&kind==='query'?queryScopeCriterion(candidate,operation,zh):null;
    const text=(scope??processAcceptance(space,operation,kind,controls))+(notes.length?' '+notes.join(zh?'。':'. ')+(zh?'。':'.'):'');
    if(previous){
      defaults??=reviewedDefaults(projectDir,space);
      const original=defaults.get(id);
      const refreshed=original&&previous.text.includes(original)
        ?previous.text.replace(original,()=>text)
        :previous.text.includes(text)?previous.text:previous.text+'\n'+(zh?'变更后请核对　':'Review after the change · ')+text;
      return {...clone(previous),text:refreshed,sourceRefs:[...new Set([...previous.sourceRefs,...sourceRefs])]};
    }
    return {id,text,sourceRefs:[...new Set(sourceRefs)],scenarioIds:[]};
  });
}

/** Deterministic relevance of an operation name to a source clause (token overlap). */
function clauseTokens(...values) {
  const tokens = new Set();
  for (const value of values) for (const token of String(value ?? '').toLowerCase().match(/[a-z0-9]+/gu) ?? []) {
    if (token.length >= 3) tokens.add(token);
  }
  for (const value of values) for (const word of String(value ?? '').match(/\p{Script=Han}+/gu) ?? []) {
    const chars = Array.from(word);
    for (let i = 1; i < chars.length; i++) tokens.add(chars[i - 1] + chars[i]);
  }
  return tokens;
}

function operationRelevance(operation, haystack) {
  return [...clauseTokens(operation.name ?? operation.id)].filter(token => haystack.has(token)).length;
}

/** Semantic plans: one exact-source plan per ledger obligation, mapped to the closest operation. */
function directSemanticPlans({space, obligations, clauses, operations, acceptanceOf, presentationEffects}) {
  const plans = [];
  const obligationForQuery = new Map();
  for (const obligation of obligations) {
    const clause = clauses.get(obligation.clauseId);
    if (!clause) throw fail('DIRECT_RELEASE_SOURCE_CLAUSE_MISSING', `Source obligation ${obligation.id} has no source clause.`, {objectId: obligation.id});
    const span = locateClauseSpan(space, clause);
    if (!span) throw fail('DIRECT_RELEASE_SOURCE_SPAN_MISSING', `Source clause ${clause.id} cannot be located verbatim inside its original source.`, {objectId: clause.id});
    const basis = new Set(list(obligation.basis));
    // An explicit presentation change belongs to the named query even when
    // the ledger calls it a behavior. It does not authorize new query access.
    const interaction = presentationEffects.find(e=>list(obligation.objectRefs).includes(e.queryId) &&
      [e,...list(e.priorSources)].some(s=>basis.has(s.sourceId) && (s.quote.includes(clause.text) || clause.text.includes(s.quote))));
    const observation = space.id==='space.llm.process' && /查看|统计|查询|报表|汇总|明细|\b(?:show|view|report|list|summary|totals?)\b/iu.test(clause.text);
    // A UI change can be a behavior backed only by a query. Preserve the
    // exact source and target instead of attributing it to an unrelated write.
    const refs = new Set(list(obligation.objectRefs));
    const referenced = operations.filter(({operation})=>refs.has(operation.id) && list(operation.sourceRefs).some(id=>basis.has(id)));
    const viewFeedback = referenced.length>0 && referenced.every(item=>item.kind==='query') &&
      space.sources.some(source=>source.id===span.sourceId && source.kind==='feedback');
    const preferredKind = obligation.kind === 'observation' || observation ? 'query' : 'command';
    const haystack = clauseTokens(clause.text, obligation.text);
    const ranked = (viewFeedback ? referenced : operations).filter(entry=>!interaction || entry.kind==='query' && entry.operation.id===interaction.queryId)
      .map((entry, index) => ({entry, index,
      score: operationRelevance(entry.operation, haystack),
      kindMatch: entry.kind === preferredKind ? 1 : 0,
      supports: list(entry.operation.sourceRefs).some(id => basis.has(id)) ? 1 : 0}))
      .sort((left, right) => right.kindMatch - left.kindMatch || right.supports - left.supports
        || right.score - left.score || left.index - right.index);
    let chosen = null;
    for (const candidate of ranked) {
      const anchor = mappingAnchorFor({kind: candidate.entry.kind, operation: candidate.entry.operation});
      if (anchor) { chosen = {entry: candidate.entry, anchor}; break; }
    }
    if (!chosen) throw fail('DIRECT_RELEASE_SEMANTIC_TARGET_MISSING',
      `Source obligation ${obligation.id} has no operation with a mappable effect, guard or projection.`, {objectId: obligation.id});
    const {entry, anchor} = chosen;
    const slotItem = {text: clause.text, sourceSpans: [span], interpretationIds: []};
    const plan = {schema: 'aisep-rdl-semantic-plan/1', id: `plan.direct.${slug(obligation.id)}`, obligationIds: [obligation.id],
      sourceSpans: [span], actorIds: [], operationId: entry.operation.id,
      slots: Object.fromEntries(['allows', 'writes', 'preserves', 'observes', 'exceptions']
        .map(slot => [slot, slot === anchor.slot ? [clone(slotItem)] : []])),
      mappings: [{slot: anchor.slot, targetKind: entry.kind === 'query' ? 'query' : 'command',
        objectId: entry.operation.id, path: anchor.path,
        acceptanceIds: [acceptanceOf.get(entry.operation.id)], observationIds: entry.kind === 'query' ? [entry.operation.id] : []}]};
    if (entry.kind === 'query' && !interaction && !viewFeedback && !obligationForQuery.has(entry.operation.id)) obligationForQuery.set(entry.operation.id, obligation.id);
    plans.push({plan, obligation, span, clause, interaction, viewFeedback, score: operationRelevance(entry.operation, haystack)});
  }
  // Every scoped query needs a source obligation that is typed to it, because the
  // query-access authorization is anchored to that exact obligation. Attach the
  // closest remaining obligation with an additional typed projection.
  for (const {operation} of operations.filter(item => item.kind === 'query')) {
    // Changing stored fields and their query projection adds a new source for
    // review. Using a first-version clause here prevents even an explicit
    // replacement decision from referencing the change. A display-only edit
    // or a comment mentioning a query cannot serve as that evidence.
    // A child can keep exactly the same stored fields and still depend on
    // a new parent visibility rule. Require the reviewed query change and
    // a declared change to its own store or a mandatory, keyed parent join.
    const stores=new Set([operation.source?.id]);
    if(space.id==='space.llm.workspace'&&operation.projection?.fields?.parentId){
      for(const term of requiredTerms(operation.visibility)){
        if(term.op!=='some'||term.collection?.op!=='field'||term.collection.id!=='field.work.rows0')continue;
        const linked=requiredTerms(term.predicate).some(t=>t.op==='compare'&&t.operator==='eq'&&
          t.left?.op==='get'&&t.left.fieldId==='id'&&t.left.record?.op==='variable'&&t.left.record.name===term.as&&
          t.right?.op==='get'&&t.right.fieldId==='parentId'&&t.right.record?.op==='variable'&&t.right.record.name===operation.rowVariable);
        if(linked)stores.add(term.collection.id);
      }
    }
    const related=space.events?.findLast(event=>event.kind==='space-evolution-adopted'&&event.acceptedBy==='user'&&
      event.changes?.some(c=>c.kind==='query'&&c.objectId===operation.id&&c.beforeHash!==c.afterHash&&event.reviewedChanges?.includes(c.id))&&
      event.changes?.some(c=>c.kind==='field'&&stores.has(c.objectId)&&c.beforeHash!==c.afterHash&&event.reviewedChanges?.includes(c.id)));
    const sourceId=related&&`source.evolution.${related.candidateId}`;
    const reviewed=sourceId&&list(operation.sourceRefs).includes(sourceId)&&space.sources.some(s=>s.id===sourceId&&s.kind==='feedback')&&
      related.changes.filter(c=>c.kind==='query'&&c.objectId===operation.id||c.kind==='field'&&stores.has(c.objectId))
        .every(c=>c.provenance?.sourceId===sourceId&&c.provenance?.origin==='user-stated'&&related.reviewedChanges.includes(c.id));
    const fresh=reviewed&&plans.some(item=>!item.viewFeedback&&!item.interaction&&item.span.sourceId===sourceId);
    if (obligationForQuery.has(operation.id)&&!fresh) continue;
    const ranked = plans.filter(item=>!item.interaction && !item.viewFeedback && list(operation.sourceRefs).includes(item.span.sourceId)).map((entry, index) => ({entry, index,
      score: operationRelevance(operation, clauseTokens(entry.clause.text, entry.obligation.text)),
      reviewed: fresh&&entry.span.sourceId===sourceId?1:0,
      observation: entry.obligation.kind === 'observation' ? 1 : 0}))
      .sort((left, right) => right.reviewed - left.reviewed || right.observation - left.observation || right.score - left.score || left.index - right.index);
    const selected = ranked[0]?.entry;
    if (!selected) throw fail('DIRECT_RELEASE_QUERY_AUTHORITY_BASIS_MISSING',
      `Query ${operation.id} has no source obligation that can anchor its access authorization.`, {objectId: operation.id});
    const slotItem = {text: selected.clause.text, sourceSpans: [selected.span], interpretationIds: []};
    if (!selected.plan.slots.observes.some(item => same(item.sourceSpans, [selected.span]))) selected.plan.slots.observes.push(clone(slotItem));
    if (!selected.plan.mappings.some(m=>m.targetKind==='query' && m.objectId===operation.id)) selected.plan.mappings.push({slot: 'observes', targetKind: 'query', objectId: operation.id, path: '/projection',
      acceptanceIds: [acceptanceOf.get(operation.id)], observationIds: [operation.id]});
    obligationForQuery.set(operation.id, selected.obligation.id);
  }
  return {plans: plans.map(entry => entry.plan), obligationForQuery};
}

/** A refused caller set for one query: a non-granted role, or the anonymous caller. */
function denialRolesFor(candidate, query) {
  const granted = new Set(list(query.allowedRoles));
  if (!granted.size) return []; // A public read has no role-based refusal.
  const ungranted = list(candidate.model.roles).map(role => role.id).filter(id => !granted.has(id));
  return ungranted.length ? [[ungranted[0]]] : [[]];
}

/**
 * Deterministic value for every declared query input: read from the state the released
 * trajectory actually produced, never invented. A filter column is located through the
 * compiled predicate (`compare(get(row, column), field inputId)`), so the probe query
 * observes a real record the trajectory itself created. When no row exists the input
 * falls back to the type's empty literal, which makes the expected result "no match"
 * instead of fabricating business data.
 */
function directQueryInputs({query, world}) {
  const inputs = list(query.inputFields);
  if (!inputs.length) return {};
  const sourceFieldId = query.source?.op === 'field' ? query.source.id : null;
  const rows = list(sourceFieldId ? world?.[sourceFieldId] : null).filter(record);
  const boundColumn = new Map();
  const visit = node => {
    if (Array.isArray(node)) { for (const item of node) visit(item); return; }
    if (!record(node)) return;
    if (node.op === 'compare') {
      const left = node.left?.op === 'get' && node.left.record?.op === 'variable' ? node.left.fieldId : null;
      const right = node.right?.op === 'get' && node.right.record?.op === 'variable' ? node.right.fieldId : null;
      if (left && node.right?.op === 'field' && typeof node.right.id === 'string') boundColumn.set(node.right.id, left);
      if (right && node.left?.op === 'field' && typeof node.left.id === 'string') boundColumn.set(node.left.id, right);
    }
    for (const value of Object.values(node)) visit(value);
  };
  visit(query.predicate);
  const empty = valueType => {
    const kind = valueType?.kind;
    if (kind === 'bool') return false;
    if (kind === 'integer' || kind === 'enum') return 0;
    if (kind === 'list') return [];
    return '';
  };
  const values = {};
  for (const input of inputs) {
    const column = boundColumn.get(input.id) ?? null;
    const row = column === null ? null : (rows.find(entry => entry[column] !== undefined && entry[column] !== null) ?? null);
    const observed = row === null ? null : row[column];
    values[input.id] = observed === null || observed === undefined ? empty(input.valueType) : clone(observed);
  }
  return values;
}

/** Preserve declared constraints. Derived state and query probes only check replay consistency. */
export function buildDirectReleaseScenarios({space, candidate, trajectory, queries = [], acceptanceOf}) {
  const fields = fieldIdsOf(candidate);
  const initial = buildInitialState(space, candidate, trajectory);
  const defaults = candidateDefaults(space, candidate);
  const initialWorld = {};
  for (const fieldId of fields) {
    if (Object.hasOwn(initial, fieldId)) { initialWorld[fieldId] = clone(initial[fieldId]); continue; }
    if (Object.hasOwn(defaults, fieldId)) { initialWorld[fieldId] = clone(defaults[fieldId]); continue; }
    throw fail('DIRECT_RELEASE_INITIAL_STATE_REQUIRED',
      `Field ${fieldId} has no declared default, so an independent scenario cannot declare a total initial world.`, {objectId: fieldId});
  }
  // Replay the released trajectory once (commands only) to learn the concrete state the
  // query probes will observe; that state - not invented data - binds their inputs.
  const baseProbe = clone(space);
  const baseTrajectoryId = `${trajectory.id}.direct-release-base`;
  baseProbe.trajectories = [...list(baseProbe.trajectories), {...clone(trajectory), id: baseTrajectoryId}];
  const baseRun = runTrajectory(baseProbe, candidate, baseTrajectoryId, {includeConstraintFailures: true});
  requireMatchingReplay(trajectory, baseRun);
  const observedWorld = baseRun.steps.length ? baseRun.steps[baseRun.steps.length - 1].after : initialWorld;
  const querySteps = [],workspaceRows=new Map();
  const reads=space.id==='space.llm.workspace'?workspaceReads(initialWorld,trajectory,queries,space,candidate.model):null;
  for (const query of queries) {
    const granted = [...new Set(list(query.allowedRoles))].sort();
    const examples=reads?.get(query.id)??[{input:directQueryInputs({query, world:observedWorld})}];
    // Step identities are global, so each trajectory's query probes carry its own prefix.
    const prefix = `step.direct.${slug(trajectory.id)}.${slug(query.id)}`;
    // A handoff often makes the first participant's view empty while the
    // second one's becomes populated. Read both with their original roles,
    // never by substituting a fabricated ID or merging their result sets.
    const people=new Map();
    const scoped=space.id==='space.llm.rules'&&query.predicate;
    for(const step of baseRun.steps){
      // A denied write does not imply a denied read. Check known observers
      // only for row-filtered queries their actual role is allowed to run.
      if(step.status!=='allowed'&&!(scoped&&step.status==='denied'))continue;
      if(!step.actorId||step.actorRoles.length!==1||!granted.includes(step.actorRoles[0]))continue;
      people.set(JSON.stringify([step.actorRoles[0],step.actorId]),step);
    }
    const readers=[...people.values()];
    const probes=examples.flatMap(e=>e.readers?.map(role=>({...e,role}))??[e]);
    if(scoped&&readers.length>1){
      for(const person of readers.slice(1))probes.push({...examples[0],person});
    }
    for(const [i,example] of probes.entries()){
      const participant=example.person??readers[0];
      const id=i?`${prefix}.other${i}.allowed`:`${prefix}.allowed`;
      querySteps.push({id, kind:'query',queryId:query.id,
        actorRoles:example.role?[example.role]:participant?.actorRoles??granted.slice(0,1),
        actorId:example.role?`actor.${example.role}.reader`:participant?.actorId??(reads&&granted.length?`actor.${granted[0]}.reader`:null),input:clone(example.input)});
      if(reads)workspaceRows.set(id,example.rowsFor(querySteps.at(-1)));
    }
    const [deniedRoles] = denialRolesFor(candidate, query);
    if (deniedRoles) querySteps.push({id: `${prefix}.refused`, kind: 'query', queryId: query.id,
      actorRoles: deniedRoles, actorId: null, input: clone(examples[0].input)});
  }
  const expectedExample=expectedExampleSteps(space.presentation?.surface,initialWorld,trajectory,querySteps);
  // Replay a temporary clone so the extra query observations never enter the stored Space.
  const probe = clone(space);
  const trajectoryId = `${trajectory.id}.direct-release`;
  probe.trajectories = [...list(probe.trajectories), {...clone(trajectory), id: trajectoryId,
    steps: [...list(trajectory.steps).map(step => clone(step)), ...querySteps.map(step => clone(step))]}];
  const run = runTrajectory(probe, candidate, trajectoryId, {includeConstraintFailures: true});
  requireMatchingReplay(trajectory, run);
  const declared = new Map(trajectory.steps.map(step => [step.id, step.expect]));
  const steps = run.steps.map(step => {
    const expected = declared.get(step.id);
    const base = {id: `scenario-${slug(step.id)}`, kind: step.kind === 'query' ? 'query' : 'command',
      ...(step.kind === 'query' ? {queryId: step.queryId} : {actionId: step.actionId}),
      actorRoles: [...list(step.actorRoles)], ...(Object.hasOwn(step, 'actorId') ? {actorId: step.actorId} : {}),
      input: clone(step.input)};
    if(expectedExample)return {...base,expect:expectedExample(step)};
    if(reads&&step.kind==='query')return {...base,expect:checkedWorkspaceRead(step,workspaceRows.get(step.id))};
    if (step.kind === 'query') {
      return {...base, expect: {status: expected?.status ?? step.status, rows: step.status === 'allowed' ? clone(step.rows) : null,
        reasonCodes: [...list(step.reasonCodes)], worldUnchanged: true}};
    }
    const state = expected?.worldUnchanged ? clone(step.before) : {...clone(step.after), ...clone(expected?.state ?? {})};
    return {...base, expect: {status: expected?.status ?? step.status, state, reasonCodes: [...list(step.reasonCodes)]}};
  });
  const acceptanceIds = [...new Set([...list(candidate.model.actions).map(action => acceptanceOf.get(action.id)),
    ...queries.map(query => acceptanceOf.get(query.id))].filter(Boolean))];
  const sourceRefs = [...new Set(list(space.sources).filter(source => !['transcript_archive','environment'].includes(source.kind)).map(source => source.id))];
  return [{schema: 'aisep-rdl-scenario/2', id: `scenario.direct.${slug(trajectory.id)}`,
    name: trajectory.name ?? trajectory.id,
    sourceRefs, acceptanceIds, initialWorld, steps}];
}

/** Deterministic query-access declarations resolved through the native policy basis. */
function directPermissionAcceptance({space, candidate, operations, obligations, acceptanceOf, obligationForQuery}) {
  const queries = operations.filter(entry => entry.kind === 'query').map(entry => entry.operation);
  const byObligation = new Map(list(obligations).map(obligation => [obligation.id, obligation]));
  const declarations = [];
  for (const query of queries) {
    const obligation = byObligation.get(obligationForQuery.get(query.id));
    if (!obligation) {
      throw fail('DIRECT_RELEASE_QUERY_AUTHORITY_BASIS_MISSING',
        `Query ${query.id} has no source obligation typed to it, so its access authorization cannot be anchored.`, {objectId: query.id});
    }
    const basis = requirementsQueryAccessPolicyBasis({space, query, obligationId: obligation.id});
    if (!basis) {
      throw fail('DIRECT_RELEASE_QUERY_AUTHORITY_BASIS_MISSING',
        `Query ${query.id} has no source obligation with a human source basis inside its own source references.`, {objectId: query.id});
    }
    const granted = [...new Set(list(query.allowedRoles))].sort();
    declarations.push({operationId: query.id, obligationId: obligation.id, acceptanceId: acceptanceOf.get(query.id),
      access: basis.access, allowedRoleIds: granted, deniedActorRoles: denialRolesFor(candidate, query)});
  }
  return declarations;
}

function appendBusinessCriteria(space,acceptance){
  const plan=effectiveRegister(space.presentation?.surface,space.sources);
  if(!['register','flow'].includes(plan?.kind))return;
  const zh=/\p{Script=Han}/u.test(space.sources[0]?.text??''),tr=(a,b)=>zh?a:b;
  const entry=acceptance.find(a=>a.id===acceptanceIdFor('query.interaction.rows'));
  if(!entry)return;
  const lines=[],checks=registerBusinessChecks(plan,space.sources);
  if(plan.progression){
    const g=plan.progression;
    lines.push(tr(`逐次记录成功或失败，每档至少 ${g.min} 次且${plan.calculation.label}达到 ${g.percent}% 才能达标，按序解锁。禁止跳级和使已达标记录失效。`,`Record passes and failures. Require at least ${g.min} attempts and ${g.percent}% before qualification. Reject skipped levels and changes invalidating prior qualifications.`));
    if(g.excluded)lines.push(tr(`「${plan.fields.find(f=>f.key===g.excluded).label}」另记，不计入分子或分母。`,'Separate counts do not affect the rate.'));
  }
  const diagnostics=checks.filter(c=>c.status==='conflict').map(({path,label,expected,actual})=>({code:'RELEASE_BUSINESS_MISMATCH',path,label,expected,actual,restorable:!!restoreRegisterRule(plan,space.sources,`按原需求修正「${label}」`)}));
  if(diagnostics.length)throw fail('DIRECT_RELEASE_BUSINESS_CONFLICT','Resolve the conflicting rule before drafting.',{status:409,diagnostics});
  if(plan.kind==='flow'){
    lines.push(plan.address==='person'?tr('仅发起人和指定接收人可见，其他人查询结果为空。','Only the sender and named recipient see the entry. Others receive no rows.'):
      tr('发起人只见本人记录，接收方共享队列。','Senders see their own entries. Recipients share a queue.'));
    if(plan.address==='person')lines.push(tr('正式应用由本机开通账号，通过联系码指定收件人。备注名仅保存在本机浏览器，不带入试用人员。','Use locally provisioned accounts. Address recipients by contact code. Names are local browser preferences. Trial identities stay in the prototype.'));
    if(plan.groups)lines.push(tr('群消息只对群成员可见。非成员发言被拒绝。','Only group members see group posts. Reject posts from non-members.'));
    if(plan.uniqueOn.length)lines.push(tr(`${plan.uniqueOn.join('、')}相同的申请只能确认一次。`,`Only one confirmation per ${plan.uniqueOn.join(', ')}.`));
    if(plan.pending?.length)lines.push(tr(`尚未试用，仍待单独核对 · ${plan.pending.join('、')}。`,`Pending separate validation · ${plan.pending.join(', ')}.`));
  }
  for(const c of checks){
    if(c.sourceId&&!entry.sourceRefs.includes(c.sourceId))entry.sourceRefs.push(c.sourceId);
    const pending=c.status==='unverified'?tr('待核对 · ','Check · '):'';
    if(c.path==='share.scope')lines.push(pending+(c.actual==='all'?tr('分母为全部有权查看的记录，筛选不改变比例。','Divide by all authorized records regardless of filters.'):tr('分子、分母均按当前筛选结果计算。','Use the filtered rows for both counts.')));
    else if(c.path==='share.value')lines.push(pending+tr(`${c.label}只计入「${c.actual}」，每条只计一次。`,`${c.label} counts “${c.actual}” once per record.`));
    else if(c.path.startsWith('elapsed.')){
      const e=plan.elapsed,field=plan.fields.find(f=>f.key===e.date).label;
      lines.push(pending+tr(`距${field} ${c.actual} 天时提示「${e.label}」。`,`Show “${e.label}” when days since ${field} ${c.actual}.`));
      if(e.action)lines.push(tr(`「${e.action}」只把所选记录的${field}更新为今天。`,`“${e.action}” sets ${field} to today on the selected record only.`));
    }else if(c.path.startsWith('signals.'))lines.push(pending+tr(`${c.actual} 时提示「${c.label}」。`,`Show “${c.label}” when ${c.actual}.`));
    else lines.push(`${pending}${c.label}${plan.calculation.unit?' ('+plan.calculation.unit+')':''} = ${c.actual}`);
  }
  if(plan.log?.performer)lines.push(tr(`代录时必填「${plan.log.performer}」，另行保留实际录入人。`,`Require “${plan.log.performer}” and keep the recorder separately.`));
  if(plan.log)lines.push(tr(`按所选记录累计${plan.log.item}，保留日期和操作人。${plan.log.oncePerDay?'同一记录每天只允许一次。':''}`,`Count ${plan.log.item} per selected record, keeping date and operator.${plan.log.oncePerDay?' Allow only one per day per record.':''}`));
  if(plan.latest)lines.push(tr('按对象显示日期最新的一条，同日以最后录入为准。','Show the latest date per object, breaking ties by last entry.'));
  for(const line of lines)if(!entry.text.includes(line))entry.text+='\n'+line;
}

function buildSuggestion({space, candidate,projectDir,allowDraftExamples=false}) {
  const clauses = new Map(list(space.sourceLedger?.clauses).map(clause => [clause.id, clause]));
  const obligations = list(space.sourceLedger?.obligations);
  if (!clauses.size || !obligations.length) {
    throw fail('DIRECT_RELEASE_SOURCE_LEDGER_MISSING', 'The working version has no source-clause ledger to release.');
  }
  const operations = operationsOf(candidate);
  if (!operations.length) throw fail('DIRECT_RELEASE_SCOPE_MISSING', 'The working version declares no executable command or query to release.');
  if (list(candidate.model.qualities).length) {
    throw fail('DIRECT_RELEASE_QUALITY_AUTHORING_REQUIRED',
      'Measured quality requirements need an authored measurement contract; the deterministic compiler will not invent an environment, workload or procedure.');
  }
  const sources = new Map(list(space.sources).map(source => [source.id, source]));
  const acceptance = directAcceptance({space, candidate, operations, sources,projectDir});
  appendBusinessCriteria(space,acceptance);
  const acceptanceOf = new Map(operations.map(({operation}) => [operation.id, acceptanceIdFor(operation.id)]));
  const presentationBindings = operations.map(({kind, operation}) => directPresentationBinding({kind, operation}));
  const presentationEffects = projectPresentationEffects({...candidate, presentationBindings}, {space});
  const {plans: semanticPlans, obligationForQuery} = directSemanticPlans({space, obligations, clauses, operations, acceptanceOf, presentationEffects});
  for (const effect of presentationEffects) {
    const entry = acceptance.find(item => item.id === acceptanceOf.get(effect.queryId));
    const quotes = [...list(effect.priorSources),effect].map(s=>`「${s.quote}」`).join('、');
    const criterion = `${quotes}${effect.acceptance} ${effect.rule} (${effect.columns.map(c=>c.label).join('、')})`;
    if (!entry.text.includes(criterion)) entry.text += ` ${criterion}`;
    if (!entry.sourceRefs.includes(effect.sourceId)) entry.sourceRefs.push(effect.sourceId);
  }
  // Every declared trajectory (a sole legacy trajectory or one per authored scenario) owns
  // its own observation obligations, and the release review discharges those only through
  // a specification scenario that replays the same native steps. Deriving one
  // released scenario per trajectory keeps every authored scenario covered instead of
  // silently releasing only the first one.
  const trajectories = list(space.trajectories);
  if (!trajectories.length) {
    throw fail('DIRECT_RELEASE_TRAJECTORY_REQUIRED',
      'The deterministic compiler derives replay scenarios from the native trajectory; this working version declares none.');
  }
  const queries = operations.filter(entry => entry.kind === 'query').map(entry => entry.operation);
  const provenance = same(candidate.specification?.provenance ?? null, BLANK_PROVENANCE)
    ? clone(BLANK_PROVENANCE) : clone(candidate.specification.provenance);
  const scenarios = trajectories.flatMap(trajectory =>
    buildDirectReleaseScenarios({space, candidate, trajectory, queries, acceptanceOf}));
  scenarios.push(...reviewReadback(space,candidate,acceptanceOf));
  // This is an editable proposal only. The direct release path must not
  // fill gaps, nor may a generated example be installed in the working model.
  if(allowDraftExamples)for(const {sample,action} of reversibleExamples(space,candidate,scenarios)){
    const entry=acceptance.find(a=>a.id===acceptanceOf.get(action.id));
    const refs=list(action.sourceRefs).filter(id=>sources.has(id));
    if(!entry||!refs.length||list(candidate.model.acceptance).some(a=>a.id===entry.id))continue;
    const [example]=buildDirectReleaseScenarios({space,candidate,trajectory:sample,acceptanceOf});
    example.sourceRefs=refs;
    example.acceptanceIds=[...new Set(example.steps.map(s=>acceptanceOf.get(s.actionId??s.queryId)).filter(Boolean))];
    scenarios.push(example);
    entry.text=(/\p{Script=Han}/u.test(action.name)?'系统补例，请核对是否需要这项操作。':'System example. Check whether this operation is needed.')+'\n'+entry.text;
  }
  const suggestion = {
    acceptance,
    capabilityIds: operations.map(({operation}) => capabilityIdFor(operation.id)).sort(),
    capabilityBindings: Object.fromEntries(operations.map(({operation}) => [capabilityIdFor(operation.id), [operation.id]])),
    permissionAcceptance: directPermissionAcceptance({space, candidate, operations, obligations, acceptanceOf, obligationForQuery}),
    specification: {semanticPlans, scenarios, presentationBindings, qualityMeasurements: [], provenance},
  };
  return {suggestion, operations, obligations, clauses, acceptanceOf, trajectory: trajectories[0], presentationEffects};
}

/**
 * Later system-validation contracts are derived from the native coverage
 * diagnostics plus the exact reviewed source mapping; they stay pending work and
 * never claim an executed result.
 */
function deriveFutureValidation({space, suggestion, blockers}) {
  const contracts = [];
  const obligations = new Map(list(space.sourceLedger?.obligations).map(obligation => [obligation.id, obligation]));
  const nonTranscript = new Set(list(space.sources).filter(source => source.kind !== 'transcript_archive').map(source => source.id));
  for (const blocker of list(blockers)) {
    if (blocker?.code !== 'RELEASE_FUTURE_VALIDATION_COVERAGE_REQUIRED' || !blocker.objectId || !blocker.kind) continue;
    if (contracts.some(contract => contract.kind === blocker.kind)) continue;
    const plan = list(suggestion.specification.semanticPlans).find(item => list(item.obligationIds).includes(blocker.objectId));
    const mapping = plan?.mappings?.[0] ?? null;
    const obligation = obligations.get(blocker.objectId);
    const sourceIds = list(obligation?.basis).filter(id => nonTranscript.has(id));
    if (!mapping || !sourceIds.length) continue;
    contracts.push({id: `future.direct.${slug(blocker.kind)}.${slug(blocker.objectId)}`, kind: blocker.kind,
      targetIds: [mapping.objectId], sourceIds, sourceObligationIds: [blocker.objectId],
      environment: `Fixed local verification environment for ${blocker.clauseId ?? blocker.objectId}`,
      method: `Replay the confirmed release scenario for ${blocker.clauseId ?? blocker.objectId} and record the observed result`,
      criterion: 'The declared source obligation holds in the verification environment; the result stays pending until it is executed'});
  }
  return contracts;
}

/** Compile and fully validate the deterministic review packet for one working version. */
export function compileDirectReleaseContract(projectDir) {
  return compileReviewFor({...readCurrent(projectDir),projectDir});
}

function compileReviewFor(current) {
  const {suggestion, operations, presentationEffects} = buildSuggestion(current);
  let prepared = prepareRequirementsReviewSuggestion({space: current.space, candidate: current.candidate, suggestion});
  if (!prepared.ok) {
    // The native coverage diagnostic names the exact source obligations that still
    // owe a later system-validation contract; derive those from the reviewed mapping.
    const future = deriveFutureValidation({space: current.space, suggestion, blockers: prepared.diagnostics});
    if (future.length) prepared = prepareRequirementsReviewSuggestion({space: current.space, candidate: current.candidate,
      suggestion: {...suggestion, futureValidation: future}});
  }
  if (!prepared.ok) {
    throw fail('DIRECT_RELEASE_REVIEW_BLOCKED', 'The deterministic review packet failed the native preflight.',
      {status: 409, diagnostics: prepared.diagnostics, blockers: prepared.diagnostics, working: current.working});
  }
  return {working: current.working, candidate: current.candidate, space: current.space, operations,
    ...(presentationEffects.length ? {presentationEffects} : {}), suggestion, contract: prepared.contract, reviewRequired: prepared.reviewRequired};
}

// Studio owns rechecking its working trial. Keep the independent delivery
// reader free of prototype dependencies and never recheck just for browsing.
export function actStudioReleaseReview(projectDir,body,options){
  const result=actReleaseReview(projectDir,body,options);
  if(result.ok&&result.working&&result.working.revision!==body.workingRevision)refreshBusinessEvidence(projectDir);
  return result;
}

// Studio can explicitly request a proposal without authorizing any review step.
export function suggestProcessReview(projectDir, body) {
  return withReplayValidationScope(()=>prepareProcessReview(projectDir,body));
}
function prepareProcessReview(projectDir,body){
  const current = requireDirectReleaseWork(projectDir, body);
  const review = readReleaseReview(projectDir);
  if (!review.processPrototype) throw fail('PROCESS_REVIEW_UNAVAILABLE', 'Use full review for this specification.', {status:409});
  if (review.contract || review.suggestion) throw fail('PROCESS_REVIEW_EXISTS', 'Review the existing draft or reload its current version.', {status:409});
  for (const trajectory of list(current.space.trajectories)) {
    if (trajectory.steps.some(step => step.expect)) requireMatchingReplay(trajectory,
      runTrajectory(current.space, current.candidate, trajectory.id, {includeConstraintFailures: true}));
  }
  const projection = projectedCapabilities(current);
  // Validate unsupported drafts in memory before adding structural declarations to older projects.
  if (projection.added.length) compileReviewFor({...materializedProjection(projection.space, projection.added),projectDir,allowDraftExamples:true});
  const projected = projection.added.length ? projectOperationCapabilities(projectDir, current.working) : current;
  const {contract, working} = compileReviewFor({...projected,projectDir,allowDraftExamples:true});
  const comparison=reviewComparison(projected.space,projected.candidate);
  const suggestion = recordReleaseSuggestion(projectDir, working, contract, {provider:'local', model:'process-compiler', calls:0},
    {method:'process-compiler', basedOn:workingCell(current.working), addedCapabilities:projection.added,...(comparison?{comparison}:{})});
  return {ok:true, working, suggestion};
}

const reviewFailure = (stage, payload) => {
  const blocker = firstBlocker(payload?.blockers) ?? null;
  return fail(blocker?.code ?? 'DIRECT_RELEASE_REVIEW_FAILED',
    blocker?.message ?? `The native review stage ${stage} was rejected.`, {status: 409, stage, blockers: payload?.blockers ?? null});
};

/**
 * Seal one working version through the native review state machine:
 * set-acceptance → review-summary → confirm-query-access (when pending) → capture-review.
 */
export function sealDirectReleaseReview(projectDir) {
  const compiled = compileDirectReleaseContract(projectDir);
  const {contract} = compiled;
  const working = compiled.working;
  const acceptance = actReleaseReview(projectDir, {action: 'set-acceptance', workingRevision: working.revision,
    workingHash: working.hash, acceptance: contract.acceptance, reviewedAcceptance: true});
  if (acceptance.ok === false) return {ok: false, ...reviewFailure('set-acceptance', acceptance)};
  const reviewWorking = acceptance.working ?? working;
  let body = {workingRevision: reviewWorking.revision, workingHash: reviewWorking.hash,
    capabilityIds: contract.capabilityIds, ...(contract.capabilityBindings ? {capabilityBindings: contract.capabilityBindings} : {}),
    specification: contract.specification, ...(contract.permissionAcceptance ? {permissionAcceptance: contract.permissionAcceptance} : {}),
    ...(contract.sourceInputText ? {sourceInputText: contract.sourceInputText} : {})};
  let summary = actReleaseReview(projectDir, {action: 'review-summary', ...body});
  if (!summary.ok) return {ok: false, ...reviewFailure('review-summary', summary)};
  let accessConfirmed = false;
  if (list(summary.access?.entries).some(entry => entry.status !== 'confirmed')) {
    const history = readQueryAccessHistory(projectDir, readSpaceRecord(projectDir)?.space);
    const decisions = list(summary.access.entries).map(entry => ({operationId: entry.basis.operationId,
      decision: entry.status === 'requires_replacement' ? 'replace-policy' : 'confirm-source-policy',
      supersedes: entry.prior?.id ?? null,
      ...(entry.status === 'requires_replacement' ? {reason: 'Deterministic direct release adopts the current source-matched policy.'} : {})}));
    const confirmed = actReleaseReview(projectDir, {action: 'confirm-query-access', ...body, confirmedAccess: true,
      policyReviewBasisHash: summary.access.basisHash, policyHistoryHash: history.historyHash, policyDecisions: decisions});
    if (!confirmed.ok) return {ok: false, ...reviewFailure('confirm-query-access', confirmed)};
    accessConfirmed = true;
    summary = actReleaseReview(projectDir, {action: 'review-summary', ...body});
    if (!summary.ok) return {ok: false, ...reviewFailure('review-summary', summary)};
  }
  const capture = actReleaseReview(projectDir, {action: 'capture-review', ...body, sourceReviewBasisHash: summary.basisHash,
    reviewed: list(summary.sources).map(item => ({obligationId: item.id, disposition: 'confirmed'}))});
  if (!capture.ok) return {ok: false, ...reviewFailure('capture-review', capture)};
  const sealed = readSpaceRecord(projectDir)?.space;
  return {ok: true, working: workingCell(sealed ? workingIdentity(sealed) : reviewWorking), contract, capture,
    summary: {basisHash: summary.basisHash, sources: list(summary.sources).length}, accessConfirmed};
}

/**
 * Compile the default local Web+SQLite engineering environment and adopt it as
 * the next working revision through the native evolution protocol.
 */
export async function adoptDirectApplicationEnvironment(projectDir, working, {replaceExisting = false} = {}) {
  const expectedWorking = workingCell(working);
  const selected = replaceExisting ? (readApplicationEnvironmentContract(projectDir)?.selected ?? null) : null;
  const replaces = selected ? {sourceId: selected.sourceId, sourceHash: selected.sourceHash} : undefined;
  const {contract, provenance, ioBasis, authoring} = await compileEnvironmentProposal(projectDir, expectedWorking, replaces);
  const candidateId = replaces
    ? `direct-application-environment-${slug(canonicalHash(expectedWorking).slice(0, 12))}`
    : 'direct-application-environment';
  const requestId = `direct-release.${slug(canonicalHash(expectedWorking).slice(0, 24))}.environment`;
  const prepared = prepareApplicationEnvironmentFromWorking(projectDir, {candidateId, expectedWorking,
    contract, provenance, ...(replaces ? {replaces} : {}), ...(ioBasis ? {ioBasis} : {})});
  const adopted = adoptApplicationEnvironmentContract(projectDir, {candidateId, proposalHash: prepared.proposalHash,
    expectedWorking, reviewedChanges: list(prepared.changes).map(change => change.id), requestId}, {trustedUser: true});
  const space = readSpaceRecord(projectDir)?.space;
  const adoptedWorking = workingCell(space ? workingIdentity(space) : null);
  if (!adoptedWorking || adoptedWorking.revision === working.revision) {
    throw fail('APPLICATION_ENVIRONMENT_NOT_ADOPTED', 'The deterministic application environment did not advance the working revision.');
  }
  return {working: adoptedWorking, authoring};
}

export async function proposeProcessEnvironment(projectDir, expectedWorking, replaces) {
  const review = readReleaseReview(projectDir);
  if (!review.processPrototype || !review.contract) throw fail('PROCESS_REVIEW_REQUIRED', 'Review the current process before preparing the application.', {status:409});
  const next=await compileEnvironmentProposal(projectDir, expectedWorking, replaces);
  if(replaces){
    const {space}=readSpaceRecord(projectDir);
    const original=space.sources.find(source=>source.id===replaces.sourceId);
    const choice=({profile,launch,database,ioBindings,dependencies,libraries})=>({profile,launch,engine:database.engine,file:database.file,ioBindings,dependencies,libraries});
    if(!isLocalApplicationSource(space,replaces)||canonicalHash(choice(JSON.parse(original.text)))!==canonicalHash(choice(next.contract)))
      throw fail('APPLICATION_ENVIRONMENT_CUSTOM','Review the technology and storage choices before replacing this application proposal.',{status:409});
  }
  return next;
}

async function compileEnvironmentProposal(projectDir, expectedWorking, replaces) {
  const {compileApplicationContractDraft} = await import('./application-contract-compiler.mjs');
  const context = readApplicationEnvironmentAuthoringContext(projectDir, expectedWorking, replaces);
  const defaults = trustedDefaults(context);
  const draft = compileApplicationContractDraft(context, defaults);
  const completed = completeContract(draft, context, defaults);
  const current = readApplicationEnvironmentAuthoringContext(projectDir, expectedWorking, replaces);
  if (current.inputHash !== context.inputHash) {
    throw fail('APPLICATION_ENVIRONMENT_BINDING_STALE', 'The reviewed source or semantic closure changed while compiling the application environment.');
  }
  const provenance = {origin: 'ai-decided', basisType: 'engineering-choice',
    rationale: `Deterministic direct compiler projection of the reviewed working revision ${expectedWorking.revision} and source/semantic closure ${context.inputHash}: one local Web+SQLite application package with fixed authentication, maintained guide and independent suite pins. No model call and no business semantics were added.`};
  return {...completed, provenance, authoring: {source: 'deterministic-direct-compiler', calls: 0,
    replaced: Boolean(replaces), contractHash: canonicalHash(completed.contract), inputHash: context.inputHash}};
}

/**
 * Fast confirm: the whole r1 → environment → r2 → confirm → development-input
 * pipeline with zero model calls.
 */
export async function actDirectReleaseConfirm(projectDir, body, {onReleaseAdopted} = {}) {
  try {
    if (body?.confirmed !== true) {
      throw fail('REQUIREMENTS_CONFIRMATION_INVALID', 'Explicitly confirm the scope of the current version.', {status: 400});
    }
    const current = requireDirectReleaseWork(projectDir, body);
    // Check the original working version before projecting capabilities or writing review records.
    for (const trajectory of list(current.space.trajectories)) {
      if (trajectory.steps.some(step => step.expect)) requireMatchingReplay(trajectory,
        runTrajectory(current.space, current.candidate, trajectory.id, {includeConstraintFailures: true}));
    }
    const projected = projectOperationCapabilities(projectDir, workingCell(current.working));
    const stages = {capabilityProjection: {added: projected.added, working: workingCell(projected.working)}};
    const first = sealDirectReleaseReview(projectDir);
    if (!first.ok) return first;
    stages.review = {working: first.working, captureHash: first.capture.hash, accessConfirmed: first.accessConfirmed};
    let working = first.working;
    if (body.includeApplicationEnvironment !== false) {
      const environment = await adoptDirectApplicationEnvironment(projectDir, working,
        {replaceExisting: body.replaceApplicationEnvironment === true});
      working = environment.working;
      stages.applicationEnvironment = environment.authoring;
    }
    const second = sealDirectReleaseReview(projectDir);
    if (!second.ok) return second;
    stages.finalReview = {working: second.working, captureHash: second.capture.hash, accessConfirmed: second.accessConfirmed};
    working = second.working;
    const confirmed = actReleaseReview(projectDir, {action: 'confirm', requestId: body.requestId,
      workingRevision: working.revision, workingHash: working.hash, confirmed: true,
      capabilityIds: second.contract.capabilityIds, contractHash: second.capture.hash});
    if (!confirmed.ok) return {ok: false, ...reviewFailure('confirm', confirmed)};
    const source = readSpaceDevelopmentSource(projectDir, {baselineId: confirmed.confirmation.id, releaseHash: confirmed.hash});
    const written = writeDevelopmentInput(projectDir, source.developmentInput);
    const developmentInput = source.developmentInput;
    await onReleaseAdopted?.({projectDir, baselineId: confirmed.confirmation.id, releaseHash: confirmed.hash,
      developmentInput, written});
    return {ok: true, confirmed: true, fastConfirm: true, working,
      baselineId: confirmed.confirmation.id, releaseHash: confirmed.hash,
      developmentInputHash: written.sha256, inputHash: developmentInput.inputHash,
      tasks: list(developmentInput.tasks).length, stages,
      applicationProfile: developmentInput.applicationProfile ? {
        profileHash: developmentInput.applicationProfile.profileHash,
        schema: developmentInput.applicationProfile.schema,
        operations: list(developmentInput.applicationProfile.contract?.http?.operations).length,
        files: list(developmentInput.applicationProfile.contract?.package?.files).length} : null};
  } catch (error) {
    throw normalizeDirectReleaseStatus(error);
  }
}

