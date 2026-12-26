import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { parseUnique } from '../parse-unique.mjs';
import { validValue, validateContract } from '../runtime/contract.mjs';
import { replay } from '../runtime/replay.mjs';
import { validateUi } from '../ui-check.mjs';
import { verifyExpectations } from './expectation.mjs';
import { authoredTimeDiagnostic } from './contract-time.mjs';
import { productDesign } from './design.mjs';
import { displayLabels } from './labels.mjs';
import { diffRules, needsUi } from './change.mjs';
import { backendActionGuidance, targetAvailabilityDiagnostic } from './action-availability.mjs';
import { draftNotes, normalizeAiDefaults, productDraftPrompt, productReviewPrompt, traceReview } from './product-review.mjs';
import { classifyLane, createCoordLedger } from './coord-ledger.mjs';
import { isCompleteDesign, viewDirection } from './view-design.mjs';
import { applyViewEdits, viewRevisionGuidance } from './view-revision.mjs';
import { includeVisualFoundation } from './visual-foundation.mjs';
import { buildContractPrompt, changePreservationGuidance, changePrompt, contractPrompt, exploreIntakePrompt, intakePrompt, intakeReviewPrompt, questionRevisionPrompt, uiBriefGuidance, uiInteractionGuidance, uiPrompt, viewBindings } from './prompts.mjs';
import { approvedPlanGuidance, assessTurnStrategy, grillMePrompt, isProceedConfirmation, normalizePlanProposal, normalizeThinkingMode, planProposalPrompt } from './thinking-mode.mjs';
import { applyRuleEdits, hasStructuralRuleEdits, isIndependentViewPlan, localRuleContext, localTurnGuidance, planGuidance, splitTurn, turnGuidance } from './route-turn.mjs';
import { applyScopedStyles, retainScopedStyles, styleContext, uiCapabilityGuidance } from './route-view.mjs';
import { checkUiFollowUp } from './route-follow-up.mjs';
import { generationPlan, turnExecution } from './route-plan.mjs';
import { generateNativePresentation } from './presentation-gen.mjs';
import { buildImpactGraph, compileContractDelta, mergeDeltaLabels, MODULAR_DELTA_PROMPT, summarizePreviousContract } from '../dsl/index.mjs';
export { generateNativePresentation } from './presentation-gen.mjs';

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
    // A comma can attach a condition before or after the statement it qualifies.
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

function isCard(raw) {
  try {
    const parsed = JSON.parse(raw);
    return Object.hasOwn(parsed ?? {}, 'decisions') || Object.hasOwn(parsed?.turn ?? {}, 'decisions');
  }
  catch { return /^\s*\{\s*"decisions"\s*:/u.test(raw); } // A truncated card still gets a card revision.
}

// Recognize the new envelope before treating decisions:[] as an invalid legacy card.
function isIntake(raw) {
  try {
    const value=JSON.parse(raw);
    return Object.hasOwn(value ?? {},'brief') || (Array.isArray(value?.decisions) && !value.decisions.length);
  } catch { return /"brief"\s*:/u.test(raw); }
}

function checkCard(decisions, text, saved = false) {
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

function readIntake(value, text) {
  if (!nonempty(value?.brief)) throw problem('QUESTION_INVALID', { diagnostic:{path:'brief',reason:'用非空短文说明与备选无关的业务理解。'} });
  const decisions = Array.isArray(value.decisions) && !value.decisions.length ? [] : checkCard(value.decisions,text);
  return {brief:value.brief.trim(),decisions,evidence:intakeEvidence(text,value.evidence)};
}

async function reviewProduct({ ask, dir, text, reviewContext, coordination, input, trackCall, analysisHandle, effort }) {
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
  const { practices, checks, decisionGuidance, trace } = await reviewContext?.(text, { concepts:notes.concepts }) ?? {};
  const open = notes.open.map((topic, index) => ({ n:index+1, text:topic }));
  const data = { text, draft, ...(open.length && { open }),
    ...(practices !== undefined && { practices }), ...(checks !== undefined && { checks }),
    ...(decisionGuidance !== undefined && { decisionGuidance }) };
  const prompt = decisionGuidance?.length
    ? productReviewPrompt + '\n逐项核对 decisionGuidance 的适用性。只有确实适用、原话尚未决定，且同一操作的两种合理做法会产生实质不同的业务结果时才提问。按影响选择并合并重复分歧，所有来源合计零到四题。'
    : productReviewPrompt;
  const reviewOptions = {
    ...(effort && { effort }),
    ...(analysisHandle && { onCallEnd: facts => analysisHandle.addUsage?.(facts) }),
  };
  const { attempts, ...intake } = await checked({ ask, dir, stage:'productReview', data, parse:parseUnique,
    invalidCode:'PRODUCT_REVIEW_INVALID', prompt,
    retryPrompt:prompt + '\n根据 failure 修正 previousOutput，重新返回完整审查结果。保留原话约束。',
    extraOptions: Object.keys(reviewOptions).length ? reviewOptions : undefined,
    check(value) {
      const result = readIntake(value, text);
      const understanding = traceReview({ text, notes, value, decisions:result.decisions, evidence:intakeEvidence });
      if (understanding) result.understanding = understanding;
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
async function reviewIntake({ ask, dir, reviewReady, text, brief, decisions }) {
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
    // A failed optional lookup must not lose an actionable card. Never turn a
    // meter stop into a successful draft, or infer readiness from bad advice.
    if (context && error.code && !['QUESTION_INVALID','OUTPUT_TRUNCATED','MODEL_ERROR'].includes(error.code)) throw error;
    save(dir,'intake-review-failure.json',{error:context ? error.code ?? 'REVIEW_INVALID' : 'REFERENCE_UNAVAILABLE',retained:decisions.length});
    if (!decisions.length) throw error.code ? error : problem('QUESTION_INVALID');
    return decisions;
  }
}

// A custom reply can refer to a choice by position. Preserve the displayed
// positions without sending the text of unrelated alternatives to either author.
function referredOptions(reply,options,legacy) {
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

function answeredQuestions(questions, answer, replies, legacy) {
  if (replies !== undefined && (!Array.isArray(replies) || replies.length !== questions.length ||
      !replies.every(nonempty) || replies.join('\n') !== answer)) throw problem('ANSWER_REQUIRED');
  return questions.map(({text, source, quote:fragment, options}, index) => {
    // A short UI anchor stays in the audit record. Only a complete clause
    // can be offered as separate evidence when interpreting the reply.
    const [quote] = intakeEvidence(source,[fragment]);
    const reply = replies?.[index] ?? (questions.length===1 ? answer : undefined);
    // A single combined answer has no reliable mapping to individual choices.
    const refs = reply || legacy ? referredOptions(reply ?? answer, options, legacy) : undefined;
    return {text,...(quote && {quote}),...(reply && {answer:reply}),...(refs && {options:refs})};
  });
}

// Stage only explicitly bound, schema-validated names. Each revision replays its own sources.
export function materialize(dir, contract, files) {
  const names = new Set([...contract.commands, ...contract.queries].flatMap(op => op.impl ? [op.impl.extern] : []));
  if (!files || typeof files !== 'object' || Array.isArray(files) || Object.keys(files).length !== names.size ||
    [...names].some(name => !Object.hasOwn(files, name) || !nonempty(files[name]))) throw problem('EXTERN_MISMATCH');
  const externDir = join(dir, 'extern');
  if (names.size) {
    mkdirSync(externDir, { recursive: true });
    for (const name of names) writeFileSync(join(externDir, `${name}.mjs`), files[name]);
  }
  return externDir;
}

// Preserve a clipped first response so we can route a partial question card to its own revision.
async function receive(ask, stage, prompt, data, retry, trackCall, extraOptions) {
  let callId;
  const merged = (trackCall || extraOptions)
    ? { ...(extraOptions ?? {}), ...(trackCall && { onCallId: id => { callId = id; } }) }
    : undefined;
  const tracking = merged && Object.keys(merged).length ? [merged] : [];
  try {
    const raw = await ask(stage,prompt,data,retry,...tracking);
    return { raw, callId };
  }
  catch (error) {
    if (error.code !== 'OUTPUT_TRUNCATED') throw error;
    return { raw: error.previousOutput, truncation: error };
  }
}

async function checked({ ask, stage, prompt, retryPrompt = prompt, dir, data, first, parse = JSON.parse, check, trackCall, extraOptions, attemptOffset = 0, maxRetries = 1, invalidCode = `${stage.toUpperCase()}_INVALID` }) {
  let previousOutput, failure;
  for (let retry = 0; retry <= maxRetries; retry++) {
    let response = first;
    if (retry || first === undefined) {
      const wasTruncated = failure?.code === 'OUTPUT_TRUNCATED';
      const retryData = retry
        ? {
            ...data,
            ...(wasTruncated ? {} : { previousOutput }),
            failure,
          }
        : data;
      const retryOpts = wasTruncated
        ? { ...(extraOptions ?? {}), effort: 'low' }
        : extraOptions;
      const retryInstruction = wasTruncated
        ? `${retryPrompt}\n【紧凑输出要求】请直接输出单行紧凑 JSON（无需换行缩进），保持最小必要测试场景（每实体 1-2 个关键场景），禁止冗长描述，确保一次性完整输出 contract（含 entities/commands/queries/invariants/gaps/sources/scenarios）、labels 与 design。`
        : (retry ? retryPrompt : prompt);
      try { response = await receive(ask, stage, retryInstruction, retryData, retry, trackCall, retryOpts); }
      catch (error) {
        // The first candidate already failed even if a revision could not be obtained.
        if (retry) error.failedStage = stage;
        throw error;
      }
    }
    const attempts = attemptOffset + retry + 1;
    const { raw, truncation } = response;
    try {
      if (truncation) throw truncation;
      return { ...await check(parse(raw), attempts), attempts, ...(response.callId && {callId:response.callId}) };
    } catch (e) {
      if (e.syscall) throw e;
      failure = e.diagnostic ?? (e.code === 'OUTPUT_TRUNCATED'
        ? { code: 'OUTPUT_TRUNCATED', reason: '上一次输出因长度限制被截断，请减少思考并直接输出完整精简的紧凑 JSON 结果（务必包含完整的 queries 和 scenarios）。' }
        : (stage === 'ui' && e.code === 'UI_RECORD_PROJECTION' ? {code:e.code} : String(e)));
      previousOutput = raw;
      save(dir, `${stage}-failure-${attempts}.json`, { failure, previousOutput });
      // Redrawing the same contract cannot supply a missing query projection.
      if (retry >= maxRetries || (stage === 'ui' && failure?.code === 'UI_RECORD_PROJECTION')) throw problem(invalidCode, { attempts, failure });
    }
  }
}

// A detail read can explain a target failure only for the same person, key
// and database state. Never use another person's read to infer eligibility.
function targetDiagnostic(contract, scenario, report, index) {
  const {expected,actual}=report.steps[index];
  const {actor,command,input}=scenario.steps[index];
  if (!command || (expected.code!=='TARGET' && actual.code!=='TARGET')) return;
  const op=contract.commands.find(op=>op.id===command);
  const target=op?.target;
  if (!target || !Number.isSafeInteger(input?.[target.by])) return;
  const {entity,by}=target, id=input[by];
  const candidates=contract.queries.filter(q=>q.entity===entity && q.roles.some(role=>actor.roles.includes(role)));
  const queries=candidates.map(q=>q.id);
  const observations=[];
  for (let j=index-1;j>=0;j--) {
    const step=scenario.steps[j], outcome=report.steps[j].actual;
    if (step.command && outcome.status==='ok') break;
    if (step.id!==id || !queries.includes(step.query) || outcome.status!=='ok' ||
        Object.keys(step.input ?? {}).length || !isDeepStrictEqual(step.actor,actor)) continue;
    observations.unshift({step:j+1,query:step.query,visible:outcome.rows.length>0});
  }
  let queryInputs;
  if (actual.code==='TARGET') {
    // Match relatedContext and caps: a resolved null is passed through, while
    // a required form field with no default is absent before selection.
    const submitted=Object.fromEntries(op.input.map(f=>[f.id,Object.hasOwn(input,f.id) ? input[f.id] : f.default ?? null]));
    const known=Object.fromEntries(op.input.filter(f=>f.id===by || !f.required || Object.hasOwn(f,'default'))
      .map(f=>[f.id,f.id===by ? id : f.default ?? null]));
    function gaps(query,args) {
      const missing=[], invalid=[];
      for (const f of query.input ?? []) {
        const value=Object.hasOwn(args,f.id) ? args[f.id] : f.default ?? null;
        if (validValue(f,value)) continue;
        (value===null ? missing : invalid).push(f.id);
      }
      return {missing,invalid};
    }
    const inputs=candidates.map(q=>({query:q.id,command:gaps(q,submitted),caps:gaps(q,known)}));
    if (inputs.some(({command,caps})=>command.missing.length || command.invalid.length || caps.missing.length || caps.invalid.length)) {
      queryInputs=inputs;
    }
  }
  const hint='按原话先核对该身份在这一步是否还应看到该编号。输入和角色通过后，目标不存在或不再可见时先拒绝 TARGET，只有目标仍可见时才检查 GUARD。若原话要求隐藏，保留拒绝和读取断言，核对自测拒绝码。';
  const inputHint='queryInputs 逐条列出角色允许的同实体查询。command 核对本次实参，caps 核对打开表单前的入参。missing 或 invalid 指出缺失或不符合查询要求的参数。两者为空只说明参数可用，仍须检查该行是否可见。若原话要求可见，在命令中声明并传入该人实际能取得的同名参数，或在既有可见范围内提供可用的查询。表单提交才有的值不能让 cmd.ids 先列出目标，须有一条凭目标键和当时已知条件即可核验的读取路径。';
  return {target:{entity,id,queries,observations,...(queryInputs && {queryInputs})},
    hint:hint+(queryInputs ? inputHint : '若原话要求可见，核对该查询是否正确落实了原有可见条件。')+'保留角色、行条件和读取范围。'};
}

// Diagnose the first divergence in each independent scenario. Later outcomes can
// depend on a failed write. Preserve all assertions and never infer the right answer.
function replayFailure(report,contract,changes) {
  const conflicts=[];
  let first;
  for(const [i,scenario] of report.scenarios.entries()) {
    if (scenario.passed) continue;
    const step=scenario.steps.findIndex(s=>!s.passed);
    const probe=contract.scenarios[i].steps[step];
    const key=scenario.id;
    first ??= {scenario:key,step,...scenario.steps[step]};
    const origin=changes && !Object.hasOwn(changes,key) ? 'previous' : 'submitted';
    const path=changes ? `scenarios.${key}.steps[${step}]` : `scenarios[${i}].steps[${step}]`;
    conflicts.push({key,origin,path,call:probe.command ?? probe.query,
      ...targetDiagnostic(contract,contract.scenarios[i],scenario,step),...(conflicts.length && scenario.steps[step])});
  }
  const reason=conflicts.some(c=>c.origin==='previous')
    ? 'previous 中的旧自测仍然生效。新编号不会覆盖原编号。若本次原话明确改了预期，按原编号完整更新受影响的自测，保留其余步骤和反例。否则修正规则，不能照抄实测结果。'
    : '逐项核对原话和各场景的首次分歧，保留所有未改变的约束和反例。';
  return {...first,conflicts,reason};
}

// Studio alone can receive a non-business follow-up. Never let a declaration
// or a partial update get silently thrown away alongside a control response.
const followUp = `
在已有版本的对话中，先区分用户意图。仅询问当前规则或用法时，只返回 {"feedback":"answer","reply":"简短直接的业务回答"}，用用户的语言，依据已有规则，不推测实时记录、不声称操作已执行。仅调整外观、文案或排版时，返回 {"feedback":"appearance"}。仅限局部改色、字号、间距等不涉及结构、交互和逻辑的小改动，可返回 {"feedback":"appearance","cosmetic":true}。重新设计、改变布局或不确定时省略 cosmetic。涉及权限、可见范围、流程、数据、计算或操作变化时仍按原要求输出业务变更或问题卡。若同时要求调整界面，在业务对象顶层另加 refreshUi:true。`;
function conversationResult(first) {
  if (!first || first.truncation) return;
  let value;
  try { value=parseUnique(first.raw); } catch { return; }
  if (!value || !Object.hasOwn(value,'feedback')) return;
  const size=Object.keys(value).length;
  if (value.feedback==='appearance') {
    if (size===1) return {presentationOnly:true};
    if (size===2 && typeof value.cosmetic==='boolean') return {presentationOnly:true,cosmetic:value.cosmetic};
  }
  if (value.feedback==='answer' && size===2 && nonempty(value.reply)) return {reply:value.reply.trim()};
  throw problem('INVALID_FEEDBACK');
}

// Only these roots hold one boolean expression. A one-element list around
// a prefix expression is redundant here, but not in ensures or in payloads.
// The strict compiler must identify that exact error and accept every edit
// together. Keep the original diagnostic for all other failures.
function validateAuthoredContract(contract, output, dir, attempt) {
  try { return validateContract(contract); }
  catch (error) {
    // One correction must be enough to check both sides of a related insert.
    // Report the actual bindings without silently rewriting any predicate.
    if (error.code==='EXPRESSION' && error.diagnostic?.reason?.startsWith('row ')) {
      const op=contract.commands.find(c=>error.path?.startsWith(c.id+'.'));
      const inserted=op?.effects?.filter(e=>e.op==='insert' && e.entity!==op.target?.entity).map(e=>e.entity);
      if (op?.target && inserted?.length) {
        error.diagnostic.rowScope={target:op.target.entity,inserted,resultIdFrom:op.target.by};
        error.diagnostic.hint='请同时核对 guard、set 和 ensures 中所有 row。顶层始终是目标，成功编号也是目标编号。新增行字段需在集合内读取并核对关联键。只有集合内用深度 1 引用紧邻外层，集合外不要加深度。保留全部业务条件和断言。';
      }
      throw error;
    }
    if (error.diagnostic && /\.actor(?:\.roles(?:\[\d+\])?)?$/u.test(error.path ?? '')) {
      error.diagnostic.declaredRoles = contract.roles;
      error.diagnostic.hint = '每一步 actor.roles 必须是非空的已声明角色数组。保留所有真实的授权、拒绝和例外。若只有一种许可身份，不凭空增加角色测试越权，以原话的实际业务限制验证拒绝。';
    }
    if (error.code === 'CONTRACT' && error.path && !error.path.startsWith('$')) {
      const time = authoredTimeDiagnostic(contract, error.path);
      if (time) {
        error.diagnostic = time;
        throw error;
      }
    }
    if (error.code!=='CONTRACT' || !error.path?.endsWith('[0]')) throw error;
    const roots={commands:'guard',queries:'where',invariants:'check'};
    const paths=[],corrected=structuredClone(contract);
    for (const [group,key] of Object.entries(roots)) {
      if (!Array.isArray(corrected[group])) throw error;
      for (const [index,op] of corrected[group].entries()) {
        const root=op?.[key];
        if (!Array.isArray(root) || root.length!==1 || !Array.isArray(root[0]) || typeof root[0][0]!=='string') continue;
        paths.push('$.'+group+'['+index+'].'+key);
        op[key]=root[0];
      }
    }
    if (!paths.includes(error.path.slice(0,-3))) throw error;
    try { validateContract(corrected); } catch { throw error; }
    save(dir,'contract-normalization-'+attempt+'.json',{paths,failure:error.diagnostic,previousOutput:output});
    return corrected;
  }
}

// For a TYPE rejection the runtime always cites the operation receiving the
// input. Bind missing ids before replay, without inspecting any observed value.
// Other rejection types may cite different rules, e.g. a shared invariant.
function bindTypeAssertions(contract,dir,attempt) {
  const bindings=[];
  for (const [i,scenario] of contract.scenarios.entries()) {
    for (const [j,{command,query,expect}] of scenario.steps.entries()) {
      if (expect.status!=='invalid' || expect.code!=='TYPE' || Object.hasOwn(expect,'ruleId')) continue;
      expect.ruleId=command ?? query;
      bindings.push({path:'scenarios['+i+'].steps['+j+'].expect.ruleId',id:expect.ruleId});
    }
  }
  if (bindings.length) save(dir,'assertion-bindings-'+attempt+'.json',bindings);
}

// The live store never receives scenario.initial. Only reject a missing path we can
// prove structurally. Existing tables, extern writes and guarded inserts may be usable.
export function missingCreationPaths(contract, previous) {
  const reachable = new Set(previous?.contract?.entities?.map(e => e.id));
  let size;
  do {
    size = reachable.size;
    for (const op of contract.commands) {
      if (op.target && !reachable.has(op.target.entity)) continue;
      for (const effect of op.effects ?? []) if (effect.op === 'insert') reachable.add(effect.entity);
      if (op.impl) for (const key of op.modifies) reachable.add(key.split('.')[0]);
    }
  } while (reachable.size > size);
  const missing = new Map();
  for (const {id,target} of contract.commands) {
    if (!target || reachable.has(target.entity)) continue;
    if (!missing.has(target.entity)) missing.set(target.entity, []);
    missing.get(target.entity).push(id);
  }
  return Array.from(missing, ([entity,commands]) => ({entity,commands}));
}

function checkCreationPaths(contract, previous) {
  const targets = missingCreationPaths(contract, previous);
  if (!targets.length) return;
  throw problem('NO_CREATION_PATH', {diagnostic:{code:'NO_CREATION_PATH', targets,
    hint:'场景 initial 只用于测试。真实空库中这些目标无法创建。请为授权身份提供从首次业务动作开始的创建路径，用无 initial 的场景验证首次写入、读取和后续操作。保留业务限制，勿伪造初始数据或为此放开权限。'}});
}

// A page cannot recover a row key from an input name. Only prove absence:
// any shared role and matching projection can work, including an extern read.
export function missingTargetProjections(contract) {
  const missing = [];
  for (const {id, roles, target} of contract.commands) {
    if (!target) continue;
    const queries = contract.queries.filter(q => q.entity === target.entity && q.where !== false && q.roles.some(r => roles.includes(r)));
    if (!queries.some(q => q.fields.includes('_id'))) {
      missing.push({command:id, ...target, queries:queries.map(q => q.id)});
    }
  }
  return missing;
}

// Compare the two authored contracts outside the requested projection and its
// exact row assertions. Never add a field locally or weaken the replay.
function projectionBasis(contract, extern, eligible) {
  const copy = structuredClone(contract);
  for (const q of copy.queries) if (eligible.has(q.id)) q.fields = q.fields.filter(f => f !== '_id');
  for (const scenario of copy.scenarios) for (const step of scenario.steps) {
    if (eligible.has(step.query)) for (const row of step.expect.rows ?? []) delete row._id;
  }
  return {contract:copy, extern};
}

function mergeAiDefaults(previousDefaults, authoredDefaults, revokeDefault) {
  const byId = new Map();
  for (const item of normalizeAiDefaults(previousDefaults, { limit: 16 })) {
    byId.set(item.id.toLowerCase(), { ...item });
  }
  for (const item of normalizeAiDefaults(authoredDefaults, { limit: 16 })) {
    byId.set(item.id.toLowerCase(), { ...item });
  }
  if (revokeDefault?.id) {
    const key = String(revokeDefault.id).trim().toLowerCase();
    const existing = byId.get(key);
    if (existing) existing.active = false;
    else if (typeof revokeDefault.id === 'string' && revokeDefault.id.trim()) {
      const normalized = normalizeAiDefaults([{
        id: revokeDefault.id,
        label: revokeDefault.label || revokeDefault.id,
        summary: revokeDefault.summary || revokeDefault.label || revokeDefault.id,
        ruleRefs: revokeDefault.ruleRefs ?? [],
        active: false,
      }], { limit: 1 });
      if (normalized[0]) byId.set(key, normalized[0]);
    }
  }
  return [...byId.values()];
}

export async function generateCandidate({ ask, text: rawText, attachmentsContext, intake = false, designReview = false, reviewContext, reviewReady, conversation = false, previous, selection, selectedTarget = null, answer, resume, answers, confirmProceed = false, dir, now, sources = [], authoring = 'rdl', orchestration, revokeDefault, onLedgerEvent, ledger: externalLedger, thinkingMode: rawThinkingMode, approvedPlan, historyScope, priorFailure, enablePlanGate = false, teamworkMinModules = 2, maxSelfHealRounds = 2 }) {
  const explicitThinkingMode = normalizeThinkingMode(rawThinkingMode);
  const planNote = approvedPlanGuidance(approvedPlan);
  if (!['rdl','thin'].includes(authoring)) throw problem('AUTHORING_UNKNOWN');
  const text = nonempty(rawText) ? rawText
    : revokeDefault?.id ? `停用 AI 默认项：${revokeDefault.label || revokeDefault.id}，保留全部用户已确认规则。` : rawText;
  const strategyDecision = assessTurnStrategy({
    text, previous, selection, selectedTarget, reviewContext, answers, resume, confirmProceed, approvedPlan, historyScope, priorFailure, enablePlanGate, teamworkMinModules,
    revokeDefault: Boolean(revokeDefault?.id),
  });
  const effectiveGrillMe = explicitThinkingMode === 'grill-me' || (explicitThinkingMode === 'standard' && strategyDecision.triggerGrillMe);
  const effectivePlanGate = explicitThinkingMode === 'plan' || (explicitThinkingMode === 'standard' && strategyDecision.triggerPlanGate);
  const boost = explicitThinkingMode === 'boost' || (explicitThinkingMode === 'standard' && strategyDecision.triggerBoost);
  // Keep initial drafting lean so thinking tokens never starve complex multi-entity JSON output;
  // reserve extra self-heal retries via checked(maxRetries) instead of burning 25k reasoning tokens blind.
  const boostEffort = boost ? 'low' : undefined;
  const ledger = externalLedger ?? ((orchestration || onLedgerEvent) ? createCoordLedger({ onEvent: onLedgerEvent ?? orchestration?.onLedgerEvent }) : undefined);
  const strategyMeta = {
    shape: strategyDecision.shape,
    topology: strategyDecision.topology,
    activeStrategies: strategyDecision.activeStrategies,
    reasons: strategyDecision.reasons,
  };
  // 1-hop picked-element pure style fast-lane: bypass heavy rule-authoring completely
  // and route straight into native Presentation (P) patch.
  if (selectedTarget?.target && previous?.presentation && strategyDecision.signals.isPickedStyleFastLane) {
    save(dir, 'request.json', { text, selection, selectedTarget });
    ledger?.record({
      lane: 'lane-1-presentation',
      agent: 'coordinator',
      kind: 'route',
      status: 'completed',
      strategyDecision: strategyMeta,
      edgeType: 'artifact',
      reusedArtifacts: ['contract', 'data'],
      summary: `Picked element "${selectedTarget.target}" style edit routed 1-hop to native Presentation (P) patch.`,
    });
    return {
      presentationOnly: true,
      cosmetic: true,
      directStyleApply: true,
      route: { view: true },
      strategyDecision,
      ...(ledger && { ledger }),
    };
  }
  const thin = authoring === 'thin';
  const trackCall = Boolean(orchestration?.acceptContract);
  const interactive = conversation && !!previous;
  const compact = orchestration && previous && !resume && !boost;
  const compiler = thin ? await import('./thin.mjs') : null;
  const baseContractPrompt = buildContractPrompt({ includeClarification: !resume });
  const standardPrompt = thin
    ? [(await import('./thin-prompt.mjs')).thinPrompt, backendActionGuidance(), previous && changePreservationGuidance].filter(Boolean).join('\n')
    : !orchestration && (selection || previous)
      ? (resume ? `${baseContractPrompt}\n本次为改口。previous 是当前工作版，selection 是用户选中记录的实体与编号，仅提供上下文，选择本身不执行写入。以本轮原话为准，只改涉及的规则。保留其他行为、来源、角色、接口编号与输入输出，现有实体及字段声明按原样保留。只有用户明确要求记录新信息且现有结构无法承载时才增加实体或字段，新增字段按原话给出兼容旧数据的默认值或允许为空，不能替历史数据编造业务值。${changePreservationGuidance} 仍输出完整契约。` : changePrompt)
      : baseContractPrompt;
  const revokeGuidance = revokeDefault?.id
    ? `\n本轮是停用单个 AI 默认项（id=${revokeDefault.id}${revokeDefault.label ? `，名称=${revokeDefault.label}` : ''}${revokeDefault.ruleRefs?.length ? `，关联规则=${revokeDefault.ruleRefs.join(', ')}` : ''}）。只移除或停用该默认项引入的约束，严格保留全部用户原话和回答已确认的业务规则与数据兼容。`
    : '';
  const buildFullPrompt = ({ includeClarification = true } = {}) => {
    const chosenContractPrompt = thin
      ? standardPrompt
      : !includeClarification
        ? buildContractPrompt({ includeClarification: false })
        : standardPrompt;
    return orchestration ? [turnGuidance,
      '交可运行的业务稿或必要的问题卡。可同时附 turn.reply、turn.view:true（宿主会独立安排制页）。可在顶层附 0 到 2 项轻量可逆的 aiDefaults:[{id,label,summary,ruleRefs}]，严禁将其混入 sources。',
      planGuidance, previous && !thin && 'previous.contract 是基版。只改本轮涉及的部分。保留实体、字段、接口、来源、兼容旧数据及未变行为。',
      previous && !thin && changePreservationGuidance, revokeGuidance, chosenContractPrompt].filter(Boolean).join('\n')
      : interactive && !resume ? chosenContractPrompt + revokeGuidance + followUp : chosenContractPrompt + revokeGuidance;
  };
  const fullPrompt = buildFullPrompt({ includeClarification: !resume });
  const firstPrompt = (compact ? localTurnGuidance + revokeGuidance : fullPrompt) + planNote;
  const continueDraft = '\n本阶段需要可执行稿或一项必须由用户决定的分歧。pendingTurn 是前次已提出的局部结果或安排，依据本轮原话保留有效部分。';
  // Expanded authoring sees the old editable artifact and its fixtures. The
  // compact request uses one set of compiled anchors in either authoring mode.
  function fullContext() {
    if (!previous) return {};
    const {contract,extern,labels,design}=previous;
    return thin ? {previous:compiler.editableDraft(previous),history:contract.sources.map(s=>s.text)}
      : {previous:{contract,...(extern && {extern}),...(labels && {labels}),...(design && {design})}};
  }
  const context = compact ? {previous:localRuleContext(previous)} : fullContext();
  if (orchestration) {
    context.historyScope = historyScope && typeof historyScope === 'object'
      ? { workingVersion: previous ? 'available' : 'none', existingRecords: 'unknown', ...historyScope }
      : { workingVersion: previous ? 'available' : 'none', existingRecords: 'unknown' };
    context.capabilities = ['verify','render','inspectView',...(previous && orchestration.preserve ? ['preserve'] : [])];
    const known = new Set(previous?.contract.sources.map(source=>source.text));
    const historyEvidence = sources.filter(source=>!known.has(source.text) || source.options || source.kind==='question')
      .map(({text,options,kind})=>({text,...(kind==='question' && {kind}),...(options && {options})}));
    if (historyEvidence.length) context.historyEvidence = historyEvidence;
    const blocks = styleContext(previous?.html);
    if (blocks) context.styleBlocks = blocks;
  } else if (previous && historyScope && typeof historyScope === 'object') {
    context.historyScope = { workingVersion: 'available', existingRecords: 'unknown', ...historyScope };
  }
  const data = { text, ...(Array.isArray(attachmentsContext) && attachmentsContext.length && { attachments: attachmentsContext }), ...context, ...(selection && { selection }), ...(revokeDefault?.id && { revokeDefault }) };
  // Compute Static Impact Graph shield metadata for business evolutions so unaffected modules are explicitly frozen.
  if (previous?.contract && !strategyDecision.signals.isQuestionLike && !strategyDecision.signals.isStyleLike) {
    try {
      const graph = buildImpactGraph(previous.contract, previous.presentation || null);
      const lowerText = String(text || '').toLowerCase();
      const entities = Array.isArray(previous.contract.entities) ? previous.contract.entities : [];
      if (entities.length >= 2) {
        const mentioned = new Set();
        if (selection?.entity) mentioned.add(selection.entity);
        for (const ent of entities) {
          const label = previous.labels?.entities?.[ent.id]?.label || '';
          if (lowerText.includes(String(ent.id).toLowerCase()) || (label && lowerText.includes(String(label).toLowerCase()))) {
            mentioned.add(ent.id);
          }
        }
        if (mentioned.size > 0 && mentioned.size < entities.length) {
          const inScopeEntities = [...mentioned];
          const frozenEntities = entities.map(e => e.id).filter(id => !mentioned.has(id));
          data.impactScope = {
            inScopeEntities,
            frozenEntities,
            nodeCount: graph.nodes.size,
            edgeCount: graph.edges.length,
            note: '仅修改 inScopeEntities 相关规则，frozenEntities 的实体、命令、查询和场景必须保持原样不动。',
          };
          ledger?.record({
            lane: strategyDecision.topology === 'teamwork' ? 'lane-4-structural' : 'lane-3-local-rule',
            agent: 'coordinator',
            kind: 'scope-freeze',
            status: 'completed',
            strategyDecision: strategyMeta,
            edgeType: 'guard',
            reusedArtifacts: frozenEntities.map(id => `frozen:${id}`),
            summary: `Impact Graph isolated ${inScopeEntities.join(', ')}; froze ${frozenEntities.length} module(s): ${frozenEntities.join(', ')}.`,
          });
        }
      }
    } catch { /* non-blocking static graph hint */ }
  }
  // Clarification (grill-me) ALWAYS runs before Plan gate so ambiguous requirements
  // are resolved before proposing a plan or drafting rules.
  if (effectiveGrillMe && !isProceedConfirmation(text, { resume, answers, confirmProceed })) {
    const grillHandle = ledger?.begin({
      lane: 'lane-2-clarify',
      agent: 'product-analyst',
      kind: 'clarify',
      strategyDecision: strategyMeta,
      edgeType: 'ambiguity',
      reusedArtifacts: previous ? ['contract', 'data'] : [],
      summary: 'Running focused grill-me alignment questions.',
    });
    const grillData = { text, ...(previous && { previous: localRuleContext(previous) }), ...(selection && { selection }) };
    const grillOpts = {
      responseFormat: 'json_object',
      effort: 'high',
      ...(grillHandle && { onCallEnd: facts => grillHandle.addUsage?.(facts) }),
    };
    const { attempts: _grillAttempts, ...grilled } = await checked({
      ask, dir, stage: 'productReview', data: grillData, parse: parseUnique,
      invalidCode: 'QUESTION_INVALID', prompt: grillMePrompt,
      retryPrompt: grillMePrompt + '\n根据 failure 修正 previousOutput，重新返回完整问题卡。',
      extraOptions: grillOpts,
      check(value) {
        const brief = nonempty(value?.brief) ? value.brief.trim() : text;
        const decisions = Array.isArray(value?.decisions) && !value.decisions.length
          ? [] : checkCard(value?.decisions, text);
        return { brief, decisions };
      },
    });
    grillHandle?.finish({
      status: grilled.decisions.length ? 'clarifying' : 'completed',
      lane: grilled.decisions.length ? 'lane-2-clarify' : 'lane-4-structural',
      edgeType: grilled.decisions.length ? 'ambiguity' : 'artifact',
      summary: grilled.decisions.length
        ? `Grill-me prepared ${grilled.decisions.length} boundary question(s).`
        : 'Grill-me found no unresolved boundary questions.',
    });
    if (grilled.decisions.length) {
      save(dir, 'questions.json', grilled.decisions);
      return {
        decisions: grilled.decisions,
        brief: grilled.brief,
        thinkingMode: explicitThinkingMode !== 'standard' ? explicitThinkingMode : 'grill-me',
        strategyDecision,
        ...(ledger && { ledger }),
      };
    }
  }
  // Autonomous plan gate (or explicit legacy plan mode): runs AFTER clarification is settled.
  if (effectivePlanGate && !approvedPlan && !isProceedConfirmation(text, { resume, answers, confirmProceed })) {
    const proposed = await generatePlanProposal({
      ask, text, attachmentsContext, previous, selection, dir, reviewContext, onLedgerEvent, ledger, strategyDecision,
    });
    return { ...proposed, strategyDecision };
  }
  // The host may persist a validated question card across separate HTTP requests.
  const cold = (intake || designReview) && !previous && !selection && !resume;
  const analysisHandle = cold ? ledger?.begin({
    lane: 'lane-4-structural',
    agent: 'product-analyst',
    kind: 'analysis',
    strategyDecision: strategyMeta,
    edgeType: 'artifact',
    summary: designReview ? 'Analyzing initial request and reference practices.' : 'Analyzing initial user request.',
  }) : undefined;
  const reviewed = cold && designReview ? await reviewProduct({ask,dir,text,reviewContext,input:data,coordination:Boolean(orchestration),trackCall,analysisHandle,effort:boostEffort}) : undefined;
  const product = reviewed?.first ? undefined : reviewed;
  analysisHandle?.finish({
    status: product?.decisions?.length ? 'clarifying' : 'completed',
    lane: product?.decisions?.length ? 'lane-2-clarify' : 'lane-4-structural',
    edgeType: product?.decisions?.length ? 'ambiguity' : 'artifact',
    summary: product?.decisions?.length ? `Prepared ${product.decisions.length} clarification question(s).` : 'Completed initial product analysis.',
  });
  const firstExtraOpts = boostEffort ? { effort: boostEffort } : undefined;
  let first = reviewed?.first ?? (resume || product ? undefined : cold
    ? await receive(ask,'intake',orchestration ? firstPrompt : intakePrompt,orchestration ? data : {text},undefined,trackCall,firstExtraOpts)
    : await receive(ask,'contract',firstPrompt,data,undefined,trackCall,firstExtraOpts));
  let route, patchCandidate, structuralRevision, expanded;
  if (orchestration && first && !first.truncation) {
    let value, turn;
    try {
      value = parseUnique(first.raw);
      turn = splitTurn(value);
    } catch { /* Keep the raw attempt for checked correction. */ }
    route = turn?.route;
    patchCandidate = Boolean(value && Object.hasOwn(value,'ruleEdits'));
    structuralRevision = compact && patchCandidate && hasStructuralRuleEdits(value.ruleEdits,previous.contract);
    if (route && !Object.keys(turn.output).length) {
      const needsRules = route.plan?.tasks?.some(({use})=>use === 'verify' || use === 'preserve');
      const independentView = isIndependentViewPlan(route);
      if ((route.view || independentView) && !needsRules) {
        if (!previous?.html) throw problem('UI_EDIT_BASE_REQUIRED');
        save(dir,'request.json',{text,selection});
        return { presentationOnly:true, route, strategyDecision, ...(route.reply && {note:route.reply}), ...(ledger && { ledger }) };
      }
      if (route.reply && !route.plan) {
        save(dir,'request.json',{text,selection});
        return { reply:route.reply, strategyDecision, ...(ledger && { ledger }) };
      }
      first = undefined;
      if (compact) {
        expanded = true;
        Object.assign(data,fullContext(),{pendingTurn:route});
        first = await receive(ask,'contract',fullPrompt+continueDraft,data,undefined,trackCall);
        if (!first.truncation && isCard(first.raw)) {
          try { route = { ...route, ...splitTurn(parseUnique(first.raw)).route }; }
          catch { /* The normal question-card validator handles correction. */ }
        }
      } else {
        Object.assign(data,{pendingTurn:route});
      }
    }
  }
  let decisions=[], ready=false, reviewing=false;
  if (product) {
    data.brief = product.brief;
    if (product.evidence.length) data.evidence = product.evidence;
    decisions = product.decisions;
    ready = !decisions.length;
  } else if (cold && first && isIntake(first.raw)) {
    const initial = await checked({ask,dir,first,stage:'question',data:{text},parse:parseUnique,
      prompt:intakePrompt+'\n根据 failure 一次修正 previousOutput，返回完整的 brief 和 decisions。保留原问题意图，不代答、不删题。',
      check:value=>readIntake(value,text)});
    const {brief,evidence}=initial;
    save(dir,'intake.json',{brief,evidence,decisions:initial.decisions});
    decisions=await reviewIntake({ask,dir,reviewReady,text,brief,decisions:initial.decisions});
    data.brief=brief;
    if (evidence.length) data.evidence=evidence;
    ready=!decisions.length;
    first=undefined;
  } else if (cold && first && !first.truncation && !isCard(first.raw)) {
    // A direct contract in an earlier recording still runs through all the normal
    // checks. The new intake can only forward exact excerpts, never a synthetic answer.
    let value;
    try { value=parseUnique(first.raw); } catch { /* the checked attempt below retains the raw diagnostic */ }
    if (value?.ready===true) {
      const quotes=intakeEvidence(text,value.evidence);
      if (quotes.length) data.evidence=quotes;
      const reviewContext=reviewReady?.(text);
      const reviewIds=reviewContext?.practices?.map(p=>p.id) ?? [];
      save(dir,'intake.json',{ready:true,evidence:quotes,...(reviewContext && {review:reviewIds, ...(reviewContext.review && {reviewQuestion:reviewContext.review})})});
      first=undefined;
      if (reviewContext) {
        reviewing=true;
        // A practice may expose a missing decision. Never forward it to the
        // author or to independent verification as if the person had said it.
        const instruction=exploreIntakePrompt+'\n现在只复核 practices 或 review 指出的业务分歧。个人自用、可以重新开始、操作简单，均不能证明用户已选择一种会改变结果的规则。若适用且原话尚未决定，请只问这一件事。首项准确写出建议的条件、例外和结果。用户已说明做法、没有对应业务或不适用时返回 ready，不要代替用户作答。';
        const review=await receive(ask,'advice',instruction,{text,...reviewContext});
        let confirmed=false;
        try { confirmed=!review.truncation && !isCard(review.raw) && parseUnique(review.raw)?.ready===true; } catch { /* validate as a card below */ }
        if (!confirmed) first=review;
      }
      ready=!first;
    }
  }
  const intent = interactive && !expanded && conversationResult(first);
  if (intent) {
    save(dir,'request.json',{text,selection});
    return { ...intent, strategyDecision, ...(ledger && { ledger }) };
  }
  if (resume) {
    decisions = checkCard(resume.decisions, text, true);
    if (!nonempty(resume.answer)) throw problem('ANSWER_REQUIRED');
    data.answer = resume.answer;
    if (!previous && !selection && nonempty(resume.brief)) data.brief=resume.brief;
  } else if (first && (isCard(first.raw) || reviewing)) {
    const card = await checked({ ask, stage: 'question', prompt: questionRevisionPrompt, data, dir, first, parse:parseUnique,
      check: value => {
        const { output } = orchestration ? splitTurn(value) : { output: value };
        return { decisions: checkCard(output?.decisions, text) };
      } });
    decisions = card.decisions;
  }
  const guidance = data.brief ? {brief:data.brief} : {};
  const designRecord = product ? { productDraft:product.draft, ...(product.removed !== undefined && {removed:product.removed}),
    ...(product.understanding && {understanding:product.understanding}), ...(product.knowledge && {knowledge:product.knowledge}),
    ...(product.aiDefaults?.length && {aiDefaults:product.aiDefaults}) } : {};
  if (decisions.length && !resume) {
    save(dir, 'questions.json', decisions);
    if (!answer) return { decisions, ...guidance, ...designRecord, strategyDecision, ...(route?.reply && {note:route.reply}), ...(ledger && { ledger }) };
    data.answer = await answer(structuredClone(decisions));
    if (!nonempty(data.answer)) throw problem('ANSWER_REQUIRED');
    first = undefined;
  }
  if (decisions.length) {
    const legacyOptions = !data.brief && !(orchestration && resume?.replies);
    data.decisions = answeredQuestions(decisions,data.answer,resume?.replies,legacyOptions);
  }
  save(dir, 'request.json', { text, decisions, answer: data.answer, selection, ...guidance, ...(resume?.replies && {replies:resume.replies}) });
  let submitted, projection, refreshUi=false, authoredAiDefaults=[];
  function check(output, attempt, amendment) {
    authoredAiDefaults = [];
    const turn = orchestration ? splitTurn(output) : {output};
    let raw=turn.output;
    if (orchestration && turn.route && (!raw || !Object.keys(raw).length)) {
      throw problem('CONTRACT_REQUIRED', { diagnostic:{ code:'CONTRACT_REQUIRED', path:'turn',
        reason:'本阶段已提供完整起稿资料，不能只返回 turn 计划或说明。请在同一 JSON 对象中提交完整可执行业务稿或必要的问题卡。' } });
    }
    const wantsRefresh = (interactive || orchestration) && raw?.refreshUi===true;
    const hasAiDefaults = raw && typeof raw === 'object' && !Array.isArray(raw) && Object.hasOwn(raw, 'aiDefaults');
    if (wantsRefresh || hasAiDefaults) {
      raw={...raw};
      if (wantsRefresh) delete raw.refreshUi;
      if (hasAiDefaults) {
        authoredAiDefaults = normalizeAiDefaults(raw.aiDefaults);
        delete raw.aiDefaults;
      }
    }
    const edits = orchestration && Object.hasOwn(raw ?? {},'ruleEdits');
    const isModularDelta = Boolean(!thin && previous?.contract && raw && typeof raw === 'object' && Object.hasOwn(raw, 'contractDelta'));
    if (attempt === 2 && structuralRevision && edits) {
      throw problem('RULE_EDIT_INVALID',{diagnostic:{code:'RULE_EDIT_INVALID',path:'ruleEdits',
        reason:'本轮涉及结构变更，须提交 contractDelta 或完整可执行业务稿。'}});
    }
    const editSources = resume?.replies?.length ? [text, ...resume.replies] : [text, data.answer];
    const wasLocalPatch = Boolean(submitted && Object.hasOwn(submitted, 'ruleEdits'));
    const editBase = (attempt === 'alignment' && amendment?.contract && !wasLocalPatch) ? amendment : previous;
    let deltaLabels = raw?.labels;
    let value;
    if (edits) {
      value = applyRuleEdits(editBase, raw, editSources);
    } else if (isModularDelta) {
      const compiledDelta = compileContractDelta(previous.contract, raw.contractDelta, editSources);
      deltaLabels = mergeDeltaLabels(previous.labels, raw.labels);
      const mergedDesign = raw.design
        ? { ...raw.design, ...(compiledDelta.subsystems?.length ? { subsystems: compiledDelta.subsystems } : {}) }
        : (compiledDelta.subsystems?.length ? { subsystems: compiledDelta.subsystems } : undefined);
      value = {
        contract: compiledDelta.contract,
        extern: { ...(previous.extern ?? {}), ...(raw.extern ?? {}) },
        labels: deltaLabels,
        ...(mergedDesign && { design: mergedDesign }),
      };
      ledger?.record({
        lane: 'lane-4-structural',
        agent: 'coordinator',
        kind: 'scope-freeze',
        status: 'completed',
        edgeType: 'guard',
        reusedArtifacts: compiledDelta.summary.frozenEntities.map(id => `frozen:${id}`),
        summary: `Modular delta compiled: +${compiledDelta.summary.addedEntities} entities, +${compiledDelta.summary.addedCommands} cmds, froze ${compiledDelta.summary.frozenEntities.length} untouched entity(s).`,
      });
    } else {
      value = thin ? compiler.compileDraft(raw,{previous,text,answer:data.answer},amendment) : raw;
    }
    submitted = raw;
    const contract = thin && !edits ? validateContract(value?.contract ?? value) : validateAuthoredContract(value?.contract ?? value, output, dir, attempt);
    if (!contract.scenarios.length) throw problem('EMPTY_SCENARIOS');
    // Studio's conversational input permits shorthand. Batch RDL archives keep
    // their strict submitted assertions and original correction sequence.
    if (conversation && !thin) bindTypeAssertions(contract,dir,attempt);
    if (data.brief) {
      const originals=new Set([text,data.answer,...(resume?.replies ?? [])]);
      const invalid=contract.sources.findIndex(source=>!originals.has(source.text));
      if (invalid!==-1) throw problem('MISSING_SOURCE',{diagnostic:{path:`sources[${invalid}].text`,
        reason:'来源只能逐条原样使用 text 和实际回答。不能引用 brief、提问、未选项、参考资料或自行改写的内容。'}});
    }
    const quoted = quote => contract.sources.some(s => s.text.includes(quote));
    const individual = resume?.replies?.length > 1 && resume.replies.every(reply => contract.sources.some(s => s.text===reply));
    if (!quoted(text) || (data.answer && !quoted(data.answer) && !individual)) throw problem('MISSING_SOURCE');
    const extern = value.extern ?? {};
    const externDir = materialize(join(dir, `attempt-${attempt}`), contract, extern);
    // Diagnose a missing key before replay can suggest removing it from an accurate assertion.
    checkCreationPaths(contract, previous);
    if (projection && attempt === 2 && !isDeepStrictEqual(projection.basis, projectionBasis(contract,extern,projection.eligible))) {
      throw problem('PROJECTION_SCOPE_CHANGED', {diagnostic:{code:'PROJECTION_SCOPE_CHANGED',reason:'投影纠正改变了原有规则、授权、其他字段或自测。'}});
    }
    const targets = contract.gaps.length ? [] : missingTargetProjections(contract);
    if (targets.length) {
      const eligible = new Set(targets.flatMap(t => t.queries));
      if (attempt === 1) projection = {eligible,basis:projectionBasis(contract,extern,eligible)};
      throw problem('NO_TARGET_PROJECTION', {diagnostic:{code:'NO_TARGET_PROJECTION',targets,
        hint:'target.by 只指定输入名，值取目标行的系统 _id。只在已有授权查询的 query.fields 中显式补 _id，同步修正对应自测 expect.rows。不得猜编号、改变授权或过滤、增加其他字段或删减自测。没有合法路径时保留失败。'}});
    }
    const report = replay(contract, contract.scenarios, { now, externDir });
    if (!report.passed) {
      const revisedScenarios = edits ? Object.fromEntries(raw.ruleEdits.filter(({at})=>at[0]==='scenarios').map(({at})=>[at[1],true]))
        : thin ? raw.scenarios ?? {} : undefined;
      const diagnostic=replayFailure(report,contract,revisedScenarios);
      const time = thin ? undefined : authoredTimeDiagnostic(contract);
      if (time) diagnostic.time = time;
      throw problem('REPLAY_FAILED',{diagnostic});
    }
    const availability = targetAvailabilityDiagnostic(contract, report, attempt === 2 ? check.availabilityScenarios : undefined);
    if (availability) {
      if (attempt === 1) check.availabilityScenarios = contract.scenarios;
      throw problem(availability.code, { diagnostic: availability });
    }
    const labels = displayLabels(contract, previous?.labels, amendment?.labels, deltaLabels);
    // A business revision must not inherit a stale description from an older version.
    const design = productDesign(contract,raw?.design);
    if (attempt !== 'alignment' && turn.route) route = { ...route, ...turn.route };
    refreshUi ||= wantsRefresh;
    if (edits) save(dir,'rule-edits.json',{attempt, paths:raw.ruleEdits.map(edit => edit.at)});
    return { contract, extern, report, externDir, ...(labels && {labels}), ...(design && {design}) };
  }
  const answered = decisions.length ? '\ndecisions 按原顺序给出问题和实际回答。问题只帮助理解回答，options 只解读明确的选项引用。问题中预设的动作、状态和权限，原话或实际回答未确认就不落实。自由回答只确认其实际表达的内容。保留所有回答原文及既有约束，纠偏同样遵守。' : '';
  const citation = !thin && resume?.replies?.length > 1
    ? '\n多题回答须逐题保留原文。每一题的 answer 分别作为 contract.sources 中独立的一条 text，不拼接，不改写。每个命令、查询、整体约束通过 sources 只引用实际决定其行为的回答和原始需求，不能无差别引用全部回答。'
    : '';
  const guidanceRules = data.brief ? '\nbrief 仅为模型提出的产品建议，结合它设计可操作的流程、可观察的结果和界面。原话及实际回答优先，最新改口覆盖冲突的建议。不能据此新增业务条件或写入来源，不得把建议、问题、未选项当成已确认需求。已结束澄清，直接输出契约。' : '';
  let escalatedFrom;
  if (structuralRevision) {
    escalatedFrom = 'lane-3-local-rule';
    ledger?.record({
      lane: 'lane-4-structural',
      escalatedFrom: 'lane-3-local-rule',
      agent: 'coordinator',
      kind: 'escalation',
      status: 'completed',
      strategyDecision: strategyMeta,
      edgeType: 'replan',
      replanInserted: true,
      reusedArtifacts: previous ? ['data'] : [],
      summary: 'Detected structural change inside ruleEdits; escalated to lane-4-structural.',
    });
  }
  const revisePatch = compact && first && patchCandidate && !structuralRevision;
  if (compact && !expanded && !revisePatch) {
    Object.assign(data,fullContext(),(!first || structuralRevision) && route ? {pendingTurn:route} : {});
  }
  const continuation = !orchestration ? '' : structuralRevision
    ? '\nprevious 已含完整起稿资料。previousOutput 的局部提案未应用。按 failure 和本轮原话直接提交完整可执行业务稿，保留有效的独立页面任务和未涉及的原规则。不要再提交局部补丁或只用计划索要资料。'
    : revisePatch ? '\n按诊断修正同一基版上的 ruleEdits，保留本轮仍有效的各项要求。'
      : continueDraft;
  const clarificationAnswered = Boolean(product || decisions.length || resume);
  const effectiveFullPrompt = clarificationAnswered ? buildFullPrompt({ includeClarification: false }) : fullPrompt;
  const useModularDeltaPrompt = Boolean(
    previous?.contract
    && !thin
    && !revisePatch
    && !compact
    && !first
    && !revokeDefault?.id
    && (previous.contract.entities?.length ?? 0) >= 2,
  );
  const draftData = useModularDeltaPrompt
    ? {
        text,
        ...(data.attachments && { attachments: data.attachments }),
        ...(data.decisions && { decisions: data.decisions }),
        ...(data.answer && { answer: data.answer }),
        ...(data.selection && { selection: data.selection }),
        ...(data.impactScope && { impactScope: data.impactScope }),
        previousSummary: summarizePreviousContract(previous),
      }
    : data;
  const drafting = useModularDeltaPrompt
    ? MODULAR_DELTA_PROMPT + answered + planNote
    : (revisePatch ? localTurnGuidance + revokeGuidance : effectiveFullPrompt) +
      (ready ? '\n已完成首轮业务梳理。依据完整 text 交可运行的业务稿及同级 labels、design，保留所有约束。evidence 仅是原文摘录，不代表额外确认。' : answered+citation) + guidanceRules + planNote + continuation;
  const draftLane = revisePatch ? 'lane-3-local-rule' : 'lane-4-structural';
  const draftHandle = ledger?.begin({
    lane: draftLane,
    agent: 'contract-author',
    kind: 'draft',
    summary: revisePatch ? 'Drafting local rule patch.' : useModularDeltaPrompt ? 'Drafting modular contractDelta patch.' : 'Drafting full executable contract.',
  });
  const draftOpts = {
    ...(useModularDeltaPrompt && { responseFormat: 'json_object' }),
    ...(boostEffort && { effort: boostEffort }),
    ...(draftHandle && { onCallEnd: facts => draftHandle.addUsage?.(facts) }),
  };
  const contractMaxRetries = boost ? Math.max(1, Math.min(3, Number(maxSelfHealRounds) || 2)) : 1;
  let checkedResult;
  try {
    checkedResult = await checked({ ask, stage:'contract', prompt:drafting, data: draftData, dir, first, parse:parseUnique, check, trackCall, maxRetries: contractMaxRetries, extraOptions: Object.keys(draftOpts).length ? draftOpts : undefined });
  } catch (error) {
    // Auto-escalation safety valve: when lane-3-local-rule fails RULE_EDIT_INVALID after retry,
    // escalate in-flight to lane-4-structural with full authoring context instead of failing 409.
    if (orchestration && revisePatch && error.code === 'CONTRACT_INVALID' && error.failure?.code === 'RULE_EDIT_INVALID') {
      draftHandle?.finish({ status: 'failed', summary: `Local patch failed: ${error.failure.code}` });
      escalatedFrom = 'lane-3-local-rule';
      ledger?.record({
        lane: 'lane-4-structural',
        escalatedFrom: 'lane-3-local-rule',
        agent: 'coordinator',
        kind: 'escalation',
        status: 'completed',
        refs: error.failure?.path ? [error.failure.path] : [],
        strategyDecision: strategyMeta,
        edgeType: 'replan',
        replanInserted: true,
        reusedArtifacts: previous ? ['data'] : [],
        summary: 'Local ruleEdits failed after retry; auto-escalated to lane-4-structural.',
      });
      const escHandle = ledger?.begin({
        lane: 'lane-4-structural',
        escalatedFrom: 'lane-3-local-rule',
        agent: 'contract-author',
        kind: 'draft',
        edgeType: 'replan',
        replanInserted: true,
        summary: 'Drafting escalated full contract after local ruleEdits failure.',
      });
      Object.assign(data, fullContext(), route ? { pendingTurn: route } : {});
      const escPrompt = effectiveFullPrompt + (ready ? '' : answered + citation) + guidanceRules + planNote +
        '\n局部 ruleEdits 连续未通过校验，已自动升级为完整结构修订。previous 已含完整起稿资料，请直接提交完整可执行业务稿；若仍存在未决业务分歧则交 decisions 问题卡。';
      const escOpts = {
        ...(boostEffort && { effort: boostEffort }),
        ...(escHandle && { onCallEnd: facts => escHandle.addUsage?.(facts) }),
      };
      const escExtra = Object.keys(escOpts).length ? escOpts : undefined;
      let escResponse;
      try {
        escResponse = await receive(ask, 'contract', escPrompt, { ...data, failure: error.failure }, 1, trackCall, escExtra);
      } catch (escRecvErr) {
        escHandle?.finish({ status: 'failed', summary: `Escalated draft request failed: ${escRecvErr.code ?? 'MODEL_ERROR'}` });
        throw escRecvErr;
      }
      if (escResponse.truncation) {
        escHandle?.finish({ status: 'failed', summary: 'Escalated draft truncated.' });
        throw problem('CONTRACT_INVALID', { attempts: (error.attempts ?? 2) + 1, failure: escResponse.truncation.diagnostic ?? String(escResponse.truncation) });
      }
      if (isCard(escResponse.raw)) {
        try {
          const cardVal = parseUnique(escResponse.raw);
          const { output: cardOut, route: cardRoute } = splitTurn(cardVal);
          const cardDecisions = checkCard(cardOut?.decisions, text);
          save(dir, 'questions.json', cardDecisions);
          escHandle?.finish({ status: 'completed', lane: 'lane-2-clarify', summary: `Escalated draft raised ${cardDecisions.length} clarification question(s).` });
          return { decisions: cardDecisions, ...guidance, ...designRecord, ...(cardRoute?.reply && { note: cardRoute.reply }), escalatedFrom, strategyDecision, ...(ledger && { ledger }) };
        } catch (cardErr) {
          if (cardErr.syscall) {
            escHandle?.finish({ status: 'failed', summary: `Escalated card write failed: ${cardErr.code ?? 'IO_ERROR'}` });
            throw cardErr;
          }
          const cardFail = cardErr.diagnostic ?? String(cardErr);
          save(dir, 'contract-failure-escalation.json', { failure: cardFail, previousOutput: escResponse.raw });
          escHandle?.finish({ status: 'failed', summary: `Escalated clarification card invalid: ${cardErr.code ?? 'QUESTION_INVALID'}` });
          throw problem('CONTRACT_INVALID', { attempts: (error.attempts ?? 2) + 1, failure: cardFail });
        }
      }
      try {
        const escChecked = await checked({
          ask, stage: 'contract', prompt: escPrompt, data, dir, first: escResponse,
          parse: parseUnique, check, trackCall, extraOptions: escExtra, attemptOffset: error.attempts ?? 2,
          invalidCode: 'CONTRACT_INVALID',
        });
        checkedResult = { ...escChecked, attempts: (error.attempts ?? 2) + (escChecked.attempts - (error.attempts ?? 2)) };
        escHandle?.finish({ status: 'completed', summary: 'Escalated full contract passed validation and self-test replay.' });
      } catch (escErr) {
        escHandle?.finish({ status: 'failed', summary: `Escalated full contract failed: ${escErr.code ?? 'CONTRACT_INVALID'}` });
        throw escErr;
      }
    } else {
      draftHandle?.finish({ status: 'failed', summary: `Contract draft failed: ${error.code ?? 'CONTRACT_INVALID'}` });
      throw error;
    }
  }
  const {callId,...result} = checkedResult;
  draftHandle?.finish({ status: 'completed', summary: 'Contract passed validation and self-test replay.' });
  const mergedDefaults = mergeAiDefaults(previous?.aiDefaults, [...(product?.aiDefaults ?? []), ...authoredAiDefaults], revokeDefault);
  const history = [...sources, { text }];
  if (decisions.length) {
    for (const {text,options,answer} of data.decisions) {
      history.push({text,kind:'question',...(options && {options})});
      if (answer) history.push({text:answer});
    }
    // A single free-form answer to several questions has no reliable line boundaries.
    if (!data.decisions[0].answer) history.push({text:data.answer});
  }
  const revise = async (failure, send = ask, current) => {
    const active = current?.contract ? current : result;
    const isLatestResult = active === result;
    const patch = isLatestResult && orchestration && Object.hasOwn(submitted,'ruleEdits');
    const expandedRevise = (patch || !isLatestResult) && compact;
    const reviseData = expandedRevise ? { ...data, ...fullContext() } : data;
    const reviseBasePrompt = expandedRevise
      ? effectiveFullPrompt + (ready ? '\n已完成首轮业务梳理。依据完整 text 交可运行的业务稿及同级 labels、design，保留所有约束。evidence 仅是原文摘录，不代表额外确认。' : answered+citation) + guidanceRules + planNote + '\nprevious 已含完整起稿资料。若局部 ruleEdits 无法解决独立验收分歧，可直接提交完整可执行业务稿，否则可继续提交修正后的 ruleEdits。'
      : drafting;
    const activePayload = patch || (isLatestResult && thin)
      ? submitted
      : { contract: active.contract, extern: active.extern ?? {}, labels: active.labels, design: active.design };
    const request = { ...reviseData, previousOutput: JSON.stringify(activePayload), failure };
    const disagreements = Array.isArray(failure?.disagreements) ? failure.disagreements : [];
    const ordering=disagreements.some(d=>d.kind==='order')
      ? '标记 order 的分歧仅列表顺序不同，行与值完全一致。保留用户明确要求的排序和旧版排序。新列表无排序要求时按默认编号升序返回，核对自测顺序，不要改动权限、值或过滤条件来消除顺序差异。' : '';
    const isRegression = failure?.code === 'BUSINESS_REGRESSION';
    const reviseHint = isRegression
      ? '\n本次改口后的业务回归检查未通过（BUSINESS_REGRESSION）。请依据 diagnostic 和原规则，仅修复破坏既有已确认行为或历史记录兼容性的规则，保留本轮新需求、全部公开接口签名及未受影响的自测意图。'
      : '\n独立验收与试运行有分歧。只修正不符合原话的规则，保留全部公开接口签名及自测意图。同一对象有多个查询时先核对各自职责及合法读取路径。已有精确长度的合成输入时复用样例值，不重写长串，不从实测倒推预期。' + ordering;
    const allowSurgicalPatch = Boolean(orchestration && !thin && active?.contract && (active.contract.entities?.length ?? 0) >= 2 && !isRegression);
    const surgicalPrompt = allowSurgicalPatch
      ? '你是 AISEP 契约定向对齐修订器。请对照用户原话 sources 与独立验收分歧 failure，检查 previousOutput 中的当前契约（contract）是否违背原话。\n' +
        '严禁修改实体结构、角色列表、命令输入签名或查询返回列（避免 INTERFACE_CHANGED）。\n' +
        '若当前契约的规则确有漏洞，只返回精简 JSON：{"ruleEdits":[{"at":["commands"|"queries"|"invariants"|"scenarios","<id>",...],"from":<原值>,"to":<新值>}]}。\n' +
        '若你逐行核算用户原话与场景前面步骤的数值/状态后，确认当前契约完全忠实于用户原话、而独立验收的预期存在算术或状态推演失误，请返回 {"ruleEdits":[],"reason":"<一句话说明算术或业务事实依据>"}，宿主将触发黑盒验收复核。' +
        (ordering ? `\n${ordering}` : '')
      : reviseBasePrompt + reviseHint + (failure?.ledgerSummary ? `\n对照黑板反例 ${failure.ledgerSummary} 精准修正受影响规则。` : '');
    const reviseOpts = allowSurgicalPatch
      ? { effort: 'low', responseFormat: 'json_object' }
      : (boostEffort ? { effort: boostEffort, responseFormat: 'json_object' } : { responseFormat: 'json_object' });
    let lastErr;
    let lastRaw;
    for (let retry = 0; retry <= (allowSurgicalPatch ? 1 : 0); retry++) {
      const attemptReq = retry === 0
        ? request
        : { ...request, previousOutput: lastRaw, failure: { ...failure, patchError: lastErr?.diagnostic ?? String(lastErr) } };
      const response = await receive(send, 'contract', surgicalPrompt, attemptReq, retry + 1, undefined, reviseOpts);
      lastRaw = response.raw;
      try {
        if (response.truncation) throw response.truncation;
        const parsed = parseUnique(response.raw);
        if (allowSurgicalPatch && Array.isArray(parsed?.ruleEdits) && parsed.ruleEdits.length === 0) {
          return { ...active, defended: true, defenseReason: typeof parsed.reason === 'string' ? parsed.reason : '' };
        }
        return check(parsed, 'alignment', active);
      } catch (e) {
        if (e.syscall) throw e;
        lastErr = e;
      }
    }
    const error = lastErr?.code ?? 'CONTRACT_INVALID';
    save(dir, 'alignment-failure.json', { error, failure: lastErr?.diagnostic, previousOutput: lastRaw });
    return { error };
  };
  save(dir, 'contract.json', result.contract);
  save(dir, 'replay.json', result.report);
  if (callId) orchestration.acceptContract(callId);
  const reportedThinkingMode = explicitThinkingMode !== 'standard' ? explicitThinkingMode : (boost ? 'boost' : 'standard');
  return { ...result, decisions, ...guidance, ...designRecord, sources:history, revise, ...(refreshUi && {refreshUi:true}),
    ...(orchestration && Object.hasOwn(submitted,'ruleEdits') && !escalatedFrom && {localRuleEdit:true}),
    ...(escalatedFrom && {escalatedFrom}),
    ...(reportedThinkingMode !== 'standard' && {thinkingMode:reportedThinkingMode}),
    strategyDecision,
    ...(mergedDefaults.length && {aiDefaults:mergedDefaults}),
    ...(ledger && {ledger}),
    ...(route && {route}), ...(route?.reply && {note:route.reply}) };
}

// Lightweight plan proposal gate (zero SQLite/HTML mutation).
export async function generatePlanProposal({ ask, text, attachmentsContext, previous, selection, dir, reviewContext, onLedgerEvent, ledger: externalLedger, usage, strategyDecision: providedStrategy, historyScope, priorFailure }) {
  const strategyDecision = providedStrategy ?? assessTurnStrategy({
    text, previous, selection, reviewContext, historyScope, priorFailure, enablePlanGate: true,
  });
  const strategyMeta = {
    shape: strategyDecision.shape,
    activeStrategies: strategyDecision.activeStrategies,
    reasons: strategyDecision.reasons,
  };
  const ledger = externalLedger ?? createCoordLedger({ onEvent: onLedgerEvent });
  const planHandle = ledger.begin({
    lane: previous ? 'lane-3-local-rule' : 'lane-4-structural',
    agent: 'coordinator',
    kind: 'route',
    strategyDecision: strategyMeta,
    edgeType: 'gate',
    reusedArtifacts: previous ? ['contract', 'data'] : [],
    summary: 'Generating lightweight plan proposal gate.',
  });
  let references = {};
  if (reviewContext) {
    try { references = await reviewContext(text, { concepts: [] }) ?? {}; }
    catch { references = {}; }
  }
  const data = {
    text,
    ...(Array.isArray(attachmentsContext) && attachmentsContext.length && { attachments: attachmentsContext }),
    ...(previous && { previous: localRuleContext(previous) }),
    ...(selection && { selection }),
    ...(references.practices?.length && { practices: references.practices }),
    ...(references.checks?.length && { checks: references.checks }),
  };
  const callOpts = {
    responseFormat: 'json_object',
    effort: 'high',
    onCallEnd: facts => planHandle.addUsage?.(facts),
  };
  const fallbackLane = previous ? 'lane-3-local-rule' : 'lane-4-structural';
  let result;
  try {
    result = await checked({
      ask, dir, stage: 'productReview', data, parse: parseUnique,
      invalidCode: 'PLAN_PROPOSAL_INVALID', prompt: planProposalPrompt,
      retryPrompt: planProposalPrompt + '\n根据 failure 修正 previousOutput，重新返回完整实施计划 JSON。',
      extraOptions: callOpts,
      check(value) {
        if (!value || typeof value !== 'object' || Array.isArray(value)) {
          throw problem('PLAN_PROPOSAL_INVALID', { diagnostic: { path: '$', reason: '返回包含 title/lane/summary/modules/risks/steps 的 JSON 对象。' } });
        }
        const planProposal = normalizePlanProposal(value, {
          fallbackTitle: text.slice(0, 48),
          fallbackLane,
          strategyReasons: strategyDecision.reasons,
          signals: strategyDecision.signals,
          activeStrategies: strategyDecision.activeStrategies,
        });
        const decisions = Array.isArray(value.decisions) && value.decisions.length
          ? checkCard(value.decisions, text) : [];
        return { planProposal, decisions };
      },
    });
  } catch (error) {
    planHandle.finish({ status: 'failed', summary: `Plan proposal failed: ${error.code ?? 'PLAN_PROPOSAL_INVALID'}` });
    throw error;
  }
  const { planProposal, decisions } = result;
  const lane = decisions.length ? 'lane-2-clarify' : planProposal.lane;
  planHandle.finish({
    lane,
    status: decisions.length ? 'clarifying' : 'completed',
    edgeType: decisions.length ? 'ambiguity' : 'gate',
    summary: `Prepared plan proposal "${planProposal.title}" (${lane}).`,
  });
  save(dir, 'plan-proposal.json', planProposal);
  if (decisions.length) save(dir, 'questions.json', decisions);
  return {
    planProposal,
    lane,
    ledger: ledger.snapshot(),
    usage: usage ?? null,
    thinkingMode: 'plan',
    strategyDecision,
    strategyReasons: strategyDecision.reasons,
    signals: strategyDecision.signals,
    activeStrategies: strategyDecision.activeStrategies,
    ...(decisions.length && { decisions }),
  };
}

// Studio and the interactive ladder start from a user turn. Direct compilation,
// archived contract diagnostics and upgrades keep their existing entry point.
export function generateTurn(options) {
  const mode = normalizeThinkingMode(options?.thinkingMode);
  if (mode === 'plan') return generatePlanProposal(options);
  return generateContract({ ...options, intake: true, thinkingMode: mode });
}

// Test fixtures describe counterexamples and other identities, never the live view.
function contractForUi({ scenarios, ...contract }) {
  return contract;
}

export async function generateContract(options) {
  const candidate = await generateCandidate(options);
  if (options.orchestration) return generateCoordinated(candidate, options);
  if (!candidate.contract || candidate.contract.gaps.length) return candidate;
  const { ask, dir, parallelUi } = options;
  const { decisions, sources, revise, attempts, brief, productDraft, removed, understanding, knowledge, ...initial } = candidate;
  const verify = send => verifyExpectations({ ask:send, dir, candidate:initial, sources, previous:options.previous,
    orchestration:options.orchestration, revise:(failure, current)=>revise(failure,send,current) });
  const render = ({contract,labels,design,externDir}, target, send) =>
    generateUi({ contract, labels, design, externDir, brief, dir:target, ask:send, inspect:parallelUi.inspect,
      previous:options.previous, uiRequested:options.uiRequested, request:options.request, approvedPlan:options.approvedPlan,
      native:Boolean(options.native), selectedTarget:options.selectedTarget || null });

  let result, provisional;
  const provisionalDir = join(dir, 'ui-before-alignment');
  if (parallelUi) {
    mkdirSync(provisionalDir);
    const send = (stage, prompt, data, retry=0) => ask(stage, prompt, data, retry, {parallel:true});
    const [verification, view] = await Promise.allSettled([verify(send), render(initial, provisionalDir, send)]);
    if (verification.status === 'rejected') throw verification.reason;
    result = verification.value;
    provisional = view;
  } else {
    result = await verify(ask);
  }

  const externDir = finalizeCandidate(dir, initial, result);
  const ready = { ...result, decisions, attempts, externDir, ...(brief && {brief}), ...(productDraft && {productDraft}),
    ...(removed !== undefined && {removed}), ...(understanding && {understanding}), ...(knowledge && {knowledge}),
    ...(initial.refreshUi && {refreshUi:true}) };
  if (!provisional || result.contract.gaps.length) return ready;

  // The candidate already contains normalized labels and design. The original
  // inspection still applies when only the authored self-tests were revised.
  const changed = changedPageBasis(initial, result);
  try {
    if (provisional.status === 'rejected' && (!changed || provisional.reason.code !== 'UI_INVALID' ||
      provisional.reason.failure?.code === 'UI_RECORD_PROJECTION')) throw provisional.reason;
    if (changed) return { ...ready, page:await render(ready,dir,ask) };

    return { ...ready, page:publishView(dir, provisionalDir, provisional.value) };
  } catch (error) {
    // Return a verified candidate for explicit page recovery. UI_INVALID stays
    // distinct from a model transport failure so the host can preserve its cause.
    if (!recoverableView(error)) throw error;
    return { ...ready, pageError:error };
  }
}

function finalizeCandidate(dir, initial, result) {
  if (result.contract !== initial.contract) {
    save(dir, 'contract-before-alignment.json', initial.contract);
    save(dir, 'replay-before-alignment.json', initial.report);
    save(dir, 'contract.json', result.contract);
    save(dir, 'replay.json', result.report);
  }
  if (result.design) save(dir,'design.json',result.design);
  return materialize(dir, result.contract, result.extern);
}

function changedPageBasis(before, after) {
  return !isDeepStrictEqual(contractForUi(before.contract), contractForUi(after.contract)) ||
    ['labels','design','extern'].some(key=>!isDeepStrictEqual(before[key],after[key]));
}

function recoverableView(error) {
  return ['MODEL_ERROR','UI_INVALID'].includes(error?.code) && error.failure?.code !== 'UI_RECORD_PROJECTION';
}

function publishView(dir, provisionalDir, page) {
  const uiDir = join(dir,'ui');
  const uiFile = join(uiDir,'index.html');
  mkdirSync(uiDir);
  if (existsSync(join(provisionalDir,'ui-check.json'))) {
    renameSync(join(provisionalDir,'ui-check.json'),join(dir,'ui-check.json'));
  }
  for (const extra of ['presentation.json', 'stability-receipt.json']) {
    if (existsSync(join(provisionalDir, extra))) renameSync(join(provisionalDir, extra), join(dir, extra));
  }
  renameSync(page.uiFile,uiFile);
  return { ...page, uiFile };
}

function changedRuleScopes(before, after) {
  return before ? diffRules(before,after).map(({group,id})=>`${group}.${id}`) : [];
}

function routeFacts(previous, rules, route) {
  return { targets:[rules.length ? 'rules' : 'contract','verification',route?.view?.edits ? 'style' : 'view',
    ...(route?.reply ? ['answer'] : []), ...rules],preserve:previous ? ['data'] : [] };
}

async function generateCoordinated(candidate, options) {
  const { orchestration, previous, dir, checkCurrent } = options;
  const { route, revise, sources, localRuleEdit, escalatedFrom, ledger: existingLedger, strategyDecision, ...initial } = candidate;
  const strategyMeta = strategyDecision ? {
    shape: strategyDecision.shape,
    activeStrategies: strategyDecision.activeStrategies,
    reasons: strategyDecision.reasons,
  } : null;
  const ledger = existingLedger ?? createCoordLedger({ onEvent: options.onLedgerEvent ?? orchestration?.onLedgerEvent });
  const lane = initial.planProposal ? (initial.lane ?? 'lane-4-structural') : classifyLane({ initial, localRuleEdit, escalated: Boolean(escalatedFrom) });
  const execution = turnExecution({ ...options, ledger, lane });
  const withTelemetry = payload => ({
    ...payload,
    lane,
    ...(strategyDecision && { strategyDecision }),
    ledger: Array.isArray(ledger) ? ledger : ledger.snapshot(),
  });
  checkCurrent?.();
  if (initial.planProposal) {
    return withTelemetry(initial);
  }
  if (initial.reply) {
    execution.decide({route:'direct',source:'model',reason:'DIRECT_RESULT',targets:['answer'],preserve:['rules','view','data']});
    ledger.record({
      lane,
      agent:'coordinator',
      kind:'answer',
      status:'completed',
      strategyDecision: strategyMeta,
      edgeType: 'artifact',
      reusedArtifacts: previous ? ['contract', 'view', 'data'] : [],
      summary:'Answered read-only question directly without mutating rules.',
    });
    return withTelemetry(initial);
  }
  if (!initial.contract && !initial.presentationOnly) {
    execution.decide({route:'clarify',source:'model',reason:'OPEN_DECISION',preserve:['rules','view','data']});
    if (!ledger.snapshot().some(entry => entry.agent === 'product-analyst' && (entry.kind === 'analysis' || entry.kind === 'clarify'))) {
      ledger.record({
        lane,
        agent:'product-analyst',
        kind:'clarify',
        status:'clarifying',
        strategyDecision: strategyMeta,
        edgeType: 'ambiguity',
        reusedArtifacts: previous ? ['contract', 'data'] : [],
        summary:`Prepared ${initial.decisions?.length ?? 0} clarification question(s).`,
      });
    }
    ledger.record({
      lane,
      agent:'coordinator',
      kind:'clarify',
      status:'clarifying',
      strategyDecision: strategyMeta,
      edgeType: 'ambiguity',
      reusedArtifacts: previous ? ['contract', 'data'] : [],
      summary:`Requested user clarification (${initial.decisions?.length ?? 0} question(s)).`,
    });
    return withTelemetry(initial);
  }
  if (initial.contract?.gaps.length) {
    execution.decide({route:'direct',source:'kernel',reason:'CONTRACT_GAPS',targets:['contract']});
    ledger.record({
      lane,
      agent:'coordinator',
      kind:'route',
      status:'completed',
      strategyDecision: strategyMeta,
      edgeType: 'gate',
      summary:`Stopped on ${initial.contract.gaps.length} unimplemented gap(s).`,
    });
    return withTelemetry(initial);
  }

  const explicitThinkingMode = normalizeThinkingMode(options.thinkingMode);
  const boost = explicitThinkingMode === 'boost' || (explicitThinkingMode === 'standard' && Boolean(strategyDecision?.triggerBoost));
  const inspect = orchestration.inspect ?? options.parallelUi?.inspect;
  const request = options.request ?? (previous && [options.text,options.resume?.answer].filter(Boolean).join('\n'));
  const { view } = route ?? {};
  const nativeMode = Boolean(options.native);
  let styledHtml, styleFailure;
  if (!nativeMode && view?.edits) {
    try { styledHtml = applyScopedStyles(previous?.html,view.edits); }
    catch (error) { styleFailure = error; }
  }
  const retainedStyles = styledHtml && (html=>retainScopedStyles(previous.html,html,view.edits));
  const render = (spec, target, send, { base = previous, authoredHtml, refresh, scoped, cosmetic, keepStyles, viewFailure } = {}) =>
    generateUi({ contract:spec.contract, labels:spec.labels, design:spec.design, externDir:spec.externDir, brief:initial.brief,
      dir:target, ask:send, inspect, previous:base, uiRequested:refresh, request, authoredHtml, scoped, cosmetic, viewFailure,
      approvedPlan:options.approvedPlan, native:nativeMode, selectedTarget:options.selectedTarget || null,
      inspectionParent:execution.id('render'), retainStyle:keepStyles ? retainedStyles : undefined });

  if (initial.presentationOnly) {
    const preserve = ['rules','data'];
    const pageSpec = { ...previous, externDir:materialize(dir,previous.contract,previous.extern ?? {}) };
    const direct = !!styledHtml;
    ledger.record({
      lane,
      agent:'coordinator',
      kind:'route',
      status:'completed',
      strategyDecision: strategyMeta,
      edgeType: 'dependency',
      reusedArtifacts: ['contract', 'verification', 'data'],
      summary:direct ? 'Routed to scoped style edit.' : 'Routed to presentation-only view revision.',
    });
    if (direct) {
      execution.decide({route:'direct',source:'model',reason:'LOCAL_CHANGE',targets:['style'],preserve});
      const {render:result} = await execution.run([{id:'render',stage:'inspectView',executor:'tool',artifact:'ui/index.html',
        writes:['view'],run:()=>render(pageSpec,dir,undefined,{authoredHtml:styledHtml,scoped:true})}]);
      checkCurrent?.();
      if (result.status === 'fulfilled') return withTelemetry({ ...initial, page:result.value, runNodes:execution.nodeIds(['render']) });
      if (!recoverableView(result.reason)) throw result.reason;
      styleFailure = result.reason;
    }
    const source = styleFailure || view?.html ? 'kernel' : 'model';
    const planEffort = route?.plan?.tasks?.find(task => task.use === 'inspectView' || task.use === 'render')?.effort;
    const renderEffort = planEffort ?? (previous?.html ? 'low' : 'medium');
    const keepScoped = Boolean(view?.edits) && styleFailure?.code !== 'UI_EDIT_SCOPE';
    const viewFailure = styleFailure ? (styleFailure.diagnostic ?? { code:styleFailure.code ?? 'UI_INVALID', reason:reviewLine(String(styleFailure)) }) : undefined;
    execution.decide({route:'delegate',source,reason:styleFailure ? 'STYLE_REPLAN' : 'VIEW_DELEGATED',targets:['view'],preserve});
    const {render:result} = await execution.run([{id:'render',stage:'render',artifact:'ui/index.html',writes:['view'],
      run:()=>render(pageSpec,dir,execution.ask('render',{effort:renderEffort}),
        {refresh:true,scoped:keepScoped,cosmetic:keepScoped || initial.cosmetic,viewFailure})}]);
    checkCurrent?.();
    if (result.status === 'fulfilled') return withTelemetry({ ...initial, page:result.value, runNodes:execution.nodeIds(['render']) });
    if (!recoverableView(result.reason)) throw result.reason;
    return withTelemetry({ ...initial, pageError:result.reason });
  }

  const ruleScopes = changedRuleScopes(previous,initial);
  const facts = routeFacts(previous,ruleScopes,route);
  const reusedArtifacts = previous
    ? [
      ...(localRuleEdit ? ['schema'] : []),
      ...(previous.html && !needsUi(previous, initial) ? ['view'] : []),
      'data',
    ]
    : [];
  ledger.record({
    lane,
    agent:'coordinator',
    kind:'route',
    status:'completed',
    refs:ruleScopes,
    ...(escalatedFrom && { escalatedFrom }),
    strategyDecision: strategyMeta,
    edgeType: escalatedFrom ? 'replan' : 'dependency',
    replanInserted: Boolean(escalatedFrom),
    reusedArtifacts,
    summary:`Routed to ${lane} (${ruleScopes.length ? ruleScopes.join(', ') : 'full contract'}).`,
  });
  if (localRuleEdit && ruleScopes.length) {
    execution.decide({route:'direct',source:'model',reason:'LOCAL_CHANGE',targets:['rules',...ruleScopes],preserve:facts.preserve});
  }
  const earlyDir = join(dir,'ui-before-alignment');
  const uiTask = (stage, dependsOn, target, run) => ({id:'render',stage,dependsOn,artifact:target === dir ? 'ui/index.html' : 'ui-before-alignment/ui/index.html',
    writes:['view'],run});
  const needsPage = (base,spec) => !base?.html || needsUi(base,spec) || !isDeepStrictEqual(base.labels,spec.labels) ||
    !!spec.design && !isDeepStrictEqual(base.design,spec.design);
  const viewInput = (spec,{redraw = false,base = previous} = {}) => {
    const changed = needsPage(base,spec);
    if (!redraw) {
      if (base !== previous && !changed) return {authoredHtml:base.html,scoped:true,base};
      if (base === previous && view?.html && !previous) return {authoredHtml:view.html};
      if (base === previous && styledHtml && !changed) return {authoredHtml:styledHtml,scoped:true};
      if (!changed && !view && !initial.refreshUi && !options.uiRequested) return {authoredHtml:base.html,scoped:true};
    }
    return {base:styledHtml && base === previous ? {...previous,html:styledHtml} : base, refresh:true, keepStyles:!!styledHtml};
  };
  const viewStage = viewInput(initial).authoredHtml ? 'inspectView' : 'render';
  const plan = generationPlan(route?.plan, { canParallel: !boost && (!!inspect || !!options.parallelUi), viewStage });
  const parallel = boost ? false : plan.parallel;
  const method = boost ? 'contract' : plan.method;
  const source = boost ? 'kernel' : plan.source;
  const verifyEffort = boost ? 'high' : plan.verifyEffort;
  const renderEffort = boost ? 'low' : plan.renderEffort;
  const maxFixRounds = boost ? 2 : Math.min(2, Math.max(1, Number.isSafeInteger(options.maxFixRounds) ? options.maxFixRounds : 2));
  let totalPeerFixes = 0;
  const verification = { id:'verify',stage:'verify',artifact:'comparison.json',writes:['verification'],async run() {
    const send = execution.ask('verify',{parallel,effort:verifyEffort});
    const result = await verifyExpectations({ ask:send, dir, candidate:initial, sources, previous, orchestration,
      ledger, lane, maxFixRounds, revise:(failure, current)=>revise(failure,send,current) });
    totalPeerFixes += result.peerFixes ?? 0;
    checkCurrent?.();
    const { verification:proof } = result;
    if (!proof.aligned || proof.revisionError || proof.strictAligned === false || proof.denialDifferences?.length) {
      throw problem('UNVERIFIED_CHANGE',{candidate:result});
    }
    return result;
  }};
  const pageTask = (spec,target,{base,redraw,afterVerify,parallelCall = false,viewFailure} = {}) => {
    const input = viewInput(spec,{base,redraw});
    const stage = input.authoredHtml ? 'inspectView' : 'render';
    const dynamicUiEffort = stage === viewStage && renderEffort ? renderEffort : (stage === 'render' ? 'low' : undefined);
    return uiTask(stage,afterVerify ? ['verify'] : [],target,({verify})=>{
      checkCurrent?.();
      const checked = verify ? {...verify.value,externDir:spec.externDir} : spec;
      return render(checked,target,execution.ask('render',{parallel:parallelCall,effort:dynamicUiEffort}),
        { ...input, viewFailure });
    });
  };
  const preserve = {
    id:'preserve',stage:'preserve',dependsOn:['verify'],artifact:'preservation.json',writes:['preservation'],
    run:({verify})=>{ checkCurrent?.(); return orchestration.preserve(verify.value); },
  };
  const preserveRequired = spec => previous && orchestration.preserve && diffRules(previous,spec).length;
  function assertCurrent(page) {
    try { checkCurrent?.(); }
    catch (error) {
      if (page?.status === 'fulfilled') execution.supersede('render',error.code);
      throw error;
    }
  }
  const graph = {route:'graph',method,source,...facts,reason:parallel ? 'VERIFY_AND_VIEW' : 'VERIFY_THEN_VIEW'};
  const currentDecision = styleFailure ? {...graph,source:'kernel',reason:'STYLE_REPLAN'} : graph;
  execution.decide(graph);
  if (styleFailure) execution.decide(currentDecision);
  const tasks = [verification];
  if (parallel) {
    mkdirSync(earlyDir);
    tasks.push(pageTask(initial,earlyDir,{parallelCall:true}));
    if (preserveRequired(initial)) tasks.push(preserve);
  }
  const settled = await execution.run(tasks);
  assertCurrent(settled.render);
  let checked = settled.verify.value ?? settled.verify.reason?.candidate;
  if (settled.verify.status === 'rejected') {
    if (settled.render?.status === 'fulfilled') execution.supersede('render','VERIFY_FAILED');
    if (!parallel) await execution.run([pageTask(initial,dir,{afterVerify:true})]);
    if (!checked) throw settled.verify.reason;
    return withTelemetry({ ...checked, externDir:finalizeCandidate(dir,initial,checked), pageError:settled.verify.reason });
  }
  let final = { ...checked, externDir:finalizeCandidate(dir,initial,checked) };
  if (final.contract.gaps.length) {
    if (settled.render?.status === 'fulfilled') execution.supersede('render','CONTRACT_GAPS');
    return withTelemetry({ ...final, pageError:problem('CONTRACT_GAPS') });
  }
  let page = settled.render;
  let preservation = settled.preserve;
  if (!parallel || preserveRequired(checked) && !preservation) {
    const following = [];
    if (!parallel) following.push(pageTask(final,dir,{afterVerify:true}));
    if (!preservation && preserveRequired(checked)) following.push(preserve);
    const results = await execution.run(following);
    page ??= results.render;
    preservation ??= results.preserve;
    assertCurrent(page);
  }
  if (preservation?.status === 'rejected') {
    const diag = preservation.reason?.diagnostic;
    const ce = ledger.record({
      lane,
      agent: 'preservation-guard',
      kind: 'counterexample',
      status: 'failed',
      refs: diag?.rule ? [diag.rule] : [],
      mismatch: {
        expected: diag?.expected ?? 'preserved',
        actual: diag?.actual ?? diag?.reason ?? preservation.reason?.code ?? 'BUSINESS_REGRESSION',
        ruleRef: diag?.rule ?? 'preservation',
      },
      summary: `Preservation guard failed: ${preservation.reason?.code ?? 'BUSINESS_REGRESSION'}${diag?.rule ? ` (${diag.rule})` : ''}.`,
    });
    let healed = false;
    if (preservation.reason?.code === 'BUSINESS_REGRESSION' && revise && totalPeerFixes < maxFixRounds) {
      const fixHandle = ledger.begin({
        lane,
        agent: 'contract-author',
        kind: 'peer-fix',
        refs: [`#${ce.seq}`, ...(diag?.rule ? [diag.rule] : [])],
        edgeType: 'replan',
        replanInserted: true,
        summary: 'Peer fix attempting to resolve preservation regression.',
      });
      totalPeerFixes++;
      try {
        const send = execution.ask('verify', { effort: 'high' });
        const fixed = await revise({
          code: 'BUSINESS_REGRESSION',
          diagnostic: diag,
          ledgerSeq: ce.seq,
          ledgerSummary: ledger.formatRefs([ce.seq]),
        }, send, checked);
        if (!fixed.error && !isDeepStrictEqual(fixed.contract, checked.contract)) {
          const reverified = await verifyExpectations({
            ask: send, dir, candidate: fixed, sources, previous, orchestration,
            ledger, lane, maxFixRounds: 1, existingPlan: checked.verification,
            revise: (f, cur) => revise(f, send, cur ?? fixed),
          });
          const proof = reverified.verification;
          if (proof.aligned && !proof.revisionError && proof.strictAligned !== false && !proof.denialDifferences?.length) {
            const preserved = await orchestration.preserve(reverified);
            checked = reverified;
            final = { ...checked, externDir: finalizeCandidate(dir, initial, checked), preservation: preserved };
            preservation = { status: 'fulfilled', value: preserved };
            healed = true;
            fixHandle.finish({ status: 'completed', summary: 'Peer fix resolved preservation regression and passed re-verification.' });
          } else {
            fixHandle.finish({ status: 'failed', summary: 'Peer fix failed expectation re-verification.' });
          }
        } else {
          fixHandle.finish({ status: 'failed', summary: fixed.error ? `Peer fix rejected: ${fixed.error}` : 'Peer fix returned unchanged contract.' });
        }
      } catch (healErr) {
        fixHandle.finish({ status: 'failed', summary: `Peer fix failed: ${healErr?.code ?? 'REGRESSION_UNRESOLVED'}` });
      }
    }
    if (!healed) {
      if (page?.status === 'fulfilled') execution.supersede('render','BUSINESS_REGRESSION');
      throw preservation.reason;
    }
  }
  if (preservation?.value) final.preservation = preservation.value;

  const checkedScopes = changedRuleScopes(previous,checked);
  const checkedFacts = routeFacts(previous,checkedScopes,route);
  const verifiedRuleRefs = ['entities','commands','queries','invariants'].flatMap(group=>
    checked.contract[group].map(({id})=>`${group}.${id}`)).filter(ref=>checkedScopes.includes(ref));
  const provenFacts = { ...checkedFacts, ...(verifiedRuleRefs.length && {verifiedRuleRefs}) };
  let replanned = false;
  function replan(reason) {
    execution.decide({...graph,...provenFacts,source:'kernel',reason});
    replanned = true;
  }
  let provisional = parallel;
  if (parallel && changedPageBasis(initial,checked)) {
    replan('CONTRACT_REALIGNED');
    checkCurrent?.();
    const base = page.status === 'fulfilled' ? {...initial,html:page.value.html} : previous;
    ({render:page} = await execution.run([pageTask(final,dir,{afterVerify:true,base,redraw:base===previous && page.reason?.attempts===0})]));
    provisional = false;
    assertCurrent(page);
  }
  if (recoverableView(page.reason) && page.reason.attempts === 0 && page.reason.code === 'UI_INVALID') {
    replan('VIEW_REPLAN');
    ({render:page} = await execution.run([pageTask(final,dir,{afterVerify:true,redraw:true,viewFailure:page.reason.failure})]));
    provisional = false;
    assertCurrent(page);
  }
  if (page.status === 'fulfilled') {
    const readyPage = provisional ? publishView(dir,earlyDir,page.value) : page.value;
    if (!replanned && (verifiedRuleRefs.length || !isDeepStrictEqual(checkedFacts.targets,facts.targets))) {
      execution.decide({...currentDecision,...provenFacts});
    }
    const nodes = ['verify',...(preservation?.value ? ['preserve'] : []),'render'];
    return withTelemetry({ ...final, page:readyPage,runNodes:execution.nodeIds(nodes) });
  }
  if (!recoverableView(page.reason)) throw page.reason;
  return withTelemetry({ ...final, pageError:page.reason });
}

export function parseHtml(raw) {
  const text = raw.trim();
  const blocks = [...text.matchAll(/^[ \t]*```html[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*```[ \t]*\r?$/gimu)];
  const bareFence = text.match(/^```[ \t]*\r?\n([\s\S]*?)\r?\n```$/u);
  const html = (blocks[0]?.[1] ?? bareFence?.[1] ?? text).trim();
  if (blocks.length > 1 || !/^(?:<!doctype\s+html|<html)(?=[\s>])/iu.test(html) || /^\s*```/mu.test(html) || /<\/html\s*>\s*\S/iu.test(html)) {
    throw new TypeError('Expected a single plain HTML document starting with <!doctype html> or <html>');
  }
  return html;
}

function reviewLine(value) {
  if (!nonempty(value) || value.length > 200 || /[<>\p{Cc}]/u.test(value)) return;
  return value.trim();
}

function visualReview(direction, display) {
  const review = {};
  const business = direction?.business;
  for (const [key, value] of Object.entries({ focus:business?.focus, action:business?.action,
    feedback:business?.result, mood:business?.tone })) {
    const line = reviewLine(value);
    if (line) review[key] = line;
  }
  const practices = direction?.practices?.map(practice => reviewLine(practice.use ?? practice.apply)).filter(Boolean);
  if (practices?.length) review.practices = [...new Set(practices)];

  const scope = Array.isArray(display?.limitations) ? display.limitations : [];
  const comparison = Array.isArray(display?.comparison?.notes) ? display.comparison.notes : [];
  const limitations = [...scope, ...comparison].map(reviewLine).filter(Boolean);
  const viewports = Array.isArray(display?.viewports) ? display.viewports : [];
  const sizes = [];
  for (const viewport of viewports) {
    const { width, height, observations, issues:findings } = viewport ?? {};
    if (![width,height].every(n => Number.isSafeInteger(n) && n > 0) || !observations || !Array.isArray(findings)) continue;
    const issues = [...new Set(findings.flatMap(issue => {
      if (typeof issue?.code !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/u.test(issue.code)) return [];
      const recommendation = reviewLine(issue.recommendation);
      return [recommendation ? `${issue.code} · ${recommendation}` : issue.code];
    }))];
    // The inspector distinguishes dimensions it could not finish from ordinary scope notes.
    const incomplete = limitations.some(line => line.startsWith(`${width}×${height} `));
    const measured = [observations.documentWidth, observations.scrollWidth, observations.controlsChecked].every(Number.isFinite);
    if (issues.length || (measured && !findings.length && !incomplete)) sizes.push({ width, height, issues });
  }
  if (sizes.length) review.sizes = sizes;
  if (limitations.length) review.limitations = [...new Set(limitations)];
  if (Object.keys(review).length) return review;
}

export async function generateUi({ ask, contract, labels, design:rawDesign, brief, dir, externDir, inspect = validateUi, previous, uiRequested, request, cosmetic = false, authoredHtml, scoped = false, inspectionParent, retainStyle, viewFailure, approvedPlan, native = false, selectedTarget = null }) {
  const design = productDesign(contract, rawDesign);
  if (native && !authoredHtml) {
    const out = await generateNativePresentation({
      ask, contract, labels, design, previous, request, cosmetic, selectedTarget,
      subsystems: Array.isArray(rawDesign?.subsystems) ? rawDesign.subsystems : undefined,
    });
    mkdirSync(join(dir, 'ui'), { recursive: true });
    const uiFile = join(dir, 'ui', 'index.html');
    writeFileSync(uiFile, out.html);
    save(dir, 'presentation.json', out.presentation);
    save(dir, 'ui-check.json', { native: true, mode: out.mode, ...(out.title && { title: out.title }), controls: [] });
    if (out.stabilityReceipt) save(dir, 'stability-receipt.json', out.stabilityReceipt);
    return {
      html: out.html,
      presentation: out.presentation,
      ...(out.stabilityReceipt && { stabilityReceipt: out.stabilityReceipt }),
      ...(out.title && { title: out.title }),
      attempts: out.attempts,
      mode: out.mode,
      uiFile,
    };
  }
  const previousHtml = nonempty(previous?.html) ? previous.html : undefined;
  const hasSources = Array.isArray(contract?.sources) && contract.sources.some(source => nonempty(source?.text));
  // A complete validated design covers the brief for page composition. Keep
  // the brief when either that design or the original sources are unavailable.
  const useBriefFallback = !previous && !request && nonempty(brief) && (!isCompleteDesign(design) || !hasSources);
  const reuse = !authoredHtml && previousHtml && previous.contract && !needsUi(previous, { contract, extern:previous.extern }, uiRequested);
  const direction = reuse ? undefined : viewDirection({ contract, design, labels });
  const { direction: omitted, ...displayDesign } = design ?? {};
  async function check(html) {
    const priorPage = previous && previousHtml !== html ? { html: previousHtml, contract: previous.contract } : undefined;
    const observed = await inspect(contract, html, { externDir, ...(priorPage && { previous: priorPage }),
      ...(inspectionParent && {parentId:inspectionParent}), checkFollowUp: !previousHtml });
    if (!previousHtml && observed.entries?.length) {
      const failure = observed.followUpChecked
        ? observed.followUpFailure
        : await checkUiFollowUp(contract, html, externDir);
      if (failure) throw problem(failure.code, { diagnostic:failure });
    }
    save(dir, 'ui-check.json', observed);
    const review = visualReview(direction, observed.display);
    return { html, controls: observed.controls, ...(observed.title && {title:observed.title}), ...(review && {visualReview:review}) };
  }
  let result;
  if (authoredHtml) {
    try {
      const html = parseHtml(authoredHtml);
      result = { ...await check(scoped ? authoredHtml : includeVisualFoundation(html)), attempts:0 };
    }
    catch (error) {
      if (error.syscall || error.code === 'UI_RECORD_PROJECTION') throw error;
      const reason = reviewLine(String(error));
      throw problem('UI_INVALID',{attempts:0,failure:error.diagnostic ?? {code:error.code ?? 'UI_INVALID', ...(reason && {reason})}});
    }
  } else if (reuse) {
    result = { ...await check(previousHtml), attempts: 0 };
  } else {
    const priorSources = new Set(previous?.contract?.sources?.map(source => source.text));
    const newSources = previousHtml && contract.sources?.filter(source => !priorSources.has(source.text));
    // Older hosts only pass the request for explicit appearance edits.
    const currentRequest = request || (newSources?.length ? newSources.map(source => source.text).join('\n') : undefined);
    const changes = previousHtml && previous.contract
      ? diffRules(previous, { contract, extern:previous.extern }).map(({ group, id, kind }) => ({ group, id, kind })) : [];
    const instruction = [uiPrompt, uiCapabilityGuidance, viewBindings(contract), useBriefFallback && uiBriefGuidance,
      previousHtml && viewRevisionGuidance, approvedPlanGuidance(approvedPlan)].filter(Boolean).join('\n');
    const parse = raw => {
      const updated = scoped ? applyScopedStyles(previousHtml,parseUnique(raw)?.edits)
        : previousHtml && raw.trimStart().startsWith('{') ? applyViewEdits(previousHtml, raw) : raw;
      const html = parseHtml(updated);
      return scoped ? updated : includeVisualFoundation(retainStyle ? retainStyle(html) : html);
    };
    result = await checked({
      ask, stage: 'ui', dir, parse, check, prompt: instruction,
      data: { contract:contractForUi(contract), direction, ...(labels && {labels}),
        ...(Object.keys(displayDesign).length && {design:displayDesign}), ...(useBriefFallback && {brief}),
        ...(currentRequest && {request:currentRequest}), ...(viewFailure && {failure:viewFailure}),
        ...(previousHtml && {previousHtml, revision:{changes}, ...(cosmetic && {cosmetic:true})}) },
    });
  }
  mkdirSync(join(dir, 'ui'), { recursive: true });
  const uiFile = join(dir, 'ui', 'index.html');
  writeFileSync(uiFile, result.html);
  return { ...result, uiFile };
}
