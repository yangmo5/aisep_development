// space/closure.mjs — 工程义务闭包（CONTRACT §6）。
//
// 输入：space + buildCandidates() 的完整候选域；输出：来源义务 + 知识模块推导义务。
// 规则语言是有限、数据驱动的：模块实例的 `requires`（能力/政策事实）决定模块是否激活，
// `rule.when` 进一步条件化，`rule.conditionalOn` 直接把义务激活条件绑定到洞赋值。
// 推导义务按 `produces[].id` 去重；同一 ID 内容不一致时抛 OBLIGATION_CONFLICT（不静默）。
//
// `activeInCandidateIds`/`inactiveInCandidateIds` 使用候选域的稳定顺序（buildCandidates
// 的声明顺序），因此同一空间 + 同一候选域的闭包输出是确定性的。
import {canonicalHash} from '../identity.mjs';
import {collectCandidateFacts} from './materialize.mjs';

export const CLOSURE_SCHEMA = 'aisep-rdl-space-closure/1';
export const OBLIGATION_LEDGER_SCHEMA = 'aisep-rdl-obligation-ledger/1';

const arrayOf = value => (Array.isArray(value) ? value : []);
const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const clone = value => structuredClone(value);
const sameValue = (left, right) => JSON.stringify(left) === JSON.stringify(right);
const compareUnits = (left, right) => (left < right ? -1 : left > right ? 1 : 0);

function conflict(obligationId, existing, incoming) {
  const error = new Error(`OBLIGATION_CONFLICT: ${obligationId} is produced with different content`);
  error.code = 'OBLIGATION_CONFLICT';
  error.details = {obligationId, existing, incoming};
  return error;
}

function closureStatus(candidates) {
  if (candidates?.status === 'sat') return 'ok';
  if (candidates?.status === 'unsat') return 'unsat';
  return 'unknown';
}

function validCandidatesOf(candidates) {
  return arrayOf(candidates?.candidates).filter(candidate => candidate?.valid === true && isPlainObject(candidate.assignment));
}

// ---------------------------------------------------------------------------
// §6.1 requires 语义：逐项 AND。
// ---------------------------------------------------------------------------
function requirementSatisfied(requirement, instance, facts) {
  const bindings = instance.bindings ?? {};
  if (requirement.kind === 'capability') {
    return arrayOf(facts.capabilities).some(capability => {
      if (capability.kind !== requirement.capabilityKind) return false;
      if (requirement.factBinding && capability.fact !== bindings[requirement.factBinding]) return false;
      if (requirement.audienceBinding && capability.audience !== bindings[requirement.audienceBinding]) return false;
      if (requirement.targetBinding && capability.targetId !== bindings[requirement.targetBinding]) return false;
      return true;
    });
  }
  if (requirement.kind === 'policy' || requirement.kind === 'fact') {
    return Object.hasOwn(facts.policyFacts ?? {}, requirement.name) && facts.policyFacts[requirement.name] === requirement.value;
  }
  return false;
}

function moduleActive(instance, facts) {
  return arrayOf(instance.requires).every(requirement => requirementSatisfied(requirement, instance, facts));
}

function ruleActive(instance, rule, facts, assignment) {
  if (!moduleActive(instance, facts)) return false;
  if (!arrayOf(rule.when).every(requirement => requirementSatisfied(requirement, instance, facts))) return false;
  if (!isPlainObject(rule.conditionalOn)) return true;
  return Object.hasOwn(assignment, rule.conditionalOn.holeId) && sameValue(assignment[rule.conditionalOn.holeId], rule.conditionalOn.equals);
}

function capabilityRequirementDetail(requirement, bindings) {
  const parts = [`kind=${requirement.capabilityKind}`];
  if (requirement.factBinding) parts.push(`fact=${bindings[requirement.factBinding]}`);
  if (requirement.audienceBinding) parts.push(`audience=${bindings[requirement.audienceBinding]}`);
  if (requirement.targetBinding) parts.push(`target=${bindings[requirement.targetBinding]}`);
  return parts.join('; ');
}

function ruleDerivation(instance, rule) {
  const bindings = instance.bindings ?? {};
  const requirements = [];
  for (const requirement of arrayOf(instance.requires)) {
    requirements.push(requirement.kind === 'capability'
      ? {kind: 'capability', detail: capabilityRequirementDetail(requirement, bindings)}
      : {kind: requirement.kind, detail: `${requirement.name}=${String(requirement.value)}`});
  }
  for (const requirement of arrayOf(rule.when)) {
    requirements.push({kind: requirement.kind, detail: `${requirement.name}=${String(requirement.value)}`});
  }
  if (isPlainObject(rule.conditionalOn)) {
    requirements.push({kind: 'assignment', detail: `${rule.conditionalOn.holeId}=${String(rule.conditionalOn.equals)}`});
  }
  const policyFacts = [];
  const seen = new Set();
  for (const requirement of [...arrayOf(instance.requires), ...arrayOf(rule.when)]) {
    if (requirement.kind !== 'policy' && requirement.kind !== 'fact') continue;
    if (seen.has(requirement.name)) continue;
    seen.add(requirement.name);
    policyFacts.push({name: requirement.name, value: requirement.value});
  }
  policyFacts.sort((left, right) => compareUnits(left.name, right.name));
  return {
    moduleInstanceId: instance.id,
    moduleId: instance.moduleId,
    ruleId: rule.id,
    title: rule.title,
    requirements,
    policyFacts,
    sourceRefs: [...arrayOf(instance.sourceRefs)],
  };
}

// ---------------------------------------------------------------------------
// 义务记录
// ---------------------------------------------------------------------------
function obligationHash(record) {
  return canonicalHash({
    id: record.id,
    kind: record.kind,
    targetId: record.targetId,
    discharge: record.discharge,
    targetStageId: record.targetStageId,
    source: record.source,
    basis: record.basis,
    derivation: record.derivation ?? null,
  });
}

function finalizeObligation(record, activeIds, validIds) {
  const inactive = validIds.filter(candidateId => !activeIds.includes(candidateId));
  return {
    id: record.id,
    kind: record.kind,
    targetId: record.targetId,
    discharge: record.discharge,
    targetStageId: record.targetStageId,
    source: record.source,
    conditional: activeIds.length < validIds.length,
    activeInCandidateIds: [...activeIds],
    inactiveInCandidateIds: inactive,
    basis: [...record.basis],
    derivation: record.derivation ? clone(record.derivation) : null,
    deferredToStageId: record.deferredToStageId ?? null,
    obligationHash: obligationHash(record),
    ...(record.deactivatedByApplicability ? {deactivatedByApplicability: true} : {}),
  };
}

/**
 * 计算义务闭包（§6.2）。
 * @returns {{schema, revision, status:'ok'|'unsat'|'unknown', obligations:array, moduleActivations:array, facts:object}}
 */
export function deriveObligationClosure(space, candidates) {
  if (!isPlainObject(space)) throw new TypeError('deriveObligationClosure requires a space object');
  if (!isPlainObject(candidates)) throw new TypeError('deriveObligationClosure requires a candidates record from buildCandidates');
  const validCandidates = validCandidatesOf(candidates);
  const validIds = validCandidates.map(candidate => candidate.id);
  const status = closureStatus(candidates);

  // 每个有效候选的事实切片（能力 / 政策事实 / 适用性）；不进入候选模型的持久化结构。
  // candidateFacts 供规则匹配（含完整能力对象），facts 是 §6.2 的公开精简形状。
  const candidateFacts = {};
  const facts = {};
  for (const candidate of validCandidates) {
    const collected = collectCandidateFacts(space, candidate.assignment);
    candidateFacts[candidate.id] = collected;
    facts[candidate.id] = {
      capabilityIds: [...collected.capabilityIds],
      policyFacts: {...collected.policyFacts},
      applicability: {...collected.applicability},
    };
  }

  const obligations = [];
  const byId = new Map();
  const add = (record, activeIds) => {
    const existing = byId.get(record.id);
    if (!existing) {
      const finalized = finalizeObligation(record, activeIds, validIds);
      byId.set(record.id, {record, active: new Set(activeIds), finalized});
      obligations.push(finalized);
      return;
    }
    if (existing.finalized.obligationHash !== obligationHash(record)) {
      throw conflict(record.id, {
        source: existing.record.source,
        moduleInstanceId: existing.record.derivation?.moduleInstanceId ?? null,
        ruleId: existing.record.derivation?.ruleId ?? null,
      }, {
        source: record.source,
        moduleInstanceId: record.derivation?.moduleInstanceId ?? null,
        ruleId: record.derivation?.ruleId ?? null,
      });
    }
    for (const candidateId of activeIds) existing.active.add(candidateId);
    const merged = finalizeObligation(existing.record, validIds.filter(candidateId => existing.active.has(candidateId)), validIds);
    const index = obligations.indexOf(existing.finalized);
    if (index >= 0) obligations[index] = merged;
    existing.finalized = merged;
  };

  // 1) 来源义务：原样进入，activeInCandidateIds = 全部有效候选（§6.2）。
  for (const seed of arrayOf(space.seeds?.obligations)) {
    if (!isPlainObject(seed)) continue;
    add({
      id: seed.id,
      kind: seed.kind,
      targetId: seed.targetId,
      discharge: seed.discharge,
      targetStageId: seed.targetStageId,
      source: 'seed',
      basis: arrayOf(seed.basis),
      derivation: null,
      deferredToStageId: seed.deferredToStageId ?? null,
    }, validIds);
  }

  // 2) 知识模块推导义务。无有效候选时没有可评估的分支：只保留来源义务，
  //    模块激活集合为空（status 透传 unsat/unknown，不伪造推导结论）。
  const moduleActivations = [];
  const moduleInstances = arrayOf(space.base?.knowledgeModuleInstances);
  if (validCandidates.length) {
    for (const instance of moduleInstances) {
      if (!isPlainObject(instance)) continue;
      const activeIds = validCandidates.filter(candidate => moduleActive(instance, candidateFacts[candidate.id])).map(candidate => candidate.id);
      moduleActivations.push({
        moduleInstanceId: instance.id,
        activeInCandidateIds: activeIds,
        inactiveInCandidateIds: validIds.filter(candidateId => !activeIds.includes(candidateId)),
      });
      for (const rule of arrayOf(instance.rules)) {
        if (!isPlainObject(rule)) continue;
        const activeIdsForRule = validCandidates
          .filter(candidate => ruleActive(instance, rule, candidateFacts[candidate.id], candidate.assignment))
          .map(candidate => candidate.id);
        const applicabilityHole = isPlainObject(rule.conditionalOn)
          ? arrayOf(space.holes).find(hole => hole.id === rule.conditionalOn.holeId)
          : null;
        const deactivatedByApplicability = !activeIdsForRule.length
          && isPlainObject(rule.conditionalOn)
          && applicabilityHole?.status === 'resolved'
          && !sameValue(applicabilityHole.resolution?.value, rule.conditionalOn.equals);
        const derivation = ruleDerivation(instance, rule);
        for (const produce of arrayOf(rule.produces)) {
          if (!isPlainObject(produce)) continue;
          add({
            id: produce.id,
            kind: produce.kind,
            targetId: produce.targetId,
            discharge: produce.discharge,
            targetStageId: produce.targetStageId,
            source: 'knowledge',
            basis: [...arrayOf(instance.sourceRefs)],
            derivation,
            deferredToStageId: null,
            deactivatedByApplicability,
          }, activeIdsForRule);
        }
      }
      // 规则去重后仍保留模块级激活记录；模块无规则也记录为空。
    }
  } else {
    for (const instance of moduleInstances) {
      if (!isPlainObject(instance)) continue;
      moduleActivations.push({moduleInstanceId: instance.id, activeInCandidateIds: [], inactiveInCandidateIds: []});
    }
  }

  return {
    schema: CLOSURE_SCHEMA,
    revision: Number.isSafeInteger(space.revision) ? space.revision : 0,
    status,
    obligations,
    moduleActivations,
    facts,
  };
}
