// agent-v1/demo/rdl-library/app/library-runtime.mjs
//
// 独立业务模块（模板实现）：浏览器与 Node CLI 共用同一份代码。
//
// 独立性纪律：
//   * 不 import requirements runtime、规格解释器、测试 oracle、历史实验脚本或 Demo 控制器；
//   * 不读取 expectations.json，也不读取任何 actual 结果；
//   * 额度、逾期阈值和拒绝文案全部来自 config（由服务端从已采纳规格的可信语义派生）。
//
// 业务口径（与合成业务说明 S01–S08 一致）：
//   * 借书：读者、书可借、本人未归还数 < maxActiveLoans；
//   * 还书：只能归还本人未归还的记录（书 + 借阅人 + returned=false）；
//   * 逾期：模拟当前天 − 借阅日 >= overdueAfterDays，且已归还记录不再进入待归还口径；
//   * “我的借阅”只返回当前 actorId 的记录；管理员看全部。

const ROLE_READER = 'role.reader';
const ROLE_ADMIN = 'role.admin';

const BOOK_FIELDS = ['id', 'title', 'author', 'availability'];
const LOAN_FIELDS = ['id', 'bookId', 'bookTitle', 'borrowerId', 'borrowedAtDay', 'returned'];

const clone = (value) => JSON.parse(JSON.stringify(value));

const denied = (reasonCodes, notices = [], state = null) => ({
  status: 'denied',
  ...(state === null ? {} : { state: clone(state) }),
  reasonCodes: [...reasonCodes],
  notices: [...notices],
});
const blocked = (reasonCodes, notices = []) => ({ status: 'blocked', reasonCodes: [...reasonCodes], notices: [...notices] });
const allowed = (state, notices = []) => ({ status: 'allowed', state: clone(state), reasonCodes: [], notices: [...notices] });

export function assertConfig(config) {
  if (!config || typeof config !== 'object') throw new Error('library config is required');
  if (!Number.isSafeInteger(config.maxActiveLoans) || config.maxActiveLoans <= 0) {
    throw new Error('library config requires a positive integer maxActiveLoans');
  }
  if (!Number.isSafeInteger(config.overdueAfterDays) || config.overdueAfterDays <= 0) {
    throw new Error('library config requires a positive integer overdueAfterDays');
  }
  if (!config.messages || typeof config.messages.cap !== 'string' || typeof config.messages.unavailable !== 'string' || typeof config.messages.noActiveLoan !== 'string') {
    throw new Error('library config requires the three business messages derived from the specification');
  }
  return config;
}

const booksOf = (world) => world['library.books'];
const recordsOf = (world) => world['library.records'];
const nowDayOf = (world) => world['library.simulatedNowDay'];

function activeLoansOf(world, borrowerId) {
  return recordsOf(world).filter((record) => record.borrowerId === borrowerId && record.returned !== true).length;
}

function invalidWorld(world) {
  if (!world || typeof world !== 'object') return 'world must be an object';
  for (const key of ['library.members', 'library.books', 'library.records']) {
    if (!Array.isArray(world[key])) return `world.${key} must be a list`;
  }
  if (!Number.isSafeInteger(world['library.simulatedNowDay'])) return 'world.library.simulatedNowDay must be an integer';
  if (typeof world['library.wallClock'] !== 'string') return 'world.library.wallClock must be text';
  for (const book of booksOf(world)) {
    for (const field of BOOK_FIELDS) if (!(field in book)) return `book requires ${field}`;
  }
  for (const record of recordsOf(world)) {
    for (const field of LOAN_FIELDS) if (!(field in record)) return `loan record requires ${field}`;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------
function borrow({ world, input, actorRoles }, config) {
  if (!actorRoles.includes(ROLE_READER)) return denied(['ROLE_DENIED']);
  const bookId = input['input.library.borrow.bookId'];
  const borrowerId = input['input.library.borrow.borrowerId'];
  if (typeof bookId !== 'string' || !bookId) return blocked(['INPUT_INVALID'], ['缺少要借的书。']);
  if (typeof borrowerId !== 'string' || !borrowerId) return blocked(['ACTOR_BINDING_REQUIRED'], ['没有可用的演示身份，不能借书。']);
  const book = booksOf(world).find((item) => item.id === bookId) ?? null;
  if (!book || book.availability !== '可借') return denied(['GUARD_DENIED'], [config.messages.unavailable], world);
  if (activeLoansOf(world, borrowerId) >= config.maxActiveLoans) {
    return denied(['GUARD_DENIED'], [config.messages.cap], world);
  }
  const next = clone(world);
  next['library.books'] = booksOf(world).map((item) => (item.id === bookId ? { ...item, availability: '已借' } : item));
  next['library.records'] = [...recordsOf(world), {
    id: `R${recordsOf(world).length + 1}`,
    bookId,
    bookTitle: book.title,
    borrowerId,
    borrowedAtDay: nowDayOf(world),
    returned: false,
  }];
  return allowed(next, [`已为 ${borrowerId} 借出《${book.title}》。`]);
}

function giveBack({ world, input, actorRoles }, config) {
  if (!actorRoles.includes(ROLE_READER)) return denied(['ROLE_DENIED']);
  const bookId = input['input.library.return.bookId'];
  const borrowerId = input['input.library.return.borrowerId'];
  if (typeof bookId !== 'string' || !bookId) return blocked(['INPUT_INVALID'], ['缺少要归还的书。']);
  if (typeof borrowerId !== 'string' || !borrowerId) return blocked(['ACTOR_BINDING_REQUIRED'], ['没有可用的演示身份，不能归还。']);
  const open = recordsOf(world).filter((record) => record.bookId === bookId && record.borrowerId === borrowerId && record.returned !== true);
  if (!open.length) return denied(['GUARD_DENIED'], [config.messages.noActiveLoan], world);
  const next = clone(world);
  next['library.records'] = recordsOf(world).map((record) => (
    record.bookId === bookId && record.borrowerId === borrowerId && record.returned !== true
      ? { ...record, returned: true }
      : record
  ));
  next['library.books'] = booksOf(world).map((item) => (item.id === bookId ? { ...item, availability: '可借' } : item));
  return allowed(next, ['已归还。']);
}

function setSimulatedDay({ world, input, actorRoles }) {
  if (!actorRoles.includes(ROLE_READER) && !actorRoles.includes(ROLE_ADMIN)) return denied(['ROLE_DENIED']);
  const value = input['input.library.clock.value'];
  if (!Number.isSafeInteger(value)) return blocked(['INPUT_INVALID'], ['模拟当前天必须是整数。']);
  const next = clone(world);
  next['library.simulatedNowDay'] = value;
  return allowed(next, [`模拟当前天设为第 ${value} 天。`]);
}

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------
const loanRow = (record) => ({
  id: record.id,
  bookId: record.bookId,
  title: record.bookTitle,
  borrowerId: record.borrowerId,
  borrowedAtDay: record.borrowedAtDay,
  returned: record.returned,
});

function search({ world, input }) {
  const keyword = input['input.library.search.keyword'] ?? '';
  if (typeof keyword !== 'string') return blocked(['INPUT_INVALID'], ['搜索关键词必须是文本。']);
  const rows = booksOf(world)
    .filter((book) => book.title.includes(keyword) || book.author.includes(keyword))
    .map((book) => ({ id: book.id, title: book.title, author: book.author, availability: book.availability }));
  return { status: 'allowed', rows, reasonCodes: [], notices: [] };
}

function myLoans({ world, actorRoles, actorId }) {
  if (!actorRoles.includes(ROLE_READER)) return denied(['ROLE_DENIED']);
  if (typeof actorId !== 'string' || !actorId) return blocked(['ACTOR_ID_REQUIRED'], ['需要当前读者身份才能查看我的借阅。']);
  const rows = recordsOf(world).filter((record) => record.borrowerId === actorId).map(loanRow);
  return { status: 'allowed', rows, reasonCodes: [], notices: [] };
}

function allLoans({ world, actorRoles }) {
  if (!actorRoles.includes(ROLE_ADMIN)) return denied(['ROLE_DENIED']);
  return { status: 'allowed', rows: recordsOf(world).map(loanRow), reasonCodes: [], notices: [] };
}

function overdue({ world, input }, config) {
  const recordId = input['input.library.overdue.recordId'];
  if (typeof recordId !== 'string' || !recordId) return blocked(['INPUT_INVALID'], ['需要一条借阅记录才能判断逾期。']);
  const record = recordsOf(world).find((item) => item.id === recordId) ?? null;
  if (!record || record.returned === true) return { status: 'allowed', rows: [], reasonCodes: [], notices: [] };
  const elapsedDays = nowDayOf(world) - record.borrowedAtDay;
  return {
    status: 'allowed',
    rows: [{ recordId: record.id, elapsedDays, overdueReminderVisible: elapsedDays >= config.overdueAfterDays }],
    reasonCodes: [],
    notices: [],
  };
}

const COMMANDS = Object.freeze({
  'library.borrow': borrow,
  'library.return': giveBack,
  'library.set-simulated-current-day': setSimulatedDay,
});
const QUERIES = Object.freeze({
  'query.library.search': search,
  'query.library.my-loans': myLoans,
  'query.library.all-loans': allLoans,
  'query.library.overdue': overdue,
});

export const COMMAND_IDS = Object.freeze(Object.keys(COMMANDS));
export const QUERY_IDS = Object.freeze(Object.keys(QUERIES));

/**
 * 执行一条业务命令或查询。
 * @param {{kind:'command'|'query', id:string, world:object, input:object, actorRoles?:string[], actorId?:string|null}} request
 * @param {object} config deriveLibraryConfig 的产物
 * @returns {{status:'allowed'|'denied'|'blocked', state?:object, rows?:object[], reasonCodes:string[], notices:string[]}}
 */
export function executeLibrary(request, config) {
  assertConfig(config);
  if (!request || typeof request !== 'object') throw new TypeError('executeLibrary requires a request object');
  const { kind, id } = request;
  const actorRoles = Array.isArray(request.actorRoles) ? [...request.actorRoles] : [];
  const actorId = request.actorId ?? null;
  const input = request.input && typeof request.input === 'object' ? request.input : {};
  const handler = kind === 'command' ? COMMANDS[id] : kind === 'query' ? QUERIES[id] : null;
  if (!handler) return blocked(['UNKNOWN_ENTRY'], [`未知入口：${String(kind)}/${String(id)}`]);
  const worldProblem = invalidWorld(request.world);
  if (worldProblem) return blocked(['INPUT_INVALID'], [worldProblem]);
  const reason = handler({ world: request.world, input, actorRoles, actorId }, config);
  // 命令必须返回世界；查询必须不返回世界。请求形状错误时不给假成功。
  if (kind === 'command' && !('state' in reason)) reason.state = clone(request.world);
  if (kind === 'query') delete reason.state;
  return reason;
}
