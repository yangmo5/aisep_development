// agent-v1/demo/rdl-library/template.mjs
//
// 固定解析模板（离线示例）：把合成业务说明 source.json 机械地翻译成正式
// requirements-model/2 + query module + scenario/2 声明，供真实 requirements service 采纳。
//
// 纪律：
//   * 只产出候选与 patch，不产出 approved/verified；批准、运行、导出都由正式动作完成。
//   * 额度 3 是模板参数而非实现里的常量；改成 4 只能通过正式 patch/CAS 落地。
//   * 场景的 expect 是**手写的完整世界断言**，不由执行结果回填。
//   * 这个文件是服务端模板；独立业务程序不得 import 它。

import fs from 'node:fs';

const ASSET_DIR = new URL('./', import.meta.url);
export const DEMO_TITLE = '图书馆借阅（合成演示）';
export const SOURCE_ID = 'source.initial';
export const MODEL_ID = 'project.library.demo';
export const QUERY_MODULE_ID = 'query-module.library.demo';

export function readSource() {
  return JSON.parse(fs.readFileSync(new URL('source.json', ASSET_DIR), 'utf8'));
}
export function readSeed() {
  return JSON.parse(fs.readFileSync(new URL('seed.json', ASSET_DIR), 'utf8'));
}
export function readExpectations() {
  return JSON.parse(fs.readFileSync(new URL('expectations.json', ASSET_DIR), 'utf8'));
}

/** 合成业务说明的正文：标题 + [Sxx] 条款行。条款偏移可从 clauseSpans() 取得。 */
export function sourceText(source = readSource()) {
  const lines = [source.title, ''];
  for (const clause of source.clauses) lines.push(`[${clause.id}] ${clause.text}`);
  lines.push('');
  return lines.join('\n');
}

/** 每条来源条款在 sourceText 中的精确区间，供 UI 显示“依据原话”。 */
export function clauseSpans(source = readSource()) {
  const text = sourceText(source);
  return source.clauses.map((clause) => {
    const marker = `[${clause.id}] `;
    const start = text.indexOf(marker);
    if (start < 0) throw new Error(`source clause ${clause.id} is missing from the rendered source text`);
    return { id: clause.id, requirement: clause.requirement, start, end: start + marker.length + clause.text.length, text: clause.text };
  });
}

// ---------------------------------------------------------------------------
// 表达式助手（只是语法糖，不做任何业务判断）
// ---------------------------------------------------------------------------
const literalText = (value) => ({ op: 'literal', valueType: { kind: 'text' }, value });
const literalInt = (value, unit = '1') => ({ op: 'literal', valueType: { kind: 'integer', unit }, value });
const literalBool = (value) => ({ op: 'literal', valueType: { kind: 'bool' }, value });
const field = (id) => ({ op: 'field', id });
const variable = (name) => ({ op: 'variable', name });
const get = (record, fieldId) => ({ op: 'get', record, fieldId });
const compare = (operator, left, right) => ({ op: 'compare', operator, left, right });
const all = (...args) => ({ op: 'all', args });
const any = (...args) => ({ op: 'any', args });
const not = (arg) => ({ op: 'not', arg });
const count = (collection) => ({ op: 'count', collection });
const filter = (collection, as, predicate) => ({ op: 'filter', collection, as, predicate });
const map = (collection, as, value) => ({ op: 'map', collection, as, value });
const ifElse = (condition, then, otherwise) => ({ op: 'if', condition, then, else: otherwise });
const concat = (left, right) => ({ op: 'concat', left, right });
const only = (collection) => ({ op: 'only', collection });
const record = (valueType, fields) => ({ op: 'record', valueType, fields });
const list = (elementType, items) => ({ op: 'list', elementType, items });
const textParts = (...parts) => ({ op: 'text', parts });
const arithmetic = (operator, left, right) => ({ op: 'arithmetic', operator, left, right });
const textMatch = (subject, pattern, matchMode, caseSensitive) => ({ op: 'textMatch', text: subject, pattern, matchMode, caseSensitive });

const TEXT = { kind: 'text' };
const DAY = { kind: 'integer', unit: 'day' };
const BOOL = { kind: 'bool' };

const BOOK_RECORD = { kind: 'record', fields: [
  { id: 'id', valueType: TEXT, nullable: false, nonEmpty: true },
  { id: 'title', valueType: TEXT, nullable: false, nonEmpty: true },
  { id: 'author', valueType: TEXT, nullable: false, nonEmpty: true },
  { id: 'availability', valueType: TEXT, nullable: false, nonEmpty: true },
] };
const MEMBER_RECORD = { kind: 'record', fields: [
  { id: 'id', valueType: TEXT, nullable: false, nonEmpty: true },
  { id: 'name', valueType: TEXT, nullable: false, nonEmpty: true },
] };
// 借阅记录在借出时固化书名：这样“我的借阅/全部记录”能在不跨集合连接的情况下返回书名，
// 也给历史的书名留下当时的快照（书目改名不影响旧记录）。
const LOAN_RECORD = { kind: 'record', fields: [
  { id: 'id', valueType: TEXT, nullable: false, nonEmpty: true },
  { id: 'bookId', valueType: TEXT, nullable: false, nonEmpty: true },
  { id: 'bookTitle', valueType: TEXT, nullable: false, nonEmpty: true },
  { id: 'borrowerId', valueType: TEXT, nullable: false, nonEmpty: true },
  { id: 'borrowedAtDay', valueType: DAY, nullable: false, nonEmpty: false },
  { id: 'returned', valueType: BOOL, nullable: false, nonEmpty: false },
] };
const BOOK_RECORDS = { kind: 'list', elementType: BOOK_RECORD };
const MEMBER_RECORDS = { kind: 'list', elementType: MEMBER_RECORD };
const LOAN_RECORDS = { kind: 'list', elementType: LOAN_RECORD };

const loanProjection = (rowVar) => ({
  valueType: { kind: 'record', fields: [
    { id: 'id', valueType: TEXT, nullable: false, nonEmpty: true },
    { id: 'bookId', valueType: TEXT, nullable: false, nonEmpty: true },
    { id: 'title', valueType: TEXT, nullable: false, nonEmpty: true },
    { id: 'borrowerId', valueType: TEXT, nullable: false, nonEmpty: true },
    { id: 'borrowedAtDay', valueType: DAY, nullable: false, nonEmpty: false },
    { id: 'returned', valueType: BOOL, nullable: false, nonEmpty: false },
  ] },
  value: record({ kind: 'record', fields: [
    { id: 'id', valueType: TEXT, nullable: false, nonEmpty: true },
    { id: 'bookId', valueType: TEXT, nullable: false, nonEmpty: true },
    { id: 'title', valueType: TEXT, nullable: false, nonEmpty: true },
    { id: 'borrowerId', valueType: TEXT, nullable: false, nonEmpty: true },
    { id: 'borrowedAtDay', valueType: DAY, nullable: false, nonEmpty: false },
    { id: 'returned', valueType: BOOL, nullable: false, nonEmpty: false },
  ] }, {
    id: get(variable(rowVar), 'id'),
    bookId: get(variable(rowVar), 'bookId'),
    title: get(variable(rowVar), 'bookTitle'),
    borrowerId: get(variable(rowVar), 'borrowerId'),
    borrowedAtDay: get(variable(rowVar), 'borrowedAtDay'),
    returned: get(variable(rowVar), 'returned'),
  }),
});
const LOAN_RESULT = (() => {
  const projection = loanProjection('loan');
  return { kind: 'list', elementType: projection.valueType };
})();

/** 拒绝时说明额度的业务提示；数字来自模板参数，不从页面标签里抄。 */
export function capNoticeText(limit) {
  return `已达到同时借阅上限 ${limit} 本，请先归还后再借阅。`;
}
export function unavailableNoticeText() {
  return '这本书当前不可借（已借出或不存在）。';
}
export function noActiveLoanNoticeText() {
  return '没有找到你名下这本书的未归还记录，不能归还。';
}

// ---------------------------------------------------------------------------
// model/2
// ---------------------------------------------------------------------------
export function modelFor({ limit = 3 } = {}) {
  if (!Number.isSafeInteger(limit) || limit <= 0) throw new Error('the demo supports a positive integer active-loan limit only');
  const source = readSource();
  const clauses = new Map(source.clauses.map((clause) => [clause.id, clause]));
  const refs = [SOURCE_ID];
  const textOf = (id) => clauses.get(id).text;
  return {
    schema: 'aisep-requirements-model/2',
    id: MODEL_ID,
    title: DEMO_TITLE,
    sources: [{ id: SOURCE_ID, kind: 'user_stated', text: sourceText(source) }],
    goals: [
      { id: 'goal.library.search', text: textOf('S01'), sourceRefs: refs },
      { id: 'goal.library.borrow-return', text: textOf('S02'), sourceRefs: refs },
      { id: 'goal.library.loan-cap', text: `每位读者最多同时借 ${limit} 本`, sourceRefs: refs },
      { id: 'goal.library.scope', text: textOf('S05'), sourceRefs: refs },
      { id: 'goal.library.identity', text: textOf('S06'), sourceRefs: refs },
      { id: 'goal.library.overdue', text: textOf('S07'), sourceRefs: refs },
      { id: 'goal.library.revision', text: textOf('S08'), sourceRefs: refs },
    ],
    terms: [{ id: 'term.library.availability', text: '书目当前的借阅状态', members: ['可借', '已借'], sourceRefs: refs }],
    roles: [
      { id: 'role.reader', name: '读者', sourceRefs: refs },
      { id: 'role.admin', name: '管理员', sourceRefs: refs },
    ],
    entities: [
      { id: 'entity.member', name: '读者集合', sourceRefs: refs, fields: [
        { id: 'library.members', name: '全部读者', valueType: MEMBER_RECORDS, nullable: false, nonEmpty: false, sourceRefs: refs },
      ] },
      { id: 'entity.book', name: '书目集合', sourceRefs: refs, fields: [
        { id: 'library.books', name: '全部书目', valueType: BOOK_RECORDS, nullable: false, nonEmpty: false, sourceRefs: refs },
      ] },
      { id: 'entity.loan', name: '借阅记录集合', sourceRefs: refs, fields: [
        { id: 'library.records', name: '按发生顺序保留的借阅记录', valueType: LOAN_RECORDS, nullable: false, nonEmpty: false, sourceRefs: refs },
      ] },
      { id: 'entity.clock', name: '模拟时钟', sourceRefs: refs, fields: [
        { id: 'library.simulatedNowDay', name: '模拟当前天', valueType: DAY, nullable: false, nonEmpty: false, sourceRefs: refs },
        { id: 'library.wallClock', name: '真实墙钟标签', valueType: TEXT, nullable: false, nonEmpty: false, sourceRefs: refs },
      ] },
    ],
    actions: [borrowAction(limit, refs), returnAction(refs), setDayAction(refs)],
    constraints: [],
    qualities: [],
    questions: [],
    acceptance: [
      { id: 'accept.library.search', text: textOf('S01'), sourceRefs: refs, scenarioIds: [] },
      { id: 'accept.library.circulation', text: `借书与还书改变可借状态并保留记录；每位读者最多同时借 ${limit} 本。`, sourceRefs: refs, scenarioIds: [] },
      { id: 'accept.library.return-own', text: textOf('S04'), sourceRefs: refs, scenarioIds: [] },
      { id: 'accept.library.scope', text: textOf('S05'), sourceRefs: refs, scenarioIds: [] },
      { id: 'accept.library.overdue', text: textOf('S07'), sourceRefs: refs, scenarioIds: [] },
    ],
    scenarios: [],
    presentation: {},
  };
}

function borrowAction(limit, refs) {
  const bookIdInput = 'input.library.borrow.bookId';
  const borrowerInput = 'input.library.borrow.borrowerId';
  const targetBook = only(filter(field('library.books'), 'b', compare('eq', get(variable('b'), 'id'), field(bookIdInput))));
  const activeLoansOfBorrower = count(filter(field('library.records'), 'r', all(
    compare('eq', get(variable('r'), 'borrowerId'), field(borrowerInput)),
    compare('eq', get(variable('r'), 'returned'), literalBool(false)),
  )));
  const nextLoanId = textParts(literalText('R'), arithmetic('add', count(field('library.records')), literalInt(1)));
  return {
    id: 'library.borrow',
    name: '借书',
    entityId: 'entity.loan',
    sourceRefs: refs,
    inputFields: [
      { id: bookIdInput, name: '书目', valueType: TEXT, nullable: false, nonEmpty: true, sourceRefs: refs },
      // 借阅主体由演示会话身份绑定，页面不开放自由填写。
      { id: borrowerInput, name: '借阅人', valueType: TEXT, nullable: false, nonEmpty: true, sourceRefs: refs },
    ],
    allowedRoles: ['role.reader'],
    guard: all(
      compare('eq', get(targetBook, 'availability'), literalText('可借')),
      compare('lt', activeLoansOfBorrower, literalInt(limit)),
    ),
    effects: [
      { fieldId: 'library.books', value: map(field('library.books'), 'b', ifElse(
        compare('eq', get(variable('b'), 'id'), field(bookIdInput)),
        record(BOOK_RECORD, {
          id: get(variable('b'), 'id'),
          title: get(variable('b'), 'title'),
          author: get(variable('b'), 'author'),
          availability: literalText('已借'),
        }),
        variable('b'),
      )) },
      { fieldId: 'library.records', value: concat(field('library.records'), list(LOAN_RECORD, [
        record(LOAN_RECORD, {
          id: nextLoanId,
          bookId: field(bookIdInput),
          bookTitle: get(targetBook, 'title'),
          borrowerId: field(borrowerInput),
          borrowedAtDay: field('library.simulatedNowDay'),
          returned: literalBool(false),
        }),
      ])) },
    ],
    notices: [
      {
        status: 'denied',
        condition: not(compare('eq', get(targetBook, 'availability'), literalText('可借'))),
        message: textParts(literalText(unavailableNoticeText())),
      },
      {
        status: 'denied',
        condition: compare('gte', activeLoansOfBorrower, literalInt(limit)),
        message: textParts(literalText(capNoticeText(limit))),
      },
    ],
  };
}

function returnAction(refs) {
  const bookIdInput = 'input.library.return.bookId';
  const borrowerInput = 'input.library.return.borrowerId';
  // 归还条件必须同时比较书、借阅人和未归还状态：只比书与未归还状态会归还别人的记录。
  const activeLoan = all(
    compare('eq', get(variable('r'), 'bookId'), field(bookIdInput)),
    compare('eq', get(variable('r'), 'borrowerId'), field(borrowerInput)),
    compare('eq', get(variable('r'), 'returned'), literalBool(false)),
  );
  return {
    id: 'library.return',
    name: '还书',
    entityId: 'entity.loan',
    sourceRefs: refs,
    inputFields: [
      { id: bookIdInput, name: '书目', valueType: TEXT, nullable: false, nonEmpty: true, sourceRefs: refs },
      { id: borrowerInput, name: '借阅人', valueType: TEXT, nullable: false, nonEmpty: true, sourceRefs: refs },
    ],
    allowedRoles: ['role.reader'],
    guard: compare('gt', count(filter(field('library.records'), 'r', activeLoan)), literalInt(0)),
    effects: [
      { fieldId: 'library.books', value: map(field('library.books'), 'b', ifElse(
        compare('eq', get(variable('b'), 'id'), field(bookIdInput)),
        record(BOOK_RECORD, {
          id: get(variable('b'), 'id'),
          title: get(variable('b'), 'title'),
          author: get(variable('b'), 'author'),
          availability: literalText('可借'),
        }),
        variable('b'),
      )) },
      { fieldId: 'library.records', value: map(field('library.records'), 'r', ifElse(
        activeLoan,
        record(LOAN_RECORD, {
          id: get(variable('r'), 'id'),
          bookId: get(variable('r'), 'bookId'),
          bookTitle: get(variable('r'), 'bookTitle'),
          borrowerId: get(variable('r'), 'borrowerId'),
          borrowedAtDay: get(variable('r'), 'borrowedAtDay'),
          returned: literalBool(true),
        }),
        variable('r'),
      )) },
    ],
    notices: [
      {
        status: 'denied',
        condition: compare('eq', count(filter(field('library.records'), 'r', activeLoan)), literalInt(0)),
        message: textParts(literalText(noActiveLoanNoticeText())),
      },
    ],
  };
}

function setDayAction(refs) {
  return {
    id: 'library.set-simulated-current-day',
    name: '设置模拟当前天',
    entityId: 'entity.clock',
    sourceRefs: refs,
    inputFields: [{ id: 'input.library.clock.value', name: '目标天', valueType: DAY, nullable: false, nonEmpty: false, sourceRefs: refs }],
    // 模拟时钟是演示控制项，读者与管理员都可以调整；它不是业务权限。
    allowedRoles: ['role.reader', 'role.admin'],
    guard: literalBool(true),
    effects: [{ fieldId: 'library.simulatedNowDay', value: field('input.library.clock.value') }],
    notices: [],
  };
}

// ---------------------------------------------------------------------------
// query module
// ---------------------------------------------------------------------------
export function queryModule() {
  const refs = [SOURCE_ID];
  const loanProjectionFor = loanProjection('loan');
  return {
    schema: 'aisep-rdl-query-module/1',
    id: QUERY_MODULE_ID,
    imports: { modelId: MODEL_ID, schema: 'aisep-requirements-model/2' },
    queries: [
      {
        id: 'query.library.search', name: '书目搜索', sourceRefs: refs,
        inputFields: [{ id: 'input.library.search.keyword', name: '关键词', valueType: TEXT, nullable: false, nonEmpty: false, sourceRefs: refs }],
        allowedRoles: [],
        source: field('library.books'), rowVariable: 'book',
        visibility: literalBool(true),
        predicate: any(
          textMatch(get(variable('book'), 'title'), field('input.library.search.keyword'), 'contains', false),
          textMatch(get(variable('book'), 'author'), field('input.library.search.keyword'), 'contains', false),
        ),
        projection: record(BOOK_RECORD, {
          id: get(variable('book'), 'id'),
          title: get(variable('book'), 'title'),
          author: get(variable('book'), 'author'),
          availability: get(variable('book'), 'availability'),
        }),
        resultType: BOOK_RECORDS,
        orderBy: [], window: { offsetInputId: null, limitInputId: null },
      },
      {
        id: 'query.library.my-loans', name: '我的借阅', sourceRefs: refs,
        inputFields: [], allowedRoles: ['role.reader'],
        source: field('library.records'), rowVariable: 'loan',
        // 可见范围绑定执行期可信 actorId，不读 input 里自报的 borrowerId。
        visibility: compare('eq', get(variable('loan'), 'borrowerId'), { op: 'actorId' }),
        predicate: literalBool(true),
        projection: loanProjectionFor.value,
        resultType: LOAN_RESULT,
        orderBy: [], window: { offsetInputId: null, limitInputId: null },
      },
      {
        id: 'query.library.all-loans', name: '全部借阅记录（管理员）', sourceRefs: refs,
        inputFields: [], allowedRoles: ['role.admin'],
        source: field('library.records'), rowVariable: 'loan',
        visibility: literalBool(true), predicate: literalBool(true),
        projection: loanProjectionFor.value,
        resultType: LOAN_RESULT,
        orderBy: [], window: { offsetInputId: null, limitInputId: null },
      },
      {
        id: 'query.library.overdue', name: '单条借阅的逾期判定', sourceRefs: refs,
        inputFields: [{ id: 'input.library.overdue.recordId', name: '借阅记录', valueType: TEXT, nullable: false, nonEmpty: true, sourceRefs: refs }],
        allowedRoles: [],
        source: field('library.records'), rowVariable: 'loan',
        visibility: literalBool(true),
        // 已归还记录不再进入待归还/逾期口径。
        predicate: all(
          compare('eq', get(variable('loan'), 'id'), field('input.library.overdue.recordId')),
          compare('eq', get(variable('loan'), 'returned'), literalBool(false)),
        ),
        projection: record({ kind: 'record', fields: [
          { id: 'recordId', valueType: TEXT, nullable: false, nonEmpty: true },
          { id: 'elapsedDays', valueType: DAY, nullable: false, nonEmpty: false },
          { id: 'overdueReminderVisible', valueType: BOOL, nullable: false, nonEmpty: false },
        ] }, {
          recordId: get(variable('loan'), 'id'),
          elapsedDays: arithmetic('subtract', field('library.simulatedNowDay'), get(variable('loan'), 'borrowedAtDay')),
          overdueReminderVisible: compare('gte', arithmetic('subtract', field('library.simulatedNowDay'), get(variable('loan'), 'borrowedAtDay')), literalInt(31, 'day')),
        }),
        resultType: { kind: 'list', elementType: { kind: 'record', fields: [
          { id: 'recordId', valueType: TEXT, nullable: false, nonEmpty: true },
          { id: 'elapsedDays', valueType: DAY, nullable: false, nonEmpty: false },
          { id: 'overdueReminderVisible', valueType: BOOL, nullable: false, nonEmpty: false },
        ] } },
        orderBy: [], window: { offsetInputId: null, limitInputId: null },
      },
    ],
  };
}

/** 从当前模型构造来源义务台账建议（每条来源一段，规则证据绑定 guard 路径）。 */
export function obligationsForModel(model, { representativeObjects = 16 } = {}) {
  if (!model || typeof model !== 'object') throw new Error('a requirement model is required to propose obligations');
  const objects = collectObjects(model);
  const rules = (model.actions ?? [])
    .map((action, index) => ({ action, index }))
    .filter(({ action }) => action.guard && action.guard.op !== 'literal');
  return (model.sources ?? []).map((source) => {
    const span = { sourceId: source.id, start: 0, end: String(source.text).length };
    return {
      sourceId: source.id,
      start: 0,
      end: String(source.text).length,
      text: source.text,
      kind: 'behavior',
      ordinal: 0,
      objectRefs: objects.filter((object) => object.sourceRefs?.includes(source.id)).map((object) => object.id).slice(0, representativeObjects),
      questionIds: [],
      representation: 'mapped',
      ruleEvidence: rules.map(({ action, index }) => ({
        objectId: action.id,
        path: `/actions/${index}/guard`,
        form: 'precondition',
        basis: [span],
        assumptions: [],
      })),
    };
  });
}

const OBJECT_COLLECTIONS = ['goals', 'terms', 'roles', 'entities', 'actions', 'constraints', 'qualities', 'questions', 'acceptance'];
function collectObjects(model) {
  const objects = [];
  for (const collection of OBJECT_COLLECTIONS) {
    for (const entry of model[collection] ?? []) {
      if (entry && typeof entry === 'object' && typeof entry.id === 'string') objects.push(entry);
    }
  }
  return objects;
}

/** 业务卡片到来源条款的固定映射（供 UI 显示“依据原话”）。 */
export const GOAL_CLAUSES = Object.freeze({
  'goal.library.search': 'S01',
  'goal.library.borrow-return': 'S02',
  'goal.library.loan-cap': 'S03',
  'goal.library.scope': 'S05',
  'goal.library.identity': 'S06',
  'goal.library.overdue': 'S07',
  'goal.library.revision': 'S08',
});

/** 从当前正式模型的 borrow guard 读取同时借阅上限；读不到返回 null（不猜数字）。 */
export function deriveLimitFromModel(model) {
  const borrow = (model?.actions ?? []).find((action) => action.id === 'library.borrow');
  const clauses = borrow?.guard?.op === 'all' ? borrow.guard.args ?? [] : [];
  for (const clause of clauses) {
    if (clause?.op !== 'compare' || clause.operator !== 'lt') continue;
    const right = clause.right;
    if (right?.op !== 'literal' || right.valueType?.kind !== 'integer') continue;
    const left = JSON.stringify(clause.left ?? {});
    if (left.includes('"op":"count"') && left.includes('library.records')) return right.value;
  }
  return null;
}

/** 当前模型的归还 guard 是否同时比较书、借阅人和未归还状态。 */
export function returnGuardCoversOwner(model) {
  const giveBack = (model?.actions ?? []).find((action) => action.id === 'library.return');
  const guard = JSON.stringify(giveBack?.guard ?? {});
  return ['bookId', 'borrowerId', 'returned'].every((token) => guard.includes(token));
}

// ---------------------------------------------------------------------------
// 场景：手写的完整期望世界（不是执行结果回填）
// ---------------------------------------------------------------------------
const clone = (value) => JSON.parse(JSON.stringify(value));

function titleOf(bookId, seed = readSeed()) {
  const book = seed.world['library.books'].find((item) => item.id === bookId);
  if (!book) throw new Error(`unknown seed book ${bookId}`);
  return book.title;
}

/**
 * 由 seed 基线 + 明确列出的差异组装一个完整世界。
 * @param {{books?: Record<string,string>, records?: Array<object>, nowDay?: number, wallClock?: string}} delta
 */
export function expectedWorld({ books = {}, records = [], nowDay = 0, wallClock } = {}) {
  const seed = readSeed();
  const world = clone(seed.world);
  world['library.simulatedNowDay'] = nowDay;
  if (typeof wallClock === 'string') world['library.wallClock'] = wallClock;
  world['library.books'] = world['library.books'].map((book) => ({ ...book, availability: books[book.id] ?? book.availability }));
  world['library.records'] = records.map((entry) => ({
    id: entry.id,
    bookId: entry.bookId,
    bookTitle: entry.bookTitle ?? titleOf(entry.bookId, seed),
    borrowerId: entry.borrowerId,
    borrowedAtDay: entry.borrowedAtDay,
    returned: entry.returned,
  }));
  return world;
}

const LOAN = (id, bookId, borrowerId, borrowedAtDay, returned) => ({ id, bookId, borrowerId, borrowedAtDay, returned });

const roleSets = Object.freeze({
  reader: { actorRoles: ['role.reader'], actorId: null },
  admin: { actorRoles: ['role.admin'], actorId: null },
});

/**
 * 正式组合规格里声明的场景。命令步骤带完整前后世界，查询步骤带完整行。
 * 额度变化时只有与上限相关的场景改变，其余场景在两个版本下逐字相同。
 */
export function scenariosFor({ limit = 3 } = {}) {
  const seed = readSeed();
  const base = clone(seed.world);
  const limitBooks = ['B1', 'B2', 'B3', 'B4', 'B5'].slice(0, limit);
  const nextBook = `B${limit + 1}`;
  const capBorrowSteps = [];
  const borrowed = {};
  const records = [];
  for (const [index, bookId] of limitBooks.entries()) {
    borrowed[bookId] = '已借';
    records.push(LOAN(`R${index + 1}`, bookId, 'M1', 0, false));
    capBorrowSteps.push({
      id: `step.cap.borrow.${index + 1}`,
      kind: 'command',
      actionId: 'library.borrow',
      actorRoles: roleSets.reader.actorRoles,
      input: { 'input.library.borrow.bookId': bookId, 'input.library.borrow.borrowerId': 'M1' },
      expect: { status: 'allowed', state: expectedWorld({ books: { ...borrowed }, records }) },
    });
  }
  const capWorld = expectedWorld({ books: { ...borrowed }, records });
  capBorrowSteps.push({
    id: 'step.cap.over-limit-denied',
    kind: 'command',
    actionId: 'library.borrow',
    actorRoles: roleSets.reader.actorRoles,
    input: { 'input.library.borrow.bookId': nextBook, 'input.library.borrow.borrowerId': 'M1' },
    expect: { status: 'denied', state: capWorld, notices: [capNoticeText(limit)] },
  });

  const afterFirstBorrow = expectedWorld({ books: { B1: '已借' }, records: [LOAN('R1', 'B1', 'M1', 0, false)] });
  const afterReturn = expectedWorld({ records: [LOAN('R1', 'B1', 'M1', 0, true)] });
  const afterReborrow = expectedWorld({ books: { B1: '已借' }, records: [LOAN('R1', 'B1', 'M1', 0, true), LOAN('R2', 'B1', 'M1', 0, false)] });

  const borrowedByM1 = expectedWorld({ books: { B1: '已借' }, records: [LOAN('R1', 'B1', 'M1', 0, false)] });
  const day30 = expectedWorld({ books: { B1: '已借' }, records: [LOAN('R1', 'B1', 'M1', 0, false)], nowDay: 30 });
  const day31 = expectedWorld({ books: { B1: '已借' }, records: [LOAN('R1', 'B1', 'M1', 0, false)], nowDay: 31 });
  const day5 = expectedWorld({ books: { B1: '已借' }, records: [LOAN('R1', 'B1', 'M1', 0, false)], nowDay: 5 });
  const day5Returned = expectedWorld({ records: [LOAN('R1', 'B1', 'M1', 0, true)], nowDay: 5 });
  const day40Returned = expectedWorld({ records: [LOAN('R1', 'B1', 'M1', 0, true)], nowDay: 40 });

  return [
    {
      schema: 'aisep-rdl-scenario/2',
      id: 'scenario.demo.search',
      name: '按作者搜索书目',
      sourceRefs: [SOURCE_ID],
      acceptanceIds: ['accept.library.search'],
      initialWorld: base,
      steps: [{
        id: 'step.search.author',
        kind: 'query',
        queryId: 'query.library.search',
        actorRoles: [],
        actorId: null,
        input: { 'input.library.search.keyword': '陈立' },
        expect: {
          status: 'allowed',
          rows: seed.world['library.books'].filter((book) => book.author === '陈立').map((book) => ({
            id: book.id, title: book.title, author: book.author, availability: '可借',
          })),
          reasonCodes: [],
          worldUnchanged: true,
        },
      }],
    },
    {
      schema: 'aisep-rdl-scenario/2',
      id: 'scenario.demo.borrow-and-my-loans',
      name: '借书后书目与我的借阅同时更新',
      sourceRefs: [SOURCE_ID],
      acceptanceIds: ['accept.library.circulation'],
      initialWorld: base,
      steps: [
        {
          id: 'step.borrowLoans.borrow',
          kind: 'command',
          actionId: 'library.borrow',
          actorRoles: roleSets.reader.actorRoles,
          input: { 'input.library.borrow.bookId': 'B1', 'input.library.borrow.borrowerId': 'M1' },
          expect: { status: 'allowed', state: afterFirstBorrow },
        },
        {
          id: 'step.borrowLoans.myLoans',
          kind: 'query',
          queryId: 'query.library.my-loans',
          actorRoles: roleSets.reader.actorRoles,
          actorId: 'M1',
          input: {},
          expect: {
            status: 'allowed',
            rows: [{ id: 'R1', bookId: 'B1', title: '算法入门', borrowerId: 'M1', borrowedAtDay: 0, returned: false }],
            reasonCodes: [],
            worldUnchanged: true,
          },
        },
      ],
    },
    {
      schema: 'aisep-rdl-scenario/2',
      id: 'scenario.demo.cap-boundary',
      name: `同时借阅上限 ${limit} 本的边界`,
      sourceRefs: [SOURCE_ID],
      acceptanceIds: ['accept.library.circulation'],
      initialWorld: base,
      steps: capBorrowSteps,
    },
    {
      schema: 'aisep-rdl-scenario/2',
      id: 'scenario.demo.return-and-history',
      name: '归还本人记录、历史保留、可以再借',
      sourceRefs: [SOURCE_ID],
      acceptanceIds: ['accept.library.circulation', 'accept.library.return-own'],
      initialWorld: base,
      steps: [
        {
          id: 'step.returnHistory.borrow',
          kind: 'command',
          actionId: 'library.borrow',
          actorRoles: roleSets.reader.actorRoles,
          input: { 'input.library.borrow.bookId': 'B1', 'input.library.borrow.borrowerId': 'M1' },
          expect: { status: 'allowed', state: afterFirstBorrow },
        },
        {
          id: 'step.returnHistory.return',
          kind: 'command',
          actionId: 'library.return',
          actorRoles: roleSets.reader.actorRoles,
          input: { 'input.library.return.bookId': 'B1', 'input.library.return.borrowerId': 'M1' },
          expect: { status: 'allowed', state: afterReturn },
        },
        {
          id: 'step.returnHistory.reborrow',
          kind: 'command',
          actionId: 'library.borrow',
          actorRoles: roleSets.reader.actorRoles,
          input: { 'input.library.borrow.bookId': 'B1', 'input.library.borrow.borrowerId': 'M1' },
          expect: { status: 'allowed', state: afterReborrow },
        },
      ],
    },
    {
      schema: 'aisep-rdl-scenario/2',
      id: 'scenario.demo.cross-reader-return',
      name: '不能归还别人的借阅记录',
      sourceRefs: [SOURCE_ID],
      acceptanceIds: ['accept.library.return-own'],
      initialWorld: base,
      steps: [
        {
          id: 'step.crossReader.borrow',
          kind: 'command',
          actionId: 'library.borrow',
          actorRoles: roleSets.reader.actorRoles,
          input: { 'input.library.borrow.bookId': 'B1', 'input.library.borrow.borrowerId': 'M1' },
          expect: { status: 'allowed', state: borrowedByM1 },
        },
        {
          id: 'step.crossReader.returnDenied',
          kind: 'command',
          actionId: 'library.return',
          actorRoles: roleSets.reader.actorRoles,
          input: { 'input.library.return.bookId': 'B1', 'input.library.return.borrowerId': 'M2' },
          expect: { status: 'denied', state: borrowedByM1, notices: [noActiveLoanNoticeText()] },
        },
      ],
    },
    {
      schema: 'aisep-rdl-scenario/2',
      id: 'scenario.demo.role-scope',
      name: '读者看不到全部记录，管理员可以',
      sourceRefs: [SOURCE_ID],
      acceptanceIds: ['accept.library.scope'],
      initialWorld: base,
      steps: [
        {
          id: 'step.roleScope.readerDenied',
          kind: 'query',
          queryId: 'query.library.all-loans',
          actorRoles: roleSets.reader.actorRoles,
          actorId: 'M1',
          input: {},
          expect: { status: 'denied', rows: null, reasonCodes: ['ROLE_DENIED'], worldUnchanged: true },
        },
        {
          id: 'step.roleScope.adminEmpty',
          kind: 'query',
          queryId: 'query.library.all-loans',
          actorRoles: roleSets.admin.actorRoles,
          actorId: 'A1',
          input: {},
          expect: { status: 'allowed', rows: [], reasonCodes: [], worldUnchanged: true },
        },
        {
          id: 'step.roleScope.adminBorrowDenied',
          kind: 'command',
          actionId: 'library.borrow',
          actorRoles: roleSets.admin.actorRoles,
          input: { 'input.library.borrow.bookId': 'B1', 'input.library.borrow.borrowerId': 'A1' },
          expect: { status: 'denied', state: base },
        },
      ],
    },
    {
      schema: 'aisep-rdl-scenario/2',
      id: 'scenario.demo.overdue-day30',
      name: '第 30 天不提醒',
      sourceRefs: [SOURCE_ID],
      acceptanceIds: ['accept.library.overdue'],
      initialWorld: base,
      steps: [
        {
          id: 'step.overdue30.borrow',
          kind: 'command',
          actionId: 'library.borrow',
          actorRoles: roleSets.reader.actorRoles,
          input: { 'input.library.borrow.bookId': 'B1', 'input.library.borrow.borrowerId': 'M1' },
          expect: { status: 'allowed', state: borrowedByM1 },
        },
        {
          id: 'step.overdue30.setDay',
          kind: 'command',
          actionId: 'library.set-simulated-current-day',
          actorRoles: roleSets.reader.actorRoles,
          input: { 'input.library.clock.value': 30 },
          expect: { status: 'allowed', state: day30 },
        },
        {
          id: 'step.overdue30.query',
          kind: 'query',
          queryId: 'query.library.overdue',
          actorRoles: [],
          actorId: null,
          input: { 'input.library.overdue.recordId': 'R1' },
          expect: { status: 'allowed', rows: [{ recordId: 'R1', elapsedDays: 30, overdueReminderVisible: false }], reasonCodes: [], worldUnchanged: true },
        },
      ],
    },
    {
      schema: 'aisep-rdl-scenario/2',
      id: 'scenario.demo.overdue-day31',
      name: '第 31 天提醒',
      sourceRefs: [SOURCE_ID],
      acceptanceIds: ['accept.library.overdue'],
      initialWorld: base,
      steps: [
        {
          id: 'step.overdue31.borrow',
          kind: 'command',
          actionId: 'library.borrow',
          actorRoles: roleSets.reader.actorRoles,
          input: { 'input.library.borrow.bookId': 'B1', 'input.library.borrow.borrowerId': 'M1' },
          expect: { status: 'allowed', state: borrowedByM1 },
        },
        {
          id: 'step.overdue31.setDay',
          kind: 'command',
          actionId: 'library.set-simulated-current-day',
          actorRoles: roleSets.reader.actorRoles,
          input: { 'input.library.clock.value': 31 },
          expect: { status: 'allowed', state: day31 },
        },
        {
          id: 'step.overdue31.query',
          kind: 'query',
          queryId: 'query.library.overdue',
          actorRoles: [],
          actorId: null,
          input: { 'input.library.overdue.recordId': 'R1' },
          expect: { status: 'allowed', rows: [{ recordId: 'R1', elapsedDays: 31, overdueReminderVisible: true }], reasonCodes: [], worldUnchanged: true },
        },
      ],
    },
    {
      schema: 'aisep-rdl-scenario/2',
      id: 'scenario.demo.returned-not-reminded',
      name: '已归还记录不再提醒',
      sourceRefs: [SOURCE_ID],
      acceptanceIds: ['accept.library.overdue', 'accept.library.return-own'],
      initialWorld: base,
      steps: [
        {
          id: 'step.returned.borrow',
          kind: 'command',
          actionId: 'library.borrow',
          actorRoles: roleSets.reader.actorRoles,
          input: { 'input.library.borrow.bookId': 'B1', 'input.library.borrow.borrowerId': 'M1' },
          expect: { status: 'allowed', state: borrowedByM1 },
        },
        {
          id: 'step.returned.setDay5',
          kind: 'command',
          actionId: 'library.set-simulated-current-day',
          actorRoles: roleSets.reader.actorRoles,
          input: { 'input.library.clock.value': 5 },
          expect: { status: 'allowed', state: day5 },
        },
        {
          id: 'step.returned.return',
          kind: 'command',
          actionId: 'library.return',
          actorRoles: roleSets.reader.actorRoles,
          input: { 'input.library.return.bookId': 'B1', 'input.library.return.borrowerId': 'M1' },
          expect: { status: 'allowed', state: day5Returned },
        },
        {
          id: 'step.returned.setDay40',
          kind: 'command',
          actionId: 'library.set-simulated-current-day',
          actorRoles: roleSets.reader.actorRoles,
          input: { 'input.library.clock.value': 40 },
          expect: { status: 'allowed', state: day40Returned },
        },
        {
          id: 'step.returned.query',
          kind: 'query',
          queryId: 'query.library.overdue',
          actorRoles: [],
          actorId: null,
          input: { 'input.library.overdue.recordId': 'R1' },
          expect: { status: 'allowed', rows: [], reasonCodes: [], worldUnchanged: true },
        },
      ],
    },
  ];
}

/** 场景期望的稳定摘要：D04 用它说明“差异只影响与上限有关的场景”。 */
export function scenarioExpectationHashes() {
  const hash = (value) => JSON.stringify(value);
  return Object.fromEntries(scenariosFor({ limit: 3 }).map((scenario) => [scenario.id, hash(scenario)]));
}

// ---------------------------------------------------------------------------
// 固定解析计划：真实服务动作的批次
// ---------------------------------------------------------------------------
/**
 * 生成载入固定解析所需的 patch 批次。每个批次 <= 12 个操作（正式上限 16）。
 * @returns {{model: object[], composed: object[], targetSchema: string}}
 */
export function interpretationPlan({ limit = 3 } = {}) {
  const model = modelFor({ limit });
  const modelPatches = [
    ...model.goals.map((value) => ({ op: 'upsert', collection: 'goals', value })),
    ...model.terms.map((value) => ({ op: 'upsert', collection: 'terms', value })),
    ...model.roles.map((value) => ({ op: 'upsert', collection: 'roles', value })),
    ...model.entities.map((value) => ({ op: 'upsert', collection: 'entities', value })),
    ...model.actions.map((value) => ({ op: 'upsert', collection: 'actions', value })),
    ...model.acceptance.map((value) => ({ op: 'upsert', collection: 'acceptance', value })),
  ];
  const module = queryModule();
  const composedPatches = [
    ...module.queries.map((query) => ({ op: 'upsert-query', moduleId: module.id, query, expectedObjectHash: null })),
    ...scenariosFor({ limit }).map((scenario) => ({ op: 'upsert-scenario-v2', scenario, expectedObjectHash: null })),
  ];
  return {
    targetSchema: 'aisep-requirements-model/2',
    model: chunk(modelPatches, 12),
    composed: chunk(composedPatches, 12),
  };
}

function chunk(items, size) {
  const batches = [];
  for (let index = 0; index < items.length; index += size) batches.push(items.slice(index, index + size));
  return batches;
}

/**
 * 上限 3→4 的受控修订批次。
 *
 * 只改变额度及其必然变化的边界期望：
 *   - goal.library.loan-cap / accept.library.circulation 的句子；
 *   - library.borrow 的 guard 与拒绝提示；
 *   - scenario.demo.cap-boundary 的边界步骤。
 * 其余场景、角色、归还、逾期和搜索规则逐字保留。
 *
 * @param {{fromLimit?: number, toLimit?: number, feedbackSourceId: string, scenarioHashes: Record<string,string>, note?: string, attestExpectationReview?: boolean}} options
 */
export function revisionPlan({ fromLimit = 3, toLimit = 4, feedbackSourceId, scenarioHashes, note = '', attestExpectationReview = false } = {}) {
  if (!feedbackSourceId) throw new Error('the limit revision must cite the preserved feedback source');
  if (!Number.isSafeInteger(toLimit) || toLimit <= 0) throw new Error('the revised limit must be a positive integer');
  const current = modelFor({ limit: fromLimit });
  const next = modelFor({ limit: toLimit });
  const goal = next.goals.find((item) => item.id === 'goal.library.loan-cap');
  const acceptance = next.acceptance.find((item) => item.id === 'accept.library.circulation');
  const borrow = next.actions.find((item) => item.id === 'library.borrow');
  // 修订依据同时引用原始业务说明和新的反馈来源：变更不能只靠“新的原话”擦掉旧依据。
  goal.sourceRefs = [SOURCE_ID, feedbackSourceId];
  acceptance.sourceRefs = [SOURCE_ID, feedbackSourceId];
  borrow.sourceRefs = [SOURCE_ID, feedbackSourceId];

  const scenario = scenariosFor({ limit: toLimit }).find((item) => item.id === 'scenario.demo.cap-boundary');
  const previousScenarioHash = scenarioHashes?.['scenario.demo.cap-boundary'] ?? null;
  const modelPatches = [
    { op: 'upsert', collection: 'goals', value: goal },
    { op: 'upsert', collection: 'acceptance', value: acceptance },
    { op: 'upsert', collection: 'actions', value: borrow },
  ];
  const composedPatches = [{
    op: 'upsert-scenario-v2',
    scenario,
    expectedObjectHash: previousScenarioHash,
  }];
  return {
    model: chunk(modelPatches, 12),
    composed: chunk(composedPatches, 12),
    // 默认不替演示者“预先审阅”期望变更：变更交易会把它记录成待审义务，
    // 由演示者在页面上看到差异与受影响用例后显式确认（review-expectation）。
    patchEvidence: {
      feedbackSourceId,
      ...(attestExpectationReview
        ? {
            ...(previousScenarioHash ? { targetObjectId: 'scenario.demo.cap-boundary', targetObjectHash: previousScenarioHash } : {}),
            expectationReview: [{
              scenarioId: 'scenario.demo.cap-boundary',
              basisSourceIds: [feedbackSourceId],
              note: note || `上限由 ${fromLimit} 改为 ${toLimit}：只有额度边界期望随之改变，其余行为保持原样。`,
            }],
          }
        : {}),
      note: note || `把每位读者的同时借阅上限从 ${fromLimit} 改为 ${toLimit}，依据新增反馈来源。`,
    },
    expectationReview: {
      scenarioId: 'scenario.demo.cap-boundary',
      basisSourceIds: [feedbackSourceId],
      note: note || `上限由 ${fromLimit} 改为 ${toLimit}：只有额度边界期望随之改变，其余行为保持原样。`,
    },
    changed: { goals: ['goal.library.loan-cap'], acceptance: ['accept.library.circulation'], actions: ['library.borrow'], scenarios: ['scenario.demo.cap-boundary'] },
    unchanged: { previousModel: current.id, note: '搜索、归还、角色范围与逾期规则未改动。' },
  };
}

/** 修订差异的业务读法：给 UI 展示“改了什么、影响什么”，不做业务判定。 */
export function revisionSummary({ fromLimit = 3, toLimit = 4 } = {}) {
  return {
    sentence: `每位读者最多同时借 ${fromLimit} 本 → 每位读者最多同时借 ${toLimit} 本`,
    from: fromLimit,
    to: toLimit,
    affectedRules: ['goal.library.loan-cap', 'accept.library.circulation', 'library.borrow', 'scenario.demo.cap-boundary'],
    affectedScenarios: ['scenario.demo.cap-boundary'],
    unchangedRules: ['goal.library.search', 'goal.library.borrow-return', 'goal.library.scope', 'goal.library.identity', 'goal.library.overdue', 'library.return', 'query.library.search', 'query.library.my-loans', 'query.library.all-loans', 'query.library.overdue'],
  };
}
