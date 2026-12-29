import { isDeepStrictEqual } from 'node:util';
import { parseUnique } from '../parse-unique.mjs';
import { verifyExpectations } from './expectation.mjs';
import { createCoordLedger } from './coord-ledger.mjs';
import { checkCard, isCard } from './product-intake.mjs';
import { assessTurnStrategy, grillMePrompt, normalizePlanProposal, planProposalPrompt } from './thinking-mode.mjs';
import { localRuleContext, splitTurn } from './route-turn.mjs';
import { checked, finalizeCandidate, nonempty, problem, receive, save } from './contract-helpers.mjs';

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
  const patch = isLatestResult && orchestration && Object.hasOwn(state.submitted ?? {}, 'ruleEdits');
  const expandedRevise = (patch || !isLatestResult) && compact;
  const reviseData = expandedRevise ? { ...data, ...fullContext() } : data;
  const reviseBasePrompt = expandedRevise
    ? effectiveFullPrompt + (ready ? '\n已完成首轮业务梳理。依据完整 text 交可运行的业务稿及同级 labels、design，保留所有约束。evidence 仅是原文摘录，不代表额外确认。' : answered + citation) + guidanceRules + planNote + '\nprevious 已含完整起稿资料。若局部 ruleEdits 无法解决独立验收分歧，可直接提交完整可执行业务稿，否则可继续提交修正后的 ruleEdits。'
    : drafting;
  const activePayload = patch || (isLatestResult && thin)
    ? state.submitted
    : { contract: active.contract, extern: active.extern ?? {}, labels: active.labels, design: active.design };
  const request = { ...reviseData, previousOutput: JSON.stringify(activePayload), failure };
  const disagreements = Array.isArray(failure?.disagreements) ? failure.disagreements : [];
  const ordering = disagreements.some(d => d.kind === 'order')
    ? '标记 order 的分歧仅列表顺序不同，行与值完全一致。保留用户明确要求的排序和旧版排序。新列表无排序要求时按默认编号升序返回，核对自测顺序，不要改动权限、值或过滤条件来消除顺序差异。' : '';
  const isRegression = failure?.code === 'BUSINESS_REGRESSION';
  const reviseHint = isRegression
    ? '\n本次改口后的业务回归检查未通过（BUSINESS_REGRESSION）。请依据 diagnostic 和原规则，仅修复破坏既有已确认行为或历史记录兼容性的规则，保留本轮新需求、全部公开接口签名及未受影响的自测意图。'
    : '\n独立验收与试运行有分歧。只修正不符合原话的规则，保留全部公开接口签名及自测意图。同一对象有多个查询时先核对各自职责及合法读取路径。已有精确长度的合成输入时复用样例值，不重写长串，不从实测倒推预期。' + ordering;
  const allowSurgicalPatch = Boolean(orchestration && !thin && active?.contract && (active.contract.entities?.length ?? 0) >= 2 && !isRegression);
  const interfaceRejectedHint = failure?.interfaceRejected
    ? '\n严禁修改任何实体/角色/入参/查询投影签名，仅可改 guard/where/effects/invariants/scenarios 或核对原话后返回 {"ruleEdits":[],"reason":"<依据>"}。'
    : '';
  const surgicalPrompt = allowSurgicalPatch
    ? '你是 AISEP 契约定向对齐修订器。请对照用户原话 sources 与独立验收分歧 failure，检查 previousOutput 中的当前契约（contract）是否违背原话。\n' +
      '严禁修改实体结构、角色列表、命令输入签名或查询返回列（避免 INTERFACE_CHANGED）。\n' +
      '若当前契约的规则确有漏洞，只返回精简 JSON：{"ruleEdits":[{"at":["commands"|"queries"|"invariants"|"scenarios","<id>",...],"from":<原值>,"to":<新值>}]}。\n' +
      '若你逐行核算用户原话与场景前面步骤的数值/状态后，确认当前契约完全忠实于用户原话、而独立验收的预期存在算术或状态推演失误，请返回 {"ruleEdits":[],"reason":"<一句话说明算术或业务事实依据>"}，宿主将触发黑盒验收复核。' +
      (ordering ? `\n${ordering}` : '') +
      interfaceRejectedHint
    : reviseBasePrompt + reviseHint + interfaceRejectedHint + (failure?.ledgerSummary ? `\n对照黑板反例 ${failure.ledgerSummary} 精准修正受影响规则。` : '');
  const fallbackReviseOpts = boostEffort ? { effort: boostEffort, responseFormat: 'json_object' } : { responseFormat: 'json_object' };
  let lastErr;
  let lastRaw;
  for (let retry = 0; retry <= (allowSurgicalPatch ? 1 : 0); retry++) {
    const lastWasTruncated = lastErr?.code === 'OUTPUT_TRUNCATED' || lastErr?.diagnostic?.code === 'OUTPUT_TRUNCATED';
    const attemptReq = retry === 0
      ? request
      : { ...request, ...(lastWasTruncated ? {} : { previousOutput: lastRaw }), failure: { ...failure, patchError: lastErr?.diagnostic ?? String(lastErr) } };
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
}

export async function healPreservationRegression({
  preservation, ledger, lane, revise, totalPeerFixes, maxFixRounds,
  execution, checked: checkedCandidate, dir, initial, sources, previous, orchestration,
}) {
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
  if (preservation.reason?.code !== 'BUSINESS_REGRESSION' || !revise || totalPeerFixes >= maxFixRounds) {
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
  const nextPeerFixes = totalPeerFixes + 1;
  try {
    const send = execution.ask('verify', { effort: 'high' });
    const fixed = await revise({
      code: 'BUSINESS_REGRESSION',
      diagnostic: diag,
      ledgerSeq: ce.seq,
      ledgerSummary: ledger.formatRefs([ce.seq]),
    }, send, checkedCandidate);
    if (!fixed.error && !isDeepStrictEqual(fixed.contract, checkedCandidate.contract)) {
      const reverified = await verifyExpectations({
        ask: send, dir, candidate: fixed, sources, previous, orchestration,
        ledger, lane, maxFixRounds: 1, existingPlan: checkedCandidate.verification,
        revise: (f, cur) => revise(f, send, cur ?? fixed),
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
    fixHandle.finish({ status: 'failed', summary: `Peer fix failed: ${healErr?.code ?? 'REGRESSION_UNRESOLVED'}` });
  }
  return { healed: false, totalPeerFixes: nextPeerFixes };
}
