import {buildRequirementDependencyIndex} from '../dependency-index.mjs';
import {canonicalHash} from '../identity.mjs';
import {rejectKnowledge} from './catalog.mjs';
import {trialState, trialView} from './expense.mjs';

export const EXPENSE_CHAT_RUN = 'r_knowledge_expense';
export const HANDOFF = ['真实组织权限、外部付款集成及生产环境持久化由下游验证。'];

// Route the first, explicit request for an expense tool into this bounded slice.
export function startsExpenseConversation(text) {
  return /^(?:(?:请|帮我|我想|我们想|想要|我需要|需要|做|创建|建|搭建|开发|实现|设计|一个|一套|支持|用于)\s*)*(?:(?:差旅|员工|费用)\s*)*报[销銷](?:\s*(?:工具|系统|流程|应用|原型|管理系统|审批)){0,3}(?:[。.!！\s]*$|[，,：:\n])/u.test(text) ||
    /^(?:(?:please|build|make|create|design|an?|employee|travel|expense)\s+)*reimbursement\s+(?:tool|app(?:lication)?|system|prototype|workflow)[.!\s]*$/i.test(text);
}

const confirmations = new Map([
  ['确认审批规则', 'confirm-approval'], ['采用右侧', 'adopt-policy'], ['采用候选规则', 'adopt-policy'],
  ['采用更新', 'apply-update'], ['应用更新', 'apply-update'], ['采用兼容更新', 'apply-update'],
  ['保留现行', 'keep-current'], ['验收规格', 'accept-spec'], ['接受阶段规格', 'accept-spec'],
]);

export function interpretExpenseMessage(text, objectId) {
  const phrase = text.trim().replace(/[。！.!]+$/, '');
  if (confirmations.has(phrase)) return {action: confirmations.get(phrase), confirmation: true};
  if (['确认', '采用'].includes(phrase)) return {confirmation: true};
  const routing = /^(?:请\s*)?低于\s*[¥￥]?\s*(\d{1,8})\s*元?(?:的报销单?)?\s*(?:改\s*)?(?:由|走)\s*财务(?:审批)?(?:[，,；;]\s*[¥￥]?\s*(\d{1,8})\s*元?\s*(?:及以上|以上)\s*(?:由|走)\s*主管(?:审批)?)?$/.exec(phrase);
  if (routing && (routing[2] === undefined || Number(routing[1]) === Number(routing[2]))) {
    return {action: 'preview-adjust', threshold: Number(routing[1]), ...(routing[2] && {boundary: 'manager'})};
  }
  const amount = /^(?:请\s*)?(?:把)?(?:报销)?审批(?:金额)?阈值\s*(?:改成|改为|改到|调整到|调整为|设为)\s*(?:¥|￥)?\s*(\d{1,8})\s*元?$/.exec(phrase) ||
    (['submit', 'submit.amount', 'expense.assignee'].includes(objectId) && /^(?:请\s*)?(?:改成|改为|改到|调整到|调整为|设为)\s*(?:¥|￥)?\s*(\d{1,8})\s*元?$/.exec(phrase));
  return amount ? {action: 'preview-adjust', threshold: Number(amount[1])} : null;
}

export function activateExpenseReview(record) {
  record.review ??= {events: [], revisions: {}, candidates: {}, resolutions: {}};
}

export function reviewEvent(review, id, type, payload) {
  const existing = review.events.find(event => event.id === id);
  if (existing) return existing.payload;
  review.events.push({id, type, payload: {...payload, knowledgeEventId: id, recordedAt: new Date().toISOString()}});
  return review.events.at(-1).payload;
}

function addCard(record, kind, key, ref, sourceId = null, fields = {}) {
  const id = `${kind}-${key}`;
  return reviewEvent(record.review, id, 'knowledge_card', {id, kind, ref, sourceId, ...fields});
}

export function captureExpenseReview(record, view, compile, {sourceId = null, action = null} = {}) {
  const review = record.review;
  const specRevision = record.specRevision;
  const ref = {specRevision};
  const previous = review.revisions[specRevision];
  const compiled = previous ? null : compile();
  review.revisions[specRevision] = {
    policy: record.policy, pins: record.pins, evidence: view.evidence, decision: view.decision, trial: record.trial,
    rdl: previous?.rdl ?? compiled.specification, rdlIdentity: previous?.rdlIdentity ?? compiled.identity,
  };
  addCard(record, 'prototype', `r${specRevision}`, ref, sourceId, {policy: view.policy, decisionId: view.decision?.id ?? null});
  if (view.candidate) {
    const {id, kind, request, policy} = view.candidate;
    const candidate = record.candidate;
    const previous = review.candidates[id];
    const compiled = previous ? null : compile(policy, candidate.pins);
    review.candidates[id] = {kind, request, policy, pins: candidate.pins, impact: view.candidate.impact,
      trials: candidate.trials && {...candidate.trials}, rdl: previous?.rdl ?? compiled.specification,
      rdlIdentity: previous?.rdlIdentity ?? compiled.identity};
    addCard(record, 'candidate', id, {...ref, candidateId: id}, candidate.sourceId ?? sourceId, {kindOfChange: kind, policy});
  }
  for (const decision of record.decisions) {
    // Older standalone decisions may only have a frozen baseline for their revision.
    const baseline = record.baselines.find(entry => entry.revision === decision.revision);
    if (review.revisions[decision.revision] || baseline) {
      addCard(record, 'decision', decision.id, {specRevision: decision.revision, ...(baseline && {version: baseline.version})},
        decision.sourceIds?.at(-1), {decisionId: decision.id, supersedes: decision.supersedes});
    }
  }
  for (const migration of record.migrations) {
    if (review.revisions[migration.revision]) {
      addCard(record, 'migration', migration.id, {specRevision: migration.revision}, sourceId,
        {impact: migration.impact, pin: migration.request});
    }
  }
  if (action?.startsWith('retest-')) {
    const area = action.slice('retest-'.length);
    reviewEvent(review, `checks-r${specRevision}-${area}-${view.evidence[area].id}`, 'assistant_message', {
      text: `${area === 'payment' ? '付款' : '审批'}场景检查已通过。`,
    });
  }
  if (action === 'runtime-change') {
    reviewEvent(review, `runtime-r${specRevision}`, 'assistant_message', {
      text: '报销执行环境已更新。项目决定已保留，请重新验证当前工作版的审批和付款场景。已验收规格仍可回看。',
    });
  }
  if (view.canAccept || view.accepted) addCard(record, 'specification', `r${specRevision}`, ref);
  for (const baseline of record.baselines) {
    addCard(record, 'accepted', `v${baseline.version}`, {specRevision: baseline.revision, version: baseline.version},
      baseline.acceptanceSourceId, {decisionId: baseline.decision.id});
  }
  if (view.baselines.length) {
    for (const update of view.updates) {
      addCard(record, 'update', `r${specRevision}-${update.pin.hash}`, {...ref, pin: update.pin}, null,
        {title: update.title, from: update.from, conflict: update.conflict});
    }
  }
}

export function reviewCard(record, cardId) {
  const card = record?.review?.events.find(event => event.id === cardId && event.type === 'knowledge_card')?.payload;
  if (!card) rejectKnowledge(404, 'KNOWLEDGE_CARD_NOT_FOUND', '找不到这张报销对话卡。');
  return card;
}

export function cardStatus(record, view, card) {
  if (record.review.resolutions[card.id] || ['accepted', 'decision', 'migration'].includes(card.kind)) return 'resolved';
  if (card.ref.specRevision !== record.specRevision) return 'stale';
  if (card.kind === 'candidate' && card.ref.candidateId !== record.candidate?.id) return 'stale';
  if (card.kind === 'update' && !view.updates.some(update => update.pin.hash === card.ref.pin.hash)) return 'stale';
  return card.kind === 'specification' && view.accepted ? 'resolved' : 'pending';
}

export function expenseCardActions(record, view, card) {
  const status = cardStatus(record, view, card);
  if (status === 'stale' && card.kind === 'candidate' && card.kindOfChange === 'adjust' &&
      (card.policy.threshold !== record.policy.threshold || card.policy.boundary !== record.policy.boundary)) return ['recompute'];
  if (status !== 'pending') return [];
  if (card.kind === 'prototype') {
    if (!view.decision) return ['confirm-approval'];
    return ['approval', 'payment'].filter(area => !view.evidence[area]).map(area => `retest-${area}`);
  }
  if (card.kind === 'specification' && view.canAccept) return ['accept-spec'];
  if (card.kind === 'candidate') {
    return [card.kindOfChange === 'compatible' ? 'apply-update' : 'adopt-policy', 'keep-current'];
  }
  return card.kind === 'update' ? ['preview-update'] : [];
}

export function snapshotCompiled(snapshot) {
  return {specification: snapshot.rdl, identity: snapshot.rdlIdentity,
    receiptEnabled: snapshot.rdl.queryModule.queries.some(query => query.id === 'payment.receipt'),
    receiptValue: snapshot.pins['payment-readback'].value};
}

function trialPanel(snapshot, specRevision, instance) {
  const {policy, decision = null, pins, evidence = null, rdl, rdlIdentity} = snapshot;
  const graph = buildRequirementDependencyIndex(rdl);
  const bindings = {submit: 'submit', amount: 'submit.amount', approve: 'approve', pay: 'pay',
    read: 'payment.status', status: 'expense.status', assignee: 'expense.assignee'};
  if (graph.nodes.some(node => node.id === 'payment.receipt')) bindings.receipt = 'payment.receipt';
  const clauses = Object.fromEntries(Object.values(pins).flatMap(pin => pin.sources.map(source => [source.id, source])));
  return {specRevision, policy, decision, evidence, rdl, rdlIdentity, graph, bindings, clauses,
    pins: Object.fromEntries(Object.entries(pins).map(([id, {version, hash}]) => [id, {version, hash}])),
    trial: trialView(instance ?? trialState(policy.threshold))};
}

export function cardSnapshots(record, card) {
  const {specRevision, version, candidateId} = card.ref;
  const snapshot = version ? record.baselines.find(item => item.version === version) : record.review.revisions[specRevision];
  if (!candidateId) return {project: {snapshot, instance: snapshot.trial}};
  const candidate = record.review.candidates[candidateId];
  return candidate.trials ? {left: {snapshot, instance: candidate.trials.left}, right: {snapshot: candidate, instance: candidate.trials.right}}
    : {project: {snapshot, instance: snapshot.trial}};
}

export function expenseCardView(record, view, card, replay = null) {
  const {specRevision, version, candidateId} = card.ref;
  const panels = Object.fromEntries(Object.entries(cardSnapshots(record, card)).map(([side, {snapshot, instance}]) => [side,
    trialPanel(snapshot, specRevision, replay?.side === side ? replay.trial : instance)]));
  const candidate = candidateId ? record.review.candidates[candidateId] : null;
  const availability = record.review.resolutions[card.id];
  const relatedSource = id => record.review.events.find(event => event.id === id && event.type === 'user_message')?.payload ?? null;
  return {card, status: cardStatus(record, view, card), revision: view.revision, workRevision: view.specRevision,
    currentCardId: `prototype-r${view.specRevision}`,
    specCardId: view.canAccept && specRevision === view.specRevision && !version && !candidateId ? `specification-r${specRevision}` : null,
    actions: expenseCardActions(record, view, card), panels,
    source: relatedSource(card.sourceId), impact: candidate?.impact ?? card.impact ?? null, release: candidate?.request ?? card.ref.pin ?? null,
    decisions: record.decisions.filter(item => item.revision <= specRevision).map(decision => ({...decision,
      sourcesInChat: (decision.sourceIds ?? []).map(relatedSource).filter(Boolean)})),
    baselines: view.baselines.map(({version, revision, at}) => ({version, revision, at, cardId: `accepted-v${version}`})),
    pending: (version ? record.baselines.find(item => item.version === version)?.pending : null) ?? HANDOFF,
    resolution: availability ?? null,
    sampleAmount: candidate?.trials?.right.sampleAmount ?? null,
    readyToAdopt: candidate?.trials ? Object.values(candidate.trials).every(trial => trial.submission?.input.amount === trial.sampleAmount) : false,
    ...(replay && {replay: {side: replay.side, steps: replay.steps}}),
  };
}

export function messageFingerprint(text, ref, images) {
  return canonicalHash({text, ref: ref ?? null, images: images ?? []});
}
