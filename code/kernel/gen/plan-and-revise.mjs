import { isDeepStrictEqual } from 'node:util';
import { parseUnique } from '../parse-unique.mjs';
import { supplementPreservationExpectations, supplementPreservationOutcomes, verifyExpectations } from './expectation.mjs';
import { supplementOperationBridge } from './expectation-operation-bridge.mjs';
import { collectRoleGaps, hasCommandOutcome, reusableRoleCommands, reusableRoleReads, reviewRoleBatch, reviewRoleOperation } from './expectation-role-evidence.mjs';
import { projectRoleQuery } from './expectation-role-projection.mjs';
import { createCoordLedger } from './coord-ledger.mjs';
import { checkCard, isCard } from './product-intake.mjs';
import { assessTurnStrategy, grillMePrompt, normalizePlanProposal, planProposalPrompt } from './thinking-mode.mjs';
import { localRuleContext, splitTurn } from './route-turn.mjs';
import { checked, finalizeCandidate, nonempty, problem, receive, save } from './contract-helpers.mjs';
import { PLATFORM_INVARIANTS } from './platform-invariants.mjs';

export async function runGrillMeGate({ ask, dir, text, previous, selection, explicitThinkingMode, strategyDecision, strategyMeta, ledger }) {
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
  if (!grilled.decisions.length) return null;
  save(dir, 'questions.json', grilled.decisions);
  return {
    decisions: grilled.decisions,
    brief: grilled.brief,
    thinkingMode: explicitThinkingMode !== 'standard' ? explicitThinkingMode : 'grill-me',
    strategyDecision,
    ...(ledger && { ledger }),
  };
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

export async function escalateLocalPatchDraft({
  ask, dir, text, data, fullContext, route, previous, error,
  effectiveFullPrompt, ready, answered, citation, guidanceRules, planNote,
  boostEffort, trackCall, check, guidance, designRecord, strategyDecision, strategyMeta, ledger,
}) {
  const escalatedFrom = 'lane-3-local-rule';
  ledger?.record({
    lane: 'lane-4-structural',
    escalatedFrom,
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
    escalatedFrom,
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
      return {
        earlyReturn: {
          decisions: cardDecisions, ...guidance, ...designRecord,
          ...(cardRoute?.reply && { note: cardRoute.reply }),
          escalatedFrom, strategyDecision, ...(ledger && { ledger }),
        },
      };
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
    escHandle?.finish({ status: 'completed', summary: 'Escalated full contract passed validation and self-test replay.' });
    return {
      escalatedFrom,
      checkedResult: { ...escChecked, attempts: (error.attempts ?? 2) + (escChecked.attempts - (error.attempts ?? 2)) },
    };
  } catch (escErr) {
    escHandle?.finish({ status: 'failed', summary: `Escalated full contract failed: ${escErr.code ?? 'CONTRACT_INVALID'}` });
    throw escErr;
  }
}

export async function reviseContractForAlignment({
  failure, send, current, result, state, orchestration, compact, thin, data, fullContext,
  effectiveFullPrompt, ready, answered, citation, guidanceRules, planNote, drafting, boostEffort, dir, check,
}) {
  const active = current?.contract ? current : result;
  const isLatestResult = active === result;
  const isRoleReview = failure?.code === 'ROLE_CONTINUITY_REVIEW_REQUIRED' ||
    (failure?.code === 'BUSINESS_REGRESSION' && typeof failure?.diagnostic?.reason === 'string' &&
      failure.diagnostic.reason.startsWith('ROLE_CONTINUITY_'));
  const patch = isLatestResult && orchestration && Object.hasOwn(state.submitted ?? {}, 'ruleEdits');
  const expandedRevise = (patch || !isLatestResult) && compact;
  const reviseData = expandedRevise ? { ...data, ...fullContext() } : data;
  const reviseBasePrompt = expandedRevise
    ? effectiveFullPrompt + (ready ? '\n已完成首轮业务梳理。依据完整 text 交可运行的业务稿及同级 labels、design，保留所有约束。evidence 仅是原文摘录，不代表额外确认。' : answered + citation) + guidanceRules + planNote + '\nprevious 已含完整起稿资料。若局部 ruleEdits 无法解决独立验收分歧，可直接提交完整可执行业务稿，否则可继续提交修正后的 ruleEdits。'
    : drafting;
  const activePayload = !isRoleReview && (patch || (isLatestResult && thin))
    ? state.submitted
    : { contract: active.contract, extern: active.extern ?? {}, labels: active.labels, design: active.design,
      ...(active.roleContinuity && {roleContinuity:active.roleContinuity}) };
  const request = { ...reviseData, previousOutput: JSON.stringify(activePayload), failure };
  const disagreements = Array.isArray(failure?.disagreements) ? failure.disagreements : [];
  const ordering = disagreements.some(d => d.kind === 'order')
    ? '标记 order 的分歧仅列表顺序不同，行与值完全一致。保留用户明确要求的排序和旧版排序。新列表无排序要求时按默认编号升序返回，核对自测顺序，不要改动权限、值或过滤条件来消除顺序差异。' : '';
  const isRegression = failure?.code === 'BUSINESS_REGRESSION' || isRoleReview;
  const reviseHint = isRegression
    ? '\n本次改口后的独立复核或业务回归检查未通过。请依据 diagnostic 和原规则修复具体问题，保留本轮新需求、全部公开接口签名及未受影响的自测意图。'
    : '\n独立验收与试运行有分歧。只修正不符合原话的规则，保留全部公开接口签名及自测意图。同一对象有多个查询时先核对各自职责及合法读取路径。已有精确长度的合成输入时复用样例值，不重写长串，不从实测倒推预期。' + ordering;
  const roleHint = isRoleReview
    ? '\n主体关系的独立来源复核未对齐。对照原话和实际回答修正 roleContinuity；若只需修正关系、来源或例外，可只改这些元数据，不得将未知或作者猜测当作授权。' : '';
  const exactMismatch = disagreements.some(d =>
    (typeof d.command === 'string' || typeof d.query === 'string') &&
    Number.isSafeInteger(d.step) && d.step > 0 && Array.isArray(d.sources) && d.sources.length > 0);
  const allowSurgicalPatch = Boolean(orchestration && !thin && active?.contract && !isRegression &&
    ((active.contract.entities?.length ?? 0) >= 2 || exactMismatch));
  if (allowSurgicalPatch) {
    // The correction is relative to the candidate being verified, not the
    // previous adopted version or the original, already-applied ruleEdits.
    request.previous = { contract: active.contract, extern: active.extern ?? {},
      ...(active.labels && { labels: active.labels }),
      ...(active.design && { design: active.design }),
      ...(active.roleContinuity && { roleContinuity: active.roleContinuity }) };
    delete request.previousOutput;
  }
  const interfaceRejectedHint = failure?.interfaceRejected
    ? '\n严禁修改任何实体/角色/入参/查询投影签名，仅可改 guard/where/effects/invariants/scenarios 或核对原话后返回 {"ruleEdits":[],"reason":"<依据>"}。'
    : '';
  const surgicalPrompt = allowSurgicalPatch
    ? '你是 AISEP 契约定向对齐修订器。请对照用户原话 sources 与独立验收分歧 failure，检查 previous 中的当前契约（contract）是否违背原话。from 必须取当前契约的值。\n' +
      `【平台事实】${PLATFORM_INVARIANTS.hostActorAttributes.rule}\n` +
      '严禁修改实体结构、角色列表、命令输入签名或查询返回列（避免 INTERFACE_CHANGED）。\n' +
      '若当前契约的规则确有漏洞，只返回精简 JSON：{"ruleEdits":[{"at":["commands"|"queries"|"invariants"|"scenarios","<id>",...],"from":<原值>,"to":<新值>}]}。\n' +
      '若你逐行核算用户原话与场景前面步骤的数值/状态后，确认当前契约完全忠实于用户原话、而独立验收的预期存在算术或状态推演失误，请返回 {"ruleEdits":[],"reason":"<一句话说明算术或业务事实依据>"}，宿主将触发黑盒验收复核。' +
      (ordering ? `\n${ordering}` : '') +
      interfaceRejectedHint
    : reviseBasePrompt + reviseHint + roleHint + interfaceRejectedHint + (failure?.ledgerSummary ? `\n对照黑板反例 ${failure.ledgerSummary} 精准修正受影响规则。` : '');
  const fallbackReviseOpts = boostEffort ? { effort: boostEffort, responseFormat: 'json_object' } : { responseFormat: 'json_object' };
  let lastErr;
  let lastRaw;
  for (let retry = 0; retry <= (allowSurgicalPatch || orchestration ? 1 : 0); retry++) {
    const lastWasTruncated = lastErr?.code === 'OUTPUT_TRUNCATED' || lastErr?.diagnostic?.code === 'OUTPUT_TRUNCATED';
    const attemptReq = retry === 0
      ? request
      : { ...request,
          ...(!allowSurgicalPatch && !lastWasTruncated ? { previousOutput: lastRaw } : {}),
          failure: { ...failure, patchError: lastErr?.diagnostic ?? String(lastErr),
            ...(allowSurgicalPatch && !lastWasTruncated ? { previousPatch: lastRaw } : {}) } };
    const attemptOpts = allowSurgicalPatch
      ? {
          effort: 'low',
          lockEffort: retry === 0 || lastWasTruncated,
          responseFormat: 'json_object',
        }
      : fallbackReviseOpts;
    const response = await receive(send, 'contract', surgicalPrompt, attemptReq, retry + 1, undefined, attemptOpts);
    lastRaw = response.raw;
    try {
      if (response.truncation) throw response.truncation;
      const parsed = parseUnique(response.raw);
      // A role-only correction still goes through the ordinary complete
      // candidate checker and subsequent independent verification. Supply the
      // unchanged candidate explicitly rather than treating metadata as RDL.
      if (isRoleReview && !thin && Array.isArray(parsed?.roleContinuity) &&
          Object.keys(parsed).every(key => key === 'roleContinuity' || key === 'turn')) {
        return check({ contract: active.contract, extern: active.extern ?? {},
          ...(active.labels && { labels: active.labels }), ...(active.design && { design: active.design }),
          ...parsed }, 'alignment', active);
      }
      if (allowSurgicalPatch && Array.isArray(parsed?.ruleEdits) && parsed.ruleEdits.length === 0) {
        return { ...active, defended: true, defenseReason: typeof parsed.reason === 'string' ? parsed.reason : '' };
      }
      if (allowSurgicalPatch && Array.isArray(parsed?.ruleEdits)) {
        // The checker otherwise anchors a second patch to the adopted version
        // whenever the first draft was itself a patch. Restore state if the
        // synchronous checker rejects this attempt.
        const submitted = state.submitted;
        const authoredAiDefaults = state.authoredAiDefaults;
        try {
          state.submitted = undefined;
          return check(parsed, 'alignment', active);
        } catch (error) {
          state.submitted = submitted;
          state.authoredAiDefaults = authoredAiDefaults;
          throw error;
        }
      }
      return check(parsed, 'alignment', active);
    } catch (e) {
      if (e.syscall) throw e;
      lastErr = e;
    }
  }
  const error = lastErr?.code ?? 'CONTRACT_INVALID';
  save(dir, 'alignment-failure.json', { error, failure: lastErr?.diagnostic, previousOutput: lastRaw });
  return { error, ...(lastErr?.diagnostic && { diagnostic: lastErr.diagnostic }) };
}

export async function healPreservationRegression({
  preservation, ledger, lane, revise, totalPeerFixes, maxFixRounds,
  execution, checked: checkedCandidate, dir, initial, sources, previous, orchestration,
}) {
  // A verifier that throws cannot return its consumed correction count to the
  // caller. Carry it into this recovery attempt before checking the budget.
  if (Number.isSafeInteger(preservation.reason?.peerFixes) && preservation.reason.peerFixes > 0) {
    totalPeerFixes += preservation.reason.peerFixes;
  }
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
  // A noncomparable example is not an instruction to rewrite the contract.
  // For an existing successful read, try a bounded independent control and
  // replay it through the same preservation gate. Other cases remain blocked.
  if (preservation.reason?.code === 'BUSINESS_REGRESSION' &&
      ['OUTCOME_EVIDENCE_MISSING','INTERFACE_INPUT_UNVERIFIED'].includes(diag?.reason)) {
    const fail = (diagnostic, recovery) => {
      preservation.reason.diagnostic = { ...diagnostic, recovery };
      save(dir, 'preservation-failure.json', preservation.reason.diagnostic);
    };
    const comparable=gap=>gap?.reason==='OUTCOME_EVIDENCE_MISSING' ?
      gap.operation?.startsWith('queries.') && gap.expected?.status==='ok' && gap.actual?.status==='ok' &&
        Array.isArray(gap.roles) && gap.roles.length :
      gap?.reason==='INTERFACE_INPUT_UNVERIFIED' && gap.operation?.startsWith('commands.') &&
        gap.expected?.status==='ok' && gap.actual?.status==='denied' && Array.isArray(gap.missingFields) && gap.missingFields.length;
    if (!checkedCandidate?.contract || !previous?.contract || !Array.isArray(sources) || !comparable(diag)) {
      fail(diag,'COMPARABLE_CONTROL_UNAVAILABLE');
      return { healed:false, totalPeerFixes };
    }
    if (totalPeerFixes >= maxFixRounds) {
      fail(diag,'COMPARABLE_REVIEW_BUDGET_EXHAUSTED');
      return { healed:false, totalPeerFixes };
    }
    const handle=ledger.begin({lane,agent:'expectation-verifier',kind:'verify',refs:[`#${ce.seq}`,diag.rule],
      edgeType:'replan',summary:'Checking a comparable outcome without rewriting the contract.'});
    const nextPeerFixes=totalPeerFixes+1;
    let active=diag;
    try {
      const askVerifier=execution.ask('verify',{effort:'high'});
      let calls=0;
      const send=(...args)=>{
        if (calls>=2) throw Object.assign(new Error('OUTCOME_REVIEW_BUDGET_EXHAUSTED'),{code:'OUTCOME_REVIEW_BUDGET_EXHAUSTED'});
        calls++;
        return askVerifier(...args);
      };
      let reverified=checkedCandidate;
      const attempted=new Set();
      while (true) {
        const key=JSON.stringify([active.reason,active.rule,active.step]);
        if (attempted.has(key)) throw Object.assign(new Error('COMPARABLE_OUTCOME_CONFLICT'),{code:'COMPARABLE_OUTCOME_CONFLICT'});
        attempted.add(key);
        reverified=await (active.reason==='OUTCOME_EVIDENCE_MISSING' ? supplementPreservationOutcomes : supplementOperationBridge)
          ({ask:send,dir,candidate:reverified,previous,sources,gap:active});
        const proof=reverified.verification;
        if (!proof.aligned || proof.strictAligned===false || proof.denialDifferences?.length) {
          throw Object.assign(new Error('COMPARABLE_OUTCOME_CONFLICT'),{code:'COMPARABLE_OUTCOME_CONFLICT'});
        }
        let preserved;
        try { preserved=await orchestration.preserve(reverified); }
        catch (error) {
          if (error?.code!=='BUSINESS_REGRESSION' || !comparable(error.diagnostic) || calls>=2) throw error;
          active=error.diagnostic;
          continue;
        }
        const verified={...reverified,verification:preserved?.verification ?? reverified.verification};
        const final={...verified,externDir:finalizeCandidate(dir,initial,verified),preservation:preserved};
        handle.finish({status:'completed',summary:'Comparable independent outcomes and preserved scenarios passed replay.'});
        return {healed:true,totalPeerFixes:nextPeerFixes,checked:verified,final,
          preservation:{status:'fulfilled',value:preserved}};
      }
    } catch (error) {
      if (error?.code==='BUSINESS_REGRESSION') preservation.reason=error;
      fail(error?.code==='BUSINESS_REGRESSION' ? error.diagnostic : active,error?.code ?? 'OUTCOME_RECOVERY_FAILED');
      handle.finish({status:'failed',summary:`Comparable outcome remains unresolved: ${error?.code ?? 'RECOVERY_FAILED'}.`});
      return {healed:false,totalPeerFixes:nextPeerFixes};
    }
  }
  if (preservation.reason?.code === 'BUSINESS_REGRESSION' && diag?.reason === 'UNVERIFIED_ROLE') {
    const saveDiagnostic = diagnostic => {
      preservation.reason.diagnostic = diagnostic;
      save(dir, 'preservation-failure.json', diagnostic);
    };
    if (totalPeerFixes >= maxFixRounds) return { healed:false, totalPeerFixes };
    if (!Array.isArray(diag.roles) || !diag.roles.length) {
      saveDiagnostic({ ...diag, recovery:'ROLE_DETAILS_UNAVAILABLE' });
      return { healed:false, totalPeerFixes };
    }
    if (!Array.isArray(diag.sourceIds) || !diag.sourceIds.length) {
      saveDiagnostic({ ...diag, recovery:'CURRENT_SOURCE_UNAVAILABLE' });
      return { healed:false, totalPeerFixes };
    }
    const handle = ledger.begin({
      lane, agent:'expectation-verifier', kind:'verify', refs:[`#${ce.seq}`, diag.rule],
      edgeType:'replan', summary:'Checking missing role evidence without changing the contract.',
    });
    const nextPeerFixes = totalPeerFixes + 1;
    let roleChecked;
    try {
      const priorRoleReviews=checkedCandidate.verification.preservationRoleReviews ??
        (checkedCandidate.verification.preservationRoleReview ? [checkedCandidate.verification.preservationRoleReview] : []);
      const reviewed = (proof,review) => ({...proof,preservationRoleReview:review,
        ...(priorRoleReviews.length && {preservationRoleReviews:[...priorRoleReviews,review]})});
      const askVerifier = execution.ask('verify', { effort:'high' });
      const gaps = collectRoleGaps(previous, checkedCandidate, diag);
      const roleReviewRequestBudget = gaps.length > 1 ? 4 : 2;
      let requests = 0;
      // Count every underlying ask, including generate()'s one allowed format
      // retry. Single-gap recovery permits one supplemental probe and one
      // independent source review (a retry consumes the second slot). Multi-gap
      // batch recovery permits up to 4 bounded calls (probe, batch review,
      // focused follow-up, and optional projection review).
      const send = async (...args) => {
        if (requests >= roleReviewRequestBudget) {
          throw Object.assign(new Error('ROLE_REVIEW_BUDGET_EXHAUSTED'), { code:'ROLE_REVIEW_BUDGET_EXHAUSTED' });
        }
        requests++;
        return askVerifier(...args);
      };
      if (gaps.length > 1) {
        const reusable = {}, reusedSourceIds = {};
        for (const item of gaps) {
          const prior = item.rule.startsWith('commands.')
            ? reusableRoleCommands(previous, checkedCandidate, item) : reusableRoleReads(previous, checkedCandidate, item);
          reusable[item.rule] = prior;
          reusedSourceIds[item.rule] = Object.fromEntries(prior.map(entry => {
            const texts = entry.sources.map(id => previous.verification.sources.find(source => source.id === id)?.text).filter(Boolean);
            return [entry.role, sources.flatMap((source,i) => source.kind !== 'question' && texts.includes(source.text) ? [`s${i+1}`] : [])];
          }));
        }
        const batch = gaps.map(item=>({...item,reusedSourceIds:reusedSourceIds[item.rule]}));
        const reverified = await supplementPreservationExpectations({ask:send,dir,candidate:checkedCandidate,sources,
          gap:{...diag,batch}});
        const proof = reverified.verification;
        if (!proof.aligned || proof.strictAligned === false || proof.denialDifferences?.length) {
          const mismatch=proof.disagreements?.[0];
          saveDiagnostic({...diag,reason:'EXPECTATION_CONFLICT',...(mismatch && {scenario:mismatch.scenario,
            step:mismatch.step,expected:mismatch.expected,actual:mismatch.actual})});
          handle.finish({status:'failed',summary:'A supplemental role probe disagrees with the candidate.'});
          return {healed:false,totalPeerFixes:nextPeerFixes};
        }
        for (const item of gaps) {
          const scope=proof.preservationSupplements.findLast(entry=>entry.rule===item.rule && entry.roles.includes(item.role));
          const scoped={...proof,scenarios:proof.scenarios.filter(scene=>scope?.scenarios.includes(scene.id))};
          const positive=scoped.scenarios.some(scene=>proof.passedIds.includes(scene.id) && scene.steps.some(step=>
            (step.command ? `commands.${step.command}` : `queries.${step.query}`)===item.rule &&
            isDeepStrictEqual(step.actor?.roles,[item.role]) && step.expect?.status==='ok' &&
            (step.command || step.expect.rows?.length)));
          if (!positive || item.rule.startsWith('commands.') &&
              (!(reusable[item.rule] ?? []).length || !hasCommandOutcome(scoped,reverified,item,item.role))) {
            saveDiagnostic({...item,reason:'ROLE_EVIDENCE_REVIEW_REQUIRED',
              recovery:!positive ? 'ROLE_OUTCOME_UNVERIFIED' : !(reusable[item.rule] ?? []).length
                ? 'HISTORICAL_COMMAND_UNAVAILABLE' : 'COMMAND_OUTCOME_UNVERIFIED'});
            handle.finish({status:'blocked',summary:'An independent role outcome or its historical command is unavailable.'});
            return {healed:false,totalPeerFixes:nextPeerFixes};
          }
        }
        const migrationFacts=gaps.some(item=>item.rule.startsWith('queries.'))
          ? await orchestration.roleMigrationEvidence?.(reverified) : undefined;
        let sourceReview={method:'independent-batch-source-review',reusable,...await reviewRoleBatch({
          ask:send,candidate:reverified,previous,sources,gaps,reusable,reusedSourceIds,migrationFacts,refine:true})};
        orchestration.checkRoleMigrationEvidence?.();
        let reviewedCandidate=reverified, reviewedProof=proof;
        if (sourceReview.status==='unresolved' && sourceReview.field) {
          const proposal=await projectRoleQuery({candidate:reverified,previous,sources,sourceReview,ask:send,migrationFacts});
          orchestration.checkRoleMigrationEvidence?.();
          if (proposal.status==='proposed') {
            const nextFacts=await orchestration.roleMigrationEvidence?.(proposal.candidate);
            orchestration.checkRoleMigrationEvidence?.();
            const nextGaps=gaps.map(item=>item.rule===sourceReview.rule ? {...item,
              fields:proposal.candidate.contract.queries.find(query=>`queries.${query.id}`===item.rule).fields} : item);
            const checkedReview=await reviewRoleBatch({ask:async()=>JSON.stringify({reviews:proposal.reviews}),
              candidate:proposal.candidate,previous,sources,gaps:nextGaps,reusable,reusedSourceIds,migrationFacts:nextFacts});
            proposal.projection.originalSourceReview=structuredClone(sourceReview);
            proposal.projection.recheckedSourceReview=checkedReview;
            save(dir,'preservation-role-projection.json',proposal.projection);
            if (checkedReview.status==='supported') {
              reviewedCandidate=proposal.candidate; reviewedProof=proposal.candidate.verification;
              sourceReview={method:'independent-batch-source-review',reusable,...checkedReview,
                projection:proposal.projection};
            } else sourceReview={...sourceReview,projectionAttempt:{status:'unresolved',reason:checkedReview.reason}};
          } else {
            save(dir,'preservation-role-projection.json',proposal);
            sourceReview={...sourceReview,projectionAttempt:proposal};
          }
        }
        save(dir,'preservation-role-source-review.json',sourceReview);
        if (sourceReview.status!=='supported') {
          const supported=(sourceReview.outcomes ?? []).filter(item=>item.status==='supported');
          if (supported.length) {
            const priorCount=checkedCandidate.verification.preservationSupplements?.length ?? 0;
            const partialProof=reviewed({...proof,
              preservationSupplements:proof.preservationSupplements.map((entry,i)=>
                i<priorCount || supported.some(item=>item.rule===entry.rule && entry.roles.includes(item.role))
                  ? entry : {...entry,roles:[]})}, {...sourceReview,status:'partial'});
            const partial={...reverified,verification:partialProof};
            save(dir,'preservation-role-partial.json',{verification:partialProof,
              supported:supported.map(({rule,role})=>({rule,role}))});
            const item=gaps.find(gap=>gap.rule===sourceReview.rule) ?? diag;
            saveDiagnostic({...item,reason:sourceReview.status==='conflict' ? 'ROLE_EVIDENCE_CONFLICT' : 'ROLE_EVIDENCE_REVIEW_REQUIRED',
              recovery:sourceReview.reason,sourceReviewFile:'preservation-role-source-review.json',
              retainedRoleEvidenceFile:'preservation-role-partial.json'});
            handle.finish({status:'blocked',summary:'Reviewed operations were retained; another role scope remains unresolved.'});
            return {healed:false,totalPeerFixes:nextPeerFixes,checked:partial};
          }
          const item=gaps.find(gap=>gap.rule===sourceReview.rule) ?? diag;
          saveDiagnostic({...item,reason:sourceReview.status==='conflict' ? 'ROLE_EVIDENCE_CONFLICT' : 'ROLE_EVIDENCE_REVIEW_REQUIRED',
            recovery:sourceReview.reason,sourceReviewFile:'preservation-role-source-review.json'});
          handle.finish({status:'blocked',summary:'Independent source review did not establish every requested role scope.'});
          return {healed:false,totalPeerFixes:nextPeerFixes,checked:reverified};
        }
        roleChecked={...reviewedCandidate,verification:reviewed(reviewedProof,sourceReview)};
        const preserved=await orchestration.preserve(roleChecked);
        const verified={...roleChecked,verification:reviewed(preserved.verification,sourceReview)};
        const final={...verified,externDir:finalizeCandidate(dir,initial,verified),preservation:preserved};
        handle.finish({status:'completed',summary:'Independent role evidence and preserved scenarios passed re-verification.'});
        return {healed:true,totalPeerFixes:nextPeerFixes,checked:verified,final,
          preservation:{status:'fulfilled',value:preserved}};
      }
      const prior = diag.rule.startsWith('commands.')
        ? reusableRoleCommands(previous, checkedCandidate, diag) : reusableRoleReads(previous, checkedCandidate, diag);
      const reusedSourceIds = Object.fromEntries(prior.map(item => {
        const texts = item.sources.map(id => previous.verification.sources.find(source => source.id === id)?.text).filter(Boolean);
        return [item.role, sources.flatMap((source, i) =>
          source.kind !== 'question' && texts.includes(source.text) ? [`s${i + 1}`] : [])];
      }));
      const reverified = await supplementPreservationExpectations({
        ask:send, dir, candidate:checkedCandidate, sources, gap:{ ...diag, reusedSourceIds },
      });
      const proof = reverified.verification;
      if (!proof.aligned || proof.strictAligned === false || proof.denialDifferences?.length) {
        const mismatch = proof.disagreements?.find(item =>
          (item.query && `queries.${item.query}` === diag.rule || item.command && `commands.${item.command}` === diag.rule) &&
          item.actor?.roles?.some(role => diag.roles.includes(role))) ?? proof.disagreements?.[0];
        if (mismatch) {
          const role = mismatch.actor?.roles?.find(item => diag.roles.includes(item));
          saveDiagnostic({ ...diag,
            reason:mismatch.expected?.code === 'ROLE' && mismatch.actual?.status === 'ok'
              ? 'ROLE_EVIDENCE_CONFLICT' : 'EXPECTATION_CONFLICT',
            ...(role && { role }), scenario:mismatch.scenario, step:mismatch.step,
            expected:mismatch.expected, actual:mismatch.actual });
        } else if (proof.denialDifferences?.length) {
          const difference = proof.denialDifferences[0];
          saveDiagnostic({ ...diag, reason:'DENIAL_LAYER_CONFLICT',
            scenario:difference.scenario, step:difference.step, expected:difference.expected, actual:difference.actual });
        }
        handle.finish({ status:'failed', summary:'Independent role evidence conflicts with the candidate; no contract was rewritten.' });
        return { healed:false, totalPeerFixes:nextPeerFixes };
      }
      const isCommand = diag.rule.startsWith('commands.');
      // For commands, record the independent source review before checking the
      // rest of the graph: a separate missing role must not hide this evidence.
      let preserved;
      let deferredPreservation;
      if (!isCommand) {
        try { preserved = await orchestration.preserve(reverified); }
        catch (error) {
          // If this very role still lacks an observed positive, there is no
          // reason to spend the source-review request. A later gap is deferred
          // so that this operation can retain its reviewed evidence.
          if (error?.diagnostic?.reason === 'UNVERIFIED_ROLE' && error.diagnostic.rule === diag.rule) throw error;
          deferredPreservation = error;
        }
      }
      if (isCommand && (!prior.length || diag.roles.some(role => !hasCommandOutcome(proof, reverified, diag, role)))) {
        saveDiagnostic({ ...diag, reason:'ROLE_EVIDENCE_REVIEW_REQUIRED',
          recovery:!prior.length ? 'HISTORICAL_COMMAND_UNAVAILABLE' : 'COMMAND_OUTCOME_UNVERIFIED',
          evidenceFile:'preservation-role-evidence.json', comparisonFile:'preservation-comparison.json' });
        handle.finish({ status:'blocked', summary:'The old command or a new-role before-and-after observation is unavailable.' });
        return { healed:false, totalPeerFixes:nextPeerFixes, checked:reverified,
          ...(preserved && { preservation:{ status:'fulfilled', value:preserved } }) };
      }
      const reusable = isCommand ? reusableRoleCommands(previous, reverified, diag) : reusableRoleReads(previous, reverified, diag);
      // Even an unchanged old read does not prove that the latest user words
      // did not revoke it. Review those words without showing the prior query
      // or the supplemental expectations to the reviewer.
      const migrationFacts=!isCommand ? await orchestration.roleMigrationEvidence?.(reverified) : undefined;
      const sourceReview = { method:'independent-source-review',
        ...(reusable.length && (isCommand ? { reusedCommands:reusable } : { reusedReads:reusable })),
        ...await reviewRoleOperation({ask:send,candidate:reverified,previous,sources,gap:diag,reusable,reusedSourceIds,migrationFacts,refine:true}) };
      orchestration.checkRoleMigrationEvidence?.();
      save(dir, 'preservation-role-source-review.json', sourceReview);
      if (sourceReview.status !== 'supported') {
        saveDiagnostic({ ...diag,
          reason:sourceReview.status === 'conflict' ? 'ROLE_EVIDENCE_CONFLICT' : 'ROLE_EVIDENCE_REVIEW_REQUIRED',
          ...(sourceReview.role && { role:sourceReview.role }), ...(sourceReview.field && { field:sourceReview.field }),
          ...(sourceReview.reason && { recovery:sourceReview.reason }),
          evidenceFile:'preservation-role-evidence.json', comparisonFile:'preservation-comparison.json',
          sourceReviewFile:'preservation-role-source-review.json' });
        handle.finish({ status:'blocked', summary:'Role probes passed but independent source review did not establish the requested scope.' });
        return { healed:false, totalPeerFixes:nextPeerFixes, checked:reverified,
          ...(preserved && { preservation:{ status:'fulfilled', value:preserved } }) };
      }
      roleChecked = { ...reverified, verification:reviewed(proof,sourceReview) };
      if (deferredPreservation) throw deferredPreservation;
      preserved ??= await orchestration.preserve(roleChecked);
      const verified = { ...reverified, verification:reviewed(preserved?.verification ?? reverified.verification,sourceReview) };
      const final = { ...verified, externDir:finalizeCandidate(dir, initial, verified), preservation:preserved };
      handle.finish({ status:'completed', summary:'Independent role evidence and preserved scenarios passed re-verification.' });
      return { healed:true, totalPeerFixes:nextPeerFixes, checked:verified, final,
        preservation:{ status:'fulfilled', value:preserved } };
    } catch (error) {
      if (error?.code==='STALE_BASE' || error?.code==='REQUEST_STOPPED') throw error;
      if (error?.code === 'BUSINESS_REGRESSION') {
        preservation.reason = error;
        saveDiagnostic(error.diagnostic);
      } else saveDiagnostic({ ...diag, recovery:error?.code ?? 'ROLE_EVIDENCE_RECOVERY_FAILED' });
      handle.finish({ status:'failed', summary:`Role evidence remains unresolved: ${error?.code ?? 'RECOVERY_FAILED'}.` });
      return { healed:false, totalPeerFixes:nextPeerFixes, ...(roleChecked && { checked:roleChecked, roleEvidenceAdvanced:true }) };
    }
  }
  if (!['BUSINESS_REGRESSION','ROLE_CONTINUITY_REVIEW_REQUIRED'].includes(preservation.reason?.code) || !revise || totalPeerFixes >= maxFixRounds) {
    return { healed: false, totalPeerFixes };
  }
  const fixHandle = ledger.begin({
    lane,
    agent: 'contract-author',
    kind: 'peer-fix',
    refs: [`#${ce.seq}`, ...(diag?.rule ? [diag.rule] : [])],
    edgeType: 'replan',
    replanInserted: true,
    summary: 'Peer fix attempting to resolve preservation regression.',
  });
  let nextPeerFixes = totalPeerFixes + 1;
  try {
    const send = execution.ask('verify', { effort: 'high' });
    const fixed = await revise({
      code: 'BUSINESS_REGRESSION',
      diagnostic: diag,
      ledgerSeq: ce.seq,
      ledgerSummary: ledger.formatRefs([ce.seq]),
    }, send, checkedCandidate);
    const changed = !isDeepStrictEqual(fixed.contract, checkedCandidate.contract) ||
      !isDeepStrictEqual(fixed.extern ?? {},checkedCandidate.extern ?? {}) ||
      !isDeepStrictEqual(fixed.roleContinuity,checkedCandidate.roleContinuity);
    if (!fixed.error && changed) {
      const reverified = await verifyExpectations({
        ask: send, dir, candidate: fixed, sources, previous, orchestration,
        ledger, lane, maxFixRounds: 1, existingPlan: checkedCandidate.verification,
        revise: (f, cur) => {
          if (nextPeerFixes >= maxFixRounds) return {error:'PEER_FIX_BUDGET_EXHAUSTED'};
          nextPeerFixes++;
          return revise(f, send, cur ?? fixed);
        },
      });
      const proof = reverified.verification;
      if (proof.aligned && !proof.revisionError && proof.strictAligned !== false && !proof.denialDifferences?.length) {
        const preserved = await orchestration.preserve(reverified);
        const final = { ...reverified, externDir: finalizeCandidate(dir, initial, reverified), preservation: preserved };
        fixHandle.finish({ status: 'completed', summary: 'Peer fix resolved preservation regression and passed re-verification.' });
        return {
          healed: true,
          totalPeerFixes: nextPeerFixes,
          checked: reverified,
          final,
          preservation: { status: 'fulfilled', value: preserved },
        };
      }
      fixHandle.finish({ status: 'failed', summary: 'Peer fix failed expectation re-verification.' });
    } else {
      fixHandle.finish({ status: 'failed', summary: fixed.error ? `Peer fix rejected: ${fixed.error}` : 'Peer fix returned unchanged contract.' });
    }
  } catch (healErr) {
    if (healErr?.code === 'STALE_BASE' || healErr?.code === 'REQUEST_STOPPED') throw healErr;
    fixHandle.finish({ status: 'failed', summary: `Peer fix failed: ${healErr?.code ?? 'REGRESSION_UNRESOLVED'}` });
  }
  return { healed: false, totalPeerFixes: nextPeerFixes };
}
