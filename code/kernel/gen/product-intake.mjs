// Product Intake, Clarification Card Validation & Option Reference Resolution.
// Extracted from pipeline.mjs to keep the turn orchestrator focused and modular.

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseUnique } from '../parse-unique.mjs';
import { draftNotes, normalizeAiDefaults, productDraftPrompt, productReviewPrompt, traceReview } from './product-review.mjs';
import { intakeReviewPrompt } from './prompts.mjs';

const nonempty = s => typeof s === 'string' && s.trim().length > 0;
const problem = (code, details) => Object.assign(new Error(code), { code, ...details });
const save = (dir, name, data) => writeFileSync(join(dir, name), JSON.stringify(data, null, 2) + '\n');

// Only forward verbatim, complete clauses. A substring can remove a negation
// or a unit. The full original request is always present and remains authoritative.
export function intakeEvidence(text, evidence) {
  if (!Array.isArray(evidence)) return [];
  const boundary = i => i<0 || i>=text.length || /[。！？；、!?;\r\n]/u.test(text[i]) ||
    (/[.,，]/u.test(text[i]) && !(/\p{Nd}/u.test(text[i-1]) && /\p{Nd}/u.test(text[i+1])));
  const qualifier = /^(?:如果|假如|若|除非|只要|只有|仅当|当(?!前).+时(?:候)?$|(?:if|when|unless|until|only if|provided that|except when)\b)/iu;
  const dividesClause = i => {
    if (!boundary(i)) return false;
    if (!/[,，]/u.test(text[i])) return true;
    let before=i-1, after=i+1;
    while (!boundary(before)) before--;
    while (!boundary(after)) after++;
    return !qualifier.test(text.slice(before+1,i).trim()) && !qualifier.test(text.slice(i+1,after).trim());
  };
  const whole = value => {
    if (!nonempty(value)) return false;
    for (let at = text.indexOf(value); at >= 0; at = text.indexOf(value, at + 1)) {
      let start = at - 1, end = at + value.length;
      while (start >= 0 && /[ \t]/u.test(text[start])) start--;
      while (end < text.length && /[ \t]/u.test(text[end])) end++;
      if (dividesClause(start) && (dividesClause(at + value.length - 1) || dividesClause(end))) return true;
    }
    return false;
  };
  return [...new Set(evidence.filter(whole))];
}

// Outcome analysis is model interpretation, never a new source or an answer.
// Accept it only when the original contains the complete quoted clause. Legacy
// review responses may omit the optional field; absence is not evidence.
export function validateOutcomeReview(text, outcomes) {
  if (outcomes === undefined) return;
  const invalid = (path, reason) => { throw problem('OUTCOME_REVIEW_INVALID', { diagnostic: { path, reason } }); };
  if (!Array.isArray(outcomes) || outcomes.length > 16) invalid('outcomes', 'outcomes 须为不超过 16 项的数组；没有明确结果时为空数组。');
  const result = [];
  for (const [i, item] of outcomes.entries()) {
    const path = `outcomes[${i}]`;
    if (!item || typeof item !== 'object' || Array.isArray(item)) invalid(path, '逐项填写业务结果及原话依据。');
    if (!intakeEvidence(text, [item.quote]).length) invalid(`${path}.quote`, 'quote 必须逐字引用完整原话分句，保留条件、否定和单位；不得引用建议。');
    if (!['event', 'cumulative', 'permission', 'other'].includes(item.kind)) invalid(`${path}.kind`, 'kind 只能为 event、cumulative、permission 或 other。');
    if (!nonempty(item.effect) || item.effect.length > 400) invalid(`${path}.effect`, 'effect 须简述有依据的业务结果。');
    for (const key of ['when', 'condition', 'scope']) {
      if (item[key] != null && (typeof item[key] !== 'string' || item[key].length > 400)) invalid(`${path}.${key}`, `${key} 须为短文或省略。`);
    }
    result.push({ quote: item.quote, basis: 'model-interpretation', kind: item.kind, effect: item.effect.trim(),
      ...(nonempty(item.when) && { when: item.when.trim() }),
      ...(nonempty(item.condition) && { condition: item.condition.trim() }),
      ...(nonempty(item.scope) && { scope: item.scope.trim() }) });
  }
  return result;
}

export function isCard(raw) {
  try {
    const parsed = JSON.parse(raw);
    return Object.hasOwn(parsed ?? {}, 'decisions') || Object.hasOwn(parsed?.turn ?? {}, 'decisions');
  }
  catch { return /^\s*\{\s*"decisions"\s*:/u.test(raw); }
}

// Recognize the new envelope before treating decisions:[] as an invalid legacy card.
export function isIntake(raw) {
  try {
    const value=JSON.parse(raw);
    return Object.hasOwn(value ?? {},'brief') || (Array.isArray(value?.decisions) && !value.decisions.length);
  } catch { return /"brief"\s*:/u.test(raw); }
}

export function checkCard(decisions, text, saved = false) {
  function invalid(path, reason) {
    throw problem('QUESTION_INVALID', { diagnostic: { path, reason } });
  }
  if (!Array.isArray(decisions) || !decisions.length || decisions.length > 4) {
    invalid('decisions', '问题卡必须是包含 1 到 4 道题的数组。');
  }
  return decisions.map((q, i) => {
    const path = `decisions[${i}]`;
    if (!nonempty(q?.text)) invalid(`${path}.text`, '问题必须是非空字符串。');
    if (!nonempty(q.reason)) invalid(`${path}.reason`, '首选项的理由或影响必须是非空字符串。');
    if (!Array.isArray(q.options) || q.options.length < 2 || q.options.length > 4) {
      invalid(`${path}.options`, '每题必须有 2 到 4 个选项。');
    }
    const seen = new Set();
    for (const [j, option] of q.options.entries()) {
      if (!nonempty(option)) invalid(`${path}.options[${j}]`, '选项必须是非空字符串。');
      if (seen.has(option.trim())) invalid(`${path}.options[${j}]`, '去除首尾空白后选项不能重复。');
      seen.add(option.trim());
    }
    const card = { source: text, text: q.text, options: q.options, reason: q.reason,
      ...(q.optional === true || q.required === false ? { optional: true, required: false } : {}) };
    const quote = (saved ? [q.quote] : [q.source, q.quote]).find(s => nonempty(s) && text.includes(s));
    if (quote) card.quote = quote;
    if (!saved && nonempty(q.tradeoff)) card.tradeoff = q.tradeoff;
    return card;
  });
}

export function readIntake(value, text) {
  if (!nonempty(value?.brief)) throw problem('QUESTION_INVALID', { diagnostic:{path:'brief',reason:'用非空短文说明与备选无关的业务理解。'} });
  const decisions = Array.isArray(value.decisions) && !value.decisions.length ? [] : checkCard(value.decisions,text);
  return {brief:value.brief.trim(),decisions,evidence:intakeEvidence(text,value.evidence)};
}

export async function reviewProduct({ ask, dir, text, reviewContext, coordination, trackCall, analysisHandle, effort, receive, checked }) {
  const coordDraftPrompt = `${productDraftPrompt}\n请以 JSON 对象返回：{"designDraft":"上述 Markdown 业务理解"}。不要输出额外字段或代码块围栏。`;
  const instruction = coordination ? coordDraftPrompt : productDraftPrompt;
  const draftOptions = {
    ...(coordination && { responseFormat: 'json_object' }),
    ...(effort && { effort }),
    ...(analysisHandle && { onCallEnd: facts => analysisHandle.addUsage?.(facts) }),
  };
  const first = await receive(ask, 'productDraft', instruction, { text }, undefined, trackCall, Object.keys(draftOptions).length ? draftOptions : undefined);
  let { raw: draft, truncation } = first;
  if (truncation) throw truncation;
  if (!nonempty(draft)) throw problem('PRODUCT_DRAFT_INVALID');
  if (coordination) {
    const unwrapped = draft.trim().replace(/^```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n```$/iu, '$1').trim();
    if (unwrapped.startsWith('{')) {
      let value;
      try { value = parseUnique(unwrapped); } catch { return { first }; }
      if (!value || Object.keys(value).length !== 1 || !nonempty(value.designDraft)) {
        return { first: unwrapped === first.raw ? first : { ...first, raw: unwrapped } };
      }
      draft = value.designDraft;
    }
  }
  writeFileSync(join(dir, 'product-draft.md'), draft);

  const notes = draftNotes(draft);
  const { practices, checks: rawChecks, templateChecks, decisionGuidance, trace } = await reviewContext?.(text, { concepts:notes.concepts }) ?? {};
  const compactRestraint = Array.isArray(templateChecks) && templateChecks[0]?.sourceId === 'compact-intake-restraint';
  let checks = rawChecks;
  if (Array.isArray(templateChecks) && templateChecks.length) {
    const prioritizeCompact = compactRestraint;
    const ordered = prioritizeCompact
      ? [...templateChecks, ...(Array.isArray(rawChecks) ? rawChecks : [])]
      : [...(Array.isArray(rawChecks) ? rawChecks : []), ...templateChecks];
    const cap = prioritizeCompact ? 6 : 8;
    const merged = [];
    const seen = new Set();
    for (const item of ordered) {
      const textValue = typeof item === 'string' ? item : item?.text;
      if (!nonempty(textValue)) continue;
      const key = textValue.trim();
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(typeof item === 'string' ? item : key);
      if (merged.length >= cap) break;
    }
    if (merged.length) checks = merged;
  }
  const open = notes.open.map((topic, index) => ({ n:index+1, text:topic, ...(notes.access?.includes(topic) && {kind:'access'}) }));
  const data = { text, draft, ...(open.length && { open }),
    ...(practices !== undefined && { practices }), ...(checks !== undefined && { checks }),
    ...(decisionGuidance !== undefined && { decisionGuidance }) };
  let prompt = decisionGuidance?.length
    ? productReviewPrompt + '\n逐项核对 decisionGuidance 的适用性。只有确实适用、原话尚未决定，且同一操作的两种合理做法会产生实质不同的业务结果时才提问。按影响选择并合并重复分歧，所有来源合计零到四题。'
    : productReviewPrompt;
  if (notes.access?.length) {
    prompt += '\nopen 中 kind="access" 是草案识别的必要权限分歧，须独立复核。若原话已决定，choices 用 given 并引用能决定该范围的完整原话；否则指向必答问题，不能以建议、可选题或暂缓代替。';
  }
  if (compactRestraint) {
    prompt += '\n当前为简洁需求，decisions 严格控制在 0 到 2 题。多人必要操作的权限和同一记录可见范围如有会改变结果的未决选择，优先于展示偏好；即使 draft 或检查建议未提及也需独立核对。个人工具、原话已决定或唯一可推导时无需为此提问。其他只影响外围扩展的设想（如组织层级映射、代办代理、重复检测启发式、特殊升级阈值、定时自动过期、固定时段粒度或系统时钟提前/过期窗口、多行批量子项、终态后调整流程）须在 choices 中标为 disposition="outside" 或 "deferred"，不得转为追问；不要因此忽略必要权限。';
  }
  const reviewOptions = {
    ...(effort && { effort }),
    ...(analysisHandle && { onCallEnd: facts => analysisHandle.addUsage?.(facts) }),
  };
  const { attempts, ...intake } = await checked({ ask, dir, stage:'productReview', data, parse:parseUnique,
    invalidCode:'PRODUCT_REVIEW_INVALID', prompt,
    retryPrompt:prompt + '\n根据 failure 修正 previousOutput，重新返回完整审查结果。保留原话约束。',
    maxRetries: compactRestraint ? 2 : 1,
    extraOptions: Object.keys(reviewOptions).length ? reviewOptions : undefined,
    check(value) {
      const result = readIntake(value, text);
      const outcomes = validateOutcomeReview(text, value.outcomes);
      if (outcomes?.length) result.evidence = intakeEvidence(text, [...result.evidence, ...outcomes.map(item => item.quote)]);
      if (compactRestraint && result.decisions.length > 2) {
        throw problem('QUESTION_INVALID', {
          diagnostic: {
            path: 'decisions',
            reason: '简洁首轮需求最多保留 2 道核心业务问题；请合并重复分歧，将未提及的外围扩展项在 choices 中标为 outside 或 deferred，只保留最关键的 1 到 2 题。',
          },
        });
      }
      const understanding = traceReview({ text, notes, value, decisions:result.decisions, evidence:intakeEvidence });
      if (understanding || outcomes?.length) result.understanding = {
        ...(understanding ?? { facts:[text], inferences:[], suggestions:[], concepts:[], choices:[] }),
        ...(outcomes?.length && { outcomes }),
      };
      if (Array.isArray(trace)) result.knowledge = trace;
      if (Array.isArray(value.removed) && value.removed.every(nonempty)) result.removed = value.removed;
      const aiDefaults = normalizeAiDefaults(value.aiDefaults);
      if (aiDefaults.length) result.aiDefaults = aiDefaults;
      return result;
    },
  });
  save(dir, 'intake.json', intake);
  return { ...intake, draft };
}

// Optional reference material can suggest an omission. It cannot replace the
// original questions, edit their alternatives, or silently select an answer.
export async function reviewIntake({ ask, dir, reviewReady, text, brief, decisions }) {
  if (!reviewReady) return decisions;
  let context;
  try {
    context = await reviewReady(text, {brief,decisions:structuredClone(decisions)});
    if (!context) return decisions;
    const raw = await ask('advice',intakeReviewPrompt,{...context,text,brief,decisions:structuredClone(decisions)});
    const value = parseUnique(raw);
    if (value?.ready === true && !Object.hasOwn(value,'decisions')) return decisions;
    if (Array.isArray(value?.decisions) && !value.decisions.length) return decisions;
    const merged = [...decisions];
    for (const q of checkCard(value?.decisions,text)) {
      if (merged.length === 4) break;
      if (!merged.some(existing=>existing.text.trim()===q.text.trim())) merged.push(q);
    }
    return merged;
  } catch (error) {
    if (context && error.code && !['QUESTION_INVALID','OUTPUT_TRUNCATED','MODEL_ERROR'].includes(error.code)) throw error;
    save(dir,'intake-review-failure.json',{error:context ? error.code ?? 'REVIEW_INVALID' : 'REFERENCE_UNAVAILABLE',retained:decisions.length});
    if (!decisions.length) throw error.code ? error : problem('QUESTION_INVALID');
    return decisions;
  }
}

export function referredOptions(reply,options,legacy) {
  if (options.includes(reply)) return;
  const ordinal=/(?:^|选|按|用|就|照)\s*第\s*([一二三四1234])\s*(?:个|项|种|条|套|案)(?=选项|方案|建议|做法|[，。、,\s]|$)|选项\s*([一二三四1234ABCD])|按.{0,5}(?:建议|推荐)|\b(?:option|choice)\s*#?\s*([1-4a-d])\b|\b(first|second|third|fourth|recommended) (?:one|choice|option)\b/giu;
  const negation=/(?:不要|不选|别选|别|排除|不是|不用|不按|不采用|不能选|勿选|切勿|绝不|不想选|\b(?:not|no|don't|dont|do\s+not|never|avoid|exclude|skip|rather\s+than)\b)/iu;
  const clauseBreak=/[，。；、,;.!?\r\n]/u;
  const positions=new Set();
  for (const match of reply.matchAll(ordinal)) {
    const [matched,cn,label,en,word] = match;
    const at = match.index ?? 0;
    let start = Math.max(0, at - 24);
    for (let i = at - 1; i >= start; i--) {
      if (clauseBreak.test(reply[i])) { start = i + 1; break; }
    }
    const before = reply.slice(start, at);
    if (negation.test(before) || (/^[选按用就照]/u.test(matched) && /不\s*$/u.test(before))) continue;
    if (legacy) return options;
    const ref=(cn ?? label ?? en ?? word ?? 'recommended').toLowerCase();
    const index=['first','second','third','fourth'].indexOf(ref);
    positions.add(ref==='recommended' ? 0 : index>=0 ? index : '一二三四1234abcd'.indexOf(ref)%4);
  }
  if (positions.size) return options.map((value,i)=>positions.has(i) ? value : '');
}

export function answeredQuestions(questions, answer, replies, legacy) {
  if (replies !== undefined && (!Array.isArray(replies) || replies.length !== questions.length ||
      !replies.every(nonempty) || replies.join('\n') !== answer)) throw problem('ANSWER_REQUIRED');
  return questions.map(({text, source, quote:fragment, options}, index) => {
    const [quote] = intakeEvidence(source,[fragment]);
    const reply = replies?.[index] ?? (questions.length===1 ? answer : undefined);
    const refs = reply || legacy ? referredOptions(reply ?? answer, options, legacy) : undefined;
    return {text,...(quote && {quote}),...(reply && {answer:reply}),...(refs && {options:refs})};
  });
}
