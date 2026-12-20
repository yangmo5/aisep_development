import {adoptedBusinessVersion,adoptedPublication} from '../requirements/space/hci/business-versions.mjs';
import {persistBusinessBasis} from './business-release.mjs';
// server/engine2/requirements-package-adapter.mjs ── T14 已验证开发包 → engine2 开发输入适配层。
//
// 本模块只做两件事：
//   1. `buildDevelopmentInput({consumedPackage})`：只接收 T13 `consumeRequirementsPackageV4()`
//      成功返回的**受限只读消费者投影**（`aisep-requirements-consumer-view/2`），产出
//      `aisep-rdl-development-input/1`：{packageIdentity,tasks,contractBindings,
//      acceptanceBindings,qualityContracts,gaps}。它为下游 plan/实现/硬检查提供**唯一任务与
//      绑定来源**，不复制包内 pins、不重新推导业务答案、不产生第二套可编辑业务权威。
//   2. 显式 `rdl` 项目模式的版本化开关、开发输入/生成物合同的磁盘约定与读写，以及
//      PLAN.md 的包身份绑定注释（供 plan 门禁与工作台定位）。
//
// 边界（T13 交接口）：
//   - `currentReady/ready` 必须来自外部可信 pins 的验证；本模块只信任消费者投影的
//     `ok/code/handoff/readiness` 与 `verifiedPins`（校验哈希形状 + 与 package.specHash 一致），
//     绝不把包内自证布尔当作放行依据。
//   - 消费投影有意不暴露查询的 allowedRoles/visibility/projection 表达式与场景步骤到
//     action/query 的映射；这些声明由硬检查在**校验过的包字节**上独立执行，
//     开发输入以显式 gap（CONTRACT_PROJECTION_LIMITATION）记录该边界，而不是臆造。
//   - 生成物合同（`aisep-rdl-generated-contract/1`）由实现方（模型/生成器）写出，是
//     “哪些 requirementObjectId 由哪个真实入口实现”的只读声明；本模块只读、只核对，不代写。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {canonicalHash} from '../requirements/identity.mjs';
import {projectPresentationEffects,effectInstructions} from './presentation-effects.mjs';
import {verifyRequirementsRelease} from '../requirements/space/requirements-release.mjs';
import {classifyReleaseScenarios} from '../requirements/space/requirements-release/contracts.mjs';
import {applicationDependencyManifest,deriveApplicationProfile,validateApplicationProfile} from './application-profile.mjs';

export const DEVELOPMENT_INPUT_SCHEMA = 'aisep-rdl-development-input/1';
export const DEVELOPMENT_INPUT_VERSION = 1;
export const CONSUMER_PROJECTION_SCHEMA = 'aisep-requirements-consumer-view/2';
export const CONSUMER_PACKAGE_SCHEMA = 'aisep-requirements-package/4';

/** 显式项目模式：legacy（旧路径，保持既有 engine2 行为）与 rdl（消费已验证开发包）。 */
export const PROJECT_MODE_SCHEMA = 'aisep-rdl-project-mode/1';
export const PROJECT_MODE_VERSION = 1;
export const LEGACY_PROJECT_MODE = 'legacy';
export const RDL_PROJECT_MODE = 'rdl';
export const PROJECT_MODES = Object.freeze([LEGACY_PROJECT_MODE, RDL_PROJECT_MODE]);

/** 生成物合同：实现方声明每个绑定对应的真实文件/入口 + 未实现能力。 */
export const GENERATED_CONTRACT_SCHEMA = 'aisep-rdl-generated-contract/1';
/** RDL 硬检查证据报告（只证明“生成物按当前包合同执行通过”，不等于外部/业务验收）。 */
export const RDL_CHECKS_SCHEMA = 'aisep-rdl-checks/1';

/** 项目目录相对路径（相对 projectDir）。 */
export const DEVELOPMENT_INPUT_RELATIVE_PATH = 'development/development-input.json';
export const DEVELOPMENT_INPUT_SHA256_RELATIVE_PATH = 'development/development-input.sha256';
/** 工作区相对路径（相对 <projectDir>/workspace）。 */
export const GENERATED_CONTRACT_RELATIVE_PATH = 'rdl/generated/generated-contract.json';
export const GENERATED_SERVICE_RELATIVE_PATH = 'rdl/generated/business-service.mjs';
/** 项目目录相对路径（相对 projectDir）。 */
export const RDL_CHECKS_RELATIVE_PATH = 'rdl/checks/rdl-checks.json';

export const PLAN_BINDING_PREFIX = '<!-- aisep-rdl-plan-binding/1';
const SHA256_PATTERN = /^[a-f0-9]{64}$/;
const ID_PATTERN = /^[A-Za-z][A-Za-z0-9_.-]*$/;

export class DevelopmentInputError extends Error {
  constructor(code, message, details = {}) {
    super(`${code}: ${message}`);
    this.name = 'DevelopmentInputError';
    this.code = code;
    Object.assign(this, details);
  }
}

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const clone = (value) => (value === undefined ? null : JSON.parse(JSON.stringify(value)));
const isHashText = (value) => typeof value === 'string' && SHA256_PATTERN.test(value);
const list = (value) => (Array.isArray(value) ? value : []);

/** 唯一确定性序列化：容器/绑定哈希、开发输入文件、生成物合同都走这里。 */
export function serializeJson(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}
export function sha256Hex(text) {
  return crypto.createHash('sha256').update(String(text)).digest('hex');
}
export function hashValue(value) {
  return sha256Hex(serializeJson(value));
}

// ---------------------------------------------------------------------------
// 显式 rdl 项目模式（版本化开关；legacy 项目没有该字段，行为完全不变）
// ---------------------------------------------------------------------------

/**
 * 读取项目模式。只有完整合法标记才算 rdl；缺字段=legacy；非法标记=legacy+invalid
 * （宁可回到旧路径也不猜 rdl，避免半迁移状态被当成已验证包消费）。
 */
export function projectModeOf(project) {
  const marker = project && typeof project === 'object' ? project.rdlMode : undefined;
  if (marker === undefined || marker === null) return { mode: LEGACY_PROJECT_MODE, marker: null, valid: true, issue: null };
  if (
    isPlainObject(marker)
    && marker.schema === PROJECT_MODE_SCHEMA
    && marker.version === PROJECT_MODE_VERSION
    && marker.mode === RDL_PROJECT_MODE
    && isHashText(marker.developmentInputHash)
    && typeof marker.developmentInputPath === 'string'
    && marker.developmentInputPath === DEVELOPMENT_INPUT_RELATIVE_PATH
    && isPlainObject(marker.packageIdentity)
    && isHashText(marker.packageIdentity.specHash)
  ) {
    return { mode: RDL_PROJECT_MODE, marker: clone(marker), valid: true, issue: null };
  }
  return {
    mode: LEGACY_PROJECT_MODE,
    marker: clone(marker),
    valid: false,
    issue: "Malformed rdl project mode marker (schema/version/mode/packageIdentity.specHash/developmentInputHash missing; handled as legacy)",
  };
}
export const isRdlProject = (project) => projectModeOf(project).mode === RDL_PROJECT_MODE;

/** 构造可持久化的模式标记；只接受已验证开发输入的身份信息。 */
export function rdlProjectModeMarker({
  packageIdentity,
  developmentInputPath = DEVELOPMENT_INPUT_RELATIVE_PATH,
  developmentInputHash,
  enabledAt = new Date().toISOString(),
  note = 'Explicit rdl project mode: plan/implementation/checks consume the verified development package; legacy projects keep the old path.',
} = {}) {
  if (!isPlainObject(packageIdentity) || !isHashText(packageIdentity.specHash)) {
    throw new DevelopmentInputError('RDL_PROJECT_MODE_IDENTITY_REQUIRED', "rdl project mode requires a verified package identity (packageIdentity.specHash)");
  }
  if (!isHashText(developmentInputHash)) {
    throw new DevelopmentInputError('RDL_PROJECT_MODE_INPUT_HASH_REQUIRED', "rdl project mode requires the development-input SHA-256");
  }
  if (developmentInputPath !== DEVELOPMENT_INPUT_RELATIVE_PATH) {
    throw new DevelopmentInputError('RDL_PROJECT_MODE_PATH_UNSUPPORTED', `Unsupported development-input path: ${developmentInputPath}`);
  }
  return {
    schema: PROJECT_MODE_SCHEMA,
    version: PROJECT_MODE_VERSION,
    mode: RDL_PROJECT_MODE,
    packageIdentity: clone(packageIdentity),
    developmentInputPath,
    developmentInputHash,
    enabledAt,
    note,
  };
}

// ---------------------------------------------------------------------------
// 开发输入构建：唯一入口是消费者成功返回的受限投影
// ---------------------------------------------------------------------------

function assertConsumerProjection(consumedPackage) {
  if (!isPlainObject(consumedPackage)) {
    throw new DevelopmentInputError('DEVELOPMENT_INPUT_CONSUMER_REQUIRED', "buildDevelopmentInput accepts only a projection object returned by a successful consumer");
  }
  if (consumedPackage.schema !== CONSUMER_PROJECTION_SCHEMA) {
    throw new DevelopmentInputError(
      'DEVELOPMENT_INPUT_CONSUMER_SCHEMA_UNSUPPORTED',
      `Consumer projection schema must be ${CONSUMER_PROJECTION_SCHEMA} (received ${String(consumedPackage.schema)})`,
    );
  }
  if (consumedPackage.ok !== true || consumedPackage.code !== 'PACKAGE_READY') {
    throw new DevelopmentInputError('DEVELOPMENT_INPUT_PACKAGE_NOT_READY', `The consumer did not return PACKAGE_READY (code=${String(consumedPackage.code)}); development tasks cannot be generated`);
  }
  const readiness = consumedPackage.readiness || {};
  for (const key of ['valid', 'snapshotReady', 'currentReady', 'requirementsReady', 'ready']) {
    if (readiness[key] !== true) {
      throw new DevelopmentInputError('DEVELOPMENT_INPUT_PACKAGE_NOT_READY', `Consumer projection readiness.${key} is not true; development tasks cannot be generated`);
    }
  }
  const handoff = consumedPackage.handoff || {};
  if (handoff.allowed !== true || handoff.readOnly !== true) {
    throw new DevelopmentInputError('DEVELOPMENT_INPUT_HANDOFF_NOT_ALLOWED', "Consumer projection handoff.allowed/readOnly is not true (read-only handoff is not established)");
  }
  if (handoff.implementationVerification !== 'pending') {
    throw new DevelopmentInputError('DEVELOPMENT_INPUT_IMPLEMENTATION_CLAIM', "The consumer projection claims verified implementation; development input cannot reuse this claim");
  }
  if (handoff.businessAcceptance === true) {
    throw new DevelopmentInputError('DEVELOPMENT_INPUT_BUSINESS_ACCEPTANCE_CLAIM', "The consumer projection claims passed business acceptance; development input cannot reuse this claim");
  }
  const consumerPkg = consumedPackage.package || {};
  if (consumerPkg.schema !== CONSUMER_PACKAGE_SCHEMA) {
    throw new DevelopmentInputError('DEVELOPMENT_INPUT_PACKAGE_SCHEMA_UNSUPPORTED', `Consumer projection package.schema must be ${CONSUMER_PACKAGE_SCHEMA}`);
  }
  const verifiedPins = consumedPackage.verifiedPins;
  if (!isPlainObject(verifiedPins) || !isHashText(verifiedPins.specHash)) {
    throw new DevelopmentInputError('DEVELOPMENT_INPUT_VERIFIED_PINS_REQUIRED', "The consumer projection lacks externally verified verifiedPins.specHash; self-certified package pins are forbidden");
  }
  if (consumerPkg.specHash !== verifiedPins.specHash) {
    throw new DevelopmentInputError('DEVELOPMENT_INPUT_PINS_MISMATCH', "Consumer projection package.specHash differs from verifiedPins.specHash");
  }
  if (typeof verifiedPins.implementationHash === 'string' && !isHashText(verifiedPins.implementationHash)) {
    throw new DevelopmentInputError('DEVELOPMENT_INPUT_PINS_INVALID', "verifiedPins.implementationHash must be SHA-256");
  }
  return { readiness: clone(readiness), handoff: clone(handoff), verifiedPins: clone(verifiedPins) };
}

function contractEntry(kind, requirementObjectId) {
  if (kind === 'action') return `command:${requirementObjectId}`;
  if (kind === 'query') return `query:${requirementObjectId}`;
  return `data:${requirementObjectId}`;
}

function plansForObject(projectionPlans, objectId) {
  return list(projectionPlans)
    .filter((plan) => list(plan && plan.mappings).some((mapping) => mapping && mapping.objectId === objectId))
    .map((plan) => plan.id);
}

function obligationsForObject(projectionObligations, objectId) {
  return list(projectionObligations)
    .filter((item) => list(item && item.objectRefs).includes(objectId))
    .map((item) => item.id);
}

/** 单条契约绑定的确定性内容：bindingHash 不含 package 级 specHash，保证无关绑定哈希在规格修改后保持。 */
function contractBindingCore({ kind, requirementObjectId, objectHash = null, contract, checkIds }) {
  return {
    kind,
    requirementObjectId,
    objectHash: objectHash || null,
    artifactPath: GENERATED_SERVICE_RELATIVE_PATH,
    entryPoint: contractEntry(kind, requirementObjectId),
    checkIds: [...checkIds],
    contract: clone(contract),
  };
}

function buildContractBindings(consumedPackage, specHash) {
  const bindings = [];
  const actions = list(consumedPackage.actions);
  for (const action of actions) {
    if (!isPlainObject(action) || typeof action.id !== 'string') continue;
    const checkIds = [`command:${action.id}`];
    const core = contractBindingCore({
      kind: 'action',
      requirementObjectId: action.id,
      objectHash: action.objectHash,
      contract: { name: action.name ?? null },
      checkIds,
    });
    bindings.push({
      id: `contract.action.${action.id}`,
      ...core,
      specHash,
      requirementPlanIds: plansForObject(consumedPackage.plans, action.id),
      obligationIds: obligationsForObject(consumedPackage.obligations, action.id),
      bindingHash: hashValue(core),
    });
  }
  const queries = list(consumedPackage.queries);
  for (const query of queries) {
    if (!isPlainObject(query) || typeof query.id !== 'string') continue;
    const checkIds = [`query:${query.id}`];
    const core = contractBindingCore({
      kind: 'query',
      requirementObjectId: query.id,
      objectHash: null,
      contract: {
        name: query.name ?? null,
        sourceRefs: list(query.sourceRefs),
        resultType: clone(query.resultType ?? null),
        orderBy: clone(query.orderBy ?? []),
        window: clone(query.window ?? null),
        hasTypedContract: query.hasTypedContract === true,
      },
      checkIds,
    });
    bindings.push({
      id: `contract.query.${query.id}`,
      ...core,
      specHash,
      requirementPlanIds: plansForObject(consumedPackage.plans, query.id),
      obligationIds: obligationsForObject(consumedPackage.obligations, query.id),
      bindingHash: hashValue(core),
    });
  }
  const entities = list(consumedPackage.entities);
  for (const entity of entities) {
    if (!isPlainObject(entity) || typeof entity.id !== 'string') continue;
    const checkIds = [`data:${entity.id}`];
    const core = contractBindingCore({
      kind: 'data',
      requirementObjectId: entity.id,
      objectHash: entity.objectHash,
      contract: { name: entity.name ?? null },
      checkIds,
    });
    bindings.push({
      id: `contract.data.${entity.id}`,
      ...core,
      specHash,
      requirementPlanIds: plansForObject(consumedPackage.plans, entity.id),
      obligationIds: obligationsForObject(consumedPackage.obligations, entity.id),
      bindingHash: hashValue(core),
    });
  }
  return bindings;
}

function buildAcceptanceBindings(consumedPackage, specHash) {
  const scenarios = list(consumedPackage.scenarios);
  const acceptanceById = new Map(list(consumedPackage.acceptance).map((item) => [item.id, item]));
  const replay = consumedPackage.execution && isPlainObject(consumedPackage.execution.replay) ? consumedPackage.execution.replay : null;
  return scenarios.map((scenario) => {
    const scenarioId = String(scenario.id);
    const stepIds = list(scenario.stepIds).map(String);
    const primaryAcceptanceId = list(scenario.acceptanceIds).find((id) => acceptanceById.has(id)) || scenarioId;
    const checkIds = [`scenario:${scenarioId}`, ...stepIds.map((stepId) => `step:${scenarioId}:${stepId}`)];
    const core = {
      scenarioId,
      requirementObjectId: primaryAcceptanceId,
      acceptanceIds: list(scenario.acceptanceIds).map(String),
      artifactPath: GENERATED_SERVICE_RELATIVE_PATH,
      entryPoint: `scenario:${scenarioId}`,
      checkIds,
      stepIds,
      stepKinds: list(scenario.stepKinds).map(String),
      independentExpectations: scenario.independentExpectations === true,
      replayReportHash: replay && typeof replay.reportHash === 'string' ? replay.reportHash : null,
    };
    return {
      id: `acceptance.scenario.${scenarioId}`,
      ...core,
      specHash,
      bindingHash: hashValue({ kind: 'acceptance', ...core }),
    };
  });
}

function buildTasks({ contractBindings, acceptanceBindings }) {
  const tasks = [];
  const commandBindings = contractBindings.filter((binding) => binding.kind === 'action');
  if (commandBindings.length) {
    tasks.push({
      id: 'task.business-commands',
      title: 'Implement declared business command entry points',
      kind: 'commands',
      status: 'pending_implementation',
      requirementObjectIds: commandBindings.map((binding) => binding.requirementObjectId),
      contractBindingIds: commandBindings.map((binding) => binding.id),
      acceptanceBindingIds: acceptanceBindings.map((binding) => binding.id),
      entryPoints: commandBindings.map((binding) => binding.entryPoint),
      artifactPaths: [GENERATED_SERVICE_RELATIVE_PATH],
      checkIds: commandBindings.flatMap((binding) => binding.checkIds),
      implementationVerification: 'pending',
    });
  }
  const queryBindings = contractBindings.filter((binding) => binding.kind === 'query');
  if (queryBindings.length) {
    tasks.push({
      id: 'task.business-queries',
      title: 'Implement declared read-only queries with specified roles, visibility and projections',
      kind: 'queries',
      status: 'pending_implementation',
      requirementObjectIds: queryBindings.map((binding) => binding.requirementObjectId),
      contractBindingIds: queryBindings.map((binding) => binding.id),
      acceptanceBindingIds: acceptanceBindings.map((binding) => binding.id),
      entryPoints: queryBindings.map((binding) => binding.entryPoint),
      artifactPaths: [GENERATED_SERVICE_RELATIVE_PATH],
      checkIds: queryBindings.flatMap((binding) => binding.checkIds),
      implementationVerification: 'pending',
    });
  }
  const dataBindings = contractBindings.filter((binding) => binding.kind === 'data');
  if (dataBindings.length) {
    tasks.push({
      id: 'task.state-data',
      title: 'Implement specified state data and persistent fields',
      kind: 'data',
      status: 'pending_implementation',
      requirementObjectIds: dataBindings.map((binding) => binding.requirementObjectId),
      contractBindingIds: dataBindings.map((binding) => binding.id),
      acceptanceBindingIds: [],
      entryPoints: dataBindings.map((binding) => binding.entryPoint),
      artifactPaths: [GENERATED_SERVICE_RELATIVE_PATH],
      checkIds: dataBindings.flatMap((binding) => binding.checkIds),
      implementationVerification: 'pending',
    });
  }
  if (acceptanceBindings.length) {
    tasks.push({
      id: 'task.independent-acceptance',
      title: 'Execute generated artifacts against independent scenarios and compare complete results',
      kind: 'acceptance',
      status: 'pending_implementation',
      requirementObjectIds: [...new Set(acceptanceBindings.map((binding) => binding.requirementObjectId))],
      contractBindingIds: [],
      acceptanceBindingIds: acceptanceBindings.map((binding) => binding.id),
      entryPoints: acceptanceBindings.map((binding) => binding.entryPoint),
      artifactPaths: [...new Set(acceptanceBindings.map((binding) => binding.artifactPath))],
      checkIds: acceptanceBindings.flatMap((binding) => binding.checkIds),
      implementationVerification: 'pending',
    });
  }
  return tasks;
}

function deriveGaps(consumedPackage, { contractBindings, acceptanceBindings }) {
  const gaps = list(consumedPackage.gaps).map((gap) => clone(gap));
  gaps.push({
    code: 'CONTRACT_PROJECTION_LIMITATION',
    message: 'The restricted consumer projection does not inline query allowedRoles/visibility/projection expressions or scenario-step-to-action/query ids. Read them with the versioned read_rdl_package_semantics tool, which re-verifies the exact package bytes against the current trusted pins; the generated-contract hard checks must never invent them.',
    count: 1,
  });
  if (!contractBindings.length) gaps.push({ code: 'NO_DYNAMIC_CONTRACTS', message: 'The consumer projection declares no actions/queries/entities to implement', count: 0 });
  if (!acceptanceBindings.length) gaps.push({ code: 'NO_INDEPENDENT_ACCEPTANCE', message: 'The consumer projection declares no independent scenarios; no acceptance claim may be made from this development input', count: 0 });
  if (contractBindings.length && acceptanceBindings.length) {
    const covered = new Set(acceptanceBindings.flatMap((binding) => binding.checkIds));
    gaps.push({
      code: 'GENERATED_CONTRACT_EVIDENCE_REQUIRED',
      message: 'Every binding requires a generated-contract entry with real file hashes plus a hard-check execution report; a plan or a stub is not implementation verification.',
      count: contractBindings.length,
      checkIds: [...covered],
    });
  }
  return gaps;
}

/** 开发输入的可哈希核心（不含 createdAt 等运行时刻字段，保证同包重复消费得到同一 inputHash）。 */
export function developmentInputCore(input) {
  return {
    schema: DEVELOPMENT_INPUT_SCHEMA,
    version: DEVELOPMENT_INPUT_VERSION,
    packageIdentity: input.packageIdentity,
    requirements: input.requirements,
    tasks: input.tasks,
    contractBindings: input.contractBindings,
    acceptanceBindings: input.acceptanceBindings,
    qualityContracts: input.qualityContracts,
    gaps: input.gaps,
    authority: input.authority,
    claims: input.claims,
    ...(input.businessVersion?{businessVersion:input.businessVersion}:{}),
    ...(Object.hasOwn(input,'presentationEffects') ? {presentationEffects:input.presentationEffects} : {}),
    ...(input.applicationProfile ? {applicationProfile:input.applicationProfile} : {}),
  };
}

/** 开发输入的确定性摘要；PLAN 绑定与硬检查都用它判断“是否针对当前包生成”。 */
export function developmentInputHash(input) {
  return hashValue(developmentInputCore(input));
}

/**
 * 把已验证包的只读消费者投影转成 engine2 开发输入。
 * @param {{consumedPackage: object, createdAt?: string}} input
 * @returns {object} `aisep-rdl-development-input/1`
 */
export function buildDevelopmentInput({ consumedPackage, createdAt = null } = {}) {
  const checked = assertConsumerProjection(consumedPackage);
  return assembleDevelopmentInput(consumedPackage, checked, createdAt);
}

/** A Space release is confirmed by its parent receipt; its draft V4 child stays draft.
 * The caller supplies independently persisted release pins and checks currentness.
 */
export function projectReleaseDevelopmentSpecification(specification, scope, space) {
  const objectIds = new Set(scope.objectIds);
  const operationIds = new Set(scope.operationIds);
  const {current} = classifyReleaseScenarios(specification.scenarios, operationIds);
  const acceptanceIds = new Set(current.flatMap(scenario => scenario.acceptanceIds));
  const actorRoleIds = new Set(current.flatMap(scenario => scenario.steps.flatMap(step => step.actorRoles)));
  const scenarios = current.map(scenario => {
    // Native replay seeds a total world. Development needs scoped fields and any
    // explicitly asserted fixture fields to preserve every confirmed expectation.
    const assertedFieldIds = new Set(scenario.steps.flatMap(step => Object.keys(step.expect.state ?? {})));
    const initialWorld = Object.fromEntries(Object.entries(scenario.initialWorld)
      .filter(([id]) => objectIds.has(id) || assertedFieldIds.has(id)));
    return {...scenario, initialWorld};
  });
  const {model} = specification;
  const presentationEffects = projectPresentationEffects(specification,{operationIds,space});
  return {
    ...(presentationEffects.length ? {presentationEffects} : {}),
    model:{
      ...(presentationEffects.length ? {presentation:{effects:clone(model.presentation.effects),
        queryLabels:Object.fromEntries(presentationEffects.map(e=>[e.queryId,clone(model.presentation.queryLabels?.[e.queryId]??{})]))}} : {}),
      actions:model.actions.filter(item => operationIds.has(item.id)),
      entities:model.entities.filter(item => objectIds.has(item.id)),
      goals:model.goals.filter(item => objectIds.has(item.id)),
      roles:model.roles.filter(item => objectIds.has(item.id) || actorRoleIds.has(item.id)),
      acceptance:model.acceptance.filter(item => objectIds.has(item.id) || acceptanceIds.has(item.id)),
    },
    queryModule:{queries:list(specification.queryModule?.queries).filter(item => operationIds.has(item.id))},
    scenarios,
    presentationBindings:specification.presentationBindings.filter(item => operationIds.has(item.targetObjectId)),
  };
}

export function buildDevelopmentInputFromRelease({bundle, expectedHash, expectedBaselineId} = {}) {
  if (!isHashText(expectedHash) || typeof expectedBaselineId !== 'string') {
    throw new DevelopmentInputError('RELEASE_EXTERNAL_IDENTITY_REQUIRED', "A server-pinned release hash and baseline identity are required");
  }
  const verification = verifyRequirementsRelease(bundle, {expectedHash, expectedBaselineId});
  if (!verification.valid || bundle.confirmation.acceptedBy !== 'user') {
    throw new DevelopmentInputError('RELEASE_NOT_CONFIRMED', "The requirements release failed independent validation or lacks human confirmation", {blockers:verification.blockers});
  }
  const pkg = bundle.packageV4;
  const spec = pkg.specification;
  const scoped = projectReleaseDevelopmentSpecification(spec, bundle.scope, bundle.space);
  const applicationProfile = deriveApplicationProfile({bundle,expectedHash,expectedBaselineId});
  const objects = items => items.map(item => ({id:item.id, name:item.name ?? null, objectHash:canonicalHash(item)}));
  const projection = {
    package:{schema:bundle.schema, packageId:expectedBaselineId, revision:bundle.working.revision, stage:'confirmed',
      generatedAt:bundle.confirmation.confirmedAt, specHash:pkg.pins.specHash},
    specificationIdentity:pkg.identity,
    requirements:{id:spec.model.id, title:spec.model.title, modelSchema:spec.model.schema, sourceCount:bundle.space.sources.length},
    actions:objects(scoped.model.actions), entities:objects(scoped.model.entities), acceptance:objects(scoped.model.acceptance),
    queries:scoped.queryModule.queries.map(item => ({...item, hasTypedContract:true})),
    scenarios:scoped.scenarios.map(item => ({id:item.id, acceptanceIds:item.acceptanceIds, stepIds:item.steps.map(step => step.id),
      stepKinds:item.steps.map(step => step.kind), independentExpectations:true})),
    plans:spec.semanticPlans,
    obligations:bundle.sourceMappings.map(item => ({...item, objectRefs:item.targetIds})),
    qualityContracts:spec.qualityMeasurements,
    execution:{replay:{reportHash:bundle.evidence.reportHash, passed:bundle.evidence.report.passed}},
    gaps:[{code:'IMPLEMENTATION_VERIFICATION_PENDING', message:"Implementation verification of the confirmed requirements has not run"},
      ...bundle.obligations.future.map(obligation => ({code:'RELEASE_FUTURE_VALIDATION_PENDING', message:obligation.message ?? obligation.reason ?? "Future validation obligations are incomplete", obligation:clone(obligation)}))],
  };
  const handoff = {allowed:true, readOnly:true, implementationVerification:'pending', businessAcceptance:false};
  const input = assembleDevelopmentInput(projection, {
    readiness:{valid:true, snapshotReady:true, currentReady:true, requirementsReady:true, ready:true}, handoff,
    verifiedPins:{specHash:pkg.pins.specHash, implementationHash:bundle.working.specification.implementationHash,
      releaseHash:expectedHash, baselineId:expectedBaselineId, workingHash:bundle.confirmation.workingHash},
    identity:{source:'confirmed-space-release', releaseHash:expectedHash, baselineId:expectedBaselineId,
      consumerViewSchema:'aisep-space-release-development-view/1'},
    authority:{source:'confirmed-space-release', releaseHash:expectedHash, baselineId:expectedBaselineId,
      scope:clone(bundle.scope), sourceMappings:clone(bundle.sourceMappings), futureObligations:clone(bundle.obligations.future),
      note:'Read-only tasks from the server-pinned human-confirmed Space release. Its embedded V4 snapshot remains draft; implementation and external acceptance remain pending.'},
  });
  if (applicationProfile) {
    input.applicationProfile=applicationProfile;
    input.authority.applicationSourceSha256=applicationProfile.source.sourceSha256;
  }
  const businessVersion=adoptedBusinessVersion(bundle.space);
  if(businessVersion){
    input.businessVersion=businessVersion;
    const publication=adoptedPublication(bundle.space);
    if(publication&&applicationProfile)input.authority.publication=publication;
  }
  if (scoped.presentationEffects) {
    const effects=scoped.presentationEffects;
    input.presentationEffects=effects;
    input.authority.presentationEffectsHash=canonicalHash(effects);
    input.tasks.find(task=>task.kind==='queries').presentationEffectIds=effects.map(effect=>effect.id);
    for (const effect of effects) {
      const supported=effect.templateSupported && applicationProfile?.schema==='aisep-generated-web-sqlite/3';
      input.gaps.push({code:supported?'PRESENTATION_EFFECT_VERIFICATION_PENDING':'PRESENTATION_EFFECT_IMPLEMENTATION_REQUIRED',
        effectId:effect.id,queryId:effect.queryId,checkIds:[effect.checkId],
        message:`${effect.id} (${effect.queryId}) requires ${supported?'':'implementation and '}independent desktop verification. ${effect.acceptance}`});
    }
  }
  return {...input,inputHash:developmentInputHash(input)};
}

function assembleDevelopmentInput(consumedPackage, checked, createdAt = null) {
  const specHash = checked.verifiedPins.specHash;
  const contractBindings = buildContractBindings(consumedPackage, specHash);
  const acceptanceBindings = buildAcceptanceBindings(consumedPackage, specHash);
  const tasks = buildTasks({ contractBindings, acceptanceBindings });
  const qualityContracts = list(consumedPackage.qualityContracts).map((item) => ({
    ...clone(item),
    status: item && item.status === 'pending_implementation_validation' ? item.status : 'pending_implementation_validation',
    verified: false,
    externalVerification: 'pending',
  }));
  const gaps = deriveGaps(consumedPackage, { contractBindings, acceptanceBindings });
  const requirements = consumedPackage.requirements && isPlainObject(consumedPackage.requirements)
    ? clone(consumedPackage.requirements)
    : { modelSchema: null, id: null, title: null, sourceCount: 0, objectCounts: {}, expressionVersion: null };
  const consumerPkg = consumedPackage.package;
  const execution = consumedPackage.execution && isPlainObject(consumedPackage.execution) ? clone(consumedPackage.execution) : {};
  const identity = {
    packageSchema: consumerPkg.schema,
    consumerViewSchema: CONSUMER_PROJECTION_SCHEMA,
    packageId: consumerPkg.packageId ?? null,
    revision: consumerPkg.revision ?? null,
    stage: consumerPkg.stage ?? null,
    generatedAt: consumerPkg.generatedAt ?? null,
    specHash: checked.verifiedPins.specHash,
    specIdentity: clone(consumedPackage.specificationIdentity ?? null),
    verifiedPins: checked.verifiedPins,
    verifiedPinsHash: hashValue(checked.verifiedPins),
    readiness: checked.readiness,
    handoff: checked.handoff,
    implementationVerification: 'pending',
    externalVerification: 'pending_external',
    businessAcceptance: false,
    consumption: 'readOnlyProjection',
    ...checked.identity,
  };
  const authority = {
    readOnly: true,
    editable: false,
    source: 'verified-consumer-projection',
    note: 'This development input is derived from the verified package consumer projection. It is not a second editable business authority: requirements change only through the requirements model, not by editing this file, PLAN.md or generated artifacts.',
    ...checked.authority,
  };
  const claims = {
    implementationVerification: 'pending',
    externalVerification: 'pending',
    businessAcceptance: false,
    generatedCodeConnected: false,
  };
  const input = {
    schema: DEVELOPMENT_INPUT_SCHEMA,
    version: DEVELOPMENT_INPUT_VERSION,
    ...(createdAt ? { createdAt } : {}),
    packageIdentity: identity,
    requirements,
    tasks,
    contractBindings,
    acceptanceBindings,
    qualityContracts,
    gaps,
    execution: {
      replayReportHash: execution.replay && typeof execution.replay.reportHash === 'string' ? execution.replay.reportHash : null,
      replayPassed: execution.replay ? execution.replay.passed === true : false,
      runReportHash: execution.runReportHash ?? null,
      runPassed: execution.runPassed === true,
      note: 'Replay receipts come from the verified package and prove only that declared expectations held for that snapshot; they are not implementation verification or external acceptance.',
    },
    authority,
    claims,
  };
  return { ...input, inputHash: developmentInputHash(input) };
}

// ---------------------------------------------------------------------------
// 开发输入 / 生成物合同 / PLAN 绑定的磁盘约定与校验
// ---------------------------------------------------------------------------

/** 校验读回的开发输入（硬检查与 plan 门禁用；不信任文件内容）。 */
export function validateDevelopmentInput(input) {
  const issues = [];
  if (!isPlainObject(input)) return { valid: false, issues: [{ code: 'DEVELOPMENT_INPUT_INVALID', message: "Development input must be an object" }] };
  if (input.schema !== DEVELOPMENT_INPUT_SCHEMA) issues.push({ code: 'DEVELOPMENT_INPUT_SCHEMA_UNSUPPORTED', message: `schema must be ${DEVELOPMENT_INPUT_SCHEMA}` });
  if (input.version !== DEVELOPMENT_INPUT_VERSION) issues.push({ code: 'DEVELOPMENT_INPUT_VERSION_UNSUPPORTED', message: `version must be ${DEVELOPMENT_INPUT_VERSION}` });
  const identity = input.packageIdentity;
  if (!isPlainObject(identity)) issues.push({ code: 'DEVELOPMENT_INPUT_IDENTITY_MISSING', message: "packageIdentity is missing" });
  else {
    if (!isHashText(identity.specHash)) issues.push({ code: 'DEVELOPMENT_INPUT_IDENTITY_INVALID', message: "packageIdentity.specHash must be SHA-256" });
    if (!isHashText(identity.verifiedPinsHash)) issues.push({ code: 'DEVELOPMENT_INPUT_IDENTITY_INVALID', message: "packageIdentity.verifiedPinsHash must be SHA-256" });
    if (!isPlainObject(identity.verifiedPins)) issues.push({ code: 'DEVELOPMENT_INPUT_IDENTITY_INVALID', message: "Externally verified verifiedPins are missing" });
    else if (identity.verifiedPins.specHash !== identity.specHash) issues.push({ code: 'DEVELOPMENT_INPUT_PINS_MISMATCH', message: "verifiedPins.specHash differs from packageIdentity.specHash" });
    if (identity.handoff && identity.handoff.readOnly !== true) issues.push({ code: 'DEVELOPMENT_INPUT_HANDOFF_INVALID', message: "handoff.readOnly must be true" });
  }
  if (input.authority && input.authority.readOnly !== true) issues.push({ code: 'DEVELOPMENT_INPUT_AUTHORITY_INVALID', message: "Development input must be a read-only derivation, not an editable business authority" });
  if (Object.hasOwn(input,'applicationProfile')) {
    issues.push(...validateApplicationProfile(input.applicationProfile,{packageIdentity:identity,contractBindings:input.contractBindings}).issues);
    if (input.authority?.applicationSourceSha256 !== input.applicationProfile?.source?.sourceSha256) {
      issues.push({code:'APPLICATION_PROFILE_INVALID',message:'The protected application source identity changed.'});
    }
  }
  const bindings = list(input.contractBindings);
  const effectIds=list(input.tasks).find(task=>task?.kind==='queries')?.presentationEffectIds;
  if (Object.hasOwn(input,'presentationEffects') || input.authority?.presentationEffectsHash!==undefined || effectIds!==undefined) {
    const effects=list(input.presentationEffects);
    if (!effects.length || canonicalHash(effects)!==input.authority?.presentationEffectsHash ||
        !Array.isArray(effectIds) || effectIds.length!==effects.length || new Set(effectIds).size!==effectIds.length ||
        !effects.every((effect,i)=>effect?.id===effectIds[i] && effect.status==='pending' &&
          effect.checkId===`presentation:${effect.id}` && effect.version===1 && isHashText(effect.queryHash) &&
          bindings.some(b=>b?.kind==='query' && b.requirementObjectId===effect.queryId))) {
      issues.push({code:'DEVELOPMENT_INPUT_EFFECT_INVALID',message:'Required query effects are missing, changed or claimed as verified.'});
    }
  }
  for (const binding of bindings) {
    for (const key of ['requirementObjectId', 'artifactPath', 'entryPoint']) {
      if (!binding || typeof binding[key] !== 'string' || !binding[key]) issues.push({ code: 'DEVELOPMENT_INPUT_BINDING_INVALID', message: `contractBinding is missing ${key}`, bindingId: binding && binding.id });
    }
    if (!binding || !isHashText(binding.specHash || input.packageIdentity?.specHash) || (binding.specHash && binding.specHash !== input.packageIdentity?.specHash)) {
      issues.push({ code: 'DEVELOPMENT_INPUT_BINDING_INVALID', message: "contractBinding.specHash must equal the development-input package identity specHash", bindingId: binding && binding.id });
    }
    if (!binding || !Array.isArray(binding.checkIds) || !binding.checkIds.length) issues.push({ code: 'DEVELOPMENT_INPUT_BINDING_INVALID', message: "contractBinding is missing checkIds", bindingId: binding && binding.id });
    if (!binding || !isHashText(binding.bindingHash)) issues.push({ code: 'DEVELOPMENT_INPUT_BINDING_INVALID', message: "contractBinding is missing bindingHash", bindingId: binding && binding.id });
  }
  for (const binding of list(input.acceptanceBindings)) {
    if (!binding || typeof binding.scenarioId !== 'string') issues.push({ code: 'DEVELOPMENT_INPUT_ACCEPTANCE_INVALID', message: "acceptanceBinding is missing scenarioId" });
    if (!binding || !Array.isArray(binding.checkIds) || !binding.checkIds.length) issues.push({ code: 'DEVELOPMENT_INPUT_ACCEPTANCE_INVALID', message: "acceptanceBinding is missing checkIds" });
    if (!binding || !isHashText(binding.bindingHash)) issues.push({ code: 'DEVELOPMENT_INPUT_ACCEPTANCE_INVALID', message: "acceptanceBinding is missing bindingHash" });
    if (binding && binding.specHash !== input.packageIdentity?.specHash) issues.push({ code: 'DEVELOPMENT_INPUT_ACCEPTANCE_INVALID', message: "acceptanceBinding.specHash must equal the development-input package identity specHash", bindingId: binding.id });
  }
  // 内容哈希必须与文件内容一致：被手工改过（尤其加任务/改 checkIds）必须失效。
  if (isHashText(input.inputHash) && input.inputHash !== developmentInputHash(input)) {
    issues.push({ code: 'DEVELOPMENT_INPUT_HASH_MISMATCH', message: "Development-input content differs from inputHash (possible manual rewriting)" });
  }
  return { valid: issues.length === 0, issues };
}

/** 读 <projectDir>/development/development-input.json；返回 {input, filePath, relativePath, sha256, error}。 */
export function readDevelopmentInput(projectDir) {
  const filePath = path.join(projectDir, DEVELOPMENT_INPUT_RELATIVE_PATH);
  try {
    const text = fs.readFileSync(filePath, 'utf8');
    const input = JSON.parse(text);
    return { input, filePath, relativePath: DEVELOPMENT_INPUT_RELATIVE_PATH, sha256: sha256Hex(text), bytes: Buffer.byteLength(text, 'utf8'), error: null };
  } catch (error) {
    return { input: null, filePath, relativePath: DEVELOPMENT_INPUT_RELATIVE_PATH, sha256: null, bytes: 0, error: error && error.code === 'ENOENT' ? 'DEVELOPMENT_INPUT_MISSING' : 'DEVELOPMENT_INPUT_UNREADABLE' };
  }
}

/** 原子写开发输入 + 包外 .sha256 sidecar；返回文件证据。 */
export function writeDevelopmentInput(projectDir, input) {
  const validation = validateDevelopmentInput(input);
  if (!validation.valid) {
    throw new DevelopmentInputError('DEVELOPMENT_INPUT_INVALID', `Development input failed its self-check: ${validation.issues.map((issue) => issue.code).join(',')}`, { diagnostics: validation.issues });
  }
  const text = serializeJson(input);
  const sha256 = sha256Hex(text);
  if(input.businessVersion)persistBusinessBasis(projectDir,input,sha256);
  const filePath = path.join(projectDir, DEVELOPMENT_INPUT_RELATIVE_PATH);
  const sidecarPath = path.join(projectDir, DEVELOPMENT_INPUT_SHA256_RELATIVE_PATH);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const temporary = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(temporary, text, 'utf8');
  fs.renameSync(temporary, filePath);
  fs.writeFileSync(sidecarPath, serializeJson({ schema: 'aisep-rdl-development-input-sha256/1', sha256, bytes: Buffer.byteLength(text, 'utf8'), specHash: input.packageIdentity.specHash, inputHash: input.inputHash }), 'utf8');
  return {
    path: filePath,
    relativePath: DEVELOPMENT_INPUT_RELATIVE_PATH,
    sidecarPath,
    sidecarRelativePath: DEVELOPMENT_INPUT_SHA256_RELATIVE_PATH,
    sha256,
    bytes: Buffer.byteLength(text, 'utf8'),
  };
}

/** 解析/规范化工作区相对路径（拒绝绝对路径与 .. 穿越）。 */
export function resolveWorkspaceArtifact(workspaceDir, relativePath) {
  const value = String(relativePath || '').replaceAll('\\', '/');
  if (!value || value.startsWith('/') || /^[A-Za-z]:/.test(value) || value.split('/').includes('..')) {
    throw new DevelopmentInputError('DEVELOPMENT_ARTIFACT_PATH_INVALID', `Generated-artifact paths must be workspace-relative: ${String(relativePath)}`);
  }
  return path.join(workspaceDir, ...value.split('/'));
}

/** 读生成物合同（实现方写入）；校验 schema 与绑定字段，返回 {contract,filePath,sha256,error}。 */
export function readGeneratedContract(workspaceDir) {
  const filePath = path.join(workspaceDir, ...GENERATED_CONTRACT_RELATIVE_PATH.split('/'));
  try {
    const text = fs.readFileSync(filePath, 'utf8');
    const contract = JSON.parse(text);
    const issues = [];
    if (!isPlainObject(contract) || contract.schema !== GENERATED_CONTRACT_SCHEMA) issues.push({ code: 'GENERATED_CONTRACT_SCHEMA_UNSUPPORTED', message: `schema must be ${GENERATED_CONTRACT_SCHEMA}` });
    if (issues.length) return { contract: null, filePath, relativePath: GENERATED_CONTRACT_RELATIVE_PATH, sha256: sha256Hex(text), error: issues[0].code, issues };
    return { contract, filePath, relativePath: GENERATED_CONTRACT_RELATIVE_PATH, sha256: sha256Hex(text), error: null, issues: [] };
  } catch (error) {
    return {
      contract: null,
      filePath,
      relativePath: GENERATED_CONTRACT_RELATIVE_PATH,
      sha256: null,
      error: error && error.code === 'ENOENT' ? 'GENERATED_CONTRACT_MISSING' : 'GENERATED_CONTRACT_UNREADABLE',
      issues: [{ code: error && error.code === 'ENOENT' ? 'GENERATED_CONTRACT_MISSING' : 'GENERATED_CONTRACT_UNREADABLE', message: String((error && error.message) || error).slice(0, 200) }],
    };
  }
}

/** 生成物合同里的文件证据重验：文件必须存在且 SHA-256/字节数一致。 */
export function verifyGeneratedFiles(workspaceDir, files) {
  const issues = [];
  const verified = [];
  for (const file of list(files)) {
    if (!isPlainObject(file) || typeof file.path !== 'string') {
      issues.push({ code: 'GENERATED_FILE_DECLARATION_INVALID', message: "Generated-artifact file declaration is missing path" });
      continue;
    }
    let absolute;
    try { absolute = resolveWorkspaceArtifact(workspaceDir, file.path); } catch (error) { issues.push({ code: error.code, message: error.message }); continue; }
    if (!fs.existsSync(absolute)) { issues.push({ code: 'GENERATED_FILE_MISSING', message: `Generated-artifact file is missing: ${file.path}`, path: file.path }); continue; }
    const buffer = fs.readFileSync(absolute);
    const sha256 = sha256Hex(buffer);
    if (isHashText(file.sha256) && file.sha256 !== sha256) issues.push({ code: 'GENERATED_FILE_HASH_MISMATCH', message: `Generated-artifact file hash mismatch: ${file.path}`, path: file.path, expected: file.sha256, actual: sha256 });
    if (Number.isSafeInteger(file.bytes) && file.bytes !== buffer.length) issues.push({ code: 'GENERATED_FILE_BYTES_MISMATCH', message: `Generated-artifact file byte-count mismatch: ${file.path}`, path: file.path });
    verified.push({ path: file.path, absolute, sha256, bytes: buffer.length });
  }
  return { valid: issues.length === 0, issues, files: verified };
}

// ---------------------------------------------------------------------------
// PLAN.md 的包身份绑定：计划必须由当前开发输入派生，不能从 Markdown 另推业务答案
// ---------------------------------------------------------------------------

export function planBindingLine({ inputHash, specHash, packageId = null, revision = null }) {
  if (!isHashText(inputHash) || !isHashText(specHash)) {
    throw new DevelopmentInputError('PLAN_BINDING_IDENTITY_REQUIRED', "PLAN binding requires development-input and specification-package SHA-256 hashes");
  }
  const suffix = [
    `inputHash=${inputHash}`,
    `specHash=${specHash}`,
    ...(packageId ? [`packageId=${String(packageId)}`] : []),
    ...(revision !== null && revision !== undefined ? [`revision=${String(revision)}`] : []),
  ].join(' ');
  return `${PLAN_BINDING_PREFIX} ${suffix} -->`;
}

/** 解析 PLAN.md 里的绑定注释；返回 null 表示没有绑定（旧计划/自由计划）。 */
export function parsePlanBinding(markdown) {
  const match = new RegExp(`${PLAN_BINDING_PREFIX.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} ([^>]*?) -->`).exec(String(markdown || ''));
  if (!match) return null;
  const fields = {};
  for (const part of match[1].trim().split(/\s+/)) {
    const index = part.indexOf('=');
    if (index <= 0) continue;
    fields[part.slice(0, index)] = part.slice(index + 1);
  }
  return fields;
}

/** Shared guidance uses only the validated adopted dependency selection; it grants no publication or staging authority. */
export function nativeRuntimeDependencyGuidance(developmentInput) {
  const profile = developmentInput?.applicationProfile;
  const valid = profile && validateApplicationProfile(profile, {
    packageIdentity:developmentInput.packageIdentity, contractBindings:developmentInput.contractBindings,
  }).valid;
  const pin = valid ? applicationDependencyManifest(profile).find(item => item.id === 'native-runtime') : null;
  if (!pin) return 'No native-runtime dependency is selected; do not import a DSL interpreter. Implement the adopted behavior through the declared generated entry points.';
  return `The exact selected immutable native-runtime publication is permitted as an implementation dependency only after trusted publication resolution and staging of complete protected executable semantic inputs. Selected pin: ${JSON.stringify(pin)}. Preserve its mounted bytes exactly; an undeclared DSL interpreter remains prohibited. Native evaluation must consume the source-owned DSL guards, enums and query semantics; generated transport and persistence adapters must preserve them. Missing runtime members or semantic inputs are blockers. This permission never replaces independent verification: execute the generated command/query entry points and compare their complete results against independent expectations.`;
}

/** 生成确定性 PLAN.md：内容只来自开发输入（目标/验收/范围/步骤/风险 + 绑定注释）。 */
export function renderRdlPlanMarkdown(developmentInput) {
  if (!isPlainObject(developmentInput) || !isHashText(developmentInput.inputHash)) {
    throw new DevelopmentInputError('PLAN_DEVELOPMENT_INPUT_REQUIRED', "Generating an RDL plan requires development input with inputHash");
  }
  const identity = developmentInput.packageIdentity || {};
  const requirements = developmentInput.requirements || {};
  const contractBindings = list(developmentInput.contractBindings);
  const acceptanceBindings = list(developmentInput.acceptanceBindings);
  const tasks = list(developmentInput.tasks);
  const gaps = list(developmentInput.gaps);
  const bindingLine = planBindingLine({
    inputHash: developmentInput.inputHash,
    specHash: identity.specHash,
    packageId: identity.packageId,
    revision: identity.revision,
  });
  const bullet = (value) => `- ${value}`;
  const lines = [
    '# Implementation plan: verified RDL development input',
    '',
    bindingLine,
    '',
    '> Derived deterministically from the verified development input. Business semantics remain owned by the requirements package.',
    '',
    '## Goal',
    `- Implement declared commands and queries for \`${requirements.id || identity.packageId || 'unknown'}\` (${requirements.title || 'Untitled'}).`,
    `- Package: packageId=${identity.packageId || 'unknown'} revision=${identity.revision ?? 'unknown'} stage=${identity.stage || 'unknown'} specHash=${identity.specHash}`,
    '- Implementation verification remains pending until independent checks execute the generated artifacts. This plan is not business acceptance.',
    '',
    '## Acceptance',
    ...acceptanceBindings.map((binding) => bullet(`Independent scenario ${binding.scenarioId} (checks: ${binding.checkIds.join(', ')}): execute generated entry points and compare complete state and query results. Standalone source replay cannot substitute for executing the generated artifacts.`)),
    ...(acceptanceBindings.length ? [] : [bullet('No independent acceptance scenarios are declared; verification cannot pass (gap: NO_INDEPENDENT_ACCEPTANCE).')]),
    '',
    '## Scope',
    ...effectInstructions(developmentInput.presentationEffects).map(bullet),
    ...contractBindings.map((binding) => bullet(`${binding.kind} ${binding.requirementObjectId} → ${binding.artifactPath}#${binding.entryPoint} (hash=${binding.bindingHash.slice(0, 12)}…)`)),
    ...(contractBindings.length ? [] : [bullet('No implementation bindings are declared.')]),
    bullet(nativeRuntimeDependencyGuidance(developmentInput)),
    `- Write \`${GENERATED_CONTRACT_RELATIVE_PATH}\` with real file hashes and entry points. Record unsupported capabilities as gaps.`,
    '',
    '## Steps',
    ...tasks.map((task) => bullet(`${task.id}: ${task.title} (${task.checkIds.length} checks)`)),
    bullet('Run RDL hard checks: execute generated command and query entry points against independently verified package expectations.'),
    bullet('A changed package invalidates old input, artifacts and evidence. Reconsume and regenerate affected tasks.'),
    '',
    '## Risks',
    ...gaps.map((gap) => bullet(`${gap.code}: ${gap.message}`)),
    bullet('Read exact roles, visibility, projections and scenario operation mappings from verified package semantics; the restricted projection does not inline them.'),
    bullet('Passing implementation checks proves only this contract slice. External measurement, business acceptance and deployment require separate evidence.'),
    '',
  ];
  const markdown = `${lines.join('\n')}`;
  const issues = validateRdlPlanMarkdown(markdown, developmentInput);
  if (issues.length) throw new DevelopmentInputError('PLAN_RENDER_INVALID', `The generated RDL plan failed its own gate: ${issues.join("; ")}`);
  return markdown;
}

/** RDL 计划门禁：必须有当前开发输入的绑定注释，且不得声称已实现/已验收。 */
export function validateRdlPlanMarkdown(markdown, developmentInput) {
  const text = String(markdown || '');
  const issues = [];
  for (const [heading, english] of [['目标','Goal'], ['验收','Acceptance'], ['范围','Scope'], ['步骤','Steps'], ['风险','Risks']]) {
    if (!new RegExp(`^#{1,6}\\s*[^\\n]*(?:${heading}|${english})`, 'mi').test(text)) issues.push(`PLAN.md is missing the "${english}" section`);
  }
  if (text.trim().length < 200) issues.push("PLAN.md is too short (<200 characters)");
  const binding = parsePlanBinding(text);
  if (!binding) issues.push("PLAN.md lacks an aisep-rdl-plan-binding/1 binding comment (the plan must be generated from the current development input)");
  else {
    if (!isPlainObject(developmentInput)) issues.push("Cannot verify PLAN binding: development input is missing");
    else {
      if (binding.inputHash !== developmentInput.inputHash) issues.push("PLAN.md binds a different development-input hash (the plan is stale and must be regenerated)");
      if (binding.specHash !== developmentInput.packageIdentity?.specHash) issues.push("PLAN.md binds a different package specHash (the old package/plan is invalid)");
    }
  }
  if (/业务(已)?(验收|采用)通过|businessAcceptance\s*[:=]\s*true/i.test(text)) issues.push("PLAN.md must not claim passed business acceptance/adoption");
  return issues;
}
