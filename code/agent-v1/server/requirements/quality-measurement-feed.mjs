// quality-measurement-feed.mjs — N03：可信测量 feed（受控本地 runner 产出，评估器派生状态）。
//
// 任务书 N03 要求：由受控本地 runner 产生 recordId、合同 semanticHash、implementation/
// 环境/工作负载身份、原始结果/单位、时间和证据 hash；评估器读取可信执行 feed 派生
// `implementation_validated` / `implementation_failed`。**不要硬写 status。**
//
// 本模块只做「记录 + 派生」两件事：
//   * `createMeasurementRecord` 把一次真实测量的观察值、单位、目标、环境、实现身份和证据
//     hash 固化成一条 record；recordId 由内容派生（同一次测量重复写得到同一 ID）；
//   * `attachEvidence` 把 record 的 `verificationId` 写进合同的 `environmentEvidence`，
//     使合同与证据互相引用；
//   * `deriveStatus` 复用 `deriveQualityMeasurementStatus` 的既有规则派生状态。
//
// 边界：record 的 `synthetic` 必须为 false 才会被采信；这是「合成结果不得冒充实测」的
// 机器可检查形式。真实生产测量的负载/环境/阈值仍由业务提供，本模块不生成业务政策。

import { createHash } from 'node:crypto';
import {
  deriveQualityMeasurementStatus,
  computeQualityMeasurementIdentity,
  PENDING_IMPLEMENTATION_VALIDATION,
  IMPLEMENTATION_VALIDATED,
  IMPLEMENTATION_FAILED,
  QUALITY_OPERATORS,
} from './quality-measurement.mjs';

export const MEASUREMENT_FEED_SCHEMA = 'aisep-rdl-quality-measurement-feed/1';
export const MEASUREMENT_RECORD_SCHEMA = 'aisep-rdl-quality-measurement-record/1';

const sha256 = value => createHash('sha256').update(typeof value === 'string' ? Buffer.from(value, 'utf8') : value).digest('hex');
const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isText = value => typeof value === 'string' && value.trim().length > 0;

function fail(code, message, path = '') {
  return { ok: false, diagnostics: [{ code, severity: 'error', path, message }] };
}

/** Evaluate a declared contract operator against the observed measurement. */
export function operatorPassed(operator, observed, target) {
  if (!Number.isFinite(observed) || !Number.isFinite(target)) return null;
  if (operator === 'eq') return observed === target;
  if (operator === 'lt') return observed < target;
  if (operator === 'lte') return observed <= target;
  if (operator === 'gt') return observed > target;
  if (operator === 'gte') return observed >= target;
  return null;
}

/**
 * Create one trusted measurement record from a real execution.
 *
 * @param {object} options
 * @param {object} options.contract          the declared `aisep-rdl-quality-measurement/1`
 * @param {number} options.observed          the raw observed value (same unit as the contract)
 * @param {object} options.implementation    `{kind, identity, revision}` of what was measured
 * @param {object} options.environment       the declared/environment preparation actually used
 * @param {object} options.workload          the workload actually applied
 * @param {string} options.measuredAt        ISO timestamp of the run
 * @param {object} options.evidence          `{path, sha256}` or `{text, sha256}` of raw evidence
 * @param {string} options.executor          the controlled local runner identity
 * @param {boolean} [options.synthetic]      must stay false for a real measurement
 */
export function createMeasurementRecord({
  contract, observed, implementation, environment, workload, measuredAt, evidence, executor, synthetic = false,
} = {}) {
  if (!isObject(contract) || !isText(contract.id)) return fail('MEASUREMENT_CONTRACT_REQUIRED', 'a declared measurement contract is required', '/contract');
  if (!QUALITY_OPERATORS.includes(contract.operator)) return fail('MEASUREMENT_OPERATOR_INVALID', `contract operator must be one of ${QUALITY_OPERATORS.join('|')}`, '/contract/operator');
  if (!Number.isFinite(observed)) return fail('MEASUREMENT_OBSERVED_INVALID', 'observed must be a finite number', '/observed');
  if (!Number.isSafeInteger(contract.target)) return fail('MEASUREMENT_TARGET_INVALID', 'contract.target must be a safe integer', '/contract/target');
  if (!isText(contract.unit)) return fail('MEASUREMENT_UNIT_INVALID', 'contract.unit must be a nonempty string', '/contract/unit');
  for (const [key, value] of Object.entries({ implementation, environment, workload })) {
    if (!isObject(value)) return fail('MEASUREMENT_IDENTITY_REQUIRED', `${key} identity is required`, `/${key}`);
  }
  if (!isText(measuredAt) || Number.isNaN(Date.parse(measuredAt))) return fail('MEASUREMENT_TIME_INVALID', 'measuredAt must be an ISO timestamp', '/measuredAt');
  if (!isObject(evidence) || !isText(evidence.sha256)) return fail('MEASUREMENT_EVIDENCE_REQUIRED', 'evidence with a sha256 is required', '/evidence');
  if (!isText(executor)) return fail('MEASUREMENT_EXECUTOR_REQUIRED', 'a controlled executor identity is required', '/executor');

  const identity = computeQualityMeasurementIdentity(contract);
  const passed = operatorPassed(contract.operator, observed, contract.target);
  if (passed === null) return fail('MEASUREMENT_OPERATOR_UNSUPPORTED', `operator ${String(contract.operator)} cannot be evaluated`, '/contract/operator');
  const core = {
    schema: MEASUREMENT_RECORD_SCHEMA,
    measurementId: contract.id,
    qualityId: contract.qualityId ?? null,
    contractSemanticHash: identity.semanticHash,
    // \semanticHash\ is the field the existing derivation contract matches on; keep both so
    // the record is readable on its own and usable by \deriveQualityMeasurementStatus\.
    semanticHash: identity.semanticHash,
    operator: contract.operator,
    target: contract.target,
    unit: contract.unit,
    observed,
    passed,
    implementation: clone(implementation),
    environment: clone(environment),
    workload: clone(workload),
    measuredAt,
    executor,
    evidence: { sha256: evidence.sha256, ...(isText(evidence.path) ? { path: evidence.path } : {}), ...(isText(evidence.text) ? { text: evidence.text.slice(0, 2000) } : {}) },
    synthetic: synthetic === true,
  };
  const recordId = sha256(JSON.stringify(core));
  const record = { ...core, recordId, verificationId: `measurement-record.${recordId.slice(0, 32)}` };
  return { ok: true, recordID: record.recordId, record, identity: identity.semanticHash };
}

/** Empty append-only feed. */
export function emptyMeasurementFeed() {
  return { schema: MEASUREMENT_FEED_SCHEMA, records: [], updatedAt: null };
}

/**
 * Append a record to the feed. Idempotent by `recordId`; a conflicting record with the same
 * id is refused instead of overwritten.
 */
export function appendMeasurementRecord(feed, record) {
  const current = isObject(feed) && Array.isArray(feed.records) ? feed : emptyMeasurementFeed();
  if (!isObject(record) || !isText(record.recordId)) return fail('MEASUREMENT_RECORD_REQUIRED', 'a measurement record with recordId is required', '/record');
  const existing = current.records.find(item => item.recordId === record.recordId);
  if (existing) {
    if (JSON.stringify(existing) !== JSON.stringify(record)) return fail('MEASUREMENT_RECORD_CONFLICT', 'a different record already uses this recordId', '/record/recordId');
    return { ok: true, feed: current, appended: false, idempotent: true };
  }
  const next = { schema: MEASUREMENT_FEED_SCHEMA, records: [...current.records, clone(record)].slice(-64), updatedAt: new Date().toISOString() };
  return { ok: true, feed: next, appended: true, idempotent: false };
}

/**
 * The contract must cite the record it is validated by. Returns a new contract with the
 * record's verificationId added to `environmentEvidence` (deduplicated, bounded).
 */
export function attachEvidence(contract, record, { sourceId } = {}) {
  if (!isObject(contract)) return fail('MEASUREMENT_CONTRACT_REQUIRED', 'a contract is required', '/contract');
  if (!isObject(record) || !isText(record.verificationId)) return fail('MEASUREMENT_RECORD_REQUIRED', 'a measurement record is required', '/record');
  const evidence = Array.isArray(contract.environmentEvidence) ? [...contract.environmentEvidence] : [];
  if (evidence.some(entry => isObject(entry) && entry.verificationId === record.verificationId)) return { ok: true, contract: clone(contract), added: false };
  evidence.push({
    id: 'evidence.' + record.recordId.slice(0, 40),
    kind: 'verification-record',
    sourceId: sourceId ?? record.environment?.sourceId ?? null,
    verificationId: record.verificationId,
    synthetic: record.synthetic === true,
    text: "Measurement record " + record.verificationId + ": " + record.operator + ' ' + record.target + record.unit + ", observed " + record.observed + record.unit + "(" + (record.passed === true ? "passed" : "failed") + "), executor " + record.executor,
  });
  return { ok: true, contract: { ...clone(contract), environmentEvidence: evidence.slice(0, 16) }, added: true };
}

/** Derive one contract's status from the feed (never hard-coded). */
export function deriveStatus(contract, feed) {
  const records = isObject(feed) && Array.isArray(feed.records) ? feed.records : [];
  const identity = computeQualityMeasurementIdentity(contract);
  return deriveQualityMeasurementStatus(contract, { verifiedMeasurements: records, semanticHash: identity.semanticHash });
}

/**
 * Record the DERIVED status on a contract before it is exported/packaged.
 *
 * `validateQualityMeasurements` rejects a stored status that disagrees with the derivation
 * (a contract may not declare its own validation). The packager therefore writes back the
 * *derived* value here — never an operator-supplied literal. Without a trusted record the
 * derived value is exactly `pending_implementation_validation`.
 */
export function withDerivedStatus(contract, feed) {
  const derived = deriveStatus(contract, feed);
  return { ...clone(contract), status: derived.status };
}

/** Feed summary for evidence/reporting. */
export function measurementFeedSummary(feed) {
  const records = isObject(feed) && Array.isArray(feed.records) ? feed.records : [];
  const byStatus = { [PENDING_IMPLEMENTATION_VALIDATION]: 0, [IMPLEMENTATION_VALIDATED]: 0, [IMPLEMENTATION_FAILED]: 0 };
  for (const record of records) {
    if (record.passed === true) byStatus[IMPLEMENTATION_VALIDATED] += 1;
    else if (record.passed === false) byStatus[IMPLEMENTATION_FAILED] += 1;
    else byStatus[PENDING_IMPLEMENTATION_VALIDATION] += 1;
  }
  return {
    schema: 'aisep-rdl-quality-measurement-feed-summary/1',
    records: records.length,
    synthetic: records.filter(record => record.synthetic === true).length,
    trusted: records.filter(record => record.synthetic !== true).length,
    byStatus,
    digest: sha256(JSON.stringify(records.map(record => record.recordId).sort())),
  };
}
