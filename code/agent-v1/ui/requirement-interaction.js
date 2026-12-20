/* Controlled requirement exploration. Untrusted content uses DOM text only. */
import {el, clear, prettyJson, shortHash} from './dom.js';
import {api} from './api.js';

const array = value => Array.isArray(value) ? value : [];
const message = value => typeof value === 'string' ? value : value?.text || value?.description || value?.label || value?.title || prettyJson(value);
const policies = [['accepted-only', '仅客户已接受时转单'], ['accepted-or-pending', '客户已接受或待确认时转单']];
const routeLabels = {presentation: '展示文案', business: '客户接受政策', clarification: '待澄清问题', unsupported: '当前不支持'};
const policyLabel = value => policies.find(([id]) => id === value)?.[1] || value || '未设置';
const salesProfile = 'sales-recorded-reserve-release-v1';
const salesPolicyText = '销售 A 录入精确报价版本的接受事实；撤回后不可确认；确认创建锁定订单及关联出库。仓库按可用量占用，允许部分占用；仓库取消出库并释放占用后，主管才能取消无活动订单。';
const salesOperations = [
  ['accept', '记录接受事实', '模拟销售 A'], ['revoke', '撤回接受事实', '模拟销售 A'],
  ['confirm', '确认销售订单', '模拟销售 A'], ['cancel-quote', '取消报价', '模拟销售 A'],
  ['reserve', '占用可用库存', '模拟仓库'], ['release', '取消出库并释放占用', '模拟仓库'],
  ['cancel-order', '取消无活动订单', '模拟主管'],
];
const salesOperationLabel = (node, operation) => {
  const custom = node?.presentation?.operationLabels?.[operation];
  return typeof custom === 'string' && custom.trim() ? custom : salesOperations.find(([id]) => id === operation)?.[1] || operation;
};
const salesCommandLabels = {'quote.accept': '记录接受事实', 'quote.revoke': '撤回接受事实', 'sales.confirm': '确认订单', 'quote.cancel': '取消单据', 'inventory.reserve': '库存占用', 'inventory.cancel': '取消出库并释放占用'};
const salesStatusLabels = {sent: '已发送／未接受', accepted: '已接受', revoked: '已撤回', invalidated: '已失效', confirmed: '已确认', cancelled: '已取消', draft: '草稿', partial: '部分占用', ready: '全部占用', waiting: '等待占用', done: '已完成'};
const salesStatus = value => salesStatusLabels[value] || value || '未返回';
const salesProfileLabel = value => value === salesProfile ? '销售录入接受／仓库占用释放／主管取消' : policyLabel(value);
function salesQuantity(ticks, {quantityScale, uom} = {}) {
  if (!Number.isSafeInteger(quantityScale) || quantityScale <= 0) return '数量待核对（换算精度未知）';
  if (!Number.isSafeInteger(ticks)) return '数量待核对（原始数量无效）';
  const unit = typeof uom === 'string' && uom.trim() ? uom : '（单位未提供）';
  const negative = ticks < 0;
  let numerator = BigInt(ticks);
  if (negative) numerator = -numerator;
  let denominator = BigInt(quantityScale);
  let a = numerator; let b = denominator;
  while (b) { const remainder = a % b; a = b; b = remainder; }
  numerator /= a; denominator /= a;
  let factors = denominator;
  while (factors % 2n === 0n) factors /= 2n;
  while (factors % 5n === 0n) factors /= 5n;
  const sign = negative ? '-' : '';
  if (factors !== 1n) return `${sign}${numerator}/${denominator}${unit}`;
  let value = String(numerator / denominator);
  let remainder = numerator % denominator;
  if (remainder) {
    value += '.';
    while (remainder) {
      remainder *= 10n;
      value += String(remainder / denominator);
      remainder %= denominator;
    }
  }
  return `${sign}${value}${unit}`;
}
const freshOptionId = () => `interpretation.option.${globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`}`;
const styles = {width: '100%', boxSizing: 'border-box'};
const rebaseActions = new Set(['prepare-rebase', 'apply-rebase']);
const driftReadableAction = action => action === 'refresh' || rebaseActions.has(action) || action.startsWith('history-');
const rebaseKinds = {unchanged: '需求与来源相同', changed: '需求或来源已变化', added: '新增需求', removed: '移除需求'};
const rebaseDecisions = {retain: '保留当前澄清与确认', reset: '重新澄清，撤销当前确认', import: '导入为新需求', retire: '退出活动需求，保留历史'};
const commandReasons = {
  CUSTOMER_ACCEPTANCE_REQUIRED: '客户尚未接受报价',
  QUOTE_NOT_ACCESSIBLE: '当前销售无法访问此报价',
  QUOTE_ALREADY_CONVERTED: '此报价已转成订单',
  ALREADY_CONVERTED: '此报价已转成订单',
  REVISION_CONFLICT: '运行版本已变化，请刷新后重试',
  CONTRACT_STALE: '原型契约已变化，请生成新的原型',
  DATA_UNAVAILABLE: '当前缺少执行所需数据',
  INPUT_INVALID: '提交的操作参数无效',
  ACCEPTANCE_STALE: '接受事实已不匹配当前报价版本',
  ORDER_ACTIVITY_EXISTS: '订单仍有占用、发货或开票活动；请先处理活动',
  ORDER_CANCELLED: '订单已经取消',
  OUTBOUND_CANCELLED: '出库单已经取消',
};
function commandSummary(observation) {
  const response = observation?.response;
  if (!response) return '命令已返回，请查看服务端最近观察。';
  if (response.status === 'succeeded') return `转单成功 · 订单 ${response.result?.orderId || '未返回编号'} · 版本 ${response.revision ?? '未返回'}`;
  const reasons = [...array(response.reasons).map(item => item.reasonCode), ...array(response.diagnostics).map(item => item.code), response.errorCode].filter(Boolean);
  const explanation = [...new Set(reasons)].map(code => commandReasons[code] || code).join('；') || '请查看服务端最近观察';
  if (response.status === 'denied') return `未允许转单 · ${explanation}`;
  if (response.status === 'blocked') return `执行受阻 · ${explanation}`;
  if (response.status === 'failed') return `转单未完成 · ${explanation}`;
  return `命令结果 ${response.status || '未知'} · ${explanation}`;
}
function salesCommandSummary(observation) {
  const response = observation?.response;
  const commandId = observation?.commandId || response?.commandId;
  const command = commandId || '命令标识未返回';
  if (!response) return `命令已返回 · ${command} · 请查看服务端最近观察。`;
  const label = salesCommandLabels[commandId] || '业务操作';
  const revision = response.revision === undefined ? '' : ` · 版本 ${response.revision}`;
  if (response.status === 'succeeded') {
    const result = response.result || {};
    const record = result.order?.id || result.orderId || result.outbound?.id || result.outboundId || result.acceptance?.id || result.quote?.id || '';
    return `${label}成功 · ${command}${record ? ` · ${record}` : ''}${revision}`;
  }
  const reasons = [...array(response.reasons).map(item => item.reasonCode), ...array(response.diagnostics).map(item => item.code), response.errorCode].filter(Boolean);
  const explanation = [...new Set(reasons)].map(code => commandReasons[code] || code).join('；') || '请查看服务端最近观察';
  const outcome = {denied: '未允许', blocked: '执行受阻', failed: '执行未完成'}[response.status] || `命令结果 ${response.status || '未知'}`;
  return `${outcome} · ${label} · ${command} · ${explanation}${revision}`;
}

function section(title, ...children) {
  return el('section', {class: 'gate-card'}, el('h3', {text: title}), ...children);
}
function details(title, ...children) {
  return el('details', {}, el('summary', {text: title}), ...children);
}
function lines(values, empty = '尚未记录') {
  return array(values).length ? el('ul', {}, ...values.map(value => el('li', {text: message(value)}))) : el('p', {class: 'pane-sub', text: empty});
}
function statusText(value) {
  if (value === true || value === 'ready') return '可探索';
  if (value === false || value === 'blocked') return '受阻';
  return value || '未评估';
}
function sourceNodeId(source) { return source.nodeId || source.context?.nodeId || source.context?.requirementId; }
function sourceText(source) { return source.rawText || source.text || source.statement || message(source); }
function feedbackSources(state, node) {
  return array(state.sources).filter(source => source.kind === 'user_feedback' && (!sourceNodeId(source) || sourceNodeId(source) === node.id));
}
function proposalChange(proposal, node) {
  const change = proposal.change || {};
  const operationLabel = change.operationLabels && Object.entries(change.operationLabels)[0];
  if (proposal.status === 'applied' || proposal.applied === true) {
    if (proposal.route === 'presentation') return operationLabel ? `已应用 ${operationLabel[0]} 文案：${operationLabel[1]}` : `已应用文案：${change.convertLabel || ''}`;
    if (proposal.route === 'business') return `已应用探索政策：${policyLabel(change.policy)}；独立澄清确认状态见上方。`;
    if (proposal.route === 'clarification') return `已记录澄清问题：${message(change.question)}`;
  }
  if (proposal.route === 'presentation') return operationLabel ? `${operationLabel[0]} 操作按钮：${salesOperationLabel(node, operationLabel[0])} → ${operationLabel[1]}` : `转单按钮：${node.presentation?.convertLabel || '转为订单'} → ${change.convertLabel || ''}`;
  if (proposal.route === 'business') return `客户接受政策：${policyLabel(node.binding?.policy)} → ${policyLabel(change.policy)}；应用后需独立回答澄清问题确认。`;
  if (proposal.route === 'clarification') return `记录待澄清问题：${message(change.question)}`;
  return `保留不支持的解释：${message(change.description)}`;
}

/** Render in place; writes retain drafts and always use the current server revision. */
export function renderRequirementInteraction(container, {projectId, interaction, previews = [], rebase = null, refresh, toast} = {}) {
  let state = interaction || {initialized: false, revision: 0, sources: [], nodes: [], proposals: []};
  let previewList = array(previews);
  let rebaseState = rebase;
  let stateEpoch = 0;
  let selectedNodeId = array(state.nodes)[0]?.id || '';
  let selectedPreviewId = '';
  let busy = false;
  let errorText = '';
  let resultText = '';
  let exportResult = null;
  let exportIdentity = null;
  let developmentResult = null;
  const drafts = new Map();
  const salesDrafts = new Map();
  const acceptanceDrafts = new Map();
  const evidenceGenerations = new Map();
  const rebaseDrafts = new Map();
  const archives = new Map();
  const endpoint = `/api/projects/${encodeURIComponent(projectId)}/requirement-interaction`;
  let controls = [];

  function answerGeneration() { return state.interactionEpoch ?? state.sourceIrHash ?? 'initial'; }
  function isolateAnswerDrafts(draft, generation) {
    if (draft.answerGeneration === generation) return;
    for (const [questionId, answer] of Object.entries(draft.answers)) {
      if (answer.optionId || answer.text !== '') draft.previousAnswers.push({generation: draft.answerGeneration, questionId, optionId: answer.optionId, text: answer.text});
    }
    draft.answers = {};
    draft.answerGeneration = generation;
  }
  function draftFor(id) {
    if (!drafts.has(id)) drafts.set(id, {feedback: '', feedbackSourceId: '', route: 'presentation', presentationOperation: '', label: '', policy: 'accepted-only', question: '', description: '', reason: '', answers: {}, answerGeneration: answerGeneration(), previousAnswers: [], interpretations: {}, interpretationSelections: {}, feedbackResolutions: {}});
    return drafts.get(id);
  }
  function salesDraftKey(preview) { return JSON.stringify([preview.id, answerGeneration()]); }
  function salesDraftFor(preview) {
    const key = salesDraftKey(preview);
    if (!salesDrafts.has(key)) salesDrafts.set(key, {evidence: {}, reasons: {}, feedback: '', feedbackOperation: preview.lastObservation?.operation || 'accept', resultText: ''});
    return salesDrafts.get(key);
  }
  function acceptanceDraftKey(node) { return JSON.stringify([node.id, answerGeneration(), state.sourceIrHash, node.semanticHash, node.requirementsWorkflow?.plan || null, evidenceGenerations.get(node.id) || 0]); }
  function workflowContext(node) { return acceptanceDraftKey(node); }
  function draftMatchesPlan(node, draft) {
    try { return Boolean(node.requirementsWorkflow?.plan && JSON.stringify(JSON.parse(draft.planText)) === JSON.stringify(node.requirementsWorkflow.plan)); } catch {return false;}
  }
  function projectHasUnsavedPlans() {
    return array(state.nodes).some(node => {
      const draft = acceptanceDrafts.get(acceptanceDraftKey(node));
      return draft && (node.requirementsWorkflow?.plan ? !draftMatchesPlan(node, draft) : Boolean(draft.planText.trim()));
    });
  }
  function workflowWritable(node, identity) {
    const current = array(state.nodes).find(item => item.id === node.id);
    return !busy && state.sourceCurrent !== false && selectedNodeId === node.id && current && workflowContext(current) === identity;
  }
  function projectEvidenceIdentity(nodeId) {
    const nodes = array(state.nodes).filter(node => !nodeId || node.id === nodeId);
    return JSON.stringify([state.sourceCurrent !== false, answerGeneration(), state.sourceIrHash, nodes.map(node => {
      const workflow = node.requirementsWorkflow || {};
      return [node.id, node.semanticHash, node.presentationHash, workflow.plan || null, workflow.approval || null, workflow.coverageReview || null, workflow.run || null, workflow.gate || null];
    })]);
  }
  function acceptanceDraftFor(node) {
    const key = acceptanceDraftKey(node);
    if (!acceptanceDrafts.has(key)) {
      const workflow = node.requirementsWorkflow || {};
      acceptanceDrafts.set(key, {nodeId: node.id, generation: answerGeneration(), planText: workflow.plan ? prettyJson(workflow.plan) : '', reviewText: '', coverageReviewText: '', coverage: new Map()});
    }
    return acceptanceDrafts.get(key);
  }
  function salesPreviewWritable(preview, generation) {
    const current = previewList.find(item => item.id === preview.id);
    return !busy && state.sourceCurrent !== false && generation === answerGeneration()
      && selectedPreviewId === preview.id && selectedNodeId === preview.nodeId
      && current?.current === true && current.bindingKind === 'sales-inventory'
      && current.runtimeRevision === preview.runtimeRevision;
  }
  function notify(text, tone) { if (typeof toast === 'function') toast(text, tone); }
  function adopt(payload) {
    if (!payload || typeof payload !== 'object') return false;
    if (payload.interaction && Number.isFinite(payload.interaction.revision) && Number.isFinite(state.revision)
      && payload.interaction.revision < state.revision) return false;
    if (payload?.interaction) {
      for (const next of array(payload.interaction.nodes)) {
        const previous = array(state.nodes).find(node => node.id === next.id);
        if (!previous) continue;
        const invalidated = ['approval', 'coverageReview', 'run'].some(key => {
          const before = previous.requirementsWorkflow?.[key]; const after = next.requirementsWorkflow?.[key];
          return (before?.current === true && after?.current !== true)
            || (before?.pins && after?.pins && JSON.stringify(before.pins) !== JSON.stringify(after.pins));
        });
        if (invalidated) evidenceGenerations.set(next.id, (evidenceGenerations.get(next.id) || 0) + 1);
      }
      state = payload.interaction;
    }
    // A retained requirement also enters a new source epoch. Keep old intent
    // readable, but require a fresh answer instead of reusing an old selection.
    for (const draft of drafts.values()) isolateAnswerDrafts(draft, answerGeneration());
    if (Array.isArray(payload?.previews)) previewList = payload.previews;
    if (Object.hasOwn(payload, 'rebase')) rebaseState = payload.rebase;
    stateEpoch += 1;
    if (!array(state.nodes).some(node => node.id === selectedNodeId)) selectedNodeId = array(state.nodes)[0]?.id || '';
    // A handoff/export receipt is immutable. Retain it for inspection but mark
    // it stale as soon as its source, semantic, presentation or suite identity
    // no longer matches the current node.
    return true;
  }
  async function reload() {
    const payload = typeof refresh === 'function' ? await refresh() : await api.getRequirementInteraction(projectId);
    if (payload) adopt(payload);
    return payload;
  }
  function lock() {
    for (const control of controls) control.disabled = true;
    container.setAttribute('aria-busy', 'true');
  }
  async function perform(action, body = {}, onSuccess) {
    if (busy || (state.sourceCurrent === false && !rebaseActions.has(action))) return;
    const startedEpoch = stateEpoch;
    busy = true; errorText = ''; lock();
    try {
      const payload = await api.postJson(endpoint, {action, expectedRevision: state.revision, ...body});
      // A later source read can invalidate a candidate without changing the DSL
      // revision. An older operation response must not revive that candidate.
      const currentResponse = stateEpoch === startedEpoch || payload?.interaction?.revision > state.revision;
      if (currentResponse) adopt(payload);
      if (onSuccess && currentResponse) onSuccess(payload?.result, payload);
      if (action === 'command') resultText = commandSummary(payload?.result);
      else if (action !== 'export') resultText = '';
    } catch (error) {
      errorText = error?.message || '交互操作失败';
      if (error?.payload?.code) errorText += `（${error.payload.code}）`;
      try { await reload(); } catch (reloadError) { errorText += `；刷新失败：${reloadError?.message || '服务不可用'}`; }
      notify(errorText, 'danger');
    } finally {
      busy = false; render();
    }
  }
  function control(node) { controls.push(node); return node; }
  function button(action, label, handler, enabled = true, primary = false) {
    return control(el('button', {type: 'button', class: `btn small ${primary ? 'primary' : 'ghost'}`, disabled: busy || !enabled,
      'data-interaction-action': action, text: label, on: {click: handler}, ...(state.sourceCurrent === false && !driftReadableAction(action) ? {disabled: true} : {})}));
  }
  function field(name, label, value, onValue, {rows = 3, type = 'textarea', options = [], enabled = true} = {}) {
    const attrs = {'data-interaction-field': name, 'aria-label': label, disabled: busy || !enabled || (state.sourceCurrent === false && !['node', 'preview'].includes(name) && !name.startsWith('rebase-')), style: styles};
    let input;
    if (type === 'select') {
      input = el('select', attrs, ...options.map(([id, text]) => el('option', {value: id, selected: id === value, text})));
      input.value = value;
      input.addEventListener('change', () => onValue(input.value));
    } else {
      input = el(type === 'input' ? 'input' : 'textarea', {...attrs, rows, value});
      input.addEventListener('input', () => onValue(input.value));
    }
    control(input);
    return el('label', {style: {display: 'block', margin: '10px 0'}}, el('span', {text: label}), input);
  }

  function rebaseKey(candidate) {
    return JSON.stringify([candidate.id, candidate.candidateHash, candidate.oldSourceIrHash, candidate.newSourceIrHash]);
  }
  function rebaseDraftFor(candidate) {
    const key = rebaseKey(candidate);
    if (!rebaseDrafts.has(key)) rebaseDrafts.set(key, new Map());
    return rebaseDrafts.get(key);
  }
  function renderRebaseSnapshot(title, snapshot) {
    if (!snapshot) return details(title, el('p', {text: '此版本中无该活动需求。'}));
    const requirement = snapshot.requirement || {};
    return details(title,
      el('p', {text: `${requirement.id || ''} · ${requirement.title || ''}`}),
      requirement.statement ? el('p', {style: {whiteSpace: 'pre-wrap'}, text: requirement.statement}) : null,
      requirement.acceptance ? el('p', {text: `验收描述：${message(requirement.acceptance)}`}) : null,
      el('h4', {text: '规则'}), lines(requirement.rules),
      el('h4', {text: '来源原话'}), ...array(snapshot.sources).map(source => el('div', {},
        el('p', {text: typeof source.ref === 'string' ? source.ref : prettyJson(source.ref)}),
        el('blockquote', {style: {whiteSpace: 'pre-wrap'}, text: source.text || ''}))),
      details('完整来源需求', el('pre', {style: {whiteSpace: 'pre-wrap', overflowWrap: 'anywhere'}, text: prettyJson(requirement)})));
  }
  function renderRebase() {
    const candidate = state.rebaseCandidate;
    if (state.sourceCurrent !== false && !candidate) return null;
    const card = section('主需求来源变更审查',
      el('p', {text: '先生成来源对照候选，再逐项明确选择与理由。生成候选保留当前节点和答案；只有用户明确应用才发布新的探索版本。规则、需求原文或来源变化后，需要重新澄清，旧确认保留在历史。'}));
    if (state.sourceCurrent === false) {
      if (rebaseState?.blockedReason) card.appendChild(el('p', {role: 'alert', text: rebaseState.blockedReason}));
      card.appendChild(button('prepare-rebase', candidate ? '重新生成来源对照候选' : '生成来源对照候选', () => perform('prepare-rebase'), rebaseState?.baselineAvailable !== false, true));
    }
    if (!candidate) return card;
    const rows = array(candidate.rows);
    const current = candidate.current === true && candidate.preparedRevision === state.revision;
    const draft = rebaseDraftFor(candidate);
    const choices = () => rows.map(row => ({nodeId: row.nodeId, ...(draft.get(row.nodeId) || {decision: '', reason: ''})}));
    const valid = () => current && rows.every(row => {
      const value = draft.get(row.nodeId);
      return value && array(row.allowedDecisions).includes(value.decision) && Boolean(value.reason.trim());
    });
    const apply = button('apply-rebase', '明确应用全部审查决定', () => {
      if (!valid()) return;
      return perform('apply-rebase', {candidateId: candidate.id, candidateHash: candidate.candidateHash, decisions: choices()});
    }, valid(), true);
    const updateApply = () => {apply.disabled = busy || !valid();};
    card.appendChild(el('p', {role: 'status', text: `${candidate.id} · ${current ? '等待用户逐项审查' : '候选已过期，请重新生成；已有审查草稿保留供核对。'}`}));
    card.appendChild(details('来源与候选版本', el('p', {text: `原 DSL v${candidate.baseRevision} · 候选 DSL v${candidate.preparedRevision}`}),
      el('p', {style: {overflowWrap: 'anywhere'}, text: `原来源 ${candidate.oldSourceIrHash} → 新来源 ${candidate.newSourceIrHash}`}),
      el('p', {style: {overflowWrap: 'anywhere'}, text: `候选 ${candidate.candidateHash}`})));
    if(array(candidate.contextChanges?.fields).length) {
      card.appendChild(details('全局需求上下文变化',
        el('p',{text:`变化字段：${candidate.contextChanges.fields.join('、')}`}),
        el('h4',{text:'变更前上下文'}),el('pre',{style:{whiteSpace:'pre-wrap',overflowWrap:'anywhere'},text:prettyJson(candidate.contextChanges.before)}),
        el('h4',{text:'变更后上下文'}),el('pre',{style:{whiteSpace:'pre-wrap',overflowWrap:'anywhere'},text:prettyJson(candidate.contextChanges.after)})));
    }
    for (const row of rows) {
      if (!draft.has(row.nodeId)) draft.set(row.nodeId, {decision: '', reason: ''});
      const value = draft.get(row.nodeId);
      const entry = el('div', {class: 'gate-issue', 'data-interaction-rebase-row': row.nodeId},
        el('h4', {text: `${row.nodeId} · ${rebaseKinds[row.kind] || row.kind}`}),
        el('p', {text: `对照依据：${row.reason || '请核对旧新需求及来源。'}`}),
        array(row.changes).length ? el('p', {text: `变化字段：${row.changes.join('、')}`}) : null,
        el('p', {text: row.kind === 'unchanged' ? '可保留原澄清与确认，也可主动重新澄清。' : row.kind === 'added' ? '作为新需求导入，不继承其他编号的确认。' : row.kind === 'removed' ? '从活动需求退出；历史原话与确认仍可查询。' : '旧确认不迁移到新需求，重新澄清后才能再次确认。已有原型按来源版本失效。'}),
        renderRebaseSnapshot('变更前：需求与原话', row.before), renderRebaseSnapshot('变更后：需求与原话', row.after),
        field(`rebase-decision-${row.nodeId}`, `${row.nodeId} 审查决定`, value.decision, choice => {value.decision = choice; updateApply();},
          {type: 'select', options: [['', '请明确选择此项决定'], ...array(row.allowedDecisions).map(choice => [choice, rebaseDecisions[choice] || choice])], enabled: current}),
        field(`rebase-reason-${row.nodeId}`, `${row.nodeId} 决定理由：为何保留或撤销确认`, value.reason, reason => {value.reason = reason; updateApply();}, {enabled: current}));
      card.appendChild(entry);
    }
    card.appendChild(el('p', {class: 'pane-sub', text: '每项都需要主动选择并填写理由，包括只有一个可选决定的新增或移除项。'}));
    card.appendChild(apply);
    return card;
  }
  function renderHistory() {
    const history = array(state.rebaseHistory);
    if (!history.length) return null;
    const card = section('来源版本历史', el('p', {text: '查看历史原话与确认只读取对应存档，不恢复旧版本，也不改变当前政策。'}));
    for (const reference of history) {
      const key = JSON.stringify([reference.revision, reference.stateHash]);
      const archive = archives.get(key);
      card.appendChild(el('div', {class: 'gate-issue'},
        el('p', {text: `DSL v${reference.revision} → v${reference.appliedRevision} · ${reference.candidateId}`}),
        details('历史审查决定与来源', el('pre', {style: {whiteSpace: 'pre-wrap', overflowWrap: 'anywhere'}, text: prettyJson(reference)})),
        button(`history-${reference.revision}`, '查看历史原话与确认', async () => {
          if (busy) return; busy = true; lock(); errorText = '';
          try {
            const payload = await api.getRequirementInteraction(projectId, {archiveRevision: reference.revision, archiveStateHash: reference.stateHash});
            if (!payload?.archive?.state) throw new Error('历史记录未返回可审查的来源状态');
            archives.set(key, payload.archive);
          } catch (error) {errorText = error?.message || '读取历史失败';}
          finally {busy = false; render();}
        }),
        archive ? details(`历史 DSL v${reference.revision} 的原话、答案与确认（只读）`, el('pre', {'data-interaction-archive': String(reference.revision), style: {whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: '480px', overflow: 'auto'}, text: prettyJson(archive.state)})) : null));
    }
    return card;
  }

  function renderSources(node) {
    const refs = new Set(array(node.sourceRefs));
    const sources = array(state.sources).filter(source => refs.has(source.id) || sourceNodeId(source) === node.id);
    return details(`原始来源与用户记录（${sources.length}）`, ...sources.map(source => el('div', {class: 'gate-issue'},
      el('p', {text: `${source.id} · ${source.kind}`}), el('blockquote', {style: {whiteSpace: 'pre-wrap'}, text: sourceText(source)}),
      source.context ? details('捕获时的原型上下文', el('pre', {text: prettyJson(source.context)})) : null)));
  }
  function latestRawAnswer(node, question) {
    const answer = question.answer;
    if (question.status !== 'open' || answer?.optionId !== null) return null;
    const latest = array(state.sources).findLast(source => source.kind === 'user_answer' && source.nodeId === node.id && source.questionId === question.id);
    return latest?.id === answer.sourceId && latest.optionId === null && latest.text === answer.text ? latest : null;
  }
  function renderInterpretations(node, question, draft) {
    const raw = latestRawAnswer(node, question);
    const candidates = array(state.interpretations).filter(item => item.nodeId === node.id && item.questionId === question.id);
    if (!raw && !candidates.length) return null;
    const card = el('div', {'data-interaction-interpretations': question.id}, el('h4', {text: '原话解释与确认'}),
      el('p', {class: 'pane-sub', text: '提出解释只保存候选。请核对原话与选项，再单独点击“确认此解释”；一般问题只记录明确答案，不产生权限或执行规则。'}));
    if (raw) {
      const entry = draft.interpretations[raw.id] ||= {choices: Array.from({length: 4}, () => ({id: freshOptionId(), value: ''})), reason: ''};
      const registered = array(question.options).map(option => typeof option === 'string' ? {id: option, label: policyLabel(option)} : {id: option.id, label: option.label || option.text || option.id});
      const chosen = () => entry.choices.filter(choice => choice.value.trim()).map(choice => registered.length
        ? registered.find(option => option.id === choice.value)
        : {id: choice.id, label: choice.value.trim()});
      const valid = () => {
        const options = chosen();
        return Boolean(entry.reason.trim() && options.length && options.every(Boolean) && new Set(options.map(option => option.id)).size === options.length);
      };
      const submit = button(`propose-interpretation-${question.id}`, '提出待确认解释', () => perform('propose-interpretation', {
        nodeId: node.id, questionId: question.id, sourceId: raw.id, options: chosen(), reason: entry.reason,
      }), valid());
      const update = () => {submit.disabled = busy || state.sourceCurrent === false || !valid();};
      card.appendChild(el('p', {text: `待解释的原始回答 · ${raw.id}`}));
      card.appendChild(el('blockquote', {style: {whiteSpace: 'pre-wrap'}, text: raw.text}));
      card.appendChild(el('p', {class: 'pane-sub', text: registered.length ? '从原问题选项中明确选择 1–4 项作为候选，标签保持原义。' : '填写 1–4 个明确解释选项，留空的项不会提交。'}));
      entry.choices.forEach((choice, index) => card.appendChild(field(`interpretation-choice-${question.id}-${index + 1}`, `解释选项 ${index + 1}`, choice.value,
        value => {choice.value = value; update();}, registered.length ? {type: 'select', options: [['', '不添加此项'], ...registered.map(option => [option.id, option.label])]} : {type: 'input'})));
      card.appendChild(field(`interpretation-reason-${question.id}`, '解释理由：原话可能表示什么', entry.reason, value => {entry.reason = value; update();}));
      card.appendChild(submit);
    }
    for (const candidate of candidates) {
      const original = array(state.sources).find(source => source.id === candidate.sourceId);
      const latest = array(state.interpretations).findLast(item => item.sourceId === candidate.sourceId);
      const current = candidate.status === 'pending' && candidate.current !== false && raw?.id === candidate.sourceId
        && latest?.id === candidate.id && candidate.semanticHash === node.semanticHash;
      const options = array(candidate.options);
      const selected = draft.interpretationSelections[candidate.id] || '';
      const selectable = options.some(option => option.id === selected);
      card.appendChild(el('div', {class: 'gate-issue', 'data-interaction-interpretation': candidate.id},
        el('p', {text: `${candidate.id} · ${candidate.status === 'confirmed' ? '已确认的解释' : current ? '待用户确认' : '已过期，不能确认'}`}),
        el('p', {text: `原始回答 · ${candidate.sourceId}`}),
        el('blockquote', {style: {whiteSpace: 'pre-wrap'}, text: original?.text || '原始回答不可用'}),
        el('p', {text: `解释理由：${candidate.reason || ''}`}),
        lines(options.map(option => option.label)),
        candidate.confirmedAnswerSourceId ? el('p', {text: `确认答案记录 · ${candidate.confirmedAnswerSourceId}`}) : null,
        field(`interpretation-option-${candidate.id}`, '核对原话后选择一个明确解释', selected,
          value => {draft.interpretationSelections[candidate.id] = value; render();},
          {type: 'select', options: [['', '请选择要确认的解释'], ...options.map(option => [option.id, option.label])], enabled: current}),
        button(`confirm-interpretation-${candidate.id}`, '确认此解释', () => perform('confirm-interpretation', {interpretationId: candidate.id, optionId: draft.interpretationSelections[candidate.id]}), current && selectable)));
    }
    return card;
  }
  function renderQuestions(node, draft) {
    const sales = node.binding?.kind === 'sales-inventory';
    const card = section('澄清与探索假设',
      el('p', {text: node.binding ? `${sales ? `销售／库存固定政策 · ${salesProfileLabel(node.binding.profile)}` : `报价绑定 · ${policyLabel(node.binding.policy)}`} · ${node.binding.confirmed ? '已回答政策问题' : '政策未确认；当前仅为探索假设'}` : '此需求尚未连接可执行绑定，可先保留理解、来源和问题。'}),
      sales ? el('p', {text: `固定政策：${salesPolicyText} 政策确认和下面原型中的接受事实是独立记录。`}) : null,
      lines(array(node.assumptions).map(assumption => `${assumption.text} · ${assumption.confirmed ? '已确认' : '未确认'} · ${salesProfileLabel(assumption.profile || assumption.policy)}`), '当前无探索假设'),
      ...draft.previousAnswers.map(previous => el('details', {'data-interaction-answer-history': previous.questionId},
        el('summary', {text: '来源更新前未提交答案草稿（只读）'}),
        el('p', {text: `问题 ${previous.questionId} · 原来源 ${previous.generation}`}),
        previous.optionId ? el('p', {text: `原选择：${previous.optionId} · ${policyLabel(previous.optionId)}`}) : null,
        el('blockquote', {style: {whiteSpace: 'pre-wrap', overflowWrap: 'anywhere'}, text: previous.text}),
        el('p', {text: '这份草稿未提交，不是新来源的答案。请重新选择；若仍希望使用原话，请手动重新填写。'}))),
      ...array(node.questions).map(question => {
        const answerDraft = draft.answers[question.id] ||= {text: '', optionId: ''};
        const generation = answerGeneration();
        const answerCurrent = () => generation === answerGeneration() && selectedNodeId === node.id
          && array(state.nodes).some(item => item.id === node.id && array(item.questions).some(current => current.id === question.id));
        const options = array(question.options).map(option => typeof option === 'string' ? [option, policyLabel(option)] : [option.id, option.label || option.text || option.id]);
        if (question.id === 'customer-acceptance' && !options.length) options.push(...policies);
        const actions = el('div', {class: 'row-actions'});
        if (options.length) actions.appendChild(button(`answer-${question.id}`, '提交所选答案', () => answerCurrent() && perform('answer', {
          nodeId: node.id, questionId: question.id, optionId: answerDraft.optionId,
          text: answerDraft.text.trim() || options.find(([id]) => id === answerDraft.optionId)?.[1] || answerDraft.optionId,
        }, () => {answerDraft.text = ''; answerDraft.optionId = '';}), Boolean(answerDraft.optionId)));
        const submitText = button(`answer-text-${question.id}`, '提交其他原话（待解释）', () => answerCurrent() && perform('answer', {
          nodeId: node.id, questionId: question.id, text: answerDraft.text,
        }, () => {answerDraft.text = '';}), Boolean(answerDraft.text.trim()));
        actions.appendChild(submitText);
        const entry = el('div', {class: 'gate-issue'}, el('p', {text: `${question.id} · ${question.status || 'open'} · ${question.text || question.question || question.title || ''}`}),
          question.answer ? el('p', {text: `已记录答案：${question.answer.optionId ? policyLabel(question.answer.optionId) : '待解释原话'} · ${question.answer.text}`}) : null,
          options.length ? field(`answer-option-${question.id}`, '明确选择一个政策选项', answerDraft.optionId, value => {answerDraft.optionId = value; render();}, {type: 'select', options: [['', '请选择答案'], ...options]}) : null,
          field(`answer-text-${question.id}`, '答案原话或补充说明', answerDraft.text, value => {answerDraft.text = value; submitText.disabled = busy || state.sourceCurrent === false || !value.trim();}), actions,
          renderInterpretations(node, question, draft));
        return entry;
      }),
      el('p', {class: 'pane-sub', text: '选项答案可确认已注册政策；其他原话只记录为待解释，不会根据关键词自动改政策。'}));
    if (sales) card.setAttribute('data-sales-policy', node.binding.profile);
    return card;
  }
  function workflowPlan(workflow) { return workflow?.plan && typeof workflow.plan === 'object' ? workflow.plan : null; }
  function planSummary(plan) {
    if (!plan) return '尚未形成独立验收草稿。';
    return `标准 ${array(plan.criteria).length} 条 · 场景 ${array(plan.scenarios).length} 个 · fixture ${plan.fixture || '未返回'}`;
  }
  function renderAcceptancePlan(card, node, workflow, draft, context) {
    const plan = workflowPlan(workflow);
    card.appendChild(button('draft-acceptance', plan ? '重新形成待审查场景' : '形成待审查场景', () => {
      if (context.writable()) return perform('draft-acceptance', {nodeId: node.id});
    }, context.writable() && node.binding?.kind === 'sales-inventory', true));
    if (!plan) {
      card.appendChild(el('p', {class: 'pane-sub', text: '形成草稿只记录候选，不会批准或运行。仅当前已注册销售／库存绑定支持此独立验收。'}));
      return;
    }
    card.appendChild(el('p', {text: `当前计划：${planSummary(plan)} · ${workflow.approval?.current ? '审批当前' : workflow.approval ? '审批已过期' : '尚未批准'}`}));
    card.appendChild(el('h4', {text: '验收标准与独立期望'}));
    for (const criterion of array(plan.criteria)) card.appendChild(el('div', {class: 'gate-issue', 'data-interaction-acceptance-criterion': criterion.id},
      el('p', {text: `${criterion.id} · ${criterion.description || '未提供标准描述'}`}),
      el('p', {text: `来源 ${array(criterion.sourceRefs).join('、') || '未绑定'} · 条款 ${array(criterion.clauseIds).join('、') || '未绑定'} · 场景 ${array(criterion.scenarioIds).join('、') || '未绑定'}`})));
    for (const scenario of array(plan.scenarios)) {
      const row = el('div', {class: 'gate-issue', 'data-interaction-acceptance-spec': scenario.id},
        el('p', {text: `${scenario.id} · ${scenario.title || '未命名场景'} · 来源 ${array(scenario.sourceRefs).join('、') || '未绑定'}`}));
      const steps = details(`步骤与独立期望（${array(scenario.steps).length} 步）`);
      for (const step of array(scenario.steps)) {
        const role = salesOperations.find(([operation]) => operation === step.operation)?.[2] || '角色由服务端注册操作确定';
        steps.appendChild(el('p', {text: `步骤 ${step.id || ''} · ${role} · 操作 ${step.operation || '未注册'} · 输入 ${prettyJson(step.input)}`}));
        steps.appendChild(lines(array(step.expect).map(expect => `期望 ${expect.path} = ${prettyJson(expect.equals)}`), '未提供独立期望'));
      }
      row.appendChild(steps);
      card.appendChild(row);
    }
    card.appendChild(el('p', {class: 'pane-sub', text: '直接编辑精确 JSON；coverage 中引用的每个 criterion 必须在其 clauseIds 中显式包含对应条款 ID。保存后需要重新批准，编辑期望不会从观察结果反推。'}));
    const save = button('save-acceptance', '保存验收计划草稿', () => {
      if (!context.writable()) return;
      let parsed;
      try { parsed = JSON.parse(draft.planText); } catch { errorText = '验收计划必须是有效 JSON'; render(); return; }
      return perform('save-acceptance', {nodeId: node.id, plan: parsed});
    }, context.writable() && Boolean(draft.planText.trim()));
    const approveValid = () => context.writable() && context.savedPlan() && Boolean(draft.reviewText.trim());
    const approve = button('approve-acceptance', '确认此验收标准', () => {
      if (approveValid()) return perform('approve-acceptance', {nodeId: node.id, reviewText: draft.reviewText});
    }, approveValid(), true);
    context.validators.push(() => {save.disabled = !context.writable() || !draft.planText.trim(); approve.disabled = !approveValid();});
    card.appendChild(field('acceptance-plan', '直接审查或编辑完整验收计划 JSON（精确 DSL）', draft.planText, value => {draft.planText = value; context.update();}, {rows: 12}));
    card.appendChild(save);
    card.appendChild(field('acceptance-review', '批准时的逐项审查原话（必填）', draft.reviewText, value => {draft.reviewText = value; context.update();}));
    card.appendChild(approve);
    if (workflow.approval) card.appendChild(details('独立验收审批原话与服务端时间',
      el('p', {'data-interaction-acceptance-review': node.id, text: `${workflow.approval.current ? '当前审批' : '历史审批已过期'} · ${workflow.approval.reviewedAt || '时间未返回'}`}),
      el('blockquote', {style: {whiteSpace: 'pre-wrap'}, text: workflow.approval.reviewText || ''})));
  }
  function renderCoverage(card, node, workflow, draft, context) {
    const clauses = array(workflow?.clauses);
    if (!clauses.length) return;
    const existing = new Map(array(workflow.coverageReview?.current === true ? workflow.coverageReview.entries : []).map(entry => [entry.clauseId, entry]));
    const entries = [];
    card.appendChild(el('h4', {text: '逐条来源覆盖审查'}));
    card.appendChild(el('p', {class: 'pane-sub', text: '逐条选择 covered 或 gap，并填写明确 criterion IDs 和理由。标准自身的 clauseIds 必须包含本条款；先编辑计划并保存，再独立批准和提交覆盖审查。'}));
    const valid = () => context.writable() && context.savedPlan() && Boolean(draft.coverageReviewText.trim()) && entries.every(entry => {
      if (!['covered', 'gap'].includes(entry.status) || !entry.rationale.trim()) return false;
      if (entry.status === 'covered' && !entry.criterionIds.length) return false;
      return entry.criterionIds.every(id => array(workflow.plan?.criteria).some(criterion => criterion.id === id && array(criterion.clauseIds).includes(entry.clauseId)));
    });
    const submit = button('review-coverage', '提交覆盖审查', () => {
      if (!valid()) return;
      return perform('review-coverage', {nodeId: node.id, entries: entries.map(entry => ({clauseId: entry.clauseId, status: entry.status, criterionIds: [...entry.criterionIds], rationale: entry.rationale})), reviewText: draft.coverageReviewText});
    }, false, true);
    for (const clause of clauses) {
      if (!draft.coverage.has(clause.id)) draft.coverage.set(clause.id, existing.has(clause.id) ? structuredClone(existing.get(clause.id)) : {clauseId: clause.id, status: '', criterionIds: [], rationale: ''});
      const current = draft.coverage.get(clause.id);
      entries.push(current);
      const row = el('div', {class: 'gate-issue', 'data-interaction-trace-row': clause.id},
        el('p', {text: `${clause.id} · ${clause.statement || clause.text || '来源条款未返回'}`}),
        el('p', {text: `来源 ${array(clause.sourceRefs).join('、') || '未绑定'}`}));
      row.appendChild(field(`coverage-status-${clause.id}`, `${clause.id} 覆盖状态`, current.status, value => {current.status = value; context.update();}, {type: 'select', options: [['', '请明确选择覆盖状态'], ['covered', 'covered · 已覆盖'], ['gap', 'gap · 保留缺口']]}));
      row.appendChild(field(`coverage-criteria-${clause.id}`, `${clause.id} 明确的 criterion IDs（逗号分隔）`, array(current.criterionIds).join(', '), value => {current.criterionIds = value.split(',').map(item => item.trim()).filter(Boolean); context.update();}, {type: 'input'}));
      row.appendChild(field(`coverage-rationale-${clause.id}`, `${clause.id} 覆盖理由（必填）`, current.rationale, value => {current.rationale = value; context.update();}, {rows: 2}));
      card.appendChild(row);
    }
    context.validators.push(() => {submit.disabled = !valid();});
    card.appendChild(field('coverage-review', '覆盖审查原话（必填）', draft.coverageReviewText, value => {draft.coverageReviewText = value; context.update();}));
    card.appendChild(submit);
    if (workflow.coverageReview) {
      card.appendChild(el('p', {text: `${workflow.coverageReview.current ? '覆盖审查当前' : '覆盖审查已过期'} · ${workflow.coverageReview.reviewedAt || ''} · ${workflow.coverageReview.reviewText || ''}`}));
      if (!workflow.coverageReview.current) card.appendChild(details('历史覆盖映射与原始理由（只读）', el('pre', {style: {whiteSpace: 'pre-wrap', overflowWrap: 'anywhere'}, text: prettyJson(workflow.coverageReview.entries)})));
    }
  }
  function renderRequirementWorkflow(node) {
    const workflow = node.requirementsWorkflow || {};
    const assessment = state.requirementsAssessment || {};
    const draft = acceptanceDraftFor(node);
    const identity = workflowContext(node);
    const context = {validators: [], writable: () => workflowWritable(node, identity), savedPlan: () => draftMatchesPlan(node, draft)};
    context.update = () => {for (const validate of context.validators) validate();};
    const blockers = array(workflow.gate?.blockers);
    const card = section('需求验收场景与独立审查',
      el('p', {text: `可交接开发：${assessment.ready === true && workflow.gate?.ready === true ? '可交接' : '受阻'} · ${planSummary(workflow.plan)}`}),
      blockers.length ? lines(blockers, '当前没有交接阻断') : el('p', {class: 'pane-sub', text: '当前没有服务端返回的交接阻断。'}));
    card.setAttribute('data-interaction-requirements-workflow', node.id);
    card.appendChild(renderTraceability(node, workflow));
    renderAcceptancePlan(card, node, workflow, draft, context);
    renderCoverage(card, node, workflow, draft, context);
    if (workflow.run?.report) {
      const report = workflow.run.report;
      const result = el('div', {'data-interaction-acceptance-result': node.id, class: 'gate-issue'},
        el('p', {text: `最新独立验收：${workflow.run.current ? '当前' : '历史／已过期'} · ${report.passed === true ? '通过' : report.passed === false ? '失败' : '受阻'} · 共 ${report.total ?? array(report.scenarios).length} 个场景`}));
      for (const scenario of array(report.scenarios)) {
        const assertions = array(scenario.steps).flatMap(step => array(step.assertions));
        const scenarioResult = details(`${scenario.id || scenario.title || '场景'} · ${scenario.passed === true ? '通过' : scenario.passed === false ? '失败' : '受阻'} · ${array(scenario.steps).length} 步 · ${assertions.filter(assertion => assertion.passed).length}/${assertions.length} 断言通过`);
        for (const step of array(scenario.steps)) for (const assertion of array(step.assertions)) scenarioResult.appendChild(el('p', {text: `${step.id} · ${assertion.path} · 期望 ${prettyJson(assertion.expected)} · 实际 ${prettyJson(assertion.actual) ?? '缺少路径'} · ${assertion.passed ? '通过' : `失败${assertion.error ? `（${assertion.error}）` : ''}`}`}));
        result.appendChild(scenarioResult);
      }
      const reference = workflow.run.reference;
      if (reference) result.appendChild(el('p', {class: 'mono', style: {overflowWrap: 'anywhere'}, text: `验收报告 ${reference.artifactRef} · 内容哈希 ${reference.contentHash}`}));
      result.appendChild(details('报告精确 pins 与完整运行证据', el('pre', {style: {whiteSpace: 'pre-wrap', overflowWrap: 'anywhere'}, text: prettyJson(workflow.run)})));
      card.appendChild(result);
    }
    const runValid = () => context.writable() && context.savedPlan() && array(state.nodes).find(item => item.id === node.id)?.requirementsWorkflow?.approval?.current === true;
    const run = button('run-acceptance', '运行已审查验收', () => {if (runValid()) return perform('run-acceptance', {nodeId: node.id});}, runValid(), true);
    context.validators.push(() => {run.disabled = !runValid();});
    card.appendChild(run);
    const releaseIdentity = projectEvidenceIdentity();
    const releaseValid = () => context.writable() && context.savedPlan() && !projectHasUnsavedPlans()
      && releaseIdentity === projectEvidenceIdentity() && state.requirementsAssessment?.ready === true;
    const release = button('release-development', '生成开发交接包', () => {
      if (releaseValid()) return perform('release-development', {}, result => {developmentResult = {result, identity: projectEvidenceIdentity()};});
    }, releaseValid(), true);
    context.validators.push(() => {release.disabled = !releaseValid();});
    card.appendChild(release);
    const unsavedPlanNotice = el('p', {class: 'pane-sub', 'data-interaction-local-blocker': 'unsaved-plan'});
    context.validators.push(() => {unsavedPlanNotice.textContent = projectHasUnsavedPlans() ? '项目中存在尚未保存的验收计划草稿。请保存或恢复精确计划后再生成开发交接包。' : '';});
    card.appendChild(unsavedPlanNotice);
    if (array(assessment.blockers).length) card.appendChild(lines(assessment.blockers, '整个项目没有开发交接阻断'));
    if (developmentResult) {
      const published = developmentResult.result || {};
      const historical = developmentResult.identity !== projectEvidenceIdentity();
      card.appendChild(el('div', {'data-interaction-handoff': node.id, class: 'gate-issue'},
        el('p', {role: 'status', text: historical ? '历史开发交接包：项目来源、需求、展示或验收证据已变化。原包身份保留供核对。' : '已生成开发交接包：整个项目通过当前服务端门禁。'}),
        el('p', {class: 'mono', style: {overflowWrap: 'anywhere'}, text: `产物：${published.artifactRef || '引用未返回'} · 内容哈希：${published.contentHash || '未返回'}`}),
        details('查看完整开发交接包与精确 pins', el('pre', {style: {whiteSpace: 'pre-wrap', overflowWrap: 'anywhere'}, text: prettyJson(published.package || published)}))));
    }
    for (const [key, previous] of acceptanceDrafts) if (previous.nodeId === node.id && key !== acceptanceDraftKey(node) && (previous.reviewText || previous.coverageReviewText || previous.planText)) card.appendChild(details('旧来源或旧计划的未提交审查草稿（只读）',
      el('p', {text: `来源 epoch ${previous.generation}`}), el('blockquote', {text: previous.reviewText}), el('blockquote', {text: previous.coverageReviewText}),
      el('pre', {style: {whiteSpace: 'pre-wrap', overflowWrap: 'anywhere'}, text: previous.planText})));
    context.update();
    return card;
  }
  function renderTraceability(node, workflow) {
    const rows = array(workflow.traceability);
    const trace = details(`来源追溯与交接门禁（${rows.length}）`, ...rows.map(row => el('div', {class: 'gate-issue', 'data-interaction-trace-row': row.id || row.clauseId},
      el('p', {text: `${row.id || row.clauseId} · ${row.statement || row.text || '来源条款'} · ${row.status || 'gap'}`}),
      el('p', {text: `来源 ${array(row.sourceRefs).join('、') || '未返回'} · 标准 ${array(row.criterionIds).join('、') || '未绑定'} · 场景 ${array(row.scenarioIds).join('、') || '未绑定'} · ${row.current ? '覆盖审查当前' : '未审查或已过期'}`}),
      row.rationale ? el('p', {text: `覆盖理由：${row.rationale}`}) : null,
      details(`合同、模板精确版本与缺口（${array(row.templateRefs).length} 个模板，${array(row.templateGaps).length} 项缺口）`,
        el('p', {class: 'mono', style: {overflowWrap: 'anywhere'}, text: `命令合同 ${row.contractHash || '未绑定'} · 模板 ${array(row.templateRefs).map(item => `${item.id}@${item.version} #${item.bundleHash}`).join('；') || '未绑定'}`}),
        ...array(row.templateGaps).map((gap, index) => el('p', {'data-interaction-gap': `${row.clauseId || row.id}.template.${index}`, text: `模板缺口：${message(gap)}`}))))));
    trace.setAttribute('data-interaction-traceability', node.id);
    return trace;
  }
  function renderPreview(node, draft) {
    if (node.binding?.kind === 'sales-inventory') return renderSalesPreview(node, draft);
    const nodePreviews = previewList.filter(preview => preview.nodeId === node.id);
    let preview = nodePreviews.find(item => item.id === selectedPreviewId);
    if (!preview) preview = nodePreviews.findLast(item => item.current) || nodePreviews.at(-1);
    if (preview) selectedPreviewId = preview.id;
    const card = section('受控报价原型 · 隔离合成数据',
      el('p', {text: '以合成销售 A 的服务端身份探索报价转单。探索不会冻结主需求 IR，也不代表正式业务采用或完整业务覆盖。'}),
      button('preview', '生成新的探索原型', () => perform('preview', {nodeId: node.id}, result => {
        selectedPreviewId = result?.id || result?.previewId || result?.preview?.id || '';
      }), node.binding?.kind === 'quotation'));
    if (!preview) {
      card.appendChild(el('p', {class: 'pane-sub', text: node.binding ? '生成原型后，可实际点击 accepted 和 pending 报价，观察服务端结果。' : '先明确选择报价转单或销售事实／库存绑定，再生成对应的探索原型。'}));
      return card;
    }
    card.appendChild(field('preview', '当前显示的原型', preview.id, value => {selectedPreviewId = value; render();}, {type: 'select', options: nodePreviews.map(item => [item.id, `${item.id} · ${item.current ? '当前' : '历史 / 已失效'} · DSL v${item.dslRevision}`])}));
    card.appendChild(el('p', {text: `${preview.current ? '当前可执行原型' : '历史原型已失效，请生成新原型'} · ${policyLabel(preview.policy)}${preview.assumed ? ' · 未确认的探索假设' : ''} · 运行版本 ${preview.runtimeRevision}`}));
    card.appendChild(details('此原型的版本与契约', el('p', {text: `需求 ${preview.nodeId} · DSL v${preview.dslRevision}`}),
      el('p', {text: `语义 ${preview.semanticHash} · 展示 ${preview.presentationHash}`}), el('p', {text: `命令契约 ${preview.contractHash}`})));
    for (const quote of array(preview.quotes)) {
      card.appendChild(el('div', {class: 'gate-issue'},
        el('p', {text: `${quote.id} · 客户${quote.acceptance === 'accepted' ? '已接受' : quote.acceptance === 'pending' ? '待确认' : quote.acceptance} · ${quote.orderId ? `订单 ${quote.orderId}` : '尚未转单'}`}),
        button(`command-${quote.id}`, node.presentation?.convertLabel || '转为订单', () => perform('command', {
          previewId: preview.id, quoteId: quote.id, requestId: `interaction.${globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`}`,
          expectedRuntimeRevision: preview.runtimeRevision,
        }), Boolean(preview.current), true)));
    }
    if (preview.lastObservation) card.appendChild(details('服务端最近观察（含实际前后状态）', el('pre', {text: prettyJson(preview.lastObservation)})));
    if (resultText) card.appendChild(el('p', {role: 'status', text: resultText}));
    const capture = button('feedback', '记录此原型的原始反馈', () => perform('feedback', {
      previewId: preview.id, elementId: 'quote.convert', text: draft.feedback,
    }, result => {draft.feedbackSourceId = result?.sourceId || ''; draft.feedback = '';}), Boolean(preview.current && draft.feedback.trim()));
    card.appendChild(field('feedback', '对当前显示原型的转单按钮说原话', draft.feedback, value => {draft.feedback = value; capture.disabled = busy || state.sourceCurrent === false || !preview.current || !value.trim();}));
    card.appendChild(el('p', {class: 'pane-sub', text: `反馈将绑定 ${preview.id}、${node.id}、原型版本和 quote.convert 元素；服务端保存真实操作上下文。记录反馈不会直接改变行为。`}));
    card.appendChild(capture);
    return card;
  }
  function renderSalesPreview(node, nodeDraft) {
    const nodePreviews = previewList.filter(preview => preview.nodeId === node.id && preview.bindingKind === 'sales-inventory');
    let preview = nodePreviews.find(item => item.id === selectedPreviewId);
    if (!preview) preview = nodePreviews.findLast(item => item.current) || nodePreviews.at(-1);
    if (preview) selectedPreviewId = preview.id;
    const card = section('受控销售／库存原型 · 隔离合成数据',
      el('p', {text: '模拟销售 A、仓库和主管由服务端固定映射。初态为合成种子；本地用户录入仅代表此合成原型中的事实，不代表真实客户验收、生产鉴权或正式业务采用。'}),
      button('preview', '生成新的销售／库存探索原型', () => perform('preview', {nodeId: node.id}, result => {
        selectedPreviewId = result?.id || result?.previewId || result?.preview?.id || '';
      })));
    card.setAttribute('data-sales-preview', preview?.id || 'none');
    if (!preview) {
      card.appendChild(el('p', {class: 'pane-sub', text: '生成原型后，先填写接受证据，再实际探索撤回、确认、占用、释放及取消。政策仍需独立回答上方问题。'}));
      return card;
    }
    const generation = answerGeneration();
    const draft = salesDraftFor(preview);
    const presentationNode = {presentation: preview.presentation || (preview.presentationHash === node.presentationHash ? node.presentation : {})};
    const writable = () => salesPreviewWritable(preview, generation);
    card.appendChild(field('preview', '当前显示的原型', preview.id, value => {selectedPreviewId = value; render();}, {type: 'select', options: nodePreviews.map(item => [item.id, `${item.id} · ${item.current ? '当前' : '历史 / 已失效'} · DSL v${item.dslRevision}`])}));
    card.appendChild(el('p', {text: `${preview.current ? '当前可执行原型' : '历史原型已失效，请生成新原型'} · 固定 profile ${preview.profile} · 运行版本 ${preview.runtimeRevision}`}));
    card.appendChild(details('此原型的版本、契约与合成初态来源',
      el('p', {text: `需求 ${preview.nodeId} · DSL v${preview.dslRevision} · 来源 epoch ${generation}`}),
      el('p', {text: `语义 ${preview.semanticHash} · 展示 ${preview.presentationHash} · 命令契约 ${preview.contractHash}`}),
      el('p', {text: `模式 ${preview.mode} · 初态来源 synthetic_seed`}),
      el('pre', {text: prettyJson(preview.syntheticSeed || {kind: 'synthetic_seed'})})));

    function operationControl(operation, entityId, input, requirement = null) {
      const [, fallbackLabel, role] = salesOperations.find(([id]) => id === operation);
      const label = salesOperationLabel(presentationNode, operation) || fallbackLabel;
      const key = `${operation}-${entityId}`;
      const hasText = () => requirement === 'evidence' ? Boolean(draft.evidence[entityId]?.trim()) : requirement === 'reason' ? Boolean(draft.reasons[key]?.trim()) : true;
      const valid = () => writable() && hasText();
      const submit = button(`sales-${key}`, `${role} · ${label}`, () => {
        if (!valid()) return;
        return perform('sales-command', {
          previewId: preview.id, operation, input,
          requestId: `interaction.${globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`}`,
          expectedRuntimeRevision: preview.runtimeRevision,
          ...(requirement === 'evidence' ? {evidenceText: draft.evidence[entityId]} : {}),
          ...(requirement === 'reason' ? {reason: draft.reasons[key]} : {}),
        }, observation => {
          draft.resultText = salesCommandSummary(observation);
          if (observation?.response?.status === 'succeeded') {
            if (requirement === 'evidence') draft.evidence[entityId] = '';
            if (requirement === 'reason') draft.reasons[key] = '';
          }
        });
      }, valid(), operation === 'confirm');
      submit.setAttribute('data-sales-operation', operation);
      const entry = el('div', {class: 'row-actions'});
      if (requirement === 'evidence') entry.appendChild(field(`sales-evidence-${entityId}`, `${entityId} 接受证据原话（必填；仅此合成原型）`, draft.evidence[entityId] || '', value => {
        draft.evidence[entityId] = value; submit.disabled = !valid();
      }, {enabled: Boolean(preview.current)}));
      if (requirement === 'reason') entry.appendChild(field(`sales-reason-${key}`, `${entityId} ${label}理由（必填）`, draft.reasons[key] || '', value => {
        draft.reasons[key] = value; submit.disabled = !valid();
      }, {rows: 2, enabled: Boolean(preview.current)}));
      entry.appendChild(submit);
      return entry;
    }
    const facts = el('div', {'data-sales-facts': preview.id},
      el('h4', {text: '服务端返回的实际运行事实'}),
      el('p', {class: 'pane-sub', text: '以下为合成初态和本地用户实际操作后的服务端事实；接受记录不确认需求政策，浏览器不预写业务状态。数量按业务单位显示，原始数量与换算精度可展开核对；占用和释放不改变物理在手量。'}));
    const quotes = section('报价 · 模拟销售 A'); quotes.setAttribute('data-sales-quotes', preview.id);
    for (const quote of array(preview.quotes)) {
      const entry = el('div', {class: 'gate-issue', 'data-sales-quote': quote.id},
        el('p', {text: `${quote.id} · ${salesStatus(quote.status)} · 报价版本 ${quote.revision} · 当前接受 ${quote.acceptanceId || '无'} · 订单 ${quote.orderId || '无'}`}),
        ...array(quote.lines).map(line => el('p', {text: `${line.productId} · 需求 ${salesQuantity(line.quantityTicks, line)}`})));
      entry.appendChild(operationControl('accept', quote.id, {quoteId: quote.id, quoteRevision: quote.revision}, 'evidence'));
      entry.appendChild(operationControl('revoke', quote.id, {quoteId: quote.id}, 'reason'));
      entry.appendChild(operationControl('confirm', quote.id, {quoteId: quote.id}));
      if (!quote.orderId) entry.appendChild(operationControl('cancel-quote', quote.id, {quoteId: quote.id}, 'reason'));
      quotes.appendChild(entry);
    }
    if (!array(preview.quotes).length) quotes.appendChild(el('p', {text: '当前销售视图没有可操作报价。'}));
    facts.appendChild(quotes);
    const acceptances = section('接受记录 · 当前与历史'); acceptances.setAttribute('data-sales-acceptances', preview.id);
    for (const acceptance of array(preview.acceptances)) acceptances.appendChild(el('div', {class: 'gate-issue', 'data-sales-acceptance': acceptance.id},
      el('p', {text: `${acceptance.id} · 报价 ${acceptance.quoteId} · ${salesStatus(acceptance.status)} · 录入主体 ${acceptance.actorId} · 服务端时间 ${acceptance.recordedAt} · 证据 ${acceptance.evidenceRef}`}),
      el('p', {text: `事实来源 ${acceptance.evidenceOrigin || '本地用户在合成原型录入'}；不代表真实客户验收。`})));
    if (!array(preview.acceptances).length) acceptances.appendChild(el('p', {text: '尚无接受事实；已发送报价不等于客户已接受。'}));
    facts.appendChild(acceptances);
    const orders = section('锁定订单 · 模拟主管取消'); orders.setAttribute('data-sales-orders', preview.id);
    for (const order of array(preview.orders)) orders.appendChild(el('div', {class: 'gate-issue', 'data-sales-order': order.id},
      el('p', {text: `${order.id} · ${salesStatus(order.status)} · ${order.locked ? '已锁定' : '未锁定'} · 报价 ${order.quoteId} v${order.quoteRevision} · 接受 ${order.acceptanceId || '无'} · 出库 ${order.outboundId || '无'}`}),
      operationControl('cancel-order', order.id, {quoteId: order.quoteId}, 'reason')));
    if (!array(preview.orders).length) orders.appendChild(el('p', {text: '尚无锁定订单。'}));
    facts.appendChild(orders);
    const outbounds = section('出库与占用 · 模拟仓库'); outbounds.setAttribute('data-sales-outbounds', preview.id);
    for (const outbound of array(preview.outbounds)) outbounds.appendChild(el('div', {class: 'gate-issue', 'data-sales-outbound': outbound.id},
      el('p', {text: `${outbound.id} · 订单 ${outbound.orderId} · ${salesStatus(outbound.status)}`}),
      ...array(outbound.lines).map(line => el('p', {text: `${line.productId} · 需求 ${salesQuantity(line.quantityTicks, line)} · 已占用 ${salesQuantity(line.reservedTicks, line)}`})),
      operationControl('reserve', outbound.id, {outboundId: outbound.id}),
      operationControl('release', outbound.id, {outboundId: outbound.id}, 'reason')));
    if (!array(preview.outbounds).length) outbounds.appendChild(el('p', {text: '尚无关联出库单。'}));
    facts.appendChild(outbounds);
    const stock = section('物理／占用／可用库存'); stock.setAttribute('data-sales-inventory', preview.id);
    for (const row of array(preview.stock)) stock.appendChild(el('div', {class: 'gate-issue', 'data-sales-stock': row.productId},
      el('p', {text: `${row.productId} · 批次 ${row.lotId || '无'} · 物理在手 ${salesQuantity(row.onHandTicks, row)} · 占用 ${salesQuantity(row.reservedTicks, row)} · 可用 ${salesQuantity(row.availableTicks, row)}`}),
      lines(Object.entries(row.reservations || {}).map(([outboundId, ticks]) => `${outboundId} · 占用 ${salesQuantity(ticks, row)}`), '当前无出库占用')));
    if (!array(preview.stock).length) stock.appendChild(el('p', {text: '当前视图没有库存行。'}));
    facts.appendChild(stock);
    const rawQuantities = details('原始数量与精度数据', el('pre', {style: {whiteSpace: 'pre-wrap', overflowWrap: 'anywhere'}, text: prettyJson({
      quotes: array(preview.quotes).map(({id, lines}) => ({id, lines})),
      outbounds: array(preview.outbounds).map(({id, lines}) => ({id, lines})),
      stock: array(preview.stock),
    })}));
    rawQuantities.setAttribute('data-sales-raw-quantities', preview.id);
    facts.appendChild(rawQuantities); card.appendChild(facts);
    if (preview.lastObservation) card.appendChild(details('服务端最近观察（实际命令、模拟主体、证据及前后状态）', el('pre', {text: prettyJson(preview.lastObservation)})));
    const receipt = preview.lastObservation ? salesCommandSummary(preview.lastObservation) : draft.resultText;
    if (receipt) card.appendChild(el('p', {role: 'status', 'data-sales-receipt': preview.id, text: receipt}));
    const capture = button('sales-feedback', '记录此操作的原始反馈', () => {
      if (!writable() || !draft.feedback.trim() || !salesOperations.some(([id]) => id === draft.feedbackOperation)) return;
      return perform('feedback', {previewId: preview.id, elementId: `sales.${draft.feedbackOperation}`, text: draft.feedback}, result => {
        nodeDraft.feedbackSourceId = result?.sourceId || ''; draft.feedback = '';
      });
    }, Boolean(writable() && draft.feedback.trim()));
    card.appendChild(field('sales-feedback-operation', '反馈针对的实际操作', draft.feedbackOperation, value => {draft.feedbackOperation = value; render();}, {type: 'select', options: salesOperations.map(([id, label, role]) => [id, `${role} · ${salesOperationLabel(presentationNode, id)}`]), enabled: Boolean(preview.current)}));
    card.appendChild(field('sales-feedback', '对当前原型的所选操作说原话', draft.feedback, value => {draft.feedback = value; capture.disabled = !writable() || !value.trim();}, {enabled: Boolean(preview.current)}));
    card.appendChild(el('p', {class: 'pane-sub', text: `反馈将绑定 ${preview.id}、${node.id}、来源 epoch 和 sales.${draft.feedbackOperation} 元素；原始事实证据与反馈分别保存。切换原型或来源不会复用其他原型的草稿。`}));
    card.appendChild(capture);
    return card;
  }
  function renderProposals(node, draft) {
    const sources = feedbackSources(state, node);
    const selectSource = sourceId => {
      draft.feedbackSourceId = sourceId;
      draft.presentationSourceId = sourceId;
      const element = sources.find(source => source.id === sourceId)?.context?.elementId;
      const operation = typeof element === 'string' && element.startsWith('sales.') ? element.slice(6) : '';
      draft.presentationOperation = salesOperations.some(([id]) => id === operation) ? operation : '';
    };
    if (!sources.some(source => source.id === draft.feedbackSourceId)) selectSource(sources.at(-1)?.id || '');
    else if (draft.presentationSourceId !== draft.feedbackSourceId) selectSource(draft.feedbackSourceId);
    const card = section('解释反馈与审查提案', el('p', {text: '先选择原话和解释方向，再编辑具体改动及理由。原话与解释分开保存；只有显式应用提案才改变节点。'}));
    if (sources.length) {
      card.appendChild(field('proposal-source', '解释依据：已捕获的原始反馈', draft.feedbackSourceId, value => {selectSource(value); render();}, {type: 'select', options: sources.map(source => [source.id, `${source.id} · ${sourceText(source)}`])}));
      card.appendChild(el('blockquote', {style: {whiteSpace: 'pre-wrap'}, text: sourceText(sources.find(source => source.id === draft.feedbackSourceId) || sources[0])}));
      const routes = node.binding?.kind === 'sales-inventory' ? Object.entries(routeLabels).filter(([id]) => ['presentation', 'clarification', 'unsupported'].includes(id)) : Object.entries(routeLabels);
      if (!routes.some(([id]) => id === draft.route)) draft.route = routes[0][0];
      card.appendChild(field('proposal-route', '由你指定解释方向', draft.route, value => {draft.route = value; render();}, {type: 'select', options: routes}));
      const proposalValid = () => !busy && state.sourceCurrent !== false && Boolean(draft.feedbackSourceId && draft.reason.trim() && String(draft[draft.route === 'presentation' ? 'label' : draft.route === 'business' ? 'policy' : draft.route === 'clarification' ? 'question' : 'description']).trim())
        && (draft.route !== 'presentation' || node.binding?.kind !== 'sales-inventory' || salesOperations.some(([id]) => id === draft.presentationOperation));
      const update = () => {submit.disabled = !proposalValid();};
      if (draft.route === 'presentation') {
        if (node.binding?.kind === 'sales-inventory') card.appendChild(field('proposal-operation', '要修改展示文案的已注册销售操作', draft.presentationOperation, value => {draft.presentationOperation = value; update();}, {type: 'select', options: [['', '请选择反馈所指的已注册操作'], ...salesOperations.map(([id, label, role]) => [id, `${role} · ${id} · ${salesOperationLabel(node, id)}`])]}));
        card.appendChild(field('proposal-label', '新的操作按钮文案（仅展示）', draft.label, value => {draft.label = value; update();}, {type: 'input'}));
      }
      if (draft.route === 'business') card.appendChild(field('proposal-policy', '提议的客户接受政策（应用后仍需澄清确认）', draft.policy, value => {draft.policy = value; update();}, {type: 'select', options: policies}));
      if (draft.route === 'clarification') card.appendChild(field('proposal-question', '需要澄清的问题', draft.question, value => {draft.question = value; update();}));
      if (draft.route === 'unsupported') card.appendChild(field('proposal-description', '当前不支持的要求及范围', draft.description, value => {draft.description = value; update();}));
      card.appendChild(field('proposal-reason', '解释理由：为什么这样理解原话', draft.reason, value => {draft.reason = value; update();}));
      const submit = button('propose', '创建待审查提案', () => {
        if (!proposalValid()) return;
        const change = draft.route === 'presentation' ? (node.binding?.kind === 'sales-inventory' ? {operationLabels: {[draft.presentationOperation]: draft.label}} : {convertLabel: draft.label}) : draft.route === 'business' ? {policy: draft.policy} : draft.route === 'clarification'
          ? {question: {id: `question.feedback.${Date.now()}`, text: draft.question, required: true, category: 'business', options: []}}
          : {description: draft.description};
        return perform('propose', {nodeId: node.id, sourceId: draft.feedbackSourceId, route: draft.route, change, reason: draft.reason});
      });
      update(); card.appendChild(submit);
    } else card.appendChild(el('p', {class: 'pane-sub', text: '先在上方原型记录原始反馈，再创建有来源的解释提案。'}));
    for (const source of sources) {
      const generation = workflowContext(node);
      const entry = draft.feedbackResolutions[JSON.stringify([source.id, answerGeneration(), node.semanticHash])] ||= {disposition: '', reason: ''};
      const resolution = array(state.requirementsWorkflow?.feedbackResolutions).findLast(item => item.sourceId === source.id && item.semanticHash === node.semanticHash);
      const valid = () => workflowWritable(node, generation) && ['no-change', 'out-of-scope'].includes(entry.disposition) && Boolean(entry.reason.trim());
      const resolve = button(`resolve-feedback-${source.id}`, '记录此反馈的明确处理', () => {
        if (valid()) return perform('resolve-feedback', {nodeId: node.id, sourceId: source.id, disposition: entry.disposition, reason: entry.reason});
      }, valid());
      const update = () => {resolve.disabled = !valid();};
      card.appendChild(el('div', {class: 'gate-issue', 'data-interaction-feedback-resolution': source.id},
        el('p', {text: `${source.id} · ${resolution ? '已人工处理' : '待处理的原型反馈'}`}),
        el('blockquote', {style: {whiteSpace: 'pre-wrap'}, text: sourceText(source)}),
        resolution ? el('p', {text: `${resolution.disposition} · ${resolution.reason} · ${resolution.reviewedAt || '服务端时间未返回'}`}) : null,
        field(`feedback-disposition-${source.id}`, '此反馈的处理决定', entry.disposition, value => {entry.disposition = value; update();}, {type: 'select', options: [['', '请明确选择处理决定'], ['no-change', 'no-change · 本版保持现有规则'], ['out-of-scope', 'out-of-scope · 明确保留在本版范围外']]}),
        field(`feedback-resolution-${source.id}`, '处理理由原话（必填）', entry.reason, value => {entry.reason = value; update();}), resolve));
    }
    for (const proposal of array(state.proposals).filter(item => item.nodeId === node.id)) {
      const applied = proposal.status === 'applied' || proposal.applied === true;
      const stale = proposal.status === 'stale' || proposal.current === false
        || (proposal.semanticHash && proposal.semanticHash !== node.semanticHash)
        || (proposal.presentationHash && proposal.presentationHash !== node.presentationHash);
      const unsupported = proposal.route === 'unsupported';
      card.appendChild(el('div', {class: 'gate-issue', 'data-interaction-proposal': proposal.id},
        el('p', {text: `${proposal.id} · ${routeLabels[proposal.route] || proposal.route} · ${proposal.status || 'proposed'}`}),
        el('p', {text: `变更：${proposalChange(proposal, node)}`}), el('p', {text: `为什么：${proposal.reason || '未提供'}`}),
        proposal.route === 'presentation' ? el('p', {text: '影响：仅操作文案变化；注册操作、固定模拟角色、业务语义与合同保持不变。旧原型成为历史，需生成新原型查看新文案。独立业务验收仍由其精确 pins 判定当前性。'}) : null,
        ['clarification', 'unsupported'].includes(proposal.route) ? el('p', {text: '影响：这份反馈未被编译为新的业务行为；必需问题与显式缺口会继续阻断开发交接，直至完成独立审查。'}) : null,
        el('p', {text: `依据原话 ${proposal.sourceId || array(proposal.sourceRefs).join('、')}`}),
        details('提案完整记录与版本', el('pre', {text: prettyJson(proposal)})),
        button(`apply-${proposal.id}`, applied ? '提案已应用' : unsupported ? '保留解释 · 超出当前支持范围' : stale ? '提案已过期' : '应用此提案', () => perform('apply-proposal', {proposalId: proposal.id}), !applied && !stale && !unsupported)));
    }
    return card;
  }
  function renderExport(node) {
    const identity = workflowContext(node);
    const card = section('可审查的下游衔接包', el('p', {text: '普通导出用于诊断当前需求、独立验收和模板缺口；生成开发交接包需整个项目通过上方门禁。正式业务采用另行决定。'}),
      button('export', '导出此节点的三 IR 衔接包', () => {
        if (workflowWritable(node, identity)) return perform('export', {nodeId: node.id}, result => {exportResult = result; exportIdentity = projectEvidenceIdentity(node.id);});
      }));
    if (exportResult) {
      const artifact = exportResult.package || exportResult;
      card.appendChild(el('p', {role: 'status', text: exportIdentity !== projectEvidenceIdentity(node.id) ? '历史导出包：来源、语义、展示或验收证据已变化；原包仍可读取。' : '已生成可审查衔接包。以下为实际导出结果与产物引用。'}));
      if (artifact.summary) card.appendChild(el('p', {text: message(artifact.summary)}));
      card.appendChild(el('p', {text: `需求 ${artifact.nodeId || node.id} · ${array(artifact.requirement?.sources).length} 份来源 · ${array(artifact.acceptance?.specs).length} 条验收场景 · ${array(artifact.process?.selected).length} 个模板包 · ${array(artifact.process?.gaps).length} 个显式模板缺口。`}));
      if (exportResult.artifactRef) card.appendChild(el('p', {class: 'mono', style: {overflowWrap: 'anywhere'}, text: `产物：${exportResult.artifactRef}`}));
      if (exportResult.contentHash) card.appendChild(el('p', {class: 'mono', style: {overflowWrap: 'anywhere'}, text: `内容哈希：${exportResult.contentHash}`}));
      if (array(artifact.limitations).length) card.appendChild(lines(artifact.limitations));
      card.appendChild(details('查看完整三 IR 衔接包 JSON 与精确模板锁', el('pre', {style: {whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: '420px', overflow: 'auto'}, text: prettyJson(artifact)})));
    }
    return card;
  }

  function render() {
    controls = []; clear(container); container.setAttribute('aria-busy', String(busy));
    const card = el('details', {class: 'gate-card', open: true, 'data-guide': 'requirement-interaction'},
      el('summary', {text: `交互式需求探索 · ${state.initialized ? `DSL v${state.revision}` : '尚未导入'}`}),
      el('p', {text: '需求理解 → 澄清 → 受控原型 → 原始反馈 → 明确提案。所有执行使用隔离合成数据，未完成正式业务采用。'}));
    if (errorText) card.appendChild(el('p', {role: 'alert', class: 'gate-ai-error', text: errorText}));
    if (state.sourceCurrent === false) card.appendChild(el('p', {role: 'alert', class: 'gate-ai-error', text: '主需求 IR 已变化，当前探索与其版本不一致。当前节点探索保持只读；请先审查来源差异，再决定如何接续探索。刷新会重新核对来源，不会覆盖已保存的澄清或自动重新导入。'}));
    card.appendChild(button('refresh', '刷新交互状态', async () => {
      if (busy) return; busy = true; lock();
      try {await reload(); errorText = '';} catch (error) {errorText = error?.message || '读取失败';}
      finally {busy = false; render();}
    }));
    const rebaseReview = renderRebase();
    if (rebaseReview) card.appendChild(rebaseReview);
    const history = renderHistory();
    if (history) card.appendChild(history);
    if (!state.initialized) {
      card.appendChild(el('p', {text: '从当前 requirements-ir.json 导入稳定需求 ID、原话和规则。未冻结需求也可探索；导入不会替代主 IR 或采纳业务政策。'}));
      card.appendChild(button('initialize', '导入当前需求开始探索', () => perform('initialize'), true, true));
      container.appendChild(card); return;
    }
    const nodes = array(state.nodes);
    if (!nodes.length) {card.appendChild(el('p', {text: '导入中没有需求节点；请先在主需求 IR 补充需求。'})); container.appendChild(card); return;}
    card.appendChild(field('node', '选择要探索的需求节点', selectedNodeId, value => {selectedNodeId = value; selectedPreviewId = ''; exportResult = null; resultText = ''; render();}, {type: 'select', options: nodes.map(node => [node.id, `${node.id} · ${node.title}`])}));
    const node = nodes.find(item => item.id === selectedNodeId) || nodes[0];
    const draft = draftFor(node.id);
    card.appendChild(el('h3', {text: `${node.id} · ${node.title}`}));
    const nodeAssessment = state.requirementsAssessment?.nodes?.find(item => item.nodeId === node.id);
    card.appendChild(el('p', {'data-interaction-readiness': node.id, text: `探索就绪：${statusText(node.readiness?.exploration)} · 绑定政策：${node.binding?.confirmed ? '已确认' : '待确认'} · 来源覆盖：${node.requirementsWorkflow?.coverageReview?.current ? '已审查，逐条状态见下方' : '未审查或已过期'} · 独立验收：${node.requirementsWorkflow?.run?.current ? node.requirementsWorkflow.run.report?.passed === true ? '当前通过' : '当前未通过' : '未运行或已过期'} · 可交接开发：${nodeAssessment?.gate?.ready === true ? '可交接' : '受阻'}`}));
    if (array(node.readiness?.blockers).length) card.appendChild(lines(node.readiness.blockers));
    card.appendChild(details('节点版本', el('p', {text: `语义 ${shortHash(node.semanticHash)} · 展示 ${shortHash(node.presentationHash)}`})));
    card.appendChild(renderSources(node));
    card.appendChild(details('需求原文、规则与例子', node.statement ? el('p', {text: node.statement}) : null,
      node.acceptance ? el('p', {text: `原始验收描述：${node.acceptance}`}) : null,
      el('h4', {text: '规则'}), lines(node.rules), el('h4', {text: '例子 / 预期结果'}), lines(node.examples)));
    if (!node.binding) {
      card.appendChild(button('bind-quotation', '将此需求绑定到报价转单探索', () => perform('bind-quotation', {nodeId: node.id})));
      card.appendChild(button('bind-sales-inventory', '将此需求绑定到销售事实／库存探索', () => perform('bind-sales-inventory', {nodeId: node.id})));
    }
    card.appendChild(renderQuestions(node, draft));
    card.appendChild(renderRequirementWorkflow(node));
    card.appendChild(renderPreview(node, draft));
    card.appendChild(renderProposals(node, draft));
    card.appendChild(renderExport(node));
    container.appendChild(card);
  }
  render();
  return {
    update(payload) {
      // In-flight writes keep their locked DOM until finally renders the newest state.
      if (adopt(payload) && !busy) render();
    },
  };
}
