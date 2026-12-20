// space/hci/projection.mjs — 面向业务负责人的工作台投影（HCI-CONTRACT §2）。
//
// 纯确定性：只读 space / 既有 space view / 候选域 / governance / delivery；不写盘、不联网。
// 输出严格按 `aisep-hci-workbench/1` 字段：业务能力聚合、业务要求（来源台账优先 + 旧空间
// fallback）、要求↔规则↔保存回看↔场景↔原型↔承诺关系、任务派生、三状态轴、六门槛业务文案、
// 原型绑定与决策视图。`generatedAt` 由调用方补充。
import {canonicalHash} from '../../identity.mjs';
import {spaceIdentity} from '../schema.mjs';
import {buildCandidates, resolveProposedAssignment} from '../materialize.mjs';
import {
  READBACK_CODES,
  analyzePersistReadback,
  evaluateReadbackRequirement,
  isPersistReadbackRequirement,
  labelTokens,
} from './readback.mjs';
import {buildScenarios} from './scenarios.mjs';
import {buildObservationContracts} from './observation.mjs';

export const WORKBENCH_SCHEMA = 'aisep-hci-workbench/1';
export const CHANGE_PREVIEW_SCHEMA = 'aisep-hci-change-preview/1';

const arrayOf = value => (Array.isArray(value) ? value : []);
const compareUnits = (left, right) => (left < right ? -1 : left > right ? 1 : 0);
const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const clone = value => structuredClone(value);

const BUSINESS_TERMS = Object.freeze([
  '保存', '记录', '标记', '回看', '列表', '查询', '历史', '接单', '发货', '库存', '数量',
  '权限', '角色', '逾期', '审批', '金额', '上限', '部分', '整单', '补货', '归还', '借阅',
  '读者', '馆员', '员工', '经理', '付款', '订单', '超卖', '库存', '拒绝', '通过', '标记',
]);
const CONDITION_WORDS = /如果|当|超过|不足|无库存|缺货|逾期|拒绝|低于|高于|以上|以下/;
const TIME_WORDS = /接单时|补货后|归还后|以后|当前|之后|当时|保存接单时/;
const EXCEPTION_WORDS = /除非|例外|不包含|不包括|不接受/;
const SUBJECT_WORDS = /用户|读者|员工|馆员|业务负责人|操作员|经理|财务|销售|仓库|审批人/;

const GATE_LABELS = Object.freeze({
  nonEmpty: "Feasible option available",
  covered: "Required items addressed",
  stable: "Unresolved choices do not change the result",
  authorized: "Decisions authorized",
  evidenceReady: "Checks completed and bound to the current version",
  sourceCovered: "Sources traceable and interpretations reviewed",
});
const GATE_BUSINESS_TEXT = Object.freeze({
  nonEmpty: "At least one feasible option satisfies the current rules.",
  covered: "Required structure, decisions, observations and verification items for this stage have been addressed.",
  stable: "Remaining choices do not change the currently committed result.",
  authorized: "Relevant business decisions have effective confirmation.",
  evidenceReady: "Checks required for this stage are complete and bound to the current version.",
  sourceCovered: "Original sources are traceable and required interpretation reviews are complete.",
});
const GATE_KEYS = Object.freeze(['nonEmpty', 'covered', 'stable', 'authorized', 'evidenceReady', 'sourceCovered']);
const OWNER_ORDER = Object.freeze({user: 0, system: 1});
const TASK_ORDER = Object.freeze({ 'review-interpretation': 0, decide: 10, accept: 20, 'repair-readback': 25, 'system-fix': 30, verify: 35, 'verify-observation': 36, 'review-change': 40 });
const STATUS_LABELS = Object.freeze({
  'needs-review': "Review required",
  'needs-decision': "Decision required",
  'system-working': "System working",
  blocked: "Repair required",
  'can-try': "Ready to try",
  'can-review': "Ready to review",
  recheck: "Recheck after changes",
  'not-started': "Not started",
});

function humanizeId(id) {
  const tail = String(id ?? '').split('.').at(-1) ?? String(id ?? '');
  return tail.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[-_]+/g, ' ').trim() || String(id ?? '');
}
function tailSlug(id) {
  const tail = String(id ?? '').split('.').at(-1) ?? 'item';
  return tail.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'item';
}
function truncateText(text, limit = 40) {
  const value = String(text ?? '').replace(/^[\s。！？!?；;、,，.]+|[\s。！？!?；;、,，.]+$/g, '');
  const chars = [...value];
  return chars.length <= limit ? value : `${chars.slice(0, limit - 1).join('')}…`;
}
function businessTextOf(value) {
  return String(value ?? '').trim();
}
function tokenSetForText(text) {
  const set = new Set();
  const value = String(text ?? '');
  for (const term of BUSINESS_TERMS) if (value.includes(term)) set.add(term);
  for (const token of labelTokens({text: value})) set.add(token);
  return set;
}
const intersects = (left, right) => {
  const rightSet = right instanceof Set ? right : new Set(right ?? []);
  for (const token of left ?? []) if (rightSet.has(token)) return true;
  return false;
};

// ---------------------------------------------------------------------------
// §2.6 工作候选选择
// ---------------------------------------------------------------------------
/** Choose the deterministic working candidate (§2.6). Adds `assumed` to the candidate. */
export function chooseWorkingCandidate(candidates, space = null) {
  const list = Array.isArray(candidates) ? candidates : arrayOf(candidates?.candidates);
  const valid = list.filter(candidate => candidate && candidate.valid !== false);
  if (!valid.length) return null;
  if (space?.proposedAssignment) {
    const assignment = resolveProposedAssignment(space);
    if (!assignment) return null;
    const key = canonicalHash(assignment);
    const exact = valid.find(candidate => canonicalHash(candidate.assignment) === key);
    const assumed = arrayOf(space.holes).some(hole => hole.status !== 'resolved' && Object.hasOwn(assignment, hole.id));
    return exact ? {...exact, assumed, proposalBasis: space.proposedAssignment.basis} : null;
  }
  if (valid.length === 1) return {...valid[0], assumed: false};
  const provisional = arrayOf(space?.holes).filter(hole => hole.provisionalAlternativeId);
  const score = candidate => provisional.filter(hole => candidate.assignment?.[hole.id] === hole.provisionalAlternativeId).length;
  const sorted = [...valid].sort((left, right) => score(right) - score(left) || compareUnits(String(left.key ?? left.id), String(right.key ?? right.id)));
  return {...sorted[0], assumed: true};
}

function normalizeBaselines(baselines) {
  const list = Array.isArray(baselines) ? baselines : arrayOf(baselines?.acceptedBaselines);
  return list.filter(isPlainObject).map(baseline => ({
    ...clone(baseline),
    scope: {
      stageIds: [...arrayOf(baseline.scope?.stageIds)],
      capabilityIds: [...arrayOf(baseline.scope?.capabilityIds)],
    },
    artifactIds: [...arrayOf(baseline.artifactIds)],
    evidenceIds: [...arrayOf(baseline.evidenceIds)],
    decisionIds: [...arrayOf(baseline.decisionIds)],
    summary: {
      capabilityStatuses: arrayOf(baseline.summary?.capabilityStatuses).map(entry => ({...entry})),
      residual: arrayOf(baseline.summary?.residual).map(entry => ({...entry})),
    },
  }));
}

function normalizeDelivery(delivery) {
  if (!delivery) return null;
  const bundle = delivery.bundle
    ?? (delivery.schema === 'aisep-space-delivery/1' ? delivery : null)
    ?? delivery.delivery?.bundle
    ?? null;
  const file = !bundle && isPlainObject(delivery.packageV4) ? delivery : null;
  if (!bundle && !file) return null;
  const packageV4 = bundle?.packageV4 ?? file?.packageV4 ?? null;
  const checks = bundle?.checks ?? file?.checks ?? null;
  const readiness = packageV4?.readiness ?? null;
  const assessment = packageV4?.assessment ?? null;
  const outerChecks = checks ? clone(checks) : null;
  const nested = {
    sourceAssessmentReady: Boolean(readiness?.gates?.assessment === true || assessment?.reviewCurrent === true),
    ruleAuditReady: Boolean(readiness?.gates?.ruleEvidence === true || assessment?.ruleAudit?.ok === true),
    reviewCurrent: Boolean(assessment?.reviewCurrent === true || readiness?.gates?.review === true),
  };
  const verified = Boolean(outerChecks?.packageVerified === true || bundle?.checks?.packageVerified === true);
  const consistent = verified && nested.sourceAssessmentReady && nested.ruleAuditReady && nested.reviewCurrent;
  return {
    available: true,
    verified,
    outerChecks,
    nested,
    consistent,
    note: consistent
      ? "Outer-package validation and inner-specification review are ready."
      : "Passing outer-package validation does not complete inner-specification review. Inspect the outer and inner statuses separately.",
    packageRevision: packageV4?.revision ?? null,
    specHash: packageV4?.identity?.specHash ?? null,
    bundle,
  };
}

function sourceClauses(space) {
  const ledger = isPlainObject(space.sourceLedger) ? space.sourceLedger : null;
  if (!ledger) {
    return {
      present: false,
      clauses: arrayOf(space.sources).map(source => ({
        id: `clause.${tailSlug(source.id)}`,
        sourceId: source.id,
        text: source.text ?? '',
        start: 0,
        end: String(source.text ?? '').length,
        reviewStatus: 'legacy',
        sourceIds: [source.id],
      })),
      coverage: {total: arrayOf(space.sources).length, covered: arrayOf(space.sources).length, uncoveredClauseIds: []},
      obligations: [],
    };
  }
  const obligations = arrayOf(ledger.obligations);
  const clauses = arrayOf(ledger.clauses).map(clause => {
    const related = obligations.filter(obligation => obligation.clauseId === clause.id);
    const reviewStatus = related.length
      ? (related.every(obligation => obligation.status === 'confirmed') ? 'confirmed'
        : (related.some(obligation => obligation.status === 'deferred') ? 'deferred' : 'pending'))
      : 'pending';
    return {
      id: clause.id,
      sourceId: arrayOf(clause.sourceIds)[0] ?? null,
      sourceIds: [...arrayOf(clause.sourceIds)],
      text: clause.text ?? '',
      start: clause.start ?? 0,
      end: clause.end ?? 0,
      reviewStatus,
      obligationIds: arrayOf(clause.obligationIds),
    };
  });
  return {
    present: true,
    clauses,
    coverage: {
      total: clauses.length,
      covered: clauses.filter(clause => clause.sourceIds.length > 0).length,
      uncoveredClauseIds: clauses.filter(clause => !clause.sourceIds.length).map(clause => clause.id),
    },
    obligations,
    coverageHash: ledger.coverageHash ?? null,
  };
}

// ---------------------------------------------------------------------------
// §2.1 业务能力聚合
// ---------------------------------------------------------------------------
function capabilityIdFor(prefix, id, used) {
  const base = `capability.${tailSlug(id)}`;
  let candidate = `${prefix ? `${prefix}.` : ''}${base}`;
  let counter = 2;
  while (used.has(candidate)) candidate = `${base}-${counter++}`;
  used.add(candidate);
  return candidate;
}

function buildCapabilities({candidate, requirements, relations, tasks, decisionsView}) {
  const model = candidate?.model ?? {};
  const used = new Set();
  const capabilities = [];
  const ruleToCapability = new Map();
  const fieldWriterCapability = new Map();
  const fieldIndex = new Map();
  const roleNames = new Map(arrayOf(model.roles).map(role => [role.id, role.name]));
  for (const entity of arrayOf(model.entities)) for (const field of arrayOf(entity.fields)) fieldIndex.set(field.id, {...field, entityId: entity.id});
  for (const action of arrayOf(model.actions)) {
    const capabilityId = capabilityIdFor('', action.id, used);
    const inputLabels = arrayOf(action.inputFields).map(field => field.name ?? field.id);
    const roleLabels = arrayOf(action.allowedRoles).map(id => roleNames.get(id) ?? id);
    const effectLabels = arrayOf(action.effects).map(effect => fieldIndex.get(effect.fieldId)?.name ?? effect.fieldId);
    const descriptionParts = [];
    if (inputLabels.length) descriptionParts.push(`Inputs: ${inputLabels.join(", ")}`);
    if (roleLabels.length) descriptionParts.push(`Roles: ${roleLabels.join(", ")}`);
    if (effectLabels.length) descriptionParts.push(`Updates: ${[...new Set(effectLabels)].join(", ")}`);
    capabilities.push({
      id: capabilityId,
      name: action.name ?? humanizeId(action.id),
      description: descriptionParts.join("; ") || "Business action",
      entityId: action.entityId ?? null,
      sourceActionId: action.id,
      sourceQueryId: null,
      ruleToCapability: {kind: 'action', id: action.id, capabilityId},
    });
    ruleToCapability.set(`action:${action.id}`, capabilityId);
    for (const effect of arrayOf(action.effects)) {
      if (!fieldWriterCapability.has(effect.fieldId)) fieldWriterCapability.set(effect.fieldId, capabilityId);
      const fieldKey = `field:${effect.fieldId}`;
      if (!ruleToCapability.has(fieldKey)) ruleToCapability.set(fieldKey, capabilityId);
    }
  }
  for (const query of arrayOf(candidate?.queryModule?.queries)) {
    const capabilityId = capabilityIdFor('', query.id, used);
    const sourceFieldId = query.source?.op === 'field' ? query.source.id : null;
    const writer = sourceFieldId ? fieldWriterCapability.get(sourceFieldId) : null;
    capabilities.push({
      id: capabilityId,
      name: query.name ?? humanizeId(query.id),
      description: writer ? `Read and display ${query.name ?? query.id} (linked to the write operation)` : `Read-only query ${query.name ?? query.id}`,
      entityId: sourceFieldId ? fieldIndex.get(sourceFieldId)?.entityId ?? null : null,
      sourceActionId: null,
      sourceQueryId: query.id,
      ruleToCapability: {kind: 'query', id: query.id, capabilityId},
    });
    ruleToCapability.set(`query:${query.id}`, capabilityId);
  }
  for (const constraint of arrayOf(model.constraints)) {
    const entityId = constraint.entityId ?? null;
    const writerAction = arrayOf(model.actions).find(action => action.entityId === entityId && arrayOf(action.effects).some(effect => fieldIndex.get(effect.fieldId)?.entityId === entityId));
    const capabilityId = writerAction ? ruleToCapability.get(`action:${writerAction.id}`) : capabilityIdFor('', entityId ?? constraint.id, used);
    if (writerAction) {
      if (!capabilities.some(capability => capability.id === capabilityId)) continue;
    } else {
      const entity = arrayOf(model.entities).find(entry => entry.id === entityId);
      capabilities.push({
        id: capabilityId,
        name: `${entity?.name ?? humanizeId(entityId ?? constraint.id)}Constraint`,
        description: "Business constraint",
        entityId,
        sourceActionId: null,
        sourceQueryId: null,
        ruleToCapability: {kind: 'constraint', id: constraint.id, capabilityId},
      });
    }
    ruleToCapability.set(`constraint:${constraint.id}`, capabilityId);
  }
  // attach counts / axes after requirements/tasks/decisions are computed
  const requirementList = arrayOf(requirements);
  const taskList = arrayOf(tasks);
  const decisions = arrayOf(decisionsView);
  const byId = new Map(capabilities.map(capability => [capability.id, capability]));
  for (const capability of capabilities) {
    const capabilityRequirements = requirementList.filter(requirement => requirement.capabilityId === capability.id);
    const capabilityTasks = taskList.filter(task => task.capabilityId === capability.id);
    const capabilityDecisions = decisions.filter(decision => capabilityRequirements.some(requirement => requirement.decisionRefs.some(ref => ref.decisionId === decision.id)));
    const openTasks = capabilityTasks.filter(task => task.owner === 'user' && !task.completed);
    const userTasks = capabilityTasks.filter(task => task.owner === 'user');
    const systemTasks = capabilityTasks.filter(task => task.owner === 'system');
    const broken = capabilityRequirements.some(requirement => requirement.axes?.implementation === 'failed');
    const pendingReview = capabilityRequirements.some(requirement => requirement.axes?.explanation === 'pending' || requirement.axes?.explanation === 'needs-recheck');
    const undecided = capabilityDecisions.some(decision => decision.status === 'undecided');
    const artifacts = capabilityRequirements.map(requirement => requirement.commitment ?? null).filter(Boolean);
    let status = 'can-try';
    if (broken) status = 'blocked';
    else if (pendingReview) status = 'needs-review';
    else if (undecided) status = 'needs-decision';
    else if (systemTasks.length) status = 'system-working';
    else if (artifacts.some(entry => entry.status === 'checked')) status = 'can-review';
    else if (!capabilityRequirements.length) status = 'not-started';
    const primaryTask = [...capabilityTasks].sort((left, right) => OWNER_ORDER[left.owner] - OWNER_ORDER[right.owner] || left.order - right.order || compareUnits(left.id, right.id))[0] ?? null;
    const axes = {
      explanation: pendingReview ? 'pending' : (capabilityRequirements.some(requirement => requirement.axes?.explanation === 'conflict') ? 'conflict' : 'confirmed'),
      decision: undecided ? 'undecided' : (capabilityDecisions.some(decision => decision.status === 'adopted') ? 'adopted' : (capabilityDecisions.length ? 'deferred' : 'undecided')),
      implementation: broken ? 'failed' : (capabilityRequirements.some(requirement => requirement.axes?.implementation === 'passed') ? 'passed' : (capabilityRequirements.some(requirement => requirement.axes?.implementation === 'stale') ? 'stale' : (capabilityRequirements.length ? 'pending' : 'missing'))),
    };
    capability.requirementIds = capabilityRequirements.map(requirement => requirement.id);
    capability.taskIds = capabilityTasks.map(task => task.id);
    capability.primaryTaskId = primaryTask?.id ?? null;
    capability.counts = {requirements: capabilityRequirements.length, openTasks: openTasks.length, decisions: capabilityDecisions.length};
    capability.lastCheckedAt = null;
    capability.status = status;
    capability.statusLabel = STATUS_LABELS[status] ?? status;
    capability.axes = axes;
    const summaryParts = [];
    if (openTasks.length) summaryParts.push(`${openTasks.length} items need your attention`);
    if (systemTasks.length) summaryParts.push("The system is completing checks");
    if (broken) summaryParts.push("A save/readback link is broken");
    if (!summaryParts.length) summaryParts.push(capabilityRequirements.some(requirement => requirement.axes?.implementation === 'passed') ? "The current capability is ready to try" : "Not started");
    capability.summary = summaryParts.join("; ");
    capability.ruleToCapability = capability.ruleToCapability ?? null;
    capability._mapKeys = [...ruleToCapability.entries()].filter(([, capabilityId]) => capabilityId === capability.id).map(([key]) => key);
  }
  return {capabilities, ruleToCapability, byId};
}

// ---------------------------------------------------------------------------
// §2.2 业务要求（要求卡）
// ---------------------------------------------------------------------------
function requirementFields(text) {
  const value = String(text ?? '');
  const subject = value.match(SUBJECT_WORDS)?.[0] ?? null;
  const condition = value.match(CONDITION_WORDS)?.[0] ?? null;
  const time = value.match(TIME_WORDS)?.[0] ?? null;
  const exceptions = value.match(EXCEPTION_WORDS)?.[0] ?? null;
  return {subject, object: null, condition, time, exceptions};
}

function buildRequirementSkeletons({space, view, readbackAnalysis}) {
  const sourceInfo = sourceClauses(space);
  const ledgerRequirements = [];
  const clauseById = new Map(sourceInfo.clauses.map(clause => [clause.id, clause]));
  for (const obligation of arrayOf(sourceInfo.obligations)) {
    const clause = clauseById.get(obligation.clauseId) ?? null;
    const statement = obligation.text ?? clause?.text ?? obligation.id;
    const businessText = clause?.text ?? statement;
    const interpretationStatus = obligation.status === 'confirmed' ? 'confirmed' : (obligation.status === 'deferred' ? 'needs-recheck' : 'pending');
    ledgerRequirements.push({
      id: `requirement.${obligation.id}`,
      obligationId: obligation.id,
      sourceRefs: clause ? [{
        sourceId: clause.sourceIds[0] ?? null,
        clauseId: clause.id,
        start: clause.start,
        end: clause.end,
        text: clause.text,
        status: interpretationStatus,
      }] : [],
      title: truncateText(statement),
      statement,
      businessText,
      kind: obligation.kind ?? 'behavior',
      targetStageId: obligation.targetStageId ?? null,
      interpretation: {
        text: statement,
        status: interpretationStatus,
        basis: 'user_stated',
        reviewedAt: obligation.reviewedAt ?? null,
      },
      fields: requirementFields(`${statement} ${businessText}`),
      fromLedger: true,
    });
  }
  const fallbackRequirements = [];
  if (!sourceInfo.present) {
    // 旧空间没有 sourceLedger：用户原话来源仍要投影为可核对的业务要求（保存/回看链依赖它）。
    for (const source of arrayOf(space.sources)) {
      if (!['user_stated', 'user_answer', 'feedback'].includes(source.kind)) continue;
      const statement = source.text ?? '';
      fallbackRequirements.push({
        id: `requirement.source.${tailSlug(source.id)}`,
        obligationId: null,
        sourceRefs: [{sourceId: source.id, clauseId: null, start: 0, end: String(statement).length, text: statement, status: 'pending'}],
        title: truncateText(statement),
        statement,
        businessText: statement,
        kind: 'behavior',
        targetStageId: null,
        interpretation: {text: statement, status: 'pending', basis: 'user_stated', reviewedAt: null},
        fields: requirementFields(statement),
        fromLedger: false,
      });
    }
    const scope = space.scope ?? {};
    const scopeStatement = scope.description ?? space.title ?? space.id;
    fallbackRequirements.push({
      id: 'requirement.scope',
      obligationId: null,
      sourceRefs: arrayOf(space.sources).map(source => ({
        sourceId: source.id, clauseId: null, start: 0, end: String(source.text ?? '').length, text: source.text ?? '', status: 'legacy',
      })),
      title: truncateText(scopeStatement),
      statement: scopeStatement,
      businessText: scopeStatement,
      kind: 'scope',
      targetStageId: null,
      interpretation: {text: scopeStatement, status: 'confirmed', basis: 'user_stated', reviewedAt: null},
      fields: requirementFields(scopeStatement),
      fromLedger: false,
    });
    for (const hole of arrayOf(space.holes)) {
      const statement = hole.question ?? hole.title ?? hole.id;
      fallbackRequirements.push({
        id: `requirement.decision.${hole.id}`,
        obligationId: null,
        holeId: hole.id,
        sourceRefs: arrayOf(hole.basis).filter(id => typeof id === 'string').map(sourceId => ({
          sourceId, clauseId: null, start: 0, end: 0, text: '', status: 'legacy',
        })),
        title: truncateText(statement),
        statement,
        businessText: hole.title ?? statement,
        kind: 'decision',
        targetStageId: hole.targetStageId ?? null,
        interpretation: {text: statement, status: 'pending', basis: 'user_stated', reviewedAt: null},
        fields: requirementFields(`${statement} ${hole.title ?? ''}`),
        fromLedger: false,
        holeId: hole.id,
      });
    }
    for (const obligation of arrayOf(view?.obligations)) {
      if (!['observation', 'behavior'].includes(obligation.kind)) continue;
      if (obligation.source === 'knowledge') continue;
      const statement = obligation.targetLabel ?? obligation.discharge ?? obligation.id;
      fallbackRequirements.push({
        id: `requirement.observation.${obligation.id}`,
        obligationId: obligation.id,
        sourceRefs: [],
        title: truncateText(statement),
        statement,
        businessText: obligation.targetLabel ?? statement,
        kind: 'observation',
        targetStageId: obligation.targetStageId ?? null,
        interpretation: {text: statement, status: 'pending', basis: 'engineering_derivation', reviewedAt: null},
        fields: requirementFields(`${statement} ${obligation.targetLabel ?? ''}`),
        observerTargetId: obligation.targetId ?? null,
        fromLedger: false,
      });
    }
  }
  for (const requirement of [...ledgerRequirements, ...fallbackRequirements]) {
    requirement.readback = evaluateReadbackRequirement({analysis: readbackAnalysis, kind: requirement.kind, requirementText: `${requirement.statement} ${requirement.businessText}`});
  }
  return {requirements: [...ledgerRequirements, ...fallbackRequirements], sourceInfo};
}

// ---------------------------------------------------------------------------
// §2.3 要求→规则匹配
// ---------------------------------------------------------------------------
function buildRuleObjects(candidate) {
  const model = candidate?.model ?? {};
  const objects = [];
  for (const action of arrayOf(model.actions)) {
    objects.push({
      kind: 'action', id: action.id, label: action.name ?? action.id, name: action.name ?? action.id,
      tokens: new Set([...labelTokens({id: action.id, name: action.name})]),
    });
  }
  for (const query of arrayOf(candidate?.queryModule?.queries)) {
    objects.push({
      kind: 'query', id: query.id, label: query.name ?? query.id, name: query.name ?? query.id,
      tokens: new Set([...labelTokens({id: query.id, name: query.name})]),
    });
  }
  for (const entity of arrayOf(model.entities)) {
    for (const field of arrayOf(entity.fields)) {
      objects.push({
        kind: 'field', id: field.id, label: field.name ?? field.id, name: field.name ?? field.id,
        tokens: new Set([...labelTokens({id: field.id, name: field.name}), ...labelTokens({text: entity.name ?? entity.id})]),
      });
    }
  }
  for (const constraint of arrayOf(model.constraints)) {
    objects.push({
      kind: 'constraint', id: constraint.id, label: constraint.text ?? constraint.id, name: constraint.text ?? constraint.id,
      tokens: new Set([...labelTokens({id: constraint.id, name: constraint.text})]),
    });
  }
  return objects.map((object, index) => ({...object, order: index}));
}

// 动作/查询关键词组：要求文本先看业务动作词（接单/发货/回看…），字段与约束只加分、不决定主能力。
const RULE_KEYWORD_GROUPS = Object.freeze([
  {key: 'accept', terms: Object.freeze(['接单', '接受订单', '接受', '下单', '受理', '接收入库'])},
  {key: 'ship', terms: Object.freeze(['发货', '出库', '履约', '交付', '发运'])},
  {key: 'replenish', terms: Object.freeze(['补货', '入库', '回补'])},
  {key: 'history', terms: Object.freeze(['回看', '查询', '列表', '历史', '读取', '查看'])},
  {key: 'payment', terms: Object.freeze(['付款', '支付', '收款'])},
  {key: 'approval', terms: Object.freeze(['审批', '批准', '驳回', '审核'])},
]);

function ruleKeywordScore({object, text, requirementTokens}) {
  let score = 0;
  const name = String(object.name ?? object.label ?? '');
  const loweredName = name.toLowerCase();
  // 动作/查询名称直接出现在要求文本中（如“接单”“订单列表回看”）权重最高。
  if (name.length >= 2 && text.includes(name)) score += 3;
  // 业务动作词命中：要求文本出现某组词，且 action/query 名称包含该组词。
  const textGroups = RULE_KEYWORD_GROUPS.filter(group => group.terms.some(term => text.includes(term)));
  if (object.kind === 'action' || object.kind === 'query') {
    for (const group of textGroups) {
      const nameHits = group.terms.some(term => loweredName.includes(term.toLowerCase()));
      const tokenHits = group.terms.some(term => [...object.tokens].some(token => token === term.toLowerCase()));
      if (nameHits || tokenHits) score += 2;
    }
  }
  const overlap = [...object.tokens].filter(token => requirementTokens.has(token)).length;
  if (overlap) score += Math.min(3, overlap);
  return score;
}

function matchRulesForRequirement({requirement, ruleObjects, ruleToCapability}) {
  const text = `${requirement.statement} ${requirement.businessText}`;
  const requirementTokens = tokenSetForText(text);
  const scored = ruleObjects
    .map(object => ({object, score: ruleKeywordScore({object, text, requirementTokens})}))
    .filter(entry => entry.score > 0);
  const isRule = entry => entry.object.kind === 'action' || entry.object.kind === 'query';
  const primaryEntry = [...scored]
    .filter(isRule)
    .sort((left, right) => right.score - left.score || left.object.order - right.object.order)[0] ?? null;
  const primaryCapabilityId = primaryEntry ? ruleToCapability.get(`${primaryEntry.object.kind}:${primaryEntry.object.id}`) ?? null : null;
  const fallbackCapabilityId = [...scored]
    .filter(entry => !isRule(entry))
    .sort((left, right) => right.score - left.score || left.object.order - right.object.order)
    .map(entry => ruleToCapability.get(`${entry.object.kind}:${entry.object.id}`) ?? null)
    .find(Boolean) ?? null;
  const matched = [...scored]
    .sort((left, right) => {
      const ruleDelta = (isRule(right) ? 1 : 0) - (isRule(left) ? 1 : 0);
      return ruleDelta || right.score - left.score || left.object.order - right.object.order;
    })
    .slice(0, 8)
    .map(entry => ({
      kind: entry.object.kind,
      id: entry.object.id,
      label: entry.object.label,
      relationStatus: 'bound',
      capabilityId: ruleToCapability.get(`${entry.object.kind}:${entry.object.id}`) ?? null,
    }));
  return {matched, requirementTokens, primaryCapabilityId: primaryCapabilityId ?? fallbackCapabilityId};
}

// ---------------------------------------------------------------------------
// §2.8 三状态轴
// ---------------------------------------------------------------------------
function requirementAxes({requirement, decisions, scenarios, relations, stages, baselines, workingHash, contract = null}) {
  const decisionRefs = arrayOf(requirement.decisionRefs);
  const explanation = requirement.interpretation?.status === 'confirmed' ? 'confirmed'
    : requirement.interpretation?.status === 'needs-recheck' ? 'needs-recheck'
      : requirement.interpretation?.status === 'conflict' ? 'conflict' : 'pending';
  const decision = decisionRefs.some(ref => ref.status === 'adopted') ? 'adopted'
    : decisionRefs.some(ref => ref.status === 'replaced') ? 'replaced'
      : decisionRefs.some(ref => ref.status === 'deferred') ? 'deferred' : 'undecided';
  // 观察契约是保存/回看要求的可信依据：passed → passed；failed/blocked → failed。
  if (contract) {
    return {explanation, decision, implementation: contract.status === 'passed' ? 'passed' : 'failed'};
  }
  // 只有 persist-readback / requirement-rule 断链才使“实现”轴失败；阶段未 Ready 属于正常工作流。
  const evidenceRelations = arrayOf(relations).filter(relation => relation.type === 'persist-readback' || relation.type === 'requirement-rule');
  const brokenRelation = evidenceRelations.some(relation => relation.status === 'broken');
  const missingRelation = arrayOf(relations).some(relation => relation.relationStatus === 'missing');
  const failedObservation = arrayOf(scenarios).some(scenario => arrayOf(scenario.checkpoints).some(checkpoint => checkpoint.passed === false));
  const passedObservation = arrayOf(scenarios).some(scenario => scenario.available === true && arrayOf(scenario.checkpoints).length > 0 && arrayOf(scenario.checkpoints).every(checkpoint => checkpoint.passed === true));
  const stageStatuses = arrayOf(requirement.commitment ? [requirement.commitment] : []);
  const latestBaseline = arrayOf(baselines).at(-1) ?? null;
  const stale = Boolean(latestBaseline && workingHash && latestBaseline.workingHash && latestBaseline.workingHash !== workingHash);
  let implementation = 'pending';
  if (brokenRelation || missingRelation || failedObservation) implementation = 'failed';
  else if (stale) implementation = 'stale';
  else if (passedObservation && stageStatuses.some(entry => entry.status === 'checked')) implementation = 'passed';
  else if (arrayOf(requirement.ruleRefs).length) implementation = 'pending';
  else implementation = 'missing';
  void decisions; void stages;
  return {explanation, decision, implementation};
}

// ---------------------------------------------------------------------------
// §2.7 任务派生
// ---------------------------------------------------------------------------
function buildTasks({requirements, capabilities, decisionsView, relations, stages, baselines, workingHash, packageInfo, observationContracts = []}) {
  const tasks = [];
  const contractByRequirementId = new Map(arrayOf(observationContracts).map(contract => [contract.requirementId, contract]));
  const add = task => {
    const key = `${task.capabilityId ?? 'global'}:${task.kind}:${task.target?.kind ?? 'none'}:${task.target?.id ?? task.requirementId ?? task.stageId ?? ''}`;
    if (tasks.some(entry => entry._key === key)) return;
    tasks.push({...task, _key: key});
  };
  for (const requirement of requirements) {
    if (['pending', 'needs-recheck'].includes(requirement.interpretation?.status)) {
      add({
        kind: 'review-interpretation',
        title: `Review the interpretation of "${requirement.title}"`,
        reason: requirement.interpretation?.status === 'needs-recheck' ? "The interpretation needs review against the current version." : "The source interpretation is not confirmed.",
        owner: 'user',
        capabilityId: requirement.capabilityId,
        requirementId: requirement.id,
        target: {kind: 'requirement', id: requirement.id},
        actions: [{
          id: 'review-source',
          label: "Review source and interpretation",
          action: 'review-source',
          payload: {requirementId: requirement.id, obligationId: requirement.obligationId ?? null},
        }],
        blockedBy: [],
      });
    }
    const brokenRelations = relations.filter(relation => relation.requirementId === requirement.id
      && relation.status === 'broken'
      && (relation.type === 'requirement-rule' || (relation.type === 'persist-readback' && !contractByRequirementId.has(requirement.id))));
    if (brokenRelations.length) {
      add({
        kind: 'system-fix',
        title: `Complete save/readback mappings for "${requirement.title}"`,
        reason: brokenRelations.map(relation => relation.diagnostics?.[0]?.message ?? "A relationship is not connected.").join("; "),
        owner: 'system',
        capabilityId: requirement.capabilityId,
        requirementId: requirement.id,
        target: {kind: 'relation', id: brokenRelations[0].id},
        actions: [{id: 'open-fix-preview', label: "View repair preview", action: 'open-relation-panel', payload: {relationId: brokenRelations[0].id}}],
        blockedBy: [],
      });
    }
  }
  // 观察契约失败：结构缺失 → repair-readback；结构完整但执行语义错 → verify-observation。
  for (const contract of arrayOf(observationContracts)) {
    if (contract.status === 'passed') continue;
    const structureCheck = arrayOf(contract.checks).find(check => check.id === 'structure.binding');
    const structuralGap = contract.status === 'blocked'
      || structureCheck?.status === 'blocked'
      || arrayOf(contract.blockers).some(blocker => /BINDING|DATAFLOW/.test(blocker.code));
    const requirement = requirements.find(entry => entry.id === contract.requirementId) ?? null;
    if (structuralGap) {
      add({
        kind: 'repair-readback',
        title: `Repair save/readback structure for "${requirement?.title ?? contract.requirementId}"`,
        reason: arrayOf(contract.blockers).slice(0, 2).map(blocker => blocker.message).join("; ") || "Save/readback structural bindings are incomplete.",
        owner: 'system',
        capabilityId: requirement?.capabilityId ?? contract.capabilityId ?? null,
        requirementId: contract.requirementId,
        target: {kind: 'contract', id: contract.id},
        actions: [{
          id: 'repair-readback',
          label: "Generate repair proposal",
          action: 'repair-readback',
          payload: {requirementId: contract.requirementId, contractId: contract.id},
        }],
        blockedBy: [],
      });
    } else {
      add({
        kind: 'verify-observation',
        title: `Replay frozen observation cases for "${requirement?.title ?? contract.requirementId}"`,
        reason: arrayOf(contract.blockers).slice(0, 2).map(blocker => `${blocker.checkId}: ${blocker.message}`).join("; ") || "The observation contract has failed.",
        owner: 'system',
        capabilityId: requirement?.capabilityId ?? contract.capabilityId ?? null,
        requirementId: contract.requirementId,
        target: {kind: 'contract', id: contract.id},
        actions: [{
          id: 'view-observation',
          label: "Open sandbox A",
          action: 'view-observation',
          payload: {contractId: contract.id, requirementId: contract.requirementId},
        }],
        blockedBy: [],
      });
    }
  }
  for (const decision of decisionsView) {
    if (decision.status !== 'undecided' && decision.status !== 'replaced') continue;
    const capabilityId = arrayOf(decision.relatedRequirementIds).length
      ? requirements.find(requirement => decision.relatedRequirementIds.includes(requirement.id))?.capabilityId ?? null
      : null;
    add({
      kind: 'decide',
      title: `Decide "${decision.title}"`,
      reason: decision.status === 'replaced' ? "The original decision is stale and must be made again." : "The business policy is undecided.",
      owner: 'user',
      capabilityId,
      requirementId: arrayOf(decision.relatedRequirementIds)[0] ?? null,
      target: {kind: 'decision', id: decision.id},
      actions: [{id: 'open-decision', label: "Open decision panel", action: 'open-decision', payload: {decisionId: decision.id}}],
      blockedBy: [],
    });
  }
  for (const stage of stages) {
    const ready = stage.ready === true || stage.status === 'ready' || stage.status === 'emitted';
    const emitted = stage.status === 'emitted' || Boolean(stage.artifact);
    const blockerCodes = arrayOf(stage.blockers).map(blocker => blocker.code);
    if (!ready && (blockerCodes.some(code => /EVIDENCE|STABILITY|UNKNOWN/.test(code)) || blockerCodes.length === 0)) {
      add({
        kind: 'verify',
        title: `Advance system checks for "${stage.title ?? stage.id}"`,
        reason: `${stage.title ?? stage.id} is not Ready: ${arrayOf(stage.blockers).slice(0, 2).map(blocker => blocker.message ?? blocker.code).join("; ") || "Run checks and record evidence."}`,
        owner: 'system',
        capabilityId: null,
        requirementId: null,
        stageId: stage.id,
        target: {kind: 'stage', id: stage.id},
        actions: [{id: 'advance', label: "Run checks and record evidence", action: 'advance', payload: {stageIds: [stage.id]}}],
        blockedBy: [],
      });
    }
    if (ready && !emitted) {
      add({
        kind: 'verify',
        title: `Generate stage artifacts for "${stage.title ?? stage.id}"`,
        reason: "The stage is Ready and awaits delivery-artifact generation.",
        owner: 'system',
        capabilityId: null,
        requirementId: null,
        stageId: stage.id,
        target: {kind: 'stage', id: stage.id},
        actions: [{id: 'emit-stage', label: "Compile stage artifacts", action: 'advance', payload: {stageIds: [stage.id]}}],
        blockedBy: [],
      });
    }
  }
  const userPending = tasks.filter(task => task.owner === 'user');
  const stagesAllReady = stages.length > 0 && stages.every(stage => stage.ready === true || stage.status === 'ready' || stage.status === 'emitted');
  const stagesAllEmitted = stages.length > 0 && stages.every(stage => stage.status === 'emitted' || Boolean(stage.artifact));
  const acceptBlockers = [];
  if (!stagesAllReady) acceptBlockers.push({code: 'STAGES_NOT_READY', message: "Some stages are not Ready."});
  if (!stagesAllEmitted) acceptBlockers.push({code: 'ARTIFACTS_MISSING', message: "Some stages have no delivery artifacts."});
  if (packageInfo?.available && !packageInfo.verified) acceptBlockers.push({code: 'PACKAGE_NOT_VERIFIED', message: "Outer delivery-package validation failed."});
  if (packageInfo?.available && packageInfo.nested && !(packageInfo.nested.sourceAssessmentReady && packageInfo.nested.ruleAuditReady)) {
    acceptBlockers.push({code: 'NESTED_REVIEW_PENDING', message: "Inner-specification review (source assessment and rule evidence) is incomplete."});
  }
  const otherUserPending = userPending.filter(task => task.kind !== 'accept');
  if (stagesAllReady && stagesAllEmitted) {
    add({
      kind: 'accept',
      title: "Accept the current business specification",
      reason: acceptBlockers.length ? `Ready to review, with blockers: ${acceptBlockers.map(blocker => blocker.message).join("; ")}` : "All stages are Ready with artifacts and may be fixed as a baseline.",
      owner: 'user',
      capabilityId: null,
      requirementId: null,
      target: {kind: 'space', id: spaceIdOf(requirements)},
      actions: [{id: 'accept-baseline', label: "Accept this specification", action: 'accept-baseline', payload: {}}],
      blockedBy: acceptBlockers,
    });
  }
  const latestBaseline = arrayOf(baselines).at(-1) ?? null;
  if (latestBaseline && workingHash && latestBaseline.workingHash && latestBaseline.workingHash !== workingHash) {
    add({
      kind: 'review-change',
      title: "Review all changes since the baseline",
      reason: "The working draft differs from the latest accepted baseline. Affected stages may need new checks.",
      owner: 'user',
      capabilityId: null,
      requirementId: null,
      target: {kind: 'baseline', id: latestBaseline.id ?? 'latest'},
      actions: [{id: 'open-change-preview', label: "View change preview", action: 'open-change-preview', payload: {baselineId: latestBaseline.id ?? null}}],
      blockedBy: [],
    });
  }
  void otherUserPending;
  for (const [index, task] of tasks.entries()) {
    task.id = `task.${task.kind}.${tailSlug(task.target?.id ?? task.requirementId ?? task.stageId ?? 'global')}.${index + 1}`;
    task.primary = false;
    task.order = TASK_ORDER[task.kind] ?? 40;
  }
  // primary: first user task per capability; global tasks primary if no capability task.
  const byCapability = new Map();
  for (const task of [...tasks].sort((left, right) => OWNER_ORDER[left.owner] - OWNER_ORDER[right.owner] || left.order - right.order || compareUnits(left.id, right.id))) {
    if (!task.capabilityId) { task.primary = true; continue; }
    if (!byCapability.has(task.capabilityId)) { byCapability.set(task.capabilityId, task); task.primary = true; }
  }
  return tasks.map(({_key, ...task}) => task);
}
function spaceIdOf() {
  return 'space';
}

// ---------------------------------------------------------------------------
// §2.9 / §2.8 原型与门槛
// ---------------------------------------------------------------------------
function gateView(stage) {
  const conditions = stage?.readiness?.conditions ?? {};
  return GATE_KEYS.map(key => {
    const condition = conditions[key] ?? {};
    const blockers = arrayOf(condition.blockers);
    const reason = condition.ok === false
      ? (blockers[0]?.message ?? blockers[0]?.code ?? condition.detail ?? "not satisfied")
      : (condition.detail ?? '');
    return {
      key,
      label: GATE_LABELS[key],
      businessText: GATE_BUSINESS_TEXT[key],
      ok: condition.ok !== false,
      reason,
      blockerCodes: blockers.map(blocker => blocker.code),
    };
  });
}

function readinessView({view, space, packageInfo, tasks, baselines, workingHash}) {
  const stageViews = arrayOf(view?.stages).map(stage => ({
    id: stage.id,
    title: stage.title ?? stage.id,
    order: stage.order ?? 0,
    status: stage.status ?? (stage.artifact ? 'emitted' : 'blocked'),
    ready: stage.ready === true || stage.readiness?.ready === true,
    gates: gateView(stage),
    artifact: stage.artifact
      ? {
        id: stage.artifact.id,
        status: stage.artifact.status ?? null,
        emittedAt: stage.artifact.emittedAt ?? null,
        sourceLedgerHash: stage.artifact.hashes?.sourceLedgerHash ?? stage.artifact.sourceLedgerHash ?? null,
      }
      : null,
    blockers: arrayOf(stage.readiness?.blockers).map(blocker => ({
      key: blocker.key ?? blocker.code ?? null,
      code: blocker.code ?? null,
      message: blocker.message ?? '',
      action: blocker.action ?? null,
    })),
  }));
  const requirementsInSpace = arrayOf(view?.requirements);
  void requirementsInSpace;
  const axes = (() => {
    const explanations = arrayOf(tasks).length ? null : null;
    void explanations;
    const stageAxes = stageViews.map(stage => stage);
    void stageAxes;
    return {
      explanation: 'pending',
      decision: 'undecided',
      implementation: 'pending',
    };
  })();
  const acceptTask = arrayOf(tasks).find(task => task.kind === 'accept') ?? null;
  const handoffBlockers = acceptTask ? arrayOf(acceptTask.blockedBy).map(blocker => ({code: blocker.code, message: blocker.message})) : [];
  const residual = [];
  for (const holeId of arrayOf(view?.finalDeliveryChecklist?.outstandingHoleIds)) {
    const hole = arrayOf(space.holes).find(entry => entry.id === holeId);
    residual.push({kind: 'hole', id: holeId, label: hole?.title ?? holeId, targetStageId: hole?.targetStageId ?? null});
  }
  for (const obligationId of arrayOf(view?.finalDeliveryChecklist?.outstandingObligationIds)) {
    const obligation = arrayOf(view?.obligations).find(entry => entry.id === obligationId);
    residual.push({kind: 'obligation', id: obligationId, label: obligation?.targetLabel ?? obligationId, targetStageId: obligation?.targetStageId ?? null});
  }
  const allStagesReady = stageViews.length > 0 && stageViews.every(stage => stage.ready || stage.status === 'emitted');
  const allStagesEmitted = stageViews.length > 0 && stageViews.every(stage => stage.status === 'emitted' || stage.artifact);
  const canAccept = Boolean(acceptTask) && handoffBlockers.length === 0 && allStagesReady && allStagesEmitted;
  const latestBaseline = arrayOf(baselines).at(-1) ?? null;
  void latestBaseline; void workingHash;
  return {
    axes,
    stages: stageViews,
    package: packageInfo ? {
      available: packageInfo.available,
      verified: packageInfo.verified,
      outerChecks: packageInfo.outerChecks,
      nested: packageInfo.nested,
      consistent: packageInfo.consistent,
      note: packageInfo.note,
      revision: packageInfo.packageRevision,
      specHash: packageInfo.specHash,
    } : {
      available: false,
      verified: null,
      outerChecks: null,
      nested: null,
      consistent: null,
      note: "No delivery package is available yet. Package status appears after baseline acceptance or delivery export; outer validation and inner-specification review are shown separately.",
    },
    handoff: {
      ready: canAccept,
      canAccept,
      blockers: handoffBlockers,
      scope: {
        stageIds: stageViews.map(stage => stage.id),
        capabilityIds: [],
      },
      residual,
    },
  };
}

// ---------------------------------------------------------------------------
// 主入口
// ---------------------------------------------------------------------------
/**
 * Build the deterministic workbench projection (HCI-CONTRACT §2).
 * `generatedAt` is intentionally not included; the caller attaches it.
 */
/** Accept `buildCandidates()` record, a candidate array, or the space-view candidate summaries (rebuilt from space). */
function normalizeCandidateDomain(space, candidates) {
  const hasModels = list => Array.isArray(list) && list.length > 0 && list.every(candidate => candidate && candidate.model && candidate.queryModule !== undefined);
  if (hasModels(candidates)) return {candidates, status: 'sat'};
  if (hasModels(candidates?.candidates)) return candidates;
  if (Array.isArray(candidates) && candidates.some(candidate => candidate && candidate.model)) return {candidates, status: 'sat'};
  return buildCandidates(space);
}

export function buildWorkbenchProjection({space, view = null, candidates = null, workingCandidate = null, baselines = null, governance = null, delivery = null, now = null} = {}) {
  if (!isPlainObject(space)) throw new TypeError('buildWorkbenchProjection requires a space object');
  void now;
  const candidateDomain = normalizeCandidateDomain(space, candidates);
  const candidateList = Array.isArray(candidateDomain) ? candidateDomain : arrayOf(candidateDomain.candidates);
  const candidatesInput = Array.isArray(candidates) ? candidateList : candidateDomain;
  const workingInput = workingCandidate?.candidate && workingCandidate.candidate.model ? workingCandidate.candidate : workingCandidate;
  const chosen = workingInput?.model ? workingInput : chooseWorkingCandidate(candidatesInput, space);
  if (!chosen) throw new Error('buildWorkbenchProjection requires at least one materialized candidate');
  const workingHash = (() => { try { return spaceIdentity(space).spaceHash; } catch { return null; } })();
  const readbackAnalysis = analyzePersistReadback({model: chosen.model, queryModule: chosen.queryModule});
  const {requirements: skeletons, sourceInfo} = buildRequirementSkeletons({space, view, readbackAnalysis});
  const ruleObjects = buildRuleObjects(chosen);
  const decisionEvents = arrayOf(view?.decisions).length ? arrayOf(view.decisions) : arrayOf(space.decisions);
  const decisionsViewBase = buildScenarios({
    space,
    candidates: candidatesInput,
    workingCandidate: chosen,
    readback: readbackAnalysis,
    decisions: decisionEvents,
    requirementIdsByHole: {},
    workingHash,
    assumption: chosen.assumed ? "The current working option contains rules awaiting business confirmation." : null,
  }).decisionsView;
  // rule refs → capability assignment + readback links
  const {capabilities, ruleToCapability} = buildCapabilities({
    candidate: chosen,
    requirements: skeletons,
    relations: [],
    tasks: [],
    decisionsView: decisionsViewBase,
  });
  const requirementCase = new Map();
  for (const requirement of skeletons) {
    const matchResult = matchRulesForRequirement({requirement, ruleObjects, ruleToCapability});
    const {matched} = matchResult;
    requirement.ruleObjects = matched;
    if (requirement.readback && requirement.readback.details) {
      const factFieldId = requirement.readback.factFieldId;
      const queryId = requirement.readback.queryId;
      const status = requirement.readback.status === 'checked' ? 'checked' : 'broken';
      if (factFieldId) {
        const existing = matched.find(entry => entry.kind === 'field' && entry.id === factFieldId);
        if (existing) existing.relationStatus = status;
        else matched.push({kind: 'field', id: factFieldId, label: readbackAnalysis.facts.find(fact => fact.id === factFieldId)?.label ?? factFieldId, relationStatus: status, capabilityId: ruleToCapability.get(`field:${factFieldId}`) ?? null});
      }
      if (queryId) {
        const existing = matched.find(entry => entry.kind === 'query' && entry.id === queryId);
        if (existing) existing.relationStatus = status;
        else matched.push({kind: 'query', id: queryId, label: readbackAnalysis.queries.find(query => query.id === queryId)?.label ?? queryId, relationStatus: status, capabilityId: ruleToCapability.get(`query:${queryId}`) ?? null});
      }
    }
    if (requirement.observerTargetId && !matched.some(entry => entry.kind === 'observer' && entry.id === requirement.observerTargetId)) {
      const observer = arrayOf(space.observers).find(entry => entry.id === requirement.observerTargetId) ?? null;
      const observedFieldId = arrayOf(observer?.projection?.observes).find(entry => entry?.fieldId)?.fieldId ?? null;
      matched.unshift({
        kind: 'observer',
        id: requirement.observerTargetId,
        label: requirement.observerTargetId,
        relationStatus: 'bound',
        capabilityId: observedFieldId ? ruleToCapability.get(`field:${observedFieldId}`) ?? null : null,
      });
    }
    requirement.ruleRefs = matched.map(entry => ({kind: entry.kind, id: entry.id, label: entry.label, relationStatus: entry.relationStatus}));
    const readbackCapability = requirement.readback?.queryId ? ruleToCapability.get(`query:${requirement.readback.queryId}`) : null;
    requirement.capabilityId = readbackCapability
      ?? matchResult.primaryCapabilityId
      ?? matched.map(entry => entry.capabilityId).find(Boolean)
      ?? capabilities.find(capability => capability.ruleToCapability?.kind === 'action')?.id
      ?? capabilities[0]?.id
      ?? null;
    requirement.caseKey = requirement.id;
    requirementCase.set(requirement.id, requirement);
  }
  // 可信观察契约：保存/回看要求必须由独立冻结案例真实执行验证（迭代2-A）。
  const observationBuilt = buildObservationContracts({space, view, readback: readbackAnalysis, workingCandidate: chosen, now});
  const observationContracts = observationBuilt.contracts.map(contract => {
    const capabilityId = requirementCase.get(contract.requirementId)?.capabilityId ?? null;
    return {
      ...contract,
      capabilityId,
      scope: {...contract.scope, capabilityIds: [...new Set([capabilityId].filter(Boolean))]},
    };
  });
  const contractByRequirement = new Map(observationContracts.map(contract => [contract.requirementId, contract]));
  for (const requirement of skeletons) {
    const contract = contractByRequirement.get(requirement.id) ?? null;
    requirement.observationContractId = contract?.id ?? null;
    requirement.observationContractStatus = contract?.status ?? null;
    requirement.observationContractBlockers = arrayOf(contract?.blockers).map(blocker => ({
      code: blocker.code,
      message: blocker.message,
      checkId: blocker.checkId,
      targetStageId: blocker.targetStageId ?? null,
    }));
  }
  // decision ↔ requirement mapping via keyword overlap; hole synthetic requirements map directly
  const requirementIdsByHole = {};
  for (const decision of decisionsViewBase) {
    const hole = arrayOf(space.holes).find(entry => entry.id === decision.holeId);
    const holeTokens = tokenSetForText(`${hole?.title ?? ''} ${hole?.question ?? ''}`);
    const linked = skeletons.filter(requirement => {
      if (requirement.holeId === decision.holeId) return true;
      const tokens = tokenSetForText(`${requirement.statement} ${requirement.businessText}`);
      return intersects(tokens, holeTokens);
    }).map(requirement => requirement.id);
    requirementIdsByHole[decision.holeId] = linked;
    decision.relatedRequirementIds = linked;
    decision.capabilityId = linked.length ? requirementCase.get(linked[0])?.capabilityId ?? null : null;
  }
  // prototype/scenarios with requirement bindings
  const scenarioBundle = buildScenarios({
    space,
    candidates: candidatesInput,
    workingCandidate: chosen,
    readback: readbackAnalysis,
    decisions: decisionEvents,
    requirementIdsByHole,
    workingHash,
    assumption: chosen.assumed ? "The current working option contains rules awaiting business confirmation." : null,
    requirementIdsFor: (kind, id) => skeletons.filter(requirement => arrayOf(requirement.ruleRefs).some(ref => ref.kind === kind && ref.id === id)).map(requirement => requirement.id),
  });
  const scenarios = scenarioBundle.scenarios;
  const decisionsView = scenarioBundle.decisionsView;
  // 沙盒 A 的检查点归属到“保存/回看要求”，便于要求卡直接展示真实 rows/检查结果。
  const scenarioA = scenarios.find(scenario => scenario.sandbox === 'A') ?? null;
  const readbackRequirement = skeletons.find(requirement => requirement.readback && requirement.readback.queryId)
    ?? skeletons.find(requirement => requirement.readback) ?? null;
  if (scenarioA && readbackRequirement) {
    for (const checkpoint of arrayOf(scenarioA.checkpoints)) {
      if (!checkpoint.requirementId) checkpoint.requirementId = readbackRequirement.id;
    }
  }
  // second pass: decision refs on requirements
  for (const requirement of skeletons) {
    requirement.decisionRefs = decisionsView
      .filter(decision => decision.relatedRequirementIds.includes(requirement.id))
      .map(decision => ({
        decisionId: decision.id,
        holeId: decision.holeId,
        title: decision.title,
        status: decision.status,
        valueLabel: decision.current?.label ?? null,
        scope: decision.current?.scope ?? 'all',
      }));
  }
  // relations
  const relations = [];
  const stageById = new Map(arrayOf(view?.stages).map(stage => [stage.id, stage]));
  for (const requirement of skeletons) {
    const requirementId = requirement.id;
    const sourceRefs = arrayOf(requirement.sourceRefs);
    if (sourceRefs.length) {
      for (const [sourceIndex, ref] of sourceRefs.entries()) {
        relations.push({
          id: `rel.source.${requirementId}.${ref.clauseId ?? ref.sourceId ?? `source-${sourceIndex}`}`,
          type: 'source-requirement',
          requirementId,
          from: {kind: 'source', id: ref.sourceId ?? ref.clauseId, label: ref.text?.slice(0, 30) ?? "Source"},
          to: {kind: 'requirement', id: requirementId, label: requirement.title},
          status: 'bound',
          basis: [{sourceId: ref.sourceId ?? null, clauseId: ref.clauseId ?? null}],
          condition: null,
          diagnostics: [],
          boundWorkingHash: workingHash,
        });
      }
    } else {
      relations.push({
        id: `rel.source.${requirementId}.missing`,
        type: 'source-requirement',
        requirementId,
        from: {kind: 'source', id: null, label: "Source"},
        to: {kind: 'requirement', id: requirementId, label: requirement.title},
        status: 'broken',
        basis: [],
        condition: null,
        diagnostics: [{code: 'SOURCE_REF_MISSING', message: "This requirement has no locatable original source."}],
        boundWorkingHash: workingHash,
      });
    }
    const boundRules = arrayOf(requirement.ruleRefs).filter(ref => ref.relationStatus !== 'missing');
    if (boundRules.length) {
      for (const ref of boundRules) {
        relations.push({
          id: `rel.rule.${requirementId}.${ref.kind}.${ref.id}`,
          type: 'requirement-rule',
          requirementId,
          from: {kind: 'requirement', id: requirementId, label: requirement.title},
          to: {kind: ref.kind, id: ref.id, label: ref.label},
          status: 'bound',
          requirementKind: requirement.kind,
          basis: sourceRefs.map(refEntry => ({sourceId: refEntry.sourceId ?? null, clauseId: refEntry.clauseId ?? null})),
          condition: null,
          diagnostics: [],
          boundWorkingHash: workingHash,
        });
      }
    } else if (['behavior', 'policy', 'observation'].includes(requirement.kind)) {
      relations.push({
        id: `rel.rule.${requirementId}.none.unmatched`,
        type: 'requirement-rule',
        requirementId,
        from: {kind: 'requirement', id: requirementId, label: requirement.title},
        to: {kind: 'rule', id: null, label: "Unmatched rule"},
        status: 'broken',
        requirementKind: requirement.kind,
        relationStatus: 'missing',
        basis: sourceRefs.map(refEntry => ({sourceId: refEntry.sourceId ?? null, clauseId: refEntry.clauseId ?? null})),
        condition: null,
        diagnostics: [{code: 'RULE_NOT_MATCHED', message: "The requirement does not match a model action, field or query."}],
        boundWorkingHash: workingHash,
      });
    }
    if (requirement.readback) {
      const readback = requirement.readback;
      const placeholder = readback.factFieldId ?? 'no-fact';
      relations.push({
        id: `rel.readback.${requirementId}.${placeholder}.${readback.queryId ?? 'no-query'}`,
        type: 'persist-readback',
        requirementId,
        from: {kind: 'field', id: readback.factFieldId, label: readback.details?.writtenFields?.[0]?.label ?? "Saved facts"},
        to: {kind: 'query', id: readback.queryId, label: readback.details?.queries?.[0]?.label ?? "Readback query"},
        status: readback.status,
        basis: sourceRefs.map(refEntry => ({sourceId: refEntry.sourceId ?? null, clauseId: refEntry.clauseId ?? null})),
        condition: null,
        diagnostics: arrayOf(readback.diagnostics),
        details: {
          writtenFields: arrayOf(readback.details?.writtenFields),
          queries: arrayOf(readback.details?.queries),
          checks: readback.details?.checks ?? null,
        },
        boundWorkingHash: workingHash,
      });
      const scenarioA = scenarios.find(scenario => scenario.sandbox === 'A');
      if (scenarioA) {
        const checkpoints = arrayOf(scenarioA.checkpoints);
        relations.push({
          id: `rel.scenario.${requirementId}.${scenarioA.id}`,
          type: 'rule-scenario',
          requirementId,
          from: {kind: 'requirement', id: requirementId, label: requirement.title},
          to: {kind: 'scenario', id: scenarioA.id, label: scenarioA.title},
          status: scenarioA.available && checkpoints.length && checkpoints.every(checkpoint => checkpoint.passed === true) ? 'checked' : 'unknown',
          basis: sourceRefs.map(refEntry => ({sourceId: refEntry.sourceId ?? null, clauseId: refEntry.clauseId ?? null})),
          condition: null,
          diagnostics: [],
          boundWorkingHash: workingHash,
        });
        requirement.observationRefs = checkpoints.map(checkpoint => ({
          scenarioId: scenarioA.id,
          checkId: checkpoint.id,
          status: checkpoint.passed === true ? 'passed' : (checkpoint.passed === false ? 'failed' : 'unknown'),
          expected: checkpoint.expected,
          actual: checkpoint.actual,
        }));
      }
      const prototype = scenarioBundle.prototype;
      if (prototype) {
        const bindings = [
          ...arrayOf(prototype.fields).filter(binding => binding.fieldId === readback.factFieldId).map(binding => ({bindingId: binding.bindingId, label: binding.label, kind: 'field'})),
          ...arrayOf(prototype.lists).filter(list => list.queryId === readback.queryId).flatMap(list => [{bindingId: list.bindingId, label: list.label, kind: 'list'}, ...arrayOf(list.columns).map(column => ({bindingId: column.bindingId, label: column.label, kind: 'column'}))]),
        ];
        for (const binding of bindings) {
          relations.push({
            id: `rel.prototype.${requirementId}.${binding.bindingId}`,
            type: 'rule-prototype',
            requirementId,
            from: {kind: 'requirement', id: requirementId, label: requirement.title},
            to: {kind: 'prototype', id: binding.bindingId, label: binding.label},
            status: 'bound',
            basis: sourceRefs.map(refEntry => ({sourceId: refEntry.sourceId ?? null, clauseId: refEntry.clauseId ?? null})),
            condition: null,
            diagnostics: [],
            boundWorkingHash: workingHash,
          });
        }
        requirement.prototypeRefs = bindings.map(binding => ({bindingId: binding.bindingId, label: binding.label, kind: binding.kind}));
      }
    }
    const stageId = requirement.targetStageId ?? null;
    if (stageId) {
      const stage = stageById.get(stageId) ?? null;
      const status = stage?.status === 'emitted' ? 'checked' : (stage?.readiness?.ready || stage?.status === 'ready' ? 'pending' : 'broken');
      requirement.commitment = {stageId, status};
      relations.push({
        id: `rel.commitment.${requirementId}.${stageId}`,
        type: 'result-commitment',
        requirementId,
        from: {kind: 'requirement', id: requirementId, label: requirement.title},
        to: {kind: 'stage', id: stageId, label: stage?.title ?? stageId},
        status,
        basis: sourceRefs.map(refEntry => ({sourceId: refEntry.sourceId ?? null, clauseId: refEntry.clauseId ?? null})),
        condition: null,
        diagnostics: status === 'broken' ? [{code: 'STAGE_NOT_READY', message: `Stage ${stageId} is not Ready.`}] : [],
        boundWorkingHash: workingHash,
      });
    }
  }
  // tasks (needs relations + decisions)
  const stageViewsForTasks = arrayOf(view?.stages).map(stage => ({
    id: stage.id, title: stage.title, ready: stage.readiness?.ready === true, status: stage.status, artifact: stage.artifact, blockers: arrayOf(stage.readiness?.blockers),
  }));
  const packageInfo = normalizeDelivery(delivery);
  const baselinesList = normalizeBaselines(baselines ?? governance ?? null);
  const tasks = buildTasks({
    requirements: skeletons,
    capabilities,
    decisionsView,
    relations,
    stages: stageViewsForTasks,
    baselines: baselinesList,
    workingHash,
    packageInfo,
    observationContracts,
  });
  // capability aggregation second pass
  const {capabilities: finalCapabilities} = buildCapabilities({candidate: chosen, requirements: skeletons, relations, tasks, decisionsView});
  const finalById = new Map(finalCapabilities.map(capability => [capability.id, capability]));
  for (const capability of finalCapabilities) {
    const original = capabilities.find(entry => entry.id === capability.id);
    capability.ruleToCapability = original?.ruleToCapability ?? null;
    capability._mapKeys = original?._mapKeys ?? [];
  }
  void finalById;
  // requirement axes + next action
  for (const requirement of skeletons) {
    requirement.axes = requirementAxes({
      requirement,
      decisions: decisionsView,
      scenarios: scenarios.filter(scenario => scenario.sandbox === 'A'),
      relations: relations.filter(relation => relation.requirementId === requirement.id),
      stages: stageViewsForTasks,
      baselines: baselinesList,
      workingHash,
      contract: contractByRequirement.get(requirement.id) ?? null,
    });
    const requirementTasks = tasks.filter(task => task.requirementId === requirement.id && task.owner === 'user');
    const capabilityTasks = tasks.filter(task => task.capabilityId === requirement.capabilityId && task.owner === 'user');
    const nextTask = requirementTasks[0] ?? capabilityTasks.find(task => task.primary) ?? capabilityTasks[0] ?? null;
    requirement.nextAction = nextTask
      ? {kind: nextTask.kind, id: nextTask.id, label: nextTask.actions?.[0]?.label ?? nextTask.title, owner: nextTask.owner, targetId: nextTask.target?.id ?? null}
      : null;
    requirement.relationIds = relations.filter(relation => relation.requirementId === requirement.id).map(relation => relation.id);
    requirement.decisionRefs = requirement.decisionRefs ?? [];
    requirement.observationRefs = requirement.observationRefs ?? [];
    requirement.prototypeRefs = requirement.prototypeRefs ?? [];
  }
  // capability fields final
  for (const requirement of skeletons) delete requirement.ruleObjects;
  for (const capability of finalCapabilities) {
    const capabilityRequirements = skeletons.filter(requirement => requirement.capabilityId === capability.id);
    capability.requirementIds = capabilityRequirements.map(requirement => requirement.id);
    capability.taskIds = tasks.filter(task => task.capabilityId === capability.id).map(task => task.id);
    capability.primaryTaskId = tasks.find(task => task.capabilityId === capability.id && task.primary)?.id ?? null;
    capability.counts = {
      requirements: capabilityRequirements.length,
      openTasks: tasks.filter(task => task.capabilityId === capability.id && task.owner === 'user').length,
      decisions: decisionsView.filter(decision => decision.capabilityId === capability.id).length,
    };
    capability.axes = capabilityRequirements.length
      ? capabilityRequirements.reduce((acc, requirement) => ({
        explanation: requirement.axes?.explanation === 'pending' || requirement.axes?.explanation === 'needs-recheck' || acc.explanation !== 'confirmed' ? requirement.axes?.explanation : acc.explanation,
        decision: requirement.axes.decision === 'undecided' || acc.decision === 'undecided' ? 'undecided' : requirement.axes.decision,
        implementation: requirement.axes?.implementation === 'failed' || acc.implementation === 'failed' ? 'failed' : (requirement.axes?.implementation === 'passed' ? 'passed' : acc.implementation),
      }), {explanation: 'confirmed', decision: 'undecided', implementation: 'pending'})
      : capability.axes;
    capability.status = deriveCapabilityStatus({capability, requirements: capabilityRequirements, tasks, decisionsView, relations});
    capability.statusLabel = STATUS_LABELS[capability.status] ?? capability.status;
    capability.summary = summarizeCapability({capability, requirements: capabilityRequirements, tasks, relations});
    delete capability._mapKeys;
  }
  // readiness (axes aggregated from requirements)
  const readiness = readinessView({view, space, packageInfo, tasks, baselines: baselinesList, workingHash});
  readiness.axes = {
    explanation: skeletons.some(requirement => requirement.axes?.explanation === 'conflict') ? 'conflict'
      : (skeletons.some(requirement => requirement.axes?.explanation !== 'confirmed') ? 'pending' : 'confirmed'),
    decision: decisionsView.some(decision => decision.status === 'undecided') ? 'undecided'
      : (decisionsView.some(decision => decision.status === 'deferred') ? 'deferred'
        : (decisionsView.some(decision => decision.status === 'adopted') ? 'adopted' : 'undecided')),
    implementation: skeletons.some(requirement => requirement.axes?.implementation === 'failed') ? 'failed'
      : (skeletons.some(requirement => requirement.axes?.implementation === 'stale') ? 'stale'
        : (skeletons.length && skeletons.every(requirement => requirement.axes?.implementation === 'passed') ? 'passed' : 'pending')),
  };
  readiness.handoff.scope.capabilityIds = finalCapabilities.filter(capability => capability.axes.implementation !== 'missing').map(capability => capability.id);
  const failedObservationContracts = observationContracts.filter(contract => contract.status !== 'passed');
  if (failedObservationContracts.length) {
    readiness.handoff.blockers = [
      ...arrayOf(readiness.handoff.blockers),
      ...failedObservationContracts.map(contract => ({
        code: 'OBSERVATION_CONTRACT_FAILED',
        message: `"${requirementCase.get(contract.requirementId)?.title ?? contract.requirementId}" failed its business observation contract: ${arrayOf(contract.blockers).slice(0, 2).map(blocker => blocker.message).join("; ")}`,
        targetId: contract.requirementId,
        contractId: contract.id,
        status: contract.status,
        detail: arrayOf(contract.checks).map(check => ({id: check.id, status: check.status})),
      })),
    ];
    readiness.handoff.canAccept = false;
  }
  readiness.handoff.ready = readiness.handoff.canAccept;
  // workspace / source / working draft / baselines
  const latestBaseline = baselinesList.at(-1) ?? null;
  const aheadOfBaseline = !latestBaseline || (latestBaseline.workingHash ?? null) !== workingHash;
  const workingDraft = {
    revision: space.revision ?? null,
    hash: workingHash,
    updatedAt: space.updatedAt ?? null,
    aheadOfBaseline,
    baselineId: latestBaseline?.id ?? null,
  };
  const currentBaselineByStage = isPlainObject(governance?.currentBaselineByStage) ? clone(governance.currentBaselineByStage) : {};
  const viewSource = sourceInfo.present
    ? {
      clauses: sourceInfo.clauses.map(clause => ({id: clause.id, text: clause.text, start: clause.start, end: clause.end, reviewStatus: clause.reviewStatus, sourceIds: [...clause.sourceIds]})),
      coverage: {total: sourceInfo.coverage.total, covered: sourceInfo.coverage.covered, uncoveredClauseIds: [...sourceInfo.coverage.uncoveredClauseIds]},
    }
    : {
      clauses: sourceInfo.clauses.map(clause => ({id: clause.id, text: clause.text, start: clause.start, end: clause.end, reviewStatus: clause.reviewStatus, sourceIds: [...clause.sourceIds]})),
      coverage: {total: sourceInfo.coverage.total, covered: sourceInfo.coverage.covered, uncoveredClauseIds: [...sourceInfo.coverage.uncoveredClauseIds]},
    };
  return {
    schema: WORKBENCH_SCHEMA,
    space: {
      id: space.id ?? null,
      title: space.title ?? '',
      revision: space.revision ?? null,
      workingHash,
      updatedAt: space.updatedAt ?? null,
      scopeDescription: space.scope?.description ?? '',
      presentation: clone(space.presentation ?? {}),
    },
    source: viewSource,
    workingDraft,
    baselines: baselinesList.map(baseline => ({
      id: baseline.id ?? null,
      createdAt: baseline.createdAt ?? null,
      acceptedBy: baseline.acceptedBy ?? null,
      scope: baseline.scope,
      workingRevision: baseline.workingRevision ?? null,
      workingHash: baseline.workingHash ?? null,
      artifactIds: baseline.artifactIds,
      evidenceIds: baseline.evidenceIds,
      decisionIds: baseline.decisionIds,
      sourceLedgerHash: baseline.sourceLedgerHash ?? null,
      package: baseline.package ?? null,
      summary: baseline.summary,
      hash: baseline.hash ?? null,
    })),
    currentBaselineByStage,
    capabilities: finalCapabilities.map(capability => ({
      id: capability.id,
      name: capability.name,
      description: capability.description,
      status: capability.status,
      statusLabel: capability.statusLabel,
      summary: capability.summary,
      requirementIds: [...capability.requirementIds],
      taskIds: [...capability.taskIds],
      primaryTaskId: capability.primaryTaskId ?? null,
      axes: capability.axes,
      counts: capability.counts,
      lastCheckedAt: null,
    })),
    requirements: skeletons.map(requirement => ({
      id: requirement.id,
      capabilityId: requirement.capabilityId ?? null,
      kind: requirement.kind ?? null,
      fromLedger: requirement.fromLedger === true,
      title: requirement.title,
      statement: requirement.statement,
      businessText: requirement.businessText,
      sourceRefs: arrayOf(requirement.sourceRefs).map(ref => ({...ref})),
      interpretation: {...requirement.interpretation},
      fields: {...requirement.fields},
      ruleRefs: arrayOf(requirement.ruleRefs).map(ref => ({...ref})),
      decisionRefs: arrayOf(requirement.decisionRefs).map(ref => ({...ref})),
      observationRefs: arrayOf(requirement.observationRefs).map(ref => ({...ref})),
      prototypeRefs: arrayOf(requirement.prototypeRefs).map(ref => ({...ref})),
      axes: {...requirement.axes},
      observationContractId: requirement.observationContractId ?? null,
      observationContractStatus: requirement.observationContractStatus ?? null,
      observationContractBlockers: arrayOf(requirement.observationContractBlockers).map(blocker => ({...blocker})),
      nextAction: requirement.nextAction ?? null,
      relationIds: [...arrayOf(requirement.relationIds)],
    })),
    relations: relations.map(relation => ({
      id: relation.id,
      requirementId: relation.requirementId ?? null,
      type: relation.type,
      from: relation.from,
      to: relation.to,
      status: relation.status,
      basis: [...arrayOf(relation.basis)],
      condition: relation.condition ?? null,
      diagnostics: arrayOf(relation.diagnostics).map(diagnostic => ({code: diagnostic.code, message: diagnostic.message})),
      boundWorkingHash: relation.boundWorkingHash ?? workingHash,
      ...(relation.details ? {details: relation.details} : {}),
    })),
    tasks,
    decisions: decisionsView.map(decision => ({
      ...decision,
      capabilityId: decision.capabilityId ?? null,
    })),
    scenarios,
    prototype: scenarioBundle.prototype,
    observationContracts: observationContracts.map(contract => ({
      id: contract.id,
      schema: contract.schema,
      requirementId: contract.requirementId,
      capabilityId: contract.capabilityId ?? null,
      version: contract.version,
      dueStageId: contract.dueStageId,
      scope: contract.scope,
      object: contract.object,
      frozenCase: contract.frozenCase,
      checks: contract.checks,
      status: contract.status,
      blockers: arrayOf(contract.blockers).map(blocker => ({...blocker})),
      bindingBasis: contract.bindingBasis ?? null,
    })),
    readiness,
    ai: view?.ai ?? {configured: false, model: null, provider: null, draftPromptVersion: null},
  };
}

function deriveCapabilityStatus({requirements, tasks, decisionsView, relations}) {
  const capabilityTasks = arrayOf(tasks).filter(task => task.capabilityId);
  // 观察契约已通过时，静态 readback 瑕疵不应把能力重新标成 blocked；以要求实现轴为准。
  const broken = requirements.some(requirement => requirement.axes?.implementation === 'failed');
  const pendingReview = requirements.some(requirement => ['pending', 'needs-recheck'].includes(requirement.axes?.explanation));
  const undecided = arrayOf(decisionsView).some(decision => decision.status === 'undecided');
  const systemTasks = capabilityTasks.some(task => task.owner === 'system');
  const userTasks = capabilityTasks.some(task => task.owner === 'user');
  if (broken) return 'blocked';
  if (pendingReview) return 'needs-review';
  if (undecided) return 'needs-decision';
  if (userTasks) return 'needs-decision';
  if (systemTasks) return 'system-working';
  if (requirements.length && requirements.every(requirement => requirement.axes?.implementation === 'passed')) return 'can-review';
  if (requirements.some(requirement => requirement.axes?.implementation === 'stale')) return 'recheck';
  return 'can-try';
}

function summarizeCapability({requirements, tasks, relations}) {
  const capabilityTasks = arrayOf(tasks).filter(task => task.capabilityId);
  const broken = requirements.some(requirement => requirement.axes?.implementation === 'failed');
  const parts = [];
  if (capabilityTasks.some(task => task.owner === 'user')) parts.push(`${capabilityTasks.filter(task => task.owner === 'user').length} items need your attention`);
  if (capabilityTasks.some(task => task.owner === 'system')) parts.push("System working");
  if (broken) parts.push("Save/readback relationships need repair");
  if (!parts.length) parts.push(requirements.length ? "The current capability is ready to try" : "Not started");
  return parts.join("; ");
}
