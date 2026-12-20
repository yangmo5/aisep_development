// space/drafting/draft-generation-finalize.mjs — DSL-3（task-49）：生成管线接 DSL 契约。
//
// 背景：task-48 定义了 generated 绑定契约（dslVersion/generation）与 verified 门禁
// （evaluateDraftVerification）；task-47 把 V3 recordRules 扩到 create/update/delete（授权判定）。
// 但生成管线此前输出无 dslVersion/generation 的 legacy draft、绑定/ACL 由实验脚本后处理，
// 且把「schema/compile/gate 通过」口头写成接近 verified。本模块把最终化步骤收进产品层：
//
//   1) binding：injectProfileBindings（pinned manifest 真实事实；未知/无映射省略）；
//   2) ACL：injectProfileAcl（read/create/update 可用范围；delete 在 v4.1 schema 无法派生，fail-closed 记录）；
//   3) 契约：写 dslVersion='aisep-dsl/2' + generation{schema,profileId,bindingPolicy,bindingSource,evidence}；
//   4) 校验：validateGenerationContract 给出契约诊断（缺失绑定 ⇒ 调用方只能 status=unverified）；
//   5) 验证：verifyGeneratedDraft 委托 evaluateDraftVerification —— V3/V4 无外部执行证据时最多
//      status='validated'，绝不把 validated 写成 verified。
//
// 不联网、不读 live Odoo、不读 held-out；所有事实来自 pinned manifest / profile registry。
import {
  DSL_SEMANTICS_VERSION,
  DRAFT_GENERATION_SCHEMA,
  evaluateDraftVerification,
  validateGenerationContract,
} from './draft-contract.mjs';
import {injectProfileBindings, summarizeDraftBindings} from './draft-binding-injector.mjs';
import {injectProfileAcl, summarizeDraftAcl} from './draft-acl-injector.mjs';
import {canonicalizeDraftRoles, summarizeDraftRoles} from './draft-role-canon.mjs';
import {CONFIG_AXIS_IDS, isConfigAxisId, normalizeConfigConditions, summarizeConfigCoverage} from './draft-config.mjs';
import {companyScopeOverlaps} from './draft-profile-record-scopes.mjs';
import {extractStructuralCore, structureCoverageGaps} from './draft-scenario-core.mjs';
import {CONFIG_AXES, GENERAL_PROFILE_ID, profileManifestFacts, resolveProfile} from '../templates/odoo-profiles.mjs';

export const GENERATION_FINALIZE_VERSION = 'draft-generation-finalize/1';

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const asArray = value => (Array.isArray(value) ? value : []);
const text = value => (typeof value === 'string' ? value : '');

// P0B（task-59）：profile.configAxes + 业务原话关键词 → 结构化 configConditions（只声明需求配置维度，
// 不伪造 Odoo company/ACL 事实、不声称已执行）。关键词来自公开 profile 轴 label + 常见业务术语。
const AXIS_KEYWORDS = Object.freeze({
  'cfg.multi_company': Object.freeze(['多公司', '公司范围', 'company']),
  'cfg.multi_warehouse': Object.freeze(['多仓', '仓库', 'warehouse']),
  'cfg.tax': Object.freeze(['税', 'tax']),
  'cfg.negative_stock': Object.freeze(['负库存', '缺货', 'negative stock']),
  'cfg.invoice_policy': Object.freeze(['开票', 'invoice']),
  'cfg.lot_tracking': Object.freeze(['批次', '批号', 'lot tracking', 'lot']),
  'cfg.tool_import_export': Object.freeze(['导入', '导出', '报表', 'import', 'export']),
  'cfg.acl_scope': Object.freeze(['权限', '记录范围', 'acl', 'own', 'record rule']),
});

function deriveConfigConditions(draft, profile, canonicalNarrative) {
  const existing = asArray(draft.configConditions).filter(condition => isPlainObject(condition) && isConfigAxisId(condition.axisId));
  const existingAxes = new Set(existing.map(condition => condition.axisId));
  const inputText = text(draft.inputText).toLowerCase();
  const sources = asArray(draft.sources).filter(source => isPlainObject(source) && typeof source.id === 'string');
  const derived = [];
  for (const axisId of asArray(profile.configAxes).filter(isConfigAxisId)) {
    if (existingAxes.has(axisId)) continue;
    const keywords = AXIS_KEYWORDS[axisId] ?? [];
    if (!keywords.some(keyword => inputText.includes(String(keyword).toLowerCase()))) continue;
    const matchedSources = sources.filter(source => typeof source.text === 'string' && keywords.some(keyword => source.text.toLowerCase().includes(String(keyword).toLowerCase()))).map(source => source.id);
    const sourceIds = matchedSources.length ? matchedSources.slice(0, 4) : (sources.length ? [sources[0].id] : []);
    derived.push({
      id: 'config.' + axisId.replace(/^cfg\./, ''),
      axisId,
      enabled: true,
      ...(sourceIds.length ? {sourceIds} : {}),
      note: canonicalNarrative ? 'Derived from a profile configuration axis and matching source text. Odoo execution is unverified.' : "Deterministically derived from profile.configAxes and original business keywords (requirements configuration declaration; no claim of Odoo execution).",
    });
  }
  const merged = [...existing, ...derived];
  return {conditions: merged.length ? normalizeConfigConditions(merged) : [], derivedCount: derived.length};
}

/**
 * 把一份模型生成的 draft 最终化为「契约合规」的 generated draft（纯函数、确定性、不修改入参）。
 * 注意：本函数只做确定性投影与契约字段写入；**不做** validateDraft/compile/gate（调用方必须做，
 * 因为 binding/ACL 注入后需要重验证）。契约不满足时也返回 draft + contract 诊断（status 由调用方判 unverified）。
 *
 * @param {object} draft
 * @param {{profileId:string, evidence?:{v3?:string,v4?:string}, preserveBindingSource?:boolean}} options
 * @returns {{schema:string, profileId:string, draft:object, dslVersion:string, generation:object,
 *   binding:object, acl:object, applied:object, skipped:Array, contract:object}}
 */
export function finalizeGeneratedDraft(draft, {profileId, evidence = null, preserveBindingSource = true, canonicalNarrative = false} = {}) {
  const profile = resolveProfile(profileId);
  if (!isPlainObject(draft)) throw Object.assign(new Error("DRAFT_FINALIZE_INVALID: draft must be an object."), {code: 'DRAFT_FINALIZE_INVALID'});
  const beforeBinding = summarizeDraftBindings(draft);
  const binding = injectProfileBindings(draft, {profileId: profile.profileId});
  // 先做 ACL 投影（recordRules 用别名角色也能匹配 live 事实），再做角色 canonical 回写；
  // 这样 manager O-R3 继承能看到 sales 的范围及操作声明。
  const acl = injectProfileAcl(binding.draft, {profileId: profile.profileId});
  // P0-3：角色 id canonical 回写 / required-role 覆盖 / manager 可执行组绑定（O-R3 授权面补齐）。
  const roleCanon = canonicalizeDraftRoles(acl.draft, {profileId: profile.profileId, canonicalNarrative});
  const next = roleCanon.draft;
  // P0-1/P0-2：config 结构化（可判定输入）+ 结构核/覆盖 gate。
  const config = deriveConfigConditions(next, profile, canonicalNarrative);
  if (config.conditions.length) next.configConditions = config.conditions;
  const facts = profileManifestFacts(profile);
  const bindingsInjected = binding.changed || acl.applied.roleGroups.length > 0 || roleCanon.applied.groupsBound.length > 0;
  const previouslyInjected = preserveBindingSource && draft.generation?.schema === DRAFT_GENERATION_SCHEMA
    && draft.generation.profileId === profile.profileId && draft.generation.bindingSource === 'injected';
  const bindingSource = bindingsInjected || previouslyInjected || !beforeBinding.bound ? 'injected' : 'model-declared';
  const afterBinding = summarizeDraftBindings(next);
  const afterAcl = summarizeDraftAcl(next);
  // P5-11（task-51）：profile 有 facts 但本 draft 形状**完全无可真实映射绑定**时，按契约诚实标
  // not-applicable + 理由（不得伪造绑定）。若已有部分真实绑定，则保持 required，由契约的
  // 形状相关子项（presentation/recordRules）与形状推断补齐；仍缺的会在 contract 诊断里暴露。
  const notApplicableReason = facts.bound && afterBinding.bound === false && afterAcl.recordRuleCount === 0
    ? canonicalNarrative ? `${profile.profileId} has no matching pinned entities, roles, presentation or record scopes for the declared shape.` : profile.profileId + " has no genuinely mappable entity/role/presentation/record-scope binding in this draft (no entity.odooModel / role.odooGroups / presentation.odoo / role.recordRules match); mark not-applicable under the contract without fabricating bindings."
    : null;
  const bindingPolicy = facts.bound && !notApplicableReason ? 'required' : 'not-applicable';
  next.dslVersion = DSL_SEMANTICS_VERSION;
  next.generation = {
    schema: DRAFT_GENERATION_SCHEMA,
    profileId: profile.profileId,
    bindingPolicy,
    ...(bindingPolicy === 'not-applicable'
      ? (notApplicableReason ? {bindingNotApplicableReason: notApplicableReason} : {})
      : (profile.profileId === GENERAL_PROFILE_ID ? {} : {bindingSource})),
    evidence: {
      v3: typeof evidence?.v3 === 'string' ? evidence.v3 : 'NOT EXECUTED',
      v4: typeof evidence?.v4 === 'string' ? evidence.v4 : 'NOT EXECUTED',
    },
  };
  const contract = validateGenerationContract(next);
  const roleSkips = roleCanon.applied.skipped;
  const inheritanceDiagnostics = roleSkips
    .filter(entry => entry.code === 'DRAFT_COMPOSITE_SCOPE_INHERITANCE_CONFLICT')
    .map(({code, path, objectId, message}) => ({code, path, objectId, message}));
  const compositionDiagnostics = [...companyScopeOverlaps(next), ...inheritanceDiagnostics];
  if (compositionDiagnostics.length) {
    contract.ok = false;
    contract.diagnostics.push(...compositionDiagnostics.map(diagnostic => ({severity: 'error', ...diagnostic})));
  }
  const structure = extractStructuralCore(next);
  const structureGaps = structureCoverageGaps(next, {profileId: profile.profileId});
  const roles = summarizeDraftRoles(next);
  const configCoverage = summarizeConfigCoverage(next);
  return {
    schema: GENERATION_FINALIZE_VERSION,
    profileId: profile.profileId,
    draft: next,
    dslVersion: DSL_SEMANTICS_VERSION,
    generation: next.generation,
    binding: afterBinding,
    acl: afterAcl,
    roles,
    config: {schema: 'aisep-generated-config/1', conditions: asArray(next.configConditions), derivedCount: config.derivedCount, coverage: configCoverage},
    structure: {schema: structure.schema, core: structure, gaps: {ok: structureGaps.ok, diagnostics: structureGaps.diagnostics, coverage: structureGaps.coverage}},
    applied: {
      bindingChanged: binding.changed,
      binding: binding.applied,
      roleCanonicalization: roleCanon.applied,
      roleCanonChanged: roleCanon.changed,
      aclChanged: acl.changed,
      acl: acl.applied,
    },
    skipped: [...asArray(binding.skipped).map(entry => ({stage: 'binding', ...entry})),
      ...roleSkips.map(entry => ({stage: 'role-canon', ...entry})),
      ...asArray(acl.skipped).map(entry => ({stage: 'acl', ...entry}))],
    contract,
  };
}

/**
 * generated draft 的验证状态（task-48 门禁的唯一调用口径）。
 * @param {{draft:object, validation?:object, compiled?:object, gate?:object, executionEvidence?:object}} options
 */
export function verifyGeneratedDraft({draft, validation = null, compiled = null, gate = null, executionEvidence = null} = {}) {
  return evaluateDraftVerification({draft, validation, compiled, gate, executionEvidence});
}

/** 契约/绑定/ACL 的简短报告统计（供生成报告使用）。 */
export function summarizeGeneratedDraft(finalized, verification = null) {
  const contract = finalized?.contract ?? null;
  return {
    profileId: finalized?.profileId ?? null,
    dslVersion: finalized?.dslVersion ?? null,
    bindingPolicy: finalized?.generation?.bindingPolicy ?? null,
    contractOk: contract ? contract.ok === true : null,
    contractSkipped: contract ? contract.skipped === true : null,
    contractDiagnostics: asArray(contract?.diagnostics).map(diagnostic => diagnostic.code),
    bindingCounts: finalized?.binding?.counts ?? null,
    recordRuleCount: finalized?.acl?.recordRuleCount ?? 0,
    recordRuleOperations: finalized?.acl?.operationCounts ?? {},
    verificationStatus: verification?.status ?? null,
    verified: verification?.verified === true,
    verificationReasons: asArray(verification?.reasons).map(reason => reason.code),
  };
}

