const main = document.querySelector('main');
const feedback = document.querySelector('#workbench-feedback');
const APPROVAL = 'approval-routing';
const PAYMENT = 'payment-readback';
const WORKSTATION = 'aisep.knowledge.project';
const ROLE = {employee: '员工', manager: '主管', finance: '财务'};
const STEP = {draft: 0, submitted: 1, approved: 2, paid: 3};
const STEPS = ['提交', '审批', '付款', '回看'];
const COMMAND = ['submit', 'approve', 'pay', 'read'];
const ACTION = ['提交报销', '通过审批', '登记付款', '查看付款记录'];
const AREAS = {approval: '审批分流', payment: '付款查询'};
const USAGE = {compiled: '参与编译', clarification: '澄清提示', reference: '查阅'};
const LABEL = {'expense_reimbursement': '报销模板', 'enterprise_workflow_app': '企业流程模板', 'runnable_acceptance': '可运行验收模板'};
const CHAR = {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'};
const e = value => String(value ?? '').replace(/[&<>"']/g, char => CHAR[char]);
const money = value => `¥${Number(value).toLocaleString('zh-CN')}`;
const pinName = pin => pin.version.replace(/\.0$/, '');
const tag = (text, tone = '') => `<span class="tag" data-tone="${tone}">${e(text)}</span>`;
const button = (action, label, {style = '', disabled = false, value = ''} = {}) =>
  `<button type="button" data-action="${action}" data-value="${e(value)}" class="${style}" ${disabled ? 'disabled' : ''}>${e(label)}</button>`;
const nav = (screen, label, style = 'link') => `<button type="button" class="${style}" data-screen="${screen}">${e(label)}</button>`;
const row = (label, html) => `<div><dt>${e(label)}</dt><dd>${html}</dd></div>`;
const describe = policy => policy.boundary === 'manager'
  ? `低于 ${money(policy.threshold)} 由财务审批，${money(policy.threshold)} 及以上由主管审批。`
  : `${money(policy.threshold)} 及以下由财务审批，高于 ${money(policy.threshold)} 由主管审批。`;

const entryQuery = new URL(location.href).searchParams;
const libraryEntry = entryQuery.get('view') === 'library';
let projectId = entryQuery.get('pid');
let screen = 'project';
let current;
let catalog;
let moduleId = PAYMENT;
let search = '';
let category = '';
const CATEGORY_LABELS = {
  'A. Generic SE Lifecycle Templates': '软件工程生命周期',
  'B. Project-Type Templates': '项目类型',
  'C. Phase-Specific Templates': '阶段活动',
  'D. Quality / Security / DevOps Templates': '质量、安全与运维',
  'E. Domain-Specific Enterprise Templates': '企业业务领域',
};
let source = null;
let sourceReturn = 'library';
let anchor = '';
let busy = false;
const inputs = new Map();
const openDetails = new Set();
const projectEndpoint = () => `/api/projects/${encodeURIComponent(projectId)}/knowledge-workbench`;
const projectHref = () => projectId ? `/?${new URLSearchParams({project: projectId})}` : '/';

async function request(url, body) {
  const response = await fetch(url, body === undefined ? {cache: 'no-store'} : {
    method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.message || `请求失败（${response.status}）`), {code: result.error});
  return result;
}

function projectLocation() {
  const url = new URL(location.href);
  if (projectId) url.searchParams.set('pid', projectId);
  else url.searchParams.delete('pid');
  history.replaceState(null, '', url);
  try { if (projectId) localStorage.setItem(WORKSTATION, projectId); else localStorage.removeItem(WORKSTATION); } catch { /* Optional last project. */ }
}

function pinLabel(pins) {
  return `审批 ${pinName(pins[APPROVAL])} · 凭证 ${pinName(pins[PAYMENT])}`;
}

function trialStatus(trial) {
  if (trial.status === 'submitted') return `待${ROLE[trial.assignee]}审批`;
  return {draft: '待提交', approved: '待财务付款', paid: '已付款'}[trial.status];
}

function trialFor(side) {
  return side === 'project' ? current.trial : current.candidate.trials[side];
}

function editsFor(side) {
  const key = side === 'project' ? projectId : current.candidate.id;
  const trial = trialFor(side);
  if (inputs.get(side)?.key !== key) inputs.set(side, {key, role: trial.role, amount: String(trial.sampleAmount)});
  return inputs.get(side);
}

function trialMessage(trial, role) {
  const outcome = role === trial.role ? trial.outcome : null;
  if (outcome?.status === 'denied') {
    if (outcome.operation === 'read') return '<p class="danger" role="alert">当前角色无权查看付款记录。</p>';
    const required = {draft: 'employee', submitted: trial.assignee, approved: 'finance'}[trial.status];
    return `<p class="danger" role="alert">操作被拒绝。${required ? `请切换到${ROLE[required]}角色。` : '请核对单据状态。'}</p>`;
  }
  if (outcome?.operation === 'read') {
    if (!outcome.rows?.length) return '<p class="muted">当前单据尚无付款记录。</p>';
    const record = outcome.rows[0];
    return `<p class="strip new">${e(record.claimId)} · 已付款${record.receipt ? ` · 凭证 ${e(record.receipt)}` : ''}</p>`;
  }
  return '';
}

function trialPanel(side, title, policy) {
  const trial = trialFor(side);
  const {role, amount} = editsFor(side);
  const step = STEP[trial.status];
  const options = Object.entries(ROLE).map(([id, name]) => `<option value="${id}" ${role === id ? 'selected' : ''}>${name}</option>`).join('');
  const stepNav = STEPS.map((name, i) => `<li ${step === i ? 'aria-current="step"' : ''}>${name}</li>`).join('');
  const summary = step === 0 ? `差旅交通费 · 样例单据 ${trial.id}` : `${trial.id} · ${money(trial.amount)} · ${trialStatus(trial)}`;
  return `<section class="panel" aria-labelledby="trial-title-${side}">
    <header class="pad stack tight trial-head">
      <div class="row between"><h2 id="trial-title-${side}">${e(title)}</h2>${tag(trialStatus(trial), step === 3 ? 'green' : 'blue')}</div>
      ${side !== 'project' ? `<p class="muted">${e(describe(policy))}</p>` : ''}
      <ol class="steps row small" aria-label="试用流程">${stepNav}</ol>
    </header>
    <form class="pad stack" data-trial="${side}">
      <div class="row between">
        <label class="row" for="role-${side}">试用角色<select id="role-${side}" data-role="${side}">${options}</select></label>
        ${step === 0 ? `<label class="row" for="amount-${side}">金额（元）<input id="amount-${side}" data-amount="${side}" type="number" name="amount" min="1" max="99999999" step="1" value="${e(amount)}" required></label>` : ''}
      </div>
      <p class="strip muted">${e(summary)}</p>
      ${trialMessage(trial, role)}
      <div class="row"><button type="submit" class="primary" name="operation" value="${COMMAND[step]}">${ACTION[step]}</button>
        ${step || side !== 'project' ? button('reset-trial', side === 'project' ? '重置样例' : '重置本栏', {style: 'link', value: side}) : ''}</div>
    </form>
  </section>`;
}

function projectScreen() {
  if (!current?.initialized) {
    return `<div class="stack tight"><h1>项目工作台</h1><p class="muted">从差旅报销样例试用审批、付款登记和凭证回看。</p></div>
      <section class="panel pad stack"><h2>差旅报销</h2><div>${button(projectId ? 'initialize' : 'create', projectId ? '初始化报销试用' : '创建报销试用项目', {style: 'primary'})}</div>
      ${projectId ? `<div>${button('clear-project', '返回项目入口', {style: 'link'})}</div>` : ''}</section>`;
  }
  const decision = current.decision;
  const canUpgrade = current.baselines.length > 0;
  const updates = canUpgrade ? current.updates : [];
  const deferred = canUpgrade ? current.deferredUpdates : [];
  const updateList = updates.map(update => `<div class="row between rule"><p>${e(update.title)} ${e(pinName(update.pin))} 可用</p>${button('preview-update', update.conflict ? '试用审批边界冲突' : '查看影响', {value: update.pin.hash})}</div>`).join('');
  return `<div class="row between"><div class="stack tight"><h1>差旅报销</h1><p class="muted">员工申请、分流审批、线下付款与记录查询</p></div>
    <div class="row">${current.candidate ? button('resume', '继续查看候选') : ''}${nav('spec', '查看规格', '')}</div></div>
    <div class="twocol">${trialPanel('project', '报销试用', current.policy)}
      <aside class="panel pad stack" aria-label="审批规则">
        <div class="row between"><h2>审批规则</h2>${decision ? tag(`决定 ${decision.id}`, 'green') : tag('规则待确认', 'amber')}</div>
        <p>${e(describe(current.policy))}</p>
        ${decision ? '' : `<div>${button('confirm-approval', '确认审批规则', {style: 'primary'})}</div>`}
        <details data-open="policy" class="rule"><summary>依据与调整</summary><div class="stack">
          <p class="small muted">《报销模板》将审批阈值列为待澄清。当前阈值来自本项目的试用提案和项目决定。</p>
          <div>${button('source', '查看审批阈值条款', {style: 'link', value: 'expense_reimbursement:ambiguities-gap-checks'})}</div>
          <form class="stack" data-form="adjust"><label class="row">新阈值（元）<input name="threshold" type="number" min="1" max="99999999" step="1" required value="${e(current.policy.threshold)}"></label><div><button>预览调整</button></div></form>
        </div></details>
        ${updateList}
        ${deferred.map(update => `<div class="row between rule"><p class="muted small">已保留原规则 · ${e(update.title)} ${e(pinName(update.pin))}</p>${button('preview-update', '再次查看更新', {style: 'link', value: update.pin.hash})}</div>`).join('')}
      </aside>
    </div>`;
}

function checksList(checks) {
  return `<ul class="list">${checks.map(check => `<li>${e(check.title)} ${tag(check.passed ? '通过' : '未通过', check.passed ? 'green' : 'amber')}</li>`).join('')}</ul>`;
}

function specificationScreen() {
  const {policy, decision, baselines, evidence, accepted, canAccept} = current;
  const latest = baselines.at(-1);
  const example = decision ? `员工提交 ${money(policy.threshold)} 报销后，待${ROLE[policy.boundary]}审批。` : '确认审批规则后生成边界验收场景。';
  return `<div>${nav('project', '← 返回原型')}</div>
    <div class="row between"><div class="stack tight"><h1>阶段规格</h1><p class="muted">工作版 r${current.specRevision} · ${e(pinLabel(current.pin))}</p></div>
      ${tag(accepted ? `规格 V${latest.version} 已接受` : '规格待验收', accepted ? 'green' : 'blue')}</div>
    <section class="panel pad stack" aria-label="交接契约">
      <dl class="fact-list">
        ${row('审批分流', `<div class="stack tight"><span>${e(describe(policy))}</span><span class="small muted">${decision ? `项目决定 ${e(decision.id)} · ${e(evidence.approval ? '边界场景通过' : '边界场景待复测')}` : '试用提案 · 待确认'}</span></div>`)}
        ${row('边界场景', e(example))}
        ${row('付款查询', `${current.receiptEnabled ? '财务回看付款凭证，员工查看付款状态。' : '员工查询已登记的付款状态。'} ${!evidence.payment ? tag('局部待复测', 'amber') : ''}`)}
        ${row('环境边界', '财务线下付款，系统登记结果。')}
      </dl>
      ${decision && !evidence.approval ? `<div class="rule">${button('retest-approval', '复测审批分流')}</div>` : ''}
      ${evidence.payment ? `<details class="rule" data-open="payment-evidence"><summary>付款查询验收证据</summary>${checksList(evidence.payment.cases)}</details>` : `<div class="rule">${button('retest-payment', '复测付款回看', {style: 'primary'})}</div>`}
      <div class="row rule">${accepted ? tag(`规格 V${latest.version} · r${latest.revision}`, 'green') : button('accept-spec', '接受当前规格', {style: 'primary', disabled: !canAccept})}
      ${accepted || canAccept ? '' : `<span class="small muted">${decision ? '等待当前阶段场景通过' : '先确认审批规则'}</span>`}</div>
    </section>
    ${decision ? `<details class="panel pad" data-open="decisions"><summary>项目决定记录</summary><ul class="list">${current.decisions.map(entry => `<li><strong>${e(entry.id)}</strong> · ${e(describe(entry.policy))} ${tag(entry.id === decision.id ? '有效' : '历史', entry.id === decision.id ? 'green' : '')}${entry.supersedes ? ` · 取代 ${e(entry.supersedes)}` : ''}</li>`).join('')}</ul></details>` : ''}
    ${latest ? `<details class="panel pad" data-open="baselines"><summary>已接受的规格</summary><ul class="list">${baselines.map(entry => `<li><div class="row"><strong>V${entry.version}</strong><span>r${entry.revision} · ${e(pinLabel(entry.pins))} · ${e(entry.decision.id)}</span><a href="${projectEndpoint()}/baselines/${entry.version}" download="aisep-spec-v${entry.version}.json">下载 V${entry.version} 的 RDL 与证据</a></div><p class="small muted">${e(describe(entry.policy))}</p></li>`).join('')}</ul></details>` : ''}`;
}

function libraryScreen() {
  const groups = new Map();
  for (const entry of catalog.sources) {
    const key = entry.category || 'other';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(entry);
  }
  const categories = [...groups].sort(([left], [right]) => left.localeCompare(right));
  const visible = category ? groups.get(category) ?? [] : catalog.sources;
  const isSelected = value => category === value ? 'aria-pressed="true"' : 'aria-pressed="false"';
  const labelFor = value => CATEGORY_LABELS[value] || (value === 'other' ? '其他来源' : value);
  return `<header class="stack tight">
      <h1>工程模板库</h1>
      <p class="muted">${catalog.totalSources} 份来源${search ? ` · ${catalog.sources.length} 份匹配` : ''}</p>
    </header>
    <form class="row library-search" data-form="search">
      <label for="source-search">搜索模板</label>
      <input type="search" id="source-search" name="query" maxlength="250" placeholder="模板名、关键词或条款原文" value="${e(search)}">
      <button>搜索</button>
    </form>
    <div class="library-body">
      <nav class="library-categories" aria-label="模板分类">
        <button type="button" data-action="category" data-value="" id="category-all" ${isSelected('')}><span>全部模板</span><span>${catalog.sources.length}</span></button>
        ${categories.map(([value, entries], index) => `<button type="button" data-action="category" data-value="${e(value)}" id="category-${index}" ${isSelected(value)}><span>${e(labelFor(value))}</span><span>${entries.length}</span></button>`).join('')}
      </nav>
      <section class="panel library-list" aria-label="模板列表">
        <h2>${e(category ? labelFor(category) : '全部模板')}</h2>
        ${visible.length ? `<ul>${visible.map(entry => `<li>
          <div class="row between">${button('source', entry.title, {style: 'link library-source', value: entry.id})}<span class="small muted">${entry.clauseCount} 条</span></div>
          ${(entry.matches || []).map(match => button('source', match.title, {style: 'link small', value: match.id})).join('')}
        </li>`).join('')}</ul>` : '<p class="muted">没有匹配的模板。</p>'}
      </section>
    </div>`;
}

function knowledgeScreen() {
  const active = catalog.modules.find(module => module.id === moduleId);
  const draft = active.draft;
  const pass = draft?.checks?.every(check => check.passed);
  const valid = draft?.checks ? tag(pass ? '通过' : '有反例', pass ? 'green' : 'amber') : tag('待运行', 'amber');
  const isPayment = moduleId === PAYMENT;
  const options = isPayment ? [['finance', '仅财务'], ['employee-finance', '员工和财务']] : [['manager', '主管'], ['finance', '财务']];
  const sourceLinks = active.sourceIds.map(id => button('source', LABEL[id.split(':')[0]] || id, {style: 'link', value: id})).join('');
  return `<div class="row between"><div class="stack tight"><h1>共享知识维护</h1><p class="muted">${catalog.totalSources} 份模板来源 · ${isPayment ? '付款凭证回看' : '审批边界分流'}</p></div>
    <label class="row">知识模块<select id="module-select">${catalog.modules.map(module => `<option value="${e(module.id)}" ${module.id === moduleId ? 'selected' : ''}>${e(module.title)}</option>`).join('')}</select></label></div>
    <div class="twocol">
      <section class="panel pad stack" aria-label="模块草案">
        <div class="row between"><h2>${e(active.title)} ${e(pinName(draft || active.latest))}</h2>${tag(draft ? '草案' : '已发布', draft ? 'amber' : 'green')}</div>
        <dl class="fact-list">
          ${row('来源', `<div class="row">${sourceLinks}</div>`)}
          ${row('适用前提', isPayment ? '项目登记付款凭证，且财务获准复核。' : '项目采用金额阈值分流，审批归属需要项目决定。')}
          ${row('组合义务', isPayment ? '从同一单据读回付款记录，并按角色限制可见字段。' : '组合角色权限、条件路由和阈值边界场景。')}
          ${draft ? row(isPayment ? '可见角色' : '等于阈值时', `<select id="draft-value" aria-label="${isPayment ? '凭证可见角色' : '阈值边界审批角色'}">${options.map(([value, label]) => `<option value="${value}" ${draft.value === value ? 'selected' : ''}>${label}</option>`).join('')}</select>`) : ''}
        </dl>
        <div class="rule row">${draft ? `${button('check', '运行发布检查')}${button('publish', `审阅并发布 v${pinName(draft)}`, {style: 'primary', disabled: !pass})}` : button('new-draft', '新建模块草案')}</div>
      </section>
      <section class="panel pad stack" aria-label="发布检查"><div class="row between"><h2>发布检查</h2>${draft ? valid : tag('已发布', 'green')}</div>
      ${draft?.checks ? checksList(draft.checks) : `<ul class="list">${(isPayment ? ['财务读回同一凭证', '员工视图的权限边界', '未付款场景的适用性'] : ['阈值以下、等值和以上的审批归属', '拒绝无权审批，单据状态不变', '组合付款查询回归']).map(item => `<li>${item}</li>`).join('')}</ul>`}</section>
    </div>
    <details class="panel pad" data-open="releases"><summary>发布历史</summary><ul class="list">${active.releases.map(release => `<li><div class="row">${e(active.title)} ${e(pinName(release))} ${tag(release.retired ? '已停用' : release.review ? '已审阅' : '内置', release.review && !release.retired ? 'green' : '')}
      ${release.review && !release.retired ? button('retire', '停用供新采用', {style: 'link', value: release.hash}) : ''}</div></li>`).join('')}</ul></details>`;
}

function sourceScreen() {
  return `<div class="row">${nav(sourceReturn, sourceReturn === 'knowledge' ? '返回知识维护' : '返回模板库')}${!libraryEntry ? nav('project', '返回原型') : ''}</div>
    <div class="stack tight"><h1>${e(source.title)}</h1><p class="muted">${e(source.path)} · ${source.clauses.length} 条</p>${source.sourceChanged ? tag('原文变更待核对', 'amber') : ''}</div>
    ${source.clauses.map(clause => `<details class="panel pad" id="${e(clause.id)}" ${anchor === clause.id ? 'open' : ''}><summary>${e(clause.title)} ${tag(USAGE[clause.use], clause.use === 'compiled' ? 'blue' : '')}${clause.clarification ? tag('澄清提示') : ''} <span class="small muted">第 ${clause.startLine}–${clause.endLine} 行</span></summary><pre>${e(clause.text)}</pre></details>`).join('')}`;
}

function compareScreen() {
  const candidate = current.candidate;
  const amount = money(candidate.trials.right.sampleAmount);
  const conflict = candidate.kind === 'conflict';
  return `<div>${nav('project', '← 返回原型')}</div>
    <div class="stack tight"><div class="row"><h1>${conflict ? '审批边界冲突' : '审批规则对比'}</h1>${tag('待项目决定', 'amber')}</div>
      <p class="muted">两栏从同一张 ${e(amount)} 样例单据开始，分别操作。${conflict ? ` 现行决定 ${e(current.decision.id)} 在确认前继续有效。` : ''}</p></div>
    <div class="split">${trialPanel('left', '左 · 现行规则', current.policy)}${trialPanel('right', '右 · 候选规则', candidate.policy)}</div>
    <div class="row">${button('keep-current', conflict ? '保留项目决定' : '保留当前方案')}${button('adopt-policy', conflict ? '改为新版分流' : '确认右侧规则', {style: 'primary', disabled: !candidate.observed})}
    ${candidate.observed ? '' : `<span class="muted small">先在右侧提交 ${e(amount)} 样例。</span>`}</div>`;
}

function impactScreen() {
  const {request: target, impact} = current.candidate;
  const inherited = impact.inheritEvidence.map(area => AREAS[area]).join('、');
  const reopen = impact.reopen.map(area => AREAS[area]).join('、');
  const title = target.id === PAYMENT ? '付款凭证' : '审批边界';
  return `<div>${nav('project', '← 返回原型')}</div><div class="stack tight"><h1>知识升级影响</h1><p class="muted">${title} ${e(pinName(current.pin[target.id]))} → ${e(pinName(target))}</p></div>
    <section class="panel pad stack">
      <dl class="fact-list">
        ${row('沿用决定', e(impact.retainedDecisionId || '待项目确认'))}
        ${row('沿用证据', e(inherited || '无可继承证据'))}
        ${row('待复测', e(reopen || '全部检查可沿用'))}
        ${row('阶段基线', '已验收版本可从规格历史回看。')}
      </dl>
      <div class="rule row">${button('keep-current', '暂缓更新')}${button('apply-update', '应用到工作版', {style: 'primary'})}</div>
    </section>`;
}

const renderers = {project: projectScreen, spec: specificationScreen, library: libraryScreen, knowledge: knowledgeScreen, source: sourceScreen, compare: compareScreen, impact: impactScreen};

function render(focusId) {
  for (const item of main.querySelectorAll('details[data-open]')) {
    if (item.open) openDetails.add(item.dataset.open);
    else openDetails.delete(item.dataset.open);
  }
  main.innerHTML = renderers[screen]();
  for (const item of main.querySelectorAll('details[data-open]')) if (openDetails.has(item.dataset.open)) item.open = true;
  const active = screen === 'source' ? sourceReturn : ['library', 'knowledge'].includes(screen) ? screen : 'project';
  for (const tab of document.querySelectorAll('.topbar [data-screen]')) {
    if (tab.dataset.screen === active) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
  document.querySelector('#project-dialogue').href = projectHref();
  if (focusId === 'heading') {
    const heading = main.querySelector('h1');
    heading.tabIndex = -1;
    heading.focus();
  } else if (focusId) {
    const element = document.getElementById(focusId);
    (element?.matches('details') ? element.querySelector('summary') : element)?.focus();
  }
}

async function task(work) {
  if (busy) return;
  busy = true;
  const controls = [...document.querySelectorAll('.workbench :is(button, input, select):enabled')];
  for (const control of controls) control.disabled = true;
  main.setAttribute('aria-busy', 'true');
  feedback.textContent = '';
  feedback.dataset.error = 'false';
  try {
    const {focus = 'heading', message = ''} = (await work()) || {};
    for (const control of controls) control.disabled = false;
    render(focus);
    feedback.textContent = message;
  } catch (error) {
    feedback.dataset.error = 'true';
    feedback.textContent = error.message;
    if (error.code === 'KNOWLEDGE_STALE') {
      try {
        if (projectId) await loadProject();
        if (catalog) await loadCatalog();
        if (['compare', 'impact'].includes(screen) && !current?.candidate) screen = 'project';
        render('heading');
      } catch { /* The next explicit navigation can retry the reload. */ }
    }
  } finally {
    for (const control of controls) if (control.isConnected) control.disabled = false;
    busy = false;
    main.setAttribute('aria-busy', 'false');
  }
}

async function loadCatalog() {
  catalog = await request(`/api/knowledge?q=${encodeURIComponent(search)}`);
}

async function loadProject() {
  current = projectId ? await request(projectEndpoint()) : null;
}

async function projectAction(action, args = {}) {
  current = await request(projectEndpoint(), {action, expectedRevision: current?.revision ?? 0, ...args});
}

async function maintain(action, args = {}) {
  catalog = await request('/api/knowledge', {action, moduleId, expectedRevision: catalog.revision, ...args});
  if (search) await loadCatalog();
}

function candidateScreen() {
  screen = current.candidate.kind === 'compatible' ? 'impact' : 'compare';
}

async function move(screenName) {
  if (screenName === 'knowledge' || screenName === 'library') await loadCatalog();
  if (screenName === 'project' || screenName === 'spec') await loadProject();
  screen = screenName;
}

async function openSource(id) {
  source = await request(`/api/knowledge/sources/${encodeURIComponent(id.split(':')[0])}`);
  anchor = source.clauses.some(clause => clause.id === id) ? id : '';
  sourceReturn = screen === 'knowledge' ? 'knowledge' : 'library';
  screen = 'source';
}

async function runTrialAction(side, operation, amount) {
  const {role} = editsFor(side);
  const candidateId = side === 'project' ? undefined : current.candidate.id;
  await projectAction('trial', {side, operation, role, amount, candidateId});
  if (operation === 'reset') inputs.delete(side);
  return {focus: `role-${side}`};
}

async function processAction(action, value, buttonId) {
  switch (action) {
    case 'create': {
      const {project} = await request('/api/projects', {title: '差旅报销'});
      projectId = project.id;
      projectLocation();
      current = {revision: 0};
      await projectAction('initialize');
      return;
    }
    case 'initialize': return projectAction(action);
    case 'clear-project':
      projectId = null;
      current = null;
      projectLocation();
      return;
    case 'source': await openSource(value); return {focus: anchor || 'heading'};
    case 'category': category = value; return {focus: buttonId};
    case 'check': await maintain(action); return {focus: 'draft-value'};
    case 'publish':
      await maintain(action);
      return {message: '知识版本已发布。可从项目原型查看升级影响。'};
    case 'retire': {
      const module = catalog.modules.find(item => item.id === moduleId);
      const release = module.releases.find(item => item.hash === value);
      await maintain(action, {pin: release});
      return {message: `版本 ${pinName(release)} 已停止供新采用。`};
    }
    case 'new-draft':
      await maintain('edit', {value: 'finance'});
      return {focus: 'draft-value'};
    case 'reset-trial': return runTrialAction(value, 'reset');
    case 'confirm-approval':
      await projectAction(action);
      return {message: `已确认项目决定 ${current.decision.id}。`};
    case 'accept-spec':
      await projectAction(action);
      return {message: `已接受规格 V${current.baselines.at(-1).version}。`};
    case 'retest-approval':
    case 'retest-payment':
      await projectAction(action);
      return {message: `${AREAS[action.split('-')[1]]}复测通过。`};
    case 'resume': candidateScreen(); return;
    case 'preview-update': {
      const update = [...current.updates, ...current.deferredUpdates].find(item => item.pin.hash === value);
      await projectAction(action, {pin: update.pin});
      inputs.delete('left');
      inputs.delete('right');
      candidateScreen();
      return;
    }
    case 'keep-current':
    case 'apply-update':
    case 'adopt-policy': {
      await projectAction(action, {candidateId: current.candidate.id});
      screen = action === 'keep-current' ? 'project' : 'spec';
      if (action === 'adopt-policy') inputs.delete('project');
      const message = action === 'keep-current' ? '已保留当前项目规则。' : `已更新工作版 r${current.specRevision}。`;
      return {message};
    }
  }
}

document.addEventListener('click', event => {
  const target = event.target.closest('button');
  if (!target || target.disabled) return;
  if (target.dataset.screen) void task(() => move(target.dataset.screen));
  if (target.dataset.action) void task(() => processAction(target.dataset.action, target.dataset.value, target.id));
});

main.addEventListener('submit', event => {
  event.preventDefault();
  const form = event.target;
  if (form.dataset.trial) {
    const operation = event.submitter?.value || COMMAND[STEP[trialFor(form.dataset.trial).status]];
    void task(() => runTrialAction(form.dataset.trial, operation, form.elements.amount?.valueAsNumber));
  } else if (form.dataset.form === 'search') {
    void task(async () => { search = form.elements.query.value.trim(); category = ''; await loadCatalog(); return {focus: 'source-search'}; });
  } else if (form.dataset.form === 'adjust') {
    void task(async () => {
      await projectAction('preview-adjust', {threshold: form.elements.threshold.valueAsNumber});
      inputs.delete('left');
      inputs.delete('right');
      candidateScreen();
    });
  }
});

main.addEventListener('input', event => {
  const side = event.target.dataset.amount;
  if (side) editsFor(side).amount = event.target.value;
});

main.addEventListener('change', event => {
  const target = event.target;
  if (busy) return;
  if (target.id === 'module-select') { moduleId = target.value; render(target.id); }
  if (target.id === 'draft-value') void task(async () => { await maintain('edit', {value: target.value}); return {focus: target.id}; });
  if (target.dataset.role) { editsFor(target.dataset.role).role = target.value; render(target.id); }
});

void task(async () => {
  if (libraryEntry) {
    await move('library');
    const requestedSource = entryQuery.get('source');
    if (requestedSource) await openSource(requestedSource);
    return {focus: anchor || 'heading'};
  }
  if (!projectId) { try { projectId = localStorage.getItem(WORKSTATION); } catch { /* Optional last project. */ } }
  try { await loadProject(); }
  catch (error) {
    if (error.code !== 'not-found') throw error;
    projectId = null;
    current = null;
  }
  projectLocation();
  return {focus: null};
});
