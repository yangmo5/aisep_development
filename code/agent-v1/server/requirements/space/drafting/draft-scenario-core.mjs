// space/drafting/draft-scenario-core.mjs — DSL-P0（task-58）：Scenario 结构核 / 复述一致性（M8 代理）。
//
// 背景：P5 gap plan P0-1——D3=0.089 是 G 最大损失项（0.6*M8 + 0.4*M3exact）；同一 case 的多种 NL
// 说法生成出的 draft 结构漂移（M8 pair 均值 role 0.106/query 0.169/act 0.208）。本模块提供：
//   - 确定性「结构核」抽取：entities/actions/roles/queries/states + 结构化 config 轴；
//     角色维度复用 ROLE_ID_ALIASES 的业务角色归一（与 P0-3 共用词表）；
//   - 跨变体结构一致性（Jaccard，按四维 + 总体），并列出差异项——供生成侧诊断/repair 使用；
//   - 结构覆盖 gate：profile 要求角色/需要读取或 ACL 的 case 必须有 query；**不伪造**，只报诊断。
//
// 边界：本模块只算结构指标，不改实验侧 M8 判定口径/阈值（口径变更是预注册的 P2-2），
// 不读 held-out，不联网，不引入 Odoo 事实。
import {canonicalHash} from '../../identity.mjs';
import {ROLE_ID_ALIASES} from './draft-binding-injector.mjs';
import {
  GENERAL_PROFILE_ID,
  aclDomainForProfile,
  isKnownProfileId,
  profileManifestFacts,
  resolveProfile,
} from '../templates/odoo-profiles.mjs';

export const SCENARIO_STRUCTURE_SCHEMA = 'aisep-scenario-structure/1';
export const SCENARIO_STRUCTURE_COMPARISON_SCHEMA = 'aisep-scenario-structure-comparison/1';

const asArray = value => (Array.isArray(value) ? value : []);
const text = value => (typeof value === 'string' ? value : '');
const GENERIC_TOKENS = new Set(['action', 'entity', 'role', 'query', 'field', 'input', 'list', 'record', 'state', 'main', 'line', 'item', 'the', 'a']);
const compareIds = (left, right) => (left < right ? -1 : left > right ? 1 : 0);

function normToken(value) {
  return text(value).toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, ' ').trim();
}

/** concept token 归一：英文按非字母数字切词（去通用词）；中文整段作为 token。 */
function conceptTokens(value) {
  const normalized = normToken(value);
  if (!normalized.length) return [];
  const tokens = [];
  for (const part of normalized.split(/\s+/u)) {
    for (const piece of part.split(/[._:/-]+/u)) {
      if (!piece.length || GENERIC_TOKENS.has(piece)) continue;
      tokens.push(piece);
    }
  }
  return tokens;
}

function roleCanonicalTokens(role) {
  const value = [text(role?.id), text(role?.name)].join(' ').toLowerCase();
  for (const [roleId, aliases] of Object.entries(ROLE_ID_ALIASES)) {
    const candidates = [roleId, ...asArray(aliases)].map(normToken);
    if (candidates.some(candidate => candidate && (value.includes(candidate) || normToken(value) === candidate))) return [roleId.replace(/^role\./, '')];
  }
  return conceptTokens(role?.id);
}

function fieldTokens(fieldId) {
  return conceptTokens(fieldId);
}

function uniqueSorted(values) {
  return [...new Set(values.filter(token => typeof token === 'string' && token.length))].sort(compareIds);
}

/** 抽取一份 draft 的确定性结构核（不含来源文本/验收文本，避免把 NL 措辞当结构）。 */
export function extractStructuralCore(draft) {
  const entities = uniqueSorted(asArray(draft?.entities).flatMap(entity => [...conceptTokens(entity?.id), ...conceptTokens(entity?.name)]));
  const actions = uniqueSorted(asArray(draft?.actions).flatMap(action => conceptTokens(action?.id)));
  const roles = uniqueSorted(asArray(draft?.roles).flatMap(role => roleCanonicalTokens(role)));
  const queries = uniqueSorted(asArray(draft?.queries).flatMap(query => conceptTokens(query?.id)));
  const states = uniqueSorted(asArray(draft?.entities).flatMap(entity => asArray(entity?.fields).flatMap(field => fieldTokens(field?.id))));
  const configAxes = uniqueSorted([
    ...asArray(draft?.configConditions).map(condition => condition?.axisId),
    ...asArray(draft?.policyFacts).map(fact => fact?.axisId),
    ...asArray(draft?.invariants).map(invariant => invariant?.axisId),
  ]);
  const core = {
    schema: SCENARIO_STRUCTURE_SCHEMA,
    dslVersion: typeof draft?.dslVersion === 'string' ? draft.dslVersion : 'aisep-dsl/1',
    dimensions: {entities, actions, roles, queries, states, configAxes},
    counts: {
      entities: asArray(draft?.entities).length,
      actions: asArray(draft?.actions).length,
      roles: asArray(draft?.roles).length,
      queries: asArray(draft?.queries).length,
      fields: states.length,
      configConditions: asArray(draft?.configConditions).length,
    },
    hash: null,
  };
  core.hash = canonicalHash(core);
  return core;
}

function jaccard(left, right) {
  const a = new Set(left);
  const b = new Set(right);
  if (!a.size && !b.size) return 1;
  let intersection = 0;
  for (const token of a) if (b.has(token)) intersection += 1;
  return intersection / (a.size + b.size - intersection);
}

const COMPARED_DIMENSIONS = Object.freeze(['entities', 'actions', 'roles', 'queries']);

/**
 * 跨变体结构一致性（M8 代理）：同一 case 的多个 draft 应按四维结构核保持一致。
 * 返回每维 Jaccard 均值 + 总体一致性（四维均值），以及逐对差异 token（供 repair 定位）。
 */
export function compareStructuralCores(cores) {
  const list = asArray(cores).filter(core => core && core.schema === SCENARIO_STRUCTURE_SCHEMA);
  const dimensions = Object.fromEntries(COMPARED_DIMENSIONS.map(dimension => [dimension, 1]));
  const pairs = [];
  for (let leftIndex = 0; leftIndex < list.length; leftIndex += 1) {
    for (let rightIndex = leftIndex + 1; rightIndex < list.length; rightIndex += 1) {
      const pair = {leftIndex, rightIndex, dimensions: {}, missing: {}};
      for (const dimension of COMPARED_DIMENSIONS) {
        const leftTokens = list[leftIndex].dimensions[dimension];
        const rightTokens = list[rightIndex].dimensions[dimension];
        pair.dimensions[dimension] = jaccard(leftTokens, rightTokens);
        pair.missing[dimension] = {
          onlyLeft: leftTokens.filter(token => !rightTokens.includes(token)),
          onlyRight: rightTokens.filter(token => !leftTokens.includes(token)),
        };
      }
      pairs.push(pair);
    }
  }
  for (const dimension of COMPARED_DIMENSIONS) {
    const values = pairs.map(pair => pair.dimensions[dimension]);
    dimensions[dimension] = values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 1;
  }
  const structureConsistency = COMPARED_DIMENSIONS.reduce((sum, dimension) => sum + dimensions[dimension], 0) / COMPARED_DIMENSIONS.length;
  return {
    schema: SCENARIO_STRUCTURE_COMPARISON_SCHEMA,
    variants: list.length,
    dimensions,
    structureConsistency,
    pairs,
    hashes: list.map(core => core.hash),
  };
}

/** 便捷入口：直接比较多份 draft。 */
export function compareDraftStructures(drafts) {
  return compareStructuralCores(asArray(drafts).map(draft => extractStructuralCore(draft)));
}

/**
 * 结构覆盖 gate（生成侧诊断，不伪造）：
 * - profile 有 boundRoles 事实而 draft 无角色 => DRAFT_STRUCTURE_ROLE_COVERAGE_GAP；
 * - 需要读取/ACL（draft 有 recordRules，或 profile 有 ACL 域事实）而 draft 无 query => DRAFT_STRUCTURE_QUERY_COVERAGE_GAP。
 */
export function structureCoverageGaps(draft, {profileId = null} = {}) {
  const diagnostics = [];
  const roles = asArray(draft?.roles);
  const queries = asArray(draft?.queries);
  const recordRuleCount = roles.reduce((sum, role) => sum + asArray(role?.recordRules).length, 0);
  let profileFacts = null;
  let profileError = null;
  if (typeof profileId === 'string' && profileId.length) {
    if (!isKnownProfileId(profileId)) profileError = {code: 'DRAFT_GENERATION_PROFILE_UNKNOWN', path: '/generation/profileId', message: 'unknown profile ' + profileId};
    else if (profileId !== GENERAL_PROFILE_ID) profileFacts = profileManifestFacts(resolveProfile(profileId));
  }
  if (profileError) diagnostics.push(profileError);
  const requiresRoles = Boolean(profileFacts && asArray(profileFacts.boundRoles).length > 0);
  if (requiresRoles && roles.length === 0) {
    diagnostics.push({code: 'DRAFT_STRUCTURE_ROLE_COVERAGE_GAP', path: '/roles', message: 'profile ' + profileId + ' has business-role facts in its pinned manifest, but the draft declares no roles (the structural core lacks a role dimension).'});
  }
  const aclDomain = profileFacts ? aclDomainForProfile(profileId) : null;
  const requiresQuery = recordRuleCount > 0 || Boolean(aclDomain);
  if (requiresQuery && queries.length === 0) {
    diagnostics.push({code: 'DRAFT_STRUCTURE_QUERY_COVERAGE_GAP', path: '/queries', message: 'Read/ACL evidence is required (' + (recordRuleCount > 0 ? 'recordRules=' + recordRuleCount : 'profile ACL domain=' + aclDomain) + '), but the draft declares no query (the structural core lacks a query dimension).'});
  }
  return {
    schema: SCENARIO_STRUCTURE_SCHEMA,
    ok: diagnostics.length === 0,
    profileId: profileId ?? null,
    diagnostics,
    coverage: {
      roles: roles.length,
      queries: queries.length,
      recordRules: recordRuleCount,
      requiresRoles,
      requiresQuery,
    },
  };
}
