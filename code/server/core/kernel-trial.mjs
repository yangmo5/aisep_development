import { kernelTerms, localizedKernelLabels } from './kernel-language.mjs';
import { buildVisualModel } from './kernel-visual-model.mjs';
import { label as fallbackLabel, term } from '../../shared/kernel-vocabulary.js';
import { readDraftTranslations } from './dsl-translations.mjs';
import { createTranslator } from '../../shared/i18n.js';
import { adviseQuestions, productReviewContext, reviewReady } from '../knowledge/decision-guidance.mjs';
import { adaptProjectPractices, readCuratedLibraryState, readProjectAdaptations } from '../knowledge/practice-adaptation.mjs';
import { assembleGuidancePack, persistGuidancePack, summarizeGuidancePack } from '../knowledge/guidance-pack.mjs';
import { locateTrialAgent } from '../../shared/studio/kernel-locate.js';
import { trialFormAgent, trialRecordInputs } from '../../shared/studio/kernel-drafts.js';
import { randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { readJsonFile, writeJsonAtomic } from '../store.mjs';
import { generateTurn, generateUi, intakeEvidence, materialize, missingCreationPaths, missingTargetProjections } from '../../kernel/gen/pipeline.mjs';
import { renderPresentationHtml } from '../../kernel/render/index.mjs';
import { runDelivery } from '../../kernel/gen/coordinator.mjs';
import { exportApplication, writeHandoffBundle } from '../../kernel/export/index.mjs';
import { verificationSummary } from '../../kernel/gen/expectation.mjs';
import { createMeter } from '../../kernel/gen/usage.mjs';
import { diffRules, rollbackToVersion, startTrial, version } from '../../kernel/gen/change.mjs';
import { canPreserveLayout } from '../../kernel/runtime/layout.mjs';
import { openKernel } from '../../kernel/runtime/runtime.mjs';
import { digest, rebuildTrialTables } from '../../kernel/runtime/storage.mjs';
import { prototypePage, queryArgs, validateUi } from '../../kernel/http.mjs';
import { createPreviewFiles, netPreview, previewBasis } from './kernel-preview.mjs';
import { preserveBusiness } from './kernel-preservation.mjs';
import { beginKernelRun, readKernelRuns } from './kernel-orchestration.mjs';
import { compactConversationHistory, inspectProjectContext } from '../../kernel/context/context-engine.mjs';
import { applyNativeUpgrade, applyStyleOverrideRemoval, computeHistoryScope } from './kernel-native-view.mjs';
import { loadRuntimePolicy } from '../policy.mjs';
import { loadTurnAttachments } from '../skills/document-skill.mjs';

const fail = code => { throw Object.assign(new Error(code), { code }); };
const UNVERIFIED_CHANGE = 'UNVERIFIED_CHANGE';
function previewRecipe({ token, baseStamp, now, trialConflict, parentRequestId, ...recipe }, steps) {
  return { ...recipe, resolution:steps.flatMap(step=>step.resolution ?? []) };
}
function cleanParams(raw) {
  if (typeof raw === 'string') return new URLSearchParams(raw);
  if (Array.isArray(raw)) {
    return new URLSearchParams(raw.filter(pair => Array.isArray(pair) && pair[1] !== undefined && pair[1] !== null));
  }
  if (!raw || typeof raw !== 'object') return new URLSearchParams();
  const entries = [];
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined || value === null) continue;
    entries.push([key, String(value)]);
  }
  return new URLSearchParams(entries);
}
function presentVerification(verification) {
  const summary = verificationSummary(verification);
  return summary ? { ...summary, ...(verification.now && { verifiedAt: verification.now }) } : undefined;
}
function safeDiagnostic(error) {
  if (error?.code !== 'BUSINESS_REGRESSION' || !error.diagnostic) return undefined;
  const { rule, step, reason } = error.diagnostic;
  const clean = value => typeof value === 'string' && /^[A-Za-z0-9_.-]{1,128}$/u.test(value) ? value : undefined;
  const out = {
    ...(clean(rule) && { rule: clean(rule) }),
    ...(Number.isSafeInteger(step) && step >= 1 && { step }),
    ...(clean(reason) && { reason: clean(reason) }),
  };
  return Object.keys(out).length ? out : undefined;
}
const previewStamp = (state, steps) => digest({reset:state.resetId, formDraftBase:state.formDraftBase, head:steps.at(-1)?.token,
  turn:state.turns.at(-1)?.requestId, candidate:state.candidate?.requestId, pending:state.unimplemented,
  checkpoint:state.interruptedView?.key, pendingPlan:state.pendingPlan?.planId});

function ruleFingerprint(spec, group, id) {
  if (group==='roles') return digest(spec.contract.roles.includes(id));
  if (group==='extern') return digest(spec.extern?.[id] ?? null);
  const {sources, ...rule} = spec.contract[group].find(item=>item.id===id) ?? {};
  return digest(rule);
}

// A completed self-test and independent comparison are both required. Retain
// the final rules only. A provisional page is never a recovery source.
function checkedRules({contract, verification:v}) {
  return contract?.gaps?.length === 0 && contract.scenarios?.length > 0 &&
    v?.aligned === true && !v.revisionError && v.strictAligned !== false && !v.denialDifferences?.length &&
    v.disagreements?.length === 0 && v.scenarios?.length > 0 && v.passedIds?.length === v.scenarios.length &&
    v.scenarios.every(s => v.passedIds.includes(s.id)) && !missingTargetProjections(contract).length;
}

function trialReviewContext(text, notes) {
  const context = productReviewContext(text, notes);
  const { trace } = context;
  if (!Array.isArray(trace?.practices) || !Array.isArray(trace?.checks)) return context;
  return { ...context, trace:[
    ...trace.practices.map(item => ({ purpose:'practice', ...item })),
    ...trace.checks.map(item => ({ purpose:'check', ...item })),
  ] };
}
const basis = spec => spec && ({ revision: spec.number, hash: digest(spec.contract) });
const actors = ({ contract }) => Object.fromEntries(contract.roles.flatMap(role => [1, 2].map(i => {
  const id = `${role}-${i}`;
  return [id, { id, roles: [role] }];
})));
function recordExcerpt(contract,entity,row) {
  const fields=contract.entities.find(e=>e.id===entity).fields;
  for (const type of ['text','integer','enum','time']) {
    const field=fields.find(f=>f.type===type && row[f.id]!=null && String(row[f.id]).trim());
    if (field) return ` · ${[...String(row[field.id])].slice(0,60).join('')}`;
  }
  return '';
}
// Quote whole sentences from this submission. A comma can separate the
// condition from the action. Never choose between two different contexts.
function sourceSentence(text,phrase) {
  if (!text || !intakeEvidence(text,[phrase]).length) return;
  const at=text.indexOf(phrase);
  if (text.indexOf(phrase,at+1)!==-1) return;
  const stop=i=>/[。！？!?\n\r]/u.test(text[i]) || (text[i]==='.' && !/\d/u.test(text[i+1]));
  let start=at, end=at+phrase.length;
  while (start>0 && !stop(start-1)) start--;
  while (end<text.length && !stop(end-1)) end++;
  return text.slice(start,end).trim();
}
function unresolvedRequirements(contract, originals, current) {
  const quotes=new Set();
  let unlocated=0;
  for (const gap of contract.gaps) {
    const phrase=gap.text.trim();
    const contexts=originals.filter(text=>text?.includes(phrase));
    const quote=contexts.length===1 && sourceSentence(contexts[0],phrase);
    if (quote && contract.sources.some(s=>gap.sources.includes(s.id) && s.text.includes(quote))) quotes.add(quote);
    else unlocated++;
  }
  return {quotes:[...quotes],unlocated,...(current && {revision:current.number})};
}

async function cardFor(requestId, decisions, current, text, ask, brief, previewRequestId) {
  const original = decisions.map(({ text, reason, options, required, optional }, i) => {
    const isOptional = optional === true || required === false;
    return { id: `q${i}`, text, required: !isOptional, ...(isOptional && { optional: true }),
      options: options.map((label, j) => ({ id: `o${j}`, label, text: label })),
      recommendation: { kind: 'ai', optionId: 'o0', reason } };
  });
  const questions = await adviseQuestions(original, decisions, text, ask, brief);
  const hash = digest({ requestId, questions, working: basis(current), previewRequestId });
  return current ? { clarification: { schema: 'aisep-recurring-feedback-clarification/2', requestId,
    questionnaireHash: hash, working: basis(current), revision: current.number, questions,
    ...(previewRequestId && {previewRequestId}) } }
    : { intake: { schema: 'aisep-hci-initial-intake/1', requestId, hash, questions } };
}

// Persist only counts and declared operation references from this run. Never attach
// diagnostics, generated HTML, test inputs, record contents or model responses.
function alignmentSummary(dir, spec) {
  const first = readJsonFile(join(dir,'comparison-1.json'));
  if (!first || !spec.verification) return;
  const { contract, verification } = spec;
  const disputed = [];
  const outcome = result => Array.isArray(result?.rows) ? {rows:result.rows.length}
    : result?.code ? {code:result.code} : result?.status==='ok' ? {ok:true} : undefined;
  for (const step of first.disagreements) {
    const group = step.query ? 'queries' : 'commands', id = step.query ?? step.command;
    if (!contract[group].some(op=>op.id===id)) continue;
    const roles = step.actor?.roles ?? [];
    const role = roles.length===1 && contract.roles.includes(roles[0]) ? roles[0] : undefined;
    const expected = outcome(step.expected), actual = outcome(step.actual);
    disputed.push({group,id,...(role && {role}),expected,actual,
      ...(expected?.rows!=null && expected.rows===actual?.rows && {mismatch:step.kind==='order'?'order':'content'})});
  }
  const alignment = { passed:first.passedIds.length, total:verification.scenarios.length, disputed };
  // Only a revision kept by the independent checks has this earlier snapshot.
  const before = readJsonFile(join(dir,'contract-before-alignment.json'));
  if (before && !verification.revisionError) {
    alignment.changed = diffRules({contract:before},{contract})
      .filter(({group})=>['commands','queries','invariants'].includes(group)).map(({group,id})=>({group,id}));
  }
  return alignment;
}

// The SQLite version is authoritative. Discarded candidate files are only for an explicit re-preview.
// A passed fixture is evidence about the rules, not about creating a first row.
// Send counts only. Old snapshots use the same check as fresh generation.
function startEvidence({contract,verification}) {
  const unreachable=missingCreationPaths(contract).map(r=>r.entity);
  if (!verification?.scenarios?.length) return {unreachable};
  const passed=new Set(verification.passedIds);
  let emptyWrites=0, seeded=0;
  for (const s of verification.scenarios) {
    if (Object.values(s.initial ?? {}).some(rows=>rows.length)) seeded++;
    else if (passed.has(s.id) && s.steps.some(step=>step.command && step.expect?.status==='ok')) emptyWrites++;
  }
  return {unreachable,emptyWrites,seeded};
}

const SECRET_TOKEN_RE = /\b(?:sk-[A-Za-z0-9_-]{8,}|Bearer\s+\S+)\b/giu;
const KEY_ASSIGN_RE = /\b(?:api[_-]?key|secret|token)\s*[:=]\s*[^\s'",;]+/giu;
const WIN_PATH_RE = /[A-Za-z]:[\\/][^\s'"`,;)]+/gu;
const POSIX_PATH_RE = /\/(?:Users|home|tmp|var|etc|root|opt)\/[^\s'"`,;)]+/gu;

function sanitizeThinkingText(value) {
  if (typeof value !== 'string') return '';
  return value
    .replace(SECRET_TOKEN_RE, '[REDACTED]')
    .replace(KEY_ASSIGN_RE, '[REDACTED]')
    .replace(WIN_PATH_RE, '[path]')
    .replace(POSIX_PATH_RE, '[path]')
    .trim();
}

function buildTurnThinking({ generated, turn, trialWork, startedAtMs }) {
  if (!generated || typeof generated !== 'object') return undefined;
  const durationMs = Number.isFinite(startedAtMs) ? Math.max(0, Math.round(Date.now() - startedAtMs)) : null;
  const tokens = Number.isFinite(trialWork?.knownTokens) && trialWork.knownTokens > 0
    ? Math.round(trialWork.knownTokens)
    : null;

  if (typeof generated.reasoningContent === 'string' && generated.reasoningContent.trim()) {
    const text = sanitizeThinkingText(generated.reasoningContent).slice(0, 8000);
    if (text) {
      const firstLine = text.split(/\r?\n/u).map(line => line.trim()).find(Boolean) ?? '模型思维链';
      const summary = firstLine.length > 120 ? `${firstLine.slice(0, 119)}…` : firstLine;
      return { kind: 'reasoning', summary, text, tokens, durationMs };
    }
  }

  const decision = generated.strategyDecision ?? turn?.result?.strategyDecision;
  if (!decision || typeof decision !== 'object') return undefined;
  const lane = typeof (generated.lane ?? turn?.result?.lane) === 'string'
    ? (generated.lane ?? turn.result.lane).trim()
    : '';
  const shape = typeof decision.shape === 'string' ? decision.shape.trim() : '';
  const strategies = Array.isArray(decision.activeStrategies)
    ? decision.activeStrategies.filter(item => typeof item === 'string' && item.trim()).map(item => item.trim())
    : [];
  const reasons = Array.isArray(decision.reasons)
    ? decision.reasons.map(sanitizeThinkingText).filter(Boolean).slice(0, 8)
    : [];
  const reused = Array.isArray(generated.reusedArtifacts)
    ? generated.reusedArtifacts.map(sanitizeThinkingText).filter(Boolean).slice(0, 8)
    : [];

  const summaryParts = [];
  if (strategies.length) summaryParts.push(`启用 ${strategies.join(' + ')}`);
  if (shape) summaryParts.push(shape);
  else if (lane) summaryParts.push(lane);
  const leadReason = reasons[0] ? (reasons[0].length > 80 ? `${reasons[0].slice(0, 79)}…` : reasons[0]) : '';
  const summary = sanitizeThinkingText(
    [summaryParts.join(' · '), leadReason].filter(Boolean).join('：') || '协调者策略推演',
  ).slice(0, 160);

  const lines = [];
  if (lane) lines.push(`路由轨道：${lane}`);
  if (shape) lines.push(`执行形态：${shape}`);
  if (strategies.length) lines.push(`激活策略：${strategies.join(', ')}`);
  for (const reason of reasons) lines.push(`- ${reason}`);
  if (reused.length) lines.push(`复用产物：${reused.join(', ')}`);
  const text = sanitizeThinkingText(lines.join('\n')).slice(0, 4000);
  if (!text) return undefined;

  return { kind: 'structured', summary, text, tokens, durationMs };
}

function syncGuidancePackInPlace(target, next) {
  if (!target || !next || typeof next !== 'object') return next ?? target;
  for (const key of Object.keys(target)) {
    if (!(key in next)) delete target[key];
  }
  Object.assign(target, next);
  return target;
}

export function createKernelTrial(projectDir, { modelClient, inspect, authoring = 'rdl',
  designReview = modelClient === undefined, orchestration = modelClient === undefined,
  nativePresentation = modelClient === undefined,
  modelId = 'deepseek-flash', harnessId = 'deepseek-harness', harnessRegistry = null, env = process.env, contextWindow = 256_000, dataRoot = null } = {}) {
  const root = join(projectDir, 'kernel'), file = join(root, 'working.sqlite'), journal = join(root, 'conversation.json');
  const scopedReviewContext = (text, notes = {}, guidanceState = null) => {
    const promotedPractices = dataRoot ? (readCuratedLibraryState(dataRoot)?.promoted || []) : [];
    const projectLocalRules = readProjectAdaptations(projectDir)?.current?.localRules || [];
    const base = trialReviewContext(text, { ...notes, promotedPractices, projectLocalRules });
    if (guidanceState?.pack) {
      const concepts = Array.isArray(notes?.concepts) ? notes.concepts : [];
      const refreshed = assembleGuidancePack({
        text,
        concepts,
        previous: guidanceState.previous ?? null,
        spec: guidanceState.spec ?? guidanceState.previous ?? null,
        projectDir,
        dataRoot,
      });
      syncGuidancePackInPlace(guidanceState.pack, refreshed);
      guidanceState.concepts = concepts;
      return {
        ...base,
        templateChecks: guidanceState.pack?.slices?.intakeChecks ?? [],
      };
    }
    return base;
  };
  mkdirSync(root, { recursive: true });
  let state = readJsonFile(journal, { turns: [], authoring });
  // Persist the chosen front end on the first turn. Earlier projects keep their original protocol.
  const mode = state.authoring ?? 'rdl';
  const persist = () => writeJsonAtomic(journal, state);
  let meter, draft, active, activeRun, previewError, translating=false, closed=false, session = randomUUID();
  function progress(requestId) {
    return active && active.requestId===requestId
      ? {running:true,steps:structuredClone(active.workSteps)} : {running:false};
  }
  const working = () => existsSync(file) ? version(file) : null;
  const externDir = spec => materialize(join(root, 'sources', digest({contract:spec.contract, extern:spec.extern})), spec.contract, spec.extern);
  const previewFiles = createPreviewFiles(root, file, actors, externDir);
  const previewSteps = () => state.preview ?? [];
  const head = () => draft?.entry.requestId;
  function workFormBase(current) {
    const { number, request, contract, extern } = current;
    const business = digest({ number, request, contract, extern });
    return state.formDraftBase?.business === business ? state.formDraftBase : { business, version:previewBasis(current) };
  }
  const formScope = current => draft ? digest({ copy:draft.entry.token })
    : digest({ version:workFormBase(current).version, reset:state.resetId });
  const cardBasis = current => ({base:previewBasis(current), preview:head()});
  function clearCard() {
    delete state.decisions;
    delete state.pendingRead;
    delete state.cardBasis;
  }
  const unimplemented = () => state.unimplemented ?? state.turns
    .filter(turn=>turn.status==='blocked' && turn.result.unimplemented?.revision !== undefined)
    .map(turn=>({requestId:turn.requestId,...turn.result.unimplemented}));
  function resolveObligations(steps, spec) {
    const resolution = new Set();
    for (const entry of steps) for (const {requestId,rules} of entry.resolution ?? []) {
      if (rules.every(({group,id,hash})=>ruleFingerprint(spec,group,id)===hash)) resolution.add(requestId);
    }
    if (resolution.size) state.unimplemented=unimplemented().filter(item=>!resolution.has(item.requestId));
  }
  function supersededAnswers(turn) {
    const question=turn.feedbackRequestId;
    if (!question) return [];
    return unimplemented().filter(item=>{
      if (item.code===UNVERIFIED_CHANGE) return false;
      const attempt=state.turns.find(old=>old.requestId===item.requestId);
      return attempt?.feedbackRequestId===question && digest(attempt.answers)!==digest(turn.answers) &&
        !item.unlocated && item.quotes.every(quote=>attempt.answers.some(answer=>answer.text.includes(quote)) &&
          !turn.answers.some(answer=>answer.text.includes(quote)));
    }).map(item=>({requestId:item.requestId,rules:[]}));
  }
  function switchDraft(next) {
    draft?.change.close();
    draft=next;
    previewError=undefined;
    session=randomUUID();
  }
  function disposeSteps(prior, remaining) {
    const keep=new Set(remaining.map(entry=>entry.token));
    for (const entry of prior) if (!keep.has(entry.token)) previewFiles.remove(entry);
  }
  function changePreview(next, steps, { candidate, adopted } = {}) {
    const prior=state, old=previewSteps();
    state={...state};
    try {
      if (steps.length) state.preview=steps;
      else delete state.preview;
      if (candidate) state.candidate=candidate;
      else delete state.candidate;
      if (adopted) resolveObligations(old,adopted);
      if (state.cardBasis?.preview || adopted) clearCard();
      delete state.interruptedView;
      persist();
    } catch (error) {
      state=prior;
      next?.change.close();
      disposeSteps(steps,old);
      throw error;
    }
    switchDraft(next);
    disposeSteps(old,steps);
  }
  function syncJournal() {
    const latest=readJsonFile(journal);
    if (!latest || previewStamp(latest,latest.preview ?? [])===previewStamp(state,previewSteps())) return;
    switchDraft(undefined);
    state=latest;
    restorePreview();
  }
  function restorePreview() {
    const latest=previewSteps().at(-1);
    if (!latest) return;
    const current=working();
    if (current?.request===latest.requestId || current?.appearances?.at(-1)===latest.requestId) {
      resolveObligations(previewSteps(),current);
    } else if (current) {
      try {
        const restored=previewFiles.open(current, latest, {restore:true});
        if (restored.entry.token!==latest.token) {
          const next={...state,preview:[...previewSteps().slice(0,-1),restored.entry]};
          try { writeJsonAtomic(journal,next); }
          catch (error) { restored.change.discard(); throw error; }
          state=next;
        }
        draft=restored;
        return;
      }
      catch (error) {
        if (!['STALE_BASE','INVARIANT','TYPE','MAPPING','ERR_SQLITE_ERROR'].includes(error.code)) throw error;
        previewError=error.code;
        // A data race on the same adopted version can be reviewed again from its latest rows.
        if (latest.baseKey===previewBasis(current)) state.candidate=previewRecipe(latest,previewSteps());
      }
    }
    const old=previewSteps();
    delete state.preview;
    delete state.interruptedView;
    clearCard();
    persist();
    disposeSteps(old,[]);
  }
  // Pre-K9 projects have no saved verification. Recover only adopted turns from the conversation.
  function adoptedSources(current) {
    if (!current) return [];
    if (current.verification) return current.verification.sources;
    const sources = [];
    for (let n = 1; n <= current.number; n++) {
      const request = version(file, n).request;
      const turn = state.turns.find(t => request ? t.requestId === request : t.initial);
      if (!turn) continue;
      if (!turn.answers) sources.push({ text:turn.text });
      else {
        const owner = state.turns.find(t => t.requestId === (turn.intakeRequestId ?? turn.feedbackRequestId));
        const card = owner.result.intake ?? owner.result.clarification;
        sources.push({ text:owner.text }, ...card.questions.map(q => ({ text:q.text })),
          { text:turn.answers.map(a => a.text).join('\n') });
      }
    }
    return sources;
  }
  function ensureMeter() {
    // An explicitly submitted turn can recover from a failed transport. Keep the
    // original stopped meter and its unknown usage on disk. Never replay automatically.
    if (!meter || meter.summary().stopped === 'MODEL_ERROR') {
      const run = join(root, randomUUID());
      mkdirSync(run);
      meter = createMeter(run, modelClient);
    }
  }
  // The language menu uses the same call limits and ledger as user submissions.
  // No meter or model request is started when the local vocabulary is sufficient.
  async function translateTerms(instruction,items) {
    if (modelClient===null) fail('MODEL_NOT_CONFIGURED');
    if (active || translating || draft) fail('TRANSLATION_BUSY');
    translating=true;
    try {
      ensureMeter();
      const before=meter.summary().knownTokens;
      const content=await meter.forLevel('translate.'+randomUUID())('translation',instruction,items);
      return {content,usage:{total_tokens:meter.summary().knownTokens-before}};
    } finally { translating=false; }
  }
  function translationBasis() {
    const current=working();
    if (!current || active || draft) return {};
    return {trial:{working:basis(current)},kernelTerms:kernelTerms(current).map(t=>t.text)};
  }
  // Bind a checkpoint to the adopted version (including appearance-only edits),
  // the open questionnaire, the exact replies and the verified candidate.
  function viewKey(current, point) {
    const last = state.turns.findLast(t => t.status !== 'answered');
    return digest({ mode, base:basis(current), preview:head(), appearance:current?.appearances?.at(-1), reset:state.resetId,
      last:last?.requestId, card:state.decisions && last, decisions:state.decisions, read:state.pendingRead, point });
  }
  function availableView(current) {
    if (!state.interruptedView) return;
    const {key, ...point} = state.interruptedView;
    if (!point.input || !point.candidate || key !== viewKey(current,point)) return;
    const source = point.candidate.presentationOnly ? draft?.spec ?? current : point.candidate;
    if (!source || !checkedRules(source)) return;
    const input = structuredClone(point.input);
    if (input.reference) {
      // Rebuild the authorized selection in the new iframe session. The query
      // filter stays private, including when the original request had no card.
      try {
        const {read, ...selected} = action({...input.reference, method:'select', session, read:point.read});
        if (selected.binding !== input.reference.binding) return;
        input.reference = selected;
      } catch { return; }
    }
    return { ...point, input };
  }
  function safeReadRuns() {
    try { return readKernelRuns(projectDir); }
    catch { return []; }
  }
  function computeKnowledgeCount() {
    let total = 0;
    for (const turn of state.turns) {
      if (Array.isArray(turn?.result?.knowledge)) total += turn.result.knowledge.length;
      if (Array.isArray(turn?.result?.aiDefaults)) total += turn.result.aiDefaults.length;
      if (Array.isArray(turn?.result?.visualReview?.practices)) total += turn.result.visualReview.practices.length;
    }
    return total;
  }
  function computeContextUsage(current) {
    const activeSpec = draft?.spec ?? current;
    return inspectProjectContext({
      contract: activeSpec?.contract ?? null,
      turns: state.turns,
      runs: safeReadRuns(),
      knowledgeCount: computeKnowledgeCount(),
      reference: null,
      compactedTurns: Number(state.compactedTurns) || 0,
      modelId,
      harnessId,
      contextWindow,
    });
  }
  function compactContext({ keepRecent } = {}) {
    if (!active && !closed) syncJournal();
    if (active || translating || closed) fail('BUSY');
    const current = working();
    const activeSpec = draft?.spec ?? current;
    const compaction = compactConversationHistory(state.turns, {
      ...(keepRecent !== undefined && { keepRecent }),
      contract: activeSpec?.contract ?? null,
    });
    if (compaction.compactedCount > 0) {
      const prior = state;
      const compactedTurns = Math.max(Number(state.compactedTurns) || 0, compaction.compactedCount);
      state = {
        ...state,
        compactedTurns,
        ...(compaction.summary && { contextSummary: compaction.summary }),
      };
      try { persist(); }
      catch (error) {
        state = prior;
        throw error;
      }
    }
    return {
      ok: true,
      compaction,
      contextUsage: computeContextUsage(current),
    };
  }
  function view() {
    if (!active && !closed) syncJournal();
    if (!active && !closed && draft && !draft.change.isCurrent()) {
      switchDraft(undefined);
      restorePreview();
    }
    const current = working();
    const kernel = {
      session,
      history: [],
      working: current && basis(current),
      unimplemented: unimplemented(),
      contextUsage: computeContextUsage(current),
    };
    if (state.pendingPlan) {
      const { read: _privateRead, ...publicPlan } = state.pendingPlan;
      kernel.pendingPlan = publicPlan;
    }
    if (previewError) kernel.previewError=previewError;
    const point = !active && availableView(current);
    if (point) {
      kernel.canResumeView = true;
      kernel.resumeInput = point.input;
      kernel.viewError = { ...point.error };
    }
    if (current) {
      kernel.formDraftScope = formScope(current);
      const translator=createTranslator(readDraftTranslations(projectDir),'zh-CN');
      let last;
      function present(spec, request) {
        const { number, contract } = spec;
        const changes = last ? diffRules(last, spec).map(({ group, id, kind }) => ({ group, id, kind })) : [];
        last = spec;
        return {
          number, request, contract, changes, startEvidence:startEvidence(spec),
          ...(spec.design && {design:spec.design}),
          ...(spec.appearances && {appearances:spec.appearances}),
          ...(spec.presentation && {presentation:spec.presentation}),
          ...(spec.stabilityReceipt && {stabilityReceipt:spec.stabilityReceipt}),
          labels:localizedKernelLabels(spec,translator),
          verification:presentVerification(spec.verification),
        };
      }
      const requestOf = v => v.request ?? state.turns.find(r => r.initial)?.requestId;
      for (let n = 1; n < current.number; n++) {
        const old = version(file, n);
        kernel.history.push(present(old, requestOf(old)));
      }
      kernel.current = present(current, requestOf(current));
      kernel.actors = Object.values(actors(draft?.spec ?? current));
      kernel.canPreview = !draft && state.candidate?.base === current.number &&
        (state.candidate.baseKey === undefined || state.candidate.baseKey === previewBasis(current));
      if (draft) {
        const { layoutChanged, clearedRows, preservedRows, visibility, actionImpact, noChange } = draft.change;
        const { presentationOnly, trialConflict, parentRequestId } = draft.entry;
        const ruleDiffs = diffRules(current, draft.spec);
        const diffSummary = {
          added: ruleDiffs.filter(d => d.kind === 'added').length,
          changed: ruleDiffs.filter(d => d.kind === 'changed').length,
          removed: ruleDiffs.filter(d => d.kind === 'removed').length,
          items: ruleDiffs.slice(0, 12).map(({ group, id, kind }) => ({ group, id, kind })),
          frozenCount: draft.spec.stabilityReceipt?.frozenScope?.count ?? 0,
        };
        kernel.preview = { ...present(draft.spec, head()), layoutChanged, clearedRows, preservedRows, visibility, actionImpact, diffSummary,
          base: basis(current), parentRequestId, stepCount:previewSteps().length, canUndo:true,
          ...(presentationOnly && {presentationOnly}), ...(trialConflict && {trialConflict}), ...(noChange && {noChange}) };
      }
      const activeSpec = draft?.spec ?? current;
      const priorSpec = draft ? current : (current.number > 1 ? version(file, current.number - 1) : null);
      const visualModel = buildVisualModel({
        spec: activeSpec,
        previous: priorSpec,
        turns: state.turns,
        labels: localizedKernelLabels(activeSpec, translator),
      });
      kernel.visualModel = visualModel;
    }
    return { kernel, workingDraft: basis(current) };
  }
  function perspective({ entity, recordId, basis: requestedBasis, session: key } = {}) {
    if (!active && !closed) syncJournal();
    if (key !== undefined) checkSession(key);
    else if (closed) fail('STALE_BASE');
    const current = working();
    if (!current) fail('NO_TRIAL');
    let usedBasis;
    if (requestedBasis === 'preview') {
      if (!draft) fail('NO_PREVIEW');
      usedBasis = 'preview';
    } else if (requestedBasis === 'working') {
      usedBasis = 'working';
    } else {
      usedBasis = draft ? 'preview' : 'working';
    }
    const spec = usedBasis === 'preview' ? draft.spec : current;
    const filename = usedBasis === 'preview' ? draft.change.filename : file;
    const schema = spec.contract.entities.find(item => item.id === entity);
    if (!schema || !Number.isSafeInteger(recordId) || recordId <= 0) fail('TARGET');
    let rev = null;
    {
      using db = new DatabaseSync(filename, { readOnly: true, timeout: 5000 });
      const row = db.prepare(`SELECT _rev FROM "${schema.id}" WHERE _id=?`).get(recordId);
      if (row) rev = row._rev;
    }
    const translator = createTranslator(readDraftTranslations(projectDir), 'zh-CN');
    const labels = localizedKernelLabels(spec, translator);
    const labelOf = (group, id) => term(labels, group, id, true, fallbackLabel(id, true));
    const targetedCommands = spec.contract.commands.filter(cmd => cmd.target?.entity === entity);
    const entityQueries = spec.contract.queries.filter(q => q.entity === entity);
    const zeroCapRoles = new Set(spec.contract.roles.filter(role =>
      !spec.contract.commands.some(op => op.roles.includes(role)) &&
      !spec.contract.queries.some(op => op.roles.includes(role))));
    const actorEntries = [];
    const existingIdentities = Object.values(actors(spec));
    const coveredRoles = new Set(existingIdentities.flatMap(identity => identity.roles));
    const probeIdentities = [...existingIdentities];
    for (const role of zeroCapRoles) {
      if (!coveredRoles.has(role)) {
        probeIdentities.push({ id: `role-probe-${role}`, roles: [role] });
      }
    }
    using kernel = openKernel(spec.contract, { filename, externDir: externDir(spec), readOnly: true });
    for (const identity of probeIdentities) {
      const isOutsider = identity.roles.every(role => zeroCapRoles.has(role));
      let visible = false;
      let hasReadableQuery = false;
      let mergedFields = null;
      for (const q of entityQueries) {
        if (!q.roles.some(role => identity.roles.includes(role))) continue;
        if (q.input?.some(f => f.required && !('default' in f))) continue;
        hasReadableQuery = true;
        const res = kernel.query(q.id, identity, {}, { id: recordId });
        const found = res.status === 'ok' ? res.rows?.find(r => r._id === recordId) : undefined;
        if (found) {
          visible = true;
          mergedFields = { ...(mergedFields ?? {}), ...found };
        }
      }
      const caps = kernel.caps(identity, { ids: [recordId] });
      const allowedSet = new Set(caps.commands.filter(c => c.ids?.includes(recordId)).map(c => c.id));
      const allowedActions = [];
      const deniedActions = [];
      for (const cmd of targetedCommands) {
        const cmdLabel = labelOf('commands', cmd.id);
        if (allowedSet.has(cmd.id)) {
          allowedActions.push({ command: cmd.id, label: cmdLabel });
        } else {
          const hasRole = cmd.roles.some(role => identity.roles.includes(role));
          const reason = !hasRole ? 'ROLE' : (!visible && hasReadableQuery) ? 'TARGET' : (!visible && !hasReadableQuery) ? 'UNMEASURED' : 'GUARD';
          deniedActions.push({ command: cmd.id, label: cmdLabel, reason, rulePath: `commands.${cmd.id}` });
        }
      }
      const roleLabel = identity.roles.map(r => labelOf('roles', r)).join(' / ');
      actorEntries.push({
        id: identity.id,
        label: `${roleLabel} (${identity.id})`,
        roles: [...identity.roles],
        isOutsider,
        untested: false,
        visible,
        fields: mergedFields,
        allowedActions,
        deniedActions,
      });
    }
    const hasOutsiderEntry = actorEntries.some(entry => entry.isOutsider);
    if (!hasOutsiderEntry) {
      actorEntries.push({
        id: '__outsider__',
        label: '非成员 / 外部身份（未声明）',
        roles: [],
        isOutsider: true,
        untested: true,
        visible: false,
        fields: null,
        allowedActions: [],
        deniedActions: [],
      });
    }
    const requestOf = v => v.request ?? state.turns.find(r => r.initial)?.requestId;
    return {
      entity,
      recordId,
      rev,
      version: spec.number,
      requestId: usedBasis === 'preview' ? head() : requestOf(current),
      capturedAt: new Date().toISOString(),
      basis: usedBasis,
      actors: actorEntries,
    };
  }
  function checkSession(key) {
    if (!active && !closed) syncJournal();
    if (closed || session !== key) fail('STALE_BASE');
  }
  function frame(key) {
    checkSession(key);
    const active = draft?.spec ?? working();
    if (!active) fail('NO_TRIAL');
    const html = active.presentation
      ? renderPresentationHtml({ contract: active.contract, presentation: active.presentation, labels: active.labels || {} })
      : active.html;
    const records=JSON.stringify(trialRecordInputs(active.contract)).replace(/</gu,'\\u003c');
    return prototypePage(html, undefined, `<script>(${trialFormAgent})(${records});(${locateTrialAgent})();</script>`);
  }
  function action({ method, session: key, actor, id, input, entity, read, confirmed, requestId, hash, number, previewRequestId, formDraftScope, planId, note, targetRequestId, harnessId: requestedHarnessId, strategy: requestedStrategyRaw, executionMode: rawExecutionMode, customPrompt: rawCustomPrompt, runAcceptance: rawRunAcceptance },
    includeSelectionKey = false) {
    checkSession(key);
    if (method === 'approvePlan') return approvePlan({ planId, note, session: key, requestId });
    if (method === 'discardPlan') return discardPlan({ planId, session: key });
    if (method === 'undoToTurn') return undoToTurn({ targetRequestId, session: key });
    const current = working();
    if (!current) fail('NO_TRIAL');
    if (method === 'perspective') return perspective({ entity, recordId: id ?? arguments[0]?.recordId, basis: arguments[0]?.basis, session: key });
    if (method === 'upgradeNative') {
      if (active || translating || draft) fail('BUSY');
      const presentation = applyNativeUpgrade(file, current);
      session = randomUUID();
      return { ok: true, presentation, ...view() };
    }
    if (method === 'removeStyleOverride') {
      if (active || translating || draft) fail('BUSY');
      if (!current.presentation) fail('NO_PRESENTATION');
      const presentation = applyStyleOverrideRemoval(file, current, {
        target: arguments[0]?.target,
        clearAll: arguments[0]?.clearAll === true,
      });
      session = randomUUID();
      return { ok: true, presentation, ...view() };
    }
    if (method === 'export') {
      if (active || translating) fail('BUSY');
      if (draft) fail('PREVIEW_ACTIVE');
      if (confirmed !== true) fail('EXPORT_CONFIRMATION');
      if (current.number !== number || digest(current.contract) !== hash) fail('STALE_BASE');
      if (unimplemented().length) fail('UNIMPLEMENTED_CHANGE');
      const requestedHarness = typeof requestedHarnessId === 'string' && requestedHarnessId.trim()
        ? requestedHarnessId.trim()
        : 'kernel-native';
      const requestedStrategy = typeof requestedStrategyRaw === 'string' && requestedStrategyRaw.trim()
        ? requestedStrategyRaw.trim()
        : 'kernel-backed';
      const requestedExecutionMode = rawExecutionMode === 'workflow-dag' ? 'workflow-dag' : 'single-guided';
      const customPrompt = typeof rawCustomPrompt === 'string' ? rawCustomPrompt.trim() : '';
      const runAcceptance = rawRunAcceptance !== false;
      const exports = join(projectDir, 'exports');
      const releaseId = `V${current.number}-${randomUUID()}`;
      const directory = join(exports, releaseId);
      const exportSpec = current.presentation
        ? { ...current, html: renderPresentationHtml({ contract: current.contract, presentation: current.presentation, labels: current.labels || {} }) }
        : current;
      const run = orchestration ? beginKernelRun(projectDir, { requestId, kind:'delivery', mode: requestedHarness === 'kernel-native' ? 'local' : requestedHarness,
        baseRevision: current.number, baseHash: digest(current.contract) }) : undefined;
      return (async () => {
        try {
          const receipt = runDelivery({ current: exportSpec, directory, orchestration:run?.api, build:() => {
            mkdirSync(exports, { recursive:true });
            return exportApplication(exportSpec, directory);
          } });
          const latestText = state.turns.findLast((t) => typeof t.text === 'string' && t.text.trim())?.text ?? '';
          const exportGuidancePack = assembleGuidancePack({
            text: latestText,
            spec: exportSpec,
            projectDir,
            dataRoot,
          });
          const handoff = writeHandoffBundle(exportSpec, directory, {
            strategy: requestedStrategy,
            customPrompt,
            guidancePack: exportGuidancePack,
          });
          const compiledWf = handoff?.workflow ?? handoff?.compiledWorkflow;
          const wfSummary = compiledWf?.summary;
          const recordWorkflowGraph = requestedHarness !== 'kernel-native' || requestedExecutionMode === 'workflow-dag';
          let planNodeId;
          if (run?.api && wfSummary) {
            if (recordWorkflowGraph) {
              planNodeId = run.api.start({
                stage: 'module-b-plan',
                label: `Module B/C · ${compiledWf.processPlan?.methodology?.labelZh || wfSummary.complexityTier} (${wfSummary.taskCount} 任务 · ${wfSummary.waveCount} 波)`,
                executor: 'kernel',
                artifact: 'compiled-workflow.json',
              });
              run.api.end(planNodeId, { status: 'completed', artifact: 'compiled-workflow.json' });
            }
            run.api.ledger({
              agent: 'delivery-orchestrator',
              kind: 'workflow-wave',
              status: 'completed',
              ...(planNodeId ? { nodeId: planNodeId } : {}),
              summary: `Module B 选型 ${compiledWf.processPlan?.methodology?.labelZh || '标准'}，Module C 编译 ${wfSummary.taskCount} 任务 / ${wfSummary.waveCount} 波次（Γ ${wfSummary.coveredObjects}/${wfSummary.totalObjects}）`,
              reusedArtifacts: ['compiled-workflow.json', 'quality-contracts.json'],
            });
          }
          let harnessResult = null;
          if (harnessRegistry && (requestedHarness !== 'kernel-native' || runAcceptance)) {
            harnessResult = await harnessRegistry.execute(requestedHarness, {
              releaseDir: directory,
              strategy: requestedStrategy,
              executionMode: requestedExecutionMode,
              customPrompt,
              sessionId: `aisep-${releaseId.slice(0, 14)}`,
              maxRepairs: 1,
            }, { env });
          }
          if (run?.api) {
            const taskExecs = Array.isArray(harnessResult?.taskExecutions) ? harnessResult.taskExecutions : [];
            const recordedByTask = new Map();
            const bindings = compiledWf?.bindings || [];
            const waves = compiledWf?.graph?.waves || [];
            if (taskExecs.length > 0) {
              for (const exec of taskExecs) {
                const binding = bindings.find((b) => b.task.id === exec.taskId);
                const taskOk = exec.ok ?? (exec.status === 'completed');
                const skillLabel = exec.skill || exec.skillId || binding?.routed?.owner || 'kernel';
                const waveIdx = waves.findIndex((w) => Array.isArray(w) && w.includes(exec.taskId));
                const waveNum = exec.wave ?? (waveIdx >= 0 ? waveIdx + 1 : '-');
                const depNodeIds = (binding?.task?.dependsOn || [])
                  .map((dep) => recordedByTask.get(dep))
                  .filter(Boolean);
                const tNode = run.api.start({
                  stage: 'module-c-task',
                  label: `${exec.taskId} · ${binding?.task?.titleZh || skillLabel || 'Task'}`,
                  executor: 'tool',
                  dependsOn: depNodeIds.length ? depNodeIds : (planNodeId ? [planNodeId] : []),
                });
                run.api.end(tNode, {
                  status: taskOk ? 'completed' : 'failed',
                  ms: Number.isFinite(exec.durationMs) ? Math.round(exec.durationMs) : undefined,
                });
                recordedByTask.set(exec.taskId, tNode);
                run.api.ledger({
                  agent: 'coding-harness',
                  kind: 'workflow-wave',
                  status: taskOk ? 'completed' : 'failed',
                  nodeId: tNode,
                  durationMs: Number.isFinite(exec.durationMs) ? Math.round(exec.durationMs) : undefined,
                  summary: `Wave ${waveNum} · ${exec.taskId} (${skillLabel})`,
                });
              }
            }
            if (harnessResult?.acceptance) {
              const acc = harnessResult.acceptance;
              const qc = acc.report?.qualityContracts;
              let gateNode;
              if (recordWorkflowGraph) {
                const gateDeps = recordedByTask.size ? [...recordedByTask.values()] : (planNodeId ? [planNodeId] : []);
                gateNode = run.api.start({
                  stage: 'acceptance-gate',
                  label: acc.passed ? '独立黑盒与质量契约 (K) 验收' : '独立黑盒验收未通过',
                  executor: 'kernel',
                  dependsOn: gateDeps,
                  artifact: 'quality-contracts.json',
                });
                run.api.end(gateNode, {
                  status: acc.passed ? 'completed' : 'failed',
                  code: acc.passed ? undefined : (acc.failure?.code === 'QUALITY_CONTRACT_FAILED' ? 'QUALITY_CONTRACT_FAILED' : 'ACCEPTANCE_FAILED'),
                  artifact: 'quality-contracts.json',
                });
              }
              run.api.ledger({
                agent: 'expectation-verifier',
                kind: 'verify',
                status: acc.passed ? 'completed' : 'failed',
                ...(gateNode ? { nodeId: gateNode } : {}),
                durationMs: Number.isFinite(acc.durationMs) ? Math.round(acc.durationMs) : undefined,
                summary: qc
                  ? `HTTP 黑盒 ${acc.passed ? '通过' : '失败'} · 质量契约 K ${qc.passedCount}/${qc.total} 通过 (P95 ${qc.telemetry?.httpP95Ms ?? '-'}ms)`
                  : `HTTP 黑盒验收${acc.passed ? '通过' : '失败'}`,
              });
            }
          }
          const ok = harnessResult ? Boolean(harnessResult.ok) : true;
          run?.finish(ok ? 'completed' : 'failed', ok ? undefined : 'ACCEPTANCE_FAILED', { resultRevision: receipt.number, resultHash: receipt.hash });
          return {
            ...receipt,
            releaseId,
            handoff: handoff.manifest,
            harnessId: requestedHarness,
            strategy: requestedStrategy,
            executionMode: requestedExecutionMode,
            ...(harnessResult ? {
              acceptance: harnessResult.acceptance || null,
              harnessResult: {
                ok: harnessResult.ok,
                track: harnessResult.track,
                executionMode: harnessResult.executionMode || requestedExecutionMode,
                model: harnessResult.model || null,
                durationMs: harnessResult.durationMs || null,
                repairs: harnessResult.repairs ?? 0,
                usage: harnessResult.usage || null,
                traceCount: harnessResult.traceCount ?? 0,
                trace: harnessResult.trace || [],
                ...(Array.isArray(harnessResult.taskExecutions) ? { taskExecutions: harnessResult.taskExecutions } : {}),
              },
            } : {}),
          };
        } catch (error) {
          run?.finish('failed', error.code);
          throw error;
        }
      })();
    }
    if (['preview','discard','adopt','undo','reset','withdrawUnimplemented'].includes(method)) {
      if (active || translating) fail('BUSY');
      if (previewRequestId !== undefined && previewRequestId !== head()) fail('STALE_BASE');
      if (method === 'preview') {
        if (draft) fail('PREVIEW_ACTIVE');
        if (!state.candidate) fail('STALE_BASE');
        const next=previewFiles.open(current,state.candidate);
        changePreview(next,[next.entry]);
      } else if (method === 'withdrawUnimplemented') {
        if (confirmed !== true) fail('WITHDRAW_CONFIRMATION');
        const pending=unimplemented();
        if (!pending.some(item=>item.requestId===requestId)) fail('STALE_BASE');
        const next=pending.filter(item=>item.requestId!==requestId);
        writeJsonAtomic(journal,{...state,unimplemented:next});
        state.unimplemented=next;
      } else if (method === 'reset') {
        if (draft) fail('PREVIEW_ACTIVE');
        if (confirmed !== true) fail('CLEAR_CONFIRMATION');
        using db = new DatabaseSync(file, { timeout: 5000 });
        db.exec('BEGIN IMMEDIATE');
        try {
          rebuildTrialTables(db, current.contract, current.contract);
          db.exec('COMMIT');
        } finally { if (db.isTransaction) db.exec('ROLLBACK'); }
        // A reset can reuse a record number even if its displayed values are identical.
        state.resetId = randomUUID();
        delete state.interruptedView;
        persist();
        session = randomUUID();
      } else {
        if (!draft) fail('NO_PREVIEW');
        if (method !== 'discard' && previewBasis(current)!==draft.entry.baseKey) fail('STALE_BASE');
        if (method === 'adopt') {
          if (draft.change.layoutChanged && draft.change.preservedRows === undefined && confirmed !== true) fail('CLEAR_CONFIRMATION');
          if (draft.entry.presentationOnly && !draft.change.noChange) {
            const formDraftBase = workFormBase(current);
            // Preserve the scope already issued to open tabs, even if adoption
            // commits and the process stops before closing the preview journal.
            if (formDraftBase !== state.formDraftBase) {
              writeJsonAtomic(journal,{...state,formDraftBase});
              state.formDraftBase = formDraftBase;
            }
          }
          const wasPresentationOnly = Boolean(draft.entry?.presentationOnly);
          const adopted=draft.change.adopt(head());
          changePreview(undefined,[],{adopted});
          try {
            const latestText = state.turns.findLast((t) => typeof t.text === 'string' && t.text.trim())?.text ?? '';
            if (!wasPresentationOnly && adopted?.contract) {
              adaptProjectPractices(projectDir, {
                spec: adopted,
                feedback: latestText,
                projectId: basename(projectDir),
              });
            }
            const adaptedPack = assembleGuidancePack({
              text: latestText,
              previous: current,
              spec: adopted,
              projectDir,
              dataRoot,
            });
            persistGuidancePack(projectDir, adaptedPack);
          } catch { /* non-fatal */ }
        } else if (method === 'discard') {
          changePreview(undefined,[],{candidate:previewRecipe(draft.entry,previewSteps())});
        } else {
          if (!draft.change.isCurrent()) fail('STALE_BASE');
          const steps=previewSteps().slice(0,-1);
          const prior=steps.at(-1);
          let next;
          if (prior) {
            next=previewFiles.open(current,prior,{predecessor:draft});
            if (next.entry.trialConflict) {
              const {trialConflict}=next.entry;
              next.change.discard();
              next=previewFiles.open(current,prior,{restore:true});
              next.entry.trialConflict=trialConflict;
            }
            steps[steps.length-1]=next.entry;
          }
          changePreview(next,steps);
        }
      }
      return view();
    }
    const spec = draft?.spec ?? current, identity = actors(spec)[actor];
    if (!identity?.roles) fail('ROLE');
    const filename = draft?.change.filename ?? file;
    if ((formDraftScope !== undefined || method === 'draftReceipts') && formDraftScope !== formScope(current)) fail('STALE_BASE');
    if (method === 'draftReceipts') {
      if (!Array.isArray(input) || input.length > 128 || input.some(id=>typeof id!=='string' || !/^[\da-f-]{36}$/u.test(id))) fail('TYPE');
      using db=new DatabaseSync(filename,{readOnly:true,timeout:5000});
      const receipt=db.prepare('SELECT 1 FROM _requests WHERE actor=? AND key=? LIMIT 1');
      return { committed:input.filter(id=>receipt.get(actor,`${formDraftScope}:${id}`)) };
    }
    using kernel = openKernel(spec.contract, { filename, externDir: externDir(spec), readOnly: method !== 'command' });
    if (method === 'caps') return kernel.caps(identity);
    if (method === 'command') {
      const idempotencyKey=formDraftScope && typeof requestId==='string' && requestId ? `${formDraftScope}:${requestId}` : requestId;
      return kernel.command(id, identity, input, { idempotencyKey });
    }
    if (method === 'query') {
      const query = spec.contract.queries.find(q => q.id === id);
      const args = queryArgs(query, cleanParams(input));
      return kernel.query(id, identity, args.input, { id: args.id });
    }
    if (method !== 'select' || !Number.isSafeInteger(id)) fail('TARGET');
    for (const q of spec.contract.queries.filter(q => q.entity === entity)) {
      // A scoped selection cannot fall through to another, broader query.
      // Decode it like the original page read, then check this actor anew.
      let scope;
      if (read!==undefined) {
        if (q.id!==read?.query) continue;
        let args;
        try { args=queryArgs(q,cleanParams(read.input)); } catch { fail('TARGET'); }
        if (args.id!==undefined && args.id!==id) fail('TARGET');
        scope={query:q.id,input:{...args.input}};
      }
      const row = kernel.query(q.id, identity, scope?.input ?? {}, { id }).rows?.find(r => r._id === id);
      if (row) {
        // Only after an authorized read, pin the server's identity and revision. Never
        // send hidden columns or presenter text to the generation model.
        using db=new DatabaseSync(draft?.change.filename ?? file,{readOnly:true,timeout:5000});
        const stamp=db.prepare(`SELECT _createdAt, _rev FROM "${q.entity}" WHERE _id=?`).get(id);
        if (!stamp) fail('TARGET');
        const subject={actor,entity,id,stamp,reset:state.resetId,scope};
        const binding=digest({...subject,version:basis(spec),preview:head()});
        return {actor,session,entity,id,rev:stamp._rev,binding,...(scope && {read:scope}),revision:spec.number,
          quote:`${entity} #${id}${recordExcerpt(spec.contract,entity,row)}`,...(includeSelectionKey && {selectionKey:digest(subject)})};
      }
    }
    fail('TARGET');
  }
  async function submit(body) {
    const { requestId, intent = 'requirements', previewRequestId } = body;
    if (typeof requestId !== 'string' || !requestId.trim()) fail('REQUEST_REQUIRED');
    const onlyView = body.resumeView === true;
    if (!active && !closed) syncJournal();
    const saved = state.turns.find(t => t.requestId === requestId);
    if (onlyView && saved && !saved.result.resumedView) fail('STALE_VIEW');
    if (saved?.result.unimplemented?.code===UNVERIFIED_CHANGE) fail(UNVERIFIED_CHANGE);
    if (saved) return saved;
    if (active || translating || closed) fail('BUSY');
    if (body.session !== undefined) checkSession(body.session);
    if (previewRequestId !== undefined && previewRequestId !== head()) fail('STALE_BASE');
    if (draft && previewRequestId === undefined && body.session === undefined) fail(onlyView ? 'STALE_VIEW' : 'PREVIEW_ACTIVE');
    if (modelClient === null) fail('MODEL_NOT_CONFIGURED');
    const policy = loadRuntimePolicy();
    const rawAttachments = Array.isArray(body.attachments) ? body.attachments.slice(0, policy.attachments.maxPerTurn) : [];
    const current = working();
    const previous = draft?.spec ?? current;
    const baseKey=previewBasis(current), startedFrom=draft;
    if (draft && (draft.entry.baseKey!==baseKey || !draft.change.isCurrent())) fail('STALE_BASE');
    const suppliedBase=body.base ?? body.working;
    if (suppliedBase !== undefined && !(suppliedBase===current?.number || digest(suppliedBase)===digest(basis(current)))) fail('STALE_BASE');
    const guarded=Boolean(draft || body.session!==undefined || suppliedBase!==undefined);
    const point = availableView(current);
    if (onlyView) {
      if (!point) fail('STALE_VIEW');
      // Confirmations may omit the original text and the server-held selection.
      const {answers, intakeRequestId, intakeHash, feedbackRequestId, questionnaireHash} = body;
      const submitted = { intent, text:answers && !body.text ? point.input.text : body.text, answers,
        intakeRequestId, intakeHash, feedbackRequestId, questionnaireHash,
        previewRequestId:head(),
        reference:body.reference ?? (answers ? point.input.reference : undefined) };
      if (digest(submitted) !== digest(point.input)) fail('STALE_VIEW');
    }
    const rawText = typeof body.text === 'string' ? body.text : '';
    const approvedPlanId = typeof body.approvedPlanId === 'string' && body.approvedPlanId ? body.approvedPlanId : undefined;
    const approvedPlan = body.approvedPlan && typeof body.approvedPlan === 'object' ? body.approvedPlan : undefined;
    if (approvedPlanId && state.pendingPlan?.planId !== approvedPlanId) fail('PLAN_NOT_FOUND');
    // A stopped attempt leaves the existing card open. A successful draft
    // clears decisions and a replacement card gets its own id and hash.
    const last = state.decisions && state.turns.findLast(t=>t.result.intake || t.result.clarification);
    const inheritedAttachmentRefs = rawAttachments.length
      ? rawAttachments
      : (body.answers || intent.startsWith('confirm-'))
        ? (Array.isArray(last?.attachments) && last.attachments.length
          ? last.attachments
          : state.turns.findLast(t => Array.isArray(t.attachments) && t.attachments.length)?.attachments ?? [])
        : approvedPlanId && Array.isArray(state.pendingPlan?.attachments) && state.pendingPlan.attachments.length
          ? state.pendingPlan.attachments
          : [];
    const loadedAttachments = loadTurnAttachments(projectDir, inheritedAttachmentRefs);
    const turn = {
      requestId, intent, createdAt: new Date().toISOString(), text: rawText,
      ...(rawAttachments.length && loadedAttachments.records.length && { attachments: loadedAttachments.records }),
      result: {},
    };
    let resume, text = turn.text, reference = body.reference, pendingRead, selectedSubject;
    if (onlyView && reference) reference = { ...reference, read:point.read };
    if (body.answers || intent.startsWith('confirm-')) {
      const card = last?.result?.intake ?? last?.result?.clarification;
      const { answers } = body;
      const cardMismatch = !card || card.requestId !== (body.intakeRequestId ?? body.feedbackRequestId) ||
        (card.hash ?? card.questionnaireHash) !== (body.intakeHash ?? body.questionnaireHash) ||
        card.working?.hash !== basis(previous)?.hash || card.revision !== previous?.number ||
        card.previewRequestId !== head() || (state.cardBasis && digest(state.cardBasis)!==digest(cardBasis(current))) ||
        !Array.isArray(answers) || answers.length === 0 || answers.length > card.questions.length;
      if (cardMismatch) fail(onlyView ? 'STALE_VIEW' : 'STALE_CARD');
      const byId = new Map();
      const validIds = new Set(card.questions.map(q => q.id));
      for (const item of answers) {
        if (!item || typeof item.questionId !== 'string' || !validIds.has(item.questionId) ||
          byId.has(item.questionId) || typeof item.text !== 'string') fail(onlyView ? 'STALE_VIEW' : 'STALE_CARD');
        byId.set(item.questionId, item.text);
      }
      const answeredEntries = [];
      for (const [index, question] of card.questions.entries()) {
        const rawText = byId.get(question.id);
        const trimmed = typeof rawText === 'string' ? rawText.trim() : '';
        const isRequired = question.required !== false && question.optional !== true;
        if (isRequired && !trimmed) fail(onlyView ? 'STALE_VIEW' : 'STALE_CARD');
        if (trimmed) answeredEntries.push({ index, questionId: question.id, text: rawText });
      }
      if (!answeredEntries.length) fail(onlyView ? 'STALE_VIEW' : 'STALE_CARD');
      turn.answers = answeredEntries.map(({ questionId, text }) => ({ questionId, text }));
      turn[current ? 'feedbackRequestId' : 'intakeRequestId'] = last.requestId;
      const replies = turn.answers.map(a => a.text);
      const answeredDecisions = answeredEntries.map(({ index }) => state.decisions[index]).filter(Boolean);
      resume = { decisions: answeredDecisions.length ? answeredDecisions : state.decisions, replies, answer: replies.join('\n') };
      // Restore only the saved intake that passed the request, hash and version checks.
      if (!current && last.result.intake && last.result.brief) resume.brief=last.result.brief;
      text = last.text;
      reference = last.reference && {...last.reference,read:state.pendingRead};
    }
    if (typeof text !== 'string' || !text.trim()) fail('TEXT_REQUIRED');
    if (reference) {
      // Only the server's previously saved question can outlive the iframe session.
      // Recheck the same role's visibility, version and physical record before reuse.
      const restore = (resume || approvedPlanId) && reference.binding;
      const savedRead = resume ? state.pendingRead : approvedPlanId ? body._pendingPlanRead : undefined;
      const {read,selectionKey,...selected}=action({ ...reference, method:'select', ...(restore && {session, ...(savedRead && {read:savedRead})}) },true);
      pendingRead=read;
      if (reference.binding && reference.binding!==selected.binding) fail('STALE_REFERENCE');
      turn.reference=selected;
      selectedSubject=selectionKey;
    }
    const selection = reference && { entity: reference.entity, id: reference.id };
    // A refresh or appearance revision can rotate the session for the same
    // record. Keep the validated record, scope and card answers in the identity.
    const requestKey=digest({text,subject:selectedSubject});
    const retryKey=resume ? digest({requestKey,card:last.requestId,answers:turn.answers}) : requestKey;
    const input = { intent, text, ...(head() && {previewRequestId:head()}), ...(turn.reference && {reference:turn.reference}), ...(resume && {answers:turn.answers,
      ...(current ? {feedbackRequestId:last.requestId, questionnaireHash:last.result.clarification.questionnaireHash}
        : {intakeRequestId:last.requestId, intakeHash:last.result.intake.hash})}) };
    const cached = point && digest(point.input) === digest(input) && point.candidate;
    if (onlyView && !cached) fail('STALE_VIEW');
    if (cached && resume) turn.text = point.answerText;
    const supersedeInterrupted = Boolean(!cached && state.interruptedView && intent !== 'question');
    const journalAtStart = digest(readJsonFile(journal));
    function checkTurnBase() {
      if (cached && !availableView(working())) fail('STALE_VIEW');
      if (closed || startedFrom!==draft || (draft && !draft.change.isCurrent()) ||
          previewBasis(working())!==baseKey || digest(readJsonFile(journal))!==journalAtStart) fail('STALE_BASE');
      if (!turn.reference) return;
      let selected;
      try { selected=action({...turn.reference,method:'select',session,read:pendingRead}); }
      catch (error) {
        if (!['ROLE','TARGET'].includes(error.code)) throw error;
        fail('STALE_REFERENCE');
      }
      if (selected.binding!==turn.reference.binding) fail('STALE_REFERENCE');
    }
    const runMode = modelClient ? 'simulated' : 'live';
    const run = orchestration ? beginKernelRun(projectDir, { requestId, kind:'turn', mode: runMode,
      baseRevision: current?.number, baseHash: current && digest(current.contract), previewRequestId: head() }) : undefined;
    const trace = run?.api;
    const startedAtMs = Date.now();
    let lastGenerated;
    active=turn;
    activeRun=run;
    turn.workSteps=[{key:'received',at:turn.createdAt}];
    const stage=key=>{
      if (turn.workSteps.at(-1).key!==key) turn.workSteps.push({key,at:new Date().toISOString()});
    };
    function localStep(stage, perform, { dependsOn, artifact } = {}) {
      const id = trace?.start({ stage, executor:'kernel', dependsOn });
      try {
        const value = perform();
        trace?.end(id, { status:'completed', artifact });
        return { id, value };
      } catch (error) {
        trace?.end(id, { status:'failed', code:error.code });
        throw error;
      }
    }
    try {
      ensureMeter();
      const dir = join(root, randomUUID());
      mkdirSync(dir);
      const before=meter.summary().product;
      const effortSteps = new Map();
      const send=meter.forLevel(requestId, (effort,kind)=>{
        const step = effortSteps.get(kind);
        if (step) step.reasoningEffort = effort;
      });
      function trialWork() {
        const {mode:usageMode,product:after}=meter.summary();
        return {mode:usageMode,calls:after.calls-before.calls,retries:after.retries-before.retries,
          knownTokens:after.knownTokens-before.knownTokens,unknown:after.unknown-before.unknown};
      }
      const guidancePack = assembleGuidancePack({
        text,
        previous,
        spec: previous,
        projectDir,
        dataRoot,
        concepts: [],
      });
      const guidanceState = { pack: guidancePack, previous, spec: previous, concepts: [] };
      const turnReviewContext = (reviewText, notes = {}) => scopedReviewContext(reviewText, notes, guidanceState);
      function finish(next) {
        const resultSpec = next?.spec ?? (turn.initial ? working() : undefined);
        if (guidancePack) {
          if (resultSpec?.contract) {
            try {
              const refreshedPack = assembleGuidancePack({
                text,
                concepts: guidanceState.concepts,
                previous,
                spec: resultSpec,
                projectDir,
                dataRoot,
              });
              syncGuidancePackInPlace(guidancePack, refreshedPack);
            } catch { /* retain latest guidancePack */ }
          }
          try { persistGuidancePack(projectDir, guidancePack); } catch { /* non-fatal */ }
          const guidanceSummary = summarizeGuidancePack(guidancePack);
          if (guidanceSummary) turn.result.guidanceSummary = guidanceSummary;
        }
        turn.result.trialWork=trialWork();
        if (!turn.result.thinking) {
          const thinking = buildTurnThinking({
            generated: lastGenerated,
            turn,
            trialWork: turn.result.trialWork,
            startedAtMs,
          });
          if (thinking) turn.result.thinking = thinking;
        }
        if (run) turn.result.runId = run.id;
        if (cached) turn.result.viewFailures=point.failures;
        turn.finishedAt = new Date().toISOString();
        const prior=state;
        const pending=turn.result.unimplemented;
        const outstanding=pending?.revision!==undefined && unimplemented();
        state={...state,turns:[...state.turns,turn]};
        if (outstanding) {
          const duplicate=pending.retryKey && outstanding.some(item=>item.retryKey===pending.retryKey);
          state.unimplemented=duplicate ? outstanding : [...outstanding,{requestId,...pending}];
        }
        if (turn.status !== 'answered' && turn.status !== 'plan_pending') delete state.interruptedView;
        if (approvedPlanId && turn.status !== 'plan_pending') delete state.pendingPlan;
        if (next) {
          state.preview=[...previewSteps(),next.entry];
          delete state.candidate;
        }
        try { persist(); }
        catch (error) {
          state=prior;
          next?.change.discard();
          throw error;
        }
        if (next) switchDraft(next);
        // A completed, explicitly bound submission has used its own budget.
        // Transport and usage stops still obey the meter's existing recovery rules.
        if (guarded && !meter.summary().stopped) meter=undefined;
        run?.finish((turn.status === 'clarification' || turn.status === 'plan_pending') ? 'waiting' : turn.status === 'blocked' ? 'blocked' : 'completed',
          pending?.code, resultSpec ? { resultRevision: resultSpec.number, resultHash: digest(resultSpec.contract) } : undefined);
        return turn;
      }
      // A pending card or interrupted page keeps the protocol that produced it.
      // Once the user has explicitly approved a Plan proposal, skip redundant cold-start designReview
      // so we never ask surprise clarification questions AFTER Plan approval.
      const reviewedDraft = resume ? last.result.productDraft : cached?.productDraft;
      const useDesignReview = designReview && !current && !selection && !approvedPlan && (Boolean(reviewedDraft) || (!resume && !cached));
      if (cached) {
        stage('resumeView');
        turn.result.resumedView = true;
        const id = trace?.start({ stage:'resumeView', executor:'kernel', status:'pending' });
        trace?.end(id, { status:'reused' });
      }
      const ask=(kind,instruction,data,retry=0,{parallel=false,effort,lockEffort=false,responseFormat,parentId,onCallId}={})=>{
        if (closed) fail('STALE_BASE');
        if (kind==='productDraft' || kind==='productReview' || kind==='advice') stage(kind);
        else if (kind==='ui') stage(retry?'reviseView':'drawing');
        else if (kind==='expectation') stage(retry?'reviseChecks':'independent');
        else if (kind==='question') stage('clarify');
        else if (retry) stage('reviseRules');
        else if (kind==='contract' && ['intake','advice','clarify','productReview'].includes(turn.workSteps.at(-1).key)) stage('draft');
        else stage(current?'feedback':resume?'draft':'intake');
        effortSteps.set(kind,turn.workSteps.at(-1));
        let call;
        const turnImages = loadedAttachments.imageDataUrls.length && ['productDraft', 'productReview', 'intake', 'contract', 'ui'].includes(kind)
          ? loadedAttachments.imageDataUrls
          : undefined;
        return send(kind,instruction,data,retry,{resumeView:turn.result.resumedView===true,
          ...(parallel && {parallel:true}), ...(useDesignReview && {autoEffort:true}), effort,
          ...(lockEffort && {lockEffort:true}), ...(responseFormat && {responseFormat}),
          ...(turnImages && { images: turnImages }),
          ...(trace && {
            onCallStart: facts => {
              call = trace.start({ stage:kind, executor:'model', parentId, ...facts });
              onCallId?.(call);
            },
            onCallEnd: facts => trace.end(call,facts),
          }) });
      };
      const inspectPage=async (contract,html,options)=>{
        stage('inspectView');
        const id = trace?.start({ stage:'inspectView', executor:'kernel', parentId:options?.parentId });
        try {
          const checked = await (inspect ? inspect(contract,html,options)
            : validateUi(contract,html,current ? options : {...options,checkCreate:true}));
          trace?.end(id, { status:'completed' });
          return checked;
        } catch (error) {
          trace?.end(id, { status:'failed', code:error.code });
          throw error;
        }
      };
      const originals=[...new Set([text,resume?.answer,...(resume?.replies ?? [])].filter(Boolean))];
      function preserveRules(source, location) {
        const startedAt = new Date().toISOString();
        try {
          const result = preserveBusiness(previous,source,{ originals,
            beforeExtern:externDir(previous), afterExtern:location, trialReaders:new Set(Object.keys(actors(previous))) });
          writeJsonAtomic(join(dir,'preservation.json'),result.preservation);
          trace?.ledger({ agent:'preservation-guard', kind:'preserve', status:'completed', startedAt,
            finishedAt:new Date().toISOString(), summary:`held=${result.preservation.held}, replaced=${result.preservation.replaced.length}` });
          return result;
        } catch (error) {
          if (error.code==='BUSINESS_REGRESSION') {
            writeJsonAtomic(join(dir,'preservation-failure.json'),error.diagnostic);
            trace?.ledger({ agent:'preservation-guard', kind:'counterexample', status:'failed', startedAt,
              finishedAt:new Date().toISOString(),
              mismatch:{ ruleRef:error.diagnostic?.rule, actual:error.diagnostic?.reason ?? 'BUSINESS_REGRESSION' } });
          }
          throw error;
        }
      }
      function preserveChecked(source) {
        checkTurnBase();
        // Returning to the adopted rules restores their original evidence.
        if (!checkedRules(source) || !diffRules(current,source).length) return;
        return preserveRules(source,source.externDir);
      }
      const revokeDefault = body.revokeDefault;
      const historyScope = computeHistoryScope(current, previous, draft?.change.filename ?? file);
      const pendingIssues = unimplemented();
      const priorFailure = pendingIssues.length
        ? { count: pendingIssues.length, code: pendingIssues.at(-1)?.code }
        : undefined;
      const selectedTarget = body.selectedTarget && typeof body.selectedTarget === 'object' && typeof body.selectedTarget.target === 'string'
        ? body.selectedTarget
        : null;
      const useNativePresentation = Boolean(previous?.presentation || selectedTarget || (nativePresentation && !previous));
      const attachmentBlocks = loadedAttachments.documentBlocks.length ? loadedAttachments.documentBlocks : undefined;
      const generated = cached || await generateTurn({ ask, text, ...(attachmentBlocks && { attachmentsContext: attachmentBlocks }), reviewReady, reviewContext: turnReviewContext, guidancePack,
        enablePlanGate: policy.routing.enablePlanGate !== false,
        teamworkMinModules: policy.routing.teamworkMinModules || 2,
        maxSelfHealRounds: policy.routing.maxSelfHealRounds ?? 2,
        native: useNativePresentation,
        ...(selectedTarget && { selectedTarget }),
        historyScope,
        ...(priorFailure && { priorFailure }),
        ...(approvedPlan && { approvedPlan }),
        designReview:useDesignReview, parallelUi:(useDesignReview || Boolean(approvedPlan)) ? {inspect:inspectPage} : undefined,
        conversation:true, authoring:mode, sources:previous?.verification?.sources ?? adoptedSources(current), previous, selection, resume, dir,
        checkCurrent:checkTurnBase,
        onLedgerEvent: event => trace?.ledger(event),
        ...(revokeDefault && { revokeDefault }),
        ...(trace && { orchestration: { ...trace, inspect:inspectPage,
          ...(current && guarded && {preserve:preserveChecked}) } }) });
      lastGenerated = generated;
      checkTurnBase();
      if (generated.lane) {
        trace?.setLane(generated.lane);
        turn.result.lane = generated.lane;
      }
      if (generated.strategyDecision) {
        trace?.setStrategy(generated.strategyDecision, generated.reusedArtifacts);
        turn.result.strategyDecision = generated.strategyDecision;
      }
      if (approvedPlanId) turn.result.approvedPlanId = approvedPlanId;
      const ledgerEvents = Array.isArray(generated.ledger) ? generated.ledger
        : Array.isArray(generated.blackboard) ? generated.blackboard : null;
      if (ledgerEvents) trace?.setLedger(ledgerEvents);
      const inheritedAiDefaults = resume
        ? (Array.isArray(last?.result?.aiDefaults) && last.result.aiDefaults.length
          ? last.result.aiDefaults
          : Array.isArray(last?.result?.productDraft?.aiDefaults) && last.result.productDraft.aiDefaults.length
            ? last.result.productDraft.aiDefaults
            : undefined)
        : undefined;
      const aiDefaults = Array.isArray(generated.aiDefaults) && generated.aiDefaults.length
        ? generated.aiDefaults
        : inheritedAiDefaults;
      if (Array.isArray(aiDefaults)) turn.result.aiDefaults = aiDefaults;
      if (revokeDefault?.id) turn.result.revokedDefaults = [revokeDefault.id];
      // Keep the review record in the transcript and with a verified page retry.
      const designRecord = !current ? Object.fromEntries(['productDraft','brief','removed','understanding','knowledge']
        .filter(key => generated[key] !== undefined).map(key => [key,generated[key]])) : {};
      Object.assign(turn.result,designRecord);
      const presentationOnly = generated.presentationOnly === true;
      const note = typeof generated.note === 'string' ? generated.note.trim() : '';
      if (intent==='question' && !generated.reply) fail('QUESTION_UNANSWERED');
      if (generated.planProposal) {
        const planId = randomUUID();
        const strategyReasons = Array.isArray(generated.strategyReasons)
          ? generated.strategyReasons
          : Array.isArray(generated.planProposal.strategyReasons)
            ? generated.planProposal.strategyReasons
            : Array.isArray(generated.strategyDecision?.reasons)
              ? generated.strategyDecision.reasons
              : [];
        const signals = generated.signals ?? generated.planProposal.signals ?? generated.strategyDecision?.signals ?? null;
        const activeStrategies = Array.isArray(generated.activeStrategies)
          ? generated.activeStrategies
          : Array.isArray(generated.planProposal.activeStrategies)
            ? generated.planProposal.activeStrategies
            : Array.isArray(generated.strategyDecision?.activeStrategies)
              ? generated.strategyDecision.activeStrategies
              : ['plan'];
        state.pendingPlan = {
          planId,
          requestId,
          text,
          ...(loadedAttachments.records.length && { attachments: loadedAttachments.records }),
          ...(turn.reference && { reference: turn.reference }),
          ...(pendingRead && { read: pendingRead }),
          createdAt: turn.createdAt,
          proposal: generated.planProposal,
          strategyReasons,
          ...(signals && { signals }),
          activeStrategies,
        };
        turn.status = 'plan_pending';
        turn.result.planId = planId;
        turn.result.planProposal = generated.planProposal;
        if (strategyReasons.length) turn.result.strategyReasons = strategyReasons;
        if (note) turn.result.message = note;
        return finish();
      }
      if (generated.reply) {
        turn.status='answered';
        turn.result.message=generated.reply;
      } else if (!generated.contract && !presentationOnly) {
        if (supersedeInterrupted && state.interruptedView) { delete state.interruptedView; persist(); }
        turn.status = 'clarification';
        Object.assign(turn.result,await cardFor(requestId, generated.decisions, previous, text, ask, generated.brief, head()));
        checkTurnBase();
        if (note) turn.result.message = note;
        const presented = turn.result.intake ?? turn.result.clarification;
        // Only an open card needs a private read context across restarts.
        // Keep filters out of the public transcript and the authoring prompt.
        state.pendingRead=pendingRead;
        state.cardBasis=cardBasis(current);
        // Ordinal replies refer to the choices in the order the person saw.
        state.decisions = presented.questions.map((q,i) => ({...generated.decisions[i],
          options:q.options.map(o=>o.text),reason:q.recommendation.reason}));
      } else {
        if (supersedeInterrupted && state.interruptedView) { delete state.interruptedView; persist(); }
        const source = presentationOnly ? previous : generated;
        const { contract, extern, labels, design } = source;
        let verification=source.verification;
        const location = presentationOnly ? externDir(previous) : cached ? materialize(dir, contract, extern) : generated.externDir;
        if (contract.gaps.length) {
          turn.status='blocked';
          turn.result.unimplemented=unresolvedRequirements(contract,originals,current);
          return finish();
        }
        let demonstrated=[], preservation=generated.runNodes?.preserve;
        if (current && guarded && !presentationOnly) {
          if (!checkedRules(source)) {
            turn.status='blocked';
            turn.result.unimplemented={code:UNVERIFIED_CHANGE,quotes:[...new Set([text,...(resume?.replies ?? [])])],
              unlocated:0,revision:current.number,retryKey};
            finish();
            fail(UNVERIFIED_CHANGE);
          }
          let protectedChange = generated.preservation;
          if (!protectedChange && diffRules(current,source).length) {
            const step = localStep('preserve', () => preserveRules(source,location), {artifact:'preservation.json'});
            protectedChange = step.value;
            preservation = step.id;
          }
          if (protectedChange) {
            verification=protectedChange.verification;
            demonstrated=protectedChange.demonstrated;
            turn.result.preservation=protectedChange.preservation;
          }
        }
        const restyle = presentationOnly || generated.refreshUi;
        const alignment = cached ? point.alignment : alignmentSummary(dir,source);
        let page, rendering;
        try {
          if (generated.pageError) throw generated.pageError;
          page = generated.page;
          if (page == null) {
            rendering = trace?.start({ stage:'render', executor:'kernel', dependsOn:preservation ? [preservation] : [] });
            const askView = rendering ? (kind, prompt, data, retry, options) =>
              ask(kind,prompt,data,retry,{ ...options, parentId:rendering }) : ask;
            const inspectView = rendering ? (contract,html,options) =>
              inspectPage(contract,html,{ ...options, parentId:rendering }) : inspectPage;
            page = await generateUi({ ask:askView, contract, labels, design, brief:turn.result.brief, dir, externDir:location,
              inspect:inspectView, previous, uiRequested:restyle || !!cached, cosmetic:presentationOnly && generated.cosmetic,
              native: useNativePresentation, ...(selectedTarget && { selectedTarget }), guidancePack,
              request:previous ? originals.slice(0,resume ? 2 : 1).join('\n') : undefined });
            trace?.end(rendering, { status:'completed', artifact:'ui/index.html' });
          }
        } catch (error) {
          if (rendering) trace.end(rendering, { status:'failed', code:error.code });
          checkTurnBase();
          const transport = error.code === 'MODEL_ERROR';
          if ((!transport && error.code !== 'UI_INVALID') || error.failure?.code === 'UI_RECORD_PROJECTION' ||
            !(cached || presentationOnly || generated.report?.passed) || !checkedRules(source)) {
            if (cached) { delete state.interruptedView; persist(); }
            throw error;
          }
          const candidate = presentationOnly ? { presentationOnly, cosmetic:generated.cosmetic }
            : { contract, extern, labels, design, verification, refreshUi:generated.refreshUi, ...designRecord };
          if (note) candidate.note = note;
          // Raw diagnostics stay in the attempt archive, never in the workbench or transcript.
          const cause = error.failure?.code;
          const detail = transport ? { code:'VIEW_INTERRUPTED' } : { code:'UI_INVALID', attempts:error.attempts,
            ...(['UI_RECORD_QUERY','UI_RECORD_BINDING','OUTPUT_TRUNCATED'].includes(cause) && {cause}) };
          const failures = [...(cached ? point.failures : []), { requestId, error:detail, trialWork:trialWork() }];
          const savedView = { input, read:pendingRead, ...(resume && {answerText:turn.text}), candidate, alignment, error:detail, failures };
          state.interruptedView = { key:viewKey(current,savedView), ...savedView };
          persist();
          if (transport) fail('VIEW_INTERRUPTED');
          throw error;
        }
        checkTurnBase();
        const { html, title, presentation, stabilityReceipt } = page;
        const spec = { contract, extern, html, labels, ...(design && {design}),
          ...(presentation && { presentation }),
          ...(stabilityReceipt && { stabilityReceipt }),
          ...(Array.isArray(aiDefaults) && { aiDefaults }),
          selection:presentationOnly ? previous.selection : selection, verification };
        if (stabilityReceipt) turn.result.stabilityReceipt = stabilityReceipt;
        turn.result.verification = presentVerification(spec.verification);
        turn.result.stageSummary = { uiAttempts:page.attempts, ...(alignment && {alignment}) };
        if (page.visualReview) turn.result.visualReview = page.visualReview;
        const rendered = rendering ?? generated.runNodes?.render;
        let next;
        if (!current) {
          stage('install');
          localStep('install', () => {
            const pending = join(dir, 'initial.sqlite');
            openKernel(contract, { filename: pending, externDir:location }).close();
            startTrial(pending, spec);
            renameSync(pending, file);
          }, { dependsOn:[generated.runNodes?.verify,rendered].filter(Boolean), artifact:'contract.json' });
          turn.initial = true;
          if (title) turn.result.title = title;
          turn.status = 'prototype';
          if (note) turn.result.message = note;
          session = randomUUID();
        } else {
          stage('preview');
          const changes=diffRules(previous,spec);
          if (!presentationOnly && !changes.length && previous.html===html) fail('NO_BUSINESS_CHANGE');
          const net=netPreview(current,spec);
          const resolution = supersededAnswers(turn);
          const proved=demonstrated.filter(check=>changes.some(({group,id})=>`${group}.${id}`===check.key));
          if (!net.presentationOnly && changes.length) for (const pending of unimplemented()) {
            // An independent replay can observe a changed write in a later
            // read, even when the write still returns the same record id.
            const covered=pending.code===UNVERIFIED_CHANGE
              ? demonstrated.length>0 && (pending.retryKey===retryKey || pending.retryKey===requestKey)
              : pending.quotes?.length && !pending.unlocated && pending.quotes.every(quote=>
                proved.some(check=>check.words.some(word=>word.includes(quote))));
            if (covered) resolution.push({requestId:pending.requestId,
              rules:changes.map(({group,id})=>({group,id,hash:ruleFingerprint(spec,group,id)}))});
          }
          next=localStep('preview', () => previewFiles.open(current,{...net, base:current.number, requestId, parentRequestId:head(),
            baseStamp:draft?.entry.baseStamp, preserveRows:mode==='thin' || canPreserveLayout(current.contract,contract,file), resolution},
          {predecessor:draft,allowNoChange:!!draft}), { dependsOn:[preservation,rendered].filter(Boolean), artifact:'ui/index.html' }).value;
          const autoDirectStyle = Boolean(
            presentationOnly
            && selectedTarget
            && !startedFrom
            && policy.routing.autoStyleDirectApply !== false
            && !next.change.noChange,
          );
          if (autoDirectStyle) {
            next.change.adopt(requestId);
            turn.status = 'note';
            turn.result.presentationOnly = true;
            turn.result.directApplied = true;
            turn.result.verification = presentVerification(next.spec.verification);
            const targetLabel = selectedTarget.label || selectedTarget.target;
            turn.result.message = note || `已直接更新「${targetLabel}」的外观样式，如有需要可随时回退。`;
            session = randomUUID();
            next = undefined;
          } else {
            turn.status = 'note';
            if (presentationOnly) turn.result.presentationOnly=true;
            turn.result.verification=presentVerification(next.spec.verification);
            turn.result.preview={base:basis(current), parentRequestId:head(), steps:[...previewSteps().map(entry=>entry.requestId),requestId]};
            turn.result.message = [note, '改动已生成，可在右侧试用并决定是否采用。'].filter(Boolean).join('\n\n');
          }
        }
        clearCard();
        if (resume && last.result.intake) last.result.intake.confirmedByRequestId = requestId;
        return finish(next);
      }
      return finish();
    } catch (error) {
      if (supersedeInterrupted && state.interruptedView && !['VIEW_INTERRUPTED', 'UI_INVALID'].includes(error.code)) {
        delete state.interruptedView;
        try { persist(); } catch { /* ignore cleanup error on failure */ }
      }
      run?.finish('failed', error.code);
      throw error;
    } finally {
      active = undefined;
      activeRun = undefined;
    }
  }
  restorePreview();
  function turns() {
    if (!active && !closed) syncJournal();
    return state.turns;
  }
  function recovery(error) {
    const current = working();
    const diagnostic = safeDiagnostic(error);
    return {
      workingPreserved: Boolean(current),
      cardOpen: Boolean(state.decisions),
      canResumeView: Boolean(!active && availableView(current)),
      ...(diagnostic && { diagnostic }),
    };
  }
  async function approvePlan({ planId, note, session: key, requestId = randomUUID() } = {}) {
    if (!active && !closed) syncJournal();
    if (key !== undefined) checkSession(key);
    else if (closed) fail('STALE_BASE');
    const plan = state.pendingPlan;
    if (!plan || typeof planId !== 'string' || plan.planId !== planId) fail('PLAN_NOT_FOUND');
    const trimmedNote = typeof note === 'string' ? note.trim() : '';
    const approvedPlan = {
      ...structuredClone(plan.proposal),
      ...(trimmedNote && { note: trimmedNote }),
    };
    return submit({
      requestId,
      intent: 'requirements',
      text: plan.text,
      ...(Array.isArray(plan.attachments) && plan.attachments.length && { attachments: plan.attachments }),
      ...(plan.reference && { reference: plan.reference }),
      ...(plan.read && { _pendingPlanRead: plan.read }),
      approvedPlan,
      approvedPlanId: planId,
      session: key ?? session,
      ...(head() && { previewRequestId: head() }),
    });
  }
  function discardPlan({ planId, session: key } = {}) {
    if (!active && !closed) syncJournal();
    if (key !== undefined) checkSession(key);
    else if (closed) fail('STALE_BASE');
    if (active || translating) fail('BUSY');
    const plan = state.pendingPlan;
    if (!plan || typeof planId !== 'string' || plan.planId !== planId) fail('PLAN_NOT_FOUND');
    delete state.pendingPlan;
    persist();
    return view();
  }
  async function revokeDefault({ requestId = randomUUID(), defaultId, session: key, previewRequestId } = {}) {
    if (!active && !closed) syncJournal();
    if (key !== undefined) checkSession(key);
    const current = working();
    if (!current) fail('NO_TRIAL');
    if (typeof defaultId !== 'string' || !defaultId.trim()) fail('DEFAULT_NOT_FOUND');
    const activeSpec = draft?.spec ?? current;
    const model = buildVisualModel({ spec: activeSpec, turns: state.turns });
    const found = model.aiDefaults.find(item => item.id === defaultId && item.reversible && item.active);
    if (!found) fail('DEFAULT_NOT_FOUND');
    return submit({
      requestId,
      intent: 'revoke-default',
      text: `关闭默认规则：${found.label}`,
      revokeDefault: found,
      session: key ?? session,
      ...(previewRequestId !== undefined ? { previewRequestId } : head() ? { previewRequestId: head() } : {}),
    });
  }
  function undoToTurn({ targetRequestId, session: key } = {}) {
    if (!active && !closed) syncJournal();
    if (key !== undefined) checkSession(key);
    else if (closed) fail('STALE_BASE');
    if (active || translating) fail('BUSY');
    const policy = loadRuntimePolicy();
    if (policy.routing.enableCheckpointUndo === false) fail('UNDO_DISABLED');
    if (typeof targetRequestId !== 'string' || !targetRequestId.trim()) fail('TARGET_REQUIRED');
    const idx = state.turns.findIndex(t => t.requestId === targetRequestId);
    if (idx < 0) fail('TURN_NOT_FOUND');

    // Safely archive current conversation & trial database before mutating.
    const archiveStamp = `${Date.now()}-${randomUUID().slice(0, 6)}`;
    const archiveDir = join(root, 'undo-archive', archiveStamp);
    mkdirSync(archiveDir, { recursive: true });
    if (existsSync(journal)) copyFileSync(journal, join(archiveDir, 'conversation.json'));
    if (existsSync(file)) copyFileSync(file, join(archiveDir, 'trial.sqlite'));

    // Discard any open preview draft & pending gates.
    if (draft) {
      draft.change.discard();
      draft = undefined;
    }
    const keptTurns = state.turns.slice(0, idx + 1);
    const removedCount = state.turns.length - keptTurns.length;
    const keptIds = new Set(keptTurns.map(t => t.requestId));

    let restoredVersion = null;
    if (existsSync(file)) {
      const hasInitial = keptTurns.some(t => t.initial);
      if (!hasInitial) {
        rmSync(file, { force: true });
      } else {
        let targetVersionNumber = 1;
        let targetAppearanceRequest = null;
        {
          using db = new DatabaseSync(file, { readOnly: true, timeout: 5000 });
          const versions = db.prepare('SELECT number, request FROM _versions ORDER BY number ASC').all();
          for (const v of versions) {
            if (v.number === 1 || (v.request && keptIds.has(v.request))) {
              targetVersionNumber = v.number;
            }
          }
          const hasApp = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='_appearances'").get();
          if (hasApp) {
            const apps = db.prepare('SELECT request FROM _appearances WHERE version=? ORDER BY seq ASC').all(targetVersionNumber);
            for (const a of apps) {
              if (keptIds.has(a.request)) targetAppearanceRequest = a.request;
            }
          }
        }
        const restored = rollbackToVersion(file, {
          versionNumber: targetVersionNumber,
          appearanceRequest: targetAppearanceRequest,
        });
        restoredVersion = restored.number;
      }
    }

    state = {
      ...state,
      turns: keptTurns,
      preview: [],
    };
    delete state.decisions;
    delete state.pendingRead;
    delete state.cardBasis;
    delete state.pendingPlan;
    delete state.interruptedView;
    delete state.candidate;
    if (Array.isArray(state.unimplemented)) {
      state.unimplemented = state.unimplemented.filter(item => keptIds.has(item.requestId));
    }
    session = randomUUID();
    persist();
    return {
      ok: true,
      targetRequestId,
      removedTurns: removedCount,
      restoredVersion,
      archiveStamp,
      ...view(),
    };
  }
  return { submit, action, frame, view, perspective, compactContext, approvePlan, discardPlan, revokeDefault, undoToTurn, translationBasis, translateTerms, progress, turns, recovery,
    close: () => { closed=true; activeRun?.finish('failed','RUN_INTERRUPTED'); draft?.change.close(); } };
}
