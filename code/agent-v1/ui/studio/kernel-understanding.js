// Display vocabulary only. Rule membership, conditions and outcomes always come from the contract.
const names = {
  visitor:'访问者', guest:'访客', member:'成员', outsider:'外部人员', outside:'外部人员', user:'用户', admin:'管理员',
  student:'学生', teacher:'老师', classmate:'同学', author:'作者', reader:'读者', librarian:'馆员',
  post:'发布', send:'发送', create:'新增', insert:'新增', add:'添加', delete:'删除', remove:'删除', update:'更新',
  approve:'通过', reject:'拒绝', review:'审核', publish:'发布', list:'查看', view:'查看', read:'查看',
  message:'留言', messages:'留言', note:'记录', entry:'记录', book:'图书', loan:'借阅', title:'标题',
  status:'状态', state:'状态', text:'正文', body:'正文', content:'内容', pending:'待审核', approved:'已通过',
  published:'已发布', rejected:'已拒绝', _createdBy:'创建人', _createdAt:'创建时间', _id:'编号', _rev:'修订号',
};
export function label(value, zh) {
  const id = String(value);
  if (zh && Object.hasOwn(names, id)) return names[id];
  return id.replace(/([a-z])([A-Z])/gu, '$1 $2').split(/[ _]+/u).map(part => {
    const key = part.toLowerCase();
    return zh && Object.hasOwn(names, key) ? names[key] : part;
  }).join(zh ? '' : ' ');
}
const operators = { eq:'=', ne:'≠', gt:'>', gte:'≥', lt:'<', lte:'≤', add:'+', sub:'−', mul:'×', div:'÷' };
export function recordLabel(reference, zh) {
  const { quote, entity } = reference;
  return entity && quote?.startsWith(`${entity} #`) ? label(entity, zh) + quote.slice(entity.length) : quote;
}
export function kernelReply(turn, kernel, tr) {
  if (!kernel || turn.status !== 'note') return;
  const accepted = [kernel.current, ...kernel.history].find(v => v?.request === turn.requestId);
  if (accepted) return tr(`已采用改动，保存为 V${accepted.number}。`, `Changes adopted as V${accepted.number}.`);
  return kernel.preview?.request === turn.requestId
    ? tr('请在右侧预览改动，试用后选择采用或放弃。','Try the preview on the right, then adopt or discard it.')
    : tr('这次改动未采用。','These changes were not adopted.');
}
function flag(name, value, zh) {
  if (zh && name === '已通过') return value ? name : '未通过';
  return `${name} ${zh ? value ? '是' : '否' : value ? 'yes' : 'no'}`;
}
function expression(value, role, zh) {
  if (!Array.isArray(value)) return typeof value === 'string' ? label(value, zh) : value;
  const [op, ...args] = value;
  const word = (cn, en) => zh ? cn : en;
  const parts = args.map(v => expression(v, role, zh));
  const [a,b,c] = parts;
  switch (op) {
    case 'row': case 'input': return a;
    case 'actor.id': return word('本人','self');
    case 'actor.hasRole': return args[0] === role;
    case 'actor.attr': return word('本人','my ') + a;
    case 'now': return word('现在','now');
    case 'not': return args[0]?.[0] === 'row' ? flag(a, false, zh) : typeof a === 'boolean' ? !a : word('不满足','not ') + `(${a})`;
    case 'if': return typeof a === 'boolean' ? a ? b : c : word(`若${a}则${b}，否则${c}`,`if ${a} then ${b}, else ${c}`);
    case 'and': case 'or': {
      const any = op === 'or';
      if (parts.includes(any)) return any;
      const conditions = parts.filter(p => p !== !any);
      return conditions.length ? conditions.join(any ? word(' 或 ',' or ') : word(' 且 ',' and ')) : !any;
    }
    case 'eq':
      if (args[0]?.[0] === 'row' && args[0][1] === '_createdBy' && args[1]?.[0] === 'actor.id') return word('本人创建','Created by me');
      return `${a} = ${b}`;
    case 'gt':
      if (args[0]?.[0] === 'len' && b === 0) return expression(args[0][1], role, zh) + word('非空',' is not empty');
      return `${a} > ${b}`;
    case 'len': return word(`${a}长度`,`length of ${a}`);
    case 'count': case 'exists': case 'sum': {
      const verb = zh ? { count:'数量', exists:'存在', sum:'合计' }[op] : op;
      return `${verb}(${a}${b === true ? '' : `, ${b}`}${c === undefined ? '' : `, ${c}`})`;
    }
    case 'in': return `${a} ${word('属于','in')} ${parts.slice(1).join(' / ')}`;
    default: return Object.hasOwn(operators, op) ? `${a} ${operators[op]} ${b}` : `${op}(${parts.join(', ')})`;
  }
}

export function ruleRows({ contract, changes = [] }, zh = true, previous) {
  const prior = previous && ruleRows(previous, zh);
  const word = (cn, en) => zh ? cn : en;
  const rows = [];
  for (const role of contract.roles) {
    const expr = v => expression(v, role, zh);
    for (const group of ['commands','queries']) for (const rule of contract[group]) {
      if (!rule.roles.includes(role)) continue;
      const read = group === 'queries';
      const condition = expr((read ? rule.where : rule.guard) ?? true);
      const action = read ? word('查看','View ') + label(rule.entity, zh) : label(rule.id, zh);
      const effects = (rule.effects ?? []).map(effect => {
        const values = Object.entries(effect.set ?? {}).filter(([,v]) => !(Array.isArray(v) && v[0] === 'input'))
          .map(([field, value]) => {
            const result = expr(value), name = label(field, zh);
            return typeof result === 'boolean' ? flag(name, result, zh) : `${name} ${result}`;
          });
        return [label(effect.op, zh) + word('', ' ') + label(effect.entity, zh), ...values].join(' · ');
      });
      const result = read ? rule.fields.filter(f => !f.startsWith('_')).map(f => label(f,zh)).join(' / ') || word('记录编号','IDs')
        : effects.join('、') || word('按自定义规则处理','Custom rule');
      rows.push({ id: rule.id, role, action, result, condition: condition === true ? read ? word('全部记录','All records') : word('无额外条件','No other condition')
        : condition === false ? word('不可用','Unavailable') : condition,
        changed: changes.some(c => c.group === group && c.id === rule.id), sources: rule.sources });
    }
  }
  // A shared operation can change for just one role. Only highlight changed projections.
  if (prior) for (const row of rows) {
    const old = prior.find(r => r.role === row.role && r.id === row.id);
    if (old && old.action === row.action && old.result === row.result && old.condition === row.condition) row.changed = false;
  }
  return rows;
}

const node = (tag, text, cls) => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  return el;
};
function disagreementPanel(check, tr) {
  const zh = tr(true,false);
  const warning = node('section', null, 'kernel-changes');
  warning.dataset.kernelDisagreements = '';
  warning.append(node('strong',tr('规则未对齐','Unresolved rules') + ' · ' +
    tr(`独立验收通过 ${check.passed}/${check.total} 项`, `${check.passed}/${check.total} independent cases passed`)));
  const quotes = new Set(check.disagreements.flatMap(d => d.sources));
  for (const quote of quotes) warning.append(node('p', quote));
  const details = node('details');
  details.append(node('summary', tr('核对预期与实测','Compare expected and observed results')));
  function outcome(value) {
    if (value.rows) return value.rows.length ? value.rows.map(row => Object.entries(row)
      .map(([k,v]) => `${label(k,zh)} ${v}`).join(' · ')).join(' / ') : tr('无可见记录','No visible records');
    if (value.code) return tr('拒绝或失败','Rejected or failed') + ` (${value.code})`;
    if (value.status === 'ok') return tr('成功','Succeeded') + ` #${value.id}`;
    return tr('载入初始记录','Load initial records');
  }
  for (const item of check.disagreements) {
    const actor = item.actor ? `${item.actor.roles.map(r => label(r,zh)).join('/')} ${item.actor.id}` : '';
    const action = item.query ? tr('查看','Read ') + label(item.query,zh) : label(item.command ?? '',zh);
    const step = item.step ? tr(`第 ${item.step} 步`, `Step ${item.step}`) : tr('初始状态','Initial state');
    details.append(node('strong',`${item.scenario} · ${step} · ${actor} ${action}`),
      node('p',tr('预期','Expected') + ' · ' + outcome(item.expected)),
      node('p',tr('实测','Observed') + ' · ' + outcome(item.actual)));
  }
  warning.append(details);
  return warning;
}

export function understanding(spec, tr, old, preview = false) {
  const zh = tr(true,false);
  const panel = node('section', null, 'kernel-summary');
  const heading = tr('项目理解','Project understanding') + ' · ' + (preview ? tr('预览','Preview') : `V${spec.number}`);
  panel.setAttribute('aria-label', heading);
  panel.append(node('h3', heading));
  if (spec.verification?.aligned === false) panel.append(disagreementPanel(spec.verification, tr));
  const rows = ruleRows(spec, zh, old), previous = old ? ruleRows(old, zh) : [];
  const changes = [];
  for (const row of rows) {
    const before = previous.find(r => r.role === row.role && r.id === row.id);
    if (!row.changed || !before) continue;
    const delta = [];
    if (before.condition !== row.condition) delta.push(`${before.condition} → ${row.condition}`);
    if (before.result !== row.result) delta.push(`${before.result} → ${row.result}`);
    if (delta.length) changes.push(`${label(row.role, zh)} · ${row.action} — ${delta.join(' · ')}`);
  }
  const changed = spec.changes.map(c => ({added:tr('新增','Added '), removed:tr('移除','Removed '), changed:tr('调整','Changed ')}[c.kind] + label(c.id, zh)));
  if (changed.length) panel.append(node('p', tr('本轮变化','Changes') + ' · ' + (changes.length ? changes : changed).join('、'), 'kernel-changes'));
  const table = node('table');
  const head = table.createTHead().insertRow();
  for (const title of [tr('角色','Role'),tr('动作','Action'),tr('条件','When'),tr('结果','Result')]) head.append(node('th', title));
  const body = table.createTBody();
  for (const row of rows) {
    const line = body.insertRow();
    if (row.changed) line.className = 'changed';
    for (const text of [label(row.role,zh), row.action, row.condition, row.result]) line.insertCell().textContent = text;
  }
  const details = node('details');
  details.append(node('summary',tr('查看规则依据','View sources')));
  for (const item of spec.contract.sources) details.append(node('p', item.text));
  panel.append(table, details);
  return panel;
}

export function renderKernelSummary(log, kernel, tr) {
  const active = kernel.preview ?? kernel.current;
  if (!active) return;
  const history = [...kernel.history, ...(kernel.preview ? [kernel.current] : [])];
  const existing = log.querySelector('[data-kernel-current]');
  if (existing?.dataset.kernelCurrent === kernel.session && existing.lang === tr('zh','en') && existing === log.lastElementChild) return;
  const expanded = new Set([...log.querySelectorAll('[data-kernel-history][open]')].map(e => e.dataset.kernelHistory));
  for (const entry of log.querySelectorAll('[data-kernel-history],[data-kernel-current]')) entry.remove();
  for (const [i, spec] of history.entries()) {
    const detail = node('details', null, 'kernel-history');
    detail.dataset.kernelHistory = String(spec.number);
    detail.open = expanded.has(detail.dataset.kernelHistory);
    detail.append(node('summary', `V${spec.number} · ${tr('历史版本','History')}`), understanding(spec, tr, history[i-1]));
    const owner = document.getElementById(`turn-${spec.request}`);
    (owner && log.contains(owner) ? owner : log).append(detail);
  }
  const panel = understanding(active, tr, history.at(-1), !!kernel.preview);
  panel.dataset.kernelCurrent = kernel.session;
  panel.lang = tr('zh','en');
  log.append(panel);
}
