// space/drafting/draft-contract.mjs — DSL-2（task-48）：语义版本策略 + generated 绑定契约 + verified 门禁。
//
// 背景：v4/v4.1/v5/P5 让草稿语义不断变化（role/recordRules/entity.odooModel/presentation 绑定、
// 版本 hard gate、profile 注入），但 DRAFT_SCHEMA 字符串一直是 'aisep-rdl-space-draft/1'；生成管线
// 把「schema/compile/gate 通过」传播成近似 “verified”，而缺绑定、V3/V4 NOT EXECUTED 被混为一谈。
//
// 本模块给出三个确定性、可测试的契约：
//   1) 版本策略：**保留 '/1' 结构兼容 + 新增可选语义版本字段**。
//      - DRAFT_SCHEMA 仍为 'aisep-rdl-space-draft/1'（旧工具/旧 draft 不解构）；
//      - 新草稿可声明顶层 dslVersion = 'aisep-dsl/2'（缺省视为 'aisep-dsl/1'）；
//      - 语义版本随编译进入 space.dslVersion（缺省不写，旧 draft 哈希不变）。
//   2) 生成绑定契约（generation）：generated draft 必须声明 profileId + bindingPolicy；
//      由 profile registry 的 pinned-manifest 事实决定哪些 profile 必须带
//      entity.odooModel / role.odooGroups / presentation.odoo / role.recordRules；缺绑定给诊断，
//      不允许被描述成 verified。profile.general 或 facts 未收录时必须声明 not-applicable 且不得伪造绑定。
//   3) verified 门禁：分离 V0/V2（确定性校验）、V1（固定 manifest 静态绑定一致性）、V3/V4（执行证据）。
//      只有调用方提供 executionEvidence（来自 verifier/simulator/Odoo 实测）且 V3/V4 均 EXECUTED，
//      才返回 status='verified'；否则最多 'validated'，缺绑定为 'unverified'。草稿里自报 EXECUTED 不算。
//
// 不联网、不读 live Odoo、不读 held-out；所有事实来自 pinned manifest / profile registry / 调用方输入。
import {
  GENERAL_PROFILE_ID,
  ODOO_ACL_MATRIX,
  aclDomainForProfile,
  isKnownProfileId,
  profileManifestFacts,
  resolveProfile,
} from '../templates/odoo-profiles.mjs';
import {summarizeDraftBindings} from './draft-binding-injector.mjs';
import {createHmac, timingSafeEqual} from 'node:crypto';
import {canonicalHash} from '../../identity.mjs';

/** 结构 schema 保持不变（旧 draft 兼容）；语义版本单独演进。 */
export const DSL_SEMANTICS_VERSION = 'aisep-dsl/2';
export const LEGACY_DSL_SEMANTICS_VERSION = 'aisep-dsl/1';
export const DSL_SEMANTICS_VERSIONS = Object.freeze([LEGACY_DSL_SEMANTICS_VERSION, DSL_SEMANTICS_VERSION]);

export const DRAFT_GENERATION_SCHEMA = 'aisep-draft-generation/1';
export const DRAFT_VERIFICATION_SCHEMA = 'aisep-draft-verification/1';
export const GENERATION_BINDING_POLICIES = Object.freeze(['required', 'not-applicable']);
export const GENERATION_BINDING_SOURCES = Object.freeze(['injected', 'model-declared']);
export const GENERATION_EVIDENCE_VALUES = Object.freeze(['EXECUTED', 'NOT EXECUTED', 'NOT RUN']);

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const asArray = value => (Array.isArray(value) ? value : []);
const text = value => (typeof value === 'string' ? value : '');
const issue = (code, path, message, severity = 'error') => ({code, path, message, severity});

/** 草稿语义版本：显式 dslVersion 或 legacy 缺省（缺省不产生任何新键/新哈希）。 */
export function resolveDraftSemanticsVersion(draft) {
  return isPlainObject(draft) && typeof draft.dslVersion === 'string' && draft.dslVersion.length
    ? draft.dslVersion
    : LEGACY_DSL_SEMANTICS_VERSION;
}

function countRecordRules(draft) {
  let count = 0;
  const roles = [];
  for (const role of asArray(draft?.roles)) {
    const rules = asArray(role?.recordRules);
    if (rules.length) roles.push(role.id);
    count += rules.length;
  }
  return {count, roles};
}

// P5-11（task-51）：绑定契约的“可映射性”判定——profile facts 仍然是唯一事实来源，
// 但 presentation/recordRules 是**草稿形状相关**的：若 draft 没有绑定到 presentation 事实模型、
// 或没有任何 ACL 事实 + owner/partner 字段/无限制 read 角色可安全映射，则这些子项对本 draft
// 标为 not-applicable（不要求、也不允许靠伪造绑定达标）。
const OWNER_LEAVES = Object.freeze(['owner', 'salesperson', 'sales_rep', 'user', 'user_id', '负责人', '归属', '销售员', '创建人', '录入人']);
const PARTNER_LEAVES = Object.freeze(['partner', 'partner_id', 'customer', 'client', '客户', '客户档案', '联系人']);

function draftOdooModels(draft) {
  const models = new Set();
  for (const entity of asArray(draft?.entities)) {
    if (isPlainObject(entity) && typeof entity.odooModel === 'string' && entity.odooModel.length) models.add(entity.odooModel);
  }
  return models;
}

/** 某实体上是否存在实体级/行级 text owner（或 partner）字段。 */
function entityHasScopeField(draft, domain, leaves) {
  const entity = asArray(draft?.entities).find(item => isPlainObject(item) && item.odooModel === domain);
  if (!entity) return false;
  for (const field of asArray(entity.fields)) {
    if (!isPlainObject(field)) continue;
    if (field.type === 'text' && leaves.includes(String(field.id ?? '').split('.').at(-1))) return true;
    if (field.type === 'list') {
      for (const elementField of asArray(field.element?.fields)) {
        if (isPlainObject(elementField) && elementField.type === 'text' && leaves.includes(String(elementField.id ?? ''))) return true;
      }
    }
  }
  return false;
}

/** draft 形状是否真的有可注入的 recordRules（live ACL 事实 + 绑定组 + owner 字段/无限制 read）。 */
function recordRulesAreMappable(draft, facts, domain) {
  const matrix = ODOO_ACL_MATRIX.domains?.[domain] ?? null;
  if (!matrix) return false;
  const models = draftOdooModels(draft);
  if (!models.has(domain)) return false;
  for (const role of asArray(draft?.roles)) {
    if (!isPlainObject(role)) continue;
    const groups = asArray(role.odooGroups);
    if (!groups.length) continue;
    const bound = asArray(facts.boundRoles).find(entry => asArray(entry.odooGroups).some(group => groups.includes(group)));
    if (!bound) continue;
    const fact = matrix[bound.roleId] ?? null;
    if (!fact) continue;
    if (fact.read === true) return true;
    if ((fact.read === 'own' || fact.read === 'own-partner') && entityHasScopeField(draft, domain, fact.read === 'own' ? OWNER_LEAVES : PARTNER_LEAVES)) return true;
  }
  return false;
}

/**
 * 按 profile facts + draft 形状计算本 draft 的必需绑定。
 * - entityOdooModel/roleGroups：profile facts 有对应事实即为必需（生成层应做形状推断；不适用则用 generation 级 not-applicable+理由）。
 * - presentation：仅当 draft 有实体绑定到 presentation 事实里的模型时为必需（否则本 draft 无 presentation 可映射，标 not-applicable）。
 * - recordRules：仅当 draft 有 ACL 域实体且存在 live 事实可映射的组/owner 字段时为必需。
 */
export function requiredBindingsForDraft(draft, facts, profile) {
  const models = draftOdooModels(draft);
  const presentationModels = new Set(['menus', 'actions', 'views', 'reports']
    .flatMap(kind => asArray(facts.presentation?.[kind]).map(entry => entry.model).filter(model => typeof model === 'string')));
  const domain = aclDomainForProfile(profile);
  return {
    entityOdooModel: asArray(facts.boundModels).length > 0,
    roleGroups: asArray(facts.boundRoles).length > 0,
    presentation: presentationModels.size > 0 && [...models].some(model => presentationModels.has(model)),
    recordRules: domain !== null && asArray(facts.boundRoles).length > 0 && recordRulesAreMappable(draft, facts, domain),
  };
}

function normalizeEvidence(evidence) {
  const source = isPlainObject(evidence) ? evidence : {};
  return {
    V3: GENERATION_EVIDENCE_VALUES.includes(source.v3) ? source.v3 : (source.v3 === undefined ? 'NOT EXECUTED' : 'NOT EXECUTED'),
    V4: GENERATION_EVIDENCE_VALUES.includes(source.v4) ? source.v4 : (source.v4 === undefined ? 'NOT EXECUTED' : 'NOT EXECUTED'),
  };
}

/**
 * 校验一份 draft 的 generated 绑定契约（不修改 draft、不跑 compile）。
 * 返回 {ok, skipped, profileId, bindingPolicy, required, actual, binding, evidence, diagnostics}。
 * - 没有 generation 块 => skipped:true（legacy/hand-written 草稿不受 generated 契约约束，保持兼容）。
 * - profile 未知 / policy 与 profile facts 不符 / 必需绑定缺失 => error 诊断（调用方不得据此宣称 verified）。
 */
export function validateGenerationContract(draft) {
  const diagnostics = [];
  const generation = isPlainObject(draft?.generation) ? draft.generation : null;
  const binding = summarizeDraftBindings(draft);
  if (!generation) {
    return {
      ok: true,
      skipped: true,
      reason: "The draft has no generation contract (legacy/hand-written); generated drafts must declare one.",
      profileId: null,
      bindingPolicy: null,
      required: null,
      actual: null,
      binding,
      evidence: normalizeEvidence(null),
      diagnostics,
    };
  }
  const profileId = text(generation.profileId);
  if (!profileId.length || !isKnownProfileId(profileId)) {
    diagnostics.push(issue('DRAFT_GENERATION_PROFILE_UNKNOWN', '/generation/profileId', 'generation.profileId ' + JSON.stringify(profileId) + " is not a registered profile (fail-closed; never guess Odoo bindings)."));
    return {ok: false, skipped: false, profileId: profileId || null, bindingPolicy: text(generation.bindingPolicy) || null, required: null, actual: null, binding, evidence: normalizeEvidence(generation.evidence), diagnostics};
  }
  const profile = resolveProfile(profileId);
  const facts = profileManifestFacts(profile);
  const bindingPolicy = text(generation.bindingPolicy);
  const requiredPolicy = facts.bound ? 'required' : 'not-applicable';
  const required = requiredBindingsForDraft(draft, facts, profile);
  const bindingNotApplicableReason = typeof generation.bindingNotApplicableReason === 'string' ? generation.bindingNotApplicableReason.trim() : '';
  const recordRules = countRecordRules(draft);
  const actual = {
    entityOdooModel: binding.entityModels.length,
    roleGroups: binding.roleGroups.length,
    presentation: binding.presentation.menus.length + binding.presentation.actions.length + binding.presentation.views.length + binding.presentation.reports.length,
    recordRules: recordRules.count,
  };
  if (facts.bound && bindingPolicy === 'not-applicable') {
    // 生成层在“profile 有 facts 但本 draft 形状无可真实映射绑定”时可以诚实标 not-applicable：
    // 必须给出理由、且不得声明任何绑定；此时各绑定子项按 not-applicable 处理（不伪造达标）。
    if (!bindingNotApplicableReason.length) {
      diagnostics.push(issue('DRAFT_GENERATION_BINDING_POLICY_INVALID', '/generation/bindingPolicy',
        'profile ' + profileId + " has bound=true in the pinned manifest. bindingPolicy=not-applicable requires generation.bindingNotApplicableReason explaining the absence of genuinely mappable bindings; never fabricate bindings."));
    } else {
      if (binding.bound) diagnostics.push(issue('DRAFT_GENERATION_BINDING_UNEXPECTED', '/generation', "bindingPolicy=not-applicable was declared, but the draft still contains " + binding.counts.total + " Odoo bindings; remove them or restore required."));
      for (const key of Object.keys(required)) required[key] = false;
    }
  } else if (bindingPolicy !== requiredPolicy) {
    diagnostics.push(issue('DRAFT_GENERATION_BINDING_POLICY_INVALID', '/generation/bindingPolicy',
      'profile ' + profileId + " has pinned-manifest bound=" + facts.bound + "; bindingPolicy must be " + requiredPolicy + " (actual: " + (bindingPolicy || "missing") + ")"));
  }
  if (binding.unknownRefs.length) {
    diagnostics.push(issue('DRAFT_BINDING_CONTRACT_INVALID', '/generation', "Bindings reference facts outside the pinned manifest: " + binding.unknownRefs.map(ref => ref.kind + ':' + ref.ref).slice(0, 8).join(', ')));
  }
  if (requiredPolicy === 'not-applicable') {
    // profile.general / facts 未收录：不得伪造绑定（提示词也明确禁止）。
    if (binding.bound) diagnostics.push(issue('DRAFT_GENERATION_BINDING_UNEXPECTED', '/generation', 'profile ' + profileId + " supplies no Odoo binding facts (general or facts absent), but the draft declares " + binding.counts.total + " bindings; declare bindingPolicy=not-applicable and never guess xmlids."));
    if (generation.bindingSource !== undefined && !GENERATION_BINDING_SOURCES.includes(text(generation.bindingSource))) {
      diagnostics.push(issue('DRAFT_GENERATION_CONTRACT_INVALID', '/generation/bindingSource', "bindingSource must be " + GENERATION_BINDING_SOURCES.join('|')));
    }
  } else {
    for (const kind of ['entityOdooModel', 'roleGroups', 'presentation', 'recordRules']) {
      if (required[kind] && actual[kind] === 0) {
        diagnostics.push(issue('DRAFT_BINDING_CONTRACT_MISSING', '/generation',
          'profile ' + profileId + " requires " + kind + " bindings from pinned-manifest facts, but the draft has none; missing bindings cannot count as verified."));
      }
    }
    if (generation.bindingSource !== undefined && !GENERATION_BINDING_SOURCES.includes(text(generation.bindingSource))) {
      diagnostics.push(issue('DRAFT_GENERATION_CONTRACT_INVALID', '/generation/bindingSource', "bindingSource must be " + GENERATION_BINDING_SOURCES.join('|')));
    }
  }
  const evidence = normalizeEvidence(generation.evidence);
  return {
    ok: diagnostics.every(diagnostic => diagnostic.severity !== 'error'),
    skipped: false,
    profileId,
    bindingPolicy,
    required,
    actual,
    binding,
    evidence,
    bindingNotApplicableReason: bindingNotApplicableReason || null,
    diagnostics,
  };
}

// ---------------------------------------------------------------------------
// P8-3（task-82）：V3/V4 外部执行证据 adapter（签名 + hash + subject 绑定 + 完整性）。
// 目标：只有 verifier/simulator 产出的、可审计且与当前 draft 绑定的证据才能把 V3/V4 置为 EXECUTED；
// draft 自报、裸对象、篡改 hash、错误签名、重放到别的 draft 一律不采信（fail-closed）。
// ---------------------------------------------------------------------------
export const VERIFICATION_EVIDENCE_SCHEMA = 'aisep-verification-evidence/1';
export const VERIFICATION_EVIDENCE_SOURCES = Object.freeze(['aisep-simulator', 'v4-verifier']);
const EVIDENCE_LEVEL_VALUES = Object.freeze(['EXECUTED', 'NOT EXECUTED', 'NOT RUN']);
const HEX64 = /^[0-9a-f]{64}$/;
const isHex64 = value => typeof value === 'string' && HEX64.test(value);
const evidencePayload = evidence => {
  const copy = JSON.parse(JSON.stringify(evidence));
  delete copy.evidenceHash;
  delete copy.signature;
  return copy;
};

/** 证据内容哈希（排除 evidenceHash/signature 自身，保证签名/哈希可验证）。 */
export function computeVerificationEvidenceHash(evidence) {
  return canonicalHash(evidencePayload(evidence));
}

/**
 * 构造一条外部执行证据记录（不含签名；签名用 signVerificationEvidence）。
 * subject.draftHash 必须是 canonicalHash(draft)（防重放到其它 draft）；spaceHash/draftFileSha256 可选。
 */
export function createVerificationEvidence({source, subject = {}, levels = {}, executedAt = null, evidenceRefs = [], caseId = null, note = null} = {}) {
  const evidence = {
    schema: VERIFICATION_EVIDENCE_SCHEMA,
    source,
    ...(typeof caseId === 'string' && caseId.length ? {caseId} : {}),
    subject: {
      draftHash: subject?.draftHash ?? null,
      ...(typeof subject?.spaceHash === 'string' ? {spaceHash: subject.spaceHash} : {}),
      ...(typeof subject?.draftFileSha256 === 'string' ? {draftFileSha256: subject.draftFileSha256} : {}),
    },
    levels: {
      V3: EVIDENCE_LEVEL_VALUES.includes(levels.V3) ? levels.V3 : 'NOT EXECUTED',
      V4: EVIDENCE_LEVEL_VALUES.includes(levels.V4) ? levels.V4 : 'NOT EXECUTED',
    },
    ...(typeof executedAt === 'string' && executedAt.length ? {executedAt} : {}),
    ...(Array.isArray(evidenceRefs) && evidenceRefs.length ? {evidenceRefs: evidenceRefs.map(ref => ({path: ref?.path, ...(typeof ref?.sha256 === 'string' ? {sha256: ref.sha256} : {})}))} : {}),
    ...(typeof note === 'string' && note.length ? {note} : {}),
  };
  evidence.evidenceHash = computeVerificationEvidenceHash(evidence);
  return evidence;
}

/** HMAC-SHA256 签名（keys 由 deployment/verifier 侧保存；仓库内不得硬编码真实密钥）。 */
export function signVerificationEvidence(evidence, {key, signer = null} = {}) {
  if (typeof key !== 'string' || !key.length) throw new Error('signVerificationEvidence requires a non-empty key');
  const signed = JSON.parse(JSON.stringify(evidence));
  signed.signature = createHmac('sha256', key).update(computeVerificationEvidenceHash(signed)).digest('hex');
  if (typeof signer === 'string' && signer.length) signed.signer = signer;
  return signed;
}

/**
 * 验证一条外部证据：schema/source 白名单、subject 与当前 draft/space 绑定、内容 hash 完整、
 * 签名（有 keys[source] 时强制）或 hash pin（acceptedEvidenceHashes）；可选 artifactHashes 校验引用工件 sha256。
 */
export function verifyVerificationEvidence(evidence, {trustedSources = [], keys = {}, acceptedEvidenceHashes = [], expectedDraftHash = null, expectedSpaceHash = null, artifactHashes = null} = {}) {
  const diagnostics = [];
  const fail = (code, pathAt, message) => diagnostics.push(issue(code, pathAt, message));
  if (!isPlainObject(evidence)) return {ok: false, evidenceHash: null, source: null, levels: {V3: 'NOT EXECUTED', V4: 'NOT EXECUTED'}, subject: null, diagnostics: [issue('DRAFT_EXECUTION_EVIDENCE_INVALID', '/executionEvidence', "Execution evidence must be an object.")]};
  const levels = {
    V3: EVIDENCE_LEVEL_VALUES.includes(evidence.levels?.V3) ? evidence.levels.V3 : 'NOT EXECUTED',
    V4: EVIDENCE_LEVEL_VALUES.includes(evidence.levels?.V4) ? evidence.levels.V4 : 'NOT EXECUTED',
  };
  if (evidence.schema !== VERIFICATION_EVIDENCE_SCHEMA) fail('DRAFT_EXECUTION_EVIDENCE_INVALID', '/executionEvidence/schema', "Evidence schema must be " + VERIFICATION_EVIDENCE_SCHEMA);
  if (typeof evidence.source !== 'string' || !evidence.source.length) fail('DRAFT_EXECUTION_EVIDENCE_INVALID', '/executionEvidence/source', "Evidence is missing source.");
  else if (!Array.isArray(trustedSources) || !trustedSources.includes(evidence.source)) fail('DRAFT_EVIDENCE_UNTRUSTED_SOURCE', '/executionEvidence/source', "Evidence source " + evidence.source + " is outside trustedSources; self-reported evidence is not accepted.");
  if (evidence.levels === undefined || !EVIDENCE_LEVEL_VALUES.includes(evidence.levels?.V3) || !EVIDENCE_LEVEL_VALUES.includes(evidence.levels?.V4)) fail('DRAFT_EVIDENCE_LEVELS_INVALID', '/executionEvidence/levels', "levels.V3/V4 must be " + EVIDENCE_LEVEL_VALUES.join('|'));
  const subject = isPlainObject(evidence.subject) ? evidence.subject : null;
  if (!subject || !isHex64(subject.draftHash)) fail('DRAFT_EVIDENCE_SUBJECT_INVALID', '/executionEvidence/subject/draftHash', "Evidence must declare subject.draftHash=canonicalHash(draft).");
  if (typeof expectedDraftHash === 'string' && subject && subject.draftHash !== expectedDraftHash) fail('DRAFT_EVIDENCE_SUBJECT_MISMATCH', '/executionEvidence/subject/draftHash', "Evidence subject.draftHash differs from the current draft (possible replay).");
  if (typeof expectedSpaceHash === 'string' && subject && typeof subject.spaceHash === 'string' && subject.spaceHash !== expectedSpaceHash) fail('DRAFT_EVIDENCE_SUBJECT_MISMATCH', '/executionEvidence/subject/spaceHash', "Evidence subject.spaceHash differs from the current compiled space.");
  if (!isHex64(evidence.evidenceHash)) fail('DRAFT_EVIDENCE_HASH_MISSING', '/executionEvidence/evidenceHash', "Evidence is missing evidenceHash.");
  else if (computeVerificationEvidenceHash(evidence) !== evidence.evidenceHash) fail('DRAFT_EVIDENCE_HASH_MISMATCH', '/executionEvidence/evidenceHash', "Evidence content differs from evidenceHash (tampered).");
  const key = isPlainObject(keys) ? keys[evidence.source] : null;
  if (typeof key === 'string' && key.length) {
    const expected = createHmac('sha256', key).update(computeVerificationEvidenceHash(evidence)).digest('hex');
    const signature = typeof evidence.signature === 'string' ? evidence.signature : '';
    const valid = HEX64.test(signature) && signature.length === expected.length;
    if (valid) {
      const left = Buffer.from(expected, 'hex');
      const right = Buffer.from(signature, 'hex');
      if (!timingSafeEqual(left, right)) fail('DRAFT_EVIDENCE_SIGNATURE_INVALID', '/executionEvidence/signature', "Evidence signature is invalid.");
    } else fail('DRAFT_EVIDENCE_SIGNATURE_MISSING', '/executionEvidence/signature', "This source requires signed evidence (HMAC).");
  } else if (!Array.isArray(acceptedEvidenceHashes) || !acceptedEvidenceHashes.includes(evidence.evidenceHash)) {
    fail('DRAFT_EVIDENCE_NOT_ANCHORED', '/evidenceTrust', "Evidence has neither a signing key nor an acceptedEvidenceHashes entry and cannot be trusted.");
  }
  if (isPlainObject(artifactHashes) && Array.isArray(evidence.evidenceRefs)) {
    for (const [index, ref] of evidence.evidenceRefs.entries()) {
      if (!isPlainObject(ref) || typeof ref.path !== 'string' || !isHex64(ref.sha256)) { fail('DRAFT_EVIDENCE_REF_INVALID', '/executionEvidence/evidenceRefs/' + index, "evidenceRefs requires {path, sha256}."); continue; }
      const expectedArtifactHash = artifactHashes[ref.path];
      if (typeof expectedArtifactHash === 'string' && expectedArtifactHash !== ref.sha256) fail('DRAFT_EVIDENCE_REF_MISMATCH', '/executionEvidence/evidenceRefs/' + index, "The referenced artifact SHA-256 differs from its pinned value (artifact replaced).");
    }
  }
  return {ok: diagnostics.length === 0, evidenceHash: isHex64(evidence.evidenceHash) ? evidence.evidenceHash : null, source: typeof evidence.source === 'string' ? evidence.source : null, levels, subject, diagnostics};
}

const EVIDENCE_NOT_EXECUTED = 'NOT EXECUTED';

const LEVEL_EXECUTED = 'EXECUTED';
const LEVEL_NOT_EXECUTED = 'NOT EXECUTED';

/**
 * verified 门禁：把确定性校验、绑定契约与执行证据分开。
 * @param {object} options
 * @param {object} options.draft
 * @param {{valid?:boolean,draftHash?:string}} [options.validation] validateDraft 结果
 * @param {{space?:object,identity?:object}} [options.compiled] compileDraft 结果
 * @param {{ok?:boolean}} [options.gate] validateCompiledSpace 结果
 * @param {{V3?:string,V4?:string,source?:string}} [options.executionEvidence] 仅 verifier/simulator/Odoo 实测可提供
 * @returns {object} {schema,status,verified,levels,reasons,binding,contract,diagnostics}
 */
export function evaluateDraftVerification({draft, validation = null, compiled = null, gate = null, executionEvidence = null, evidenceTrust = null} = {}) {
  const contract = validateGenerationContract(draft);
  const binding = contract.binding;
  const reasons = [];
  const levels = {
    V0: typeof validation?.valid === 'boolean' ? (validation.valid ? 'PASS' : 'FAIL') : 'NOT RUN',
    V1: 'NOT RUN',
    V2: gate ? (gate.ok === true ? 'PASS' : 'FAIL') : (compiled?.space ? 'NOT RUN' : 'NOT RUN'),
    V3: EVIDENCE_NOT_EXECUTED,
    V4: EVIDENCE_NOT_EXECUTED,
  };
  if (levels.V0 === 'PASS' && (contract.skipped || contract.ok) && binding.unknownRefs.length === 0) {
    levels.V1 = contract.skipped ? 'NOT RUN' : 'PASS';
  } else if (levels.V0 === 'PASS') {
    levels.V1 = 'FAIL';
  }
  // P8-3：V3/V4 只能由 adapter 校验过的外部证据置为 EXECUTED（签名/哈希/pin + subject 绑定）。
  const draftHash = (() => { try { return canonicalHash(draft); } catch { return null; } })();
  const spaceHash = typeof compiled?.identity?.spaceHash === 'string' ? compiled.identity.spaceHash : null;
  const records = executionEvidence === null || executionEvidence === undefined ? [] : (Array.isArray(executionEvidence) ? executionEvidence : [executionEvidence]);
  const trust = isPlainObject(evidenceTrust) ? evidenceTrust : null;
  const evidenceDiagnostics = [];
  const accepted = [];
  if (records.length && !trust) {
    evidenceDiagnostics.push(issue('DRAFT_EXECUTION_EVIDENCE_UNADAPTERIZED', '/evidenceTrust', "Execution evidence was supplied without evidenceTrust (trustedSources/keys/acceptedEvidenceHashes); it cannot be trusted."));
  }
  for (const record of records) {
    if (!isPlainObject(record) || record.schema !== VERIFICATION_EVIDENCE_SCHEMA) {
      evidenceDiagnostics.push(issue('DRAFT_EXECUTION_EVIDENCE_UNTRUSTED', '/executionEvidence', "Bare objects or execution evidence without " + VERIFICATION_EVIDENCE_SCHEMA + " provenance cannot be trusted; self-reported V3/V4 EXECUTED is prohibited."));
      continue;
    }
    if (!trust) continue;
    const verdict = verifyVerificationEvidence(record, {
      trustedSources: asArray(trust.trustedSources),
      keys: isPlainObject(trust.keys) ? trust.keys : {},
      acceptedEvidenceHashes: asArray(trust.acceptedEvidenceHashes),
      expectedDraftHash: draftHash,
      expectedSpaceHash: spaceHash,
      artifactHashes: isPlainObject(trust.artifactHashes) ? trust.artifactHashes : null,
    });
    evidenceDiagnostics.push(...verdict.diagnostics);
    if (verdict.ok) accepted.push({record, verdict});
  }
  for (const entry of accepted) {
    if (entry.verdict.levels.V3 === LEVEL_EXECUTED) levels.V3 = LEVEL_EXECUTED;
    if (entry.verdict.levels.V4 === LEVEL_EXECUTED) levels.V4 = LEVEL_EXECUTED;
  }
  // draft 自报 EXECUTED 仍不采信（只记录 reason；证据必须来自外部 adapter 记录）。
  if (levels.V3 !== LEVEL_EXECUTED && contract.evidence.V3 === LEVEL_EXECUTED) reasons.push({code: 'DRAFT_EXECUTION_EVIDENCE_UNTRUSTED', message: "The gate rejects draft self-reports of V3 EXECUTED; V3 requires adapter-validated evidence from a verifier/simulator."});
  if (levels.V4 !== LEVEL_EXECUTED && contract.evidence.V4 === LEVEL_EXECUTED) reasons.push({code: 'DRAFT_EXECUTION_EVIDENCE_UNTRUSTED', message: "The gate rejects draft self-reports of V4 EXECUTED; V4 requires adapter-validated evidence from actual Odoo execution."});
  if (records.length && !accepted.length) {
    reasons.push({code: 'DRAFT_EXECUTION_EVIDENCE_UNTRUSTED', message: "Execution evidence failed adapter validation (source/subject/signature/hash/hash pin); V3/V4 cannot be EXECUTED."});
  }

  let status = 'incomplete';
  if (levels.V0 === 'FAIL' || levels.V2 === 'FAIL') {
    status = 'rejected';
    reasons.push({code: 'DRAFT_VERIFICATION_REJECTED', message: "Deterministic gates failed (V0/V2); verified is prohibited."});
  } else if (!contract.ok) {
    status = 'unverified';
    for (const diagnostic of contract.diagnostics.filter(item => item.severity === 'error')) reasons.push({code: diagnostic.code, message: diagnostic.message});
  } else if (levels.V0 === 'PASS' && levels.V2 === 'PASS') {
    // verified 必须同时有 generated 契约（profile/bindingPolicy）与外部证据；legacy 草稿即使有证据也只到 validated。
    if (!contract.skipped && levels.V3 === LEVEL_EXECUTED && levels.V4 === LEVEL_EXECUTED) status = 'verified';
    else {
      status = 'validated';
      if (levels.V3 !== LEVEL_EXECUTED) reasons.push({code: 'DRAFT_NOT_EXECUTED_V3', message: "V3 (AISEP deterministic simulator execution) was not executed or lacks adapter-validated evidence; status is at most validated."});
      if (levels.V4 !== LEVEL_EXECUTED) reasons.push({code: 'DRAFT_NOT_EXECUTED_V4', message: "V4 (actual Odoo login/ACL/menu/report) was not executed or lacks adapter-validated evidence; status is at most validated."});
    }
  } else {
    reasons.push({code: 'DRAFT_VERIFICATION_INCOMPLETE', message: "V0/V2 results are missing; supply validateDraft/validateCompiledSpace results before evaluation."});
  }
  return {
    schema: DRAFT_VERIFICATION_SCHEMA,
    status,
    verified: status === 'verified',
    levels,
    reasons,
    binding: {
      bound: binding.bound,
      counts: binding.counts,
      unknownRefs: binding.unknownRefs,
      manifestHash: binding.manifestHash,
      odooVersion: binding.odooVersion,
    },
    contract: {
      skipped: contract.skipped,
      ok: contract.ok,
      profileId: contract.profileId,
      bindingPolicy: contract.bindingPolicy,
      required: contract.required,
      actual: contract.actual,
      evidence: contract.evidence,
      diagnostics: contract.diagnostics,
    },
    executionEvidence: {
      draftHash,
      spaceHash,
      provided: records.length,
      accepted: accepted.map(entry => ({source: entry.verdict.source, evidenceHash: entry.verdict.evidenceHash, levels: entry.verdict.levels, subject: entry.verdict.subject})),
      trust: trust ? {
        trustedSources: asArray(trust.trustedSources),
        signatureRequiredFor: Object.keys(isPlainObject(trust.keys) ? trust.keys : {}),
        acceptedEvidenceHashes: asArray(trust.acceptedEvidenceHashes),
      } : null,
      diagnostics: evidenceDiagnostics,
    },
    diagnostics: contract.diagnostics,
  };
}
