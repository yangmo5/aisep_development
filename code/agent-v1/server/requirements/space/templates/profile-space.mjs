// space/templates/profile-space.mjs — P4 通用 profile 驱动种子空间（task-31）。
//
// 设计：种子 = **profile 业务基线草稿的确定性编译产物**。buildProfileSeedDraft(profileId)
// 只由 profile registry 生成业务语义与 pinned manifest 内可绑定的 Odoo 引用，经既有
// compileDraft 管线（validateDraft → compile → gate）实例化为 `aisep-rdl-space/1`。
// 这样 profile 种子天然满足空间 schema 的全部引用/阶段/观察者约束，且与 draft 安装路径
// 使用同一语义（不是第二套手写空间）。P7S-03（task-75）起，种子草稿的业务字段/动作由
// odoo-profiles.mjs#PROFILE_DRAFT_SEMANTICS 注入（真实 Odoo 状态/动作或显式业务近似），
// 不再生成通用 done/register/complete 形状；模板工厂内跑 profile-draft-gate.mjs fail-closed。
//
// 与 sales-space.mjs 的兼容策略（P4 协议 §3.5.5）：
// - buildSalesSpaceTemplate（legacy v2 demo）与 buildSalesSpaceV41Template（opt-in v4.1）
//   **原样保留、输出逐字节不变**；本文件是新增的第三类种子，不改变 initialize 默认路径
//   （service.mjs 的 TEMPLATES/actionInitialize 不在本任务写作用域；接线留待 lead 决策）。
// - profile 种子是显式 builder（opt-in），templateId = `space.<app>.profile`。
//
// 边界：只主张 V0（schema 校验）/V1（pinned manifest 静态一致性）/V2（候选物化与投影）。
// recordRules/ACL/菜单可见性未执行（V3 NOT EXECUTED）；未做 Odoo 登录（V4 未运行）。
import {compileDraft} from '../drafting/draft-compiler.mjs';
import {validateSpace, SPACE_SCHEMA} from '../schema.mjs';
import {
  DOMAIN_PROFILES,
  GENERAL_PROFILE_ID,
  PROFILE_VERSION,
  isKnownProfileId,
  profileHonestyClaims,
  resolveProfile,
} from './odoo-profiles.mjs';
import {buildProfileSeedDraft} from './profile-drafts.mjs';

export const PROFILE_SPACE_TEMPLATE_SCHEMA = 'aisep-rdl-space-profile-template/1';
export const PROFILE_SPACE_TEMPLATE_VERSION = 'p4-profile-space-template/1';
export const PROFILE_SPACE_FIXED_NOW = '2026-11-21T00:00:00.000Z';

const fail = (code, message, extra = {}) => {
  const error = new Error(`${code}: ${message}`);
  error.code = code;
  Object.assign(error, extra);
  return error;
};

/** 模板 id：`space.<app>.profile`（sale/stock/account/project/survey/hr/contacts）。 */
export function profileSpaceTemplateId(profileOrId) {
  const profile = resolveProfile(profileOrId);
  if (profile.profileId === GENERAL_PROFILE_ID) throw fail('PROFILE_TEMPLATE_UNAVAILABLE', 'profile.general has no domain seed template; a clarification is required first', {profileId: GENERAL_PROFILE_ID});
  return 'space.' + profile.app.id + '.profile';
}

/** 7 个 profile 种子模板的注册表（供 UI/service 选择；默认 initialize 未切换）。 */
export const PROFILE_SPACE_TEMPLATES = Object.freeze(DOMAIN_PROFILES.map(profile => Object.freeze({
  templateId: 'space.' + profile.app.id + '.profile',
  profileId: profile.profileId,
  appId: profile.app.id,
  appLabel: profile.app.label,
  title: profile.app.label + '：profile 需求空间',
  description: 'P4 profile 驱动种子（' + profile.profileId + '）：按 profile 业务语义创建/状态动作/历史查询（P7S-03 真实 Odoo 状态/动作或业务近似）；Odoo 引用只来自 pinned manifest（V0/V1/V2）。',
  evidenceLevel: 'V0/V1/V2',
  allowedClaims: Object.freeze(['可安装/被接受（V0）', '引用在 pinned manifest 中存在（V1）', '候选物化与投影可读（V2）']),
  mustNotClaim: profileHonestyClaims(profile),
})));

export function profileSpaceTemplateById(templateId) {
  return PROFILE_SPACE_TEMPLATES.find(template => template.templateId === templateId) ?? null;
}

/**
 * 构建 profile 驱动的种子空间（确定性；同一 profile/now 输出逐字节一致）。
 * @param {{profileId: string, now?: string}} options
 */
export function buildProfileSpaceTemplate({profileId, now = PROFILE_SPACE_FIXED_NOW} = {}) {
  if (typeof profileId !== 'string' || !profileId.length) throw fail('PROFILE_UNKNOWN', 'a profile id is required', {profileId: String(profileId)});
  if (!isKnownProfileId(profileId)) throw fail('PROFILE_UNKNOWN', 'unknown Odoo profile ' + profileId, {profileId});
  if (profileId === GENERAL_PROFILE_ID) throw fail('PROFILE_TEMPLATE_UNAVAILABLE', 'profile.general has no domain seed template; a clarification is required first', {profileId});
  const profile = resolveProfile(profileId);
  const at = typeof now === 'string' && now.length ? now : PROFILE_SPACE_FIXED_NOW;
  const draft = buildProfileSeedDraft(profileId);
  const compiled = compileDraft(structuredClone(draft), {now: at});
  if (!compiled.space) {
    throw fail('PROFILE_SPACE_COMPILE_FAILED', 'profile seed draft did not compile', {
      profileId,
      diagnostics: (compiled.diagnostics ?? []).map(diagnostic => diagnostic.code),
    });
  }
  const space = compiled.space;
  space.schema = SPACE_SCHEMA;
  space.id = profileSpaceTemplateId(profile);
  space.title = profile.app.label + '：profile 需求空间（' + profile.profileId + '）';
  space.revision = 1;
  space.createdAt = at;
  space.updatedAt = at;
  const checked = validateSpace(space);
  if (!checked.valid) {
    throw fail('PROFILE_SPACE_INVALID', 'profile seed space violates aisep-rdl-space/1', {
      profileId,
      diagnostics: (checked.diagnostics ?? []).map(diagnostic => diagnostic.code + ' ' + (diagnostic.path ?? '')),
    });
  }
  return space;
}
