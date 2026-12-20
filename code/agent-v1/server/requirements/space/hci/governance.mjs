// space/hci/governance.mjs — HCI 工作草稿 / 已接受基线治理存储（HCI-CONTRACT §3）。
//
// governance.json 独立于 space.json：不进入 spaceIdentity。工作版本身份 =
// {revision: space.revision, hash: spaceIdentity(space).spaceHash}（semantic hash），
// 因此只追加审计事件（prototype trial / ai-assist 等）即使让 space.revision 前进，
// 也不会改变 working hash，基线不会因此过期。
//
// 写协议：read → updater(governance) → revision+1 → history 追加摘要（最多 50）→
// writeJsonAtomic（临时文件 + rename）。CAS 用 governance.revision。
import fs from 'node:fs';
import path from 'node:path';

import {canonicalHash} from '../../identity.mjs';
import {writeJsonAtomic} from '../../../store.mjs';
import {spaceDir} from '../space-store.mjs';
import {spaceIdentity} from '../schema.mjs';

export const GOVERNANCE_SCHEMA = 'aisep-hci-governance/1';
export const BASELINE_SCHEMA = 'aisep-hci-baseline/1';
export const MAX_GOVERNANCE_HISTORY = 50;

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const nowIso = () => new Date().toISOString();

const fail = (code, message, extra = {}) => {
  const error = new Error(message);
  error.code = code;
  Object.assign(error, extra);
  return error;
};

function governanceFile(projectDir) {
  return path.join(spaceDir(projectDir), 'governance.json');
}

function emptyGovernance() {
  return {
    schema: GOVERNANCE_SCHEMA,
    revision: 0,
    acceptedBaselines: [],
    currentBaselineByStage: {},
    history: [],
  };
}

function validateGovernanceShape(governance) {
  if (!isPlainObject(governance)) throw fail('HCI_GOVERNANCE_INVALID', "governance.json must be a JSON object.");
  if (governance.schema !== GOVERNANCE_SCHEMA) {
    throw fail('HCI_GOVERNANCE_INVALID', `governance.schema must be ${GOVERNANCE_SCHEMA}`, {schema: governance.schema ?? null});
  }
  if (!Number.isSafeInteger(governance.revision) || governance.revision < 0) throw fail('HCI_GOVERNANCE_INVALID', "governance.revision must be a nonnegative safe integer.");
  if (!Array.isArray(governance.acceptedBaselines)) throw fail('HCI_GOVERNANCE_INVALID', "acceptedBaselines must be an array.");
  if (!isPlainObject(governance.currentBaselineByStage)) throw fail('HCI_GOVERNANCE_INVALID', "currentBaselineByStage must be an object.");
  if (!Array.isArray(governance.history)) throw fail('HCI_GOVERNANCE_INVALID', "history must be an array.");
  return governance;
}

/** 读取治理记录；文件不存在时返回内存默认值（revision=0，不写盘）。 */
export function readGovernance(projectDir) {
  const file = governanceFile(projectDir);
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') return emptyGovernance();
    throw fail('HCI_GOVERNANCE_INVALID', `Cannot read governance.json: ${String(error?.message ?? error)}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw fail('HCI_GOVERNANCE_INVALID', `governance.json is not valid JSON: ${String(error?.message ?? error)}`);
  }
  return validateGovernanceShape(parsed);
}

export function governanceRevision(projectDir) {
  return readGovernance(projectDir).revision;
}

function governanceContentHash(governance) {
  return canonicalHash({
    schema: GOVERNANCE_SCHEMA,
    revision: governance.revision,
    acceptedBaselines: governance.acceptedBaselines,
    currentBaselineByStage: governance.currentBaselineByStage,
  });
}

/**
 * 原子治理事务（CAS + history）。updater 就地修改 governance（或返回替换对象）。
 * expectedRevision 不匹配 → HCI_GOVERNANCE_STALE（携带 expected/current）。
 */
export function mutateGovernance(projectDir, updater, {expectedRevision = null, action = 'mutate', now = nowIso, maxHistory = MAX_GOVERNANCE_HISTORY} = {}) {
  if (typeof updater !== 'function') throw fail('HCI_GOVERNANCE_INVALID', "mutateGovernance requires updater(governance).");
  const current = readGovernance(projectDir);
  if (expectedRevision !== null && expectedRevision !== undefined && expectedRevision !== current.revision) {
    throw fail('HCI_GOVERNANCE_STALE', `The governance revision changed: expected ${expectedRevision}, current ${current.revision}`, {expected: expectedRevision, current: current.revision});
  }
  const next = clone(current);
  const returned = updater(next);
  const governance = isPlainObject(returned) && returned.schema === GOVERNANCE_SCHEMA ? returned : next;
  validateGovernanceShape(governance);
  governance.revision = current.revision + 1;
  const summary = {
    revision: governance.revision,
    action: typeof action === 'string' && action ? action : 'mutate',
    at: nowIso(),
    hash: governanceContentHash(governance),
  };
  governance.history = [...current.history, summary].slice(-Math.max(1, maxHistory));
  fs.mkdirSync(spaceDir(projectDir), {recursive: true});
  writeJsonAtomic(governanceFile(projectDir), governance);
  return {governance, revision: governance.revision};
}

/** 工作版本身份（semantic hash；不含 governance/审计事件）。 */
export function workingIdentity(space) {
  const identity = spaceIdentity(space);
  return {
    revision: Number.isSafeInteger(space?.revision) ? space.revision : null,
    hash: identity.spaceHash,
    spaceId: space?.id ?? null,
    updatedAt: space?.updatedAt ?? null,
  };
}

/** 不可变基线记录（hash = canonicalHash(其余字段)）；调用方负责追加到 acceptedBaselines。 */
export function createBaselineRecord({
  id = null,
  createdAt = nowIso(),
  acceptedBy = 'user',
  scope = {stageIds: [], capabilityIds: []},
  workingRevision,
  workingHash,
  spaceId = null,
  artifactIds = [],
  evidenceIds = [],
  decisionIds = [],
  sourceLedgerHash = null,
  packageV4 = null,
  packageSummary = null,
  summary = {capabilityStatuses: [], residual: []},
  observation = null,
} = {}) {
  if (!Number.isSafeInteger(workingRevision) || workingRevision < 0) throw fail('HCI_BASELINE_INVALID', "baseline.workingRevision must be a nonnegative safe integer.");
  if (typeof workingHash !== 'string' || !/^[0-9a-f]{64}$/.test(workingHash)) throw fail('HCI_BASELINE_INVALID', "baseline.workingHash must be a SHA-256 digest.");
  const record = {
    id: typeof id === 'string' && id ? id : null,
    createdAt,
    acceptedBy,
    scope: {
      stageIds: [...(scope?.stageIds ?? [])],
      capabilityIds: [...(scope?.capabilityIds ?? [])],
    },
    workingRevision,
    workingHash,
    spaceId,
    artifactIds: [...artifactIds],
    evidenceIds: [...evidenceIds],
    decisionIds: [...decisionIds],
    sourceLedgerHash,
    package: packageSummary ?? (packageV4 ? {
      schema: packageV4.schema ?? null,
      revision: packageV4.revision ?? null,
      specHash: packageV4.pins?.specHash ?? packageV4.identity?.specHash ?? null,
      verified: true,
    } : null),
    summary: {
      capabilityStatuses: [...(summary?.capabilityStatuses ?? [])],
      residual: [...(summary?.residual ?? [])],
    },
  };
  // 第二轮 A：新基线可记录观察契约摘要（可选；旧调用不传 observation，hash 协议保持兼容）。
  if (observation !== null && observation !== undefined) record.observation = clone(observation);
  const hash = canonicalHash(record);
  return {...record, hash};
}

/** 最新已接受基线（无则 null）。 */
export function latestBaseline(governance) {
  const baselines = governance?.acceptedBaselines ?? [];
  return baselines.length ? baselines[baselines.length - 1] : null;
}

export function findBaseline(governance, baselineId) {
  return (governance?.acceptedBaselines ?? []).find(baseline => baseline?.id === baselineId) ?? null;
}

/** 校验基线记录自洽（hash/不可变字段）。 */
export function validateBaselineRecord(record) {
  const diagnostics = [];
  if (!isPlainObject(record)) return {valid: false, diagnostics: [{code: 'HCI_BASELINE_INVALID', message: "The baseline must be an object."}]};
  const expected = canonicalHash(Object.fromEntries(Object.entries(record).filter(([key]) => key !== 'hash')));
  if (record.hash !== expected) diagnostics.push({code: 'HCI_BASELINE_HASH_MISMATCH', message: "The baseline hash differs from its content."});
  for (const key of ['id', 'createdAt', 'acceptedBy', 'workingHash']) {
    if (typeof record[key] !== 'string' || !record[key]) diagnostics.push({code: 'HCI_BASELINE_INVALID', message: `The baseline is missing ${key}`});
  }
  return {valid: diagnostics.length === 0, diagnostics};
}

export {governanceFile as _governanceFile};
