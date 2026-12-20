import {api} from './api.js';
import {el, fragment} from './dom.js';

const ROLES = {employee: '员工', finance: '财务', manager: '主管'};
const AREAS = {approval: '审批', payment: '付款'};
const COMMANDS = {draft: ['submit', '提交报销'], submitted: ['approve', '通过审批'], approved: ['pay', '登记付款']};
const CONFIRM = {'confirm-approval': '确认审批规则', 'adopt-policy': '采用右侧', 'apply-update': '采用兼容更新', 'accept-spec': '验收规格'};
const LABELS = {submit: '提交报销', 'submit.amount': '报销金额', approve: '通过审批', pay: '登记付款',
  'payment.status': '付款状态', 'payment.receipt': '付款凭证', 'expense.status': '单据状态', 'expense.assignee': '审批去向',
  'project.approval-policy': '项目审批规则', 'environment.offline-payment': '线下付款适用条件',
  'binding.expense.submit': '原型 · 提交报销', 'binding.expense.approve': '原型 · 通过审批',
  'binding.expense.pay': '原型 · 登记付款', 'binding.expense.payment.status': '原型 · 查询付款'};
export function expenseReferenceLabel(ref) {
  if (ref.objectId) return LABELS[ref.objectId] ?? '原型对象';
  return {prototype: '报销原型', candidate: '规则调整候选', specification: '规格验收'}[ref.cardId?.split('-')[0]] ?? '关联卡片';
}
const EDGES = {reads: '读取', writes: '写入', typeUses: '类型', calls: '调用', sourceBasis: '来源依据', projects: '投影', binds: '绑定'};
const money = number => `¥${Number(number).toLocaleString('zh-CN')}`;
const policyText = ({threshold, boundary}) => boundary === 'manager'
  ? `低于 ${money(threshold)} 由财务审批，${money(threshold)} 及以上由主管审批。`
  : `${money(threshold)} 及以下由财务审批，高于 ${money(threshold)} 由主管审批。`;

function actionButton(label, click, {primary = false, disabled = false, small = true, key} = {}) {
  return el('button', {type: 'button', class: `btn ${primary ? 'primary' : 'ghost'}${small ? ' small' : ''}`,
    disabled, dataset: key ? {focusKey: key} : {}, on: {click}}, label);
}

function row(...children) { return el('div', {class: 'expense-row'}, children); }
function note(text) { return el('p', {class: 'expense-note', text}); }
function status(text, tone = '') { return el('span', {class: `expense-status ${tone}`, text}); }
function titleFor(card) {
  if (card.kind === 'prototype') return card.ref.specRevision === 1 ? '首版报销原型' : '报销工作版';
  if (card.kind === 'specification') return '阶段规格待验收';
  if (card.kind === 'accepted') return `阶段规格 V${card.ref.version} 已验收`;
  if (card.kind === 'decision') return `已记录审批决定 ${card.decisionId}`;
  if (card.kind === 'migration') return card.pin ? '知识升级已应用' : '审批调整已采用';
  if (card.kind === 'update') return `${card.title} ${card.ref.pin.version} 可用`;
  return card.kindOfChange === 'compatible' ? '知识升级影响' : card.kindOfChange === 'conflict' ? '审批边界需要确认' : '审批规则调整候选';
}

function linkLabel(card) {
  if (card.kind === 'prototype') return '试用原型';
  if (card.kind === 'update' || (card.kind === 'candidate' && card.kindOfChange === 'compatible')) return '查看影响';
  if (card.kind === 'candidate') return '对比旧版与新版';
  return '查看规格';
}

function trialStateLabel(trial) {
  if (trial.status === 'submitted') return `等待${ROLES[trial.assignee]}审批`;
  return {draft: '待提交', approved: '待付款登记', paid: '已付款'}[trial.status];
}

function pointerValue(object, pointer) {
  return pointer.split('/').slice(1).reduce((value, key) => value?.[key.replaceAll('~1', '/').replaceAll('~0', '~')], object);
}

export class ExpenseConversationView {
  constructor({root, layout, toggle, onReference, onLayoutChange, toast}) {
    Object.assign(this, {root, layout, toggle, onReference, onLayoutChange, toast});
    this.mobile = matchMedia('(max-width: 980px)');
    this.mobile.addEventListener('change', () => this.syncLayout());
    this.toggle.addEventListener('click', () => void this.open(this.detail?.card.id ?? this.overview?.currentCardId, {anchor: this.toggle, tab: this.tab}));
    this.reset('');
  }

  reset(projectId) {
    window.clearTimeout(this.refreshTimer);
    this.graphDialog?.remove();
    this.graphDialog = null;
    this.dialog?.remove();
    this.dialog = null;
    this.dialogDetail = null;
    this.dialogAnchor = null;
    this.projectId = projectId;
    this.generation = (this.generation ?? 0) + 1;
    this.openToken = 0;
    this.navigationPending = false;
    this.cards = new Map();
    this.edits = new Map();
    this.replays = new Map();
    this.overview = null;
    this.visible = false;
    this.busy = false;
    this.detail = null;
    this.tab = 'prototype';
    this.anchor = null;
    this.tabChangedFor = null;
    this.root.replaceChildren();
    this.syncLayout();
  }

  endpoint(suffix) {
    return `/api/projects/${encodeURIComponent(this.projectId)}/knowledge-workbench/${suffix}`;
  }

  cardEndpoint(cardId) { return this.endpoint(`cards/${encodeURIComponent(cardId)}`); }

  syncLayout() {
    const active = Boolean(this.overview?.active || this.cards.size);
    const visible = active && this.visible;
    this.layout.classList.toggle('expense-project', active);
    this.layout.classList.toggle('expense-open', visible);
    this.root.hidden = !visible;
    this.toggle.hidden = !active || visible;
    this.onLayoutChange();
  }

  async refresh({autoOpen = false, deepLink = null} = {}) {
    if (!this.projectId) return;
    const generation = this.generation;
    try {
      const overview = await api.getJson(this.endpoint('conversation'));
      if (generation !== this.generation) return;
      const previous = this.overview;
      const newlyActive = !previous?.active;
      this.overview = overview;
      this.syncLayout();
      for (const [id, badge] of this.cards) this.updateBadge(id, badge);
      if (!overview.active) return;
      if (deepLink) await this.open(deepLink, {focus: false});
      else if (newlyActive && autoOpen && !this.navigationPending && !this.mobile.matches && !this.visible) await this.open(overview.currentCardId, {focus: false});
      else if (!this.navigationPending && !this.dialog && this.visible && previous && this.detail?.card.id === previous.currentCardId && previous.currentCardId !== overview.currentCardId) {
        await this.open(overview.currentCardId, {focus: false});
      }
    } catch (error) {
      if (generation === this.generation && this.cards.size) this.showError(error);
    }
  }

  queueRefresh() {
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => void this.refresh({autoOpen: true}), 90);
  }

  updateBadge(id, badge) {
    const current = this.overview?.statuses?.[id];
    badge.textContent = current === 'stale' ? '历史' : current === 'resolved' && ['prototype', 'specification', 'candidate', 'update'].includes(badge.dataset.kind)
      ? '已处理' : badge.dataset.initial;
    badge.classList.toggle('attention', current === 'pending' || !current);
  }

  renderCard(card) {
    const badge = status('', 'attention');
    badge.dataset.kind = card.kind;
    badge.dataset.initial = {prototype: card.decisionId ? '可试用' : 'AI 暂定', specification: '待验收',
      candidate: card.kindOfChange === 'compatible' ? '待应用' : '待决定', update: '待查看', accepted: '已验收',
      decision: '已确认', migration: '已应用'}[card.kind];
    this.cards.set(card.id, badge);
    this.updateBadge(card.id, badge);
    const summary = this.cardSummary(card);
    const href = `?${new URLSearchParams({project: this.projectId, knowledgeCard: card.id})}`;
    const open = el('a', {class: `btn ${['prototype', 'candidate', 'specification'].includes(card.kind) ? 'primary' : 'ghost'} small`, href, on: {click: event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      void this.open(card.id, {anchor: event.currentTarget, prepare: card.kind === 'update'});
    }}}, linkLabel(card));
    const actions = row(open);
    if (card.sourceId && card.kind !== 'prototype') actions.append(actionButton('查看原话', () => this.focusSource(card.sourceId)));
    this.syncLayout();
    this.queueRefresh();
    return el('article', {class: 'expense-card', id: `knowledge-${card.id}`, dataset: {kind: card.kind, cardId: card.id}},
      row(el('h3', {text: titleFor(card)}), badge), summary, actions);
  }

  cardSummary(card) {
    if (card.kind === 'prototype' || card.kind === 'candidate' && card.kindOfChange !== 'compatible') return note(policyText(card.policy));
    if (card.kind === 'update') return note(`${card.from.version} → ${card.ref.pin.version} · ${card.conflict ? '审批路径可能变化' : '查看继承决定与复测范围'}`);
    if (card.kind === 'accepted') return note(`修订 r${card.ref.specRevision} · ${card.decisionId}`);
    if (card.kind === 'decision') return note(card.supersedes ? `取代 ${card.supersedes}` : '审批分流规则已确认，可以独立验收阶段规格。');
    if (card.kind === 'migration' && card.impact.reopen.length) return note(`受影响的场景 · ${card.impact.reopen.map(area => AREAS[area]).join('、')}`);
    return null;
  }

  focusSource(sourceId) {
    if (this.dialog) this.closeDialog(false);
    if (this.mobile.matches && this.visible) this.closePreview(false);
    const source = document.getElementById(`knowledge-${sourceId}`);
    source?.focus({preventScroll: true});
    source?.scrollIntoView({block: 'nearest'});
  }

  showError(error) { this.toast(error.payload?.message ?? error.message ?? '操作失败', 'danger'); }

  async open(cardId, {tab, anchor = null, prepare = false, focus = true, side, objectId} = {}) {
    if (!cardId || this.busy) return;
    const generation = this.generation;
    const token = ++this.openToken;
    this.navigationPending = true;
    this.tabChangedFor = null;
    try {
      let detail = await api.getJson(this.cardEndpoint(cardId));
      if (generation !== this.generation || token !== this.openToken) return;
      if (prepare) {
        if (detail.resolution?.targetCardId) detail = await api.getJson(this.cardEndpoint(detail.resolution.targetCardId));
        else if (detail.actions.includes('preview-update')) detail = await this.post(detail, 'preview-update');
      }
      if (generation !== this.generation || token !== this.openToken) return;
      this.present(detail, {tab: this.tabChangedFor ? this.tab : tab, anchor, focus});
      if (objectId && side) {
        const locate = (this.dialog ?? this.root).querySelector(`[data-focus-key="${side}-reference"]`);
        locate?.focus({preventScroll: true});
        locate?.scrollIntoView({block: 'nearest'});
      }
    } catch (error) {
      if (generation === this.generation && token === this.openToken) this.showError(error);
    } finally {
      if (generation === this.generation && token === this.openToken) this.navigationPending = false;
    }
  }

  present(detail, {tab, anchor, focus = true} = {}) {
    if (['candidate', 'update'].includes(detail.card.kind)) {
      this.dialogAnchor = anchor ?? this.dialogAnchor ?? document.getElementById(`knowledge-${detail.card.id}`)?.querySelector('a[href]');
      this.dialogDetail = detail;
      if (!this.dialog) {
        this.dialog = el('dialog', {class: 'expense-dialog', 'aria-labelledby': 'expense-dialog-title',
          on: {cancel: event => { event.preventDefault(); this.closeDialog(); }}});
        document.body.appendChild(this.dialog);
        this.renderDialog();
        this.dialog.showModal();
      } else this.renderDialog();
      return;
    }
    if (this.dialog) this.closeDialog(false);
    this.detail = detail;
    this.tab = tab ?? (detail.card.kind === 'prototype' ? 'prototype' : 'spec');
    this.anchor = anchor ?? this.anchor;
    this.visible = true;
    this.renderPreview();
    this.syncLayout();
    if (focus) this.root.querySelector('.expense-close')?.focus({preventScroll: true});
  }

  restoreAnchor(anchor) {
    if (!anchor?.isConnected) return;
    requestAnimationFrame(() => {
      anchor.scrollIntoView({block: 'nearest'});
      anchor.focus({preventScroll: true});
    });
  }

  closePreview(restore = true) {
    this.openToken += 1;
    this.navigationPending = false;
    this.visible = false;
    this.syncLayout();
    if (restore) this.restoreAnchor(this.anchor ?? this.toggle);
  }

  closeDialog(restore = true) {
    this.openToken += 1;
    this.navigationPending = false;
    const anchor = this.dialogAnchor;
    this.dialog?.close();
    this.dialog?.remove();
    this.dialog = null;
    this.dialogDetail = null;
    this.dialogAnchor = null;
    if (restore) this.restoreAnchor(anchor);
  }

  post(detail, action, fields = {}) {
    return api.postJson(this.cardEndpoint(detail.card.id), {action, expectedSpecRevision: detail.card.ref.specRevision,
      expectedRevision: detail.revision, ...fields});
  }

  async perform(detail, action, fields = {}, sourceElement = document.activeElement) {
    if (this.busy) return;
    const generation = this.generation;
    const modal = this.dialogDetail?.card.id === detail.card.id;
    const key = sourceElement?.dataset.focusKey;
    this.busy = true;
    sourceElement?.setAttribute('aria-busy', 'true');
    try {
      const result = await this.post(detail, action, fields);
      if (generation !== this.generation) return;
      if (action === 'trial' && fields.operation === 'reset') this.edits.delete(`${detail.card.id}:${fields.side}`);
      if (result.replay) this.replays.set(`${detail.card.id}:${result.replay.side}`, {steps: result.replay.steps, trial: result.panels[result.replay.side].trial});
      if (modal && this.dialogDetail?.card.id === detail.card.id) {
        this.dialogDetail = result;
        this.renderDialog();
      } else if (!modal && this.visible && this.detail?.card.id === detail.card.id) {
        this.detail = result;
        if (action === 'accept-spec') this.tab = 'spec';
        this.renderPreview();
      }
      const holder = modal ? this.dialog : this.root;
      const focus = (key && holder?.querySelector(`[data-focus-key="${key}"]`)) ||
        (fields.side && holder?.querySelector(`[data-side="${fields.side}"] button[type="submit"]`));
      focus?.focus({preventScroll: true});
      if (action !== 'trial') await this.refresh();
    } catch (error) {
      if (generation !== this.generation) return;
      this.showError(error);
      if (error.status === 409) {
        try {
          const latest = await api.getJson(this.cardEndpoint(detail.card.id));
          if (generation !== this.generation) return;
          if (modal && this.dialogDetail?.card.id === detail.card.id) { this.dialogDetail = latest; this.renderDialog(); }
          else if (this.visible && this.detail?.card.id === detail.card.id) { this.detail = latest; this.renderPreview(); }
        } catch { /* The original error remains visible. */ }
      }
    } finally {
      sourceElement?.removeAttribute('aria-busy');
      if (generation === this.generation) this.busy = false;
    }
  }

  reference(detail, label, {side, objectId, confirmation} = {}) {
    const sourceCard = this.dialogAnchor;
    if (this.dialog) this.closeDialog(false);
    if (this.mobile.matches && this.visible) this.closePreview(false);
    sourceCard?.scrollIntoView({block: 'nearest'});
    const ref = {cardId: detail.card.id, specRevision: detail.card.ref.specRevision, ...(side && {side}), ...(objectId && {objectId})};
    this.onReference(ref, label, detail.revision, confirmation);
  }

  renderPreview() {
    const detail = this.detail;
    const headingLabel = detail.card.ref.version ? `规格 V${detail.card.ref.version}` : `r${detail.card.ref.specRevision}`;
    const chooser = el('nav', {class: 'expense-tabs', 'aria-label': '项目预览'},
      ...[['prototype', '原型'], ['spec', '规格']].map(([key, text]) => el('button', {type: 'button',
        'aria-pressed': String(this.tab === key), on: {click: () => { this.tab = key; this.tabChangedFor = this.detail.card.id; this.renderPreview(); this.root.querySelector('[aria-pressed="true"]')?.focus({preventScroll: true}); }}}, text)));
    const close = actionButton('收起', () => this.closePreview());
    close.classList.add('expense-close');
    const historical = detail.currentCardId !== detail.card.id && (detail.status === 'stale' || detail.card.ref.version);
    const heading = el('header', {class: 'expense-preview-head'}, row(chooser,
      row(el('span', {class: 'expense-version', text: headingLabel}), close)),
      historical ? row(actionButton('回到工作版', () => void this.open(this.overview?.currentCardId ?? detail.currentCardId, {tab: this.tab}))) : null);
    const top = this.root.querySelector('.expense-preview-body')?.scrollTop ?? 0;
    const openOptions = this.root.querySelector('[data-side-options][open]')?.dataset.sideOptions;
    const body = el('div', {class: 'expense-preview-body'}, this.tab === 'spec' ? this.specification(detail) : this.prototype(detail));
    this.root.replaceChildren(heading, body);
    if (openOptions) this.root.querySelector('[data-side-options]')?.setAttribute('open', '');
    body.scrollTop = top;
  }

  prototype(detail) {
    return this.trialPanel(detail, 'project', '差旅报销单');
  }

  trialPanel(detail, side, heading) {
    const panel = detail.panels[side];
    const key = `${detail.card.id}:${side}`;
    const replay = this.replays.get(key);
    const trial = replay?.trial ?? panel.trial;
    const edit = this.edits.get(key) ?? {role: trial.role, amount: String(trial.sampleAmount)};
    this.edits.set(key, edit);
    const select = el('select', {'aria-label': `${heading}试用角色`, on: {change: event => { edit.role = event.target.value; }}},
      Object.entries(ROLES).map(([id, label]) => el('option', {value: id, selected: id === edit.role}, label)));
    const amount = el('input', {name: 'amount', type: 'number', min: '1', max: '99999999', step: '1', value: edit.amount,
      required: true, on: {input: event => { edit.amount = event.target.value; }}});
    const output = this.trialOutput(trial);
    if (output) {
      output.hidden = trial.role !== edit.role;
      select.addEventListener('change', () => { output.hidden = trial.role !== edit.role; });
    }
    const run = (operation, source) => void this.perform(detail, 'trial', {side, operation, role: edit.role,
      ...(operation === 'submit' && {amount: amount.valueAsNumber}), ...(replay && {steps: replay.steps})}, source);
    const [operation, label] = COMMANDS[trial.status] ?? ['read', '查询付款'];
    const outcome = trial.status === 'submitted';
    const feedbackObject = outcome ? panel.bindings.assignee : panel.bindings[operation] ?? panel.bindings.status;
    const feedbackLabel = `${outcome ? `${money(trial.amount)} · ${trialStateLabel(trial)}` : LABELS[feedbackObject] ?? '原型对象'} · r${panel.specRevision}`;
    const openBasis = () => this.openDependencies(detail, side, feedbackObject);
    const form = el('form', {class: 'expense-stack', on: {submit: event => { event.preventDefault(); run(operation, event.submitter); }}},
      el('div', {class: 'expense-inputs'}, el('label', {}, '试用角色', select),
        trial.status === 'draft' ? el('label', {}, '金额（元）', amount) : null),
      output,
      row(el('button', {type: 'submit', class: 'btn primary', dataset: {focusKey: `${side}-${operation}`}}, label),
        actionButton('重置试用', event => run('reset', event.currentTarget), {key: `${side}-reset` })),
      el('details', {class: 'expense-trace', dataset: {sideOptions: side}},
        el('summary', {text: '更多试用操作'}),
        row(operation !== 'read' ? actionButton('查询付款', event => run('read', event.currentTarget), {key: `${side}-read`}) : null,
          actionButton('查看依据', openBasis)),
        trial.trace.length ? el('ol', {'aria-label': '本栏操作记录'}, trial.trace.map(entry => el('li', {
          text: `${ROLES[entry.role]} · ${LABELS[entry.target] ?? entry.target} · ${entry.result === 'allowed' ? trialStateLabel(entry.after) : '操作被拒绝'}`,
        }))) : null));
    return el('section', {class: 'expense-surface expense-stack expense-trial', 'aria-label': heading, dataset: {side}},
      row(el('h3', {text: heading}), el('span', {class: 'expense-version', text: trial.id})),
      el('div', {class: 'expense-trial-policy'},
        side === 'project' && !panel.decision ? status('审批规则 · AI 暂定', 'attention') : null,
        note(policyText(panel.policy))),
      el('div', {class: 'expense-trial-result'},
        el('div', {role: 'status'}, trial.amount ? el('span', {class: 'expense-result-amount', text: money(trial.amount)}) : null,
          el('strong', {text: trialStateLabel(trial)})),
        actionButton('在对话里改', () => this.reference(detail, feedbackLabel, {side, objectId: feedbackObject}), {key: `${side}-reference`})),
      form);
  }

  trialOutput(trial) {
    const outcome = trial.outcome;
    if (!outcome) return null;
    if (outcome.status === 'denied') return el('p', {class: 'expense-error', role: 'alert', text: '当前角色或单据状态不满足此操作条件。'});
    if (outcome.operation !== 'read') return null;
    const record = outcome.rows?.[0];
    return el('p', {class: 'expense-outcome', role: 'status', text: record
      ? `${record.claimId} · 已付款${record.receipt ? ` · 凭证 ${record.receipt}` : ''}` : '当前单据尚无付款记录。'});
  }

  openDependencies(detail, side, initialId, anchor = document.activeElement) {
    const panel = detail.panels[side];
    const nodes = new Map(panel.graph.nodes.map(node => [node.id, node]));
    if (!nodes.has(initialId)) return;
    this.graphDialog?.remove();
    const label = id => {
      const node = nodes.get(id);
      const value = node && pointerValue(panel.rdl, node.path);
      const clause = panel.clauses[id];
      if (clause) {
        const template = clause.path.split('/').at(-1).replace(/_template\.md$/, '').replaceAll('_', ' ');
        return `${template} · ${clause.title}`;
      }
      return LABELS[id] ?? value?.name ?? ROLES[id] ?? id;
    };
    let focusId = initialId;
    let selectedEdge = null;
    const close = () => {
      dialog.close();
      dialog.remove();
      this.graphDialog = null;
      this.restoreAnchor(anchor);
    };
    const dialog = el('dialog', {class: 'expense-dialog expense-graph-dialog', 'aria-labelledby': 'expense-graph-title',
      on: {cancel: event => { event.preventDefault(); close(); }}});
    const diagram = el('div', {class: 'expense-graph-map', 'aria-label': '直接依赖关系'});
    const details = el('section', {class: 'expense-surface expense-stack', 'aria-label': '依赖详情', tabindex: '-1'});
    const wideGraph = matchMedia('(min-width: 1080px)');
    const returnToGraph = actionButton('返回关系图', () => (diagram.querySelector('[aria-pressed="true"]') ?? control).focus());
    returnToGraph.classList.add('expense-back-to-graph');
    const chooseNode = (id, focusDetails = true) => {
      focusId = id;
      selectedEdge = null;
      render();
      if (focusDetails) details.focus({preventScroll: wideGraph.matches});
    };
    const nodeButton = id => actionButton(label(id), () => chooseNode(id), {key: `node-${id}`});
    const renderDetails = () => {
      const node = nodes.get(focusId);
      const value = pointerValue(panel.rdl, node.path);
      const clause = panel.clauses[focusId];
      const sourceHref = clause && `/ui/knowledge/index.html?${new URLSearchParams({view: 'library', pid: this.projectId, source: clause.id})}`;
      const {from, to, kind, paths} = selectedEdge ?? {};
      details.replaceChildren(fragment(
        returnToGraph,
        el('h4', {text: selectedEdge ? `${label(from)} → ${label(to)}` : label(focusId)}),
        selectedEdge ? note(EDGES[kind]) : !clause && value?.text ? note(value.text) : null,
        selectedEdge ? el('ul', {class: 'expense-graph-paths'}, paths.map(path => el('li', {}, el('code', {text: path})))) : null,
        selectedEdge ? row(nodeButton(from), nodeButton(to)) : null,
        !selectedEdge && clause ? el('details', {open: true}, el('summary', {text: '该修订引用的模板条款'}),
          note(`${clause.path} · 第 ${clause.startLine}–${clause.endLine} 行`), el('pre', {text: clause.text}),
          el('a', {class: 'btn ghost small', href: sourceHref, target: '_blank', rel: 'noopener'}, '在模板库查看条款')) : null,
        !selectedEdge ? el('details', {}, el('summary', {text: '规格位置与条目'}),
          el('code', {text: node.path}), el('pre', {text: JSON.stringify(value, null, 2)})) : null));
    };
    const neighborColumn = (incoming) => {
      const groups = new Map();
      for (const edge of panel.graph.edges) {
        if ((incoming ? edge.to : edge.from) !== focusId) continue;
        const other = incoming ? edge.from : edge.to;
        if (!nodes.has(other) || other === focusId) continue;
        if (!groups.has(other)) groups.set(other, new Map());
        const group = groups.get(other);
        if (!group.has(edge.kind)) group.set(edge.kind, {from: edge.from, to: edge.to, kind: edge.kind, paths: []});
        group.get(edge.kind).paths.push(edge.path);
      }
      return el('section', {class: 'expense-graph-column'}, el('h4', {text: incoming ? '引用此对象' : '此对象依赖'}),
        groups.size ? [...groups].map(([other, edges]) => {
          const links = el('div', {class: 'expense-graph-links'}, [...edges.values()].map(edge => {
            const labelText = `${label(edge.from)} · ${EDGES[edge.kind]} · ${label(edge.to)}`;
            return el('button', {class: 'expense-graph-edge', type: 'button', 'aria-label': labelText, title: labelText,
              'aria-pressed': 'false', on: {click: event => {
                diagram.querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed', 'false');
                event.currentTarget.setAttribute('aria-pressed', 'true');
                selectedEdge = edge;
                renderDetails();
                details.focus({preventScroll: wideGraph.matches});
              }}}, incoming ? `${EDGES[edge.kind]} →` : `→ ${EDGES[edge.kind]}`);
          }));
          return el('div', {class: 'expense-graph-connection'}, incoming ? nodeButton(other) : links, incoming ? links : nodeButton(other));
        }) : note('无直接关系'));
    };
    const render = () => {
      diagram.replaceChildren(neighborColumn(true), el('div', {class: 'expense-graph-focus'},
        el('span', {class: 'expense-version', text: '当前对象'}), el('strong', {text: label(focusId)})), neighborColumn(false));
      renderDetails();
      if (![...control.options].some(option => option.value === focusId)) control.append(el('option', {value: focusId}, label(focusId)));
      control.value = focusId;
    };
    const choices = [...new Set([panel.bindings.submit, panel.bindings.approve, panel.bindings.pay, panel.bindings.read, panel.bindings.receipt, initialId])]
      .filter(id => nodes.has(id));
    const control = el('select', {'aria-label': '选择要查看的业务对象', on: {change: event => chooseNode(event.target.value, false)}},
      choices.map(id => el('option', {value: id, selected: id === initialId}, label(id))));
    dialog.append(el('header', {class: 'expense-dialog-head'}, row(el('h3', {id: 'expense-graph-title', text: '需求依赖图'}), actionButton('关闭依赖图', close)),
      row(el('label', {}, '业务对象', control), el('span', {class: 'expense-version', text: side === 'right' ? `新版候选 · 基于 r${panel.specRevision}` : `规格 r${panel.specRevision}`}))),
      el('div', {class: 'expense-dialog-body expense-dependency-body'}, diagram, details));
    render();
    document.body.append(dialog);
    this.graphDialog = dialog;
    dialog.showModal();
  }

  confirmActions(detail, action, disabled = false) {
    const command = CONFIRM[action];
    return row(actionButton(command, event => void this.perform(detail, action, {}, event.currentTarget), {primary: true, disabled, key: `confirm-${action}`}),
      actionButton('在对话里确认', () => this.reference(detail, `${titleFor(detail.card)} · r${detail.card.ref.specRevision}`, {confirmation: command}), {disabled}));
  }

  retests(detail) {
    return row(Object.entries(AREAS).filter(([area]) => detail.actions.includes(`retest-${area}`)).map(([area, name]) =>
      actionButton(`重验${name}场景`, event => void this.perform(detail, `retest-${area}`, {}, event.currentTarget), {primary: true})));
  }

  specification(detail) {
    const panel = detail.panels.project;
    const {evidence} = panel;
    return el('section', {class: 'expense-stack expense-spec'},
      row(el('h3', {text: detail.card.ref.version ? `阶段规格 V${detail.card.ref.version}` : '差旅报销阶段规格'}),
        detail.card.ref.version ? status('已验收') : detail.status === 'stale' ? status('历史修订') : null),
      el('section', {class: 'expense-surface expense-stack'}, el('h4', {text: '交付范围'}), note('员工提交报销、按金额分流审批、线下付款登记与按角色回看。'),
        el('h4', {text: '审批规则'}), note(policyText(panel.policy)), note(panel.decision ? `项目决定 ${panel.decision.id}` : 'AI 暂定 · 待项目确认'),
        el('h4', {text: '验收场景'}), el('ul', {}, Object.entries(AREAS).map(([area, name]) => el('li', {
          text: evidence?.[area] ? `${name} · ${evidence[area].cases.length} 项通过` : `${name} · 待验证`,
        }))),
        el('h4', {text: '下游验证'}), detail.pending.map(note)),
      detail.actions.includes('confirm-approval') ? this.confirmActions(detail, 'confirm-approval') : null,
      detail.actions.includes('accept-spec') ? this.confirmActions(detail, 'accept-spec') : null,
      detail.specCardId && detail.specCardId !== detail.card.id ? actionButton('打开验收卡', () => void this.open(detail.specCardId, {tab: 'spec'}), {primary: true}) : null,
      this.retests(detail),
      row(actionButton('打开需求依赖图', () => this.openDependencies(detail, 'project', panel.bindings.submit)),
        detail.card.ref.version ? el('a', {class: 'btn ghost small', href: this.endpoint(`baselines/${detail.card.ref.version}`),
          download: `aisep-spec-v${detail.card.ref.version}.json`}, '下载规格与证据') : null),
      el('details', {class: 'expense-surface expense-history'}, el('summary', {text: '依据与版本'}),
        el('div', {class: 'expense-stack'}, ...Object.entries(panel.pins).map(([id, pin]) => note(`${id === 'approval-routing' ? '审批边界' : '付款凭证'} ${pin.version}`)),
          detail.decisions.map(decision => el('section', {class: 'expense-stack'}, el('h4', {text: decision.supersedes ? `${decision.id} 取代 ${decision.supersedes}` : decision.id}),
            note(policyText(decision.policy)), note(decision.reason), decision.sourcesInChat.map(source => row(note(source.text), actionButton('定位原话', () => this.focusSource(source.sourceId)))))),
          Object.entries(evidence ?? {}).filter(([, result]) => result).map(([area, result]) => el('details', {},
            el('summary', {text: `${AREAS[area]}场景记录`}), el('ul', {}, result.cases.map(item => el('li', {text: item.title ?? item.id}))))),
          detail.baselines.length ? row(detail.baselines.map(baseline => actionButton(`规格 V${baseline.version}`, () => void this.open(baseline.cardId, {tab: 'spec'})))) : note('尚无已验收版本。'))));
  }

  renderDialog() {
    const detail = this.dialogDetail;
    const {card, impact} = detail;
    const comparison = detail.panels.left;
    const element = this.dialog;
    const scroll = element.querySelector('.expense-dialog-body')?.scrollTop ?? 0;
    const openOptions = new Set([...element.querySelectorAll('[data-side-options][open]')].map(item => item.dataset.sideOptions));
    const impacts = impact ? el('details', {class: 'expense-surface expense-history', open: !comparison},
      el('summary', {text: '变更影响'}), el('div', {class: 'expense-stack'},
      impact.retainedDecisionId ? note(`现行决定 ${impact.retainedDecisionId}${comparison ? ' · 采用候选时记录新决定' : ' · 沿用'}`) : null,
      impact.inheritEvidence.length ? note(`沿用${impact.inheritEvidence.map(area => AREAS[area]).join('、')}证据`) : null,
      impact.reopen.length ? note(`需重新验证${impact.reopen.map(area => AREAS[area]).join('、')}场景`) : null)) : null;
    const action = detail.actions.find(item => item === 'adopt-policy' || item === 'apply-update');
    const oldHeading = `旧版 · ${detail.status === 'pending' ? '现行 ' : ''}r${card.ref.specRevision}`;
    const newHeading = detail.resolution?.action === 'adopt-policy' ? '新版 · 已采用' : detail.status === 'pending' ? '新版 · 待采用' : '新版 · 候选';
    const body = el('div', {class: 'expense-dialog-body expense-stack'},
      comparison ? el('div', {class: 'expense-compare'},
        this.trialPanel(detail, 'left', oldHeading), this.trialPanel(detail, 'right', newHeading)) : null,
      impacts,
      detail.source ? el('details', {class: 'expense-surface expense-history'}, el('summary', {text: '变更依据'}),
        row(note(detail.source.text), actionButton('定位原话', () => this.focusSource(detail.source.sourceId)))) : null,
      detail.status === 'stale' ? note(`此卡引用历史修订。当前工作版为 r${detail.workRevision}。`) : null,
      detail.resolution?.action === 'keep-current' ? note('已保留现行规则。') : null,
      ['adopt-policy', 'apply-update'].includes(detail.resolution?.action) ? row(note(`已应用到 r${detail.resolution.specRevision}`),
        actionButton('打开工作版', () => void this.open(this.overview?.currentCardId ?? detail.currentCardId))) : null);
    element.classList.toggle('expense-comparison-dialog', Boolean(comparison));
    element.replaceChildren(el('header', {class: 'expense-dialog-head expense-stack'},
      row(el('h3', {id: 'expense-dialog-title', text: titleFor(card)}), actionButton('返回对话', () => this.closeDialog())),
      comparison ? note(`用相同的 ${money(detail.sampleAmount)} 样例分别提交两侧，观察审批去向。`) : null,
      detail.release ? note(`${detail.release.id === 'approval-routing' ? '审批边界' : '付款凭证'} ${detail.release.version}`) : null), body,
      el('footer', {class: 'expense-dialog-foot'},
        action === 'adopt-policy' && !detail.readyToAdopt ? note(`请在两侧分别提交 ${money(detail.sampleAmount)} 的单据。`) : null,
        action ? this.confirmActions(detail, action, action === 'adopt-policy' && !detail.readyToAdopt) : null,
        detail.actions.includes('preview-update') ? actionButton('查看影响', event => void this.perform(detail, 'preview-update', {}, event.currentTarget), {primary: true}) : null,
        card.kind === 'update' && detail.resolution?.targetCardId ? actionButton('打开升级候选', () => void this.open(detail.resolution.targetCardId)) : null,
        detail.actions.includes('keep-current') ? actionButton('保留旧版', event => void this.perform(detail, 'keep-current', {}, event.currentTarget)) : null,
        detail.actions.includes('recompute') ? actionButton('按当前修订重算', event => void this.perform(detail, 'recompute', {}, event.currentTarget)) : null));
    for (const options of body.querySelectorAll('[data-side-options]')) options.open = openOptions.has(options.dataset.sideOptions);
    body.scrollTop = scroll;
  }
}
