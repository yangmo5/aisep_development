import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { assertProductionInput, reusableFromC } from './compare.mjs';
import { generateCandidate } from '../../../code/kernel/gen/pipeline.mjs';
import { draftNotes, productDraftPrompt, productReviewPrompt } from '../../../code/kernel/gen/product-review.mjs';
import { createMeter } from '../../../code/kernel/gen/usage.mjs';
import { loadEnvFile, resolveModelConfig } from '../../../code/agent-v1/server/model.mjs';
import { adviseQuestions, productReviewContext } from '../../../code/agent-v1/server/knowledge/decision-guidance.mjs';

const newDraftPrompt = `你是负责把一句话变成可用软件的产品经理。text 是唯一的用户原话。请用对方的语言写一份简明的 Markdown 业务理解，只给业务结论和必要依据。先说用户要办成什么事，描述从空白到首次完成所必需的动作。说清对象、数量、状态和谁得到什么结果。使用适用的领域常识，保留用户的特别约定。能唯一确定的规则写清计算、单位和关键边界。可以补一个让主操作更顺手的交互亮点。
请分别辨认“系统需要有人做这件事”和“用户已经说了谁能做”。多人使用时，对每个必要动作，执行者、确认人、可见者有不同合理安排就保留为分歧，不要先编一个岗位来补齐故事。再把同一动作执行到临界、重复或超出可用量的地方，看是否仍有两种合理的业务结果。个人工具按原话的最短流程理解。不要扩展业务、引入无关异常或创造新功能的选择题。
在正文后，用“? ”开头的单独一行标记一个真实分歧，说明同一次操作的两种不同后果。没有就不写。只标出试用主流程必须决定的事。最后一行用“@ ”开头，以竖线分隔几个具体的业务概念，供检索参考。不输出内部推理。`;

const here = import.meta.dirname, repo = resolve(here, '../../..');
const root = join(here, 'diagnosis'), logFile = join(repo, 'tmp/intent-ui/diagnose.log');
const ids = ['01', '05', '10', '16'], groups = ['no-draft', 'new-draft'];
const read = file => readFileSync(file, 'utf8');
const get = file => JSON.parse(read(file));
const write = (file, data) => writeFileSync(file, JSON.stringify(data, null, 2) + '\n', {flag:'wx'});
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const usage = dir => read(join(dir, 'usage.jsonl')).split(/\r?\n/u).filter(Boolean).map(JSON.parse).filter(r => r.event === 'call');
const requireOk = (ok, code) => { if (!ok) throw Object.assign(Error(code), {code}); };
const log = (...args) => {
  const line = [new Date().toISOString(), ...args].join(' ');
  appendFileSync(logFile, line + '\n');
  console.log(line);
};
// Mirror createMeter's actual messages, independent of group, ID and retry counters.
const key = ({instruction, data}) => hash(JSON.stringify([instruction, JSON.stringify(data)]));
const seen = new Set();
const source = get(join(here, 'first/dev/C/01/source.json'));
function verifySource() {
  for (const [path, expected] of Object.entries(source.sha256)) {
    requireOk((path.startsWith('code/') || path.endsWith('/compare.mjs')) && !path.includes('..') &&
      hash(readFileSync(join(repo, path))) === expected, 'SOURCE_CHANGED_' + path);
  }
}

// Read only the four named first-run pairs. The text comes directly from the original model input.
function original(id) {
  const c = join(here, 'first/dev/C', id), d = join(here, 'first/dev/D', id);
  const initial = get(join(c, 'input-1.json')), {text} = initial.data;
  const review = get(join(d, 'input-2.json'));
  requireOk(isDeepStrictEqual(initial, {stage:'productDraft', instruction:productDraftPrompt, data:{text}, retry:0}) &&
    isDeepStrictEqual(get(join(d, 'input-1.json')), initial), 'INITIAL_INPUT_CHANGED');
  const replay = reusableFromC(c, id, initial);
  requireOk(replay && replay.raw === read(join(c, 'product-draft.md')) && replay.raw === review.data.draft &&
    replay.raw === read(join(d, 'product-draft.md')), 'C_DRAFT_MISMATCH');
  const notes = draftNotes(replay.raw), ctx = productReviewContext(text, {concepts:notes.concepts});
  const open = notes.open.map((text, i) => ({n:i+1, text}));
  requireOk(isDeepStrictEqual(review, {stage:'productReview', instruction:productReviewPrompt, data:{text, draft:replay.raw,
    ...(open.length && {open}), practices:ctx.practices, checks:ctx.checks}, retry:0}), 'D_REVIEW_MISMATCH');
  for (const dir of [c,d]) {
    requireOk(isDeepStrictEqual(get(join(dir, 'source.json')), source) && !get(join(dir, 'result.json')).error, 'SOURCE_MISMATCH');
    for (let i = 1; existsSync(join(dir, `input-${i}.json`)); i++) seen.add(key(get(join(dir, `input-${i}.json`))));
  }
  const {practices, checks} = review.data, trace = get(join(d, 'result.json')).knowledge;
  requireOk(isDeepStrictEqual(ctx.trace, trace), 'TRACE_MISMATCH');
  return {id, text, initial, review, replay, originalUsage:usage(c).find(r => r.call === replay.sourceCall),
    fixedContext:{practices, checks, trace}};
}

function project(group, ref, stage, instruction, data, retry = 0) {
  requireOk(data.text === ref.text, 'TEXT_CHANGED');
  if (stage === 'productDraft') {
    requireOk(isDeepStrictEqual({stage,instruction,data,retry}, ref.initial), 'UNEXPECTED_DRAFT');
    if (group === 'new-draft') instruction = newDraftPrompt;
  } else {
    requireOk(stage === 'productReview' && (retry === 0 ? instruction === productReviewPrompt :
      retry === 1 && instruction.startsWith(productReviewPrompt + '\n') && data.failure && typeof data.previousOutput === 'string'), 'UNEXPECTED_STAGE');
    if (group === 'no-draft') {
      const {draft, previousOutput, failure, ...rest} = data;
      requireOk(isDeepStrictEqual({draft,...rest}, ref.review.data), 'D_INPUT_DRIFT');
      data = retry ? {...rest, previousOutput, failure} : rest;
    }
  }
  return assertProductionInput({stage, instruction, data, retry});
}

function metrics(rows) {
  const sum = k => rows.reduce((n, row) => n + (row[k] ?? 0), 0);
  const unknown = rows.filter(r => !Number.isSafeInteger(r.tokens)).length;
  return {calls:rows.length, retries:sum('retry'), ms:sum('ms'), knownTokens:sum('tokens'), unknown,
    tokens:unknown ? null : sum('tokens')};
}

async function run(group, ref) {
  const {id,text,replay,originalUsage} = ref, dir = join(root, group, id);
  mkdirSync(dir);
  const started = performance.now(), meter = createMeter(dir), send = meter.forLevel(id);
  const shared = [], history = [], fixed = group === 'no-draft';
  const ask = async (stage, instruction, data, retry = 0) => {
    if (stage === 'contract') throw Object.assign(Error('HANDOFF'), {code:'HANDOFF'});
    const num = history.length + 1;
    requireOk(num <= 3 && stage === (num === 1 ? 'productDraft' : 'productReview') && retry === (num === 3 ? 1 : 0), 'CALL_ORDER');
    const input = project(group, ref, stage, instruction, data, retry), sha256 = key(input);
    write(join(dir, `input-${num}.json`), input);
    const entry = {num, stage, retry, sha256};
    if (fixed && stage === 'productDraft') {
      const {raw, ...reference} = replay;
      shared.push({group:'C', num, stage, retry, ...reference, ms:originalUsage.ms});
      history.push({...entry, source:`first/dev/C/${id}/${originalUsage.output}`});
      log(group, id, stage, 'reused C', replay.tokens, 'tokens');
      return raw;
    }
    requireOk(!seen.has(sha256), 'DUPLICATE_BLOCKED');
    seen.add(sha256);
    const call = meter.summary().calls + 1;
    history.push({...entry, call});
    log(group, id, stage, 'live', call, 'retry', retry);
    try { return await send(stage, input.instruction, input.data, retry, {effort:'high'}); }
    finally {
      const row = usage(dir).find(r => r.call === call);
      log(group, id, stage, call, row?.finish ?? '-', row?.error ?? '-', row?.tokens ?? 'unknown', 'tokens', row?.ms ?? '-', 'ms');
    }
  };
  let result, stop = 'questions';
  try {
    try {
      result = await generateCandidate({ask, text, dir, designReview:true,
        reviewContext:fixed ? () => ref.fixedContext : productReviewContext});
    } catch (e) {
      if (e.code !== 'HANDOFF') throw e;
      stop = 'before-contract';
      result = {...get(join(dir, 'intake.json')), productDraft:read(join(dir, 'product-draft.md'))};
    }
    if (result.decisions.length) {
      const questions = result.decisions.map(({text, reason, options}, i) => ({id:`q${i}`, text, required:true,
        options:options.map((s,j) => ({id:`o${j}`, label:s, text:s})), recommendation:{kind:'ai', optionId:'o0', reason}}));
      result.recommendations = (await adviseQuestions(questions, result.decisions, text, ask, result.brief)).map(q => q.recommendation);
    }
  } catch (e) {
    stop = 'failed';
    result = {error:e.code ?? e.name, diagnostic:e.diagnostic, failure:e.failure, failedStage:e.failedStage, attempts:e.attempts};
    write(join(dir, 'error.json'), result);
  }
  const wallMs = Math.round(performance.now() - started), rows = usage(dir), actual = metrics(rows);
  const logical = metrics(shared.length ? [originalUsage,...rows] : rows);
  const summary = {group, id, stop, questions:result.decisions?.length ?? null, error:result.error, actual, logical, wallMs};
  write(join(dir, 'result.json'), {...result, ...summary, shared, history, total:meter.summary()});
  log(group, id, stop, 'questions', summary.questions ?? '-', result.error ?? 'OK', JSON.stringify({actual,logical,wallMs}));
  return summary;
}

const mode = process.argv[2];
requireOk(process.argv.length === 3 && ['--check','--live'].includes(mode), 'Use diagnose.mjs --check or --live');
verifySource();
const refs = ids.map(original);
for (const ref of refs) {
  const {stage, instruction, data} = ref.review, {draft, ...expected} = data;
  const reduced = project('no-draft', ref, stage, instruction, data);
  requireOk(JSON.stringify(reduced.data) === JSON.stringify(expected) && !seen.has(key(reduced)), 'REVIEW_PROJECTION');
  const updated = project('new-draft', ref, 'productDraft', productDraftPrompt, {text:ref.text});
  requireOk(!seen.has(key(updated)) && isDeepStrictEqual(project('new-draft', ref, stage, instruction, data), ref.review), 'DRAFT_PROJECTION');
}
if (mode === '--check') {
  console.log('Verified C originals, D inputs, source, projections and initial request uniqueness', ids, hash(newDraftPrompt));
} else {
  const config = resolveModelConfig(loadEnvFile(join(repo, 'code/.env'), {...process.env}));
  requireOk(config.model === 'deepseek-flash' && config.apiKey, 'STUDIO_FLASH_REQUIRED');
  // Exclusive run directory also blocks a second launch after a partial run.
  mkdirSync(root);
  const start = performance.now();
  write(join(root, 'source.json'), {source, script:hash(readFileSync(import.meta.filename)), newDraftPrompt:hash(newDraftPrompt),
    ids, groups, model:config.model, effort:'high', startedAt:new Date().toISOString()});
  log('starting', ids.join(','), source.digest);
  const summaries = await Promise.all(groups.map(async group => {
    mkdirSync(join(root, group));
    const cases = [];
    for (const ref of refs) cases.push(await run(group, ref));
    return cases;
  }));
  function totals(cases) {
    const sum = kind => Object.fromEntries(['calls','retries','knownTokens','unknown','ms','tokens'].map(k =>
      [k,cases.some(c => c[kind][k] === null) ? null : cases.reduce((n,c) => n + c[kind][k], 0)]));
    return {actual:sum('actual'), logical:sum('logical')};
  }
  const summary = {cases:summaries.flat(), groups:Object.fromEntries(groups.map((g,i) => [g,totals(summaries[i])])),
    ...totals(summaries.flat()), wallMs:Math.round(performance.now() - start), endedAt:new Date().toISOString()};
  write(join(root, 'summary.json'), summary);
  log('finished', JSON.stringify(summary.groups), summary.wallMs, 'ms');
  if (summary.cases.some(c => c.error)) process.exitCode = 1;
}
