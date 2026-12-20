import path from 'node:path';
import {newId, writeJsonAtomic} from '../../store.mjs';
import {canonicalHash} from '../identity.mjs';
import {createKnowledgeCatalog, expectRevision, readKnowledgeRecord, rejectKnowledge} from './catalog.mjs';
import {approvalChecks, compileExpense, evidenceDependency, EXPENSE_FACTS, MAX_AMOUNT, moduleChecks, paymentChecks, runTrial, trialState, trialView} from './expense.mjs';

import {activateExpenseReview, captureExpenseReview, cardSnapshots, cardStatus, expenseCardActions, expenseCardView, HANDOFF, interpretExpenseMessage, messageFingerprint, reviewCard, reviewEvent, snapshotCompiled} from './conversation.mjs';

const SCHEMA = 'aisep-knowledge-workbench/1';
const APPROVAL = 'approval-routing';
const PAYMENT = 'payment-readback';
const LOCAL_USER = 'local-project-user';
const AREAS = ['approval', 'payment'];
const initialPolicy = {threshold: 500, boundary: 'manager'};
const versionPin = ({id, version, hash}) => ({id, version, hash});
const fileFor = projectDir => path.join(projectDir, 'dsl', 'knowledge-workbench.json');
const revisionRequired = (message, code = 'KNOWLEDGE_NOT_READY') => rejectKnowledge(409, code, message);

function initialRecord(pins) {
  return {schema: SCHEMA, revision: 0, specRevision: 1, pins, facts: EXPENSE_FACTS, policy: initialPolicy,
    trial: trialState(initialPolicy.threshold), decisions: [], evidence: {approval: null, payment: null}, baselines: [],
    candidate: null, ignored: [], migrations: []};
}

const currentDecision = record => record.decisions.at(-1) ?? null;
const compile = (record, policy = record.policy, pins = record.pins) =>
  compileExpense(policy, pins, record.facts);

function makeEvidence(area, compiled, pins, cases) {
  if (!cases.every(item => item.passed)) revisionRequired('当前行为未通过独立场景检查。', 'KNOWLEDGE_CHECK_FAILED');
  const dependency = evidenceDependency(area, compiled, pins);
  return {id: canonicalHash({dependency, cases}), dependency, cases};
}

function liveEvidence(record, area, compiled) {
  const evidence = record.evidence[area];
  return evidence?.dependency === evidenceDependency(area, compiled, record.pins) ? evidence : null;
}

function approvalEvidence(record, compiled) {
  const {checks, observation} = approvalChecks(compiled, record.policy);
  record.evidence.approval = makeEvidence('approval', compiled, record.pins, checks);
  return observation;
}

function verifyPayment(record, compiled) {
  record.evidence.payment = makeEvidence('payment', compiled, record.pins, paymentChecks(compiled));
}

function adoptApproval(record, policy, submission, reason) {
  const prior = currentDecision(record);
  const id = `D-${String(record.decisions.length + 1).padStart(2, '0')}`;
  record.policy = {...policy, decisionId: id};
  record.specRevision += 1;
  const compiled = compile(record);
  const replay = approvalEvidence(record, compiled);
  const observation = submission?.result.assignee && submission.input.amount === replay.input.amount &&
    submission.result.assignee === replay.result.assignee ? submission : replay;
  record.decisions.push({id, policy: {threshold: policy.threshold, boundary: policy.boundary}, supersedes: prior?.id ?? null,
    by: LOCAL_USER, at: new Date().toISOString(), revision: record.specRevision, scope: 'expense.approval', reason,
    sources: record.pins[APPROVAL].sources.map(({id, hash}) => ({id, hash})), evidenceId: record.evidence.approval.id,
    observation: {...observation, specHash: observation.specHash ?? compiled.identity.specHash}});
}

function startCandidate(record, {pins = record.pins, policy = record.policy, release = null, kind}) {
  if (kind !== 'compatible') policy = {threshold: policy.threshold, boundary: policy.boundary};
  // The old pin and the working project policy stay the base of the comparison.
  const base = record.specRevision;
  const request = release ? versionPin(release) : null;
  const id = canonicalHash({base, sequence: record.revision, old: Object.values(record.pins).map(versionPin), request, policy, decision: currentDecision(record)?.id ?? null});
  let sampleAmount = policy.threshold;
  if (kind === 'adjust') {
    const managerStartsAt = item => item.threshold + (item.boundary === 'finance' ? 1 : 0);
    const firstDifference = Math.min(managerStartsAt(record.policy), managerStartsAt(policy));
    sampleAmount = Math.min(firstDifference, MAX_AMOUNT);
  }
  record.candidate = {id, base, request, policy, pins, kind,
    trials: kind === 'compatible' ? null : {left: trialState(sampleAmount), right: trialState(sampleAmount)}};
}

function changesApproval(record, release) {
  return release.id === APPROVAL && release.value !== record.pins[APPROVAL].value && release.value !== record.policy.boundary;
}

function previewMigration(record, release) {
  const pins = {...record.pins, [release.id]: release};
  const conflict = changesApproval(record, release);
  const policy = conflict ? {...record.policy, boundary: release.value} : record.policy;
  const kind = conflict ? 'conflict' : 'compatible';
  startCandidate(record, {pins, policy, release, kind});
}

function impactFor(record, candidate, baseCompiled, nextCompiled) {
  const reopen = [];
  const inheritEvidence = [];
  for (const area of AREAS) {
    const prior = evidenceDependency(area, baseCompiled, record.pins);
    const next = evidenceDependency(area, nextCompiled, candidate.pins);
    if (prior !== next || !liveEvidence(record, area, baseCompiled)) reopen.push(area);
    else inheritEvidence.push(area);
  }
  return {reopen, inheritEvidence, retainedDecisionId: currentDecision(record)?.id ?? null};
}

function serialize(record, catalog, compiled = record && compile(record)) {
  if (!record) return {initialized: false, revision: 0};
  const candidate = record.candidate;
  const evidence = Object.fromEntries(AREAS.map(area => [area, liveEvidence(record, area, compiled)]));
  const baselines = record.baselines.map(({rdl, evidence: frozenEvidence, pins, ...summary}) => ({...summary,
    pins: Object.fromEntries(Object.entries(pins).map(([id, release]) => [id, versionPin(release)])),
    evidenceIds: Object.fromEntries(AREAS.map(area => [area, frozenEvidence[area].id])),
  }));
  const last = baselines.at(-1);
  const accepted = last?.revision === record.specRevision && last.rdlIdentity.specHash === compiled.identity.specHash;
  const updatesFor = ignored => catalog.updates(record.pins, ignored).map(update => ({...update, conflict: changesApproval(record, update)}));
  const updates = updatesFor(record.ignored);
  const deferredUpdates = record.ignored.length ? updatesFor([]).filter(update => record.ignored.includes(update.pin.hash)) : [];
  return {initialized: true, revision: record.revision, specRevision: record.specRevision,
    policy: record.policy, pin: Object.fromEntries(Object.entries(record.pins).map(([id, release]) => [id, versionPin(release)])),
    receiptEnabled: compiled.receiptEnabled, trial: trialView(record.trial), decision: currentDecision(record), decisions: record.decisions,
    evidence, accepted, canAccept: Boolean(!accepted && currentDecision(record) && evidence.approval && evidence.payment),
    baselines, updates, deferredUpdates,
    candidate: candidate ? {
      id: candidate.id, kind: candidate.kind, request: candidate.request, policy: candidate.policy,
      impact: impactFor(record, candidate, compiled, compile(record, candidate.policy, candidate.pins)),
      trials: candidate.trials ? Object.fromEntries(Object.entries(candidate.trials).map(([side, value]) => [side, trialView(value)])) : null,
      observed: observedComparison(candidate),
    } : null};
}

function acceptSpecification(record, compiled) {
  if (!currentDecision(record) || AREAS.some(area => !liveEvidence(record, area, compiled))) {
    revisionRequired('确认审批规则并通过当前阶段的验收检查后，才能接受规格。');
  }
  const last = record.baselines.at(-1);
  if (last?.revision === record.specRevision && last.rdlIdentity.specHash === compiled.identity.specHash) {
    revisionRequired('当前修订已验收。');
  }
  const sourceIds = new Set(record.decisions.flatMap(item => item.sourceIds ?? []));
  record.baselines.push({version: record.baselines.length + 1, revision: record.specRevision, at: new Date().toISOString(), by: LOCAL_USER,
    policy: record.policy, decision: currentDecision(record), pins: record.pins, evidence: record.evidence,
    rdl: compiled.specification, rdlIdentity: compiled.identity,
    pending: HANDOFF, ...(sourceIds.size && {sources: record.review.events.filter(event => sourceIds.has(event.id)).map(event => event.payload)})});
}

function requireCandidate(record, id) {
  const candidate = record.candidate;
  if (!candidate || candidate.id !== id || candidate.base !== record.specRevision) {
    revisionRequired('候选已失效，请基于当前工作版重新预览。', 'KNOWLEDGE_CANDIDATE_STALE');
  }
  return candidate;
}

function observedComparison(candidate) {
  const right = candidate.trials?.right;
  return Boolean(right?.submission && right.submission.input.amount === right.sampleAmount);
}

function migrate(record, catalog, action, candidateId) {
  const candidate = requireCandidate(record, candidateId);
  if (action === 'keep-current') {
    if (candidate.request && !record.ignored.includes(candidate.request.hash)) record.ignored.push(candidate.request.hash);
    record.candidate = null;
    return;
  }
  if (candidate.request) catalog.resolveUpdate(candidate.request, record.pins);
  const userDecisionRequired = candidate.kind !== 'compatible';
  if (userDecisionRequired && action !== 'adopt-policy') revisionRequired('审批规则发生变化，需要试用并确认候选规则。');
  if (!userDecisionRequired && action !== 'apply-update') rejectKnowledge(400, 'KNOWLEDGE_ACTION_INVALID', '请采用兼容更新。');
  if (userDecisionRequired && !observedComparison(candidate)) revisionRequired('请先按对比金额提交右侧样例，查看候选审批结果。');
  const before = compile(record);
  const after = compile(record, candidate.policy, candidate.pins);
  const impact = impactFor(record, candidate, before, after);
  record.pins = candidate.pins;
  for (const area of impact.reopen) record.evidence[area] = null;
  if (userDecisionRequired) {
    adoptApproval(record, candidate.policy, candidate.trials.right.submission, '在双栏试用后采用候选审批规则');
    record.trial = candidate.trials.right;
  } else {
    record.specRevision += 1;
    record.trial = {...record.trial, outcome: null};
  }
  record.migrations.push({id: candidateId, revision: record.specRevision, request: candidate.request, impact});
  record.candidate = null;
}

function mutateTrial(record, body) {
  if (body.side === 'project') {
    record.trial = runTrial(record.trial, compile(record), body);
    return;
  }
  const candidate = record.candidate;
  if (!candidate?.trials || !['left', 'right'].includes(body.side) || candidate.id !== body.candidateId) {
    revisionRequired('请重新打开当前候选的双栏试用。', 'KNOWLEDGE_CANDIDATE_STALE');
  }
  const right = body.side === 'right';
  const compiled = right ? compile(record, candidate.policy, candidate.pins) : compile(record);
  candidate.trials[body.side] = runTrial(candidate.trials[body.side], compiled, body);
}

export function createKnowledgeWorkbench({dataRoot}) {
  const catalog = createKnowledgeCatalog({dataRoot, runChecks: moduleChecks});
  const load = projectDir => readKnowledgeRecord(fileFor(projectDir), SCHEMA);

  function initialize() {
    const record = initialRecord(catalog.seeds());
    verifyPayment(record, compile(record));
    return record;
  }

  function applyAction(record, body, {boundary = record.policy.boundary} = {}) {
    switch (body.action) {
      case 'trial': mutateTrial(record, body); break;
      case 'confirm-approval':
        if (currentDecision(record)) revisionRequired('已有审批决定，请从依据与调整预览修订。');
        adoptApproval(record, record.policy, record.trial.submission, '确认工作台中的试用规则');
        record.candidate = null;
        break;
      case 'accept-spec': acceptSpecification(record, compile(record)); break;
      case 'retest-approval': approvalEvidence(record, compile(record)); break;
      case 'retest-payment': verifyPayment(record, compile(record)); break;
      case 'preview-adjust': {
        if (!Number.isSafeInteger(body.threshold) || body.threshold < 1 || body.threshold > MAX_AMOUNT) {
          rejectKnowledge(400, 'TRIAL_AMOUNT_INVALID', '阈值须为 1 到 99,999,999 元的整数。');
        }
        if (body.threshold === record.policy.threshold && boundary === record.policy.boundary) {
          rejectKnowledge(400, 'KNOWLEDGE_POLICY_UNCHANGED', '当前配置已采用该审批规则。');
        }
        startCandidate(record, {policy: {threshold: body.threshold, boundary}, kind: 'adjust'});
        break;
      }
      case 'preview-update':
        if (!record.baselines.length) revisionRequired('接受首份阶段规格后，可以预览知识升级。');
        previewMigration(record, catalog.resolveUpdate(body.pin, record.pins));
        break;
      case 'apply-update':
      case 'adopt-policy':
      case 'keep-current': migrate(record, catalog, body.action, body.candidateId); break;
      default: rejectKnowledge(400, 'KNOWLEDGE_ACTION_UNKNOWN', '未知的工作台操作。');
    }
  }

  function capture(record, view, context) {
    captureExpenseReview(record, view, (policy, pins) => compile(record, policy, pins), context);
  }

  function commit(projectDir, record, context) {
    if (context?.advance !== false) record.revision += 1;
    const view = serialize(record, catalog);
    if (record.review) capture(record, view, context);
    writeJsonAtomic(fileFor(projectDir), record);
    return view;
  }

  function act(projectDir, body) {
    const existing = syncReview(projectDir);
    let record = existing?.record;
    if (record && ['apply-update', 'adopt-policy'].includes(body.action) &&
        record.migrations.some(migration => migration.id === body.candidateId)) return serialize(record, catalog);
    expectRevision(body.expectedRevision, record?.revision ?? 0);
    if (body.action === 'initialize') {
      if (record) return serialize(record, catalog);
      record = initialize();
    } else {
      if (!record) revisionRequired('请先初始化报销试用工作台。');
      applyAction(record, body);
    }
    return commit(projectDir, record, {action: body.action});
  }

  function syncReview(projectDir) {
    const record = load(projectDir);
    if (!record) return null;
    const compiled = compile(record);
    const pinned = record.review?.revisions[record.specRevision] ?? record.baselines.find(item => item.revision === record.specRevision);
    const changed = pinned && pinned.rdlIdentity.specHash !== compiled.identity.specHash;
    const count = record.review?.events.length ?? 0;
    activateExpenseReview(record);
    if (changed) {
      record.specRevision += 1;
      record.revision += 1;
      record.candidate = null;
      record.trial.outcome = null;
      for (const area of AREAS) if (!liveEvidence(record, area, compiled)) record.evidence[area] = null;
    }
    const view = serialize(record, catalog, compiled);
    capture(record, view, {action: changed ? 'runtime-change' : null});
    if (changed || record.review.events.length > count) writeJsonAtomic(fileFor(projectDir), record);
    return {record, view};
  }

  function staleCard(record) {
    revisionRequired(`此卡引用的操作已过期。当前工作版为 r${record.specRevision}，请查看历史或重新生成候选。`, 'KNOWLEDGE_CANDIDATE_STALE');
  }

  function defaultConfirmation(card) {
    if (card.kind === 'prototype') return 'confirm-approval';
    if (card.kind === 'specification') return 'accept-spec';
    if (card.kind === 'candidate') return card.kindOfChange === 'compatible' ? 'apply-update' : 'adopt-policy';
    return null;
  }

  // Both HTTP card clicks and clearly bound chat confirmations enter here.
  function reviewCommand(record, view, card, body, sourceId) {
    expectRevision(body.expectedSpecRevision, card.ref.specRevision);
    const {action} = body;
    const previous = record.review.resolutions[card.id];
    if (previous?.action === action) return {targetCardId: previous.targetCardId, duplicate: true};
    if (!expenseCardActions(record, view, card).includes(action)) {
      if (cardStatus(record, view, card) !== 'pending') staleCard(record);
      revisionRequired('该卡上没有可执行的此项操作，请检查当前规则和验收状态。');
    }
    expectRevision(body.expectedRevision, record.revision);
    if (action === 'adopt-policy' && !Object.values(record.candidate.trials).every(trial => trial.submission?.input.amount === trial.sampleAmount)) {
      revisionRequired('请先用指定金额分别提交左侧和右侧样例。');
    }
    const previousCandidate = record.candidate?.id;
    const previousDecision = currentDecision(record)?.id;
    if (action === 'recompute') {
      applyAction(record, {action: 'preview-adjust', threshold: card.policy.threshold}, {boundary: card.policy.boundary});
      record.candidate.sourceId = card.sourceId;
    } else {
      applyAction(record, {action, candidateId: card.ref.candidateId, pin: card.ref.pin});
    }
    const decision = currentDecision(record);
    if (decision && decision.id !== previousDecision) decision.sourceIds = [...new Set([card.sourceId, sourceId].filter(Boolean))];
    if (action === 'accept-spec' && sourceId) {
      const baseline = record.baselines.at(-1);
      baseline.acceptanceSourceId = sourceId;
      baseline.acceptanceSource = record.review.events.find(event => event.id === sourceId).payload;
    }
    let targetCardId = card.id;
    if (record.candidate && record.candidate.id !== previousCandidate) targetCardId = `candidate-${record.candidate.id}`;
    if (action === 'confirm-approval') targetCardId = `decision-${decision.id}`;
    if (action === 'accept-spec') targetCardId = `accepted-v${record.baselines.at(-1).version}`;
    if (!action.startsWith('retest-')) {
      record.review.resolutions[card.id] = {action, targetCardId, specRevision: record.specRevision, sourceId: sourceId ?? null};
    }
    return {targetCardId, duplicate: false};
  }

  function message(projectDir, input, saveAttachments) {
    const loaded = syncReview(projectDir);
    const starting = !loaded;
    const record = loaded?.record ?? initialize();
    if (input.messageId !== undefined && (typeof input.messageId !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(input.messageId))) {
      rejectKnowledge(400, 'KNOWLEDGE_MESSAGE_INVALID', '消息标识无效。');
    }
    const messageId = input.messageId ?? newId('msg');
    const sourceId = `source-${messageId}`;
    const fingerprint = messageFingerprint(input.text, input.knowledgeRef, input.images);
    activateExpenseReview(record);
    const previous = record.review.events.find(event => event.id === sourceId);
    if (previous) {
      if (previous.payload.sourceHash !== fingerprint) rejectKnowledge(409, 'KNOWLEDGE_MESSAGE_CONFLICT', '该消息已保存为另一份内容。');
      return {sourceId};
    }
    const view = loaded?.view ?? serialize(record, catalog);
    const ref = input.knowledgeRef;
    let card;
    if (ref !== undefined) {
      if (!ref || typeof ref.cardId !== 'string' || ref.cardId.length > 160 || Array.isArray(ref) ||
          Object.keys(ref).some(key => !['cardId', 'specRevision', 'objectId', 'side'].includes(key))) {
        rejectKnowledge(400, 'KNOWLEDGE_REFERENCE_INVALID', '请从对话卡或原型重新选择引用。');
      }
      card = reviewCard(record, ref.cardId);
      expectRevision(ref.specRevision, card.ref.specRevision);
      if (ref.objectId !== undefined || ref.side !== undefined) {
        const snapshots = cardSnapshots(record, card);
        const panel = Object.hasOwn(snapshots, ref.side ?? 'project') && snapshots[ref.side ?? 'project'];
        if (!panel || (ref.objectId !== undefined && !expenseCardView(record, view, card).panels[ref.side ?? 'project'].graph.nodes.some(node => node.id === ref.objectId))) {
          rejectKnowledge(400, 'KNOWLEDGE_REFERENCE_INVALID', '引用的控件或业务对象不在该修订中。');
        }
      }
    }
    reviewEvent(record.review, sourceId, 'user_message', {text: input.text, messageId, sourceId, sourceHash: fingerprint,
      attachments: saveAttachments(), ...(card && {knowledgeRef: ref})});
    const intent = starting ? null : interpretExpenseMessage(input.text, ref?.objectId);
    const command = intent?.confirmation && card ? intent.action ?? defaultConfirmation(card) : null;
    let advance = starting;
    if (command) {
      const receipt = reviewCommand(record, view, card, {action: command, expectedSpecRevision: ref.specRevision, expectedRevision: input.expectedRevision}, sourceId);
      advance = !receipt.duplicate;
    } else if (intent?.action === 'preview-adjust') {
      if (card && (card.ref.specRevision !== record.specRevision || (card.ref.candidateId && cardStatus(record, view, card) !== 'pending'))) staleCard(record);
      applyAction(record, intent, {boundary: intent.boundary});
      record.candidate.sourceId = sourceId;
      advance = true;
    } else if (!starting) {
      reviewEvent(record.review, `reply-${sourceId}`, 'assistant_message', {text: intent?.confirmation
        ? '请选择相应卡片上的确认操作，或在卡片上点「在对话里确认」后发送。'
        : '已记录这条反馈。可以针对报销审批提出明确的修改，例如「把审批阈值改成 700 元」。有行为变化时会生成候选供你试用。'});
    }
    commit(projectDir, record, {sourceId, action: intent?.action, advance});
    return {sourceId};
  }

  function card(projectDir, cardId, body) {
    const loaded = syncReview(projectDir);
    const target = reviewCard(loaded?.record, cardId);
    const {record, view} = loaded;
    if (body === undefined) return expenseCardView(record, view, target);
    if (body.action === 'trial') {
      expectRevision(body.expectedSpecRevision, target.ref.specRevision);
      const snapshots = cardSnapshots(record, target);
      if (!Object.hasOwn(snapshots, body.side)) rejectKnowledge(400, 'TRIAL_SIDE_INVALID', '找不到这个试用栏。');
      const {snapshot, instance} = snapshots[body.side];
      const live = !target.ref.version && target.ref.specRevision === record.specRevision &&
        (!target.ref.candidateId || (body.side !== 'project' && target.ref.candidateId === record.candidate?.id));
      if (!live) {
        const steps = body.operation === 'reset' ? [] : body.steps ?? [];
        if (!Array.isArray(steps) || steps.length >= 32 || steps.some(step => !step || typeof step !== 'object')) {
          rejectKnowledge(400, 'TRIAL_REPLAY_INVALID', '回放步骤无效或已达 32 步，请重置试用。');
        }
        const compiled = snapshotCompiled(snapshot);
        const operations = [...steps, {operation: body.operation, role: body.role, amount: body.amount}];
        const trial = operations.reduce((before, step) => runTrial(before, compiled, step), instance ?? trialState(snapshot.policy.threshold));
        return expenseCardView(record, view, target, {side: body.side, trial, steps: operations});
      }
      expectRevision(body.expectedRevision, record.revision);
      applyAction(record, {...body, candidateId: target.ref.candidateId});
      return expenseCardView(record, commit(projectDir, record), target);
    }
    const {targetCardId, duplicate} = reviewCommand(record, view, target, body);
    const next = duplicate ? view : commit(projectDir, record, {action: body.action});
    return expenseCardView(record, next, reviewCard(record, targetCardId));
  }

  function conversation(projectDir) {
    const loaded = syncReview(projectDir);
    if (!loaded) return {active: false, events: []};
    const {record, view} = loaded;
    return {active: true, specRevision: view.specRevision, currentCardId: `prototype-r${view.specRevision}`,
      events: record.review.events, statuses: Object.fromEntries(record.review.events.filter(event => event.type === 'knowledge_card')
        .map(event => [event.id, cardStatus(record, view, event.payload)]))};
  }

  function baseline(projectDir, version) {
    const record = readKnowledgeRecord(fileFor(projectDir), SCHEMA);
    const accepted = record?.baselines.find(entry => String(entry.version) === version);
    if (!accepted) rejectKnowledge(404, 'KNOWLEDGE_BASELINE_NOT_FOUND', '找不到该已验收规格。');
    return accepted;
  }

  return {catalog, read: projectDir => syncReview(projectDir)?.view ?? {initialized: false, revision: 0}, act, baseline, message, card, conversation, initialized: projectDir => Boolean(load(projectDir))};
}
