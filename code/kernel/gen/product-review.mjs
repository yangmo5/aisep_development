import { sharedPlatformGuidance } from './platform-invariants.mjs';

export const productDraftPrompt = `你是负责把一句话变成可操作软件的产品经理。只读用户原话 text，用对方的语言写简明的 Markdown 业务理解。从空白用普通有效的输入走完首笔任务，写清初始数据由谁提供、谁对什么做什么、结果怎样变化。${sharedPlatformGuidance('productDraft')}用适用的常识补足可直接推导的流程、公式、单位和边界，保留原话的条件与例外，可补一个交互亮点。原话没定的规则保持未定，不擅自写成包含、排除或不限。

必要动作和有资格办理的人分别判断。多人使用时，检查经手、确认和各阶段读取同一记录的范围。个人工具按原话的最短流程理解。把同一动作正常重复、分批执行到临界或超出可用量，核对谁能操作、何时生效和最终结果。只有首版必须决定且存在不同合理后果的分歧才记录。

每个分歧单独一行以“? ”开头，写清同一操作下的两种后果，允许没有分歧。最后一行用“@ ”开头，以竖线分隔具体业务概念供检索。只写业务结论和必要依据。`;

export const productReviewPrompt = `按 text 独立复核用户能亲手操作的首版。draft 和 open 是待核实的草案，practices、checks 和 decisionGuidance 供核对适用性、例外和遗漏。各来源共用一个提问门槛。先确定 decisions，再交代 open 的去向，最后写 brief。

从空白用普通有效的输入走完首次任务。追到必要的初始业务对象、数值和名录从何而来，由谁建立。${sharedPlatformGuidance('productReview')}保留原话已明确的约定和例外，按业务区分具体经手人、同类成员和整个团队。对每个必要动作分别检查谁可办理、谁可确认，以及每个阶段谁能读到同一条记录的哪些信息。自动记录当前身份不授予办理或读取权限，同屏出现多方也不必各开账户。涉及保密时分别确认身份与内容对谁可见、后台保留哪些信息。

固定同一参与者、同一对象、同一笔正常操作，比较每个选项下当事人和下一位参与者能观察到的后果，写清操作是否生效、何时生效和记录、可用量或可读范围怎样变化。两个答案只有措辞或入口不同就合并。正常重复或分批累计时，检查恰好达标、跨过目标或耗尽余量的那一笔，说明本次输入如何记入、超出部分和后续冲减会怎样影响结果。原话只给出目标时，保留是否限制操作的决定。逐件业务遇到同名对象时，区分重复操作同一件与改操作另一件。

只有原话和充分推导均未解决、且不同合理答案会实质改变必要业务结果时才问。按影响取零到四题，优先把待办动作及其后果说清。个人工具、可撤销的显示或筛选、已明确的规则无需额外确认。每题聚焦一个决定，互相依赖的备选放在同一题。逐一核对所有选项及跨题搭配，均须遵守原话已明确的硬性业务条件，不能因兼任另一角色而放宽绝对限制。不要为凑数加入外围功能。不要从基础录入或审核需求自行推演出未提及的编辑、删除、驳回、重提或申诉流程并拿来提问。

输出一个 JSON 对象。
decisions 是数组，无需追问时用 []。每题有 text、options（2 到 4 个简短互斥的字符串）和 reason（用一句话说首项的业务好处或影响）。首项用普通用户看得懂的话给出适用的业内最佳实践或合理建议。有直接适用实践时系统标为“推荐”，其余标为 AI 建议。所有选项均待用户选择。
choices 按 open 的编号 n 各交代一次去向。提问用 {"n":1,"question":1}，题号从 1 起，可将重复分歧指向同一题，也可补问初稿遗漏。原话已决定用 {"n":2,"disposition":"given","quote":"完整原话分句"}，quote 逐字保留条件、否定和单位，可补 reason。其他用 design（可逆的界面选择）、outside（额外设想或明确排除）或 deferred（可暂缓且不影响主流程），给具体 reason，省略 quote。实际影响权限、计量或流程结果的未决项不能借此跳过。没有 open 时用 []。
inferences 与 suggestions 是简短字符串数组，分别写可直接推导的结果与可选的界面建议。可选 aiDefaults 数组可给出 0 到 2 项轻量、非侵入、可逆的通用默认约定（仅限基础非空校验或新列表默认按 _id 升序，严禁夹带未提及的驳回、申诉、多级审批等重流程），每项含 id、label、summary 和 ruleRefs，与原话和提问严格区分。可选 removed 用字符串数组列出确实删掉的额外功能。
brief 独立写各选项共同成立的主流程、明确条件、例外和一个贴合任务的体验亮点。用原话的业务术语，不引用题号或代答，不把草案假设写成已定规则。计算结果是核心时，brief 要用原话中的输入写出通用公式及输入和结果的单位。

Use the language of the original text for every user-facing string, including the questions, choices, reasons and brief. Do not follow the language of the reference material.`;

const clean = items => Array.isArray(items) ? [...new Set(items.filter(item => typeof item === 'string').map(s => s.trim()).filter(Boolean))] : [];

// Keep unstructured drafts readable. Both marker types are optional, and only dedicated note lines address the reviewer.
export function draftNotes(draft) {
  const concepts = [], open = [];
  for (const line of draft.split(/\r?\n/u)) {
    const mark = line.match(/^\s*(?:[-*+]\s+)?([?？@＠])\s+(.+?)\s*$/u);
    if (!mark) continue;
    if (/[?？]/u.test(mark[1])) open.push(mark[2]);
    else concepts.push(...mark[2].split(/[|｜]/u).filter(v=>/[\p{L}\p{N}]/u.test(v)));
  }
  return { concepts:clean(concepts), open:clean(open) };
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
    if (question != null && (disposition == null || disposition === 'asked')) {
      const resolved = resolveQuestion(question);
      if (resolved !== undefined) return {text:topic, disposition:'asked', question:resolved, ...(reason && {reason})};
    }
    if (question == null) {
      if (disposition === 'given' && evidence(text,[quote]).length) return {text:topic, disposition, ...(reason && {reason}), quote};
      if (reason && ['outside','design','deferred'].includes(disposition)) return {text:topic, disposition, reason};
    }
    return {text:topic,disposition:'unresolved',n:index+1};
  });
  const unresolved = choices.filter(x => x.disposition === 'unresolved');
  if (unresolved.length) throw Object.assign(new Error('UNRESOLVED_TOPIC'), { diagnostic:{ path:'choices', unresolved,
    reason:'逐项核对未解决的 n。实际提问要引用存在的题号，每个 n 一次。原话已经解决时引用完整原句，否则说明不问的依据。不要删掉原有必要问题。' } });
  for (const [i,q] of decisions.entries()) {
    if (!choices.some(x=>x.question === i+1)) choices.push({text:q.text,disposition:'asked',question:i+1});
  }
  return {facts:[text],inferences:clean(value.inferences),suggestions:clean(value.suggestions),concepts,choices};
}

const defaultId = /^[a-z][a-z0-9_-]{0,47}$/iu;
const safeText = (value, limit) => typeof value === 'string' && !/[<>\p{Cc}]/u.test(value) &&
  value.trim().length > 0 && [...value.trim()].length <= limit ? value.trim() : undefined;
// Prevent aiDefaults from inventing business-field sorting rules that contradict
// contract authoring's default `_id` ascending rule.
const businessSortRe = /(?:排序|升序|降序|\bsort(?:ed|ing)?\s+by\b|\border(?:ed)?\s+by\b)/iu;

// Normalize lightweight, reversible AI commonsense defaults separately from
// user wording and submitted card answers. Never accept unvalidated prose.
export function normalizeAiDefaults(raw, { limit = 2 } = {}) {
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
    result.push({
      id,
      label,
      summary,
      ruleRefs,
      reversible: true,
      active: item.active !== false,
    });
    if (result.length >= limit) break;
  }
  return result;
}
