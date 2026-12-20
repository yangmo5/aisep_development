// Extract a compact, receipt-ready analysis of the A group Stage A1 outcome from the
// isolated project record (no production code touch, no new model calls).
//
// It also re-runs the native formal verifier over the **recorded** installed Space so
// the receipt keeps a deterministic A1 formal-verification column even when the in-run
// harness could not (the successful turn does not persist its draft).
import path from 'node:path';
import {readSpaceRecord} from '../../agent-v1/server/requirements/space/space-store.mjs';
import {buildCandidates} from '../../agent-v1/server/requirements/space/materialize.mjs';
import {workingIdentity} from '../../agent-v1/server/requirements/space/hci/governance.mjs';
import {chooseWorkingCandidate} from '../../agent-v1/server/requirements/space/hci/projection.mjs';
import {readReviewedSpecification} from '../../agent-v1/server/requirements/space/hci/release-workbench.mjs';
import {verifyFormalCandidate} from '../../agent-v1/server/requirements/space/agents/workflow/v2/verifier.mjs';
import {initialValidationPolicy} from '../../agent-v1/server/requirements/space/agents/workflow/validation-policy.mjs';
import {DATA_ROOT, nowIso, readJson, writeJson} from './lib/util.mjs';

const NARRATIVE_GATE = 'advisory';

const resultFile = path.join(DATA_ROOT, 'a-result.json');
const record = readJson(resultFile, null);
if (!record?.result?.projectId) {
  writeJson(path.join(DATA_ROOT, 'a1-analysis.json'), {available: false, at: nowIso()});
  console.log('no A project result');
  process.exit(0);
}
const projectId = record.result.projectId;
const projectDir = path.join(DATA_ROOT, 'aisep-oneagent', 'projects', projectId);
const conversationFile = path.join(projectDir, 'dsl', 'requirement-space', 'conversation.json');
const conversation = readJson(conversationFile, null);
const turns = Array.isArray(conversation?.turns) ? conversation.turns : [];
// The draft turn is the one that produced the installed draft; later turns (application
// environment, release) carry no attempts and must not shadow it.
const draftTurn = [...turns].reverse().find(turn => turn?.status === 'prototype' || (turn?.result?.attempts ?? []).length) ?? null;
const turn = draftTurn ?? turns.at(-1) ?? null;
const attempts = (turn?.result?.attempts ?? []).map(attempt => ({
  n: attempt.n, ok: attempt.ok, stage: attempt.stage, elapsedMs: attempt.elapsedMs,
  usage: attempt.usage ?? null,
  diagnosticCodes: [...new Set((attempt.diagnostics ?? []).map(item => item.code))],
  diagnosticCount: (attempt.diagnostics ?? []).length,
  narrativeWarnings: Array.isArray(attempt.narrativeWarnings) ? attempt.narrativeWarnings.length : 0,
  diagnostics: (attempt.diagnostics ?? []).slice(0, 24).map(item => ({code: item.code, path: item.path,
    message: String(item.message ?? '').slice(0, 260)})),
}));
const failedDraft = turn?.draftFailures?.at(-1)?.draft ?? null;
const installedDraft = turn?.installation?.draft ?? null;
const clauses = Array.isArray(failedDraft?.clauses) ? failedDraft.clauses : [];
const installedClauses = Array.isArray(installedDraft?.clauses) ? installedDraft.clauses : [];
const narrativeWarnings = Array.isArray(turn?.result?.narrativeWarnings) ? turn.result.narrativeWarnings : [];

// Zero-cost formal verification over the recorded Space (no draft is persisted on success,
// so the draft-narrative seam is reported separately from the turn's own gate result).
let formalVerification = null;
let candidateSurface = null;
try {
  const space = readSpaceRecord(projectDir)?.space ?? null;
  if (space) {
    // The application-environment seam requires presentation bindings and source plans;
    // report their exact counts so the receipt can name the structural gap.
    try {
      const candidate = chooseWorkingCandidate(buildCandidates(space), space);
      const specification = candidate ? readReviewedSpecification(projectDir, workingIdentity(space), candidate) : null;
      candidateSurface = {
        actions: candidate?.model?.actions?.length ?? null,
        queries: candidate?.queryModule?.queries?.length ?? (candidate?.model?.queries ?? []).length,
        entities: candidate?.model?.entities?.length ?? null,
        entitiesWithOdooModel: (candidate?.model?.entities ?? []).filter(entity => typeof entity.odooModel === 'string' && entity.odooModel).length,
        roles: candidate?.model?.roles?.length ?? null,
        rolesWithOdooGroups: (candidate?.model?.roles ?? []).filter(role => Array.isArray(role.odooGroups) && role.odooGroups.length).length,
        hasPresentation: Boolean(candidate?.model?.presentation),
        presentationBindings: specification?.presentationBindings?.length ?? 0,
        semanticPlans: specification?.semanticPlans?.length ?? 0,
        dependencies: specification?.dependencies?.length ?? null,
      };
    } catch (error) {
      candidateSurface = {error: String(error?.message ?? error)};
    }
    const formal = verifyFormalCandidate({space, validationPolicy: initialValidationPolicy(),
      canonicalNarrative: false, narrativeGate: NARRATIVE_GATE});
    formalVerification = {ok: formal.ok, checksCount: formal.checks.length,
      failedChecks: formal.checks.filter(check => check.status === 'failed').map(check => check.name),
      diagnostics: (formal.diagnostics ?? []).slice(0, 40).map(item => ({code: item.code, check: item.check ?? null,
        message: String(item.message ?? '').slice(0, 260)})),
      diagnosticCount: (formal.diagnostics ?? []).length,
      receiptHash: formal.receiptHash,
      narrativeGate: NARRATIVE_GATE,
      narrativeCheck: 'space-only-verification-no-persisted-draft'};
  }
} catch (error) {
  formalVerification = {ok: false, error: String(error?.message ?? error)};
}

const analysis = {
  schema: 'tier0-a1-analysis/1', at: nowIso(), projectId,
  turnStatus: turn?.status ?? null,
  turnIntent: turn?.intent ?? null,
  turnCount: turns.length,
  turnSummaries: turns.map(entry => ({intent: entry?.intent ?? null, status: entry?.status ?? null})),
  intakeRounds: record.result.intakeRounds ?? [],
  intakeDraftRuns: turn?.intakeDraftRuns ?? null,
  sourceBundleHash: turn?.sourceBundleHash ?? null,
  narrativeGate: record.result.draft?.narrativeGate ?? record.result.stages?.server?.narrativeGate ?? NARRATIVE_GATE,
  narrativeWarnings: narrativeWarnings.map(item => ({code: item.code, path: item.path,
    message: String(item.message ?? '').slice(0, 260)})),
  narrativeWarningCount: narrativeWarnings.length,
  narrativeWarningCodes: [...new Set(narrativeWarnings.map(item => item.code))],
  attemptNarrativeWarnings: (turn?.result?.attempts ?? []).map(attempt => ({
    n: attempt.n, ok: attempt.ok, count: Array.isArray(attempt.narrativeWarnings) ? attempt.narrativeWarnings.length : 0,
  })),
  formalVerification,
  candidateSurface,
  installedDraft: installedDraft ? {
    clauseCount: installedClauses.length,
    clausesWithInterpretation: installedClauses.filter(clause => typeof clause.interpretation === 'string' && clause.interpretation.trim()).length,
    clausesWithObjectRefs: installedClauses.filter(clause => Array.isArray(clause.objectRefs) && clause.objectRefs.length).length,
    entities: Array.isArray(installedDraft.entities) ? installedDraft.entities.length : null,
    actions: Array.isArray(installedDraft.actions) ? installedDraft.actions.length : null,
    queries: Array.isArray(installedDraft.queries) ? installedDraft.queries.length : null,
    scenarios: Array.isArray(installedDraft.scenarios) ? installedDraft.scenarios.length : null,
    hasPresentation: Boolean(installedDraft.presentation),
  } : null,
  attempts,
  attemptTotals: {
    calls: attempts.length,
    inputTokens: attempts.reduce((sum, item) => sum + (item.usage?.promptTokens ?? 0), 0),
    outputTokens: attempts.reduce((sum, item) => sum + (item.usage?.completionTokens ?? 0), 0),
    totalTokens: attempts.reduce((sum, item) => sum + (item.usage?.totalTokens ?? 0), 0),
  },
  lastDraft: failedDraft ? {
    schema: failedDraft.schema ?? null, title: failedDraft.title ?? null,
    clauseCount: clauses.length,
    clausesWithInterpretation: clauses.filter(clause => typeof clause.interpretation === 'string' && clause.interpretation.trim()).length,
    clausesWithObjectRefs: clauses.filter(clause => Array.isArray(clause.objectRefs) && clause.objectRefs.length).length,
    clauseSample: clauses.slice(0, 4).map(clause => ({text: String(clause.text ?? '').slice(0, 160),
      kind: clause.kind ?? null, interpretation: String(clause.interpretation ?? '').slice(0, 300)})),
    actions: Array.isArray(failedDraft.actions) ? failedDraft.actions.length : null,
    queries: Array.isArray(failedDraft.queries) ? failedDraft.queries.length : null,
    entities: Array.isArray(failedDraft.entities) ? failedDraft.entities.length : null,
    holes: Array.isArray(failedDraft.holes) ? failedDraft.holes.length : null,
    scenarios: Array.isArray(failedDraft.scenarios) ? failedDraft.scenarios.length : null,
  } : null,
  resultMeta: turn?.result?.meta ?? null,
  blocker: record.result.blocker ?? null,
  budget: record.result.usage?.a1 ?? null,
};
const safe = JSON.parse(JSON.stringify(analysis).split('DEEPSEEK_API_KEY').join('[redacted]'));
writeJson(path.join(DATA_ROOT, 'a1-analysis.json'), safe);
console.log(`A1 analysis: turn=${turn?.intent ?? 'n/a'} attempts=${attempts.length} tokens=${analysis.attemptTotals.totalTokens} ` +
  `clauses=${analysis.lastDraft?.clauseCount ?? 'n/a'} warnings=${analysis.narrativeWarningCount} ` +
  `formal=${formalVerification?.ok ?? 'n/a'} presentationBindings=${candidateSurface?.presentationBindings ?? 'n/a'} ` +
  `semanticPlans=${candidateSurface?.semanticPlans ?? 'n/a'}`);
