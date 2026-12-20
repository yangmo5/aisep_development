// space/hci/conversation-sources.mjs — T1：对话来源包（用户消息 / 用户材料 / 固定知识）与服务端权威装配。
//
// 设计边界（对应方案 §5.3）：
// - 来源包是**独立对象**，不与旧 `draft.sources` 封闭结构混用；旧 schema 仍只接受 {id,kind,text}。
// - 用户消息 / 用户材料的正文必须仍是真实用户输入，逐字校验不放宽；固定知识只允许与本次
//   服务端登记的对应 source id 的固定正文完全一致（未知或被模型改写的引用拒绝）。
// - 来源包按内容寻址写入服务端存储 `<spaceDir>/source-bundles/<hash>.json`，一份内容一个不可变
//   hash；安装复验读取同一快照，不在安装时重新检索，也不接受客户端替换正文。
// - 本模块是纯函数 + 原子落盘；不联网、不调用模型、不写浏览器。
import fs from 'node:fs';
import path from 'node:path';

import {writeJsonAtomic} from '../../../store.mjs';
import {canonicalHash} from '../../identity.mjs';
import {spaceDir} from '../space-store.mjs';
import {readImageEvidence} from './image-evidence.mjs';
import {parseKnowledgeSelection, verifiedKnowledgeMaterial} from './knowledge-selection-material.mjs';
import {
  ACL_MATRIX_VERSION,
  GENERAL_PROFILE_ID,
  PROFILE_VERSION,
  aclDomainForProfile,
  aclFactFor,
  profileBusinessRoleIds,
  profileManifestFacts,
  resolveProfile,
} from '../templates/odoo-profiles.mjs';

export const SOURCE_BUNDLE_SCHEMA = 'aisep-conversation-source-bundle/1';
export const SOURCE_BUNDLE_VERSION = 'source-bundle/1';
/** draft.sources 的现有上限（draft-schema.mjs）与单条正文上限。 */
export const DRAFT_SOURCE_MAX = 8;
export const SOURCE_TEXT_MAX = 20000;

const safeIdPattern = /^[a-zA-Z][a-zA-Z0-9._:-]{0,127}$/;
const hashPattern = /^[a-f0-9]{64}$/;

function fail(code, message, extra = {}) {
  return Object.assign(new Error(message), {status: 400, code, ...extra});
}

function text(value, max) {
  return typeof value === 'string' ? value.slice(0, max) : '';
}

/** 内容寻址 hash：覆盖除 hash 自身外的全部内容。 */
export function sourceBundleHash(content) {
  const {hash, ...rest} = content ?? {};
  return canonicalHash({schema: SOURCE_BUNDLE_SCHEMA, version: SOURCE_BUNDLE_VERSION, ...rest});
}

/**
 * 确定性生成某 profile 的固定参考知识条目。只使用 pinned manifest 中的真实事实；
 * 这是“参考来源”，不是用户原话，也不是 live Odoo 查询结果。
 * @param {string|null} profileId
 * @param {{caseLabel?:string|null, deploymentAssumptions?:string[]|null}} [caseInfo]
 * @returns {Array<{id:string,version:string,hash:string,title:string,text:string,applicability:object}>}
 */
export function buildCaseKnowledge(profileId, caseInfo = {}) {
  if (typeof profileId !== 'string' || !profileId.length || profileId === GENERAL_PROFILE_ID) return [];
  const profile = resolveProfile(profileId);
  let facts;
  try {
    facts = profileManifestFacts(profile.profileId);
  } catch {
    return [];
  }
  const label = text(caseInfo.caseLabel, 120) || ('Odoo ' + (profile.app?.label ?? profile.profileId));
  const assumptions = Array.isArray(caseInfo.deploymentAssumptions)
    ? caseInfo.deploymentAssumptions.map(item => text(item, 40)).filter(Boolean).slice(0, 6) : [];
  const models = facts.boundModels.map(item => item.odooModel).join(", ") || "(none)";
  const roles = facts.boundRoles.map(item => item.roleId + '→' + item.odooGroups.join('+')).join("; ") || "(none)";
  const unboundRoles = facts.unboundRoles.map(item => item.roleId).join(", ") || "(none)";
  const modelsText = "Reference Odoo app: " + (profile.app?.label ?? profile.profileId)
    + ". Reference version: odooVersion=" + facts.manifest.odooVersion + ", database=" + facts.manifest.database
    + ", pinned manifestHash=" + facts.manifest.manifestHash + ". Included reference models: " + models
    + ". Models that are not included or bound are outside this reference; do not invent xmlids from it. "
    + (caseInfo.caseLabel ? "Case label: " + label + ". " : '');
  const rolesText = "Reference roles and Odoo groups (fixed read-only facts): " + roles + ". Business roles without bound Odoo groups: " + unboundRoles
    + ". Role relationships do not imply identical permissions. Record scope rules require an explicit user policy and must not be marked verified automatically from this reference.";
  const domain = aclDomainForProfile(profile.profileId);
  const aclLines = [];
  if (domain) {
    for (const roleId of profileBusinessRoleIds(profile.profileId)) {
      const fact = aclFactFor(domain, roleId);
      if (!fact) continue;
      aclLines.push(roleId + " in " + domain + ": read=" + String(fact.read) + ", create=" + String(fact.create ?? 'unknown')
        + ", write=" + String(fact.write ?? 'unknown') + ", delete=" + String(fact.delete ?? 'unknown'));
    }
  }
  const aclText = "ACL fact matrix (" + ACL_MATRIX_VERSION + ", fixed read-only facts, no live execution): "
    + (aclLines.length ? aclLines.join("; ") : "This profile has no mapped ACL fact domain (fail-closed; no inference)")
    + ". This reference provides candidate defaults and constraint suggestions only; it does not grant access.";
  const assumptionText = assumptions.length
    ? "Proposed demo configuration (record explicitly in the UI; do not attribute it to the user verbatim): " + assumptions.join(", ") + ". "
    : '';
  const entries = [
    {id: 'knowledge.odoo.models', version: PROFILE_VERSION, title: "Odoo reference models and version", text: modelsText},
    {id: 'knowledge.odoo.roles', version: PROFILE_VERSION, title: "Odoo reference roles and groups", text: rolesText},
    {id: 'knowledge.odoo.acl', version: ACL_MATRIX_VERSION, title: "Odoo ACL fixed-fact reference", text: aclText},
  ];
  if (assumptionText) entries.push({
    id: 'knowledge.case.deployment', version: SOURCE_BUNDLE_VERSION, title: "Proposed case demo configuration", text: assumptionText,
  });
  return entries.map(entry => ({
    ...entry,
    hash: canonicalHash({id: entry.id, version: entry.version, title: entry.title, text: entry.text}),
    applicability: {
      profileId: profile.profileId,
      profileVersion: PROFILE_VERSION,
      manifestSchema: facts.manifest.schema,
      manifestHash: facts.manifest.manifestHash,
      odooVersion: facts.manifest.odooVersion,
      database: facts.manifest.database,
      ...(entry.id === 'knowledge.case.deployment' ? {deploymentAssumptions: assumptions} : {}),
    },
  }));
}

function normalizeUserMessages(list) {
  const out = [];
  for (const item of Array.isArray(list) ? list : []) {
    if (!item || typeof item.id !== 'string' || !safeIdPattern.test(item.id) || typeof item.text !== 'string') {
      throw fail('SOURCE_BUNDLE_INVALID', "A user message source requires a valid ID and text.");
    }
    if (!item.text.trim()) continue;
    out.push({id: item.id, text: item.text});
  }
  return out;
}

/** Bind exact separately admitted fragments of one server-known user message in their native order. */
export function normalizeSourceFragmentGroups(groups, messages) {
  if (!Array.isArray(groups)) throw fail('SOURCE_BUNDLE_INVALID', 'Source fragment groups must be ordered arrays of exact user message IDs.');
  const positions = new Map(messages.map((message, index) => [message.id, index]));
  const used = new Set();
  return groups.map(group => {
    if (!Array.isArray(group) || group.length < 2 || group.some((id, index) => !positions.has(id)
      || used.has(id) || index > 0 && positions.get(id) !== positions.get(group[index - 1]) + 1)) {
      throw fail('SOURCE_BUNDLE_INVALID', 'A fragment group must reference distinct contiguous user messages in their original order.');
    }
    group.forEach(id => used.add(id));
    return [...group];
  });
}

function isKnowledgeMaterial(item) {
  if (!Object.hasOwn(item, 'knowledgeSelection') && !Object.hasOwn(item, 'readEvidence')) return false;
  try {
    parseKnowledgeSelection(item.knowledgeSelection);
    if (verifiedKnowledgeMaterial(item)) return true;
  } catch {}
  throw fail('SOURCE_BUNDLE_KNOWLEDGE_INVALID', 'A Knowledge material requires its exact server-verified selection and read evidence.');
}

function normalizeUserMaterials(list) {
  const out = [];
  for (const item of Array.isArray(list) ? list : []) {
    if (!item || typeof item.id !== 'string' || !safeIdPattern.test(item.id) || typeof item.text !== 'string') {
      throw fail('SOURCE_BUNDLE_INVALID', "A user material source requires a valid ID and text.");
    }
    const knowledge = isKnowledgeMaterial(item);
    if (!item.text.trim()) continue;
    out.push({id: item.id, name: text(item.name, 180) || item.id, text: item.text,
      ...(knowledge ? {knowledgeSelection: structuredClone(item.knowledgeSelection), readEvidence: structuredClone(item.readEvidence)} : {})});
  }
  return out;
}

export function normalizeConversationKnowledge(list) {
  const out = [];
  for (const item of Array.isArray(list) ? list : []) {
    if (!item || typeof item.id !== 'string' || !safeIdPattern.test(item.id) || typeof item.text !== 'string') {
      throw fail('SOURCE_BUNDLE_INVALID', "A knowledge source requires a valid ID and text.");
    }
    const body = item.text;
    if (!body.trim()) continue;
    out.push({
      id: item.id,
      version: text(item.version, 80) || SOURCE_BUNDLE_VERSION,
      hash: hashPattern.test(item.hash ?? '') ? item.hash : canonicalHash({id: item.id, text: body}),
      title: text(item.title, 180) || item.id,
      text: body,
      applicability: item.applicability && typeof item.applicability === 'object' ? {...item.applicability} : {},
    });
  }
  return out;
}

/**
 * 构造并冻结一次对话回合的来源包。调用方给出**服务端已知**的用户消息 / 材料 / 知识；
 * 本函数不读取客户端任意结构，也不接受客户端声称的 hash。
 * @returns {{schema:string, version:string, projectId:string, requestId:string,
 *   userMessages:Array, userMaterials:Array, knowledge:Array, profile:object|null, hash:string}}
 */
export function buildConversationSourceBundle({projectId, requestId, userMessages, userMaterials, knowledge, profile, imageEvidence = [], sourceFragmentGroups = []} = {}) {
  if (typeof requestId !== 'string' || !safeIdPattern.test(requestId)) {
    throw fail('SOURCE_BUNDLE_INVALID', "The source bundle requires a valid request ID.");
  }
  let profileRef = null;
  if (profile && typeof profile === 'object' && typeof profile.id === 'string' && profile.id.length) {
    if (profile.id !== GENERAL_PROFILE_ID) {
      const resolved = resolveProfile(profile.id);
      const facts = profileManifestFacts(resolved.profileId);
      profileRef = {
        id: resolved.profileId,
        version: text(profile.version, 80) || PROFILE_VERSION,
        manifestSchema: facts.manifest.schema,
        manifestHash: facts.manifest.manifestHash,
        odooVersion: facts.manifest.odooVersion,
        database: facts.manifest.database,
        caseId: typeof profile.caseId === 'string' ? text(profile.caseId, 80) : null,
        label: typeof profile.label === 'string' ? text(profile.label, 120) : null,
      };
    }
  }
  const content = {
    projectId: typeof projectId === 'string' ? projectId : '',
    requestId,
    userMessages: normalizeUserMessages(userMessages),
    userMaterials: normalizeUserMaterials(userMaterials),
    knowledge: normalizeConversationKnowledge(knowledge),
    profile: profileRef,
    ...(imageEvidence.length ? {imageEvidence:structuredClone(imageEvidence)} : {}),
  };
  if (!content.userMessages.length && !content.userMaterials.length) {
    throw fail('SOURCE_BUNDLE_INVALID', "The source bundle requires at least one user message or user material.");
  }
  const groups = normalizeSourceFragmentGroups(sourceFragmentGroups, content.userMessages);
  if (groups.length) content.sourceFragmentGroups = groups;
  const bundle = {schema: SOURCE_BUNDLE_SCHEMA, version: SOURCE_BUNDLE_VERSION, ...content};
  return {...bundle, hash: sourceBundleHash(bundle)};
}

/** 来源包内所有可进入 draft.sources 的候选（id/kind/text）。 */
export function bundleSourceCandidates(bundle) {
  const out = [];
  for (const item of Array.isArray(bundle?.userMessages) ? bundle.userMessages : []) out.push({id: item.id, kind: 'user_stated', text: item.text});
  for (const item of Array.isArray(bundle?.userMaterials) ? bundle.userMaterials : []) out.push({id: item.id, kind: isKnowledgeMaterial(item) ? 'knowledge' : 'imported', text: item.text});
  for (const item of Array.isArray(bundle?.knowledge) ? bundle.knowledge : []) out.push({id: item.id, kind: 'knowledge', text: item.text});
  return out;
}

function draftSourceError(code, message, path, details) {
  return fail(code, message, {diagnostics: [{code, message, path, ...details}]});
}

/** 旧 draft.sources 不能表示时停止起草，冻结快照仍完整保留。 */
function sourcesForDraft(bundle) {
  const sources = bundleSourceCandidates(bundle);
  const ids = new Set();
  const texts = new Map();
  for (const [index, source] of sources.entries()) {
    const sourcePath = `/sources/${index}`;
    if (source.text.length > SOURCE_TEXT_MAX) {
      throw draftSourceError('SOURCE_BUNDLE_TEXT_TOO_LONG',
        `Source ${source.id} has ${source.text.length} characters. Split the message or material into sources of at most ${SOURCE_TEXT_MAX} characters and submit again.`,
        `${sourcePath}/text`, {objectId: source.id, length: source.text.length, limit: SOURCE_TEXT_MAX});
    }
    if (ids.has(source.id)) {
      throw draftSourceError('SOURCE_BUNDLE_DUPLICATE_ID', `Source ID ${source.id} appears more than once and cannot be assembled.`,
        `${sourcePath}/id`, {objectId: source.id});
    }
    if (texts.has(source.text)) {
      const duplicateOf = texts.get(source.text);
      throw draftSourceError('SOURCE_BUNDLE_DUPLICATE_TEXT',
        `Sources ${source.id} and ${duplicateOf} have identical text. Remove the repeated source and submit again.`,
        `${sourcePath}/text`, {objectId: source.id, duplicateOf});
    }
    ids.add(source.id);
    texts.set(source.text, source.id);
  }
  if (sources.length > DRAFT_SOURCE_MAX) {
    throw draftSourceError('SOURCE_BUNDLE_TOO_MANY',
      `The draft accepts up to ${DRAFT_SOURCE_MAX} sources, but this request has ${sources.length}. Submit the materials separately.`,
      '/sources', {count: sources.length, limit: DRAFT_SOURCE_MAX, sourceIds: sources.map(source => source.id)});
  }
  return sources;
}

/** User messages define the requirement clauses; attached references retain their own exact sources. */
export function conversationDraftText(bundle) {
  const messages=(Array.isArray(bundle?.userMessages)?bundle.userMessages:[]).map(item=>item.text).filter(text=>typeof text==='string'&&text.trim());
  const materials=(Array.isArray(bundle?.userMaterials)?bundle.userMaterials:[]).filter(item=>!isKnowledgeMaterial(item)).map(item=>item.text).filter(text=>typeof text==='string'&&text.trim());
  return (messages.length?messages:materials).join('\n');
}

/** User statements stay verbatim. Imported material and knowledge use their exact server-frozen snapshot. */
export function assembleDraftSources({bundle, inputText} = {}) {
  const sources = sourcesForDraft(bundle);
  const verbatim = typeof inputText === 'string' ? inputText : '';
  for (const source of sources) {
    if (!['knowledge','imported'].includes(source.kind) && !verbatim.includes(source.text)) {
      throw fail('SOURCE_BUNDLE_UNVERBATIM', `User source ${source.id} is not a verbatim excerpt from this turn; assembly is rejected.`);
    }
  }
  return sources;
}

/** 使用与草稿装配相同的 id、kind、text 复验固定来源。 */
export function trustedSourceMap(bundle) {
  return new Map(sourcesForDraft(bundle).map(({id, kind, text}) => [id, {kind, text}]));
}

function bundleFile(projectDir, hash) {
  return path.join(spaceDir(projectDir), 'source-bundles', `${hash}.json`);
}

function requireBundleIdentity(bundle, {expectedProjectId, expectedRequestId} = {}) {
  if ((expectedProjectId != null && bundle.projectId !== expectedProjectId) ||
      (expectedRequestId != null && bundle.requestId !== expectedRequestId)) {
    throw fail('SOURCE_BUNDLE_IDENTITY_MISMATCH', 'The source bundle does not belong to the current project or request.', {hash: bundle.hash});
  }
}

export function hasValidSourceBundleAddress(bundle) {
  return bundle?.schema === SOURCE_BUNDLE_SCHEMA && bundle.version === SOURCE_BUNDLE_VERSION &&
    hashPattern.test(bundle.hash ?? '') && sourceBundleHash(bundle) === bundle.hash;
}

/** 内容寻址落盘；同内容重复写是幂等的。 */
export function writeSourceBundle(projectDir, bundle, expectedIdentity) {
  if (bundle?.schema !== SOURCE_BUNDLE_SCHEMA || !hashPattern.test(bundle.hash ?? '')) {
    throw fail('SOURCE_BUNDLE_INVALID', "The source bundle has no valid hash; persistence is rejected.");
  }
  if (!hasValidSourceBundleAddress(bundle)) {
    throw fail('SOURCE_BUNDLE_HASH_MISMATCH', "The source bundle content does not match its hash; persistence is rejected.");
  }
  requireBundleIdentity(bundle, expectedIdentity);
  const file = bundleFile(projectDir, bundle.hash);
  if (fs.existsSync(file)) readSourceBundle(projectDir, bundle.hash, expectedIdentity);
  else writeJsonAtomic(file, bundle);
  return {hash: bundle.hash, file};
}

/** 按 hash 读取冻结快照；丢失或 hash 不符一律拒绝。 */
export function readSourceBundle(projectDir, hash, expectedIdentity) {
  if (typeof hash !== 'string' || !hashPattern.test(hash)) {
    throw fail('SOURCE_BUNDLE_INVALID', "The source bundle reference hash is invalid.");
  }
  const file = bundleFile(projectDir, hash);
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') throw fail('SOURCE_BUNDLE_MISSING', "The source bundle snapshot is missing and cannot be revalidated.", {hash});
    throw error;
  }
  if (parsed?.hash !== hash || !hasValidSourceBundleAddress(parsed)) {
    throw fail('SOURCE_BUNDLE_HASH_MISMATCH', "The source bundle snapshot does not match the reference hash.", {hash});
  }
  requireBundleIdentity(parsed, expectedIdentity);
  for (const image of parsed.imageEvidence ?? []) readImageEvidence(projectDir, image.evidenceHash);
  return parsed;
}

/** 给 UI / 公共响应的安全摘要：不含内部 normContext、密钥或工作台内部结构。 */
export function publicSourceSummary(bundle) {
  if (!bundle || typeof bundle !== 'object') return null;
  return {
    schema: bundle.schema,
    hash: bundle.hash ?? null,
    profile: bundle.profile ?? null,
    ...(bundle.imageEvidence?.length ? {imageEvidence:structuredClone(bundle.imageEvidence)} : {}),
    userMessages: (bundle.userMessages ?? []).map(item => ({id: item.id, text: item.text})),
    userMaterials: (bundle.userMaterials ?? []).map(item => ({id: item.id, name: item.name})),
    knowledge: (bundle.knowledge ?? []).map(item => ({
      id: item.id, version: item.version, hash: item.hash, title: item.title,
      applicability: item.applicability ?? {},
    })),
  };
}
