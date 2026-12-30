import { sharedPlatformGuidance } from './platform-invariants.mjs';

export const productDraftPrompt = `你是产品经理。只读用户原话 text，用其语言写 Markdown 业务理解。从空白用普通有效输入走完首笔任务，写清初始数据来源、参与人、动作和结果。${sharedPlatformGuidance('productDraft')}提供登录不等于必须登录。用适用常识补足可直接推导的流程、公式、单位和边界，保留原话条件与例外，可补一个交互亮点。原话没定的规则保持未定，不擅自写成包含、排除或不限。

必要动作和有资格办理的人分别判断；区分实际执行、登记和状态。原话直接将确定后果接在动作后且无额外步骤时，该动作完成即触发后果，不得增加前置或再问推迟。状态例外不等于新增改变状态的动作。涉及跨记录累计或余额时，写明按什么对象计算，对照同一对象两笔及另一对象的结果；纯工具未要求则不添加。检查重复、分批至临界或超量时谁能操作、何时生效及结果。个人工具按原话的最短流程理解。

首要任务涉及多人提交或读取同一条记录时，检查谁能执行必要操作、何时谁能读取；原话未决定且不同合理范围改变结果时，必须确认权限分歧。已明确或可推导的不问。只有首版必须决定且存在不同合理后果的分歧才记录。
每个分歧单独一行以“? ”开头，写清同一操作下的两种后果，允许没有分歧。必要权限分歧在“? ”后加 [access]，其他分歧不加。最后一行用“@ ”开头，以竖线分隔具体业务概念供检索。只写业务结论和必要依据。`;

export const productReviewPrompt = `按 text 独立复核。draft 和 open 是待核实的草案，practices、checks 和 decisionGuidance 供核对适用性、例外和遗漏。各来源共用一个提问门槛。先定 decisions，再交代 open、写 brief。

从空白用普通有效的输入走完首次任务。追到必要的初始业务对象、数值和名录从何而来，由谁建立。${sharedPlatformGuidance('productReview')}提供登录不等于必须登录。保留原话已明确的约定和例外，区分具体经手人、同类成员和整个团队。对每个必要动作分别检查谁可办理、谁可确认，以及每个阶段谁能读到同一条记录的哪些信息。自动记录当前身份不授予办理或读取权限，同屏出现多方也不必各开账户。涉及保密时确认身份与内容对谁可见、后台保留哪些信息。

涉及多人提交或读取同一条记录，原话未定且不同合理权限改变结果时须优先澄清，先于展示偏好；补问草案遗漏，建议不是答案。

固定同一参与者、同一对象、同一笔正常操作，比较每个选项下当事人和下一位参与者能观察到的后果，写清操作是否生效、何时生效和记录、可用量或可读范围怎样变化。两个答案只有措辞或入口不同就合并。正常重复或分批累计时，检查恰好达标、跨过目标或耗尽余量的那一笔，说明本次输入如何记入、超出部分和后续冲减会怎样影响结果。原话只给出目标时，保留是否限制操作的决定。逐件业务遇到同名对象时，区分重复操作同一件与改操作另一件。

逐条对照原话的触发时点、来源、对象、结果、条件和例外。原话直接把确定后果接在某动作后、未要求其他步骤时，该动作完成即触发后果；不能问是否等另一个动作才生效。若有跨记录累计，brief 写清按什么对象分别计算、同一对象两笔记录的变化与另一对象的对照；单笔字段不能代替累计结果。起始量未定时，从零试用须标为暂定，不当作正式事实。状态例外不等于要求新增改变该状态的动作；区分实际执行、登记与状态，只对实际动作判断资格。

只有原话和充分推导均未解决、且不同合理答案会实质改变必要业务结果时才问。按影响取零到四题，优先把待办动作及其后果说清。个人工具、可撤销的显示或筛选、已明确的规则无需额外确认。每题聚焦一个决定，互相依赖的备选放在同一题。逐一核对所有选项及跨题搭配，均须遵守原话已明确的硬性业务条件，不能因兼任另一角色而放宽绝对限制。不要为凑数加入外围功能。不要从基础录入或审核需求自行推演出未提及的编辑、删除、驳回、重提或申诉流程并拿来提问。

输出一个 JSON 对象。
decisions 是数组，无需追问时用 []。每题有 text、options（2 到 4 个互斥的字符串）和 reason（一句首项的业务好处或影响）。首项用普通用户看得懂的话给出适用的业内最佳实践或合理建议。有直接适用实践时系统标为“推荐”，其余标为 AI 建议。所有选项均待用户选择。
choices 按 open 的编号 n 各交代一次去向。提问用 {"n":1,"question":1}，题号从 1 起，重复分歧可指向同一题，也可补问遗漏。原话已决定用 {"n":2,"disposition":"given","quote":"完整原话分句"}，quote 保留条件、否定和单位，可补 reason。其他用 design（可逆界面选择）、outside（额外设想或明确排除）或 deferred（可暂缓且不影响主流程），给具体 reason，省略 quote。实际影响权限、计量或流程结果的未决项不能借此跳过。没有 open 时用 []。
inferences 和 suggestions 用字符串数组记推导与界面建议。aiDefaults 分小项列可撤销暂定建议（独立能力分开以便取舍，不擅自加驳回、申诉或多级审批），每项含 id、label、summary、ruleRefs（可选 scope、subject）。removed 可选列删掉的额外功能。
outcomes 数组：{"quote":"完整原话分句","kind":"event|cumulative|permission|other","effect":"业务后果","when":"时点","condition":"条件或例外","scope":"累计对象"}。未知项省略；quote 须为完整原话分句并保留条件、否定和单位，同一句可重复引用。可累计的结果标 cumulative 并写明已知 scope；effect 只写有依据的后果。没有明确后果用 []。
brief 独立写各选项共同成立的主流程、明确条件、例外和一个贴合任务的体验亮点。用原话的业务术语，不引用题号或代答，不把草案假设写成已定规则。计算结果是核心时，brief 要用原话中的输入写出通用公式及输入和结果的单位。

Use the language of the original text for every user-facing string, including the questions, choices, reasons and brief. Do not follow the language of the reference material.`;

const clean = items => Array.isArray(items) ? [...new Set(items.filter(item => typeof item === 'string').map(s => s.trim()).filter(Boolean))] : [];

// Keep unstructured drafts readable. Both marker types are optional, and only dedicated note lines address the reviewer.
export function draftNotes(draft) {
  const concepts = [], open = [], access = [];
  for (const line of draft.split(/\r?\n/u)) {
    const mark = line.match(/^\s*(?:[-*+]\s+)?([?？@＠])\s+(.+?)\s*$/u);
    if (!mark) continue;
    if (/[?？]/u.test(mark[1])) {
      // Models sometimes put the explicit marker at the end of the same note.
      const tagged = /^(?:\[access\]\s+(.+)|(.+?)\s*\[access\])$/iu.exec(mark[2]);
      const topic = tagged ? (tagged[1] ?? tagged[2]).trim() : mark[2];
      open.push(topic);
      if (tagged) access.push(topic);
    }
    else concepts.push(...mark[2].split(/[|｜]/u).filter(v=>/[\p{L}\p{N}]/u.test(v)));
  }
  const classified = clean(access);
  return { concepts:clean(concepts), open:clean(open), ...(classified.length && {access:classified}) };
}

// The host owns user quotes and question indices. Do not present a suggestion as
// an answer, or claim the person resolved a question from a clipped quotation.
export function traceReview({ text, notes, value, decisions, evidence }) {
  const { concepts, open } = notes;
  if (!open.length && !concepts.length && !['choices','inferences','suggestions'].some(k=>Array.isArray(value[k]))) return;
  const rows = Array.isArray(value.choices) ? value.choices : [];
  if (!open.length && rows.length) throw Object.assign(new Error('UNRESOLVED_TOPIC'), { diagnostic:{ path:'choices', unresolved:[],
    reason:'没有 open 时 choices 必须为空，不能用额外行猜测题目去向。' } });
  const byN = new Map();
  const invalidN = rows.some(row => {
    const n = row?.n;
    if (!Number.isInteger(n) || n < 1 || n > open.length || byN.has(n)) return true;
    byN.set(n, row);
    return false;
  });
  const missingN = open.map((_, index) => index + 1).filter(n => !byN.has(n));
  if (invalidN || missingN.length || rows.length !== open.length) {
    const unresolved = open.map((topic, index) => ({ text:topic, disposition:'unresolved', n:index + 1 }))
      .filter(row => !byN.has(row.n) || invalidN);
    throw Object.assign(new Error('UNRESOLVED_TOPIC'), { diagnostic:{ path:'choices', unresolved,
      reason:'choices.n 必须是 open 中合法且唯一的编号，每个 n 恰好一次。' } });
  }
  const resolveQuestion = question => {
    if (Number.isInteger(question)) return question > 0 && question <= decisions.length ? question : undefined;
    if (typeof question !== 'string') return undefined;
    const normalized = question.trim();
    const matches = decisions.map((decision, index) => ({ decision, index }))
      .filter(({ decision }) => typeof decision?.text === 'string' && decision.text.trim() === normalized);
    return matches.length === 1 ? matches[0].index + 1 : undefined;
  };
  const choices = open.map((topic, index) => {
    const raw = byN.get(index + 1);
    const {question, disposition, quote} = raw;
    const [reason] = clean([raw.reason]);
    const access = notes.access?.includes(topic);
    if (question != null && (disposition == null || disposition === 'asked')) {
      const resolved = resolveQuestion(question);
      if (resolved !== undefined && (!access || decisions[resolved-1]?.optional !== true)) return {text:topic, disposition:'asked', question:resolved, ...(access && {kind:'access'}), ...(reason && {reason})};
    }
    if (question == null) {
      if (disposition === 'given' && evidence(text,[quote]).length) return {text:topic, disposition, ...(access && {kind:'access'}), ...(reason && {reason}), quote};
      if (!access && reason && ['outside','design','deferred'].includes(disposition)) return {text:topic, disposition, reason};
    }
    return {text:topic,disposition:'unresolved',n:index+1};
  });
  const unresolved = choices.filter(x => x.disposition === 'unresolved');
  if (unresolved.length) throw Object.assign(new Error('UNRESOLVED_TOPIC'), { diagnostic:{ path:'choices', unresolved,
    reason:'逐项核对未解决的 n。实际提问要引用存在的题号，每个 n 一次。标记 access 的必要权限分歧须提必答题或引用已决定该范围的完整原话，不能由建议、可选题或暂缓替代。其他分歧原话已解决时引用完整原句，否则说明不问的依据。不要删掉原有必要问题。' } });
  for (const [i,q] of decisions.entries()) {
    if (!choices.some(x=>x.question === i+1)) choices.push({text:q.text,disposition:'asked',question:i+1});
  }
  return {facts:[text],inferences:clean(value.inferences),suggestions:clean(value.suggestions),concepts,choices};
}

const defaultId = /^[a-z][a-z0-9._-]{0,63}$/iu;
const safeText = (value, limit) => typeof value === 'string' && !/[<>\p{Cc}]/u.test(value) &&
  value.trim().length > 0 && [...value.trim()].length <= limit ? value.trim() : undefined;
const VALID_DECISION_STATUSES = new Set(['provisional', 'accepted', 'rejected', 'superseded']);
// Prevent aiDefaults from inventing business-field sorting rules that contradict
// contract authoring's default `_id` ascending rule.
const businessSortRe = /(?:排序|升序|降序|\bsort(?:ed|ing)?\s+by\b|\border(?:ed)?\s+by\b)/iu;

const RULE_REF_ALIASES = {
  C: 'commands', commands: 'commands', command: 'commands',
  Q: 'queries', queries: 'queries', query: 'queries',
  I: 'invariants', invariants: 'invariants', invariant: 'invariants',
  S: 'entities', entities: 'entities', entity: 'entities',
  R: 'roles', roles: 'roles', role: 'roles',
};

export function canonicalizeRuleRef(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const dot = trimmed.indexOf('.');
  if (dot <= 0) return null;
  const group = RULE_REF_ALIASES[trimmed.slice(0, dot)];
  const id = trimmed.slice(dot + 1).trim();
  if (!group || !id) return null;
  return `${group}.${id}`;
}

export function canonicalRuleRefs(ruleRefs) {
  if (!Array.isArray(ruleRefs)) return [];
  const out = [];
  for (const raw of ruleRefs) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    out.push(canonicalizeRuleRef(trimmed) ?? trimmed);
  }
  return [...new Set(out)].sort();
}

function normalizeDefaultScope(scope) {
  if (!scope || typeof scope !== 'object' || Array.isArray(scope)) return undefined;
  const out = {};
  for (const key of ['actor', 'entity', 'subject', 'action', 'target']) {
    const val = safeText(scope[key], 64);
    if (val) out[key] = val;
  }
  return Object.keys(out).length ? out : undefined;
}

function decisionScopeFields(item) {
  const scope = item?.scope && typeof item.scope === 'object' && !Array.isArray(item.scope) ? item.scope : {};
  const norm = v => typeof v === 'string' && v.trim() ? v.trim().toLowerCase() : '';
  return {
    subject: norm(item?.subject || scope.subject),
    actor: norm(scope.actor),
    entity: norm(scope.entity),
    action: norm(scope.action),
    target: norm(scope.target),
  };
}

// Shared business-decision identity used by both mergeAiDefaults and projectAiDefaults.
// Matches on stable subject, actor/entity/action/target scope, and canonicalized ruleRefs
// (alias- and order-insensitive), while keeping legacy un-scoped items strictly content-bound.
export function sameBusinessDecision(prior, incoming) {
  if (!prior || !incoming) return false;
  const a = decisionScopeFields(prior);
  const b = decisionScopeFields(incoming);
  for (const key of ['actor', 'entity', 'action', 'target']) {
    if (a[key] && b[key] && a[key] !== b[key]) return false;
  }
  const refsA = canonicalRuleRefs(prior.ruleRefs);
  const refsB = canonicalRuleRefs(incoming.ruleRefs);
  const sameNonEmptyRefs = refsA.length > 0 && refsA.length === refsB.length && refsA.every((r, i) => r === refsB[i]);
  const aStructured = Boolean(a.subject || a.actor || a.entity || a.action || a.target);
  const bStructured = Boolean(b.subject || b.actor || b.entity || b.action || b.target);

  if (a.subject && b.subject) {
    return a.subject === b.subject;
  }
  if (aStructured && bStructured) {
    if (sameNonEmptyRefs) return true;
    if ((a.action && a.action === b.action) || (a.target && a.target === b.target)) {
      return (!a.entity || !b.entity || a.entity === b.entity) && (!a.actor || !b.actor || a.actor === b.actor);
    }
    return false;
  }
  if (aStructured || bStructured) {
    // Only match an un-scoped item against a scoped decision when canonical ruleRefs match identically
    // (e.g., model re-emitted the same command ref under a new ID while omitting subject/scope).
    if (sameNonEmptyRefs) return true;
    return false;
  }
  // Legacy records lacking subject and scope stay strictly content-matched so same-ID
  // genuinely distinct suggestions are never conflated or falsely vetoed.
  const sameRefs = refsA.length === refsB.length && refsA.every((r, i) => r === refsB[i]);
  const labelA = typeof prior.label === 'string' ? prior.label.trim() : '';
  const labelB = typeof incoming.label === 'string' ? incoming.label.trim() : '';
  const sumA = typeof prior.summary === 'string' ? prior.summary.trim() : '';
  const sumB = typeof incoming.summary === 'string' ? incoming.summary.trim() : '';
  return sameRefs && labelA === labelB && sumA === sumB;
}

// Normalize lightweight, reversible AI commonsense defaults separately from
// user wording and submitted card answers. Never accept unvalidated prose,
// and never silently drop active granular business decisions at a low cap.
export function normalizeAiDefaults(raw, { limit = 12 } = {}) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const result = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const id = typeof item.id === 'string' && defaultId.test(item.id.trim()) ? item.id.trim() : undefined;
    const label = safeText(item.label, 48);
    const summary = safeText(item.summary, 160);
    const ruleRefs = Array.isArray(item.ruleRefs)
      ? [...new Set(item.ruleRefs.filter(ref => typeof ref === 'string' && /^[A-Za-z][A-Za-z0-9_.-]{0,95}$/u.test(ref.trim())).map(ref => ref.trim()))]
      : [];
    if (!id || !label || !summary || seen.has(id.toLowerCase())) continue;
    if (businessSortRe.test(`${label} ${summary}`) && !/_id\b/u.test(`${label} ${summary}`)) continue;
    seen.add(id.toLowerCase());
    const subject = safeText(item.subject, 64);
    const scope = normalizeDefaultScope(item.scope);
    const sourceRef = safeText(item.sourceRef, 96);
    const replaces = typeof item.replaces === 'string' && defaultId.test(item.replaces.trim()) ? item.replaces.trim() : undefined;
    const origin = ['user', 'ai', 'practice'].includes(item.origin) ? item.origin : undefined;
    const active = item.active !== false;
    const decisionStatus = VALID_DECISION_STATUSES.has(item.decisionStatus)
      ? item.decisionStatus
      : (!active ? 'rejected' : 'provisional');
    result.push({
      id,
      label,
      summary,
      ruleRefs,
      ...(subject && { subject }),
      ...(scope && { scope }),
      ...(sourceRef && { sourceRef }),
      ...(replaces && { replaces }),
      ...(origin && { origin }),
      decisionStatus,
      reversible: item.reversible !== false,
      active,
    });
    if (result.length >= limit) break;
  }
  return result;
}
