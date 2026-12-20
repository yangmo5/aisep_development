// agent-v1/demo/rdl-library/app/app.js
//
// 独立业务程序的浏览器入口（模板实现）。
//
// 纪律：所有借还、额度、逾期与可见范围都由 ./rdl/generated/library-runtime.mjs 判断；
// 这个文件只做表单、状态呈现和本地持久化，不复制业务规则。

const BASE = document.body.dataset.libraryBase || './rdl/generated/';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const el = (tag, attrs = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'on') for (const [event, handler] of Object.entries(value)) node.addEventListener(event, handler);
    else if (key === 'dataset') for (const [name, item] of Object.entries(value)) node.dataset[name] = item;
    else node.setAttribute(key, value);
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.append(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return node;
};

const status = {
  config: null,
  runtime: null,
  seed: null,
  identity: null,
  world: null,
  actorKey: null,
  keyword: '',
  myLoans: [],
  allLoans: [],
  books: [],
  overdue: new Map(),
  message: { text: '', tone: '' },
  busy: false,
};

const storageKey = () => `aisep.rdl.library.${status.identity?.buildKey ?? 'local'}`;

function actor() {
  const key = status.actorKey ?? status.seed?.defaultActorKey ?? status.seed?.actors?.[0]?.key;
  return status.seed?.actors?.find((item) => item.key === key) ?? status.seed?.actors?.[0] ?? null;
}

function restore() {
  status.actorKey = status.seed.defaultActorKey ?? status.seed.actors[0]?.key ?? null;
  status.world = JSON.parse(JSON.stringify(status.seed.world));
  try {
    const raw = window.localStorage.getItem(storageKey());
    if (!raw) return;
    const saved = JSON.parse(raw);
    if (saved && saved.buildKey === status.identity.buildKey && saved.world) {
      status.world = saved.world;
      if (saved.actorKey && status.seed.actors.some((item) => item.key === saved.actorKey)) status.actorKey = saved.actorKey;
      if (typeof saved.keyword === 'string') status.keyword = saved.keyword;
    }
  } catch { /* 本地存储不可用时从 seed 开始 */ }
}

function persist() {
  try {
    window.localStorage.setItem(storageKey(), JSON.stringify({
      buildKey: status.identity.buildKey,
      actorKey: status.actorKey,
      keyword: status.keyword,
      world: status.world,
    }));
    status.persistenceOk = true;
  } catch {
    // 保存失败必须让用户看见，不能 catch 之后静默丢失。
    status.persistenceOk = false;
    setMessage('这次操作没有保存到本机（浏览器本地存储不可用）。刷新会回到上一次保存的数据；请保留本页继续试用。', 'is-error');
  }
}

function call(kind, id, input, options = {}) {
  const who = actor();
  return status.runtime.executeLibrary({
    kind,
    id,
    world: status.world,
    input,
    actorRoles: options.actorRoles ?? who?.roles ?? [],
    actorId: options.actorId === undefined ? who?.actorId ?? null : options.actorId,
  }, status.config);
}

function refreshQueries() {
  const who = actor();
  const search = call('query', 'query.library.search', { 'input.library.search.keyword': status.keyword });
  status.books = search.rows ?? [];
  const mine = who?.roles?.includes('role.reader')
    ? call('query', 'query.library.my-loans', {})
    : { rows: [], status: 'denied' };
  status.myLoans = mine.rows ?? [];
  const all = who?.roles?.includes('role.admin')
    ? call('query', 'query.library.all-loans', {})
    : { rows: [], status: 'denied' };
  status.allLoans = all.rows ?? [];
  status.overdue = new Map();
  for (const row of status.myLoans) {
    if (row.returned) continue;
    const result = call('query', 'query.library.overdue', { 'input.library.overdue.recordId': row.id });
    const visible = result.rows?.[0]?.overdueReminderVisible === true;
    if (visible) status.overdue.set(row.id, result.rows[0]);
  }
}

function setMessage(text, tone = '') {
  status.message = { text, tone };
}

function focusKeyOf(element) {
  if (!element || !element.dataset) return null;
  const { libraryAction, bookId, recordId } = element.dataset;
  if (!libraryAction) return null;
  return { libraryAction, bookId: bookId ?? null, recordId: recordId ?? null };
}

/** 重绘后把焦点放回同一控件；控件消失或被禁用时落到状态区（结果就在那里）。 */
function restoreFocusAfterRender(focusKey) {
  if (focusKey) {
    const selector = focusKey.recordId
      ? `[data-library-action="${focusKey.libraryAction}"][data-record-id="${focusKey.recordId}"]`
      : focusKey.bookId
        ? `[data-library-action="${focusKey.libraryAction}"][data-book-id="${focusKey.bookId}"]`
        : `[data-library-action="${focusKey.libraryAction}"]`;
    const target = document.querySelector(selector);
    if (target && !target.disabled) {
      target.focus();
      return;
    }
  }
  // 落点选额度行：它始终有文本（可访问名称没问题），并且正是“操作结果”所在。
  const quotaNode = document.querySelector('[data-library-quota]');
  if (quotaNode) quotaNode.focus();
}

function runCommand(id, input) {
  if (status.busy) return;
  const focusKey = focusKeyOf(document.activeElement) ?? (input && input['input.library.borrow.bookId']
    ? { libraryAction: 'borrow', bookId: input['input.library.borrow.bookId'], recordId: null }
    : null);
  status.busy = true;
  renderControls();
  try {
    const result = call('command', id, input);
    if (result.status === 'blocked') {
      setMessage(`操作被阻止：${(result.notices ?? []).join(' ') || (result.reasonCodes ?? []).join(', ')}`, 'is-error');
    } else if (result.status === 'denied') {
      setMessage((result.notices ?? []).join(' ') || '操作被拒绝。', 'is-error');
      if (result.state) status.world = result.state;
    } else {
      if (result.state) status.world = result.state;
      setMessage((result.notices ?? []).join(' ') || '操作已完成。', 'is-ok');
    }
    status.world = { ...status.world };
  } catch (error) {
    setMessage(`执行失败：${error.message}`, 'is-error');
  } finally {
    status.busy = false;
    refreshQueries();
    persist();
    render();
    restoreFocusAfterRender(focusKey);
  }
}

function changeActor(key) {
  status.actorKey = key;
  setMessage(`已切换为${actor()?.label ?? key}。`, '');
  refreshQueries();
  persist();
  render();
}

// ---------------------------------------------------------------------------
// 渲染
// ---------------------------------------------------------------------------

/** 当前身份未归还本数（只用于展示与禁用提示，判定仍走 runtime）。 */
function activeLoanCount() {
  return status.myLoans.filter((row) => !row.returned).length;
}

/**
 * 业务可用性 + busy 合并：busy 结束后不能无条件解除全部禁用，
 * 借走的书、管理员身份下不能归还的记录，都要保留禁用条件和原因。
 */
function eligibility(button) {
  const who = actor();
  const isReader = who?.roles?.includes('role.reader') === true;
  const action = button.dataset.libraryAction;
  if (action === 'borrow') {
    if (!isReader) return { disabled: true, reason: '当前身份是管理员：可以查看全部记录，但不能借书。' };
    const book = status.books.find((item) => item.id === button.dataset.bookId);
    if (!book) return { disabled: true, reason: '这本书不在当前列表里。' };
    if (book.availability !== '可借') return { disabled: true, reason: '这本书当前不可借（已借出）。' };
    return { disabled: false, reason: '' };
  }
  if (action === 'return') {
    if (!isReader) return { disabled: true, reason: '当前身份不是借阅人，不能归还这条记录。' };
    return { disabled: false, reason: '' };
  }
  return { disabled: false, reason: '' };
}

function renderControls() {
  for (const button of $$('[data-library-action]')) {
    if (button.tagName === 'SELECT') continue;
    const rule = eligibility(button);
    button.disabled = status.busy || rule.disabled;
    if (rule.reason) button.title = rule.reason;
    else button.removeAttribute('title');
  }
}

function renderIdentity() {
  const select = $('[data-library-action="select-actor"]');
  select.replaceChildren(...status.seed.actors.map((item) => el('option', {
    value: item.key,
    text: item.label ?? item.name,
    ...(item.key === status.actorKey ? { selected: 'selected' } : {}),
  })));
  const who = actor();
  $('[data-library-role-note]').textContent = who?.description ?? '演示角色，不代表生产登录鉴权。';
}

function renderClock() {
  const day = status.world['library.simulatedNowDay'];
  $('[data-library-input="day"]').value = String(day);
  const active = status.myLoans.filter((row) => !row.returned).length;
  $('[data-library-quota]').textContent = `当前未归还 ${active} 本 / 上限 ${status.config.maxActiveLoans} 本`;
}

function renderBooks() {
  const list = $('[data-library-list="books"]');
  const who = actor();
  const canBorrow = who?.roles?.includes('role.reader') === true;
  list.replaceChildren(...status.books.map((book) => el('li', { class: 'book-card' },
    el('h3', { text: book.title }),
    el('p', { class: 'meta', text: `作者：${book.author}` }),
    el('div', { class: 'book-foot' },
      el('span', { class: book.availability === '可借' ? 'pill is-available' : 'pill is-borrowed', text: book.availability }),
      el('button', {
        type: 'button',
        class: 'btn',
        text: '借阅',
        dataset: { libraryAction: 'borrow', bookId: book.id, libraryBorrow: book.id },
      }),
    ),
  )));
  $('[data-library-empty="books"]').hidden = status.books.length > 0 || status.keyword === '';
}

function loanRows(rows, { mine }) {
  if (!rows.length) return [];
  return rows.map((row) => {
    const overdue = status.overdue.get(row.id);
    const stateText = row.returned ? '已归还' : '未归还';
    const stateClass = row.returned ? 'tag-returned' : 'tag-active';
    const cells = mine
      ? [
          el('td', { text: row.title }),
          el('td', { text: `第 ${row.borrowedAtDay} 天` }),
          el('td', {},
            el('span', { class: stateClass, text: stateText }),
            overdue && !row.returned ? el('span', { class: 'tag-overdue', text: ' · 逾期提醒' }) : null,
          ),
          el('td', {}, row.returned ? null : el('button', {
            type: 'button', class: 'btn ghost', text: '归还',
            dataset: { libraryAction: 'return', bookId: row.bookId, recordId: row.id, libraryReturn: row.id },
          })),
        ]
      : [
          el('td', { text: row.id }),
          el('td', { text: row.title }),
          el('td', { text: row.borrowerId }),
          el('td', { text: `第 ${row.borrowedAtDay} 天` }),
          el('td', { text: stateText }),
        ];
    return el('tr', {}, ...cells);
  });
}

function renderLoans() {
  const who = actor();
  const isReader = who?.roles?.includes('role.reader') === true;
  $('[data-library-table="my-loans"]').replaceChildren(...loanRows(isReader ? status.myLoans : [], { mine: true }));
  $('[data-library-empty="my-loans"]').hidden = !isReader || status.myLoans.length > 0;
  $('[data-library-hint="loans"]').textContent = isReader
    ? '只显示当前演示身份自己的记录；归还后历史保留。'
    : '当前身份是管理员，没有读者借阅；请切换为演示读者。';
  $('[data-library-panel="admin"]').hidden = who?.roles?.includes('role.admin') !== true;
  $('[data-library-table="all-loans"]').replaceChildren(...loanRows(status.allLoans, { mine: false }));
  $('[data-library-empty="all-loans"]').hidden = status.allLoans.length > 0;
}

function renderStatus() {
  const node = $('[data-library-status="message"]');
  node.textContent = status.message.text;
  node.className = `status ${status.message.tone}`.trim();
}

function renderTech() {
  const identity = status.identity;
  $('[data-library-tech="packageId"]').textContent = identity.packageId ?? '未提供';
  $('[data-library-tech="specHash"]').textContent = identity.specHash ?? '未提供';
  $('[data-library-tech="config"]').textContent = `maxActiveLoans=${status.config.maxActiveLoans}, overdueAfterDays=${status.config.overdueAfterDays}`;
  $('[data-library-tech="buildKey"]').textContent = identity.buildKey ?? '未提供';
}

/**
 * 同源返回地址：只接受本机工作台的相对路径，拒绝任意外部 URL。
 * 用按钮 + location.assign 而不是 <a href>：离线交付的硬检查要求页面里不能出现
 * 指向 /p/ 之外的 http(s) 引用，而返回工作台是**同源导航**、不是外部资源。
 */
function safeReturnUrl(candidate) {
  if (typeof candidate !== 'string' || !candidate) return null;
  if (!candidate.startsWith('/') || candidate.startsWith('//')) return null;
  try {
    const url = new URL(candidate, window.location.origin);
    if (url.origin !== window.location.origin) return null;
    return `${url.pathname}${url.search}`;
  } catch {
    return null;
  }
}

function renderTrialPanel() {
  const identity = status.identity ?? {};
  $('[data-library-trial-limit]').textContent = `每位读者最多同时借 ${status.config.maxActiveLoans} 本`;
  // 业务用户关心的是“哪一版交付”，优先显示不可变发布版本（URL 里的 rev_NNN），
  // 而不是内部需求 revision。
  const released = /\/p\/[^/]+\/(rev_\d+)\//.exec(window.location.pathname);
  $('[data-library-trial-version]').textContent = released ? released[1] : (identity.packageRevision ?? '未提供');
  const link = $('[data-library-workbench-return]');
  const target = safeReturnUrl(identity.workbenchReturn ?? null);
  status.returnUrl = target;
  if (target) {
    link.hidden = false;
    link.textContent = '返回需求工作台（本次试用会话）';
  } else {
    link.hidden = true;
  }
  if (status.persistenceOk === false) {
    $('[data-library-trial-notice]').textContent = '注意：本机保存不可用，刷新会回到上一次保存的数据。';
  }
}

function render() {
  renderIdentity();
  renderClock();
  renderBooks();
  renderLoans();
  renderStatus();
  renderTech();
  renderTrialPanel();
  renderControls();
}

// ---------------------------------------------------------------------------
// 事件绑定
// ---------------------------------------------------------------------------
document.addEventListener('click', (event) => {
  const returnButton = event.target.closest('[data-library-workbench-return]');
  if (returnButton) {
    if (status.returnUrl) window.location.assign(status.returnUrl);
    return;
  }
  const button = event.target.closest('[data-library-action]');
  if (!button || button.tagName === 'SELECT') return;
  const action = button.dataset.libraryAction;
  const who = actor();
  if (action === 'search') {    status.keyword = $('[data-library-input="keyword"]').value.trim();
    refreshQueries();
    persist();
    setMessage(status.keyword ? `搜索“${status.keyword}”，命中 ${status.books.length} 本。` : `显示全部 ${status.books.length} 本。`, '');
    render();
    return;
  }
  if (action === 'search-reset') {
    status.keyword = '';
    refreshQueries();
    persist();
    setMessage('已显示全部书目。', '');
    render();
    return;
  }
  if (action === 'set-day') {
    const raw = Number($('[data-library-input="day"]').value);
    if (!Number.isSafeInteger(raw)) {
      setMessage('模拟当前天必须是整数。', 'is-error');
      render();
      return;
    }
    runCommand('library.set-simulated-current-day', { 'input.library.clock.value': raw });
    return;
  }
  if (action === 'day-30' || action === 'day-31') {
    runCommand('library.set-simulated-current-day', { 'input.library.clock.value': action === 'day-30' ? 30 : 31 });
    return;
  }
  if (action === 'borrow' && who?.roles?.includes('role.reader')) {
    runCommand('library.borrow', {
      'input.library.borrow.bookId': button.dataset.bookId,
      'input.library.borrow.borrowerId': who.actorId,
    });
    return;
  }
  if (action === 'return' && who?.roles?.includes('role.reader')) {
    runCommand('library.return', {
      'input.library.return.bookId': button.dataset.bookId,
      'input.library.return.borrowerId': who.actorId,
    });
  }
});

document.addEventListener('change', (event) => {
  const select = event.target.closest('[data-library-action="select-actor"]');
  if (select) changeActor(select.value);
});

document.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter') return;
  if (event.target.matches('[data-library-input="keyword"]')) {
    event.preventDefault();
    document.querySelector('[data-library-action="search"]').click();
  }
  if (event.target.matches('[data-library-input="day"]')) {
    event.preventDefault();
    document.querySelector('[data-library-action="set-day"]').click();
  }
});

// ---------------------------------------------------------------------------
// 启动
// ---------------------------------------------------------------------------
async function start() {
  const load = async (file) => {
    const response = await fetch(`${BASE}${file}`, { cache: 'no-store' });
    if (!response.ok) throw new Error(`无法加载 ${file}（HTTP ${response.status}）`);
    return response.json();
  };
  try {
    status.runtime = await import(`${BASE}library-runtime.mjs`);
    status.config = await load('library-config.json');
    status.seed = await load('library-seed.json');
    status.identity = await load('library-identity.json');
  } catch (error) {
    $('[data-library-status="message"]').textContent = `加载独立业务程序失败：${error.message}`;
    $('[data-library-status="message"]').className = 'status is-error';
    document.body.dataset.libraryState = 'failed';
    return;
  }
  restore();
  refreshQueries();
  render();
  document.body.dataset.libraryState = 'ready';
  document.body.dataset.libraryWorld = 'standalone';
}

void start();
