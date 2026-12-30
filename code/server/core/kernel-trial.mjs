import { kernelTerms, localizedKernelLabels } from './kernel-language.mjs';
import { buildVisualModel } from './kernel-visual-model.mjs';
import { projectAiDefaults, resolvePresentRuleRefs } from './kernel-defaults.mjs';
import { label as fallbackLabel, term } from '../../shared/kernel-vocabulary.js';
import { readDraftTranslations } from './dsl-translations.mjs';
import { createTranslator } from '../../shared/i18n.js';
import { adviseQuestions, productReviewContext, reviewReady } from '../knowledge/decision-guidance.mjs';
import { adaptProjectPractices, readCuratedLibraryState, readProjectAdaptations } from '../knowledge/practice-adaptation.mjs';
import { assembleGuidancePack, persistGuidancePack, summarizeGuidancePack } from '../knowledge/guidance-pack.mjs';
import { buildChangeContext, changeRequest } from '../../kernel/gen/route-context.mjs';
import { locateTrialAgent } from '../../shared/studio/kernel-locate.js';
import { trialFormAgent, trialRecordInputs } from '../../shared/studio/kernel-drafts.js';
import { randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import { readJsonFile, writeJsonAtomic } from '../store.mjs';
import { generateTurn, generateUi, intakeEvidence, materialize, missingCreationPaths, missingTargetProjections } from '../../kernel/gen/pipeline.mjs';
import { mergeAiDefaults } from '../../kernel/gen/contract-helpers.mjs';
import { combinePreviewStability, useNativePage } from '../../kernel/gen/ui-pipeline.mjs';
import { renderPresentationHtml } from '../../kernel/render/index.mjs';
import { walkPresentationNode } from '../../kernel/dsl/presentation.mjs';
import { runDelivery } from '../../kernel/gen/coordinator.mjs';
import { exportApplication, writeHandoffBundle } from '../../kernel/export/index.mjs';
import { reviewCandidateRoleContinuity, verificationSummary } from '../../kernel/gen/expectation.mjs';
import { createCoordLedger } from '../../kernel/gen/coord-ledger.mjs';
import { turnExecution } from '../../kernel/gen/route-plan.mjs';
import { healPreservationRegression } from '../../kernel/gen/plan-and-revise.mjs';
import { createMeter } from '../../kernel/gen/usage.mjs';
import { inspectPageReference } from './page-reference.mjs';
import { diffRules, rollbackToVersion, startTrial, version } from '../../kernel/gen/change.mjs';
import { canPreserveLayout } from '../../kernel/runtime/layout.mjs';
import { openKernel } from '../../kernel/runtime/runtime.mjs';
import { digest, rebuildTrialTables } from '../../kernel/runtime/storage.mjs';
import { prototypePage, queryArgs, validateUi } from '../../kernel/http.mjs';
import { createPreviewFiles, netPreview, previewBasis } from './kernel-preview.mjs';
import { probeRoleMigration } from './kernel-role-migration.mjs';
import { createConversationRequests, untilStopped } from './kernel-requests.mjs';
import { REFERENCE_CONTEXT_INSTRUCTION, resolveConversationReference } from './conversation-reference.mjs';
import { preserveBusiness } from './kernel-preservation.mjs';
import { checkpointHistoryAnchors, createCheckpointPreserver } from './kernel-preservation-checkpoints.mjs';
import { createInputAuthorityPreserver } from './kernel-preservation-input-review.mjs';
import { beginKernelRun, readKernelRuns } from './kernel-orchestration.mjs';
import { prepareStudioDelivery, defaultsReviewAccepted, publicAcceptance, publicExecutionEvidence, observedAcceptanceStatus, recordStudioAcceptance, writeStudioHarnessReceipt, clarifyNativeHandoff, createStudioStaging,
  sanitizeDeliveryEvidence, createDeliveryEventSink } from './kernel-delivery-evidence.mjs';
import { compactConversationHistory, inspectProjectContext } from '../../kernel/context/context-engine.mjs';
import { applyNativeUpgrade, applyStyleOverrideRemoval, computeHistoryScope } from './kernel-native-view.mjs';
import { loadRuntimePolicy, normalizeRuntimePolicy } from '../policy.mjs';
import { loadTurnAttachments } from '../skills/document-skill.mjs';

const fail = code => { throw Object.assign(new Error(code), { code }); };
const UNVERIFIED_CHANGE = 'UNVERIFIED_CHANGE';
function previewRecipe({ token, baseStamp, now, trialConflict, parentRequestId, ...recipe }, steps) {
  return { ...recipe, resolution:steps.flatMap(step=>step.resolution ?? []) };
}
function scopeReviewNotice(before, after, receipt) {
  if (receipt?.verdict !== 'UNKNOWN_SCOPE') return undefined;
  const groups = { entity:'entities', command:'commands', query:'queries', invariant:'invariants', quality:'qualityContracts', scenario:'scenarios' };
  const names = { role:'角色', entity:'对象', command:'动作', query:'查询', invariant:'约束', quality:'质量要求', scenario:'场景',
    view:'页面', 'view-meta':'页面属性', node:'控件', shell:'页面外壳', override:'样式', html:'' };
  const read = (spec, item) => {
    if (item.kind === 'role') return spec?.contract?.roles?.includes(item.id) || undefined;
    if (groups[item.kind]) return spec?.contract?.[groups[item.kind]]?.find(value => value.id === item.id);
    if (item.kind === 'override') {
      const value = spec?.presentation?.overrides?.find(entry => entry.target === item.id);
      return value && { style:value.style, ...(value.semanticAnchor && { semanticAnchor:value.semanticAnchor }) };
    }
    if (item.kind === 'shell') {
      const { navigation, brandTitle, theme, homeByRole, subsystems } = spec?.presentation || {};
      return { navigation, brandTitle, theme, homeByRole, subsystems };
    }
    const view = spec?.presentation?.views?.find(value => value.id === item.id);
    if (item.kind === 'view' || item.kind === 'view-meta') {
      if (!view) return undefined;
      const { root, ...metadata } = view;
      return metadata;
    }
    if (item.kind === 'node') {
      let found;
      for (const candidate of spec?.presentation?.views || []) walkPresentationNode(candidate.root, (node, parent, slot) => {
        if (node.id === item.id) {
          const { children, headerActions, rowActions, content, item: repeated, items, steps, ...properties } = node;
          const index = Array.isArray(parent?.[slot]) ? parent[slot].indexOf(node) : -1;
          found = { ...properties, parent:parent?.id || null, slot:slot || null,
            ...(index >= 0 && { index }),
            ...(Array.isArray(items) && { items:items.map(({ content: _content, ...rest }) => rest) }),
            ...(Array.isArray(steps) && { steps:steps.map(({ content: _content, ...rest }) => rest) }) };
        }
      });
      return found;
    }
  };
  const changes = receipt.actualChanges || [];
  const details = changes.map(item => ({ ...item,
    before:item.kind === 'html' ? (item.beforeText === undefined ? undefined : { 文字:item.beforeText }) : read(before, item),
    after:item.kind === 'html' ? (item.afterText === undefined ? undefined : { 文字:item.afterText }) : read(after, item) }));
  const scalar = value => value == null ? '无' : typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
    ? String(value).slice(0, 40) : Array.isArray(value) ? `${value.length} 项` : '具体内容';
  const describe = ({ before: old, after: next, detail }) => {
    if (detail === 'order' && Number.isInteger(old?.index) && Number.isInteger(next?.index)) {
      return `位置 ${old.index + 1} → ${next.index + 1}`;
    }
    if (old === undefined && next?.style) return Object.entries(next.style).slice(0, 2).map(([key, value]) => `${key} ${scalar(value)}`).join('，');
    const a = old?.style ?? old, b = next?.style ?? next;
    if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
      const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])]
        .filter(key => JSON.stringify(a[key]) !== JSON.stringify(b[key])).slice(0, 2);
      return keys.map(key => `${key} ${scalar(a[key])} → ${scalar(b[key])}`).join('，');
    }
    return '';
  };
  const lines = details.map(item => {
    const action = { added:'新增', modified:'调整', removed:'移除' }[item.change] || '变化';
    const summary = describe(item);
    return `- ${action}${names[item.kind] ?? '内容'} ${item.id}${summary ? `：${summary}` : ''}`;
  });
  const changedKeys = new Set(changes.map(item => item.key));
  for (const key of receipt.unresolvedChanges || []) if (!changedKeys.has(key)) lines.push(`- ${key} 仍需复查`);
  const message = ['以下候选变化的范围尚未核实，请在右侧查看后决定是否采用：', ...lines.slice(0, 6),
    ...(lines.length > 6 ? [`- 另有 ${lines.length - 6} 项变化，请继续查看预览。`] : []),
    ...(!lines.length ? ['- 当前证据不足以确认修改范围。'] : [])].join('\n');
  return { message, details };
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

function conciseUnderstandingTopic({ turn, resultSpec, generated, text }) {
  const candidates = [
    turn?.result?.title,
    resultSpec?.presentation?.brandTitle,
    resultSpec?.design?.title,
    generated?.brief,
    generated?.understanding?.facts?.[0],
    turn?.text,
    text,
  ];
  for (const raw of candidates) {
    if (typeof raw !== 'string') continue;
    const cleaned = raw.replace(/\s+/gu, ' ').trim()
      .replace(/^(?:我想做一个|想做一个|帮我做一个|做一个|我想做|帮我做|请帮我|请|现在|把)/u, '')
      .replace(/[。！？.!?]+$/u, '')
      .trim();
    if (!cleaned) continue;
    return cleaned.length > 26 ? `${cleaned.slice(0, 25)}…` : cleaned;
  }
  return '';
}

function buildTurnUnderstandingSnapshot({ turn, current, next, resultSpec, text, generated }) {
  if (!turn || typeof turn !== 'object') return undefined;
  const phase = turn.status === 'clarification' || turn.status === 'plan_pending'
    ? 'discussion'
    : turn.status === 'blocked'
      ? 'blocked'
      : next
        ? (turn.result?.presentationOnly ? 'appearance_preview' : 'preview')
        : turn.status === 'answered'
          ? 'discussion'
          : (resultSpec || turn.initial || turn.result?.directApplied)
            ? 'adopted'
            : 'discussion';
  const baseVersion = current?.number ?? null;
  const effectiveSpec = resultSpec ?? (turn.status === 'answered' ? current : null);
  const version = effectiveSpec?.number ?? baseVersion;
  const questions = (turn.result?.intake?.questions || turn.result?.clarification?.questions || [])
    .filter(q => q && typeof q.text === 'string' && q.text.trim())
    .map(q => ({ id: q.id, text: q.text.trim(), ...(q.optional === true && { optional: true }) }));
  const facts = [];
  if (typeof turn.text === 'string' && turn.text.trim()) facts.push(turn.text.trim());
  else if (typeof text === 'string' && text.trim()) facts.push(text.trim());
  if (Array.isArray(turn.answers)) {
    for (const ans of turn.answers) {
      if (typeof ans?.text === 'string' && ans.text.trim()) facts.push(ans.text.trim());
    }
  }
  const summarySource = typeof generated?.brief === 'string' && generated.brief.trim()
    ? generated.brief.trim()
    : typeof turn.result?.message === 'string' && turn.result.message.trim()
      ? turn.result.message.trim()
      : '';
  const summary = summarySource.length > 360 ? `${summarySource.slice(0, 359)}…` : summarySource;
  const proposedChanges = Array.isArray(next?.entry?.changes)
    ? next.entry.changes.slice(0, 12).map(ch => `${ch.group}.${ch.id}`)
    : Array.isArray(turn.result?.planProposal?.steps)
      ? turn.result.planProposal.steps.slice(0, 8).map(step => typeof step === 'string' ? step : step?.title).filter(Boolean)
      : [];
  const topic = conciseUnderstandingTopic({ turn, resultSpec: effectiveSpec, generated, text });
  return {
    requestId: turn.requestId,
    baseVersion,
    version,
    phase,
    ...(topic && { topic }),
    ...(summary && { summary }),
    facts: [...new Set(facts)].slice(0, 8),
    ...(questions.length > 0 && { openQuestions: questions }),
    ...(proposedChanges.length > 0 && { proposedChanges }),
    hasSpec: Boolean(effectiveSpec?.contract),
    specRevision: effectiveSpec?.number ?? null,
    specRequest: effectiveSpec?.request ?? (turn.initial ? turn.requestId : (next ? turn.requestId : current?.request ?? null)),
    recordedAt: turn.finishedAt || new Date().toISOString(),
  };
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
  modelId = 'deepseek-flash', harnessId = 'deepseek-harness', harnessRegistry = null, env = process.env, contextWindow = 256_000, dataRoot = null,
  runtimePolicy = undefined } = {}) {
  const currentPolicy = () => runtimePolicy === undefined ? loadRuntimePolicy() : normalizeRuntimePolicy(runtimePolicy);
  const root = join(projectDir, 'kernel'), file = join(root, 'working.sqlite'), journal = join(root, 'conversation.json');
  const scopedReviewContext = (text, notes = {}, guidanceState = null) => {
    const promotedPractices = dataRoot ? (readCuratedLibraryState(dataRoot)?.promoted || []) : [];
    const projectLocalRules = readProjectAdaptations(projectDir)?.current?.localRules || [];
    const base = trialReviewContext(text, { ...notes, promotedPractices, projectLocalRules });
    if (guidanceState?.pack) {
      const concepts = Array.isArray(notes?.concepts) ? notes.concepts : [];
      const refreshed = assembleGuidancePack({
        text: guidanceState.text,
        turns: guidanceState.turns,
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
  let meter, draft, active, activeRun, activeControl, previewError, translating=false, closed=false, session = randomUUID();
  const requests = createConversationRequests(root);
  function progress(requestId) {
    return active && active.requestId===requestId
      ? {
          running:true,
          steps:structuredClone(active.workSteps),
          ...(active.interimUnderstanding && { interimUnderstanding: structuredClone(active.interimUnderstanding) }),
        }
      : {running:false};
  }
  const working = () => existsSync(file) ? version(file) : null;
  const defaultVersions = current => current
    ? Array.from({ length: current.number }, (_, index) => index + 1 === current.number ? current : version(file, index + 1))
    : [];
  const defaultsFor = (spec, current, steps = []) => projectAiDefaults({
    spec, versions: defaultVersions(current), turns: state.turns, previewSteps: steps,
  });
  const externDir = spec => materialize(join(root, 'sources', digest({contract:spec.contract, extern:spec.extern})), spec.contract, spec.extern);
  const previewFiles = createPreviewFiles(root, file, actors, externDir);
  const previewSteps = () => state.preview ?? [];
  const head = () => draft?.entry.requestId;
  function requestStatus(requestId, scope) {
    if (typeof requestId !== 'string' || !requestId || !scope || typeof scope !== 'object') fail('REQUEST_SCOPE');
    if (!active && !closed) syncJournal();
    return requests.status(requestId, scope, active, state.turns);
  }
  function stopRequest(requestId, scope) {
    const status = requestStatus(requestId, scope);
    if (!requests.matching(requestId, scope)) fail('REQUEST_NOT_FOUND');
    if (status.status === 'running' && activeControl?.requestId === requestId) {
      requests.update(requestId, 'stop_requested', { stopRequestedAt:new Date().toISOString() });
      activeControl.controller.abort();
      return requests.status(requestId, scope, active, state.turns);
    }
    // An orderly shutdown invalidated this exact local turn before recording
    // localClosed. A crash or an unseen process has no such proof and remains unknown.
    if (status.status === 'unknown' && status.localClosed === true) {
      const at = new Date().toISOString();
      requests.update(requestId, 'stopped', { stopRequestedAt:status.stopRequestedAt ?? at, stoppedAt:at });
      return requests.status(requestId, scope, active, state.turns);
    }
    return status;
  }
  function workFormBase(current) {
    const { number, request, contract, extern } = current;
    const business = digest({ number, request, contract, extern });
    return state.formDraftBase?.business === business ? state.formDraftBase : { business, version:previewBasis(current) };
  }
  const formScope = current => draft ? digest({ copy:draft.entry.token })
    : digest({ version:workFormBase(current).version, reset:state.resetId });
  const cardBasis = current => ({base:previewBasis(current), preview:head()});
  const planBasis = current => ({
    version: 1,
    working: previewBasis(current) ?? null,
    preview: draft ? { requestId: draft.entry.requestId, token: draft.entry.token } : null,
    reset: state.resetId ?? null,
  });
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
  function decisionSources(current, previous, previousDefaults) {
    const base = previous?.verification?.sources ?? adoptedSources(current);
    const active = new Set(previousDefaults.filter(item => item.origin === 'user' &&
      (item.decisionStatus === 'rejected' || item.active === false)).map(item => item.id.toLowerCase()));
    const decisions = [];
    for (const turn of state.turns) {
      if (!['answered', 'blocked'].includes(turn.status) || turn.result?.decisionBasis?.previewRequestId ||
          turn.result?.decisionBasis?.revision > current?.number) continue;
      if ((turn.result?.recordedDecisions ?? []).some(item => item?.kind === 'reject' &&
          active.has(String(item.id).toLowerCase()) && item.quote === turn.text?.trim())) {
        decisions.push({ text: turn.text.trim() });
      }
    }
    // An active later veto must remain after older accepted reversals in the
    // source sequence. Repetition is intentional when the same words recur.
    return [...base, ...decisions];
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
    if (input.contextReference) {
      // A checkpoint is server-held, but its page session may have rotated.
      // Re-resolve the same version and target before exposing a retry.
      try {
        const owner = input.contextReference.scope?.actor, active = draft?.spec ?? current;
        if (!active || !actors(active)[owner]) return;
        const requestOf = spec => spec.request ?? state.turns.find(item => item.initial)?.requestId ?? null;
        const rebound = { ...input.contextReference, scope:{ ...input.contextReference.scope, session } };
        input.contextReference = resolveConversationReference(rebound, {
          projectId:basename(projectDir), session, actor:owner, working:basis(current),
          active:{ ...active, request:head() ?? requestOf(active) }, previewRequestId:head(),
          version:number => { const spec = version(file, number); return { ...spec, request:requestOf(spec) }; },
        }).reference;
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
      const { read: _privateRead, planBasis: _privatePlanBasis, ...publicPlan } = state.pendingPlan;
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
      const versions = defaultVersions(current);
      let last;
      function present(spec, request) {
        const { number, contract } = spec;
        const changes = last ? diffRules(last, spec).map(({ group, id, kind }) => ({ group, id, kind })) : [];
        const appearance = spec.appearances?.at(-1);
        // Appearance overlays do not replace the immutable business snapshot.
        // Show the receipt archived for the visible overlay, never a stale
        // passing receipt inherited from the earlier business version.
        const receipt = spec === draft?.spec ? spec.stabilityReceipt : appearance
          ? state.turns.findLast(turn => turn.requestId === appearance)?.result?.stabilityReceipt
          : spec.stabilityReceipt;
        const decisions = projectAiDefaults({ spec, versions, turns: state.turns,
          includeConversationDecisions: spec === current || spec === draft?.spec,
          previewSteps: spec === draft?.spec ? previewSteps() : [] });
        const userDecisions = decisions.filter(item => item.origin === 'user');
        const aiDefaults = decisions.filter(item => item.origin !== 'user');
        last = spec;
        return {
          number, request, contract, changes, startEvidence:startEvidence(spec),
          aiDefaults, userDecisions,
          ...(spec.design && {design:spec.design}),
          ...(spec.appearances && {appearances:spec.appearances}),
          ...(spec.presentation && {presentation:spec.presentation}),
          ...(!spec.presentation && typeof spec.html === 'string' && {pageHash:digest(spec.html)}),
          ...(receipt && {stabilityReceipt:receipt}),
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
          frozenCount: draft.spec.stabilityReceipt?.passed === true
            ? (draft.spec.stabilityReceipt.frozenReport || []).filter(item => item.intact).length : 0,
        };
        kernel.preview = { ...present(draft.spec, head()), layoutChanged, clearedRows, preservedRows, visibility, actionImpact, diffSummary,
          base: basis(current), parentRequestId, stepCount:previewSteps().length, canUndo:true,
          ...(presentationOnly && {presentationOnly}), ...(trialConflict && {trialConflict}), ...(noChange && {noChange}) };
      }
      const activeSpec = draft?.spec ?? current;
      const priorSpec = draft ? current : (current.number > 1 ? version(file, current.number - 1) : null);
      const visualDecisions = projectAiDefaults({ spec: activeSpec, versions, turns: state.turns,
        previewSteps: draft ? previewSteps() : [] });
      const visualModel = buildVisualModel({
        spec: activeSpec,
        previous: priorSpec,
        turns: state.turns,
        aiDefaults: visualDecisions.filter(item => item.origin !== 'user'),
        labels: localizedKernelLabels(activeSpec, translator),
      });
      visualModel.userDecisions = visualDecisions.filter(item => item.origin === 'user');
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
      if (current.number !== number || digest(current.contract) !== hash) fail('STALE_BASE');
      const exportOptions = arguments[0];
      const deliveryJournal = readJsonFile(journal, state);
      if (previewStamp(deliveryJournal, deliveryJournal.preview ?? []) !== previewStamp(state, previewSteps())) fail('STALE_BASE');
      const pendingChanges = journal => journal.unimplemented ?? (journal.turns ?? [])
        .filter(turn => turn.status === 'blocked' && turn.result?.unimplemented?.revision !== undefined);
      if (pendingChanges(deliveryJournal).length) fail('UNIMPLEMENTED_CHANGE');
      const prepared = prepareStudioDelivery({ current,
        versions: Array.from({ length: current.number }, (_, index) => version(file, index + 1)), turns: deliveryJournal.turns });
      if (exportOptions?.reviewOnly === true) return { deliveryReview: prepared.review };
      if (confirmed !== true) fail('EXPORT_CONFIRMATION');
      if (!defaultsReviewAccepted(prepared.review, exportOptions?.defaultsApproval)) fail('EXPORT_DEFAULT_REVIEW_REQUIRED');
      const authorizationBasis = digest({ current, journal: deliveryJournal });
      const approvalSnapshot = structuredClone(exportOptions?.defaultsApproval);
      const checkAuthorization = () => {
        const latest = working(), latestJournal = readJsonFile(journal, state);
        if (!latest || draft || digest({ current: latest, journal: latestJournal }) !== authorizationBasis || pendingChanges(latestJournal).length)
          fail('STALE_BASE');
        const latestReview = prepareStudioDelivery({ current: latest,
          versions: Array.from({ length: latest.number }, (_, index) => version(file, index + 1)), turns: latestJournal.turns }).review;
        if (latestReview.digest !== prepared.review.digest || !defaultsReviewAccepted(latestReview, approvalSnapshot)) fail('STALE_BASE');
      };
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
      const finalDirectory = join(exports, releaseId);
      const exportSpec = current.presentation
        ? { ...current, html: renderPresentationHtml({ contract: current.contract, presentation: current.presentation, labels: current.labels || {} }) }
        : current;
      const nativeCounts = native => ({
        expectationScenarios: native.report.expectationScenarios ?? native.report.independentScenarios,
        expectationSteps: native.report.expectationSteps ?? native.report.independentSteps,
        ...(Number.isSafeInteger(native.report.sameSourceScenarios) && { sameSourceScenarios: native.report.sameSourceScenarios }),
        ...(Number.isSafeInteger(native.report.sameSourceSteps) && { sameSourceSteps: native.report.sameSourceSteps }),
        ...(Number.isSafeInteger(native.report.legacyUntraceableScenarios) && { legacyUntraceableScenarios: native.report.legacyUntraceableScenarios }),
        ...(Number.isSafeInteger(native.report.legacyUntraceableSteps) && { legacyUntraceableSteps: native.report.legacyUntraceableSteps }),
      });
      const run = orchestration ? beginKernelRun(projectDir, { requestId, kind:'delivery', mode: requestedHarness === 'kernel-native' ? 'local' : requestedHarness,
        baseRevision: current.number, baseHash: digest(current.contract) }) : undefined;
      let deliveryEvidence = { acceptance: { status: 'not_checked', basis: prepared.basis, executions: 0 },
        defaultsReview: { status: prepared.review.items.length ? 'confirmed' : 'none', count: prepared.review.items.length }, tasks: [] };
      run?.api.setDeliveryEvidence(deliveryEvidence);
      return (async () => {
        let directory;
        try {
          using staging = createStudioStaging(root);
          directory = join(staging.path, 'package');
          const promote = receipt => {
            checkAuthorization();
            mkdirSync(exports, { recursive: true });
            if (existsSync(finalDirectory)) fail('DELIVERY_DESTINATION');
            renameSync(directory, finalDirectory);
            return { ...receipt, directory: finalDirectory };
          };
          const latestText = state.turns.findLast((t) => typeof t.text === 'string' && t.text.trim())?.text ?? '';
          const exportGuidancePack = assembleGuidancePack({ text: latestText, spec: exportSpec, projectDir, dataRoot });
          const recordWorkflowGraph = requestedHarness !== 'kernel-native' || requestedExecutionMode === 'workflow-dag';
          let handoff, planNodeId;
          const writeHandoff = () => {
            planNodeId = recordWorkflowGraph && !useNative ? run?.api.start({ stage: 'module-b-plan', label: '编译交付工作流', executor: 'kernel' }) : undefined;
            handoff = writeHandoffBundle(exportSpec, directory, { strategy: requestedStrategy, customPrompt, guidancePack: exportGuidancePack });
            if (requestedHarness === 'kernel-native') clarifyNativeHandoff(handoff, exportSpec, prepared.basis, prepared.historicalVersions);
            if (planNodeId) run.api.end(planNodeId, { status: 'completed', artifact: 'compiled-workflow.json' });
            return handoff;
          };
          if (requestedHarness === 'kernel-native' && runAcceptance && prepared.hasExtern) {
            deliveryEvidence.acceptance = { ...deliveryEvidence.acceptance, status: 'blocked', code: 'DELIVERY_NATIVE_EXTERN_UNAVAILABLE' };
            run?.api.setDeliveryEvidence(deliveryEvidence);
            const problem = Object.assign(new Error('DELIVERY_NATIVE_EXTERN_UNAVAILABLE'), { code: 'DELIVERY_NATIVE_EXTERN_UNAVAILABLE' });
            throw problem;
          }
          if (requestedHarness === 'kernel-native' && runAcceptance && !prepared.canRunNative) {
            const problem = Object.assign(new Error('DELIVERY_NATIVE_EXPECTATIONS_UNTRUSTED'), { code: 'DELIVERY_NATIVE_EXPECTATIONS_UNTRUSTED' });
            throw problem;
          }
          if (requestedHarness === 'kernel-native' && runAcceptance && ['same_source', 'no_business_scenarios'].includes(prepared.basis) &&
              (exportSpec.verification?.strictAligned === false || exportSpec.verification?.scenarios?.some(scenario =>
                !exportSpec.verification?.passedIds?.includes(scenario.id)))) {
            throw Object.assign(new Error('DELIVERY_NATIVE_EXPECTATIONS_UNRESOLVED'), { code: 'DELIVERY_NATIVE_EXPECTATIONS_UNRESOLVED' });
          }
          const useNative = requestedHarness === 'kernel-native' && runAcceptance
            ? prepared.nativeAcceptance ?? { scenarioIds: [], sameSourceOnly: true } : undefined;
          if (useNative) {
            deliveryEvidence.acceptance = { ...deliveryEvidence.acceptance, executor: 'kernel-native', transport: 'local-http' };
            run?.api.setDeliveryEvidence(deliveryEvidence);
          }
          let nativeAcceptanceNode, nativeAcceptanceStarted = false;
          const nativeRunApi = useNative && run?.api ? { ...run.api,
            start: options => {
              const id = run.api.start(options);
              if (options?.id === 'acceptance.native') {
                nativeAcceptanceNode = id;
                if (options.status !== 'pending') {
                  nativeAcceptanceStarted = true;
                  deliveryEvidence.acceptance = { ...deliveryEvidence.acceptance, status: 'running' };
                  run.api.setDeliveryEvidence(deliveryEvidence);
                  run.api.deliveryEvent({ type: 'acceptance/start' });
                }
              }
              return id;
            },
            end: (id, result) => {
              run.api.end(id, result);
              if (nativeAcceptanceNode === id && nativeAcceptanceStarted) run.api.deliveryEvent({ type: 'acceptance/end',
                ...(result.status === 'completed' && { passed: true }), ...(result.code && { code: result.code }), status: result.status });
            } } : run?.api;
          let receipt = await runDelivery({ current: exportSpec, directory, orchestration:nativeRunApi,
            ...(useNative ? { finalizeDelivery: promote } : { prepareOnly: true }),
            ...(useNative && { nativeAcceptance: { ...useNative, beforeCheck: writeHandoff, beforeDeliver: checkAuthorization } }), build:() => {
            return exportApplication(exportSpec, directory);
          } });
          if (useNative) {
            const native = receipt.executionEvidence.nativeAcceptance;
            deliveryEvidence = { ...deliveryEvidence, tasks: receipt.executionEvidence.tasks,
              acceptance: { ...deliveryEvidence.acceptance, status: 'passed', executions: 1, scenarioIds: native.executedScenarioIds,
                releaseHash: native.releaseHash, ...nativeCounts(native), quality: native.report.qualityContracts } };
            recordStudioAcceptance(receipt.directory, { passed: true, releaseHash: native.releaseHash, report: native.report });
            writeStudioHarnessReceipt(receipt.directory, deliveryEvidence, { passed: true, report: native.report, durationMs: native.durationMs });
            run?.api.setDeliveryEvidence(deliveryEvidence);
          }
          if (!handoff) writeHandoff();
          if (!useNative) checkAuthorization();
          const compiledWf = handoff?.workflow ?? handoff?.compiledWorkflow;
          const wfSummary = compiledWf?.summary;
          if (run?.api && wfSummary) {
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
          if (useNative) {
            const native = receipt.executionEvidence.nativeAcceptance;
            harnessResult = { ok: true, track: 'A', acceptance: { passed: true, report: native.report, durationMs: native.durationMs } };
          } else if (requestedHarness !== 'kernel-native' || runAcceptance) {
            if (!harnessRegistry) fail(requestedHarness === 'kernel-native' ? 'DELIVERY_NATIVE_EXECUTOR_UNAVAILABLE' : 'HARNESS_NOT_AVAILABLE');
            if (harnessRegistry) {
              const sink = createDeliveryEventSink(run?.api, compiledWf, planNodeId);
              deliveryEvidence.acceptance = { ...deliveryEvidence.acceptance, status: 'running' };
              run?.api.setDeliveryEvidence(deliveryEvidence);
              harnessResult = await harnessRegistry.execute(requestedHarness, {
                releaseDir: directory, strategy: requestedStrategy, executionMode: requestedExecutionMode,
                customPrompt, sessionId: `aisep-${releaseId.slice(0, 14)}`, maxRepairs: 1,
              }, { env, onEvent: sink.onEvent });
              sink.finish(harnessResult);
              const acc = harnessResult?.acceptance;
              const observed = acc ? observedAcceptanceStatus(acc) : 'not_checked';
              deliveryEvidence = { ...deliveryEvidence, tasks: harnessResult?.taskExecutions ?? [],
                acceptance: { ...deliveryEvidence.acceptance,
                  status: observed, executions: undefined, invocations: 1,
                  ...(requestedHarness === 'kernel-native' && { executor: 'kernel-native', transport: 'local-http' }),
                  ...(acc?.report && { expectationScenarios: acc.report.independentScenarios ?? 0,
                    expectationSteps: acc.report.independentSteps ?? 0, quality: acc.report.qualityContracts }),
                  ...(acc?.code && { code: acc.code }) } };
              if (requestedHarness === 'kernel-native' && acc) recordStudioAcceptance(directory, acc);
              run?.api.setDeliveryEvidence(deliveryEvidence);
              checkAuthorization();
            }
          }
          const ok = harnessResult ? Boolean(harnessResult.ok) &&
            (!harnessResult.acceptance || deliveryEvidence.acceptance.status === 'passed') : true;
          if (!useNative) {
            const deliveryNode = run?.api.start({ id: 'deliver', stage: 'deliver', executor: 'kernel',
              ...(!ok && { status: 'pending' }) });
            if (ok) {
              try {
                receipt = promote(receipt);
                if (deliveryNode) run.api.end(deliveryNode, { status: 'completed', artifact: 'release-manifest.json' });
              } catch (error) {
                if (deliveryNode) run.api.end(deliveryNode, { status: 'failed', code: error.code });
                throw error;
              }
            } else {
              if (deliveryNode) run.api.end(deliveryNode, { status: 'blocked', code: 'PLAN_DEPENDENCY_FAILED' });
              receipt = { ...receipt, directory: undefined };
            }
          }
          run?.api.setDeliveryEvidence(deliveryEvidence);
          run?.finish(ok ? 'completed' : deliveryEvidence.acceptance.status === 'blocked' ? 'blocked' : 'failed',
            ok ? undefined : 'ACCEPTANCE_FAILED', { resultRevision: receipt.number, resultHash: receipt.hash });
          return {
            ...receipt,
            ...(typeof receipt.acceptance === 'string' && { acceptanceCommand: receipt.acceptance }),
            ...(receipt.executionEvidence && { executionEvidence: publicExecutionEvidence(receipt.executionEvidence) }),
            releaseId,
            handoff: handoff.manifest,
            harnessId: requestedHarness,
            strategy: requestedStrategy,
            executionMode: requestedExecutionMode,
            deliveryEvidence: sanitizeDeliveryEvidence(deliveryEvidence),
            acceptance: harnessResult?.acceptance ? { ...publicAcceptance(harnessResult.acceptance),
              passed: deliveryEvidence.acceptance.status === 'passed', status: deliveryEvidence.acceptance.status }
              : { passed: false, status: deliveryEvidence.acceptance.status, report: null },
            ...(harnessResult ? {
              harnessResult: {
                ok,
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
          const acc = error.acceptance;
          const observed = acc ? observedAcceptanceStatus(acc) : 'blocked';
          const completedCheck = error.nativeAcceptance;
          deliveryEvidence = { ...deliveryEvidence, tasks: error.executionEvidence?.tasks ?? deliveryEvidence.tasks,
            ...(error.code && { blockedReason: error.code }),
            acceptance: { ...deliveryEvidence.acceptance, status: completedCheck ? 'passed' : observed,
              ...(completedCheck && { executions: 1, releaseHash: completedCheck.releaseHash,
                scenarioIds: completedCheck.executedScenarioIds, ...nativeCounts(completedCheck), quality: completedCheck.report.qualityContracts }),
              ...(!completedCheck && error.code && { code: error.code }), ...(acc && { executions: acc.code === 'ACCEPTANCE_SPAWN_ERROR' ? 0 : 1 }),
              ...(acc?.failure?.qualityContracts && { quality: acc.failure.qualityContracts }),
              ...(acc?.failure?.scenario && { failureScenario: acc.failure.scenario }),
              ...(Number.isSafeInteger(acc?.failure?.step) && { failureStep: acc.failure.step }) } };
          if (acc && directory) recordStudioAcceptance(directory, acc);
          if (acc && directory && requestedHarness === 'kernel-native') writeStudioHarnessReceipt(directory, deliveryEvidence, acc);
          if (completedCheck && directory) recordStudioAcceptance(directory, { passed: true, releaseHash: completedCheck.releaseHash, report: completedCheck.report });
          run?.api.setDeliveryEvidence(deliveryEvidence);
          const taskFailed = error.executionEvidence?.tasks?.some(task => task.status === 'failed');
          const gateBlocked = error.code === 'STALE_BASE' || error.code === 'EXPORT_DEFAULT_REVIEW_REQUIRED' || error.deliveryStatus === 'blocked';
          run?.finish(observed === 'failed' || (taskFailed && !gateBlocked) ? 'failed' : 'blocked', error.code);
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
    if (method === 'caps') return { ...kernel.caps(identity), roles: [...identity.roles] };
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
        const subject={project:basename(projectDir),actor,entity,id,stamp,reset:state.resetId,scope};
        const binding=digest({...subject,version:basis(spec),preview:head()});
        return {actor,session,entity,id,rev:stamp._rev,binding,...(scope && {read:scope}),revision:spec.number,
          quote:`${entity} #${id}${recordExcerpt(spec.contract,entity,row)}`,...(includeSelectionKey && {selectionKey:digest(subject)})};
      }
    }
    fail('TARGET');
  }
  async function submit(body, internal = {}) {
    const { requestId, intent = 'requirements', previewRequestId } = body;
    if (typeof requestId !== 'string' || !requestId.trim() || requestId.length > 512) fail('REQUEST_REQUIRED');
    const requestScope = body.requestScope;
    const priorRequest = requests.matching(requestId, requestScope ?? {});
    const onlyView = body.resumeView === true;
    if (!active && !closed) syncJournal();
    const saved = state.turns.find(t => t.requestId === requestId);
    if (onlyView && saved && !saved.result.resumedView) fail('STALE_VIEW');
    if (saved?.result.unimplemented?.code===UNVERIFIED_CHANGE) fail(UNVERIFIED_CHANGE);
    if (saved) return saved;
    if (priorRequest) fail('REQUEST_FINISHED');
    if (active || translating || closed) fail('BUSY');
    if (body.session !== undefined) checkSession(body.session);
    if (previewRequestId !== undefined && previewRequestId !== head()) fail('STALE_BASE');
    if (draft && previewRequestId === undefined && body.session === undefined) fail(onlyView ? 'STALE_VIEW' : 'PREVIEW_ACTIVE');
    if (modelClient === null) fail('MODEL_NOT_CONFIGURED');
    const policy = currentPolicy();
    const rawAttachments = Array.isArray(body.attachments) ? body.attachments.slice(0, policy.attachments.maxPerTurn) : [];
    const current = working();
    const previous = draft?.spec ?? current;
    const previousDefaults = previous ? defaultsFor(previous, current, draft ? previewSteps() : []) : [];
    const baseKey=previewBasis(current), startedFrom=draft;
    if (requestScope) {
      const expected = { session, actor:body.actor, working:basis(current) ?? null, previewRequestId:head() ?? null };
      if (body.session !== session || typeof body.actor !== 'string' ||
          (current ? !actors(previous)[body.actor] : body.actor !== 'start') ||
          digest(requestScope) !== digest(expected)) fail('REQUEST_SCOPE');
    }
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
        reference:body.reference ?? (answers ? point.input.reference : undefined),
        ...(point.input.contextReference && { contextReference:body.contextReference ?? point.input.contextReference }) };
      if (digest(submitted) !== digest(point.input)) fail('STALE_VIEW');
    }
    const rawText = typeof body.text === 'string' ? body.text : '';
    const approvedPlanId = typeof body.approvedPlanId === 'string' && body.approvedPlanId ? body.approvedPlanId : undefined;
    if ((body.approvedPlan || approvedPlanId) && !internal.approvedPlan) fail('PLAN_NOT_APPROVED');
    const approvedPlan = internal.approvedPlan;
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
    let referenceContext;
    let contextInput = (body.answers || intent.startsWith('confirm-')) ? last?.contextReference
      : approvedPlanId ? state.pendingPlan?.contextReference : body.contextReference ?? (onlyView ? point.input.contextReference : undefined);
    let resolvedContext;
    if (contextInput) {
      // Only a server-held card or approved plan can rebind its original
      // reference after a session rotates, and only for the same actor.
      if (body.answers || intent.startsWith('confirm-') || approvedPlanId) {
        if (contextInput.scope?.actor !== body.actor) fail('STALE_REFERENCE');
        contextInput = { ...contextInput, scope:{ ...contextInput.scope, session } };
      }
      if (!previous || !actors(previous)[body.actor]) fail('STALE_REFERENCE');
      const requestOf = spec => spec.request ?? state.turns.find(item => item.initial)?.requestId ?? null;
      resolvedContext = resolveConversationReference(contextInput, {
        projectId:basename(projectDir), session, actor:body.actor, working:basis(current),
        active:{ ...previous, request:head() ?? requestOf(previous) }, previewRequestId:head(),
        version:number => { const spec = version(file, number); return { ...spec, request:requestOf(spec) }; },
      });
      turn.contextReference = resolvedContext.reference;
      referenceContext = resolvedContext.context;
    }
    const selectedInput = resolvedContext ? resolvedContext.selectedTarget : body.selectedTarget ?? (body.answers || intent.startsWith('confirm-') ? last?.selectedTarget : undefined)
      ?? (approvedPlanId ? state.pendingPlan?.selectedTarget : undefined);
    let selectedTarget = selectedInput && typeof selectedInput === 'object' && typeof selectedInput.target === 'string'
      ? selectedInput : null;
    if (selectedTarget) turn.selectedTarget = selectedTarget;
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
      const priorReplies = [];
      const seenCards = new Set();
      let origin = last;
      while (origin && !seenCards.has(origin.requestId)) {
        seenCards.add(origin.requestId);
        if (Array.isArray(origin.answers)) priorReplies.unshift(...origin.answers.map(item => item?.text)
          .filter(value => typeof value === 'string' && value.trim()));
        const ownerId = origin.intakeRequestId ?? origin.feedbackRequestId;
        if (!ownerId) break;
        const owner = state.turns.find(item => item.requestId === ownerId);
        const ownerCard = owner?.result?.intake ?? owner?.result?.clarification;
        if (!ownerCard || ownerCard.working?.hash !== basis(previous)?.hash || ownerCard.revision !== previous?.number ||
            ownerCard.previewRequestId !== head()) break;
        origin = owner;
      }
      resume = { decisions: answeredDecisions.length ? answeredDecisions : state.decisions, replies, answer: replies.join('\n'),
        ...(priorReplies.length && { priorReplies }) };
      // Restore only the saved intake that passed the request, hash and version checks.
      if (!current && origin?.result?.intake && origin.result.brief) resume.brief=origin.result.brief;
      if (!current && origin?.result?.intake && Array.isArray(origin.result.understanding?.outcomes)) {
        resume.outcomes = structuredClone(origin.result.understanding.outcomes);
      }
      text = origin?.text || last.text;
      reference = last.reference && {...last.reference,read:state.pendingRead};
    }
    if (typeof text !== 'string' || !text.trim()) fail('TEXT_REQUIRED');
    if (reference) {
      if (typeof reference.binding !== 'string' || !reference.binding) fail('STALE_REFERENCE');
      if (body.actor !== undefined && reference.actor !== body.actor) fail('STALE_REFERENCE');
      // Only the server's previously saved question can outlive the iframe session.
      // Recheck the same role's visibility, version and physical record before reuse.
      const restore = (resume || approvedPlanId) && reference.binding;
      const savedRead = approvedPlanId ? state.pendingPlan?.read : resume ? state.pendingRead : undefined;
      const {read,selectionKey,...selected}=action({ ...reference, method:'select', ...(restore && {session, ...(savedRead && {read:savedRead})}) },true);
      pendingRead=read;
      if (reference.binding && reference.binding!==selected.binding) fail('STALE_REFERENCE');
      turn.reference=selected;
      selectedSubject=selectionKey;
    }
    const selection = reference && { entity: reference.entity, id: reference.id };
    // A refresh or appearance revision can rotate the session for the same
    // record. Keep the validated record, scope and card answers in the identity.
    const requestKey=digest({text,subject:selectedSubject,contextReference:turn.contextReference});
    const retryKey=resume ? digest({requestKey,card:last.requestId,answers:turn.answers}) : requestKey;
    const input = { intent, text, ...(head() && {previewRequestId:head()}), ...(turn.reference && {reference:turn.reference}),
      ...(turn.contextReference && {contextReference:turn.contextReference}), ...(resume && {answers:turn.answers,
      ...(current ? {feedbackRequestId:last.requestId, questionnaireHash:last.result.clarification.questionnaireHash}
        : {intakeRequestId:last.requestId, intakeHash:last.result.intake.hash})}) };
    const cached = point && digest(point.input) === digest(input) && point.candidate;
    if (onlyView && !cached) fail('STALE_VIEW');
    if (cached && resume) turn.text = point.answerText;
    if (approvedPlanId && state.pendingPlan?.resume) resume = structuredClone(state.pendingPlan.resume);
    const supersedeInterrupted = Boolean(!cached && state.interruptedView && intent !== 'question');
    const journalAtStart = digest(readJsonFile(journal));
    let roleMigration, roleMigrationContract;
    function checkTurnBase() {
      if (controller.signal.aborted) fail('REQUEST_STOPPED');
      if (cached && !availableView(working())) fail('STALE_VIEW');
      if (closed || startedFrom!==draft || (draft && !draft.change.isCurrent()) ||
          previewBasis(working())!==baseKey || digest(readJsonFile(journal))!==journalAtStart) fail('STALE_BASE');
      roleMigration?.assertCurrent();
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
    let lastGenerated, stoppedWork;
    if (requestScope) requests.begin(requestId, requestScope);
    active=turn;
    const controller = new AbortController();
    activeControl={requestId,controller};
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
    async function localAsyncStep(stage, perform, { dependsOn, artifact } = {}) {
      const id = trace?.start({ stage, executor:'kernel', dependsOn });
      try {
        const value = await perform();
        trace?.end(id, { status:'completed', artifact });
        return { id, value };
      } catch (error) {
        trace?.end(id, { status:'failed', code:error.code });
        throw error;
      }
    }
    try {
      if (referenceContext?.targetStatus === 'page-location-unverified' && contextInput?.source?.pageHash !== undefined) {
        const verified = await untilStopped(inspectPageReference(previous.html, contextInput.target.id), controller.signal);
        checkTurnBase();
        if (!verified) fail('STALE_REFERENCE');
        selectedTarget = verified;
        turn.selectedTarget = verified;
        referenceContext = { ...referenceContext, targetStatus:'page-location-verified' };
      }
      ensureMeter();
      const turnMeter = meter;
      const dir = join(root, randomUUID());
      mkdirSync(dir);
      const before=turnMeter.summary().product;
      const effortSteps = new Map();
      const send=turnMeter.forLevel(requestId, (effort,kind)=>{
        const step = effortSteps.get(kind);
        if (step) step.reasoningEffort = effort;
      });
      function trialWork() {
        const {mode:usageMode,product:after}=turnMeter.summary();
        return {mode:usageMode,calls:after.calls-before.calls,retries:after.retries-before.retries,
          knownTokens:after.knownTokens-before.knownTokens,unknown:after.unknown-before.unknown};
      }
      stoppedWork = () => ({ ...trialWork(), complete:turnMeter.summary().complete });
      // Only this validated submission and its submitted answers belong to this
      // retrieval. Old versions, discarded previews and generated questions do not.
      const guidanceReplies = [...(resume?.priorReplies ?? []), ...(resume?.replies ?? [])];
      const guidanceTurns = [{ text, ...(guidanceReplies.length && {
        answers: guidanceReplies.map(reply => ({ text: reply })),
      }) }];
      const guidancePack = assembleGuidancePack({
        text,
        turns: guidanceTurns,
        previous,
        spec: previous,
        projectDir,
        dataRoot,
        concepts: [],
      });
      const guidanceState = { pack: guidancePack, previous, spec: previous, text, turns: guidanceTurns, concepts: [] };
      const turnReviewContext = (reviewText, notes = {}) => scopedReviewContext(reviewText, notes, guidanceState);
      function finish(next) {
        if (controller.signal.aborted) fail('REQUEST_STOPPED');
        const resultSpec = next?.spec ?? (turn.initial ? working() : undefined);
        if (guidancePack) {
          if (resultSpec?.contract) {
            try {
              const refreshedPack = assembleGuidancePack({
                text,
                turns: guidanceTurns,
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
        const turnUnderstanding = buildTurnUnderstandingSnapshot({
          turn,
          current,
          next,
          resultSpec,
          text,
          generated: lastGenerated,
        });
        if (turnUnderstanding) {
          // Preserve the decisions visible on this specific turn, including a
          // preview's proposed reversal, before later turns can supersede it.
          const snapshotSpec = next?.spec ?? resultSpec ?? previous ?? current;
          if (snapshotSpec) {
            const snapshotSteps = next ? [...previewSteps(), next.entry] : (draft ? previewSteps() : []);
            turnUnderstanding.userDecisions = projectAiDefaults({
              spec: snapshotSpec, versions: defaultVersions(current ?? resultSpec),
              turns: [...state.turns, turn], previewSteps: snapshotSteps,
            }).filter(item => item.origin === 'user');
          }
          turn.understanding = turnUnderstanding;
        }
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
        if (requestScope) requests.update(requestId, 'committed', { trialWork:trialWork() });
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
      const reviewedDraft = resume ? last?.result?.productDraft : cached?.productDraft;
      const useDesignReview = designReview && !current && !selection && !approvedPlan && (Boolean(reviewedDraft) || (!resume && !cached));
      if (cached) {
        stage('resumeView');
        turn.result.resumedView = true;
        const id = trace?.start({ stage:'resumeView', executor:'kernel', status:'pending' });
        trace?.end(id, { status:'reused' });
      }
      const ask=(kind,instruction,data,retry=0,{parallel=false,effort,lockEffort,responseFormat,parentId,onCallId,onCallEnd,effortDecision}={})=>{
        if (controller.signal.aborted) fail('REQUEST_STOPPED');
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
        const includeReference = referenceContext && ['triage','contract','productReview','advice','question','ui'].includes(kind);
        const modelCall = send(kind, includeReference ? instruction + REFERENCE_CONTEXT_INSTRUCTION : instruction,
          includeReference ? { ...data, referenceContext } : data, retry,{resumeView:turn.result.resumedView===true,
          ...(parallel && {parallel:true}), ...(useDesignReview && {autoEffort:true}), effort, ...(effortDecision && {effortDecision}),
          ...(typeof lockEffort === 'boolean' && {lockEffort}), ...(responseFormat && {responseFormat}),
          ...(turnImages && { images: turnImages }),
          ...(trace && {
            onCallStart: facts => {
              call = trace.start({ stage:kind, executor:'model', parentId, ...facts, retry });
              onCallId?.(call);
            },
          }),
          ...((trace || onCallEnd) && { onCallEnd: facts => { trace?.end(call, facts); onCallEnd?.(facts); } }) });
        if (requestScope) modelCall.then(() => {
          if (controller.signal.aborted && !closed) requests.noteLate(requestId, stoppedWork());
        }, () => {
          if (controller.signal.aborted && !closed) requests.noteLate(requestId, stoppedWork());
        });
        return untilStopped(modelCall, controller.signal);
      };
      const inspectPage=async (contract,html,options)=>{
        stage('inspectView');
        const id = trace?.start({ stage:'inspectView', executor:'kernel', parentId:options?.parentId });
        try {
          const checked = await untilStopped(Promise.resolve(inspect ? inspect(contract,html,options)
            : validateUi(contract,html,current ? options : {...options,checkCreate:true})), controller.signal);
          trace?.end(id, { status:'completed' });
          return checked;
        } catch (error) {
          trace?.end(id, { status:'failed', code:error.code });
          throw error;
        }
      };
      const revokeDefault = body.revokeDefault;
      const authorizedRemovals = new Set();
      if (revokeDefault?.id && Array.isArray(revokeDefault.ruleRefs)) {
        const groupAliases = { C: 'commands', commands: 'commands', command: 'commands', Q: 'queries', queries: 'queries', query: 'queries', I: 'invariants', invariants: 'invariants', invariant: 'invariants' };
        for (const rawRef of revokeDefault.ruleRefs) {
          if (typeof rawRef !== 'string') continue;
          const dot = rawRef.indexOf('.');
          if (dot <= 0) continue;
          const group = groupAliases[rawRef.slice(0, dot).trim()];
          const refId = rawRef.slice(dot + 1).trim();
          if (group && refId) authorizedRemovals.add(`${group}.${refId}`);
        }
      }
      const originals=[...new Set([text,...(resume?.priorReplies ?? []),resume?.answer,...(resume?.replies ?? [])].filter(Boolean))];
      function preserveRules(source, location, commandCheckpoints = false, authorizeInputAuthority) {
        const startedAt = new Date().toISOString();
        try {
          const result = preserveBusiness(previous,source,{ originals,
            beforeExtern:externDir(previous), afterExtern:location, trialReaders:new Set(Object.keys(actors(previous))),
            authorizedRemovals, commandCheckpoints, authorizeInputAuthority });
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
      let checkpointPreserve;
      const inputPreserve = previous && createInputAuthorityPreserver({previous,originals,ask,dir,
        beforeExtern:externDir(previous),checkCurrent:checkTurnBase,preserve:preserveRules,
        mayReview:source => !draft && (source.peerFixes ?? 0) === 0 && !checkpointPreserve?.reviewUsed()});
      checkpointPreserve = previous && createCheckpointPreserver({ previous, originals, ask,
        ...checkpointHistoryAnchors({ filename:file, turns:() => state.turns }),
        beforeExtern:externDir(previous), checkCurrent:checkTurnBase, preserve:inputPreserve,
        // Reserve at most the first remaining correction round. Draft chains
        // cannot supply an adopted SQLite anchor and therefore cannot review.
        mayReview:source => !draft && (source.peerFixes ?? 0) === 0 && !inputPreserve.reviewUsed() });
      function preserveChecked(source) {
        checkTurnBase();
        // Returning to the adopted rules restores their original evidence.
        if (!checkedRules(source) || !diffRules(current,source).length) return;
        return checkpointPreserve(source,source.externDir);
      }
      function roleMigrationEvidence(source) {
        checkTurnBase();
        if (!current || !source?.contract || !previous?.contract.entities.some(old=>{
          const next=source.contract.entities.find(entity=>entity.id===old.id);
          return next?.fields.some(field=>['enum','boolean'].includes(field.type) &&
            !old.fields.some(prior=>prior.id===field.id));
        })) return undefined;
        const hash=digest(source.contract);
        if (roleMigration && hash===roleMigrationContract) return roleMigration.facts;
        roleMigration?.close();
        roleMigration=undefined;
        try {
          roleMigration=probeRoleMigration({current,previous,candidate:source,predecessor:draft,previewFiles,
            filename:file,actors,externDir,preserveRows:mode==='thin' || canPreserveLayout(current.contract,source.contract,file)});
          roleMigrationContract=hash;
          writeJsonAtomic(join(dir,'role-migration-evidence.json'),{facts:roleMigration.facts,observations:roleMigration.observations});
          return roleMigration.facts;
        } catch (error) {
          if (!['MIGRATION_PREVIEW_UNSUPPORTED','MIGRATION_PREVIEW_UNAVAILABLE','MAPPING','TYPE','EXPRESSION',
            'INVARIANT','ROLE','VALUE','REFERENCE','INTEGRITY','FOREIGN_KEY'].includes(error.code)) throw error;
          writeJsonAtomic(join(dir,'role-migration-evidence.json'),{status:'unavailable',code:error.code});
          return undefined;
        }
      }
      const measuredHistory = computeHistoryScope(current, previous, draft?.change.filename ?? file);
      const historyScope = current
        ? { ...measuredHistory, recordScope: 'trial', businessRecordsFromStore: 'unknown' }
        : { ...measuredHistory, existingRecords: 'unknown', totalRecords: null, source: 'unknown',
          recordScope: 'unknown', businessRecordsFromStore: 'unknown' };
      const pendingIssues = unimplemented();
      const priorFailure = pendingIssues.length
        ? { count: pendingIssues.length, code: pendingIssues.at(-1)?.code }
        : undefined;
      const useNativePresentation = useNativePage({ previous, native:nativePresentation });
      const attachmentBlocks = loadedAttachments.documentBlocks.length ? loadedAttachments.documentBlocks : undefined;
      // Independent role review may cite only actual user statements. Recover
      // historical source text from the journal, not model-authored questions
      // or contract text alone, and preserve repeated statements in order.
      const priorSourceTexts = new Set([
        ...(previous?.contract?.sources ?? []),
        ...(previous?.verification?.sources ?? []).filter(source => source?.kind !== 'question'),
      ].map(source => source?.text).filter(value => typeof value === 'string'));
      const roleContinuitySources = {
        history: state.turns.flatMap(item => {
          if (item.intent === 'revoke-default') return [];
          const replies=(item.answers ?? []).map(answer=>answer?.text);
          const joined=replies.length>1 && replies.every(value=>typeof value==='string' && value.trim())
            ? [replies.join('\n')] : [];
          return [item.text,...replies,...joined];
        })
          .filter(value => typeof value === 'string' && value.trim() && priorSourceTexts.has(value)),
        current: [text, ...(resume?.priorReplies ?? []), ...(resume?.replies ?? []),
          ...((resume?.replies?.length ?? 0)>1 && resume.answer===resume.replies.join('\n') ? [resume.answer] : [])]
          .filter(value => typeof value === 'string' && value.trim()),
      };
      const generated = cached || await generateTurn({ ask, text, ...(attachmentBlocks && { attachmentsContext: attachmentBlocks }), reviewReady, reviewContext: turnReviewContext, guidancePack,
        enablePlanGate: policy.routing.enablePlanGate !== false,
        pendingPlanGate: Boolean(resume && !approvedPlan && last?.result?.strategyDecision?.triggerPlanGate),
        enablePreTriage: policy.routing.enablePreTriage !== false,
        triageEffort: policy.routing.triageEffort,
        teamworkMinModules: policy.routing.teamworkMinModules || 2,
        maxSelfHealRounds: policy.routing.maxSelfHealRounds ?? 2,
        native: useNativePresentation,
        ...(selectedTarget && { selectedTarget }), ...(referenceContext && { referenceContext }),
        historyScope,
        ...(priorFailure && { priorFailure }),
        ...(approvedPlan && { approvedPlan }),
        designReview:useDesignReview, parallelUi:(useDesignReview || Boolean(approvedPlan)) ? {inspect:inspectPage} : undefined,
        conversation:true, authoring:mode, sources:decisionSources(current, previous, previousDefaults),
        previous: previous && { ...previous, aiDefaults: mergeAiDefaults([], previousDefaults) }, selection, resume, dir,
        ...(current && guarded && !trace && {roleContinuitySources}),
        checkCurrent:checkTurnBase,
        onLedgerEvent: event => trace?.ledger(event),
        onProgressSummary: summary => {
          if (controller.signal.aborted || closed || active?.requestId !== requestId || !summary || typeof summary !== 'object') return;
          active.interimUnderstanding = {
            requestId,
            phase: 'updating',
            ...(typeof summary.topic === 'string' && summary.topic.trim() && { topic: summary.topic.trim() }),
            ...(typeof summary.summary === 'string' && summary.summary.trim() && { summary: summary.summary.trim() }),
            ...(Array.isArray(summary.facts) && summary.facts.length && { facts: summary.facts.filter(f => typeof f === 'string' && f.trim()).slice(0, 6) }),
            updatedAt: new Date().toISOString(),
          };
        },
        ...(revokeDefault && { revokeDefault }),
        ...(trace && { orchestration: { ...trace, inspect:inspectPage,
          ...(current && guarded && {preserve:preserveChecked,roleMigrationEvidence,roleContinuitySources,
            checkRoleMigrationEvidence:checkTurnBase}) } }) });
      lastGenerated = generated;
      checkTurnBase();
      if (generated.unimplementedNoop && current) {
        turn.status = 'blocked';
        if (generated.recordedDecisions?.length && !head()) {
          turn.result.recordedDecisions = generated.recordedDecisions;
          turn.result.decisionBasis = { revision: current.number, previewRequestId: null };
        }
        turn.result.unimplemented = { code: UNVERIFIED_CHANGE,
          quotes: [...new Set([text, ...(resume?.priorReplies ?? []), ...(resume?.replies ?? [])].filter(Boolean))],
          unlocated: 0, revision: current.number, retryKey };
        if (generated.decisionConflicts?.length) turn.result.decisionConflicts = generated.decisionConflicts;
        if (generated.decisionReviewFailure) turn.result.decisionReviewFailure = generated.decisionReviewFailure;
        finish();
        fail(UNVERIFIED_CHANGE);
      }
      if (generated.recordedDecisions?.length) {
        // A decision established on an unadopted preview cannot silently be
        // attributed to the adopted working version after that preview is discarded.
        if (head()) fail('UNVERIFIED_CHANGE');
        turn.result.recordedDecisions = generated.recordedDecisions;
        turn.result.decisionBasis = { revision: current?.number, previewRequestId: null };
      }
      if (referenceContext?.targetStatus === 'page-location-unverified' &&
          (generated.contract || generated.page || generated.presentationOnly || generated.planProposal ||
           (!generated.reply && !generated.decisions?.length))) fail('STALE_REFERENCE');
      if (generated.lane) {
        trace?.setLane(generated.lane);
        turn.result.lane = generated.lane;
      }
      if (generated.strategyDecision) {
        turn.result.strategyDecision = generated.strategyDecision;
      }
      if (approvedPlanId) turn.result.approvedPlanId = approvedPlanId;
      const ledgerEvents = Array.isArray(generated.ledger) ? generated.ledger
        : Array.isArray(generated.blackboard) ? generated.blackboard : null;
      if (ledgerEvents) trace?.setLedger(ledgerEvents);
      if (generated.strategyDecision) trace?.setStrategy(generated.strategyDecision, generated.reusedArtifacts);
      const intakeAiDefaults = resume
        ? (Array.isArray(last?.result?.aiDefaults) && last.result.aiDefaults.length
          ? last.result.aiDefaults
          : Array.isArray(last?.result?.productDraft?.aiDefaults) && last.result.productDraft.aiDefaults.length
            ? last.result.productDraft.aiDefaults
            : undefined)
        : undefined;
      const inheritedAiDefaults = [...previousDefaults, ...(intakeAiDefaults ?? [])];
      const reacceptedDefaults = generated.contract && !generated.presentationOnly && Array.isArray(generated.reacceptedDefaults)
        ? generated.reacceptedDefaults : [];
      const aiDefaults = inheritedAiDefaults.length || Array.isArray(generated.aiDefaults)
        ? mergeAiDefaults(inheritedAiDefaults, generated.aiDefaults ?? [], revokeDefault, { reacceptedIds: reacceptedDefaults })
        : undefined;
      if (Array.isArray(aiDefaults)) turn.result.aiDefaults = aiDefaults;
      if (reacceptedDefaults.length) turn.result.reacceptedDefaults = reacceptedDefaults;
      if (revokeDefault?.id) turn.result.revokedDefaults = [revokeDefault.id];
      // Keep the review record in the transcript and with a verified page retry.
      const designRecord = !current ? Object.fromEntries(['productDraft','brief','removed','understanding','knowledge']
        .filter(key => generated[key] !== undefined).map(key => [key,generated[key]])) : {};
      Object.assign(turn.result,designRecord);
      if (generated.uiIntent) turn.result.uiIntent = generated.uiIntent;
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
          planBasis: planBasis(current),
          ...(loadedAttachments.records.length && { attachments: loadedAttachments.records }),
          ...(turn.reference && { reference: turn.reference }),
          ...(turn.contextReference && { contextReference:turn.contextReference }),
          ...(pendingRead && { read: pendingRead }),
          ...(selectedTarget && { selectedTarget }),
          ...(resume && { resume: structuredClone(resume) }),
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
        let source = presentationOnly ? previous : generated;
        let { contract, extern, labels, design } = source;
        let verification=source.verification;
        let location = presentationOnly ? externDir(previous) : cached ? materialize(dir, contract, extern) : generated.externDir;
        if (contract.gaps.length) {
          turn.status='blocked';
          turn.result.unimplemented=unresolvedRequirements(contract,originals,current);
          return finish();
        }
        let demonstrated=[], preservation=generated.runNodes?.preserve;
        if (current && guarded && !presentationOnly) {
          if (!checkedRules(source)) {
            turn.status='blocked';
            turn.result.unimplemented={code:UNVERIFIED_CHANGE,quotes:[...new Set([text,...(resume?.priorReplies ?? []),...(resume?.replies ?? [])])],
              unlocated:0,revision:current.number,retryKey};
            finish();
            fail(UNVERIFIED_CHANGE);
          }
          // A restored checkpoint retains only verification evidence. Validate
          // its candidate binding again before preservation uses a role relationship.
          if (cached) {
            const reviewed = await reviewCandidateRoleContinuity({ask,previous,candidate:source,
              trustedSources:roleContinuitySources,
              ...(cached && {trustedReview:source.verification?.roleContinuityReview})});
            checkTurnBase();
            source = {...reviewed.candidate,verification:{...source.verification,
              ...(reviewed.review && {roleContinuityReview:reviewed.review})}};
            verification = source.verification;
          }
          let protectedChange = generated.preservation;
          if (!protectedChange && diffRules(current,source).length) {
            try {
              const step = await localAsyncStep('preserve', () => checkpointPreserve(source,location), {artifact:'preservation.json'});
              protectedChange = step.value;
              preservation = step.id;
            } catch (error) {
              if (error.inputAuthorityReviewUsed || error.code !== 'BUSINESS_REGRESSION' ||
                  !['OUTCOME_EVIDENCE_MISSING','INTERFACE_INPUT_UNVERIFIED','UNVERIFIED_ROLE'].includes(error.diagnostic?.reason)) throw error;
              // The non-coordinated verifier already has a one-round peer-fix
              // budget. Share it with this bounded independent recovery.
              const lane = generated.lane ?? 'lane-4-structural';
              const ledger = createCoordLedger({onEvent:event=>trace?.ledger(event)});
              const execution = turnExecution({orchestration:trace ?? {},ask,checkCurrent:checkTurnBase,ledger,lane});
              const rejected = {status:'rejected',reason:error};
              const recoveryId = trace?.start({stage:'preserve',executor:'kernel'});
              try {
                const healed = await healPreservationRegression({
                  preservation:rejected,ledger,lane,totalPeerFixes:generated.peerFixes ?? 0,maxFixRounds:1,
                  execution,checked:source,dir,initial:source,sources:source.verification.sources,previous,
                  orchestration:{
                    preserve:candidate=>{checkTurnBase(); return checkpointPreserve(candidate,location);},
                    roleMigrationEvidence,
                    checkRoleMigrationEvidence:checkTurnBase,
                  },
                });
                checkTurnBase();
                if (!healed.healed) throw rejected.reason;
                protectedChange = healed.preservation.value;
                if (healed.final?.contract) {
                  source = healed.final;
                  ({ contract, extern, labels, design } = source);
                  if (source.externDir) location = source.externDir;
                }
                preservation = recoveryId;
                trace?.end(recoveryId,{status:'completed',artifact:'preservation.json'});
              } catch (recoveryError) {
                trace?.end(recoveryId,{status:'failed',code:recoveryError.code});
                throw recoveryError;
              }
            }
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
              native: useNativePage({ previous, native:useNativePresentation, uiIntent:generated.uiIntent }),
              ...(presentationOnly && generated.cosmetic && selectedTarget && { selectedTarget }), guidancePack,
              changeContext: buildChangeContext({ text, resume, answers: turn.answers, selection, selectedTarget, referenceContext }),
              impactScope: generated.impactScope,
              request:previous ? changeRequest(buildChangeContext({ text, resume, answers: turn.answers })) : undefined });
          }
          // A generic native fallback or an unchanged P does not implement a
          // requested redraw, even if re-rendering changes serialized HTML.
          if (presentationOnly && ((page?.mode === 'fallback' && page?.attempts > 0) ||
              (previous?.presentation && page?.presentation && isDeepStrictEqual(previous.presentation, page.presentation)) ||
              (!previous?.presentation && page?.html === previous?.html))) {
            throw Object.assign(new Error('UI_INVALID'), { code:'UI_INVALID',
              failure:{ code:'UI_PATCH_FAILED' }, attempts:page?.attempts });
          }
          if (rendering) trace?.end(rendering, { status:'completed', artifact:'ui/index.html' });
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
            : { contract, extern, labels, design, verification, refreshUi:generated.refreshUi,
              ...(generated.uiIntent && { uiIntent:generated.uiIntent }), ...designRecord };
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
        const { html, title, presentation } = page;
        let { stabilityReceipt } = page;
        if (startedFrom && current?.contract && ((current.presentation && presentation) ||
          (!current.presentation && !presentation && current.html && html))) {
          stabilityReceipt = combinePreviewStability({ base:current, candidate:{ contract, presentation, html },
            prior:startedFrom.spec.stabilityReceipt, latest:stabilityReceipt });
        }
        const scopeReview = scopeReviewNotice(startedFrom ? current : previous, { contract, presentation, html }, stabilityReceipt);
        if (scopeReview) {
          stabilityReceipt = { ...stabilityReceipt, reviewDetails:scopeReview.details };
          writeJsonAtomic(join(dir, 'scope-review.json'), { changes:scopeReview.details });
        }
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
          if (roleMigration && digest(contract)!==roleMigrationContract) fail('STALE_BASE');
          try {
            next=localStep('preview', () => previewFiles.open(current,{...net, base:current.number, requestId, parentRequestId:head(),
              baseStamp:draft?.entry.baseStamp ?? roleMigration?.baseStamp, ...(roleMigration && {now:roleMigration.now}),
              preserveRows:mode==='thin' || canPreserveLayout(current.contract,contract,file), resolution},
            {predecessor:draft,allowNoChange:!!draft}), { dependsOn:[preservation,rendered].filter(Boolean), artifact:'ui/index.html' }).value;
            if (roleMigration) checkTurnBase();
          } catch (error) { next?.change.discard(); throw error; }
          const autoDirectStyle = Boolean(
            presentationOnly
            && selectedTarget
            && generated.cosmetic === true
            && stabilityReceipt?.verdict === 'PASS'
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
            const remainingRevokedRefs = revokeDefault?.ruleRefs?.length
              ? resolvePresentRuleRefs(contract, revokeDefault.ruleRefs)
              : [];
            let revocationNotice = '';
            if (revokeDefault?.id && remainingRevokedRefs.length > 0) {
              turn.result.revocationWarning = { id: revokeDefault.id, remainingRefs: remainingRevokedRefs };
              revocationNotice = `注意：「${revokeDefault.label || revokeDefault.id}」关联的规则（${remainingRevokedRefs.join('、')}）在候选版本中仍然存在，尚未确认完全撤销，请核对后再决定是否采用。`;
            }
            turn.result.message = [note, revocationNotice, scopeReview?.message,
              '改动已生成，可在右侧试用并决定是否采用。'].filter(Boolean).join('\n\n');
          }
        }
        clearCard();
        if (resume && last?.result?.intake) last.result.intake.confirmedByRequestId = requestId;
        return finish(next);
      }
      return finish();
    } catch (error) {
      if (controller.signal.aborted) {
        if (requestScope && !closed) requests.update(requestId, 'stopped', { stoppedAt:new Date().toISOString(),
          ...(stoppedWork && { trialWork:stoppedWork() }) });
        meter=undefined;
        const code = closed ? 'RUN_INTERRUPTED' : 'REQUEST_STOPPED';
        error=Object.assign(new Error(code), { code });
      } else {
        if (error?.code === 'ROLE_CONTINUITY_REVIEW_REQUIRED') {
          const reason = error.diagnostic?.reason;
          const knownReasons = new Set(['ROLE_RELATION_UNKNOWN','ROLE_REVIEW_INVALID','ROLE_REVIEW_INPUT_INVALID',
            'ROLE_CONTINUITY_CONFLICT','ROLE_CONTINUITY_UNRESOLVED','ROLE_CONTINUITY_SOURCE_NOT_SENT',
            'ROLE_CONTINUITY_SOURCES_UNAVAILABLE','ROLE_CONTINUITY_HISTORY_UNTRUSTED']);
          error = Object.assign(new Error('BUSINESS_REGRESSION'), {code:'BUSINESS_REGRESSION',
            diagnostic:{rule:'roles',reason:knownReasons.has(reason) ? reason : 'ROLE_CONTINUITY_UNRESOLVED'}});
        }
        if (requestScope) requests.update(requestId, 'failed', { error:error.code ?? 'RUN_FAILED' });
      }
      if (!controller.signal.aborted && supersedeInterrupted && state.interruptedView && !['VIEW_INTERRUPTED', 'UI_INVALID'].includes(error.code)) {
        delete state.interruptedView;
        try { persist(); } catch { /* ignore cleanup error on failure */ }
      }
      run?.finish('failed', error.code);
      throw error;
    } finally {
      roleMigration?.close();
      active = undefined;
      activeRun = undefined;
      activeControl = undefined;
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
  async function approvePlan({ planId, note, actor, session: key, requestId = randomUUID() } = {}) {
    if (!active && !closed) syncJournal();
    if (key !== undefined) checkSession(key);
    else if (closed) fail('STALE_BASE');
    const plan = state.pendingPlan;
    if (!plan || typeof planId !== 'string' || plan.planId !== planId) fail('PLAN_NOT_FOUND');
    // A proposal approves only the working version and preview copy it described.
    // Older plans without that evidence remain available to discard and recreate.
    if (!plan.planBasis || digest(plan.planBasis) !== digest(planBasis(working()))) fail('STALE_BASE');
    const referenceActor = plan.contextReference?.scope?.actor ?? plan.reference?.actor;
    if (referenceActor && (actor !== referenceActor ||
        (plan.reference?.actor && plan.reference.actor !== referenceActor))) fail('STALE_REFERENCE');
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
      ...(plan.contextReference && { contextReference:plan.contextReference }),
      ...(referenceActor && { actor:referenceActor }),
      ...(plan.read && { _pendingPlanRead: plan.read }),
      approvedPlanId: planId,
      session: key ?? session,
      ...(head() && { previewRequestId: head() }),
    }, { approvedPlan });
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
    const model = buildVisualModel({ spec: activeSpec, turns: state.turns,
      aiDefaults: defaultsFor(activeSpec, current, draft ? previewSteps() : []) });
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
    const policy = currentPolicy();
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
  return { submit, action, frame, view, perspective, compactContext, approvePlan, discardPlan, revokeDefault, undoToTurn, translationBasis, translateTerms, progress, requestStatus, stopRequest, turns, recovery,
    close: () => {
      closed=true;
      activeControl?.controller.abort();
      if (activeControl) requests.update(activeControl.requestId, 'unknown', { localClosed:true });
      activeRun?.finish('failed','RUN_INTERRUPTED');
      draft?.change.close();
    } };
}
