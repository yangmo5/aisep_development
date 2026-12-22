import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { parseUnique } from '../parse-unique.mjs';
import { validateContract } from '../runtime/contract.mjs';
import { replay } from '../runtime/replay.mjs';
import { validateUi } from '../ui-check.mjs';
import { verifyExpectations } from './expectation.mjs';
import { displayLabels } from './labels.mjs';
import { needsUi } from './change.mjs';
import { changePrompt, contractPrompt, intakePrompt, questionRevisionPrompt, uiPrompt } from './prompts.mjs';

const nonempty = s => typeof s === 'string' && s.trim().length > 0;
const problem = (code, details) => Object.assign(new Error(code), { code, ...details });
const save = (dir, name, data) => writeFileSync(join(dir, name), JSON.stringify(data, null, 2) + '\n');

// Only forward verbatim, complete clauses. A substring can remove a negation
// or a unit. The full original request is always present and remains authoritative.
export function intakeEvidence(text, evidence) {
  if (!Array.isArray(evidence)) return [];
  const boundary = i => i<0 || i>=text.length || /[。，！？；、!?;\r\n]/u.test(text[i]) ||
    (/[.,]/u.test(text[i]) && !(/\d/u.test(text[i-1]) && /\d/u.test(text[i+1])));
  const whole = value => {
    if (!nonempty(value)) return false;
    const at=text.indexOf(value);
    if (at<0) return false;
    let start=at-1, end=at+value.length;
    while (start>=0 && /[ \t]/u.test(text[start])) start--;
    while (end<text.length && /[ \t]/u.test(text[end])) end++;
    return boundary(start) && (boundary(at+value.length-1) || boundary(end));
  };
  return [...new Set(evidence.filter(whole))];
}

function isCard(raw) {
  try { return Object.hasOwn(JSON.parse(raw) ?? {}, 'decisions'); }
  catch { return /^\s*\{\s*"decisions"\s*:/u.test(raw); } // A truncated card still gets a card revision.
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
    const card = { source: text, text: q.text, options: q.options, reason: q.reason };
    const quote = (saved ? [q.quote] : [q.source, q.quote]).find(s => nonempty(s) && text.includes(s));
    if (quote) card.quote = quote;
    if (!saved && nonempty(q.tradeoff)) card.tradeoff = q.tradeoff;
    return card;
  });
}

// Preserve the whole card as evidence, but keep rejected suggestions out of
// authoring. A person can still refer to a choice by position in a custom reply.
function answeredQuestions(questions, answer, replies) {
  if (replies !== undefined && (!Array.isArray(replies) || replies.length !== questions.length ||
      !replies.every(nonempty) || replies.join('\n') !== answer)) throw problem('ANSWER_REQUIRED');
  return questions.map(({text, source, quote:fragment, options}, index) => {
    // A short UI anchor stays in the audit record. Only a complete clause
    // can be offered as separate evidence when interpreting the reply.
    const [quote] = intakeEvidence(source,[fragment]);
    const reply = replies?.[index] ?? (questions.length===1 ? answer : undefined);
    const refers = !options.includes(reply ?? answer) &&
      /(?:(?:^|选|按|用|就|照)\s*第\s*[一二三四1234]\s*(?:个|项|种|条|套|案)(?=选项|方案|建议|做法|[，。、,\s]|$)|选项\s*[一二三四1234ABCD]|按.{0,5}(?:建议|推荐)|\b(?:option|choice)\s*#?\s*[1-4a-d]\b|\b(?:first|second|third|fourth|recommended) (?:one|choice|option)\b)/iu.test(reply ?? answer);
    return {text,...(quote && {quote}),...(reply && {answer:reply}),...(refers && {options})};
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
async function receive(ask, ...args) {
  try { return { raw: await ask(...args) }; }
  catch (error) {
    if (error.code !== 'OUTPUT_TRUNCATED') throw error;
    return { raw: error.previousOutput, truncation: error };
  }
}

async function checked({ ask, stage, prompt, dir, data, first, parse = JSON.parse, check }) {
  let previousOutput, failure;
  for (let retry = 0; retry <= 1; retry++) {
    let response = first;
    if (retry || first === undefined) {
      try { response = await receive(ask, stage, prompt, retry ? { ...data, previousOutput, failure } : data, retry); }
      catch (error) {
        // The first candidate already failed even if a revision could not be obtained.
        if (retry) error.failedStage = stage;
        throw error;
      }
    }
    const attempts = retry + 1;
    const { raw, truncation } = response;
    try {
      if (truncation) throw truncation;
      return { ...await check(parse(raw), attempts), attempts };
    } catch (e) {
      if (e.syscall) throw e;
      failure = e.diagnostic ?? String(e);
      previousOutput = raw;
      save(dir, `${stage}-failure-${attempts}.json`, { failure, previousOutput });
      if (retry) throw problem(`${stage.toUpperCase()}_INVALID`, { attempts, failure });
    }
  }
}

// A detail read can explain a target failure only for the same person, key
// and database state. Never use another person's read to infer eligibility.
function targetDiagnostic(contract, scenario, report, index) {
  const {expected,actual}=report.steps[index];
  const {actor,command,input}=scenario.steps[index];
  if (!command || (expected.code!=='TARGET' && actual.code!=='TARGET')) return;
  const target=contract.commands.find(op=>op.id===command)?.target;
  if (!target || !Number.isSafeInteger(input?.[target.by])) return;
  const {entity}=target, id=input[target.by];
  const queries=contract.queries.filter(q=>q.entity===entity && q.roles.some(role=>actor.roles.includes(role))).map(q=>q.id);
  const observations=[];
  for (let j=index-1;j>=0;j--) {
    const step=scenario.steps[j], outcome=report.steps[j].actual;
    if (step.command && outcome.status==='ok') break;
    if (step.id!==id || !queries.includes(step.query) || outcome.status!=='ok' ||
        Object.keys(step.input ?? {}).length || !isDeepStrictEqual(step.actor,actor)) continue;
    observations.unshift({step:j+1,query:step.query,visible:outcome.rows.length>0});
  }
  return {target:{entity,id,queries,observations},
    hint:'按原话先核对该身份在这一步是否还应看到该编号。目标不存在或不再可见时先拒绝 TARGET，只有目标仍可见时才检查 GUARD。若预期应可见，修复查询条件。若原话要求隐藏，保留拒绝和读取断言，核对自测拒绝码。不得放宽权限。'};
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
在已有版本的对话中，先区分用户意图。仅询问当前规则或用法时，只返回 {"feedback":"answer","reply":"简短直接的业务回答"}，用用户的语言，依据已有规则，不推测实时记录、不声称操作已执行。仅调整外观、文案、配色或排版时，只返回 {"feedback":"appearance"}。涉及权限、可见范围、流程、数据、计算或操作变化时仍按原要求输出业务变更或问题卡。若同时要求调整界面，在业务对象顶层另加 refreshUi:true。`;
function conversationResult(first) {
  if (!first || first.truncation) return;
  let value;
  try { value=parseUnique(first.raw); } catch { return; }
  if (!value || !Object.hasOwn(value,'feedback')) return;
  const size=Object.keys(value).length;
  if (value.feedback==='appearance' && size===1) return {presentationOnly:true};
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

export async function generateCandidate({ ask, text, intake = false, conversation = false, previous, selection, answer, resume, dir, now, sources = [], authoring = 'rdl' }) {
  if (!['rdl','thin'].includes(authoring)) throw problem('AUTHORING_UNKNOWN');
  const thin = authoring === 'thin';
  const interactive = conversation && !!previous;
  const compiler = thin ? await import('./thin.mjs') : null;
  const basePrompt = thin ? (await import('./thin-prompt.mjs')).thinPrompt : selection || previous ? changePrompt : contractPrompt;
  const prompt = interactive && !resume ? basePrompt + followUp : basePrompt;
  const context = !previous ? {} : thin ? {previous:compiler.editableDraft(previous),history:previous.contract.sources.map(s=>s.text)} : {previous};
  const data = { text, ...context, ...(selection && { selection }) };
  // The host may persist a validated question card across separate HTTP requests.
  const cold = intake && !previous && !selection && !resume;
  let first = resume ? undefined : cold ? await receive(ask,'intake',intakePrompt,{text}) : await receive(ask,'contract',prompt,data);
  let ready=false;
  if (cold && !first.truncation && !isCard(first.raw)) {
    // A direct contract in an earlier recording still runs through all the normal
    // checks. The new intake can only forward exact excerpts, never a synthetic answer.
    let value;
    try { value=parseUnique(first.raw); } catch { /* the checked attempt below retains the raw diagnostic */ }
    if (value?.ready===true) {
      const quotes=intakeEvidence(text,value.evidence);
      if (quotes.length) data.evidence=quotes;
      save(dir,'intake.json',{ready:true,evidence:quotes});
      ready=true;
      first=undefined;
    }
  }
  const intent = interactive && conversationResult(first);
  if (intent) {
    save(dir,'request.json',{text,selection});
    return intent;
  }
  let decisions = [];
  if (resume) {
    decisions = checkCard(resume.decisions, text, true);
    if (!nonempty(resume.answer)) throw problem('ANSWER_REQUIRED');
    data.answer = resume.answer;
  } else if (first && isCard(first.raw)) {
    const card = await checked({ ask, stage: 'question', prompt: questionRevisionPrompt, data, dir, first, parse:parseUnique,
      check: value => ({ decisions: checkCard(value?.decisions, text) }) });
    decisions = card.decisions;
    save(dir, 'questions.json', decisions);
    if (!answer) return { decisions };
    data.answer = await answer(structuredClone(decisions));
    if (!nonempty(data.answer)) throw problem('ANSWER_REQUIRED');
    first = undefined;
  }
  if (decisions.length) data.decisions=answeredQuestions(decisions,data.answer,resume?.replies);
  save(dir, 'request.json', { text, decisions, answer: data.answer, selection, ...(resume?.replies && {replies:resume.replies}) });
  let submitted,refreshUi=false;
  function check(output, attempt, amendment) {
    let raw=output;
    if (interactive && raw?.refreshUi===true) {
      refreshUi=true;
      raw={...raw};
      delete raw.refreshUi;
    }
    const value = thin ? compiler.compileDraft(raw,{previous,text,answer:data.answer},amendment) : raw;
    submitted = raw;
    const contract = thin ? validateContract(value?.contract ?? value) : validateAuthoredContract(value?.contract ?? value, output, dir, attempt);
    if (!contract.scenarios.length) throw problem('EMPTY_SCENARIOS');
    for (const quote of [text, data.answer].filter(Boolean)) {
      if (!contract.sources.some(s => s.text.includes(quote))) throw problem('MISSING_SOURCE');
    }
    const extern = value.extern ?? {};
    const externDir = materialize(join(dir, `attempt-${attempt}`), contract, extern);
    const report = replay(contract, contract.scenarios, { now, externDir });
    if (!report.passed) {
      const diagnostic=replayFailure(report,contract,thin ? raw.scenarios ?? {} : undefined);
      throw problem('REPLAY_FAILED',{diagnostic});
    }
    const labels = displayLabels(contract, previous?.labels, amendment?.labels, raw?.labels);
    return { contract, extern, report, externDir, ...(labels && {labels}) };
  }
  const answered = decisions.length ? '\ndecisions 按原顺序给出问题和用户实际回答。options 仅用来解读明确的选项引用。未选方案不生效。保留完整 answer 原文。' : '';
  const drafting = ready ? prompt+'\n已完成首轮业务梳理。仅输出业务契约，依据完整 text 保留所有约束。evidence 仅是原文摘录，不代表额外确认。' : prompt+answered;
  const result = await checked({ ask, stage:'contract', prompt:drafting, data, dir, first, parse:parseUnique, check });
  const history = [...sources, { text }];
  if (decisions.length) {
    for (const {text,options,answer} of data.decisions) {
      history.push({text,...(options && {options})});
      if (answer) history.push({text:answer});
    }
    // A single free-form answer to several questions has no reliable line boundaries.
    if (!data.decisions[0].answer) history.push({text:data.answer});
  }
  const revise = async failure => {
    const request = { ...data, previousOutput:JSON.stringify(thin ? submitted : {contract:result.contract,extern:result.extern}), failure };
    const disagreements = Array.isArray(failure?.disagreements) ? failure.disagreements : [];
    const ordering=disagreements.some(d=>d.kind==='order')
      ? '标记 order 的分歧仅列表顺序不同，行与值完全一致。保留用户明确要求的排序和旧版排序。新列表无排序要求时按默认编号升序返回，核对自测顺序，不要改动权限、值或过滤条件来消除顺序差异。' : '';
    const response = await receive(ask, 'contract', drafting + '\n独立验收与试运行有分歧。只修正不符合原话的规则，保留全部公开接口签名及自测意图。' + ordering, request, 1);
    try {
      if (response.truncation) throw response.truncation;
      return check(parseUnique(response.raw), 'alignment', result);
    } catch (e) {
      if (e.syscall) throw e;
      const error = e.code ?? 'CONTRACT_INVALID';
      save(dir, 'alignment-failure.json', { error, failure:e.diagnostic, previousOutput:response.raw });
      return { error };
    }
  };
  save(dir, 'contract.json', result.contract);
  save(dir, 'replay.json', result.report);
  return { ...result, decisions, sources:history, revise, ...(refreshUi && {refreshUi}) };
}

// Studio and the interactive ladder start from a user turn. Direct compilation,
// archived contract diagnostics and upgrades keep their existing entry point.
export function generateTurn(options) {
  return generateContract({...options,intake:true});
}

export async function generateContract(options) {
  const candidate = await generateCandidate(options);
  if (!candidate.contract || candidate.contract.gaps.length) return candidate;
  const { ask, dir } = options;
  const { decisions, sources, revise, attempts, ...initial } = candidate;
  const result = await verifyExpectations({ ask, dir, candidate:initial, sources, revise });
  if (result.contract !== initial.contract) {
    save(dir, 'contract-before-alignment.json', initial.contract);
    save(dir, 'replay-before-alignment.json', initial.report);
    save(dir, 'contract.json', result.contract);
    save(dir, 'replay.json', result.report);
  }
  const externDir = materialize(dir, result.contract, result.extern);
  return { ...result, decisions, attempts, externDir, ...(initial.refreshUi && {refreshUi:true}) };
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

export async function generateUi({ ask, contract, labels, dir, externDir, inspect = validateUi, previous, uiRequested, request }) {
  const reuse = previous && !needsUi(previous, { contract }, uiRequested);
  async function check(html) {
    const observed = await inspect(contract, html, { externDir });
    save(dir, 'ui-check.json', observed);
    return { html, controls: observed.controls, ...(observed.title && {title:observed.title}) };
  }
  const result = reuse ? { ...await check(previous.html), attempts: 0 } : await checked({
    ask, stage: 'ui', dir, parse: parseHtml, check,
    prompt: !request ? uiPrompt : uiPrompt + '\n按 request 调整 previousHtml，只改涉及的展示。保留其他内容、控件、标记与交互。当前 contract 是唯一业务依据，不得改变规则。',
    data: { contract, ...(labels && {labels}), ...(request && {request,previousHtml:previous?.html}) },
  });
  mkdirSync(join(dir, 'ui'), { recursive: true });
  const uiFile = join(dir, 'ui', 'index.html');
  writeFileSync(uiFile, result.html);
  return { ...result, uiFile };
}
