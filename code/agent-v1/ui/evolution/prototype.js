export function el(tag, className, text) {
  const item = document.createElement(tag);
  if (className) item.className = className;
  if (text !== undefined) item.textContent = text;
  return item;
}
export function button(label, action, {className = '', disabled = false, type = 'button', title} = {}) {
  const item = el('button', className, label);
  item.type = type;
  item.disabled = disabled;
  if (title) item.title = title;
  if (action) item.addEventListener('click', action);
  return item;
}
export const formatMoney = value => new Intl.NumberFormat('zh-CN', {style: 'currency', currency: 'CNY'}).format(value / 100);
const monetary = unit => unit === 'CNY-cent' || unit === 'CNY-cent/item';
const statusText = {allowed: '已执行', denied: '已拒绝', blocked: '无法执行'};
const words = {orderId: '订单号', requestId: '请求编号', quantity: '数量', delivered: '已交付', amount: '应收', unitPrice: '单价',
  contact: '事件时联系人', currentContact: '当前联系人', remaining: '待交付'};
const examples = {'accept.orderId': 'O1', 'accept.quantity': '10', 'accept.unitPrice': '100.00', 'replenish.quantity': '4',
  'ship.requestId': 'S1', 'ship.orderId': 'O1', 'ship.quantity': '6', 'ship.contact': '林宁', 'contact.orderId': 'O1', 'contact.name': '周岚'};
const roleName = (view, id) => view.roles.find(role => role.id === id)?.name ?? id;

function recover(key) {
  try { return JSON.parse(localStorage.getItem(key)) ?? {}; }
  catch { return {}; }
}
function remember(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Storage is an optional browser convenience. */ }
}
function inputValue(value, field) {
  if (value === '' && field.nullable) return null;
  if (field.type !== 'integer') return value;
  if (!monetary(field.unit)) return /^-?\d+$/u.test(value) ? Number(value) : value;
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/u.exec(value);
  if (!match) return value;
  const [, sign, amount, decimal = ''] = match;
  const cents = Number(amount) * 100 + Number(decimal.padEnd(2, '0'));
  return sign ? -cents : cents;
}
function valueDisplay(value, column) {
  if (value == null) return '空值';
  if (monetary(column.unit)) return formatMoney(value);
  if (column.unit === 'item') return `${value} 件`;
  return String(value);
}
function renderRows(query, rows) {
  const wrap = el('div', 'query-records');
  if (!rows.length) return el('p', 'empty-inline', '当前没有匹配记录。');
  const columns = query.columns.map(column => ({...column, name: words[column.id] ?? column.name ?? column.id}));
  if (query.id === 'query.order.history') columns.push({id: 'remaining', name: words.remaining, unit: 'item'});
  const scroll = el('div', 'table-scroll');
  scroll.tabIndex = 0;
  scroll.setAttribute('aria-label', query.name);
  const table = el('table', 'records');
  const header = el('thead');
  const names = el('tr');
  for (const column of columns) {const name = el('th', '', column.name); name.scope = 'col'; names.append(name);}
  header.append(names);
  const body = el('tbody');
  for (const row of rows) {
    const tr = el('tr');
    for (const column of columns) {
      const value = column.id === 'remaining' ? row.quantity - row.delivered : row[column.id];
      tr.append(el('td', monetary(column.unit) || column.unit === 'item' ? 'numeric' : '', valueDisplay(value, column)));
    }
    body.append(tr);
  }
  table.append(header, body);
  scroll.append(table);
  wrap.append(scroll);
  if (query.id === 'query.receivable.history') wrap.append(el('p', 'total', `应收合计 ${formatMoney(rows.reduce((value, row) => value + row.amount, 0))}`));
  return wrap;
}
function fieldsValue(fields, form) {
  const data = new FormData(form);
  return Object.fromEntries(fields.map(field => [field.id, inputValue(String(data.get(field.id) ?? ''), field)]));
}

export function mountTrial(root, {label, target, project, cacheScope = '', get, post, onObject, onStatus}) {
  const key = `aisep-evolution-trial:${project}:${target.comparison ?? 'working'}:${target.side ?? ''}:${cacheScope}`;
  let ui = recover(key);
  let model = null;
  let busy = false;
  let error = null;
  let pending = null;
  function rememberUi(next) {ui = {...ui, ...next}; remember(key, ui);}
  const mutate = async change => {
    if (busy || !model) return;
    busy = true;
    error = null;
    pending = change ?? pending;
    const request = pending.requestId ? pending : {...pending, requestId: crypto.randomUUID(), version: model.version, expectedRevision: model.revision};
    pending = request;
    paint();
    try {
      const next = await post(target, request);
      if (request.kind === 'reset') {ui = {}; remember(key, ui);}
      model = next;
      pending = null;
    } catch (issue) {
      error = issue.message;
      if (issue.status) pending = null;
      if (issue.status === 409) model = await get(target).catch(() => model);
    } finally {
      busy = false;
      if (root.isConnected) paint();
    }
  };
  function paint() {
    if (!root.isConnected) return;
    if (!model) {root.replaceChildren(el('p', 'muted', error ?? '原型准备中…')); return;}
    const header = el('header', 'trial-head');
    const identity = el('div', 'trial-identity');
    const roleRule = model.assignment['hole.shipment.partial'] === 'alternative.shipment.partial' ? '允许分批' : '整单发货';
    identity.append(el('h3', '', `${label} · r${model.working.revision}`), el('p', 'muted', `${roleRule} · ${model.version.slice(0, 10)}`));
    identity.title = model.version;
    const actions = el('div', 'trial-head-actions');
    const role = el('select');
    role.setAttribute('aria-label', `${label}角色`);
    for (const {id, name} of model.roles) {const option = el('option', '', name); option.value = id; role.append(option);}
    role.value = model.roleId;
    role.disabled = busy;
    role.addEventListener('change', () => mutate({kind: 'role', roleId: role.value}));
    actions.append(role, button('复位', () => mutate({kind: 'reset'}), {disabled: busy, title: '复位该侧试用世界与表单'}));
    header.append(identity, actions);
    const content = el('div', 'trial-body');
    const fact = model.facts.find(fact => fact.id === 'field.stock.onHand');
    const stamp = el('div', 'state-strip');
    stamp.append(el('span', '', `当前角色 ${roleName(model, model.roleId)}`));
    if (fact) stamp.append(el('strong', '', `实物库存 ${fact.value} 件`));
    stamp.append(el('span', 'world', `世界 ${model.worldHash.slice(0, 10)}`));
    stamp.lastChild.title = model.worldHash;
    content.append(stamp);
    const allowed = model.commands.filter(command => command.allowedRoles.includes(model.roleId));
    const operation = allowed.find(item => item.id === ui.operation) ?? allowed[0];
    if (operation) {
      const block = el('section', 'operation');
      const title = el('div', 'section-line');
      title.append(el('h4', '', '业务操作'), button('引用命令', () => onObject(operation.id, target), {className: 'link-button'}));
      block.append(title);
      if (allowed.length > 1) {
        const menu = el('div', 'operation-tabs');
        for (const item of allowed) {
          const tab = button(item.name, () => {rememberUi({operation: item.id}); paint();}, {disabled: busy});
          tab.setAttribute('aria-pressed', String(item.id === operation.id));
          menu.append(tab);
        }
        block.append(menu);
      }
      const form = el('form', 'command-form');
      const fields = el('div', 'command-fields');
      for (const field of operation.inputs) {
        const label = el('label', 'field');
        const unit = monetary(field.unit) ? '（元）' : field.unit === 'item' ? '（件）' : '';
        label.append(el('span', '', `${field.name}${unit}`));
        const input = el('input');
        input.name = field.id;
        input.required = !field.nullable;
        input.disabled = busy;
        input.autocomplete = 'off';
        if (field.type === 'integer') input.inputMode = monetary(field.unit) ? 'decimal' : 'numeric';
        const prior = model.inputs[operation.id]?.[field.id];
        input.value = ui.inputs?.[field.id] ?? (prior == null ? examples[field.id] ?? '' : monetary(field.unit) ? (prior / 100).toFixed(2) : String(prior));
        input.addEventListener('input', () => rememberUi({operation: operation.id, inputs: {...ui.inputs, [field.id]: input.value}}));
        label.append(input);
        fields.append(label);
      }
      const execute = button(operation.name, null, {type: 'submit', className: 'primary', disabled: busy});
      form.append(fields, execute);
      form.addEventListener('submit', event => {
        event.preventDefault();
        mutate({kind: 'command', actionId: operation.id, input: fieldsValue(operation.inputs, form)});
      });
      block.append(form);
      content.append(block);
    }
    const queryBlock = el('section', 'queries');
    queryBlock.append(el('h4', '', '查询业务记录'));
    const queryActions = el('div', 'query-actions');
    for (const query of model.queries) queryActions.append(button(query.name, () => mutate({kind: 'query', queryId: query.id, input: {}}), {disabled: busy}));
    queryBlock.append(queryActions);
    content.append(queryBlock);
    if (model.last) {
      const current = model.last;
      const result = el('div', `trial-result ${current.status}`);
      result.setAttribute('role', 'status');
      result.append(el('strong', '', `${current.label} · ${statusText[current.status] ?? current.status}`));
      if (current.reasonCodes?.length) result.append(el('code', '', current.reasonCodes.join(' · ')));
      const notice = current.notices?.join(' ') || current.diagnostics?.map(item => item.message).join(' ') ||
        (current.reasonCodes.includes('ROLE_DENIED') ? '当前角色无查询权限。' : current.before === current.after ? '业务状态保持。' : '业务状态已更新。');
      result.append(el('p', '', notice));
      if (current.kind === 'query' && current.status === 'allowed') {
        const query = model.queries.find(query => query.id === current.operationId);
        result.append(renderRows(query, current.rows));
      }
      content.append(result);
    }
    if (error) {
      const problem = el('div', 'trial-result blocked', error);
      problem.setAttribute('role', 'alert');
      if (pending) problem.append(button('重试本操作', () => mutate(null)));
      content.append(problem);
    }
    const history = el('details', 'trial-history');
    history.append(el('summary', '', `操作记录 · ${model.history.length}`));
    for (const entry of [...model.history].reverse()) {
      const detail = el('div', 'history-item');
      detail.append(el('strong', '', `${roleName(model, entry.roleId)} · ${entry.label}`), el('span', `tag ${entry.status}`, statusText[entry.status] ?? entry.status),
        el('code', 'muted', `${entry.before.slice(0, 10)} → ${entry.after.slice(0, 10)}`));
      history.append(detail);
    }
    if (!model.history.length) history.append(el('p', 'muted', '此侧还没有试用操作。'));
    content.append(history);
    root.replaceChildren(header, content);
    if (busy) root.setAttribute('aria-busy', 'true'); else root.removeAttribute('aria-busy');
  }
  paint();
  get(target).then(value => {model = value; paint();}).catch(issue => {error = issue.message; paint(); onStatus?.(issue.message, 'error');});
}
