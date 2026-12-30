// Studio delivery evidence is derived from adopted versions and observed work.
// Scenario data is never interpreted as a command or shell script.
import { classifyNativeScenarios, prepareNativeAcceptance } from '../../kernel/adapters/native-acceptance.mjs';
import { digest } from '../../kernel/runtime/storage.mjs';
import { fileHash, recordReleaseCheck, releaseCheckBasis } from '../../kernel/export/release-record.mjs';
import { mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { projectAiDefaults } from './kernel-defaults.mjs';

const list = value => Array.isArray(value) ? value : [];
const cleanText = value => typeof value === 'string' ? value.trim() : '';
const idPattern = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/u;
const codePattern = /^[A-Z][A-Z0-9_]{0,63}$/u;
const safeId = value => typeof value === 'string' && idPattern.test(value) ? value : undefined;
const safeCode = value => typeof value === 'string' && codePattern.test(value) ? value : undefined;

export function createStudioStaging(root) {
  return mkdtempDisposableSync(join(root, 'delivery-'));
}

export function prepareStudioDelivery({ current, versions, turns }) {
  const allTurns = list(turns);
  const byId = new Map(allTurns.filter(turn => turn?.requestId).map(turn => [turn.requestId, turn]));
  const first = allTurns.find(turn => turn?.initial && turn.status !== 'blocked');
  const versionTurns = list(versions).map(version => byId.get(version.request ?? first?.requestId));
  const adopted = versionTurns.filter(Boolean)
    .filter(turn => turn.status !== 'blocked');
  const appearanceTurns = list(current.appearances).map(id => byId.get(id));
  const decisions = [...new Set([...adopted, ...appearanceTurns.filter(Boolean)])]
    .filter(turn => turn.status !== 'blocked');
  const sourceTurns = new Set(adopted);
  const firstUserTurn = allTurns.find(turn => typeof turn?.text === 'string' && turn.text.trim());
  if (firstUserTurn?.status === 'clarification') sourceTurns.add(firstUserTurn);
  for (const turn of adopted) {
    let prior = turn;
    const visited = new Set();
    while (prior && !visited.has(prior.requestId)) {
      visited.add(prior.requestId);
      prior = byId.get(prior.intakeRequestId ?? prior.feedbackRequestId);
      if (prior && prior.status !== 'blocked') sourceTurns.add(prior);
      else break;
    }
  }
  const userTexts = new Set();
  for (const turn of sourceTurns) {
    // revokeDefault constructs its text inside the server; it is not user wording.
    const text = turn.intent === 'revoke-default' ? '' : cleanText(turn.text);
    if (text) userTexts.add(text);
    const replies = list(turn.answers).map(answer => cleanText(answer?.text)).filter(Boolean);
    for (const answer of replies) userTexts.add(answer);
    if (replies.length > 1) userTexts.add(replies.join('\n'));
  }
  if ([...versionTurns, ...appearanceTurns].every(Boolean)) {
    for (const turn of allTurns) if (turn?.status === 'clarification') {
      const text = cleanText(turn.text);
      if (text) userTexts.add(text);
    }
  }
  const currentSources = new Set(list(current.contract?.sources).filter(source => source?.kind !== 'question')
    .map(source => cleanText(source?.text)).filter(Boolean));
  const isCurrentSource = text => currentSources.has(text) || [...currentSources].some(currentText => currentText.includes(text));
  const answeredQuestions = new Set();
  for (const turn of adopted) {
    const intake = byId.get(turn.intakeRequestId)?.result?.intake;
    const feedbackClar = byId.get(turn.feedbackRequestId)?.result?.clarification;
    const questionPool = intake?.confirmedByRequestId === turn.requestId
      ? list(intake.questions)
      : feedbackClar && (!feedbackClar.confirmedByRequestId || feedbackClar.confirmedByRequestId === turn.requestId)
        ? list(feedbackClar.questions)
        : [];
    if (!questionPool.length) continue;
    for (const answer of list(turn.answers)) {
      const text = cleanText(answer?.text);
      const question = questionPool.find(item => item?.id === answer?.questionId);
      if (text && userTexts.has(text) && isCurrentSource(text) && cleanText(question?.text))
        answeredQuestions.add(cleanText(question.text));
    }
  }
  const sources = new Map(list(current.verification?.sources).map(source => [source?.id, source]));
  const passed = new Set(list(current.verification?.passedIds));
  const executable = list(current.verification?.scenarios).filter(scenario => passed.has(scenario?.id));
  const authoredScenarios = list(current.contract?.scenarios);
  const assumptions = [...decisions.flatMap(turn => list(turn.result?.aiDefaults).length ? turn.result.aiDefaults
    : list(turn.result?.productDraft?.aiDefaults)), ...list(current.aiDefaults)];
  const assumptionText = new Set(assumptions.flatMap(item => [cleanText(item?.label), cleanText(item?.summary)]).filter(Boolean));
  // Only snapshots whose originating conversation is absent qualify for the
  // legacy compatibility path; they never supply new user authorization.
  // A renamed provisional suggestion cannot become an accepted old source.
  const historicalVersions = list(versions).filter((version, index) => version?.number < current.number && !versionTurns[index] &&
    !list(version.verification?.sources).some(source => assumptionText.has(cleanText(source?.text))));
  const classification = classifyNativeScenarios(current, historicalVersions);
  const sameSource = new Set(classification.sameSourceIds);
  const legacyUntraceable = new Set(classification.legacyUntraceableIds);
  const additional = executable.filter(scenario => !sameSource.has(scenario.id) && !legacyUntraceable.has(scenario.id));
  const businessSource = source => { const text = cleanText(source?.text); return source?.kind !== 'question' &&
    text && !assumptionText.has(text) && userTexts.has(text) && isCurrentSource(text); };
  const traceable = additional.every(scenario => list(scenario.sources).length > 0 &&
    scenario.sources.some(id => businessSource(sources.get(id))) && scenario.sources.every(id => {
      const source = sources.get(id);
      return source?.kind === 'question' ? answeredQuestions.has(cleanText(source.text)) : businessSource(source);
    }));
  const hasExtern = Object.keys(current.extern ?? {}).length > 0 ||
    [...list(current.contract?.commands), ...list(current.contract?.queries)].some(operation => operation?.impl?.extern);
  let nativeAcceptance;
  let basis = !executable.length && !authoredScenarios.length ? 'no_business_scenarios'
    : legacyUntraceable.size ? 'unverified_expectations'
      : !executable.length || !additional.length ? 'same_source' : traceable ? 'traceable_expectations' : 'unverified_expectations';
  if (executable.length && traceable && !hasExtern) {
    const request = !additional.length && !legacyUntraceable.size
      ? { scenarioIds: [], sameSourceOnly: true }
      : { scenarioIds: additional.map(scenario => scenario.id),
        ...(sameSource.size && { includeSameSourceCopies: true }),
        ...(legacyUntraceable.size && { includeLegacyUntraceable: true }) };
    if (historicalVersions.length) request.historicalVersions = historicalVersions;
    try {
      prepareNativeAcceptance(current, request);
      nativeAcceptance = request;
    } catch (error) {
      if (!['DELIVERY_NATIVE_EXPECTATIONS_MISSING', 'DELIVERY_NATIVE_EXPECTATION_DUPLICATED'].includes(error?.code)) throw error;
      basis = 'unverified_expectations';
    }
  }
  const canRunNative = !hasExtern && (!executable.length || Boolean(nativeAcceptance) || basis === 'same_source');
  const projected = projectAiDefaults({ spec: current, versions, turns });
  const historicalItems = projected.filter(item => item.relevance?.status === 'historical_conflict');
  const items = projected.filter(item => item.relevance?.status !== 'historical_conflict');
  const blockedRejected = projected
    .filter(item => item.implementationEvidence === 'still_present_after_revoke' && list(item.blockingRuleRefs).length > 0)
    .map(item => ({ id: item.id, label: item.label, ruleRefs: item.blockingRuleRefs }));
  const hash = digest(current.contract);
  // Reviewing a list of suggestions does not accept their unverified text as
  // implemented behavior or as an independent acceptance source.
  const confirmationScope = 'implemented_working_version';
  const review = { status: items.length ? 'review_required' : 'none', version: current.number, hash, confirmationScope,
    digest: digest({ version: current.number, hash, confirmationScope, items, ...(historicalItems.length && { historicalItems }),
      ...(blockedRejected.length && { blockedRejected }) }),
    items, ...(historicalItems.length && { historicalItems }), ...(blockedRejected.length && { blockedRejected }) };
  return { review, basis, hasExtern, canRunNative, historicalVersions, ...(nativeAcceptance && { nativeAcceptance }) };
}

export function defaultsReviewAccepted(review, approval) {
  // Explicitly rejected executable behaviors still active in the contract MUST block export,
  // even if the caller checks all review items.
  if (list(review?.blockedRejected).length > 0) return false;
  if (list(review?.items).some(item =>
    item?.implementationEvidence === 'still_present_after_revoke' && list(item.blockingRuleRefs).length > 0)) {
    return false;
  }
  // Older clients may omit approval when there is nothing to review. If an
  // approval was submitted, even an empty review must match that snapshot.
  if (!review.items.length && approval === undefined) return true;
  // Exclusions that alter executable behavior must be applied via a new adopted
  // working version before export; never export with excludedIds still callable.
  if (Array.isArray(approval?.excludedIds) && approval.excludedIds.length > 0) return false;
  // Old clients may omit the field; the digest still binds them to the server's
  // limited scope. A client must not claim a broader scope explicitly.
  if (approval?.confirmationScope !== undefined && approval.confirmationScope !== review.confirmationScope) return false;
  if (approval?.confirmed !== true || approval.version !== review.version || approval.hash !== review.hash ||
      approval.reviewDigest !== review.digest || !Array.isArray(approval.reviewedIds)) return false;
  const ids = approval.reviewedIds;
  return ids.length === review.items.length && new Set(ids).size === ids.length &&
    review.items.every(item => ids.includes(item.id));
}

// The stock report calls generated expectations "independent". Preserve their
// measured counts under neutral names; source matching alone cannot prove that.
export function publicAcceptance(acceptance) {
  if (!acceptance) return null;
  const report = acceptance.report && { ...acceptance.report };
  if (report) {
    report.expectationScenarios = report.expectationScenarios ?? report.independentScenarios ?? 0;
    report.expectationSteps = report.expectationSteps ?? report.independentSteps ?? 0;
    delete report.independent;
    delete report.independentTransport;
    delete report.independentScenarios;
    delete report.independentSteps;
    delete report.independentCoverage;
  }
  const failure = acceptance.failure && { ...acceptance.failure };
  if (failure) {
    failure.expectationScenarios = failure.independentScenarios ?? 0;
    failure.expectationSteps = failure.independentSteps ?? 0;
    delete failure.independent;
    delete failure.independentTransport;
    delete failure.independentScenarios;
    delete failure.independentSteps;
    delete failure.independentCoverage;
  }
  return { ...acceptance, ...(report && { report }), ...(failure && { failure }) };
}

export function publicExecutionEvidence(evidence) {
  if (!evidence || typeof evidence !== 'object') return evidence;
  const native = evidence.nativeAcceptance;
  return { ...evidence, ...(native && { nativeAcceptance: { ...native,
    report: publicAcceptance({ report: native.report })?.report } }) };
}

export function observedAcceptanceStatus(acceptance) {
  if (acceptance?.passed === true && acceptance.report?.passed === true) return 'passed';
  if (['ERR_ASSERTION', 'QUALITY_CONTRACT_FAILED', 'UNRESOLVED_RULES'].includes(acceptance?.failure?.code)) return 'failed';
  return 'blocked';
}

// The handoff template predates provenance tracking and labels every
// verification scenario independent. Keep its manifest consistent while
// describing only the evidence available to this native delivery.
export function clarifyNativeHandoff(handoff, spec, basis, historicalVersions = []) {
  const entry = handoff?.manifest?.files?.find(item => item.path === 'handoff/ACCEPTANCE.md');
  const path = join(handoff.directory, 'ACCEPTANCE.md');
  const original = readFileSync(path, 'utf8');
  const oldLine = /^- \*\*Independent Black-Box Scenarios\*\*: \d+$/mu;
  if (!entry || !oldLine.test(original)) throw Object.assign(new Error('HANDOFF_FAILED'), { code: 'HANDOFF_FAILED' });
  const passed = new Set(list(spec.verification?.passedIds));
  const scenarios = list(spec.verification?.scenarios).filter(scenario => passed.has(scenario?.id));
  const { sameSourceIds, legacyUntraceableIds } = classifyNativeScenarios(spec, historicalVersions);
  const copies = sameSourceIds.length, legacy = legacyUntraceableIds.length;
  const amended = original.replace(oldLine, [
    `- **Additional expectation scenarios**: ${scenarios.length - copies - legacy}`,
    `- **Same-source copied scenarios**: ${copies}`,
    ...(legacy ? [`- **Legacy scenarios with untraceable expected outcomes**: ${legacy}`] : []),
    `- **Expectation basis**: ${basis}`,
    '- These are planned inputs, not a record that the checks were run.',
    '- **Independence**: Not established by source matching; consult the delivery evidence.',
  ].join('\n'));
  writeFileSync(path, amended);
  entry.hash = fileHash(Buffer.from(amended));
  entry.bytes = Buffer.byteLength(amended);
  writeFileSync(join(handoff.directory, 'handoff-manifest.json'), JSON.stringify(handoff.manifest, null, 2) + '\n');
}

// Reuse the single observed measurement for the existing release library.
// recordReleaseCheck rechecks the original package hash before writing.
export function recordStudioAcceptance(directory, acceptance) {
  if (typeof acceptance?.passed !== 'boolean') return;
  const basis = releaseCheckBasis(directory);
  if (!basis || (acceptance.releaseHash && acceptance.releaseHash !== basis.releaseHash)) return;
  const report = publicAcceptance(acceptance)?.report ?? {};
  const quality = report.qualityContracts;
  recordReleaseCheck(directory, basis, 'acceptance', { ...report, passed: acceptance.passed,
    ...(safeCode(acceptance.code ?? acceptance.failure?.code) && { code: acceptance.code ?? acceptance.failure.code }),
    ...(Array.isArray(report.writeWithoutReadback) && { writeWithoutReadback: report.writeWithoutReadback.length }),
    ...(quality && { qualityTotal: quality.total, qualityMeasured: quality.measured, qualityFailed: quality.failedCount }) });
}

export function writeStudioHarnessReceipt(directory, evidence, acceptance) {
  const receipt = { harnessId: 'kernel-native', track: 'A', completedAt: new Date().toISOString(),
    passed: evidence.acceptance.status === 'passed', acceptance: publicAcceptance(acceptance),
    deliveryEvidence: sanitizeDeliveryEvidence(evidence) };
  try { writeFileSync(join(directory, 'handoff', 'harness-receipt.json'), JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' }); }
  catch { /* The release result remains available through the run record. */ }
}

export function safeDeliveryReason(reason) {
  if (!reason || typeof reason !== 'object') return undefined;
  const code = safeCode(reason.code);
  const dependencies = list(reason.dependencies).map(safeId).filter(Boolean).slice(0, 32);
  const taskId = safeId(reason.taskId);
  const gates = list(reason.gates).map(safeId).filter(Boolean).slice(0, 16);
  const outputs = list(reason.outputs).filter(value => typeof value === 'string' &&
    /^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$/u.test(value) && !value.includes('..')).slice(0, 16);
  const criteriaCount = Array.isArray(reason.criteria) ? reason.criteria.length : undefined;
  return code || dependencies.length || taskId || gates.length || outputs.length || criteriaCount !== undefined ? { ...(code && { code }),
    ...(dependencies.length && { dependencies }), ...(taskId && { taskId }), ...(gates.length && { gates }),
    ...(outputs.length && { outputs }), ...(criteriaCount !== undefined && { criteriaCount }) } : undefined;
}

function safeArtifact(artifact) {
  const path = artifact?.path;
  if (typeof path !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$/u.test(path) || path.includes('..') ||
      !/^[a-f0-9]{64}$/u.test(artifact.sha256) || !Number.isSafeInteger(artifact.bytes) || artifact.bytes < 0) return undefined;
  return { ...(safeId(artifact.id) && { id: artifact.id }), path, sha256: artifact.sha256, bytes: artifact.bytes };
}

export function sanitizeDeliveryEvidence(raw) {
  if (!raw || typeof raw !== 'object') return undefined;
  const acceptance = raw.acceptance ?? {};
  const defaults = raw.defaultsReview ?? {};
  const status = ['passed', 'failed', 'not_checked', 'blocked', 'running'].includes(acceptance.status) ? acceptance.status : 'not_checked';
  const basis = ['traceable_expectations', 'same_source', 'no_business_scenarios', 'unverified_expectations', 'unknown'].includes(acceptance.basis)
    ? acceptance.basis : 'unknown';
  const quality = acceptance.quality;
  const cleanQuality = quality && typeof quality === 'object' ? {
    ...Object.fromEntries(['total', 'measured', 'passedCount', 'failedCount', 'unmeasuredCount']
      .filter(key => Number.isSafeInteger(quality[key]) && quality[key] >= 0).map(key => [key, quality[key]])),
    ...(['authored', 'baseline-default'].includes(quality.source) && { source: quality.source }),
    ...(Number.isFinite(quality.telemetry?.httpP95Ms) && { httpP95Ms: quality.telemetry.httpP95Ms }) } : undefined;
  const taskReferences = new Set(list(raw.tasks).map(task => safeId(task.taskId)).filter(Boolean));
  const deliveryReason = value => {
    const reason = safeDeliveryReason(value);
    if (!reason) return undefined;
    return { ...reason,
      ...(reason.dependencies && { dependencies: reason.dependencies.filter(id => taskReferences.has(id)) }),
      ...(reason.taskId && !taskReferences.has(reason.taskId) && { taskId: undefined }) };
  };
  const safePaths = values => list(values).filter(value => typeof value === 'string' &&
    /^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$/u.test(value) && !value.includes('..')).slice(0, 16);
  const tasks = list(raw.tasks).slice(0, 100).map(task => ({ taskId: safeId(task.taskId),
    status: ['completed', 'failed', 'blocked', 'waiting', 'running'].includes(task.status) ? task.status : 'waiting',
    ...(safeDeliveryReason(task.reason) && { reason: deliveryReason(task.reason) }),
    ...(['completed', 'failed', 'not_started'].includes(task.executionStatus) && { executionStatus: task.executionStatus }),
    ...(['passed', 'failed', 'not_checked', 'missing', 'not_required'].includes(task.acceptanceStatus) && { acceptanceStatus: task.acceptanceStatus }),
    ...(list(task.artifacts).length && { artifacts: list(task.artifacts).map(safeArtifact).filter(Boolean) }),
    ...(safePaths(task.missingArtifacts).length && { missingArtifacts: safePaths(task.missingArtifacts) }),
    ...(list(task.checks).length && { checks: list(task.checks).map(check => ({ passed: check?.passed === true,
      ...(safeArtifact(check?.evidence) && { evidence: safeArtifact(check.evidence) }) })) }),
    ...(list(task.waitReasons).length && { waitReasons: list(task.waitReasons).map(deliveryReason).filter(Boolean) }),
    ...Object.fromEntries(['queuedAt', 'startedAt', 'endedAt'].filter(key => task[key] === null ||
      typeof task[key] === 'string' && Number.isFinite(Date.parse(task[key]))).map(key => [key, task[key]])) }))
    .filter(task => task.taskId);
  return { acceptance: { status, basis, independence: 'unknown',
    ...(safeCode(acceptance.code) && { code: acceptance.code }),
    ...(Number.isSafeInteger(acceptance.executions) && acceptance.executions >= 0 && { executions: acceptance.executions }),
    ...(Number.isSafeInteger(acceptance.invocations) && acceptance.invocations >= 0 && { invocations: acceptance.invocations }),
    ...(safeId(acceptance.executor) && { executor: acceptance.executor }),
    ...(acceptance.transport === 'local-http' && { transport: 'local-http' }),
    scenarioIds: list(acceptance.scenarioIds).map(safeId).filter(Boolean).slice(0, 100),
    ...(typeof acceptance.releaseHash === 'string' && /^[a-f0-9]{64}$/u.test(acceptance.releaseHash) && { releaseHash: acceptance.releaseHash }),
    ...(Number.isSafeInteger(acceptance.expectationScenarios) && { expectationScenarios: acceptance.expectationScenarios }),
    ...(Number.isSafeInteger(acceptance.expectationSteps) && { expectationSteps: acceptance.expectationSteps }),
    ...(Number.isSafeInteger(acceptance.sameSourceScenarios) && { sameSourceScenarios: acceptance.sameSourceScenarios }),
    ...(Number.isSafeInteger(acceptance.sameSourceSteps) && { sameSourceSteps: acceptance.sameSourceSteps }),
    ...(Number.isSafeInteger(acceptance.legacyUntraceableScenarios) && { legacyUntraceableScenarios: acceptance.legacyUntraceableScenarios }),
    ...(Number.isSafeInteger(acceptance.legacyUntraceableSteps) && { legacyUntraceableSteps: acceptance.legacyUntraceableSteps }),
    ...(cleanQuality && { quality: cleanQuality }),
    ...(safeId(acceptance.failureScenario) && { failureScenario: acceptance.failureScenario }),
    ...(Number.isSafeInteger(acceptance.failureStep) && { failureStep: acceptance.failureStep }) },
    ...(safeCode(raw.blockedReason) && { blockedReason: raw.blockedReason }),
    defaultsReview: { status: ['none', 'review_required', 'confirmed'].includes(defaults.status) ? defaults.status : 'none',
      count: Number.isSafeInteger(defaults.count) ? defaults.count : 0 }, tasks };
}

// Map events at observation time. A result without events never creates
// retrospectively timed nodes; blocked tasks never acquire a startedAt.
export function createDeliveryEventSink(api, workflow, planNodeId) {
  const nodes = new Map();
  let gate;
  const bindings = list(workflow?.bindings);
  const onEvent = event => {
    if (!api || !event || typeof event !== 'object') return;
    const taskId = safeId(event.taskId);
    const reason = safeDeliveryReason(event.reason);
    const binding = bindings.find(item => item.task?.id === taskId);
    const dependencies = list(binding?.task?.dependsOn).map(id => nodes.get(id)?.node).filter(Boolean);
    const waveIndex = list(workflow?.graph?.waves).findIndex(wave => list(wave).includes(taskId));
    const wave = waveIndex >= 0 ? waveIndex + 1 : '-';
    const owner = safeId(event.skillId) ?? safeId(binding?.routed?.owner) ?? 'tool';
    const summary = `Wave ${wave} · ${taskId} (${owner})`;
    api.deliveryEvent?.({ type: event.type, taskId, reason, code: safeCode(event.code), passed: event.passed, status: event.status });
    if (event.type === 'task/dispatch' && taskId && !nodes.has(taskId)) {
      const startedAt = new Date().toISOString();
      const node = api.start({ id: taskId, stage: 'module-c-task', label: `${taskId} · 已派发`, executor: 'tool',
        dependsOn: dependencies.length ? dependencies : (planNodeId ? [planNodeId] : []) });
      const seq = api.ledger?.({ agent: 'coding-harness', kind: 'workflow-wave', status: 'running',
        nodeId: node, startedAt, summary });
      nodes.set(taskId, { node, seq, startedAt, summary });
    } else if (event.type === 'task/end' && taskId && nodes.has(taskId)) {
      if (!['completed', 'failed', 'blocked'].includes(event.status)) return;
      const record = nodes.get(taskId), status = event.status;
      api.end(record.node, { status, code: reason?.code, reason });
      api.ledger?.({ seq: record.seq, agent: 'coding-harness', kind: 'workflow-wave', status, nodeId: record.node,
        startedAt: record.startedAt, finishedAt: new Date().toISOString(), summary: record.summary });
    } else if (event.type === 'task/blocked' && taskId && !nodes.has(taskId)) {
      const node = api.start({ id: taskId, stage: 'module-c-task', label: `${taskId} · 未派发`, executor: 'tool', status: 'pending',
        dependsOn: dependencies.length ? dependencies : (planNodeId ? [planNodeId] : []) });
      nodes.set(taskId, { node });
      api.end(node, { status: 'blocked', code: reason?.code, reason });
      api.ledger?.({ agent: 'coding-harness', kind: 'workflow-wave', status: 'blocked', nodeId: node,
        finishedAt: new Date().toISOString(), summary });
    } else if (event.type === 'acceptance/start' && !gate) {
      gate = api.start({ stage: 'acceptance-gate', label: '本机验收检查', executor: 'kernel' });
    } else if (event.type === 'acceptance/end' && gate && typeof event.passed === 'boolean') {
      const observed = event.passed ? 'completed' :
        ['ERR_ASSERTION', 'QUALITY_CONTRACT_FAILED', 'UNRESOLVED_RULES'].includes(event.code) ? 'failed' : 'blocked';
      api.end(gate, { status: observed, code: event.code });
      gate = undefined;
    }
  };
  function finish(result) {
    if (gate && typeof result?.acceptance?.passed === 'boolean') {
      const observed = observedAcceptanceStatus(result.acceptance);
      api.end(gate, { status: observed === 'passed' ? 'completed' : observed,
        code: result.acceptance.code ?? result.acceptance.failure?.code });
      gate = undefined;
    }
  }
  return { onEvent, finish };
}
