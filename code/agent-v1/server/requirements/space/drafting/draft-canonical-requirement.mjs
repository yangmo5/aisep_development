// space/drafting/draft-canonical-requirement.mjs — P0-1 语义保真（task-70）。
//
// 背景（p6-m8-metric M8 真实度量）：同一需求的不同自然语言说法（复述/风格/中英文）生成的 draft 在
// 11 维语义原子上不等价（p6 held-out M8=0/30）。根因之一是生成层把“措辞/风格/表述顺序”当成语义
// 输入，导致每套说法产生不同的角色/动作/查询/config 集合。
//
// 本模块在**生成前**做确定性语义归一：只抽取原话中**明确出现**的事实（业务场景句、业务角色、
// 配置轴），形成跨说法一致的 canonical contract，注入生成 prompt 作为语义基准；原话仍逐字用于
// inputText/clauses/sources。它不引入任何 oracle/expected/held-out 事实，未知不猜：
//   - 角色：只识别 roleCatalog/HUMAN_ROLE_NAMES/ROLE_ID_ALIASES 已声明的业务称谓（长词优先、
//     区间不重叠，避免“销售经理”同时命中“销售”）；未知角色保持 unknown，不映射。
//   - 配置轴：只识别 templates/odoo-profiles.mjs#CONFIG_AXES 的 label/已知业务关键词。
//   - 场景：只识别常见需求陈述句式中的“场景”短语；抽不到则显式 null（不编造）。
// 约束：本模块不生成/改写 draft 语义，只提供 prompt 锚点；是否采纳由生成调用方决定。
import {createHash} from 'node:crypto';
import {ROLE_ID_ALIASES} from './draft-binding-injector.mjs';
import {HUMAN_ROLE_NAMES} from './draft-role-canon.mjs';
import {CONFIG_AXES, resolveProfile} from '../templates/odoo-profiles.mjs';

export const CANONICAL_REQUIREMENT_VERSION = 'draft-canonical-requirement/1';

const sha256 = value => createHash('sha256').update(String(value), 'utf8').digest('hex');
const norm = value => String(value ?? '').toLowerCase().replace(/[\s\u3000\p{P}\p{S}]+/gu, '');
const asArray = value => (Array.isArray(value) ? value : []);

const ROLE_ALIAS_INDEX = (() => {
  const index = [];
  for (const [roleId, aliases] of Object.entries(ROLE_ID_ALIASES)) {
    const pool = [...asArray(aliases), HUMAN_ROLE_NAMES[roleId] ?? null].filter(alias => typeof alias === 'string' && alias.length);
    for (const alias of pool) index.push({roleId, alias, key: norm(alias)});
  }
  index.sort((left, right) => right.key.length - left.key.length || (left.key < right.key ? -1 : 1));
  return index;
})();

const AXIS_KEYWORD_INDEX = (() => {
  const extra = {
    'cfg.multi_company': ['多公司', '多法人', 'company'],
    'cfg.multi_warehouse': ['多仓', '多仓库', '仓库'],
    'cfg.tax': ['税', '含税', 'tax'],
    'cfg.negative_stock': ['负库存', '缺货', 'negative stock'],
    'cfg.invoice_policy': ['开票', '发票', 'invoice'],
    'cfg.lot_tracking': ['批次', '批号', 'lot'],
    'cfg.tool_import_export': ['导入', '导出', '报表', 'import', 'export'],
    'cfg.acl_scope': ['acl', '记录范围', '权限范围', 'role acl'],
  };
  const index = [];
  for (const axis of CONFIG_AXES) {
    const pool = [axis.label, ...(extra[axis.axisId] ?? [])].filter(keyword => typeof keyword === 'string' && keyword.length);
    for (const keyword of pool) index.push({axisId: axis.axisId, keyword, key: norm(keyword)});
  }
  index.sort((left, right) => right.key.length - left.key.length || (left.key < right.key ? -1 : 1));
  return index;
})();

// 长词优先、区间不重叠匹配：返回原文中出现过的 key 集合（用于角色/配置轴）。
function matchKeys(text, index) {
  const haystack = norm(text);
  const accepted = [];
  const taken = new Array(haystack.length).fill(false);
  for (const entry of index) {
    if (!entry.key) continue;
    let from = 0;
    while (from <= haystack.length - entry.key.length) {
      const at = haystack.indexOf(entry.key, from);
      if (at < 0) break;
      let overlap = false;
      for (let i = at; i < at + entry.key.length; i += 1) if (taken[i]) { overlap = true; break; }
      if (!overlap) {
        accepted.push(entry);
        for (let i = at; i < at + entry.key.length; i += 1) taken[i] = true;
      }
      from = at + 1;
    }
  }
  return accepted;
}

const SCENARIO_PATTERNS = [
  /需要实现以下业务场景[：:]\s*([^。\n]+)/,
  /业务场景[：:]\s*([^。\n]+)/,
  /(?:这次要做的|要做的)?场景是\s*([^。\n]+)/,
  /场景[：:]\s*([^。\n]+)/,
];

export function extractScenario(text) {
  for (const pattern of SCENARIO_PATTERNS) {
    const match = pattern.exec(String(text ?? ''));
    if (match && match[1] && match[1].trim()) return match[1].trim();
  }
  return null;
}

export function detectBusinessRoles(text) {
  const roleIds = new Set(matchKeys(text, ROLE_ALIAS_INDEX).map(entry => entry.roleId));
  return [...roleIds].sort();
}

export function detectConfigAxes(text) {
  const axisIds = new Set(matchKeys(text, AXIS_KEYWORD_INDEX).map(entry => entry.axisId));
  return [...axisIds].sort();
}

/**
 * 确定性语义归一：输入原话 + profileId，输出跨说法一致的 canonical contract。
 * 只抽取明确出现的角色/配置轴/场景；抽不到保持 null/空数组（不猜）。
 */
export function buildCanonicalRequirement(text, {profileId} = {}) {
  const profile = profileId ? resolveProfile(profileId) : null;
  const canonical = {
    schema: CANONICAL_REQUIREMENT_VERSION,
    profileId: profile?.profileId ?? profileId ?? null,
    scenario: extractScenario(text),
    roleIds: detectBusinessRoles(text),
    axisIds: detectConfigAxes(text),
  };
  canonical.hash = sha256(JSON.stringify({profileId: canonical.profileId, scenario: canonical.scenario, roleIds: canonical.roleIds, axisIds: canonical.axisIds}));
  return canonical;
}

/**
 * 生成 prompt 中注入的 canonical contract 系统消息（跨说法共享；语言/风格差异被归一掉）。
 * 只陈述抽取到的事实 + 生成稳定性约束；不引入 Odoo 绑定/ACL 事实（由 finalize 的 profile facts 负责）。
 */
export function formatCanonicalRequirement(canonical) {
  const lines = [
    '【语义契约（确定性归一；跨复述说法保持一致）】',
    '以下契约由本轮业务原话确定性抽取（只含原话明确出现的事实）；业务语义以契约为基准，原话仅用于逐字生成 inputText/clauses/sources。忽略说法风格（口语/结构化/条目化）带来的措辞差异。',
    '- 业务场景：' + (canonical?.scenario ?? '（原话未给出可抽取场景；以原话事实为准，不要编造）'),
    '- 参与业务角色（canonical roleIds）：' + (asArray(canonical?.roleIds).length ? asArray(canonical.roleIds).join('、') : '（原话未提及具体业务角色）'),
    '- 配置前提（canonical config axes）：' + (asArray(canonical?.axisIds).length ? asArray(canonical.axisIds).join('、') : '（无）'),
    '生成稳定性要求（语义保真，不改变业务含义）：',
    '1) 只声明上述业务角色；不要新增原话未提及的角色、动作、查询、实体或配置维度；同一角色/动作/查询只声明一次。',
    '2) 每个业务对象只用一个主 list 字段承载记录；字段 id 使用稳定业务角色命名（identifier/name/quantity/status/amount/owner/time/batch/location/flag_*），不要因说法不同改字段语义角色。',
    '3) 每个实体只声明 1 条业务历史查询（必要时再加 1 条状态/库存查询）；查询列与排序使用稳定字段角色。',
    '4) 不要把示例过程、风格措辞或额外解释写成额外动作/实体；不要因为原话是口语或分条而改变语义原子集合。',
    '5) 原话没有明确要求的配置/角色/演示层不要自行添加；由确定性 finalize 按 profile 事实补齐绑定。',
  ];
  return lines.join('\n');
}
