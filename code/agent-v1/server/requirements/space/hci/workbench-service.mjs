// space/hci/workbench-service.mjs — HCI 工作台读视图与治理动作（HCI-CONTRACT §2/§4/§5）。
//
// 职责边界：
// * `readHciWorkbench` 组合 space 视图 + 候选 + space-core 的确定性投影 + governance
//   + 最近 delivery 的内层 package，返回 `aisep-hci-workbench/1`。读取不写盘。
// * `hciActionHandlers` 提供 prototype-execute / advance / accept-baseline /
//   update-interpretation 四个 trusted 动作，由 space/service.mjs 挂载。动作通过
//   `spaceInternalApi` 复用既有 service 的 CAS 事务、事件镜像与视图缓存。
// * `buildChangePreview` 供 feedback 使用：只在内存克隆上模拟 analyzeReopen，不写盘；
//   生成版本绑定 workingRevision/workingHash/baselineId，proposalHash 由调用方覆盖 proposal。
//
// 依赖 space-core 的 `hci/projection.mjs`（固定导出）。workbench-service 顶部不静态
// import 它：只有真正读取视图/选择工作候选时才动态加载，避免 core 未落地时让既有
// space 测试无法 import service。
import fs from 'node:fs';
import path from 'node:path';

import {canonicalHash} from '../../identity.mjs';
import {buildCandidates} from '../materialize.mjs';
import {validateSpace} from '../schema.mjs';
import {buildInitialState, candidateSpecification} from '../projectors.mjs';
import {executeQuery} from '../../query-executor.mjs';
import {actorIdentityInfo, checkRequirementDelete, executeRequirementAction} from '../../simulator.mjs';
import {actionRecordRules, executeQueryWithRecordRules} from './record-rules.mjs';
import {buildDeliveryBundle} from '../delivery.mjs';
import {isCanonicalEnglish} from '../drafting/draft-language.mjs';
import {readSpaceRecord, spaceDir} from '../space-store.mjs';
import {writeJsonAtomic} from '../../../store.mjs';
import {effectiveHoleStatus, orderedStages, resolvedValue, stageById} from '../stage.mjs';
import {
  createBaselineRecord,
  latestBaseline,
  mutateGovernance,
  readGovernance,
  workingIdentity,
} from './governance.mjs';
import {spaceInternalApi} from '../service.mjs';
import {requirementsReleaseSourceReviewBasis} from '../requirements-release.mjs';
import {requirementsQueryAccessPolicyBasis} from '../requirements-release/access-policy.mjs';
import {readSourceBundle} from './conversation-sources.mjs';
import {matchesQueryAccessPolicyBasis, readQueryAccessHistory} from './query-access-review.mjs';
import {readScenarioBindingReceipt} from './scenario-binding-review.mjs';
import {readApplicableReleaseContract} from './release-workbench.mjs';

export const CHANGE_PREVIEW_SCHEMA = 'aisep-hci-change-preview/1';
export const MAX_ADVANCE_STEPS = 6;
export const MAX_INTERPRETATION_CHARS = 300;
const MAX_INTERPRETATION_NOTE_CHARS = 300;

const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const nowIso = () => new Date().toISOString();
const unique = list => [...new Set(list)];

const fail = (code, message, extra = {}) => {
  const error = new Error(message);
  error.code = code;
  Object.assign(error, extra);
  return error;
};

// ---------------------------------------------------------------------------
// core projection 动态加载 + 工作候选选择。
// ---------------------------------------------------------------------------
async function loadProjectionCore() {
  try {
    return await import('./projection.mjs');
  } catch (error) {
    throw fail('HCI_VIEW_FAILED', `The HCI projection module is unavailable: ${String(error?.message ?? error)}`);
  }
}

function localWorkingCandidate(candidates) {
  const valid = (candidates?.candidates ?? []).filter(candidate => candidate?.valid !== false);
  if (!valid.length) return null;
  return [...valid].sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))[0];
}

async function selectWorkingCandidate(candidates, space) {
  try {
    const core = await import('./projection.mjs');
    if (typeof core.chooseWorkingCandidate === 'function') {
      const chosen = core.chooseWorkingCandidate(candidates, space);
      if (chosen || space?.proposedAssignment) return chosen;
    }
  } catch {
    // 投影 core 未就绪时仍允许原型动作使用确定性回退（视图读取会显式失败）。
  }
  return space?.proposedAssignment ? null : localWorkingCandidate(candidates);
}

// ---------------------------------------------------------------------------
// 最近交付包（workbench 展示 package 外层状态 / 内层状态）。
// ---------------------------------------------------------------------------
function deliveryDirectory(projectDir) {
  return path.join(spaceDir(projectDir), 'delivery');
}

function readLatestDelivery(projectDir) {
  const dir = deliveryDirectory(projectDir);
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return null;
  }
  const files = names
    .filter(name => /^delivery-.+\.json$/.test(name))
    .map(name => ({name, absolute: path.join(dir, name)}))
    .map(entry => ({...entry, mtimeMs: fs.statSync(entry.absolute).mtimeMs}))
    .sort((left, right) => right.mtimeMs - left.mtimeMs);
  for (const file of files) {
    try {
      const bundle = JSON.parse(fs.readFileSync(file.absolute, 'utf8'));
      if (isPlainObject(bundle) && bundle.schema === 'aisep-space-delivery/1') {
        return {
          file: path.relative(projectDir, file.absolute).split(path.sep).join('/'),
          bundle,
        };
      }
    } catch {
      // 损坏的审计文件跳过，不阻塞工作台。
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Workbench 视图。
// ---------------------------------------------------------------------------
async function installedSourceBundle(projectDir, projectId, space) {
  const installation = space.events.findLast(event => event.kind === 'space_draft_installed');
  if (!projectId || !installation?.sourceBundleHash) return null;
  const {readRequirementsConversation} = await import('./conversation.mjs');
  const turn = readRequirementsConversation(projectDir).turns.find(entry => entry.status === 'prototype' &&
    entry.result?.draftHash === installation.draftHash && entry.sourceBundleHash === installation.sourceBundleHash);
  if (!turn) return null;
  return readSourceBundle(projectDir, installation.sourceBundleHash,
    {expectedProjectId: projectId, expectedRequestId: turn.requestId});
}

function understandingReviewContext(projectDir, space, candidate) {
  const working = workingIdentity(space);
  const history = readQueryAccessHistory(projectDir, space);
  const scenarioReceipt = readScenarioBindingReceipt(projectDir, working);
  const scenarioBinding = Array.isArray(scenarioReceipt?.bindings) && scenarioReceipt.bindings.length &&
    scenarioReceipt.bindings.every(binding => binding?.working?.candidateId === candidate.id && binding.working.specHash === candidate.specHash) ? scenarioReceipt : null;
  const contract = readApplicableReleaseContract(projectDir, {working, candidate, history, scenarioReceipt: scenarioBinding});
  const sourceReview = contract?.handoff?.sourceReview;
  const verifiedSourceReview = sourceReview?.acceptedBy === 'user' && sourceReview.workingRevision === working.revision &&
    sourceReview.workingHash === working.hash &&
    sourceReview.basisHash === requirementsReleaseSourceReviewBasis({space, candidate, handoff: contract.handoff}) ? sourceReview : null;
  const confirmed = new Set((verifiedSourceReview?.reviewed ?? []).filter(item => item.disposition === 'confirmed').map(item => item.obligationId));
  const approvals = new Map((contract?.handoff?.permissionAcceptance ?? []).map(item => [item.operationId, item.obligationId]));
  const policies = new Map(history.effective.map(policy => [policy.operationId, policy]));
  const queryReceipts = Object.fromEntries((candidate.queryModule?.queries ?? []).map(query => {
    const policy = policies.get(query.id);
    const basis = policy && requirementsQueryAccessPolicyBasis({space, query, obligationId: policy.obligationId});
    const hasCurrentPolicy = matchesQueryAccessPolicyBasis(policy, basis);
    return [query.id, {
      interpretationReview: confirmed.has(approvals.get(query.id)) ? verifiedSourceReview.id : null,
      policyDecision: hasCurrentPolicy ? policy.id : null,
      accessAuthorization: hasCurrentPolicy ? policy.receipt.id : null,
    }];
  }));
  return {
    contractHash: contract?.hash ?? null,
    permissionHistoryHash: history.policies.length ? history.historyHash : null,
    sourceReviewHash: verifiedSourceReview ? canonicalHash(verifiedSourceReview) : null,
    scenarioBindingHash: scenarioBinding?.hash ?? null,
    queryReceipts,
  };
}

export async function readHciWorkbench(projectDir, {projectId = null, selection = {}, modelClient = null} = {}) {
  // 第二轮：先恢复未完成的接受事务（intent），再读取视图，保证 UI 与 API 看到一致状态。
  await recoverAcceptance(projectDir);
  const record = readSpaceRecord(projectDir);
  if (!record) return null;
  const space = record.space;
  const view = spaceInternalApi.readSpaceView(projectDir, {selection, modelClient});
  if (!view || view.schema !== 'aisep-rdl-space-view/1') {
    throw fail('HCI_VIEW_FAILED', "The requirements-space view could not be read.", {view: view ?? null});
  }
  const core = await loadProjectionCore();
  const computation = spaceInternalApi.computation(projectDir, space);
  const candidates = computation.candidates;
  const workingCandidate = core.chooseWorkingCandidate(candidates, space);
  const governance = readGovernance(projectDir);
  const baselines = governance.acceptedBaselines.map(baseline => clone(baseline));
  const delivery = readLatestDelivery(projectDir);
  const now = nowIso();
  let projection;
  try {
    projection = core.buildWorkbenchProjection({space, view, candidates, workingCandidate, baselines, governance, delivery, now});
  } catch (error) {
    if (error?.code) throw error;
    throw fail('HCI_VIEW_FAILED', `Workbench projection failed: ${String(error?.message ?? error)}`);
  }
  const result = {
    ...clone(projection),
    schema: core.WORKBENCH_SCHEMA ?? 'aisep-hci-workbench/1',
    generatedAt: now,
    ai: spaceInternalApi.aiConfig({modelClient, selection}),
  };
  // T2：统一业务理解投影（可选字段，旧消费者忽略）。纯函数：只消费已校验候选、已编译语义与
  // 内存中的审阅上下文，不回读工作台、不发 HTTP、不调用模型。缺失回执时保持 pending/null。
  try {
    const {projectBusinessUnderstanding} = await import('./business-understanding.mjs');
    const understanding = projectBusinessUnderstanding({
      projectId,
      space,
      candidate: workingCandidate,
      workbench: result,
      dslView: null,
      reviewContext: workingCandidate ? understandingReviewContext(projectDir, space, workingCandidate) : null,
      sourceBundle: await installedSourceBundle(projectDir, projectId, space),
    });
    result.understanding = understanding;
  } catch (error) {
    result.understanding = null;
    result.understandingError = {code: error?.code ?? 'UNDERSTANDING_FAILED', message: String(error?.message ?? error)};
  }
  // 观察契约是接受门槛的同一来源；投影未提供时由 workbench-service 补齐，UI 与 accept API 共用。
  let contracts = Array.isArray(result.observationContracts) ? result.observationContracts : [];
  if (!contracts.length) {
    const built = await observationContractsFor({projectDir, space, view, candidate: workingCandidate, now});
    contracts = evaluatedContracts(built);
    result.observationContracts = contracts;
    result.observationContractError = built.error ?? null;
    const byRequirement = new Map();
    for (const contract of contracts) {
      const requirementId = contract.requirementId;
      if (!requirementId) continue;
      if (!byRequirement.has(requirementId)) byRequirement.set(requirementId, []);
      byRequirement.get(requirementId).push(contract);
    }
    result.requirements = (result.requirements ?? []).map(requirement => {
      const related = byRequirement.get(requirement.id) ?? [];
      if (!related.length) return requirement;
      const worst = related.find(contract => contract.status !== 'passed') ?? related[0];
      return {
        ...requirement,
        observationContractId: worst.id ?? null,
        observationStatus: worst.status ?? 'blocked',
        observationBlockers: clone(worst.blockers ?? []),
      };
    });
    const delegatedBlockers = contracts
      .filter(contract => contract.status !== 'passed')
      .map(contract => ({
        code: 'OBSERVATION_CONTRACT_FAILED',
        message: `Observation contract ${contract.id ?? ''} has status ${contract.status ?? 'blocked'}`,
        requirementId: contract.requirementId ?? null,
        contractId: contract.id ?? null,
        version: contract.version ?? null,
        targetId: contract.requirementId ?? null,
      }));
    if (delegatedBlockers.length) {
      result.readiness = result.readiness ?? {};
      result.readiness.handoff = result.readiness.handoff ?? {};
      const existing = result.readiness.handoff.blockers ?? [];
      const known = new Set(existing.map(blocker => `${blocker.code}:${blocker.targetId ?? blocker.requirementId ?? ''}`));
      result.readiness.handoff.blockers = [
        ...existing,
        ...delegatedBlockers.filter(blocker => !known.has(`${blocker.code}:${blocker.targetId ?? ''}`)),
      ];
      result.readiness.handoff.canAccept = false;
      result.readiness.handoff.ready = false;
      result.readiness.handoff.observationContracts = contracts.map(contract => ({
        id: contract.id ?? null,
        requirementId: contract.requirementId ?? null,
        version: contract.version ?? null,
        status: contract.status ?? 'blocked',
      }));
    }
  }
  // UI 与 accept API 共用同一观察契约结果：确保 handoff blockers 带 targetId/version，
  // 即使 core projection 已提供 observationContracts 也补齐这些字段。
  const contractFailures = contracts.filter(contract => contract.status !== 'passed');
  if (contractFailures.length) {
    result.readiness = result.readiness ?? {};
    result.readiness.handoff = result.readiness.handoff ?? {};
    const blockers = [...(result.readiness.handoff.blockers ?? [])];
    for (const contract of contractFailures) {
      const targetId = contract.requirementId ?? null;
      const index = blockers.findIndex(blocker => blocker.code === 'OBSERVATION_CONTRACT_FAILED' && (blocker.targetId ?? blocker.requirementId ?? null) === targetId);
      if (index >= 0) {
        blockers[index] = {
          ...blockers[index],
          targetId: blockers[index].targetId ?? targetId,
          requirementId: blockers[index].requirementId ?? targetId,
          contractId: blockers[index].contractId ?? contract.id ?? null,
          version: blockers[index].version ?? contract.version ?? null,
        };
      } else {
        blockers.push({
          code: 'OBSERVATION_CONTRACT_FAILED',
          message: "Observation contract " + String(contract.id ?? '') + " did not pass (" + String(contract.status ?? 'blocked') + ")",
          targetId,
          requirementId: targetId,
          contractId: contract.id ?? null,
          version: contract.version ?? null,
        });
      }
    }
    result.readiness.handoff.blockers = blockers;
    result.readiness.handoff.canAccept = false;
    result.readiness.handoff.ready = false;
    result.readiness.handoff.observationContracts = contracts.map(contract => ({
      id: contract.id ?? null,
      requirementId: contract.requirementId ?? null,
      version: contract.version ?? null,
      status: contract.status ?? 'blocked',
    }));
  }
  return result;
}

// ---------------------------------------------------------------------------
// 原型试执行（prototype-execute）。
// ---------------------------------------------------------------------------
function autoActorRoles(action) {
  const allowed = [...(action?.allowedRoles ?? [])].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
  return allowed.length ? [allowed[0]] : [];
}

// v4 recordRules 的 V3 数据层执行需要显式 actor 身份（own=id / partner=partnerId）。
// 缺省 null：仅当角色声明了 own/partner 记录范围时按 fail-closed 处理（RECORD_SCOPE_UNDECIDABLE）。
function prototypeActor(operation) {
  const declared = operation?.actor;
  if (declared === undefined || declared === null) return null;
  const identity = actorIdentityInfo(declared);
  if (identity === null) throw fail('PROTOTYPE_TRIAL_INVALID', "operation.actor must be an {id?, partnerId?} object.");
  return identity;
}

async function prototypeExecute(projectDir, body, context = {}) {
  const record = readSpaceRecord(projectDir);
  if (!record) throw fail('SPACE_NOT_FOUND', 'This project has no requirement space');
  const space = record.space;
  const computation = spaceInternalApi.computation(projectDir, space);
  const candidates = computation.candidates;
  if (candidates.status !== 'sat') {
    throw fail('PROTOTYPE_TRIAL_INVALID', `The candidate domain has status ${candidates.status}, so the prototype cannot execute.`, {status: candidates.status});
  }
  const workingCandidate = await selectWorkingCandidate(candidates, space);
  if (!workingCandidate) throw fail('PROTOTYPE_TRIAL_INVALID', "No executable working candidate is available.");
  const workingHash = workingIdentity(space).hash;
  // v4 recordRules（V3 数据层）：角色 → 实体/操作/范围；无记录范围声明的角色不受影响。
  const recordRules = actionRecordRules(workingCandidate);
  // 连续试用会话（第二轮 C）：session 只用于绑定工作版本；服务端不信任客户端提交的步骤，
  // world 由调用方显式传入并当作本次执行的初态（审计事件只存 hash/状态）。
  const session = isPlainObject(body.session) ? body.session : null;
  if (session && typeof session.workingHash === 'string' && session.workingHash && session.workingHash !== workingHash) {
    throw fail('PROTOTYPE_TRIAL_INVALID', "The working specification changed and the previous trial session is stale. Reset the session before continuing.", {
      sessionWorkingHash: session.workingHash,
      currentWorkingHash: workingHash,
    });
  }
  const operation = isPlainObject(body.operation) ? body.operation : {};
  const queryId = typeof body.queryId === 'string' && body.queryId ? body.queryId : null;
  const actionId = typeof operation.actionId === 'string' && operation.actionId ? operation.actionId : null;
  const deleteEntityId = typeof operation.deleteEntityId === 'string' && operation.deleteEntityId ? operation.deleteEntityId : null;
  if (deleteEntityId && (actionId || queryId)) {
    throw fail('PROTOTYPE_TRIAL_INVALID', "deleteEntityId must be used alone, without actionId or queryId.");
  }
  const model = workingCandidate.model;
  const declaredQueries = [
    ...(workingCandidate.queryModule?.queries ?? []),
    ...(model.queries ?? []),
  ];
  const queryDeclaration = queryId ? declaredQueries.find(query => query?.id === queryId) ?? null : null;
  if (queryId && !queryDeclaration) {
    throw fail('PROTOTYPE_TRIAL_INVALID', `Query ${queryId} is not in the working candidate.`, {queryId});
  }
  const sessionWorld = isPlainObject(session?.world) ? clone(session.world) : null;
  const initialWorld = () => buildInitialState(space, workingCandidate, (space.trajectories ?? [])[0] ?? null);
  const world = isPlainObject(operation.world)
    ? clone(operation.world)
    : (sessionWorld ?? initialWorld());
  const runQuery = (targetWorld, query, actorRoles, actor = null) => {
    const {specification, specIdentity} = candidateSpecification(workingCandidate);
    const {result, recordScope} = executeQueryWithRecordRules({
      candidate: workingCandidate,
      queryId: query.id,
      specification,
      specIdentity,
      world: clone(targetWorld),
      input: {},
      actorRoles: [...actorRoles],
      actor,
    });
    return {status: result.status, rows: clone(result.rows ?? []), reasonCodes: [...(result.reasonCodes ?? [])], ...(recordScope ? {recordScope} : {})};
  };
  const recordTrialEvent = ({actionId: eventActionId, entityId = null, actorRoles, status, reasonCodes, inputHash = null, queryResults, actor = null, recordScope = null, recordedAt}) => {
    const worldHash = canonicalHash(world);
    const stateHash = canonicalHash(world);
    spaceInternalApi.writeTransaction(projectDir, body, mutable => {
      spaceInternalApi.pushEvent(mutable, {
        kind: 'space_prototype_trial',
        actionId: eventActionId ?? null,
        entityId,
        actorRoles: [...actorRoles],
        status,
        reasonCodes: [...reasonCodes],
        actor: actor ?? null,
        recordScope: recordScope ? {declared: Boolean(recordScope.declared), status: recordScope.status ?? null, entityId: recordScope.entityId ?? null} : null,
        inputHash,
        worldHash,
        stateHash,
        queryId: typeof body.queryId === 'string' ? body.queryId : null,
        sessionId: typeof session?.id === 'string' ? session.id : null,
        sessionStepIndex: Number.isSafeInteger(session?.steps?.length) ? session.steps.length : null,
        note: "Prototype trial execution and session queries are audit events. They do not change hole, decision or source-review semantics.",
        recordedAt,
        atRevision: mutable.revision,
      });
    });
    spaceInternalApi.resetViewCache(projectDir);
    return {worldHash, stateHash};
  };

  // -------------------------------------------------------------------------
  // Query-only：只读当前会话 world 的查询投影，不执行动作、不改变语义。
  // -------------------------------------------------------------------------
  if (queryId && !actionId) {
    const actorRoles = Array.isArray(operation.actorRoles) ? [...operation.actorRoles] : autoActorRoles(queryDeclaration);
    const actor = prototypeActor(operation);
    let queryResult;
    try {
      queryResult = runQuery(world, queryDeclaration, actorRoles, actor);
    } catch (error) {
      throw fail('PROTOTYPE_TRIAL_INVALID', `Prototype query execution failed: ${String(error?.message ?? error)}`, {queryId});
    }
    const recordedAt = nowIso();
    const {worldHash, stateHash} = recordTrialEvent({
      actionId: null,
      entityId: null,
      actorRoles,
      status: 'queried',
      reasonCodes: [...(queryResult.reasonCodes ?? [])],
      inputHash: null,
      actor,
      recordScope: queryResult.recordScope ?? null,
      recordedAt,
    });
    return {
      action: 'prototype-execute',
      status: 'queried',
      state: clone(world),
      before: clone(world),
      reasonCodes: [...(queryResult.reasonCodes ?? [])],
      notices: [],
      worldHash,
      stateHash,
      candidateId: workingCandidate.id,
      queries: {[queryId]: queryResult},
      ...(queryResult.recordScope ? {recordScope: queryResult.recordScope} : {}),
    };
  }

  // -------------------------------------------------------------------------
  // Delete 记录范围探针（V3）：DSL v4.1 没有 delete 动作引擎，schema 也不派生 delete；
  // 这里只做确定性授权判定，不改变 state。无 delete 声明 => denied/DELETE_SCOPE_NOT_DECLARED。
  // -------------------------------------------------------------------------
  if (deleteEntityId) {
    const actorRoles = Array.isArray(operation.actorRoles) ? [...operation.actorRoles] : [];
    if (actorRoles.some(role => typeof role !== 'string' || !role.length)) {
      throw fail('PROTOTYPE_TRIAL_INVALID', "operation.actorRoles must be an array of role-ID strings.");
    }
    const actor = prototypeActor(operation);
    let decision;
    try {
      decision = checkRequirementDelete(model, {entityId: deleteEntityId, state: clone(world), actorRoles, actor, recordRules});
    } catch (error) {
      throw fail('PROTOTYPE_TRIAL_INVALID', `Delete record-scope evaluation failed: ${String(error?.message ?? error)}`, {
        diagnostics: Array.isArray(error?.diagnostics) ? clone(error.diagnostics) : [],
        entityId: deleteEntityId,
      });
    }
    const recordedAt = nowIso();
    const worldHash = canonicalHash(world);
    const stateHash = canonicalHash(world);
    recordTrialEvent({
      actionId: null,
      entityId: deleteEntityId,
      actorRoles,
      status: decision.status,
      reasonCodes: [...(decision.reasonCodes ?? [])],
      inputHash: null,
      actor,
      recordScope: decision.recordScope ?? null,
      recordedAt,
    });
    return {
      action: 'prototype-execute',
      kind: 'delete-scope',
      entityId: deleteEntityId,
      status: decision.status,
      state: clone(decision.state ?? world),
      before: clone(world),
      reasonCodes: [...(decision.reasonCodes ?? [])],
      notices: [],
      worldHash,
      stateHash,
      candidateId: workingCandidate.id,
      ...(decision.recordScope ? {recordScope: decision.recordScope} : {}),
      deleteExecuted: false,
      note: "V3 delete evaluates record scope without deleting records; DSL v4.1 has no delete execution engine.",
    };
  }

  if (!actionId) {
    throw fail('PROTOTYPE_TRIAL_INVALID', "prototype-execute requires {operation:{actionId,...}}, a queryId-only query, or operation.deleteEntityId.");
  }
  const action = (model.actions ?? []).find(entry => entry.id === actionId);
  if (!action) throw fail('PROTOTYPE_TRIAL_INVALID', `Action ${actionId} is not in the working candidate.`, {actionId});
  const input = isPlainObject(operation.input) ? clone(operation.input) : {};
  const actorRoles = Array.isArray(operation.actorRoles) ? [...operation.actorRoles] : autoActorRoles(action);
  const actor = prototypeActor(operation);
  let observation = null;
  try {
    observation = executeRequirementAction(model, {
      entityId: operation.entityId ?? action.entityId,
      state: clone(world),
      actionId: action.id,
      actorRoles,
      input,
      ...(recordRules.length ? {recordRules} : {}),
      ...(actor ? {actor} : {}),
    });
  } catch (error) {
    throw fail('PROTOTYPE_TRIAL_INVALID', `Prototype execution failed: ${String(error?.message ?? error)}`, {
      diagnostics: Array.isArray(error?.diagnostics) ? clone(error.diagnostics) : [],
      actionId: action.id,
    });
  }
  let queries = null;
  if (queryId) {
    try {
      queries = {[queryId]: runQuery(observation.state, queryDeclaration, actorRoles, actor)};
    } catch (error) {
      throw fail('PROTOTYPE_TRIAL_INVALID', `Prototype query execution failed: ${String(error?.message ?? error)}`, {queryId});
    }
  }
  const recordedAt = nowIso();
  const worldHash = canonicalHash(world);
  const stateHash = canonicalHash(observation.state);
  spaceInternalApi.writeTransaction(projectDir, body, mutable => {
    spaceInternalApi.pushEvent(mutable, {
      kind: 'space_prototype_trial',
      actionId: action.id,
      entityId: action.entityId ?? null,
      actorRoles: [...actorRoles],
      status: observation.status,
      reasonCodes: [...(observation.reasonCodes ?? [])],
      inputHash: canonicalHash(input),
      actor,
      recordScope: observation.recordScope ?? null,
      worldHash,
      stateHash,
      queryId: typeof body.queryId === 'string' ? body.queryId : null,
      sessionId: typeof session?.id === 'string' ? session.id : null,
      sessionStepIndex: Number.isSafeInteger(session?.steps?.length) ? session.steps.length : null,
      note: "Prototype trial execution is an audit event. It does not change hole, decision or source-review semantics.",
      recordedAt,
      atRevision: mutable.revision,
    });
  });
  spaceInternalApi.resetViewCache(projectDir);
  return {
    action: 'prototype-execute',
    status: observation.status,
    state: clone(observation.state),
    before: clone(observation.before),
    reasonCodes: [...(observation.reasonCodes ?? [])],
    notices: [...(observation.notices ?? [])],
    worldHash,
    stateHash,
    candidateId: workingCandidate.id,
    ...(queries ? {queries} : {}),
    ...(observation.recordScope ? {recordScope: observation.recordScope} : {}),
  };
}

// ---------------------------------------------------------------------------
// 自动推进系统任务（advance）：check-stage →（record-evidence）→ check-stage → emit-stage。
// 绝不调用 confirm/select/review-source 等业务决策或来源审阅动作。
// ---------------------------------------------------------------------------
async function advance(projectDir, body, context = {}) {
  const record = readSpaceRecord(projectDir);
  if (!record) throw fail('SPACE_NOT_FOUND', 'This project has no requirement space');
  const space = record.space;
  const stages = orderedStages(space);
  const requested = body.stageIds;
  if (requested !== undefined && (!Array.isArray(requested) || requested.some(id => typeof id !== 'string' || !id))) {
    throw fail('ADVANCE_INVALID', "advance.stageIds must be an array of stage IDs.");
  }
  const targetStageIds = requested ?? stages.map(stage => stage.id);
  for (const stageId of targetStageIds) {
    if (!stageById(space, stageId)) throw fail('ADVANCE_INVALID', `Stage ${stageId} does not exist.`, {stageId});
  }
  const contextForActions = {trustedUser: context.trustedUser !== false, modelClient: context.modelClient ?? null, selection: context.selection ?? {}};
  const steps = [];
  const pushStep = step => {
    if (steps.length < MAX_ADVANCE_STEPS) steps.push(step);
    return steps.length < MAX_ADVANCE_STEPS;
  };
  for (const stageId of targetStageIds) {
    if (steps.length >= MAX_ADVANCE_STEPS) break;
    let checkResult;
    try {
      checkResult = spaceInternalApi.runAction('check-stage', projectDir, {stageId}, contextForActions);
    } catch (error) {
      pushStep({stageId, action: 'check-stage', ok: false, ready: false, code: error?.code ?? 'ADVANCE_INVALID', message: String(error?.message ?? error)});
      break;
    }
    pushStep({stageId, action: 'check-stage', ok: true, status: checkResult?.stability?.status ?? null, evidenceId: checkResult?.evidenceId ?? null});
    let view = spaceInternalApi.readSpaceView(projectDir);
    let stageView = (view.stages ?? []).find(stage => stage.id === stageId) ?? null;
    let readiness = stageView?.readiness ?? {ready: false, blockers: []};
    if (!readiness.ready) {
      const needsEvidence = (readiness.blockers ?? []).some(blocker => blocker.code === 'EVIDENCE_MISSING');
      if (needsEvidence && steps.length < MAX_ADVANCE_STEPS) {
        try {
          const evidenceResult = spaceInternalApi.runAction('record-evidence', projectDir, {stageId}, contextForActions);
          pushStep({stageId, action: 'record-evidence', ok: evidenceResult?.ok === true, ready: false, evidenceIds: evidenceResult?.evidenceIds ?? []});
        } catch (error) {
          pushStep({stageId, action: 'record-evidence', ok: false, ready: false, code: error?.code ?? 'ADVANCE_INVALID', message: String(error?.message ?? error)});
        }
        if (steps.length < MAX_ADVANCE_STEPS) {
          try {
            const recheck = spaceInternalApi.runAction('check-stage', projectDir, {stageId}, contextForActions);
            pushStep({stageId, action: 'check-stage', ok: true, status: recheck?.stability?.status ?? null, evidenceId: recheck?.evidenceId ?? null});
          } catch (error) {
            pushStep({stageId, action: 'check-stage', ok: false, ready: false, code: error?.code ?? 'ADVANCE_INVALID', message: String(error?.message ?? error)});
          }
        }
        view = spaceInternalApi.readSpaceView(projectDir);
        stageView = (view.stages ?? []).find(stage => stage.id === stageId) ?? null;
        readiness = stageView?.readiness ?? readiness;
      }
    }
    if (!readiness.ready || !stageView) {
      pushStep({stageId, action: 'blocked', ok: false, ready: false, blockers: clone(readiness.blockers ?? [])});
      break;
    }
    if (stageView.artifact) {
      pushStep({stageId, action: 'emit-stage', ok: true, ready: true, artifact: {id: stageView.artifact.id, status: stageView.artifact.status}});
      continue;
    }
    if (steps.length >= MAX_ADVANCE_STEPS) {
      pushStep({stageId, action: 'blocked', ok: false, ready: true, blockers: [{code: 'ADVANCE_STEP_BUDGET', message: "The six-step advance limit was reached without committing an artifact."}]});
      break;
    }
    try {
      const emitted = spaceInternalApi.runAction('emit-stage', projectDir, {stageId}, contextForActions);
      if (emitted?.emitted === true) {
        pushStep({stageId, action: 'emit-stage', ok: true, ready: true, artifact: {id: emitted.artifact?.id ?? null, status: emitted.artifact?.status ?? null}});
      } else {
        pushStep({stageId, action: 'emit-stage', ok: false, ready: false, blockers: clone(emitted?.blockers ?? [])});
        break;
      }
    } catch (error) {
      pushStep({stageId, action: 'emit-stage', ok: false, ready: false, code: error?.code ?? 'ADVANCE_INVALID', message: String(error?.message ?? error)});
      break;
    }
  }
  return {action: 'advance', steps, stepCount: steps.length, maxSteps: MAX_ADVANCE_STEPS};
}

// ---------------------------------------------------------------------------
// 接受基线（accept-baseline）。
// ---------------------------------------------------------------------------
function activeUnresolvedHoles(space) {
  const values = new Map();
  for (const hole of space?.holes ?? []) {
    const value = resolvedValue(space, hole);
    if (value !== undefined) values.set(hole.id, value);
  }
  return (space?.holes ?? []).filter(hole => {
    if (hole.status === 'out_of_scope') return false;
    if (!hole.activeWhen) return effectiveHoleStatus(space, hole.id) !== 'resolved';
    if (!values.has(hole.activeWhen.holeId)) return true;
    if (JSON.stringify(values.get(hole.activeWhen.holeId)) !== JSON.stringify(hole.activeWhen.equals)) return false;
    return effectiveHoleStatus(space, hole.id) !== 'resolved';
  });
}

function residualFromArtifacts(artifacts) {
  const residual = [];
  for (const artifact of artifacts) {
    for (const id of artifact.residualHoleIds ?? []) residual.push({kind: 'hole', id, label: id, targetStageId: artifact.stageId ?? null});
    for (const id of artifact.residualObligationIds ?? []) residual.push({kind: 'obligation', id, label: id, targetStageId: artifact.stageId ?? null});
  }
  return residual;
}

// ---------------------------------------------------------------------------
// 观察契约（第二轮 A）：接受门槛与 UI 共用同一份服务端重算结果。
// ---------------------------------------------------------------------------
let observationCorePromise = null;
async function loadObservationCore() {
  if (!observationCorePromise) {
    observationCorePromise = (async () => {
      try {
        const [observation, readback] = await Promise.all([import('./observation.mjs'), import('./readback.mjs')]);
        return {observation, readback};
      } catch {
        return null;
      }
    })();
  }
  return observationCorePromise;
}

function queryModuleForCandidate(candidate) {
  if (candidate?.queryModule?.queries) return candidate.queryModule;
  return {schema: 'aisep-rdl-query-module/1', queries: candidate?.model?.queries ?? []};
}

async function observationContractsFor({space, view = null, candidate, now = nowIso()}) {
  const core = await loadObservationCore();
  if (!core) return {contracts: [], byRequirement: {}, available: false, error: {code: 'OBSERVATION_MODULE_UNAVAILABLE', message: "The observation-contract module is unavailable."}};
  if (!candidate?.model) return {contracts: [], byRequirement: {}, available: true, error: {code: 'OBSERVATION_CANDIDATE_MISSING', message: "No working candidate is available."}};
  try {
    const readback = core.readback.analyzePersistReadback({model: candidate.model, queryModule: queryModuleForCandidate(candidate)});
    const built = core.observation.buildObservationContracts({space, view, readback, workingCandidate: candidate, now});
    return {...built, available: true, error: null};
  } catch (error) {
    return {
      contracts: [],
      byRequirement: {},
      available: true,
      error: {code: error?.code ?? 'OBSERVATION_CONTRACT_INVALID', message: String(error?.message ?? error)},
    };
  }
}

function evaluatedContracts(built) {
  return (built?.contracts ?? []).map(contract => ({...clone(contract), status: contract.status ?? 'blocked'}));
}

function dueContractsForStages(contracts, targetStageIds) {
  const targets = new Set(targetStageIds ?? []);
  return contracts.filter(contract => {
    const scope = contract?.scope?.stageIds;
    if (Array.isArray(scope) && scope.length) return scope.some(stageId => targets.has(stageId));
    return contract?.dueStageId ? targets.has(contract.dueStageId) : false;
  });
}

function observationBlockersFor(contracts) {
  return contracts
    .filter(contract => contract.status !== 'passed')
    .map(contract => ({
      code: 'OBSERVATION_CONTRACT_FAILED',
      message: `Observation contract ${contract.id ?? ''} did not pass (${contract.status ?? 'blocked'})`,
      targetId: contract.requirementId ?? null,
      requirementId: contract.requirementId ?? null,
      contractId: contract.id ?? null,
      version: contract.version ?? null,
      detail: {
        status: contract.status ?? 'blocked',
        checks: clone(contract.checks ?? []),
        blockers: clone(contract.blockers ?? []),
      },
    }));
}

function observationSummary(contracts) {
  const items = contracts.map(contract => ({
    id: contract.id ?? null,
    requirementId: contract.requirementId ?? null,
    version: contract.version ?? null,
    status: contract.status ?? 'blocked',
    checksHash: canonicalHash((contract.checks ?? []).map(check => ({
      id: check.id,
      status: check.status,
      diagnostics: (check.diagnostics ?? []).map(diagnostic => diagnostic.code ?? null),
    }))),
  }));
  return {schema: 'aisep-hci-observation-summary/1', contracts: items, hash: canonicalHash(items)};
}

// ---------------------------------------------------------------------------
// 接受事务 intent：event → governance → 清 intent，崩溃可恢复；重复接受幂等。
// ---------------------------------------------------------------------------
function intentFile(projectDir) {
  return path.join(spaceDir(projectDir), 'accept-intent.json');
}

function readIntent(projectDir) {
  try {
    const raw = fs.readFileSync(intentFile(projectDir), 'utf8');
    const parsed = JSON.parse(raw);
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function writeIntent(projectDir, intent) {
  writeJsonAtomic(intentFile(projectDir), intent);
}

function clearIntent(projectDir) {
  try {
    fs.rmSync(intentFile(projectDir), {force: true});
  } catch {
    // best effort
  }
}

function faultPoint() {
  const value = process.env.AISEP_HCI_FAULT_INJECT ?? process.env.DSH_HCI_FAULT_INJECT ?? null;
  return value === 'after-event' || value === 'before-event' ? value : null;
}

function faultError(point) {
  return fail('HCI_ACCEPT_FAULT_INJECTED', `Injected test fault: ${point}`, {point});
}

function governanceHasBaseline(governance, baselineId) {
  return (governance?.acceptedBaselines ?? []).some(baseline => baseline?.id === baselineId);
}

function setBaselinePointers(governance, baseline) {
  for (const stageId of baseline?.scope?.stageIds ?? []) governance.currentBaselineByStage[stageId] = baseline.id;
}

/**
 * 恢复未完成的接受事务。返回 {recovered, committed, baselineId}。
 * - intent 无对应空间事件（before-event 崩溃）：丢弃 intent，无任何提交；
 * - 事件存在但 governance 无该 baseline（after-event 崩溃）：补提交 governance + 指针；
 * - intent 标记 aborted（例如 governance CAS 过期）：不提交，只清理 intent，避免错误指针。
 */
async function recoverAcceptance(projectDir) {
  const intent = readIntent(projectDir);
  if (!intent) return {recovered: false, committed: false, baselineId: null};
  const record = readSpaceRecord(projectDir);
  if (!record) {
    clearIntent(projectDir);
    return {recovered: true, committed: false, baselineId: null};
  }
  const baseline = intent.baseline;
  const baselineId = baseline?.id ?? null;
  if (!baselineId || !isPlainObject(baseline)) {
    clearIntent(projectDir);
    return {recovered: true, committed: false, baselineId: null};
  }
  if (intent.aborted) {
    clearIntent(projectDir);
    return {recovered: true, committed: false, baselineId};
  }
  const event = (record.space.events ?? []).find(entry => entry?.kind === 'space_baseline_accepted' && entry?.baselineId === baselineId);
  const governance = readGovernance(projectDir);
  if (!event) {
    // 事件尚未写入：事务没有提交过，清理 intent 以允许用户重试。
    clearIntent(projectDir);
    return {recovered: true, committed: false, baselineId};
  }
  let committed = false;
  if (!governanceHasBaseline(governance, baselineId)) {
    mutateGovernance(projectDir, current => {
      if (!governanceHasBaseline(current, baselineId)) current.acceptedBaselines.push(baseline);
      setBaselinePointers(current, baseline);
      return current;
    }, {action: 'accept-baseline-recover'});
    committed = true;
  } else {
    const pointers = baseline.scope?.stageIds ?? [];
    const missing = pointers.filter(stageId => governance.currentBaselineByStage?.[stageId] !== baselineId);
    if (missing.length) {
      mutateGovernance(projectDir, current => {
        setBaselinePointers(current, baseline);
        return current;
      }, {action: 'accept-baseline-pointer-recover'});
      committed = true;
    }
  }
  clearIntent(projectDir);
  spaceInternalApi.resetViewCache(projectDir);
  return {recovered: true, committed, baselineId};
}

async function acceptBaseline(projectDir, body, context = {}) {
  await recoverAcceptance(projectDir);
  const record = readSpaceRecord(projectDir);
  if (!record) throw fail('SPACE_NOT_FOUND', 'This project has no requirement space');
  const space = record.space;
  const view = spaceInternalApi.readSpaceView(projectDir, {selection: context.selection ?? {}, modelClient: context.modelClient ?? null});
  if (!view) throw fail('HCI_VIEW_FAILED', "The requirements-space view could not be read.");
  const working = workingIdentity(space);
  if (typeof body.expectedWorkingHash === 'string' && body.expectedWorkingHash !== working.hash) {
    throw fail('BASELINE_WORKING_STALE', "The displayed working version changed. Review the current version before accepting it.", {
      expectedWorkingHash: body.expectedWorkingHash,
      currentWorkingHash: working.hash,
      currentWorkingRevision: working.revision,
    });
  }
  const requestedStages = body.stageIds;
  if (requestedStages !== undefined && (!Array.isArray(requestedStages) || requestedStages.some(id => typeof id !== 'string' || !id))) {
    throw fail('BASELINE_NOT_READY', "accept-baseline.stageIds must be an array of stage IDs.", {blockers: [{code: 'BASELINE_NOT_READY', message: "Invalid stageIds."}]});
  }
  const ordered = orderedStages(space);
  const targetStageIds = requestedStages ?? (space.finalDeliveryChecklist?.requiredStageIds ?? view.finalDeliveryChecklist?.requiredStageIds ?? ordered.map(stage => stage.id));
  for (const stageId of targetStageIds) {
    if (!stageById(space, stageId)) {
      throw fail('BASELINE_NOT_READY', `Stage ${stageId} does not exist.`, {blockers: [{code: 'BASELINE_NOT_READY', message: `Stage ${stageId} does not exist.`, targetId: stageId}]});
    }
  }
  const governanceBefore = readGovernance(projectDir);
  const expectedGovernanceRevision = Number.isSafeInteger(body.expectedGovernanceRevision) ? body.expectedGovernanceRevision : null;
  if (expectedGovernanceRevision !== null && expectedGovernanceRevision !== governanceBefore.revision) {
    throw fail('BASELINE_GOVERNANCE_STALE', `The governance version changed: expected ${expectedGovernanceRevision}, current ${governanceBefore.revision}`, {
      expectedGovernanceRevision,
      currentGovernanceRevision: governanceBefore.revision,
    });
  }
  // 重复接受幂等：同一语义工作版本 + 同一接受范围已有基线 → 返回该基线，不新增事件/记录。
  const existingBaseline = (governanceBefore.acceptedBaselines ?? []).find(baseline =>
    baseline?.workingHash === working.hash
    && JSON.stringify([...(baseline.scope?.stageIds ?? [])].sort()) === JSON.stringify([...targetStageIds].sort()));
  if (existingBaseline) {
    return {
      action: 'accept-baseline',
      baseline: existingBaseline,
      package: existingBaseline.package ?? null,
      governanceRevision: governanceBefore.revision,
      scope: clone(existingBaseline.scope ?? {stageIds: targetStageIds, capabilityIds: []}),
      idempotent: true,
    };
  }
  const computation = spaceInternalApi.computation(projectDir, space);
  const workingCandidate = computation.candidates.status === 'sat'
    ? await selectWorkingCandidate(computation.candidates, space)
    : null;
  // 服务端重算观察契约；UI 的 view.observationContracts 使用同一函数。
  const builtContracts = await observationContractsFor({space, view, candidate: workingCandidate, now: nowIso()});
  const contractEvaluations = evaluatedContracts(builtContracts);
  const dueContracts = dueContractsForStages(contractEvaluations, targetStageIds);
  const blockers = [];
  for (const hole of activeUnresolvedHoles(space)) {
    blockers.push({code: 'BASELINE_NOT_READY', message: `Hole ${hole.id} is unresolved.`, targetId: hole.id, detail: {kind: 'hole'}});
  }
  if (space.sourceLedger) {
    const uncovered = space.sourceLedger.coverage?.uncoveredClauseIds ?? [];
    for (const clauseId of uncovered) blockers.push({code: 'BASELINE_NOT_READY', message: `Source clause ${clauseId} is not covered.`, targetId: clauseId, detail: {kind: 'source'}});
    for (const obligation of space.sourceLedger.obligations ?? []) {
      if (obligation.status !== 'confirmed') blockers.push({code: 'BASELINE_NOT_READY', message: `Source obligation ${obligation.id} is not confirmed.`, targetId: obligation.id, detail: {kind: 'source-obligation'}});
    }
  }
  const stageViews = new Map((view.stages ?? []).map(stage => [stage.id, stage]));
  const artifacts = [];
  for (const stageId of targetStageIds) {
    const stageView = stageViews.get(stageId);
    if (!stageView) {
      blockers.push({code: 'BASELINE_NOT_READY', message: `Stage ${stageId} has no view.`, targetId: stageId});
      continue;
    }
    if (!stageView.readiness?.ready) {
      blockers.push({code: 'BASELINE_NOT_READY', message: `Stage ${stageId} is not Ready.`, targetId: stageId, detail: {blockers: clone(stageView.readiness?.blockers ?? [])}});
    }
    if (!stageView.artifact) {
      blockers.push({code: 'BASELINE_NOT_READY', message: `Stage ${stageId} has no committed artifact yet.`, targetId: stageId});
    } else {
      const artifact = (space.artifacts ?? []).find(entry => entry.id === stageView.artifact.id);
      if (artifact) artifacts.push(artifact);
    }
  }
  blockers.push(...observationBlockersFor(dueContracts));
  if (blockers.length) throw fail('BASELINE_NOT_READY', "Baseline acceptance prerequisites are not satisfied.", {blockers});
  const primaryStageId = [...targetStageIds]
    .map(stageId => ({stageId, order: stageById(space, stageId)?.order ?? 0}))
    .sort((left, right) => right.order - left.order)[0]?.stageId ?? targetStageIds[targetStageIds.length - 1];
  const built = buildDeliveryBundle({space, stageId: primaryStageId, now: nowIso(), computation});
  if (!built.ok) throw fail('BASELINE_NOT_READY', "The delivery-package prerequisites are not satisfied, so the baseline cannot be accepted.", {blockers: built.blockers});
  const bundle = built.bundle;
  const baseline = createBaselineRecord({
    id: `baseline.${governanceBefore.acceptedBaselines.length + 1}`,
    acceptedBy: typeof body.acceptedBy === 'string' && body.acceptedBy ? body.acceptedBy : 'user',
    scope: {
      stageIds: [...targetStageIds],
      capabilityIds: [...(body.capabilityIds ?? [])],
    },
    workingRevision: working.revision,
    workingHash: working.hash,
    spaceId: space.id,
    artifactIds: artifacts.map(artifact => artifact.id),
    evidenceIds: unique(artifacts.flatMap(artifact => artifact.evidenceIds ?? [])),
    decisionIds: unique(artifacts.flatMap(artifact => artifact.decisionIds ?? [])),
    sourceLedgerHash: artifacts[0]?.sourceLedgerHash ?? null,
    packageV4: bundle.packageV4,
    summary: {capabilityStatuses: [], residual: residualFromArtifacts(artifacts)},
    observation: observationSummary(contractEvaluations),
  });
  const intentId = `intent.${canonicalHash({baselineId: baseline.id, workingHash: baseline.workingHash, at: nowIso()}).slice(0, 16)}`;
  const intent = {
    schema: 'aisep-hci-accept-intent/1',
    id: intentId,
    createdAt: nowIso(),
    phase: 'prepared',
    baseline,
    scope: clone(baseline.scope),
    expectedWorkingHash: working.hash,
    expectedGovernanceRevision,
  };
  writeIntent(projectDir, intent);
  const startedAt = nowIso();
  const point = faultPoint();
  if (point === 'before-event') throw faultError(point);
  const event = spaceInternalApi.writeTransaction(projectDir, body, mutable => spaceInternalApi.pushEvent(mutable, {
    kind: 'space_baseline_accepted',
    baselineId: baseline.id,
    baselineHash: baseline.hash,
    intentId,
    scope: clone(baseline.scope),
    workingRevision: baseline.workingRevision,
    workingHash: baseline.workingHash,
    package: clone(baseline.package),
    observation: clone(baseline.observation),
    note: typeof body.note === 'string' ? body.note.slice(0, 500) : '',
    recordedAt: startedAt,
    atRevision: mutable.revision,
  }));
  writeIntent(projectDir, {...intent, phase: 'event-written', eventId: event.id, eventAt: startedAt});
  if (point === 'after-event') throw faultError(point);
  let governance = null;
  try {
    const mutated = mutateGovernance(projectDir, current => {
      if (!governanceHasBaseline(current, baseline.id)) current.acceptedBaselines.push(baseline);
      setBaselinePointers(current, baseline);
      return current;
    }, {action: 'accept-baseline', expectedRevision: expectedGovernanceRevision});
    governance = mutated.governance;
  } catch (error) {
    if (error?.code === 'HCI_GOVERNANCE_STALE') {
      // 明确失败且不留下错误指针；cleanup 交给 recoverAcceptance（intent.aborted）。
      writeIntent(projectDir, {...intent, phase: 'event-written', eventId: event.id, aborted: true, abortReason: 'governance-stale'});
      throw fail('BASELINE_GOVERNANCE_STALE', error.message, {expected: error.expected, current: error.current, currentGovernanceRevision: error.current});
    }
    throw error;
  }
  clearIntent(projectDir);
  spaceInternalApi.resetViewCache(projectDir);
  return {
    action: 'accept-baseline',
    baseline,
    package: baseline.package,
    governanceRevision: governance?.revision ?? null,
    scope: clone(baseline.scope),
    idempotent: false,
    observation: observationSummary(contractEvaluations),
  };
}

// ---------------------------------------------------------------------------
// 解释修订（update-interpretation）。
// ---------------------------------------------------------------------------
function updateInterpretation(projectDir, body, {canonicalNarrative = false} = {}) {
  const record = readSpaceRecord(projectDir);
  if (!record) throw fail('SPACE_NOT_FOUND', 'This project has no requirement space');
  const space = record.space;
  const ledger = space.sourceLedger;
  if (!isPlainObject(ledger)) throw fail('INTERPRETATION_INVALID', "The current space has no source ledger, so its interpretations cannot be revised.");
  if (typeof body.obligationId !== 'string' || !body.obligationId) throw fail('INTERPRETATION_INVALID', "update-interpretation requires obligationId.");
  if (typeof body.text !== 'string' || !body.text.trim()) throw fail('INTERPRETATION_INVALID', "Interpretation text must not be empty.");
  const text = body.text.trim();
  if ([...text].length > MAX_INTERPRETATION_CHARS) throw fail('INTERPRETATION_INVALID', `Interpretation text must not exceed ${MAX_INTERPRETATION_CHARS} characters.`, {length: [...text].length});
  const obligation = (ledger.obligations ?? []).find(entry => entry?.id === body.obligationId);
  if (!obligation) {
    throw fail('INTERPRETATION_INVALID', `Source obligation ${body.obligationId} does not exist.`, {obligationId: body.obligationId});
  }
  const note = typeof body.note === 'string' ? body.note : '';
  if (note.length > MAX_INTERPRETATION_NOTE_CHARS) {
    throw fail('INTERPRETATION_INVALID', `Corrected original text must not exceed ${MAX_INTERPRETATION_NOTE_CHARS} characters.`);
  }
  const original = (ledger.clauses ?? []).find(clause => clause.id === obligation.clauseId)?.text ?? '';
  if (canonicalNarrative && !isCanonicalEnglish(text, [original, note])) {
    throw fail('DRAFT_NARRATIVE_ENGLISH_REQUIRED', "Enter the canonical interpretation in English. Put any corrected Chinese original in the separate original-text correction field.");
  }
  const recordedAt = nowIso();
  spaceInternalApi.writeTransaction(projectDir, body, mutable => {
    const mutableLedger = mutable.sourceLedger;
    const obligation = (mutableLedger.obligations ?? []).find(entry => entry?.id === body.obligationId);
    obligation.text = text;
    obligation.status = 'pending_review';
    obligation.reviewedAt = null;
    obligation.reviewer = null;
    if (note) obligation.note = note;
    mutableLedger.coverageHash = canonicalHash({
      inputTextHash: mutableLedger.inputTextHash ?? null,
      clauses: mutableLedger.clauses ?? [],
      obligations: mutableLedger.obligations ?? [],
    });
    spaceInternalApi.pushEvent(mutable, {
      kind: 'space_interpretation_updated',
      obligationId: body.obligationId,
      clauseId: obligation.clauseId ?? null,
      textHash: canonicalHash({text}),
      status: 'pending_review',
      coverageHash: mutableLedger.coverageHash,
      note,
      recordedAt,
      atRevision: mutable.revision,
    });
  });
  spaceInternalApi.resetViewCache(projectDir);
  return {
    action: 'update-interpretation',
    obligationId: body.obligationId,
    text,
    status: 'pending_review',
    workingHash: workingIdentity({...space, sourceLedger: undefined}).hash ?? null,
  };
}

// ---------------------------------------------------------------------------
// 同项目类型化修复（第二轮 B）：repair-readback / apply-repair。
// ---------------------------------------------------------------------------
async function loadRepairCore() {
  try {
    return await import('./repair.mjs');
  } catch (error) {
    throw fail('REPAIR_RESULT_INVALID', `The structural-repair module is unavailable: ${String(error?.message ?? error)}`);
  }
}

function proposalHashOf(proposal) {
  const {proposalHash, ...rest} = proposal ?? {};
  void proposalHash;
  return canonicalHash(rest);
}

async function repairContext(projectDir, context = {}) {
  const record = readSpaceRecord(projectDir);
  if (!record) throw fail('SPACE_NOT_FOUND', 'This project has no requirement space');
  const space = record.space;
  const view = spaceInternalApi.readSpaceView(projectDir, {selection: context.selection ?? {}, modelClient: context.modelClient ?? null});
  if (!view) throw fail('HCI_VIEW_FAILED', "The requirements-space view could not be read.");
  const computation = spaceInternalApi.computation(projectDir, space);
  const workingCandidate = computation.candidates.status === 'sat' ? await selectWorkingCandidate(computation.candidates, space) : null;
  const built = await observationContractsFor({space, view, candidate: workingCandidate, now: nowIso()});
  const contracts = evaluatedContracts(built);
  return {record, space, view, computation, workingCandidate, contracts, built};
}

function findContract(contracts, {contractId = null, requirementId = null} = {}) {
  if (contractId) return contracts.find(contract => contract.id === contractId) ?? null;
  if (requirementId) return contracts.find(contract => contract.requirementId === requirementId) ?? null;
  return contracts.find(contract => contract.kind === 'save-readback' && contract.status !== 'passed') ?? contracts[0] ?? null;
}

async function repairReadback(projectDir, body, context = {}) {
  const repair = await loadRepairCore();
  const {space, view, contracts} = await repairContext(projectDir, context);
  const contract = findContract(contracts, {contractId: body.contractId ?? null, requirementId: body.requirementId ?? null});
  if (!contract) {
    throw fail('REPAIR_RESULT_INVALID', "No repairable observation contract was found; requirementId or contractId is required.", {
      availableContracts: contracts.map(entry => ({id: entry.id, requirementId: entry.requirementId, status: entry.status})),
      observationError: null,
    });
  }
  const proposal = repair.buildReadbackRepairProposal({
    space,
    view,
    contract,
    policyChoice: isPlainObject(body.policyChoice) ? body.policyChoice : null,
    now: nowIso(),
  });
  return {action: 'repair-readback', proposal};
}

async function applyRepair(projectDir, body, context = {}) {
  const repair = await loadRepairCore();
  const proposal = body.proposal;
  if (!isPlainObject(proposal) || proposal.schema !== repair.REPAIR_SCHEMA) {
    throw fail('REPAIR_RESULT_INVALID', "apply-repair requires a valid structural-repair proposal.");
  }
  const record = readSpaceRecord(projectDir);
  if (!record) throw fail('SPACE_NOT_FOUND', 'This project has no requirement space');
  const space = record.space;
  const working = workingIdentity(space);
  const proposalHash = proposalHashOf(proposal);
  if (typeof body.proposalHash !== 'string' || body.proposalHash !== proposalHash) {
    throw fail('REPAIR_RESULT_INVALID', "The repair proposal hash does not match its content; the proposal may be modified or stale.", {
      expectedProposalHash: body.proposalHash ?? null,
      actualProposalHash: proposalHash,
    });
  }
  const priorEvent = (space.events ?? []).find(entry => entry?.kind === 'space_structural_repair_applied' && entry?.proposalHash === proposalHash);
  const statedBaseHash = typeof body.baseWorkingHash === 'string' && body.baseWorkingHash
    ? body.baseWorkingHash
    : (isPlainObject(proposal.generation) && typeof proposal.generation.workingHash === 'string' ? proposal.generation.workingHash : null);
  if (priorEvent) {
    return {
      action: 'apply-repair',
      applied: false,
      idempotent: true,
      proposalId: priorEvent.proposalId ?? proposal.id ?? null,
      before: clone(priorEvent.before ?? null),
      after: clone(priorEvent.after ?? null),
      contractAfter: null,
      diff: clone(proposal.diff ?? []),
      eventId: priorEvent.id,
      note: "This repair proposal was already applied; returning the idempotent result.",
    };
  }
  if (statedBaseHash && statedBaseHash !== working.hash) {
    throw fail('REPAIR_WORKING_STALE', "The working draft changed and the repair proposal targets an older version. Generate a new preview.", {
      expectedWorkingHash: statedBaseHash,
      currentWorkingHash: working.hash,
      currentWorkingRevision: working.revision,
    });
  }
  const view = spaceInternalApi.readSpaceView(projectDir, {selection: context.selection ?? {}, modelClient: context.modelClient ?? null});
  const computation = spaceInternalApi.computation(projectDir, space);
  if (computation.candidates.status !== 'sat') {
    throw fail('REPAIR_RESULT_INVALID', `The current candidate domain has status ${computation.candidates.status}, so the repair result cannot be verified.`);
  }
  const currentWorkingCandidate = await selectWorkingCandidate(computation.candidates, space);
  const builtBefore = await observationContractsFor({space, view, candidate: currentWorkingCandidate, now: nowIso()});
  const contractsBefore = evaluatedContracts(builtBefore);
  const contractBefore = findContract(contractsBefore, {contractId: proposal.contractId ?? null, requirementId: proposal.requirementId ?? null});
  if (!contractBefore) {
    throw fail('REPAIR_RESULT_INVALID', "The observation contract targeted by the repair proposal no longer exists.", {contractId: proposal.contractId ?? null, requirementId: proposal.requirementId ?? null});
  }
  const choice = body.policyChoice ?? proposal.policyChoice ?? null;
  let result = null;
  try {
    result = repair.applyReadbackRepair({space, contract: contractBefore, proposal, policyChoice: choice, now: nowIso()});
  } catch (error) {
    if (error?.code === 'REPAIR_POLICY_UNSUPPORTED') throw fail('REPAIR_RESULT_INVALID', String(error.message), {diagnostics: [{code: error.code, message: error.message}]});
    if (error?.code) throw error;
    throw fail('REPAIR_RESULT_INVALID', `In-memory repair failed: ${String(error?.message ?? error)}`);
  }
  const nextSpace = result.space;
  const diagnostics = [];
  try {
    validateSpace(nextSpace);
  } catch (error) {
    diagnostics.push({code: error?.code ?? 'REPAIR_RESULT_INVALID', message: `The repaired space failed schema validation: ${String(error?.message ?? error)}`});
  }
  const nextCandidates = buildCandidates(nextSpace, {maxCandidates: 2048, maxMaterializations: 2048});
  const validCount = nextCandidates?.validCandidateIds?.length ?? 0;
  if (nextCandidates.status !== 'sat' || validCount < 1) {
    diagnostics.push({code: 'REPAIR_RESULT_INVALID', message: `The repaired candidate domain is unavailable (status=${nextCandidates.status}, valid=${validCount})`});
  }
  const afterCandidate = validCount ? await selectWorkingCandidate(nextCandidates) : null;
  const builtAfter = afterCandidate
    ? await observationContractsFor({space: nextSpace, view: null, candidate: afterCandidate, now: nowIso()})
    : {contracts: [], error: {code: 'REPAIR_RESULT_INVALID', message: "No working candidate remains after repair."}};
  const contractsAfter = evaluatedContracts(builtAfter);
  const failedAfter = contractsAfter.filter(contract => contract.status !== 'passed');
  if (builtAfter.error) diagnostics.push({code: builtAfter.error.code ?? 'OBSERVATION_CONTRACT_INVALID', message: builtAfter.error.message ?? "Observation-contract recomputation failed."});
  if (failedAfter.length) {
    diagnostics.push(...failedAfter.map(contract => ({
      code: 'OBSERVATION_CONTRACT_FAILED',
      message: `After repair, observation contract ${contract.id ?? ''} still did not pass (${contract.status})`,
      requirementId: contract.requirementId ?? null,
      checks: clone(contract.checks ?? []),
    })));
  }
  const contractAfter = findContract(contractsAfter, {contractId: proposal.contractId ?? null, requirementId: proposal.requirementId ?? null}) ?? null;
  if (!contractAfter || contractAfter.status !== 'passed') {
    diagnostics.push({code: 'REPAIR_RESULT_INVALID', message: "The same frozen case still fails its observation contract after repair."});
  }
  if (diagnostics.length) {
    throw fail('REPAIR_RESULT_INVALID', "The repair result failed in-memory validation. No changes were written.", {diagnostics, proposalHash});
  }
  const before = {
    status: contractBefore.status ?? 'blocked',
    checksHash: canonicalHash((contractBefore.checks ?? []).map(check => ({id: check.id, status: check.status, diagnostics: (check.diagnostics ?? []).map(diagnostic => diagnostic.code ?? null)}))),
    checks: (contractBefore.checks ?? []).map(check => ({id: check.id, status: check.status})),
  };
  const after = {
    status: contractAfter.status,
    checksHash: canonicalHash((contractAfter.checks ?? []).map(check => ({id: check.id, status: check.status, diagnostics: (check.diagnostics ?? []).map(diagnostic => diagnostic.code ?? null)}))),
    checks: (contractAfter.checks ?? []).map(check => ({id: check.id, status: check.status})),
  };
  const diffHash = canonicalHash(result.diff);
  const recordedAt = nowIso();
  let repairEvent = null;
  spaceInternalApi.writeTransaction(projectDir, body, mutable => {
    if (!mutable.base) mutable.base = {};
    mutable.base.model = clone(nextSpace.base.model);
    mutable.base.defaults = clone(nextSpace.base.defaults);
    if (nextSpace.base.queryModule !== undefined) mutable.base.queryModule = clone(nextSpace.base.queryModule);
    repairEvent = spaceInternalApi.pushEvent(mutable, {
      kind: 'space_structural_repair_applied',
      proposalId: proposal.id ?? null,
      proposalHash,
      requirementId: proposal.requirementId ?? null,
      contractId: proposal.contractId ?? contractBefore.id ?? null,
      repairKind: proposal.kind ?? 'save-readback',
      diffHash,
      before,
      after,
      generatedAt: proposal.generation?.generatedAt ?? null,
      actor: 'system',
      note: typeof body.note === 'string' ? body.note.slice(0, 500) : '',
      recordedAt,
      atRevision: mutable.revision,
    });
    return repairEvent;
  });
  spaceInternalApi.resetViewCache(projectDir);
  return {
    action: 'apply-repair',
    applied: true,
    proposalId: proposal.id ?? null,
    proposalHash,
    before,
    after,
    contractAfter: {
      id: contractAfter.id ?? null,
      requirementId: contractAfter.requirementId ?? null,
      version: contractAfter.version ?? null,
      status: contractAfter.status,
      checks: (contractAfter.checks ?? []).map(check => ({id: check.id, status: check.status, diagnostics: clone(check.diagnostics ?? [])})),
      blockers: clone(contractAfter.blockers ?? []),
    },
    diff: clone(result.diff ?? proposal.diff ?? []),
    diffHash,
    eventId: repairEvent?.id ?? null,
  };
}
export const hciActionHandlers = Object.freeze({
  'prototype-execute': prototypeExecute,
  advance,
  'accept-baseline': acceptBaseline,
  'update-interpretation': updateInterpretation,
  'repair-readback': repairReadback,
  'apply-repair': applyRepair,
});

export {
  readLatestDelivery as _readLatestDelivery,
  activeUnresolvedHoles as _activeUnresolvedHoles,
  observationContractsFor as _observationContractsFor,
  recoverAcceptance as _recoverAcceptance,
};
