// compilation-agenda.mjs：需求编译器的确定性“未完成工作清单”。
//
// 目的：把“业务已有、场景/观察缺失”等机械可识别缺口显式交给模型，避免 candidateCheck 中
// 已有自写场景全部匹配就误以为编译完成。本模块只读候选、组合规格与既有评价结果，不授予任何
// 读取/编辑/批准/验收权限，也不替代 candidateCheck 或正式 readiness。
//
// T06b 扩展（组合规格 / 问题契约）：
//   * 组合规格存在时，missingActions 按“组合场景 command 步骤”判定覆盖，而不是只看旧
//     model.scenarios；同时列出无独立观察的 query、未映射的语义计划、测量准备不足的质量。
//   * 所有问题进入五类闭合契约 answered / compilation_gap / ambiguity / missing_policy /
//     quality_measurement_gap，绑定 obligationIds/objectIds/可观察例/优先级；只有
//     missing_policy 允许要求用户回答业务问题，其余是编译器/人工审阅任务。
//   * 空 agenda 永远不是 ready：清单为空只表示“没有可机械识别的缺口”，正式 readiness 仍由
//     candidateCheck、组合验证门和人工审查决定（见 scope/ready 字段）。
import { compileRequirementModel } from './model.mjs';
import { validateSemanticPlans } from './semantic-plan.mjs';
import { qualityMeasurementGaps } from './quality-measurement.mjs';

export const COMPILATION_AGENDA_SCHEMA = 'aisep-requirements-compilation-agenda/1';
export const COMPILATION_QUESTIONS_SCHEMA = 'aisep-requirements-compilation-questions/1';
export const QUESTION_KINDS = Object.freeze(['answered', 'compilation_gap', 'ambiguity', 'missing_policy', 'quality_measurement_gap']);
export const QUESTION_PRIORITIES = Object.freeze({ answered: 2, compilation_gap: 2, ambiguity: 3, quality_measurement_gap: 3, missing_policy: 4 });
export const COMPILATION_AGENDA_SCOPE = 'Deterministic gap list only: it grants no read, edit, approval, acceptance, or formal-run authority; candidateCheck remains a synthetic self-check, and an empty list is not formal readiness.';
const DEFAULT_MAX_ITEMS = 8;
const HARD_MAX_ITEMS = 20;
const MAX_QUESTION_ITEMS = 40;

function take(items, maxItems) {
  const limited = items.slice(0, maxItems);
  return { total: items.length, items: limited, truncated: items.length > limited.length };
}
function boundedText(value, limit) {
  return typeof value === 'string' ? value.slice(0, limit) : '';
}
function boundedList(values, limit, mapper = value => value) {
  const list = Array.isArray(values) ? values : [];
  return list.slice(0, limit).map(mapper);
}
function normalizeQuestionText(value) {
  return String(value ?? '').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '').slice(0, 600);
}
function questionTextMatches(left, right) {
  if (!left || !right) return false;
  if (left === right) return true;
  const short = left.length <= right.length ? left : right;
  const long = left.length <= right.length ? right : left;
  return short.length >= 8 && long.includes(short);
}
function sourceRefsOf(item) {
  return (Array.isArray(item?.sourceRefs) ? item.sourceRefs : []).map(String);
}
function objectsTouchingSourceRefs(model, sourceRefs) {
  const refs = new Set(sourceRefs);
  const ids = [];
  for (const [collection, items] of Object.entries(model ?? {})) {
    if (collection === 'sources' || !Array.isArray(items)) continue;
    for (const item of items) {
      if (!item || typeof item.id !== 'string') continue;
      if (sourceRefsOf(item).some(ref => refs.has(ref))) ids.push(item.id);
    }
  }
  return [...new Set(ids)].slice(0, 8);
}
function obligationIdsForQuestion(sourceObligationEvaluation, questionId) {
  const items = Array.isArray(sourceObligationEvaluation?.items) ? sourceObligationEvaluation.items : [];
  const ids = [];
  for (const item of items) {
    if (!item || typeof item.id !== 'string') continue;
    if (boundedList(item.questionIds, 16, String).includes(String(questionId))) ids.push(item.id);
  }
  return [...new Set(ids)].slice(0, 8);
}
/**
 * Bounded observable examples for a question/gap. An "observable example" is a
 * declared object that would change observable behaviour if the question is
 * answered (command scenario, query observation, acceptance criterion, quality
 * measurement or entity state) - never a fabricated expectation value.
 */
export function observableExamplesFor({ model = null, specification = null, objectIds = [], obligationIds = [] } = {}) {
  const wanted = new Set([...boundedList(objectIds, 12, String), ...boundedList(obligationIds, 12, String)]);
  const examples = [];
  const push = example => {
    if (examples.length >= 4) return;
    if (examples.some(existing => existing.kind === example.kind && existing.objectId === example.objectId)) return;
    examples.push(example);
  };
  for (const action of Array.isArray(model?.actions) ? model.actions : []) {
    if (!wanted.has(action?.id)) continue;
    push({ kind: 'command_observation', objectId: String(action.id), actionId: String(action.id), example: { actionId: String(action.id), status: 'allowed_or_denied', state: 'explicit expected state from the source example' } });
  }
  for (const acceptance of Array.isArray(model?.acceptance) ? model.acceptance : []) {
    if (!wanted.has(acceptance?.id)) continue;
    push({ kind: 'acceptance_observation', objectId: String(acceptance.id), acceptanceId: String(acceptance.id), scenarioIds: boundedList(acceptance.scenarioIds, 4, String) });
  }
  for (const quality of Array.isArray(model?.qualities) ? model.qualities : []) {
    if (!wanted.has(quality?.id)) continue;
    push({ kind: 'quality_measurement_observation', objectId: String(quality.id), qualityId: String(quality.id), metric: boundedText(quality?.target?.metric, 80), unit: boundedText(quality?.target?.unit, 40) });
  }
  for (const query of Array.isArray(specification?.queryModule?.queries) ? specification.queryModule.queries : []) {
    if (!wanted.has(query?.id)) continue;
    push({ kind: 'query_observation', objectId: String(query.id), queryId: String(query.id), inputFieldIds: boundedList(query.inputFields, 4, field => (typeof field === 'string' ? field : field?.id)).filter(value => typeof value === 'string') });
  }
  for (const entity of Array.isArray(model?.entities) ? model.entities : []) {
    if (!wanted.has(entity?.id)) continue;
    push({ kind: 'state_observation', objectId: String(entity.id), entityId: String(entity.id), fieldIds: boundedList(entity.fields, 4, field => field?.id).filter(value => typeof value === 'string') });
  }
  return examples;
}

// ---------------------------------------------------------------------------
// Five-class question contract (T06b)
// ---------------------------------------------------------------------------
/**
 * Classify every unresolved question/gap into the closed five-class contract.
 *
 * Only `missing_policy` (a real source-unanswered business policy) carries
 * `userAnswerRequired:true`. Duplicates of an already answered policy, pending
 * source interpretations, compiler/tool failures and quality measurement
 * preparation gaps are compiler/review work and must never be surfaced to the
 * user as new business questions.
 */
export function buildCompilationQuestions({
  model = null,
  specification = null,
  questionDispositionEvaluation = null,
  sourceObligationEvaluation = null,
  agenda = null,
  toolFailures = [],
} = {}) {
  const failures = Array.isArray(toolFailures) ? toolFailures.filter(item => item && item.ok !== true) : [];
  const failureCodes = [...new Set(failures.map(item => boundedText(item.code, 80)).filter(Boolean))].slice(0, 8);
  const items = [];
  const answered = (Array.isArray(model?.questions) ? model.questions : [])
    .filter(question => question && question.answer && typeof question.id === 'string')
    .map(question => ({
      questionId: question.id,
      questionText: boundedText(question.text, 240),
      answerSourceId: typeof question.answer?.sourceId === 'string' ? question.answer.sourceId : null,
      answerText: boundedText(question.answer?.text, 240),
      key: normalizeQuestionText(question.text),
    }));
  const resolved = new Map();
  for (const entry of Array.isArray(questionDispositionEvaluation?.pendingSourceResolutions) ? questionDispositionEvaluation.pendingSourceResolutions : []) {
    if (entry && typeof entry.questionId === 'string') resolved.set(entry.questionId, 'pending_human_review');
  }
  for (const entry of Array.isArray(questionDispositionEvaluation?.acceptedSourceResolutions) ? questionDispositionEvaluation.acceptedSourceResolutions : []) {
    if (entry && typeof entry.questionId === 'string') resolved.set(entry.questionId, 'accepted_human_review');
  }
  const seenOpenQuestions = new Map();
  for (const question of Array.isArray(model?.questions) ? model.questions : []) {
    if (!question || question.answer || typeof question.id !== 'string') continue;
    const id = String(question.id);
    const key = normalizeQuestionText(question.text);
    const objectIds = [...new Set([id, ...objectsTouchingSourceRefs(model, sourceRefsOf(question))])].slice(0, 10);
    const obligationIds = obligationIdsForQuestion(sourceObligationEvaluation, id);
    const observableExamples = observableExamplesFor({ model, specification, objectIds, obligationIds });
    const base = { questionId: id, obligationIds, objectIds, observableExamples };
    const answeredMatch = answered.find(entry => questionTextMatches(entry.key, key));
    if (answeredMatch) {
      items.push({
        id: `answered:${id}`,
        kind: 'answered',
        priority: QUESTION_PRIORITIES.answered,
        userAnswerRequired: false,
        action: 'use_existing_answer',
        ...base,
        answeredQuestionId: answeredMatch.questionId,
        answerSourceId: answeredMatch.answerSourceId,
        summary: `问题 ${id} 已被已回答政策 ${answeredMatch.questionId} 覆盖；引用原始回答继续编译，不得把同一政策再次作为用户问题。`,
      });
      continue;
    }
    if (resolved.has(id)) {
      items.push({
        id: `ambiguity:${id}`,
        kind: 'ambiguity',
        priority: QUESTION_PRIORITIES.ambiguity,
        userAnswerRequired: false,
        action: 'review_interpretation',
        ...base,
        interpretationState: resolved.get(id),
        summary: `问题 ${id} 已有来源解释（${resolved.get(id)}），属待人工审查的歧义；不重复要求用户回答业务政策。`,
      });
      continue;
    }
    const duplicateOf = seenOpenQuestions.get(key);
    if (duplicateOf) {
      items.push({
        id: `duplicate-question:${id}`,
        kind: 'compilation_gap',
        priority: QUESTION_PRIORITIES.compilation_gap,
        userAnswerRequired: false,
        action: 'repair_candidate',
        ...base,
        duplicateOf,
        summary: `问题 ${id} 与 ${duplicateOf} 文本重复；先合并/删除重复问题，不向用户重复提问。`,
      });
      continue;
    }
    seenOpenQuestions.set(key, id);
    if (failureCodes.length) {
      items.push({
        id: `failed-tool-question:${id}`,
        kind: 'compilation_gap',
        priority: QUESTION_PRIORITIES.compilation_gap,
        userAnswerRequired: false,
        action: 'repair_candidate',
        ...base,
        toolFailureCodes: [...failureCodes],
        summary: `本轮存在工具/结构失败（${failureCodes.join(', ')}），先修复编译任务并保留来源；不得把工具故障转成用户政策问题。`,
      });
      continue;
    }
    items.push({
      id: `missing-policy:${id}`,
      kind: 'missing_policy',
      priority: QUESTION_PRIORITIES.missing_policy,
      userAnswerRequired: true,
      action: 'ask_user',
      ...base,
      summary: `问题 ${id} 是来源未回答的真实业务政策；只能由用户提供答案，不得由模型猜测罚金/权限/保留政策。`,
    });
  }
  const addGap = (kind, id, summary, fields = {}) => {
    items.push({
      id,
      kind,
      priority: QUESTION_PRIORITIES[kind],
      userAnswerRequired: false,
      action: kind === 'quality_measurement_gap' ? 'prepare_measurement' : 'repair_candidate',
      obligationIds: boundedList(fields.obligationIds ?? (fields.obligationId ? [fields.obligationId] : []), 8, String),
      objectIds: boundedList(fields.objectIds ?? (fields.objectId ? [fields.objectId] : []), 10, String),
      observableExamples: Array.isArray(fields.observableExamples) ? fields.observableExamples.slice(0, 4) : observableExamplesFor({ model, specification, objectIds: fields.objectIds ?? (fields.objectId ? [fields.objectId] : []), obligationIds: fields.obligationIds ?? [] }),
      ...(fields.code ? { code: fields.code } : {}),
      ...(fields.path ? { path: boundedText(fields.path, 240) } : {}),
      summary: boundedText(summary, 320),
    });
  };
  for (const item of Array.isArray(agenda?.missingActions?.items) ? agenda.missingActions.items : []) {
    addGap('compilation_gap', `agenda:action:${item.actionId}`, `动作 ${item.actionId} 已声明但没有独立场景覆盖；补来源支持或明确标注的可审查测试建议，而不是把查询/动作名称当覆盖。`, { objectIds: [item.actionId] });
  }
  for (const item of Array.isArray(agenda?.missingQueryObservations?.items) ? agenda.missingQueryObservations.items : []) {
    addGap('compilation_gap', `agenda:query:${item.queryId}`, `查询 ${item.queryId} 没有独立可观察例（query 场景步骤或可执行验收观察）；仅统计查询名称不算观察。`, { objectIds: [item.queryId], ...(item.observableExample ? { observableExamples: [item.observableExample] } : {}) });
  }
  for (const item of Array.isArray(agenda?.unmappedClauses?.items) ? agenda.unmappedClauses.items : []) {
    addGap('compilation_gap', `agenda:obligation:${item.obligationId}`, `来源义务 ${item.obligationId} 仍是 ${item.representation || 'unmapped'}；补齐映射或由真人记录保留缺口，不能让规格 ready。`, { obligationIds: [item.obligationId] });
  }
  for (const item of Array.isArray(agenda?.unmappedPlans?.items) ? agenda.unmappedPlans.items : []) {
    addGap('compilation_gap', `agenda:plan:${item.objectId}:${item.code || 'gap'}`, `语义计划 ${item.objectId || '(未命名)'} 仍有 ${item.code || '映射缺口'}；补齐 typed 映射，自由文本摘要不能替代计划。`, { objectIds: item.objectId ? [item.objectId] : [], ...(item.path ? { path: item.path } : {}), ...(item.code ? { code: item.code } : {}) });
  }
  for (const item of Array.isArray(agenda?.qualityMeasurementGaps?.items) ? agenda.qualityMeasurementGaps.items : []) {
    addGap('quality_measurement_gap', `agenda:measurement:${item.qualityId}:${item.code || 'gap'}`, `质量 ${item.qualityId} 的测量准备不足（${item.code || 'gap'}）：补齐 metric/operator/target/unit/workload/setup/procedure 与来源，不宣称已实测。`, { objectIds: [item.qualityId], ...(item.code ? { code: item.code } : {}), ...(item.path ? { path: item.path } : {}) });
  }
  const seen = new Set();
  const deduped = items.filter(item => {
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
  const limited = deduped.slice(0, MAX_QUESTION_ITEMS);
  const counts = Object.fromEntries(QUESTION_KINDS.map(kind => [kind, limited.filter(item => item.kind === kind).length]));
  return {
    schema: COMPILATION_QUESTIONS_SCHEMA,
    counts,
    total: deduped.length,
    items: limited,
    truncated: deduped.length > limited.length,
    userQuestions: limited.filter(item => item.userAnswerRequired === true).map(item => ({ id: item.id, questionId: item.questionId, obligationIds: item.obligationIds, objectIds: item.objectIds, observableExamples: item.observableExamples, priority: item.priority })),
    userAnswerKinds: ['missing_policy'],
    policy: 'Only missing_policy requires a customer business answer. answered/compilation_gap/ambiguity/quality_measurement_gap are compiler or human-review tasks and must not be surfaced as new user questions.',
  };
}

// ---------------------------------------------------------------------------
// Composed specification gaps (T06b)
// ---------------------------------------------------------------------------
function composedActionUncoveredIds(specification, model) {
  if (!specification) return null;
  const covered = new Set();
  for (const scenario of Array.isArray(specification.scenarios) ? specification.scenarios : []) {
    for (const step of Array.isArray(scenario?.steps) ? scenario.steps : []) {
      if (step?.kind === 'command' && typeof step.actionId === 'string') covered.add(step.actionId);
    }
  }
  for (const scenario of Array.isArray(model?.scenarios) ? model.scenarios : []) {
    for (const step of Array.isArray(scenario?.steps) ? scenario.steps : []) {
      if (typeof step?.actionId === 'string') covered.add(step.actionId);
    }
  }
  return (Array.isArray(model?.actions) ? model.actions : [])
    .filter(action => action && typeof action.id === 'string' && !covered.has(action.id))
    .map(action => action.id)
    .sort();
}
function queryObservationGaps(specification) {
  const queries = Array.isArray(specification?.queryModule?.queries) ? specification.queryModule.queries : [];
  if (!queries.length) return [];
  const scenarioCovered = new Set();
  for (const scenario of Array.isArray(specification?.scenarios) ? specification.scenarios : []) {
    for (const step of Array.isArray(scenario?.steps) ? scenario.steps : []) {
      if (step?.kind === 'query' && typeof step.queryId === 'string') scenarioCovered.add(step.queryId);
    }
  }
  let validation;
  try {
    validation = validateSemanticPlans(specification);
  } catch {
    validation = { diagnostics: [], mappings: [] };
  }
  const planCovered = new Set();
  for (const mapping of Array.isArray(validation.mappings) ? validation.mappings : []) {
    if (mapping?.targetKind !== 'query') continue;
    const hasObservation = (Array.isArray(mapping.acceptanceObservations) && mapping.acceptanceObservations.some(item => item?.executable === true))
      || (Array.isArray(mapping.scenarioObservations) && mapping.scenarioObservations.length > 0)
      || (Array.isArray(mapping.queryObservations) && mapping.queryObservations.length > 0);
    if (hasObservation) planCovered.add(mapping.objectId);
  }
  const gaps = [];
  for (const query of queries) {
    if (!query || typeof query.id !== 'string') continue;
    if (scenarioCovered.has(query.id) || planCovered.has(query.id)) continue;
    const planIds = [...new Set((Array.isArray(validation.mappings) ? validation.mappings : []).filter(mapping => mapping?.targetKind === 'query' && mapping.objectId === query.id).map(mapping => mapping.planId).filter(Boolean))].slice(0, 6);
    gaps.push({
      queryId: query.id,
      objectId: query.id,
      priority: 2,
      reason: 'query_observation_missing',
      planIds,
      observableExample: { kind: 'query_scenario', queryId: query.id, input: {}, expect: { status: 'allowed', rows: 'explicit rows from the source example' } },
      observationRequirement: '需要独立 query 场景步骤或可执行验收观察；只声明 query 名称/统计查询数量不算观察。',
    });
  }
  return gaps;
}
function semanticPlanGaps(specification) {
  if (!specification) return [];
  let validation;
  try {
    validation = validateSemanticPlans(specification);
  } catch {
    return [];
  }
  return (Array.isArray(validation.diagnostics) ? validation.diagnostics : [])
    .filter(item => item && item.severity !== 'info' && /^(SEMANTIC_MAPPING|SEMANTIC_PLAN)/.test(String(item.code ?? '')))
    .map(item => ({ planId: boundedText(item.objectId, 128), objectId: boundedText(item.objectId, 128), code: boundedText(item.code, 80), path: boundedText(item.path, 512), priority: 3 }));
}
function qualityGaps(specification, model) {
  if (!specification) return [];
  try {
    const evaluated = qualityMeasurementGaps({ model, measurements: specMeasurements(specification) });
    return (Array.isArray(evaluated.gaps) ? evaluated.gaps : []).filter(item => item?.blocking !== false);
  } catch {
    return [];
  }
}
function specMeasurements(specification) {
  return Array.isArray(specification?.qualityMeasurements) ? specification.qualityMeasurements : [];
}
/**
 * Composed obligations must also be covered by at least one readable semantic
 * plan. A ledger item whose `representation` already says "mapped" still stays a
 * core unmapped gap until a plan names its obligationId.
 */
function obligationsMissingPlanCoverage(specification) {
  if (!specification) return [];
  const ledger = specification.provenance?.obligations;
  const items = Array.isArray(ledger?.items) ? ledger.items : Array.isArray(ledger?.obligations) ? ledger.obligations : [];
  const plans = Array.isArray(specification.semanticPlans) ? specification.semanticPlans : [];
  const covered = new Set(plans.flatMap(plan => (Array.isArray(plan?.obligationIds) ? plan.obligationIds : [])).map(String));
  return items
    .filter(item => item && typeof item.id === 'string' && !covered.has(item.id))
    .map(item => ({
      obligationId: item.id,
      sourceId: String(item.sourceSpan?.sourceId ?? item.sourceId ?? ''),
      kind: String(item.kind ?? ''),
      representation: String(item.representation ?? 'missing'),
      obligationIds: [item.id],
      priority: 3,
      planCoverageMissing: true,
      objectIds: boundedList(item.objectRefs, 8, String),
    }));
}

/**
 * @param {object} options
 * @param {object} options.model 当前 requirements model（只读）
 * @param {object|null} [options.specification] 完整组合规格（仅编译器/服务端只读消费）
 * @param {object|null} [options.questionDispositionEvaluation] service 计算的问题处置评价
 * @param {object|null} [options.reviewReadiness] service 计算的 review readiness
 * @param {number} [options.maxItems=8] 每个列表最多条数（1..20）
 */
export function buildCompilationAgenda({ model, specification = null, questionDispositionEvaluation = null, sourceObligationEvaluation = null, reviewReadiness = null, maxItems = DEFAULT_MAX_ITEMS } = {}) {
  const limit = Number.isInteger(maxItems) ? Math.max(1, Math.min(maxItems, HARD_MAX_ITEMS)) : DEFAULT_MAX_ITEMS;
  const compiled = compileRequirementModel(model);
  const simulationBlockers = Array.isArray(compiled?.readiness?.simulation?.blockers) ? compiled.readiness.simulation.blockers : [];
  const composedUncovered = composedActionUncoveredIds(specification, model);
  const uncoveredActionIds = composedUncovered !== null
    ? composedUncovered
    : [...new Set(simulationBlockers
      .filter(item => item && item.code === 'ACTION_UNCOVERED' && item.objectId)
      .map(item => String(item.objectId)))].sort();
  const needsInformationIds = (() => {
    const fromEvaluation = questionDispositionEvaluation && Array.isArray(questionDispositionEvaluation.needsInformationQuestionIds)
      ? questionDispositionEvaluation.needsInformationQuestionIds
      : null;
    if (fromEvaluation) return [...new Set(fromEvaluation.map(String))].sort();
    return (Array.isArray(model?.questions) ? model.questions : [])
      .filter(question => question && question.blocking === true && !question.answer)
      .map(question => String(question.id));
  })();
  const pendingResolutions = (() => {
    const pending = questionDispositionEvaluation && Array.isArray(questionDispositionEvaluation.pendingSourceResolutions)
      ? questionDispositionEvaluation.pendingSourceResolutions
      : [];
    return pending
      .filter(item => item && item.id)
      .map(item => ({ id: String(item.id), questionId: String(item.questionId || ''), proposalHash: String(item.proposalHash || '') }));
  })();
  const unmappedObligations = (() => {
    const fromEvaluation = (Array.isArray(sourceObligationEvaluation?.items) ? sourceObligationEvaluation.items : [])
      .filter(item => item && item.representation !== 'mapped')
      .map(item => ({
        obligationId: String(item.id || ''),
        sourceId: String(item.sourceSpan?.sourceId || ''),
        kind: String(item.kind || ''),
        representation: String(item.representation || ''),
        obligationIds: [String(item.id || '')],
        priority: 3,
        objectIds: boundedList(item.objectRefs, 8, String),
      }));
    const fromPlans = obligationsMissingPlanCoverage(specification);
    const seen = new Set(fromEvaluation.map(item => item.obligationId));
    return [...fromEvaluation, ...fromPlans.filter(item => !seen.has(item.obligationId))];
  })();
  const unmappedClauses = take(unmappedObligations, limit);
  const missingQueryObservations = take(queryObservationGaps(specification), limit);
  const missingActions = take(uncoveredActionIds.map((actionId) => ({ actionId, priority: 2, observableExample: { kind: 'action_scenario', actionId } })), limit);
  const unmappedPlans = take(semanticPlanGaps(specification), limit);
  const measurementGaps = take(qualityGaps(specification, model).map(item => ({
    qualityId: String(item.qualityId ?? ''),
    code: String(item.code ?? ''),
    path: String(item.path ?? ''),
    priority: 3,
    blocking: item.blocking === true,
  })), limit);
  const needsInformation = take(needsInformationIds.map((questionId) => ({ questionId })), limit);
  const pendingInterpretations = take(pendingResolutions, limit);
  // Keep the frozen non-composed request projection byte-stable: the new lists
  // (query observation / plans / measurement / question contract) are only added
  // when they actually carry items or when a composed specification exists.
  const hintExtras = !!specification || missingQueryObservations.total > 0 || unmappedPlans.total > 0 || measurementGaps.total > 0;
  const missingActionsHint = '每个 action 至少需要一个显式场景步骤；场景期望必须来自真实来源/回答或明确标注的可审查测试建议。';
  const composedMissingActionsHint = `${missingActionsHint}组合规格存在时按组合场景的 command 步骤判定覆盖。`;
  const lists = {
    missingActions: { ...missingActions, hint: hintExtras ? composedMissingActionsHint : missingActionsHint },
    needsInformation: { ...needsInformation, hint: '这些是真正待提供信息的问题；待审解释不重复列为客户问题。' },
    pendingInterpretations: { ...pendingInterpretations, hint: '只提示待人工审查的解释；本清单不能接受、迁移或批准解释。' },
    unmappedClauses: { ...unmappedClauses, hint: '这些来源条款明确缺失/部分/冲突；必须先补映射或由真人记录保留缺口，不能让规格 ready。' },
  };
  const agendaBase = {
    missingActions: lists.missingActions,
    unmappedClauses: lists.unmappedClauses,
    missingQueryObservations: missingQueryObservations.total ? { ...missingQueryObservations, hint: '每个 query 至少需要一个独立 query 场景步骤或可执行验收观察；查询名称本身不是观察。' } : missingQueryObservations,
    unmappedPlans: unmappedPlans.total ? { ...unmappedPlans, hint: '语义计划的可读槽必须有 typed 映射；自由文本摘要不能替代结构计划。' } : unmappedPlans,
    qualityMeasurementGaps: measurementGaps.total ? { ...measurementGaps, hint: '测量准备（metric/target/unit/workload/setup/procedure）不足是编译准备任务，不是已实测结论。' } : measurementGaps,
    needsInformation: lists.needsInformation,
    pendingInterpretations: lists.pendingInterpretations,
  };
  const questions = buildCompilationQuestions({
    model,
    specification,
    questionDispositionEvaluation,
    sourceObligationEvaluation,
    agenda: agendaBase,
    toolFailures: [],
  });
  const composedExtras = hintExtras || questions.total > 0;
  const counts = {
    missingActions: missingActions.total,
    needsInformationQuestions: needsInformation.total,
    pendingInterpretations: pendingInterpretations.total,
    unmappedClauses: unmappedClauses.total,
    ...(composedExtras ? {
      missingQueryObservations: missingQueryObservations.total,
      unmappedPlans: unmappedPlans.total,
      qualityMeasurementGaps: measurementGaps.total,
      questions: questions.total,
    } : {}),
  };
  const reviewBlock = reviewReadiness && typeof reviewReadiness === 'object'
    ? (() => {
        const raw = Array.isArray(reviewReadiness.blockers) ? reviewReadiness.blockers : [];
        const mapped = raw.slice(0, limit).map((item) => (typeof item === 'string'
          ? { code: 'REVIEW_GAP', message: item.slice(0, 160) }
          : { code: String(item?.code || 'REVIEW_GAP'), objectId: String(item?.objectId || ''), message: String(item?.message || '').slice(0, 160) }));
        return { reviewReady: reviewReadiness.ready === true, reviewBlockers: { total: raw.length, items: mapped, truncated: raw.length > mapped.length } };
      })()
    : {};
  const baseAgenda = {
    schema: COMPILATION_AGENDA_SCHEMA,
    scope: COMPILATION_AGENDA_SCOPE,
    counts,
    missingActions: lists.missingActions,
    needsInformation: lists.needsInformation,
    pendingInterpretations: lists.pendingInterpretations,
    unmappedClauses: lists.unmappedClauses,
    ...reviewBlock,
  };
  if (!composedExtras) return baseAgenda;
  return {
    ...baseAgenda,
    ready: false,
    emptyIsReady: false,
    composed: !!specification,
    counts,
    missingQueryObservations: agendaBase.missingQueryObservations,
    unmappedPlans: agendaBase.unmappedPlans,
    qualityMeasurementGaps: agendaBase.qualityMeasurementGaps,
    questions,
    ...reviewBlock,
  };
}

/** 从 readRequirementsModel 的视图构造 agenda；v1/未迁移项目返回 null（保持旧行为）。 */
export function buildCompilationAgendaForView(view, options = {}) {
  if (!view || !view.model || view.model.schema !== 'aisep-requirements-model/2') return null;
  return buildCompilationAgenda({
    model: view.model,
    questionDispositionEvaluation: view.questionDispositionEvaluation ?? null,
    sourceObligationEvaluation: view.sourceObligationEvaluation ?? null,
    reviewReadiness: view.reviewReadiness ?? null,
    ...options,
  });
}
