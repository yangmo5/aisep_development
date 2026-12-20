import {relationCaption} from '../studio/relation-presentation.js';
import {populateParticipants} from '../studio/trial-caption.js';
import {trialRoleChoices, trialRoleName, trialRoleRequest, serverSuppliedInput} from '../shared/trial-roles.js?v=20261214bindings';
import {showTrialTextLimit} from '../shared/trial-text.js';

// Each panel keeps its own version, endpoint, inputs and in-flight operation.
export function mountPrototypeTrials({root, project, comparison, api, presentation, initialOperationId, onReference, translation, onTrialChanged}) {
  const el = (tag, text, className) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  };
  const button = (label, handler) => {
    const node = el('button', label, 'btn small');
    node.type = 'button';
    node.addEventListener('click', handler);
    return node;
  };
  root.className = comparison ? 'requirements-trials comparison' : 'requirements-trials';
  const base = `/api/projects/${encodeURIComponent(project)}/requirement-space/trials`;
  const zh=translation?.locale==='zh-CN',tr=(cn,en)=>zh?cn:en;
  const caption=text=>zh?relationCaption(text,translation):text;
  const labels = zh?{allowed:'已执行',denied:'已拒绝',blocked:'未执行'}:{allowed: 'Executed', denied: 'Denied', blocked: 'Blocked'};
  const sides = [['old', tr('原版试用','Previous version trial')], ['new', tr('新版试用','Candidate trial')]];
  if (presentation?.comparison?.oldFirst === false) sides.reverse();
  for (const [side, heading] of comparison ? sides : [[null, tr('试用流程','Try the workflow')]]) {
    const url = side ? `${base}?${new URLSearchParams({comparison, side})}` : base;
    const panel = el('section', undefined, 'hci-card trial-side');
    panel.dataset.side = side ?? 'working';
    panel.dataset.testid = 'hci-prototype';
    const content = el('div', tr('正在加载原型…','Loading prototype…'), 'hci-card-body');
    const status = el('div', '', 'trial-status');
    status.setAttribute('role', 'status');
    panel.append(el('h2', heading, 'hci-card-title'), content, status);
    root.append(panel);
    let state, selected = initialOperationId, busy = false, retry;
    const drafts = new Map();
    const ttl = value => value === null || value === undefined ? '—' : typeof value === 'object' ? JSON.stringify(value) : String(value);
    const post = async operation => {
      if (busy || !state) return;
      busy = true;
      content.inert = true;
      status.replaceChildren();
      const payload = retry ?? {...operation, version: state.version, expectedRevision: state.revision, requestId: crypto.randomUUID()};
      try {
        state = await api(url, {method: 'POST', body: payload});
        retry = null;
        if (payload.kind === 'reset') { drafts.clear(); selected = null; }
        if (payload.kind === 'role' || payload.kind === 'persona') selected = null;
        render();
        onTrialChanged?.(state,side);
      } catch (error) {
        if (['TRIAL_STALE','TRIAL_ROLE_STALE','TRIAL_CONTEXT_STALE'].includes(error.code)) {
          retry = null;
          await load();
          status.textContent = error.message;
        } else {
          retry = payload;
          status.append(el('span', error.message), button(tr('重试','Retry'), () => void post(payload)));
        }
      } finally { content.inert = false; busy = false; }
    };
    function render() {
      const role = el('select');
      const persona = state.mode === 'persona', zh = translation?.locale === 'zh-CN';
      const label = persona ? (zh ? '模拟用户' : 'Preview user') : (zh ? '试用角色' : 'Trial role');
      role.setAttribute('aria-label', label);
      if (persona) {
        for (const user of state.personas) role.append(new Option(user.label || user.personaId, user.personaId, false, user.personaId === state.personaId));
        role.addEventListener('change', () => void post({kind:'persona',personaId:role.value}));
      } else if(state.participants){
        populateParticipants(role,state,null,translation??{locale:'en'},post);
      } else {
        for (const choice of trialRoleChoices(state)) role.append(new Option(caption(trialRoleName(choice, translation)), choice.id ?? '', false, choice.selected));
        role.addEventListener('change', () => void post(trialRoleRequest(role.value)));
      }
      const tools = el('div', undefined, 'trial-tools');
      const roleLabel = el('label', label);
      roleLabel.append(role);
      tools.append(roleLabel, button(tr('重置','Reset'), () => void post({kind: 'reset'})));
      const choices = el('div', undefined, 'trial-operations');
      const operations = [...state.commands.map(operation => ({...operation, kind: 'command'})), ...state.queries.map(operation => ({...operation, kind: 'query'}))];
      if (!operations.some(operation => operation.id === selected)) {
        const roles = persona ? state.persona?.roleIds ?? [] : [state.roleId];
        selected = operations.find(operation => !operation.allowedRoles.length || operation.allowedRoles.some(id => roles.includes(id)))?.id;
      }
      for (const operation of operations) {
        const choice = button(caption(operation.name), () => { selected = operation.id; render(); });
        choice.dataset.operationId = operation.id;
        choice.setAttribute('aria-pressed', String(operation.id === selected));
        const audiences = operation.allowedRoles.map(id => state.roles.find(role => role.id === id)?.name ?? id);
        if (audiences.length) choice.title = tr(`可操作角色 · ${audiences.map(caption).join('、')}`,`Allowed roles · ${audiences.join(', ')}`);
        choices.append(choice);
      }
      const active = operations.find(operation => operation.id === selected);
      content.replaceChildren(tools);
      if (state.provisional.length) {
        const disclosure = el('details', undefined, 'trial-proposal');
        disclosure.append(el('summary', `${tr('暂定规则','Provisional rules')} · ${state.provisional.length}`));
        for (const rule of state.provisional) disclosure.append(el('p', `${caption(rule.label)}${rule.basis?.rationale ? ` · ${caption(rule.basis.rationale)}` : ''}`));
        content.append(disclosure);
      }
      content.append(choices);
      if (active) {
        const form = el('form', undefined, 'trial-form');
        const key = JSON.stringify([state.version, state.personaId ?? state.roleId ?? null, state.participant, active.id]);
        const values = drafts.get(key) ?? {...state.inputs[active.id]};
        drafts.set(key, values);
        const isBound = serverSuppliedInput(state,active.kind);
        for (const field of active.inputs) {
          if (isBound(field)) {
            form.append(el('small',`${caption(field.name)} · ${zh ? '由服务提供' : 'Supplied by the server'}`));
            continue;
          }
          const label = el('label', `${caption(field.name)}${presentation?.businessControls?.unitsInLabels !== false && field.unit && field.unit !== '1' ? ` (${translation?.term?.('unit',field.unit)??field.unit})` : ''}`);
          const input = el('input');
          input.name = field.id;
          input.type = field.type === 'integer' ? 'number' : field.type === 'bool' ? 'checkbox' : 'text';
          if (input.type === 'number') input.step = '1';
          input.required = !field.nullable && input.type !== 'checkbox' && (input.type !== 'text' || field.nonEmpty === true);
          if (input.type === 'checkbox') input.checked = values[field.id] === true;
          else input.value = values[field.id] ?? '';
          input.addEventListener('input', () => { values[field.id] = input.type === 'checkbox' ? input.checked : input.type === 'number' ? (input.value === '' ? null : input.valueAsNumber) : input.value; });
          label.append(input);
          showTrialTextLimit(label, input, field, translation?.locale);
          form.append(label);
        }
        const execute = el('button', active.kind === 'query' ? tr('查询','Query') : tr('执行','Run'), 'btn primary');
        execute.type = 'submit';
        form.append(execute, button(tr('引用此操作','Reference object'), () => onReference({objectId: active.id, quote: active.name, workingHash: state.working.hash})));
        form.addEventListener('submit', event => {
          event.preventDefault();
          const input = Object.fromEntries(active.inputs.filter(field=>!isBound(field)).map(field => [field.id, values[field.id] ?? (field.type === 'bool' ? false
            : field.type === 'text' && !field.nullable ? '' : null)]));
          void post({kind: active.kind, [`${active.kind === 'command' ? 'action' : 'query'}Id`]: active.id,
            ...(persona ? {contextHash:state.contextHash} : {roleId:state.roleId,participant:state.participant}), input});
        });
        content.append(form);
      }
      const last = state.last;
      if (last) {
        const result = el('div', undefined, 'trial-result');
        result.setAttribute('aria-live', 'polite');
        result.append(el('strong', `${caption(last.label)} · ${labels[last.status] ?? last.status}`));
        for (const message of last.notices?.length ? last.notices : last.reasonCodes ?? []) result.append(el('p', caption(message)));
        if (last.rows) {
          const columns = state.queries.find(query => query.id === last.operationId)?.columns ?? [];
          const table = el('table');
          const header = table.createTHead().insertRow();
          for (const column of columns) { const th = el('th', caption(column.name)); th.scope = 'col'; header.append(th); }
          const tbody = table.createTBody();
          for (const row of last.rows) {const tr = tbody.insertRow(); for (const column of columns) tr.insertCell().textContent = ttl(row[column.id]);}
          if (last.rows.length) result.append(table);
          else result.append(el('p', tr('暂无记录。','No records.')));
        }
        content.append(result);
      }
      if (state.facts.length) {
        const summary = el('dl', undefined, 'trial-facts');
        for (const fact of state.facts) summary.append(el('dt', caption(fact.name)), el('dd', ttl(fact.value)));
        content.append(summary);
      }
      const history = el('details');
      history.append(el('summary', `${tr('操作历史','Activity')} · ${state.history.length}`));
      const log = el('ol');
      for (const entry of state.history) log.append(el('li', `${caption(entry.label)} · ${labels[entry.status] ?? entry.status}${entry.before === entry.after ? tr(' · 记录未变',' · State unchanged') : ''}`));
      history.append(log);
      content.append(history);
    }
    async function load() {
      try {
        state = await api(url);
        if (presentation && state.presentation.version !== presentation.version) throw new Error(tr('显示方案已变化，请刷新项目。','The presentation reference changed. Refresh the workspace.'));
        render();
        onTrialChanged?.(state,side);
      }
      catch (error) { content.textContent = error.message; }
    }
    void load();
  }
}
