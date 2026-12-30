import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { parseUnique } from '../parse-unique.mjs';
import { verifyExpectations } from './expectation.mjs';
import { diffRules, needsUi } from './change.mjs';
import { classifyLane, createCoordLedger } from './coord-ledger.mjs';
import { normalizeThinkingMode } from './thinking-mode.mjs';
import { applyScopedStyles, retainScopedStyles } from './route-view.mjs';
import { generationPlan, turnExecution } from './route-plan.mjs';
import { buildChangeContext, changeRequest } from './route-context.mjs';
import { PLATFORM_INVARIANTS } from './platform-invariants.mjs';
import { createSharedWorkspace, EXECUTION_MODES, inheritPreservedArtifacts } from '../orchestration/execution-core.mjs';
import { validatePresentation, verifyChangeStability } from '../dsl/index.mjs';
import { renderPresentationHtml } from '../render/index.mjs';
import { changedRuleScopes, finalizeCandidate, materialize, problem, routeFacts, save } from './contract-helpers.mjs';
import { changedPageBasis, generateUi, publishView, recoverableView, reviewLine, useNativePage } from './ui-pipeline.mjs';
import { healPreservationRegression } from './plan-and-revise.mjs';
import { deriveScopeEvidence } from './scope-evidence.mjs';
import { applyNativePatch } from './native-patch.mjs';
import { directVetoConflicts, unimplementedReaccepts, vetoReviewFailures, vetoReviewInput } from './route-noop.mjs';

export async function generateCoordinated(candidate, options) {
  const { orchestration, previous, dir, checkCurrent } = options;
  const { route, revise, sources, localRuleEdit, escalatedFrom, ledger: existingLedger, strategyDecision, ...initial } = candidate;
  const strategyMeta = strategyDecision ? {
    shape: strategyDecision.shape,
    source: strategyDecision.source,
    ...(strategyDecision.semanticRoute && { semanticRoute: strategyDecision.semanticRoute }),
    ...(strategyDecision.previousShape && { previousShape: strategyDecision.previousShape }),
    activeStrategies: strategyDecision.activeStrategies,
    reasons: strategyDecision.reasons,
  } : null;
  const ledger = existingLedger ?? createCoordLedger({ onEvent: options.onLedgerEvent ?? orchestration?.onLedgerEvent });
  const workspace = createSharedWorkspace({ mode: EXECUTION_MODES.DYNAMIC, previous, platformInvariants: PLATFORM_INVARIANTS, ledger });
  if (initial.contract) workspace.setArtifact('contract', initial.contract);
  if (initial.design) workspace.setArtifact('design', initial.design);
  if (initial.labels) workspace.setArtifact('labels', initial.labels);
  const lane = initial.planProposal ? (initial.lane ?? 'lane-4-structural') : classifyLane({ initial, localRuleEdit, escalated: Boolean(escalatedFrom) });
  const execution = turnExecution({ ...options, ledger, lane, workspace });
  const withTelemetry = payload => ({
    ...payload,
    lane,
    ...(strategyDecision && { strategyDecision }),
    ledger: Array.isArray(ledger) ? ledger : ledger.snapshot(),
  });
  checkCurrent?.();
  if (initial.planProposal) return withTelemetry(initial);
  if (initial.unimplementedNoop) return withTelemetry(initial);
  if (initial.reply) {
    execution.decide({ route: 'direct', source: 'model', reason: 'DIRECT_RESULT', targets: ['answer'], preserve: ['rules', 'view', 'data'] });
    ledger.record({
      lane, agent: 'coordinator', kind: 'answer', status: 'completed',
      strategyDecision: strategyMeta, edgeType: 'artifact',
      reusedArtifacts: previous ? ['contract', 'view', 'data'] : [],
      summary: 'Answered read-only question directly without mutating rules.',
    });
    return withTelemetry(initial);
  }
  if (!initial.contract && !initial.presentationOnly) {
    execution.decide({ route: 'clarify', source: 'model', reason: 'OPEN_DECISION', preserve: ['rules', 'view', 'data'] });
    if (!ledger.snapshot().some(entry => entry.agent === 'product-analyst' && (entry.kind === 'analysis' || entry.kind === 'clarify'))) {
      ledger.record({
        lane, agent: 'product-analyst', kind: 'clarify', status: 'clarifying',
        strategyDecision: strategyMeta, edgeType: 'ambiguity',
        reusedArtifacts: previous ? ['contract', 'data'] : [],
        summary: `Prepared ${initial.decisions?.length ?? 0} clarification question(s).`,
      });
    }
    ledger.record({
      lane, agent: 'coordinator', kind: 'clarify', status: 'clarifying',
      strategyDecision: strategyMeta, edgeType: 'ambiguity',
      reusedArtifacts: previous ? ['contract', 'data'] : [],
      summary: `Requested user clarification (${initial.decisions?.length ?? 0} question(s)).`,
    });
    return withTelemetry(initial);
  }
  if (initial.contract?.gaps.length) {
    execution.decide({ route: 'direct', source: 'kernel', reason: 'CONTRACT_GAPS', targets: ['contract'] });
    ledger.record({
      lane, agent: 'coordinator', kind: 'route', status: 'completed',
      strategyDecision: strategyMeta, edgeType: 'gate',
      summary: `Stopped on ${initial.contract.gaps.length} unimplemented gap(s).`,
    });
    return withTelemetry(initial);
  }

  const explicitThinkingMode = normalizeThinkingMode(options.thinkingMode);
  const boost = explicitThinkingMode === 'boost' || (explicitThinkingMode === 'standard' && Boolean(strategyDecision?.triggerBoost));
  const inspect = orchestration.inspect ?? options.parallelUi?.inspect;
  const request = options.request ?? (previous ? changeRequest(buildChangeContext(options)) : undefined);
  const { view } = route ?? {};
  const nativeMode = useNativePage({ previous, native: options.native, uiIntent: initial.uiIntent });
  const context = buildChangeContext(options);
  const scopeBasis = options.impactScope ?? initial.impactScope;
  const assessNativePage = (contract, presentation, { cosmetic = false, stylePatch = false, priorReceipt } = {}) => {
    if (!previous?.contract || !previous?.presentation) return priorReceipt;
    const basis = { previous, text: context.text || request, answers: context.answers,
      selection: context.selection, selectedTarget: context.selectedTarget };
    const scope = deriveScopeEvidence({ ...basis, cosmetic });
    if (!cosmetic && scope.status === 'unknown' && scopeBasis?.status === 'known' && !context.text) {
      Object.assign(scope, structuredClone(scopeBasis));
    }
    let styleEvidence;
    if (stylePatch) {
      styleEvidence = deriveScopeEvidence({ ...basis, cosmetic: true });
      const target = options.selectedTarget?.target;
      const afterEvidence = deriveScopeEvidence({ ...basis, previous: { ...previous, contract, presentation }, cosmetic: true });
      if (!target || !styleEvidence.styleTargets.includes(target) || !afterEvidence.styleTargets.includes(target)) {
        throw problem('UI_EDIT_SCOPE');
      }
      scope.styleTargets = [...new Set([...(scope.styleTargets || []), target])];
      scope.views = [...new Set([...(scope.views || []), ...styleEvidence.views])];
      scope.nodes = [...new Set([...(scope.nodes || []), ...styleEvidence.nodes])];
    }
    const receipt = verifyChangeStability({ beforeContract: previous.contract, afterContract: contract,
      beforePresentation: previous.presentation, afterPresentation: presentation, scopeConfig: scope, replayControls: true });
    const unresolved = new Set([...(receipt.unresolvedChanges || []), ...(priorReceipt?.unresolvedChanges || [])]);
    if (styleEvidence?.styleTargetDiagnostic) unresolved.add(`override:${options.selectedTarget.target}`);
    if (unresolved.size) receipt.unresolvedChanges = [...unresolved];
    if (receipt.verdict !== 'BLOCKED_SCOPE_VIOLATION' && (unresolved.size || priorReceipt?.verdict === 'UNKNOWN_SCOPE')) {
      receipt.passed = false;
      receipt.verdict = 'UNKNOWN_SCOPE';
      receipt.scopeDiagnostic ||= styleEvidence?.styleTargetDiagnostic || priorReceipt?.scopeDiagnostic
        || 'Change scope or control evidence remains unresolved; do not treat this receipt as protection passed.';
    }
    if (receipt.verdict === 'BLOCKED_SCOPE_VIOLATION') {
      throw problem('UI_INVALID', { failure: { code: 'UI_CHANGE_SCOPE', violations: receipt.violations, receipt } });
    }
    return receipt;
  };
  const withNativeReceipt = (page, receipt) => {
    if (!receipt) return page;
    save(dir, 'stability-receipt.json', receipt);
    return { ...page, stabilityReceipt: receipt };
  };
  const applyNativeStyle = (contract, presentation, patch) => {
    const allowed = new Set(['color', 'bg', 'fontSize', 'fontWeight', 'fontFamily', 'align', 'italic', 'underline', 'borderColor', 'accentEdge', 'radius', 'width']);
    const overrides = patch?.styleOverrides;
    if (!patch || Object.keys(patch).length !== 1 || !Array.isArray(overrides) || overrides.length !== 1 ||
        overrides[0]?.target !== options.selectedTarget?.target || !overrides[0]?.style ||
        typeof overrides[0].style !== 'object' || Array.isArray(overrides[0].style) ||
        !Object.keys(overrides[0].style).length || Object.keys(overrides[0].style).some(key => !allowed.has(key))) throw problem('UI_EDIT_SCOPE');
    const patched = applyNativePatch(presentation, patch, { userPrompt: request, selectedTarget: options.selectedTarget });
    if (patched.applied !== 1 || !validatePresentation(contract, patched.presentation).ok) throw problem('UI_EDIT_SCOPE');
    return patched.presentation;
  };
  let styledHtml, styleFailure;
  if (!nativeMode && view?.edits) {
    try { styledHtml = applyScopedStyles(previous?.html, view.edits); }
    catch (error) { styleFailure = error; }
  }
  const retainedStyles = styledHtml && (html => retainScopedStyles(previous.html, html, view.edits));
  const render = (spec, target, send, { base = previous, authoredHtml, refresh, scoped, cosmetic, keepStyles, viewFailure } = {}) =>
    generateUi({
      contract: spec.contract, labels: spec.labels, design: spec.design, externDir: spec.externDir, brief: initial.brief,
      dir: target, ask: send, inspect, previous: base, uiRequested: refresh, request, authoredHtml, scoped, cosmetic, viewFailure,
      approvedPlan: options.approvedPlan, native: nativeMode,
      selectedTarget: initial.presentationOnly && (initial.cosmetic || cosmetic) ? options.selectedTarget || null : null,
      changeContext: context, impactScope: scopeBasis,
      inspectionParent: execution.id('render'), retainStyle: keepStyles ? retainedStyles : undefined, guidancePack: options.guidancePack,
    });

  if (initial.presentationOnly) {
    const preserve = ['rules', 'data'];
    const pageSpec = { ...previous, externDir: materialize(dir, previous.contract, previous.extern ?? {}) };
    if (nativeMode && view?.nativePatch) {
      const presentation = applyNativeStyle(previous.contract, previous.presentation, view.nativePatch);
      const receipt = assessNativePage(previous.contract, presentation, { cosmetic: true, stylePatch: true });
      const html = renderPresentationHtml({ contract: previous.contract, presentation, labels: previous.labels });
      const base = { ...previous, html, presentation };
      execution.decide({ route: 'direct', source: 'model', reason: 'LOCAL_CHANGE', targets: ['style'], preserve });
      const { render: result } = await execution.run([{
        id: 'render', stage: 'inspectView', executor: 'tool', artifact: 'ui/index.html',
        writes: ['view'], run: () => render(pageSpec, dir, undefined, { base, authoredHtml: html, scoped: true }),
      }]);
      checkCurrent?.();
      if (result.status === 'fulfilled') return withTelemetry({ ...initial, page: withNativeReceipt(result.value, receipt), runNodes: execution.nodeIds(['render']) });
      throw result.reason;
    }
    const direct = !!styledHtml;
    ledger.record({
      lane, agent: 'coordinator', kind: 'route', status: 'completed',
      strategyDecision: strategyMeta, edgeType: 'dependency',
      reusedArtifacts: ['contract', 'verification', 'data'],
      summary: direct ? 'Routed to scoped style edit.' : 'Routed to presentation-only view revision.',
    });
    if (direct) {
      execution.decide({ route: 'direct', source: 'model', reason: 'LOCAL_CHANGE', targets: ['style'], preserve });
      const { render: result } = await execution.run([{
        id: 'render', stage: 'inspectView', executor: 'tool', artifact: 'ui/index.html',
        writes: ['view'], run: () => render(pageSpec, dir, undefined, { authoredHtml: styledHtml, scoped: true }),
      }]);
      checkCurrent?.();
      if (result.status === 'fulfilled') return withTelemetry({ ...initial, page: result.value, runNodes: execution.nodeIds(['render']) });
      if (!recoverableView(result.reason)) throw result.reason;
      styleFailure = result.reason;
    }
    const source = styleFailure || view?.html ? 'kernel' : 'model';
    const planEffort = route?.plan?.tasks?.find(task => task.use === 'inspectView' || task.use === 'render')?.effort;
    const renderEffort = planEffort ?? (previous?.html ? 'low' : 'medium');
    const keepScoped = Boolean(view?.edits) && styleFailure?.code !== 'UI_EDIT_SCOPE';
    const viewFailure = styleFailure ? (styleFailure.diagnostic ?? { code: styleFailure.code ?? 'UI_INVALID', reason: reviewLine(String(styleFailure)) }) : undefined;
    execution.decide({ route: 'delegate', source, reason: styleFailure ? 'STYLE_REPLAN' : 'VIEW_DELEGATED', targets: ['view'], preserve });
    const { render: result } = await execution.run([{
      id: 'render', stage: 'render', artifact: 'ui/index.html', writes: ['view'],
      run: () => render(pageSpec, dir, execution.ask('render', { effort: renderEffort }),
        { refresh: true, scoped: keepScoped, cosmetic: keepScoped || initial.cosmetic, viewFailure }),
    }]);
    checkCurrent?.();
    if (result.status === 'fulfilled') {
      const page = nativeMode && result.value.presentation
        ? withNativeReceipt(result.value, assessNativePage(previous.contract, result.value.presentation,
          { cosmetic: Boolean(initial.cosmetic), priorReceipt: result.value.stabilityReceipt }))
        : result.value;
      return withTelemetry({ ...initial, page, runNodes: execution.nodeIds(['render']) });
    }
    if (!recoverableView(result.reason)) throw result.reason;
    return withTelemetry({ ...initial, pageError: result.reason });
  }

  const ruleScopes = changedRuleScopes(previous, initial);
  const facts = routeFacts(previous, ruleScopes, route);
  const reusedArtifacts = previous
    ? [
      ...(localRuleEdit ? ['schema'] : []),
      ...(previous.html && !needsUi(previous, initial) ? ['view'] : []),
      'data',
    ]
    : [];
  ledger.record({
    lane, agent: 'coordinator', kind: 'route', status: 'completed',
    refs: ruleScopes, ...(escalatedFrom && { escalatedFrom }),
    strategyDecision: strategyMeta, edgeType: escalatedFrom ? 'replan' : 'dependency',
    replanInserted: Boolean(escalatedFrom), reusedArtifacts,
    summary: `Routed to ${lane} (${ruleScopes.length ? ruleScopes.join(', ') : 'full contract'}).`,
  });
  if (localRuleEdit && ruleScopes.length) {
    execution.decide({ route: 'direct', source: 'model', reason: 'LOCAL_CHANGE', targets: ['rules', ...ruleScopes], preserve: facts.preserve });
  }
  const earlyDir = join(dir, 'ui-before-alignment');
  const uiTask = (stage, dependsOn, target, run) => ({
    id: 'render', stage, dependsOn, artifact: target === dir ? 'ui/index.html' : 'ui-before-alignment/ui/index.html',
    writes: ['view'], run,
  });
  const needsPage = (base, spec) => !base?.html || needsUi(base, spec) || !isDeepStrictEqual(base.labels, spec.labels) ||
    !!spec.design && !isDeepStrictEqual(base.design, spec.design);
  const viewInput = (spec, { redraw = false, base = previous } = {}) => {
    const changed = needsPage(base, spec);
    if (!redraw) {
      if (base !== previous && !changed) return { authoredHtml: base.html, scoped: true, base };
      if (base === previous && view?.html && !previous) return { authoredHtml: view.html };
      if (base === previous && styledHtml && !changed) return { authoredHtml: styledHtml, scoped: true };
      if (!changed && !view && !initial.refreshUi && !options.uiRequested) return { authoredHtml: base.html, scoped: true };
    }
    return { base: styledHtml && base === previous ? { ...previous, html: styledHtml } : base, refresh: true, keepStyles: !!styledHtml };
  };
  const viewStage = viewInput(initial).authoredHtml ? 'inspectView' : 'render';
  const plan = generationPlan(route?.plan, { canParallel: !!inspect || !!options.parallelUi, viewStage });
  const parallel = plan.parallel;
  const method = boost ? 'contract' : plan.method;
  const source = boost ? 'kernel' : plan.source;
  const verifyEffort = boost ? 'high' : plan.verifyEffort;
  const renderEffort = plan.renderEffort ?? (boost ? 'low' : undefined);
  const maxFixRounds = boost ? 2 : Math.min(2, Math.max(1, Number.isSafeInteger(options.maxFixRounds) ? options.maxFixRounds : 2));
  let totalPeerFixes = 0;
  const verification = {
    id: 'verify', stage: 'verify', artifact: 'comparison.json', writes: ['verification'],
    async run() {
      const send = execution.ask('verify', { parallel, effort: verifyEffort });
      const vetoReview = vetoReviewInput(previous, initial, initial.reacceptedDefaults);
      let vetoChecks;
      const sendWithVetoReview = async (stage, instruction, data, retry, context) => {
        const initialExpectation = vetoReview && stage === 'expectation' && Array.isArray(data?.commands) &&
          Array.isArray(data?.entities) && !data?.correction;
        if (!initialExpectation) return send(stage, instruction, data, retry, context);
        const prompt = `${instruction}\n\n同时核对 vetoReview：对 pairs 中每一对，独立依据用户原话及公开接口判断该接口是否重新提供用户否决的能力。返回原有 JSON 的同时增加顶层 vetoChecks 数组，每项只含 decisionId、ruleRef、verdict；verdict 只能是 unrelated（能确认无关）、conflict（冲突）、unknown（信息不足）。不能仅凭不同标识或缺少标签就断定无关；名称、输入或目标不能排除冲突时选 unknown。不得用候选自测代替用户原话。`;
        const raw = await send(stage, prompt, { ...data, vetoReview: vetoReview.input }, retry, context);
        try {
          const parsed = parseUnique(raw);
          vetoChecks = parsed?.vetoChecks;
          delete parsed.vetoChecks;
          return JSON.stringify(parsed);
        } catch { return raw; }
      };
      const result = await verifyExpectations({
        ask: sendWithVetoReview, dir, candidate: initial, sources, previous, orchestration,
        ledger, lane, maxFixRounds, guidancePack: options.guidancePack, revise: (failure, current) => revise(failure, send, current),
      });
      totalPeerFixes += result.peerFixes ?? 0;
      checkCurrent?.();
      const { verification: proof } = result;
      const conflicts = directVetoConflicts(previous, result, initial.reacceptedDefaults);
      const missingReaccepts = unimplementedReaccepts(previous, result, initial.reacceptedDefaults ?? []);
      const currentVetoReview = vetoReviewInput(previous, result, initial.reacceptedDefaults);
      const unchecked = vetoReview && currentVetoReview?.signature === vetoReview.signature
        ? vetoReviewFailures(vetoReview, vetoChecks)
        : vetoReviewFailures(currentVetoReview);
      conflicts.push(...unchecked);
      if (conflicts.length || missingReaccepts.length) throw problem('UNVERIFIED_CHANGE', {
        decisionConflicts: conflicts, ...(missingReaccepts.length && { missingReaccepts }) });
      if (!proof.aligned || proof.revisionError || proof.strictAligned === false || proof.denialDifferences?.length) {
        throw problem('UNVERIFIED_CHANGE', { candidate: result });
      }
      return result;
    },
  };
  const pageTask = (spec, target, { base, redraw, afterVerify, parallelCall = false, viewFailure, useSpec = false } = {}) => {
    const input = viewInput(spec, { base, redraw });
    const stage = input.authoredHtml ? 'inspectView' : 'render';
    const dynamicUiEffort = stage === viewStage && renderEffort ? renderEffort : (stage === 'render' ? 'low' : undefined);
    return uiTask(stage, afterVerify ? ['verify'] : [], target, ({ verify }) => {
      checkCurrent?.();
      const checked = verify && !useSpec ? { ...verify.value, externDir: spec.externDir } : spec;
      return render(checked, target, execution.ask('render', { parallel: parallelCall, effort: dynamicUiEffort }),
        { ...input, viewFailure });
    });
  };
  const preserve = {
    id: 'preserve', stage: 'preserve', dependsOn: ['verify'], artifact: 'preservation.json', writes: ['preservation'],
    run: ({ verify }) => { checkCurrent?.(); return orchestration.preserve(verify.value); },
  };
  const preserveRequired = spec => previous && orchestration.preserve && diffRules(previous, spec).length;
  function assertCurrent(page) {
    try { checkCurrent?.(); }
    catch (error) {
      if (page?.status === 'fulfilled') execution.supersede('render', error.code);
      throw error;
    }
  }
  const graph = { route: 'graph', method, source, ...facts, reason: parallel ? 'VERIFY_AND_VIEW' : 'VERIFY_THEN_VIEW' };
  const currentDecision = styleFailure ? { ...graph, source: 'kernel', reason: 'STYLE_REPLAN' } : graph;
  execution.decide(graph);
  if (styleFailure) execution.decide(currentDecision);
  const tasks = [verification];
  if (parallel) {
    mkdirSync(earlyDir);
    tasks.push(pageTask(initial, earlyDir, { parallelCall: true }));
    if (preserveRequired(initial)) tasks.push(preserve);
  }
  const settled = await execution.run(tasks);
  assertCurrent(settled.render);
  let checkedCandidate = settled.verify.value ?? settled.verify.reason?.candidate;
  if (settled.verify.status === 'rejected') {
    if (settled.render?.status === 'fulfilled') execution.supersede('render', 'VERIFY_FAILED');
    if (settled.verify.reason?.decisionConflicts) return withTelemetry({ unimplementedNoop: true,
      decisionConflicts: settled.verify.reason.decisionConflicts });
    if (settled.verify.reason?.code === 'ROLE_CONTINUITY_REVIEW_REQUIRED') throw settled.verify.reason;
    if (!parallel) await execution.run([pageTask(initial, dir, { afterVerify: true })]);
    if (!checkedCandidate) throw settled.verify.reason;
    return withTelemetry({ ...checkedCandidate, externDir: finalizeCandidate(dir, initial, checkedCandidate), pageError: settled.verify.reason });
  }
  let final = { ...checkedCandidate, externDir: finalizeCandidate(dir, initial, checkedCandidate) };
  if (final.contract.gaps.length) {
    if (settled.render?.status === 'fulfilled') execution.supersede('render', 'CONTRACT_GAPS');
    return withTelemetry({ ...final, pageError: problem('CONTRACT_GAPS') });
  }
  let page = settled.render;
  let preservation = settled.preserve;
  if (!parallel || preserveRequired(checkedCandidate) && !preservation) {
    const following = [];
    if (!parallel) following.push(pageTask(final, dir, { afterVerify: true }));
    if (!preservation && preserveRequired(checkedCandidate)) following.push(preserve);
    const results = await execution.run(following);
    page ??= results.render;
    preservation ??= results.preserve;
    assertCurrent(page);
  }
  while (preservation?.status === 'rejected') {
    const priorRoleReview = checkedCandidate.verification?.preservationRoleReview;
    const priorRoleReviews = checkedCandidate.verification?.preservationRoleReviews;
    const recoveryOrchestration = priorRoleReview ? {...orchestration,
      preserve:candidate => orchestration.preserve({...candidate,verification:{...candidate.verification,
        preservationRoleReview:candidate.verification?.preservationRoleReview ?? priorRoleReview,
        ...(priorRoleReviews && {preservationRoleReviews:candidate.verification?.preservationRoleReviews ?? priorRoleReviews})}})} : orchestration;
    const healed = await healPreservationRegression({
      preservation, ledger, lane, revise, totalPeerFixes, maxFixRounds,
      execution, checked: checkedCandidate, dir, initial, sources, previous, orchestration:recoveryOrchestration,
    });
    totalPeerFixes = healed.totalPeerFixes;
    if (healed.healed) {
      checkedCandidate = healed.checked;
      final = healed.final;
      preservation = healed.preservation;
      if (priorRoleReview && !checkedCandidate.verification.preservationRoleReview) {
        checkedCandidate = {...checkedCandidate,verification:{...checkedCandidate.verification,preservationRoleReview:priorRoleReview}};
        final = {...final,verification:checkedCandidate.verification};
      }
      if (priorRoleReviews && !checkedCandidate.verification.preservationRoleReviews) {
        checkedCandidate = {...checkedCandidate,verification:{...checkedCandidate.verification,preservationRoleReviews:priorRoleReviews}};
        final = {...final,verification:checkedCandidate.verification};
      }
    } else if (healed.roleEvidenceAdvanced && healed.checked &&
      preservation.reason?.code === 'BUSINESS_REGRESSION' && totalPeerFixes < maxFixRounds) {
      // Only a completed independent role review may advance to a different
      // preservation gap. Keep that evidence in the candidate for the next gate.
      checkedCandidate = healed.checked;
    } else {
      if (page?.status === 'fulfilled') execution.supersede('render', 'BUSINESS_REGRESSION');
      throw preservation.reason;
    }
  }
  if (preservation?.value) final.preservation = preservation.value;

  const checkedScopes = changedRuleScopes(previous, checkedCandidate);
  const checkedFacts = routeFacts(previous, checkedScopes, route);
  const verifiedRuleRefs = ['entities', 'commands', 'queries', 'invariants'].flatMap(group =>
    checkedCandidate.contract[group].map(({ id }) => `${group}.${id}`)).filter(ref => checkedScopes.includes(ref));
  const provenFacts = { ...checkedFacts, ...(verifiedRuleRefs.length && { verifiedRuleRefs }) };
  let replanned = false;
  function replan(reason) {
    execution.decide({ ...graph, ...provenFacts, source: 'kernel', reason });
    replanned = true;
  }
  let provisional = parallel;
  if ((parallel || checkedCandidate.verification?.preservationProjectionReviews?.length) && changedPageBasis(initial, checkedCandidate)) {
    replan('CONTRACT_REALIGNED');
    checkCurrent?.();
    const base = page.status === 'fulfilled'
      ? { ...initial, html: page.value.html, ...(page.value.presentation && { presentation: page.value.presentation }), ...(page.value.title && { title: page.value.title }) }
      : previous;
    ({ render: page } = await execution.run([pageTask(final, dir, { afterVerify: true, useSpec: true, base, redraw: base === previous && page.reason?.attempts === 0 })]));
    provisional = false;
    assertCurrent(page);
  }
  if (recoverableView(page.reason) && page.reason.attempts === 0 && page.reason.code === 'UI_INVALID') {
    replan('VIEW_REPLAN');
    ({ render: page } = await execution.run([pageTask(final, dir, { afterVerify: true, redraw: true, viewFailure: page.reason.failure })]));
    provisional = false;
    assertCurrent(page);
  }
  if (page.status === 'fulfilled') {
    let publishedPage = provisional ? publishView(dir, earlyDir, page.value) : page.value;
    if (view?.nativePatch) {
      if (!nativeMode || !publishedPage.presentation) throw problem('UI_EDIT_SCOPE');
      const presentation = applyNativeStyle(final.contract, publishedPage.presentation, view.nativePatch);
      const receipt = assessNativePage(final.contract, presentation, { stylePatch: true, priorReceipt: publishedPage.stabilityReceipt });
      const html = renderPresentationHtml({ contract: final.contract, presentation, labels: final.labels });
      publishedPage = await generateUi({ contract: final.contract, labels: final.labels, design: final.design,
        dir, externDir: final.externDir, native: true, previous: { ...final, html, presentation }, authoredHtml: html, scoped: true });
      publishedPage = withNativeReceipt(publishedPage, receipt);
    } else if (nativeMode && publishedPage.presentation) {
      publishedPage = withNativeReceipt(publishedPage, assessNativePage(final.contract, publishedPage.presentation,
        { priorReceipt: publishedPage.stabilityReceipt }));
    }
    const inherited = inheritPreservedArtifacts({
      previous,
      page: publishedPage,
      design: final.design,
      reusedView: Boolean(viewInput(final).authoredHtml),
      suppressSubsystems: options.guidancePack?.slices?.uiHints?.subsystemPolicy === 'flat',
    });
    const readyPage = inherited.page;
    if (inherited.design) final = { ...final, design: inherited.design };
    if (readyPage?.presentation && !existsSync(join(dir, 'presentation.json'))) {
      save(dir, 'presentation.json', readyPage.presentation);
    }
    if (!replanned && (verifiedRuleRefs.length || !isDeepStrictEqual(checkedFacts.targets, facts.targets))) {
      execution.decide({ ...currentDecision, ...provenFacts });
    }
    const nodes = ['verify', ...(preservation?.value ? ['preserve'] : []), 'render'];
    return withTelemetry({ ...final, page: readyPage, runNodes: execution.nodeIds(nodes) });
  }
  if (!recoverableView(page.reason)) throw page.reason;
  return withTelemetry({ ...final, pageError: page.reason });
}
