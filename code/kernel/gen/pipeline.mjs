import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { parseUnique } from '../parse-unique.mjs';
import { verifyExpectations } from './expectation.mjs';
import { diffRules, needsUi } from './change.mjs';
import { backendActionGuidance } from './action-availability.mjs';
import { answeredQuestions, checkCard, intakeEvidence, isCard, isIntake, readIntake, reviewIntake, reviewProduct } from './product-intake.mjs';
import { classifyLane, createCoordLedger } from './coord-ledger.mjs';
import { buildContractPrompt, changePreservationGuidance, changePrompt, exploreIntakePrompt, intakePrompt, questionRevisionPrompt } from './prompts.mjs';
import { approvedPlanGuidance, assessTurnStrategy, isProceedConfirmation, normalizeThinkingMode } from './thinking-mode.mjs';
import { formatContractGuidance } from './guidance-prompt.mjs';
import { hasStructuralRuleEdits, isIndependentViewPlan, localRuleContext, localTurnGuidance, planGuidance, splitTurn, turnGuidance } from './route-turn.mjs';
import { applyScopedStyles, retainScopedStyles, styleContext } from './route-view.mjs';
import { generationPlan, turnExecution } from './route-plan.mjs';
import { PLATFORM_INVARIANTS, sharedPlatformGuidance } from './platform-invariants.mjs';
import { compileLargeColdStart, shouldDecomposeColdStart } from './cold-start-decomposer.mjs';
import { createSharedWorkspace, EXECUTION_MODES, inheritPreservedArtifacts } from '../orchestration/execution-core.mjs';
import { MODULAR_DELTA_PROMPT, summarizePreviousContract } from '../dsl/index.mjs';
import {
  changedRuleScopes, checked, computeImpactScope, conversationResult, createCandidateChecker,
  finalizeCandidate, followUp, materialize, mergeAiDefaults, nonempty, problem, receive, routeFacts, save,
} from './contract-helpers.mjs';
import { changedPageBasis, generateUi, projectionBasis, publishView, recoverableView, reviewLine } from './ui-pipeline.mjs';
import {
  escalateLocalPatchDraft, generatePlanProposal, healPreservationRegression,
  reviseContractForAlignment, runGrillMeGate,
} from './plan-and-revise.mjs';

export { generateNativePresentation } from './presentation-gen.mjs';
export { intakeEvidence } from './product-intake.mjs';
export { generateUi, parseHtml } from './ui-pipeline.mjs';
export { materialize, missingCreationPaths, missingTargetProjections } from './contract-helpers.mjs';
export { generatePlanProposal } from './plan-and-revise.mjs';

export async function generateCandidate({ ask, text: rawText, attachmentsContext, intake = false, designReview = false, reviewContext, reviewReady, conversation = false, previous, selection, selectedTarget = null, answer, resume, answers, confirmProceed = false, dir, now, sources = [], authoring = 'rdl', orchestration, revokeDefault, onLedgerEvent, ledger: externalLedger, thinkingMode: rawThinkingMode, approvedPlan, historyScope, priorFailure, enablePlanGate = false, teamworkMinModules = 2, maxSelfHealRounds = 2, guidancePack = null }) {
  const explicitThinkingMode = normalizeThinkingMode(rawThinkingMode);
  const planNote = approvedPlanGuidance(approvedPlan);
  if (!['rdl', 'thin'].includes(authoring)) throw problem('AUTHORING_UNKNOWN');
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
  const workspace = createSharedWorkspace({ mode: EXECUTION_MODES.DYNAMIC, previous, platformInvariants: PLATFORM_INVARIANTS, ledger });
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
  const skipClarification = Boolean(resume || approvedPlan);
  const baseContractPrompt = buildContractPrompt({ includeClarification: !skipClarification });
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
      includeClarification
        ? '交可运行的业务稿或必要的问题卡。可同时附 turn.reply、turn.view:true（宿主会独立安排制页）。可在顶层附 0 到 2 项轻量可逆的 aiDefaults:[{id,label,summary,ruleRefs}]，严禁将其混入 sources。'
        : '方案或澄清已确认，请直接交可运行的完整业务稿（含 contract、labels、design），严禁再返回 decisions 问题卡。可在顶层附 0 到 2 项轻量可逆的 aiDefaults:[{id,label,summary,ruleRefs}]，严禁将其混入 sources。',
      planGuidance, previous && !thin && 'previous.contract 是基版。只改本轮涉及的部分。保留实体、字段、接口、来源、兼容旧数据及未变行为。',
      previous && !thin && changePreservationGuidance, revokeGuidance, chosenContractPrompt].filter(Boolean).join('\n')
      : interactive && !resume ? chosenContractPrompt + revokeGuidance + followUp : chosenContractPrompt + revokeGuidance;
  };
  const fullPrompt = buildFullPrompt({ includeClarification: !skipClarification });
  const tpContractGuidance = formatContractGuidance(guidancePack);
  const firstPrompt = (compact ? localTurnGuidance + revokeGuidance : fullPrompt + (tpContractGuidance ? `\n${tpContractGuidance}` : '')) + planNote;
  const continueDraft = '\n本阶段需要可执行稿或一项必须由用户决定的分歧。pendingTurn 是前次已提出的局部结果或安排，依据本轮原话保留有效部分。';
  // Expanded authoring sees the old editable artifact and its fixtures. The
  // compact request uses one set of compiled anchors in either authoring mode.
  function fullContext() {
    if (!previous) return {};
    const { contract, extern, labels, design } = previous;
    return thin ? { previous: compiler.editableDraft(previous), history: contract.sources.map(s => s.text) }
      : { previous: { contract, ...(extern && { extern }), ...(labels && { labels }), ...(design && { design }) } };
  }
  const context = compact ? { previous: localRuleContext(previous) } : fullContext();
  if (orchestration) {
    context.historyScope = historyScope && typeof historyScope === 'object'
      ? { workingVersion: previous ? 'available' : 'none', existingRecords: 'unknown', ...historyScope }
      : { workingVersion: previous ? 'available' : 'none', existingRecords: 'unknown' };
    context.capabilities = ['verify', 'render', 'inspectView', ...(previous && orchestration.preserve ? ['preserve'] : [])];
    const known = new Set(previous?.contract.sources.map(source => source.text));
    const historyEvidence = sources.filter(source => !known.has(source.text) || source.options || source.kind === 'question')
      .map(({ text, options, kind }) => ({ text, ...(kind === 'question' && { kind }), ...(options && { options }) }));
    if (historyEvidence.length) context.historyEvidence = historyEvidence;
    const blocks = styleContext(previous?.html);
    if (blocks) context.styleBlocks = blocks;
  } else if (previous && historyScope && typeof historyScope === 'object') {
    context.historyScope = { workingVersion: 'available', existingRecords: 'unknown', ...historyScope };
  }
  const data = { text, ...(Array.isArray(attachmentsContext) && attachmentsContext.length && { attachments: attachmentsContext }), ...context, ...(selection && { selection }), ...(revokeDefault?.id && { revokeDefault }) };
  const impactScope = computeImpactScope({ text, previous, selection, strategyDecision, strategyMeta, ledger });
  if (impactScope) data.impactScope = impactScope;

  const cold = (intake || designReview) && !previous && !selection && !resume;
  const deferAutoGrillToProductReview = cold && designReview && explicitThinkingMode === 'standard';
  const proceedConfirmed = isProceedConfirmation(text, { resume, answers, confirmProceed });

  // Clarification (grill-me) ALWAYS runs before Plan gate so ambiguous requirements
  // are resolved before proposing a plan or drafting rules.
  if (effectiveGrillMe && !deferAutoGrillToProductReview && !proceedConfirmed) {
    const grillResult = await runGrillMeGate({
      ask, dir, text, previous, selection, explicitThinkingMode, strategyDecision, strategyMeta, ledger,
    });
    if (grillResult) return grillResult;
  }
  // Autonomous plan gate (or explicit legacy plan mode): runs AFTER clarification is settled.
  if (effectivePlanGate && !deferAutoGrillToProductReview && !approvedPlan && !proceedConfirmed) {
    const proposed = await generatePlanProposal({
      ask, text, attachmentsContext, previous, selection, dir, reviewContext, onLedgerEvent, ledger, strategyDecision, ...(guidancePack && { guidancePack }),
    });
    return { ...proposed, strategyDecision };
  }
  // The host may persist a validated question card across separate HTTP requests.
  const analysisHandle = cold ? ledger?.begin({
    lane: 'lane-4-structural',
    agent: 'product-analyst',
    kind: 'analysis',
    strategyDecision: strategyMeta,
    edgeType: 'artifact',
    summary: designReview ? 'Analyzing initial request and reference practices.' : 'Analyzing initial user request.',
  }) : undefined;
  const reviewed = cold && designReview && !approvedPlan
    ? await reviewProduct({ ask, dir, text, reviewContext, coordination: Boolean(orchestration), trackCall, analysisHandle, effort: boostEffort, receive, checked })
    : undefined;
  const product = reviewed?.first ? undefined : reviewed;
  analysisHandle?.finish({
    status: product?.decisions?.length ? 'clarifying' : 'completed',
    lane: product?.decisions?.length ? 'lane-2-clarify' : 'lane-4-structural',
    edgeType: product?.decisions?.length ? 'ambiguity' : 'artifact',
    summary: product?.decisions?.length ? `Prepared ${product.decisions.length} clarification question(s).` : 'Completed initial product analysis.',
  });
  if (deferAutoGrillToProductReview && effectivePlanGate && !approvedPlan && !proceedConfirmed && product && !product.decisions.length) {
    const proposed = await generatePlanProposal({
      ask, text, attachmentsContext, previous, selection, dir, reviewContext, onLedgerEvent, ledger, strategyDecision, ...(guidancePack && { guidancePack }),
    });
    return { ...proposed, strategyDecision };
  }
  const firstExtraOpts = boostEffort ? { effort: boostEffort } : undefined;
  const directModularDelta = Boolean(
    previous?.contract
    && !thin
    && !resume
    && !revokeDefault?.id
    && !strategyDecision.signals.isQuestionLike
    && !strategyDecision.signals.isStyleLike
    && (previous.contract.entities?.length ?? 0) >= 2,
  );
  const proactiveLargeColdStart = Boolean(
    !previous
    && !thin
    && !product?.decisions?.length
    && shouldDecomposeColdStart({ text, previous, thin }),
  );
  let first = reviewed?.first ?? (resume || product || directModularDelta || proactiveLargeColdStart ? undefined : cold
    ? await receive(ask, 'intake', orchestration ? firstPrompt : intakePrompt, orchestration ? data : { text }, undefined, trackCall, firstExtraOpts)
    : await receive(ask, 'contract', firstPrompt, data, undefined, trackCall, firstExtraOpts));
  let route, patchCandidate, structuralRevision, expanded;
  if (orchestration && first && !first.truncation) {
    let value, turn;
    try {
      value = parseUnique(first.raw);
      turn = splitTurn(value);
    } catch { /* Keep the raw attempt for checked correction. */ }
    route = turn?.route;
    patchCandidate = Boolean(value && Object.hasOwn(value, 'ruleEdits'));
    structuralRevision = compact && patchCandidate && hasStructuralRuleEdits(value.ruleEdits, previous.contract);
    if (route && !Object.keys(turn.output).length) {
      const needsRules = route.plan?.tasks?.some(({ use }) => use === 'verify' || use === 'preserve');
      const independentView = isIndependentViewPlan(route);
      if ((route.view || independentView) && !needsRules) {
        if (!previous?.html) throw problem('UI_EDIT_BASE_REQUIRED');
        save(dir, 'request.json', { text, selection });
        return { presentationOnly: true, route, strategyDecision, ...(route.reply && { note: route.reply }), ...(ledger && { ledger }) };
      }
      if (route.reply && !route.plan) {
        save(dir, 'request.json', { text, selection });
        return { reply: route.reply, strategyDecision, ...(ledger && { ledger }) };
      }
      first = undefined;
      if (compact) {
        expanded = true;
        Object.assign(data, fullContext(), { pendingTurn: route });
        first = await receive(ask, 'contract', fullPrompt + continueDraft, data, undefined, trackCall);
        if (!first.truncation && isCard(first.raw)) {
          try { route = { ...route, ...splitTurn(parseUnique(first.raw)).route }; }
          catch { /* The normal question-card validator handles correction. */ }
        }
      } else {
        Object.assign(data, { pendingTurn: route });
      }
    }
  }
  let decisions = [], ready = false, reviewing = false;
  if (product) {
    data.brief = product.brief;
    if (product.evidence.length) data.evidence = product.evidence;
    decisions = product.decisions;
    ready = !decisions.length;
  } else if (cold && first && isIntake(first.raw)) {
    const initial = await checked({
      ask, dir, first, stage: 'question', data: { text }, parse: parseUnique,
      prompt: intakePrompt + '\n根据 failure 一次修正 previousOutput，返回完整的 brief 和 decisions。保留原问题意图，不代答、不删题。',
      check: value => readIntake(value, text),
    });
    const { brief, evidence } = initial;
    save(dir, 'intake.json', { brief, evidence, decisions: initial.decisions });
    decisions = await reviewIntake({ ask, dir, reviewReady, text, brief, decisions: initial.decisions });
    data.brief = brief;
    if (evidence.length) data.evidence = evidence;
    ready = !decisions.length;
    first = undefined;
  } else if (cold && first && !first.truncation && !isCard(first.raw)) {
    // A direct contract in an earlier recording still runs through all the normal
    // checks. The new intake can only forward exact excerpts, never a synthetic answer.
    let value;
    try { value = parseUnique(first.raw); } catch { /* the checked attempt below retains the raw diagnostic */ }
    if (value?.ready === true) {
      const quotes = intakeEvidence(text, value.evidence);
      if (quotes.length) data.evidence = quotes;
      const reviewContext = reviewReady?.(text);
      const reviewIds = reviewContext?.practices?.map(p => p.id) ?? [];
      save(dir, 'intake.json', { ready: true, evidence: quotes, ...(reviewContext && { review: reviewIds, ...(reviewContext.review && { reviewQuestion: reviewContext.review }) }) });
      first = undefined;
      if (reviewContext) {
        reviewing = true;
        // A practice may expose a missing decision. Never forward it to the
        // author or to independent verification as if the person had said it.
        const instruction = exploreIntakePrompt + '\n现在只复核 practices 或 review 指出的业务分歧。个人自用、可以重新开始、操作简单，均不能证明用户已选择一种会改变结果的规则。若适用且原话尚未决定，请只问这一件事。首项准确写出建议的条件、例外和结果。用户已说明做法、没有对应业务或不适用时返回 ready，不要代替用户作答。';
        const review = await receive(ask, 'advice', instruction, { text, ...reviewContext });
        let confirmed = false;
        try { confirmed = !review.truncation && !isCard(review.raw) && parseUnique(review.raw)?.ready === true; } catch { /* validate as a card below */ }
        if (!confirmed) first = review;
      }
      ready = !first;
    }
  }
  const intent = interactive && !expanded && conversationResult(first);
  if (intent) {
    save(dir, 'request.json', { text, selection });
    return { ...intent, strategyDecision, ...(ledger && { ledger }) };
  }
  if (resume) {
    decisions = checkCard(resume.decisions, text, true);
    if (!nonempty(resume.answer)) throw problem('ANSWER_REQUIRED');
    data.answer = resume.answer;
    if (!previous && !selection && nonempty(resume.brief)) data.brief = resume.brief;
  } else if (first && !approvedPlan && (isCard(first.raw) || reviewing)) {
    const card = await checked({
      ask, stage: 'question', prompt: questionRevisionPrompt, data, dir, first, parse: parseUnique,
      check: value => {
        const { output } = orchestration ? splitTurn(value) : { output: value };
        return { decisions: checkCard(output?.decisions, text) };
      },
    });
    decisions = card.decisions;
  }
  const guidance = data.brief ? { brief: data.brief } : {};
  const designRecord = product ? {
    productDraft: product.draft,
    ...(product.removed !== undefined && { removed: product.removed }),
    ...(product.understanding && { understanding: product.understanding }),
    ...(product.knowledge && { knowledge: product.knowledge }),
    ...(product.aiDefaults?.length && { aiDefaults: product.aiDefaults }),
  } : {};
  if (decisions.length && !resume) {
    save(dir, 'questions.json', decisions);
    if (!answer) return { decisions, ...guidance, ...designRecord, strategyDecision, ...(route?.reply && { note: route.reply }), ...(ledger && { ledger }) };
    data.answer = await answer(structuredClone(decisions));
    if (!nonempty(data.answer)) throw problem('ANSWER_REQUIRED');
    first = undefined;
  }
  if (decisions.length) {
    const legacyOptions = !data.brief && !(orchestration && resume?.replies);
    data.decisions = answeredQuestions(decisions, data.answer, resume?.replies, legacyOptions);
  }
  save(dir, 'request.json', { text, decisions, answer: data.answer, selection, ...guidance, ...(resume?.replies && { replies: resume.replies }) });

  const state = { route, submitted: undefined, refreshUi: false, authoredAiDefaults: [] };
  const check = createCandidateChecker({
    orchestration, interactive, thin, compiler, previous, structuralRevision,
    resume, text, data, conversation, dir, now, ledger, projectionBasis, state,
  });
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
    Object.assign(data, fullContext(), (!first || structuralRevision) && state.route ? { pendingTurn: state.route } : {});
  }
  const continuation = !orchestration ? '' : structuralRevision
    ? '\nprevious 已含完整起稿资料。previousOutput 的局部提案未应用。按 failure 和本轮原话直接提交完整可执行业务稿，保留有效的独立页面任务和未涉及的原规则。不要再提交局部补丁或只用计划索要资料。'
    : revisePatch ? '\n按诊断修正同一基版上的 ruleEdits，保留本轮仍有效的各项要求。'
      : continueDraft;
  const clarificationAnswered = Boolean(product || decisions.length || resume || approvedPlan);
  const effectiveFullPrompt = clarificationAnswered ? buildFullPrompt({ includeClarification: false }) : fullPrompt;
  const useModularDeltaPrompt = Boolean(
    previous?.contract
    && !thin
    && !revisePatch
    && (!compact || directModularDelta)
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
  const draftTpNote = (!compact || useModularDeltaPrompt) && !revisePatch && tpContractGuidance ? `\n${tpContractGuidance}` : '';
  const drafting = useModularDeltaPrompt
    ? [MODULAR_DELTA_PROMPT, sharedPlatformGuidance('contract'), tpContractGuidance, answered, planNote].filter(Boolean).join('\n')
    : (revisePatch ? localTurnGuidance + revokeGuidance : effectiveFullPrompt) +
      (ready ? '\n已完成首轮业务梳理。依据完整 text 交可运行的业务稿及同级 labels、design，保留所有约束。evidence 仅是原文摘录，不代表额外确认。' : answered + citation) + guidanceRules + draftTpNote + planNote + continuation;
  const draftLane = revisePatch ? 'lane-3-local-rule' : 'lane-4-structural';
  const draftHandle = ledger?.begin({
    lane: draftLane,
    agent: 'contract-author',
    kind: 'draft',
    summary: revisePatch ? 'Drafting local rule patch.' : proactiveLargeColdStart ? 'Decomposing large cold-start specification into subsystem waves.' : useModularDeltaPrompt ? 'Drafting modular contractDelta patch.' : 'Drafting full executable contract.',
  });
  const draftOpts = {
    ...(useModularDeltaPrompt && { responseFormat: 'json_object' }),
    ...(boostEffort && { effort: boostEffort }),
    ...(draftHandle && { onCallEnd: facts => draftHandle.addUsage?.(facts) }),
  };
  const contractMaxRetries = revisePatch
    ? 1
    : (boost || orchestration)
      ? Math.max(1, Math.min(3, Number.isFinite(Number(maxSelfHealRounds)) ? Number(maxSelfHealRounds) : 2))
      : 1;
  let checkedResult;
  if (proactiveLargeColdStart) {
    checkedResult = await compileLargeColdStart({
      ask, dir, text, data, now, workspace, ledger, materialize,
      answered, citation, planNote, receive, checked, trackCall, guidancePack,
    });
  } else try {
    checkedResult = await checked({
      ask, stage: 'contract', prompt: drafting, data: draftData, dir, first, parse: parseUnique, check, trackCall,
      maxRetries: contractMaxRetries, extraOptions: Object.keys(draftOpts).length ? draftOpts : undefined,
    });
  } catch (error) {
    const truncatedColdStart = !previous && !thin && (error.code === 'OUTPUT_TRUNCATED' || error.failure?.code === 'OUTPUT_TRUNCATED');
    if (truncatedColdStart) {
      draftHandle?.finish({ status: 'failed', summary: 'Single-shot cold start hit OUTPUT_TRUNCATED; escalating to staged subsystem wave compiler.' });
      ledger?.record({
        lane: 'lane-4-structural',
        agent: 'coordinator',
        kind: 'escalation',
        status: 'completed',
        edgeType: 'replan',
        replanInserted: true,
        summary: 'Single-shot contract truncated at 32K ceiling; auto-decomposing into subsystem waves.',
      });
      checkedResult = await compileLargeColdStart({
        ask, dir, text, data, now, workspace, ledger, materialize,
        answered, citation, planNote, receive, checked, trackCall, guidancePack,
      });
    } else if (orchestration && revisePatch && error.code === 'CONTRACT_INVALID' && error.failure?.code === 'RULE_EDIT_INVALID') {
      draftHandle?.finish({ status: 'failed', summary: `Local patch failed: ${error.failure.code}` });
      const escalated = await escalateLocalPatchDraft({
        ask, dir, text, data, fullContext, route: state.route, previous, error,
        effectiveFullPrompt, ready, answered, citation, guidanceRules, planNote,
        boostEffort, trackCall, check, guidance, designRecord, strategyDecision, strategyMeta, ledger,
      });
      if (escalated.earlyReturn) return escalated.earlyReturn;
      escalatedFrom = escalated.escalatedFrom;
      checkedResult = escalated.checkedResult;
    } else {
      draftHandle?.finish({ status: 'failed', summary: `Contract draft failed: ${error.code ?? 'CONTRACT_INVALID'}` });
      throw error;
    }
  }
  const { callId, ...result } = checkedResult;
  draftHandle?.finish({ status: 'completed', summary: 'Contract passed validation and self-test replay.' });
  const mergedDefaults = mergeAiDefaults(previous?.aiDefaults, [...(product?.aiDefaults ?? []), ...state.authoredAiDefaults], revokeDefault);
  const history = [...sources, { text }];
  if (decisions.length) {
    for (const { text, options, answer } of data.decisions) {
      history.push({ text, kind: 'question', ...(options && { options }) });
      if (answer) history.push({ text: answer });
    }
    // A single free-form answer to several questions has no reliable line boundaries.
    if (!data.decisions[0].answer) history.push({ text: data.answer });
  }
  const revise = (failure, send = ask, current) => reviseContractForAlignment({
    failure, send, current, result, state, orchestration, compact, thin, data, fullContext,
    effectiveFullPrompt, ready, answered, citation, guidanceRules, planNote, drafting, boostEffort, dir, check,
  });
  save(dir, 'contract.json', result.contract);
  save(dir, 'replay.json', result.report);
  if (callId) orchestration.acceptContract(callId);
  const reportedThinkingMode = explicitThinkingMode !== 'standard' ? explicitThinkingMode : (boost ? 'boost' : 'standard');
  return {
    ...result, decisions, ...guidance, ...designRecord, sources: history, revise,
    ...(state.refreshUi && { refreshUi: true }),
    ...(orchestration && Object.hasOwn(state.submitted ?? {}, 'ruleEdits') && !escalatedFrom && { localRuleEdit: true }),
    ...(escalatedFrom && { escalatedFrom }),
    ...(reportedThinkingMode !== 'standard' && { thinkingMode: reportedThinkingMode }),
    strategyDecision,
    ...(mergedDefaults.length && { aiDefaults: mergedDefaults }),
    ...(ledger && { ledger }),
    ...(state.route && { route: state.route }), ...(state.route?.reply && { note: state.route.reply }),
  };
}

// Studio and the interactive ladder start from a user turn. Direct compilation,
// archived contract diagnostics and upgrades keep their existing entry point.
export function generateTurn(options) {
  const mode = normalizeThinkingMode(options?.thinkingMode);
  if (mode === 'plan') return generatePlanProposal(options);
  return generateContract({ ...options, intake: true, thinkingMode: mode });
}

export async function generateContract(options) {
  const candidate = await generateCandidate(options);
  if (options.orchestration) return generateCoordinated(candidate, options);
  if (!candidate.contract || candidate.contract.gaps.length) return candidate;
  const { ask, dir, parallelUi } = options;
  const { decisions, sources, revise, attempts, brief, productDraft, removed, understanding, knowledge, ...initial } = candidate;
  const verify = send => verifyExpectations({
    ask: send, dir, candidate: initial, sources, previous: options.previous,
    orchestration: options.orchestration, revise: (failure, current) => revise(failure, send, current),
    guidancePack: options.guidancePack,
  });
  const render = ({ contract, labels, design, externDir }, target, send) =>
    generateUi({
      contract, labels, design, externDir, brief, dir: target, ask: send, inspect: parallelUi.inspect,
      previous: options.previous, uiRequested: options.uiRequested, request: options.request, approvedPlan: options.approvedPlan,
      native: Boolean(options.native), selectedTarget: options.selectedTarget || null, guidancePack: options.guidancePack,
    });

  let result, provisional;
  const provisionalDir = join(dir, 'ui-before-alignment');
  if (parallelUi) {
    mkdirSync(provisionalDir);
    const send = (stage, prompt, data, retry = 0) => ask(stage, prompt, data, retry, { parallel: true });
    const [verification, view] = await Promise.allSettled([verify(send), render(initial, provisionalDir, send)]);
    if (verification.status === 'rejected') throw verification.reason;
    result = verification.value;
    provisional = view;
  } else {
    result = await verify(ask);
  }

  const externDir = finalizeCandidate(dir, initial, result);
  const ready = {
    ...result, decisions, attempts, externDir, ...(brief && { brief }), ...(productDraft && { productDraft }),
    ...(removed !== undefined && { removed }), ...(understanding && { understanding }), ...(knowledge && { knowledge }),
    ...(initial.refreshUi && { refreshUi: true }),
  };
  if (!provisional || result.contract.gaps.length) return ready;

  // The candidate already contains normalized labels and design. The original
  // inspection still applies when only the authored self-tests were revised.
  const changed = changedPageBasis(initial, result);
  try {
    if (provisional.status === 'rejected' && (!changed || provisional.reason.code !== 'UI_INVALID' ||
      provisional.reason.failure?.code === 'UI_RECORD_PROJECTION')) throw provisional.reason;
    if (changed) return { ...ready, page: await render(ready, dir, ask) };

    return { ...ready, page: publishView(dir, provisionalDir, provisional.value) };
  } catch (error) {
    // Return a verified candidate for explicit page recovery. UI_INVALID stays
    // distinct from a model transport failure so the host can preserve its cause.
    if (!recoverableView(error)) throw error;
    return { ...ready, pageError: error };
  }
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
  const request = options.request ?? (previous && [options.text, options.resume?.answer].filter(Boolean).join('\n'));
  const { view } = route ?? {};
  const nativeMode = Boolean(options.native);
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
      approvedPlan: options.approvedPlan, native: nativeMode, selectedTarget: options.selectedTarget || null,
      inspectionParent: execution.id('render'), retainStyle: keepStyles ? retainedStyles : undefined, guidancePack: options.guidancePack,
    });

  if (initial.presentationOnly) {
    const preserve = ['rules', 'data'];
    const pageSpec = { ...previous, externDir: materialize(dir, previous.contract, previous.extern ?? {}) };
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
    if (result.status === 'fulfilled') return withTelemetry({ ...initial, page: result.value, runNodes: execution.nodeIds(['render']) });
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
  const renderEffort = boost ? 'low' : plan.renderEffort;
  const maxFixRounds = boost ? 2 : Math.min(2, Math.max(1, Number.isSafeInteger(options.maxFixRounds) ? options.maxFixRounds : 2));
  let totalPeerFixes = 0;
  const verification = {
    id: 'verify', stage: 'verify', artifact: 'comparison.json', writes: ['verification'],
    async run() {
      const send = execution.ask('verify', { parallel, effort: verifyEffort });
      const result = await verifyExpectations({
        ask: send, dir, candidate: initial, sources, previous, orchestration,
        ledger, lane, maxFixRounds, guidancePack: options.guidancePack, revise: (failure, current) => revise(failure, send, current),
      });
      totalPeerFixes += result.peerFixes ?? 0;
      checkCurrent?.();
      const { verification: proof } = result;
      if (!proof.aligned || proof.revisionError || proof.strictAligned === false || proof.denialDifferences?.length) {
        throw problem('UNVERIFIED_CHANGE', { candidate: result });
      }
      return result;
    },
  };
  const pageTask = (spec, target, { base, redraw, afterVerify, parallelCall = false, viewFailure } = {}) => {
    const input = viewInput(spec, { base, redraw });
    const stage = input.authoredHtml ? 'inspectView' : 'render';
    const dynamicUiEffort = stage === viewStage && renderEffort ? renderEffort : (stage === 'render' ? 'low' : undefined);
    return uiTask(stage, afterVerify ? ['verify'] : [], target, ({ verify }) => {
      checkCurrent?.();
      const checked = verify ? { ...verify.value, externDir: spec.externDir } : spec;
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
  if (preservation?.status === 'rejected') {
    const healed = await healPreservationRegression({
      preservation, ledger, lane, revise, totalPeerFixes, maxFixRounds,
      execution, checked: checkedCandidate, dir, initial, sources, previous, orchestration,
    });
    totalPeerFixes = healed.totalPeerFixes;
    if (healed.healed) {
      checkedCandidate = healed.checked;
      final = healed.final;
      preservation = healed.preservation;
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
  if (parallel && changedPageBasis(initial, checkedCandidate)) {
    replan('CONTRACT_REALIGNED');
    checkCurrent?.();
    const base = page.status === 'fulfilled'
      ? { ...initial, html: page.value.html, ...(page.value.presentation && { presentation: page.value.presentation }), ...(page.value.title && { title: page.value.title }) }
      : previous;
    ({ render: page } = await execution.run([pageTask(final, dir, { afterVerify: true, base, redraw: base === previous && page.reason?.attempts === 0 })]));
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
    const publishedPage = provisional ? publishView(dir, earlyDir, page.value) : page.value;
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
