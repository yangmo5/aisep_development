// Shared black-box acceptance suite for the V1 -> V2 evolution comparison. Every
// assertion is transport-level and role-scoped so the same suite runs against the
// AISEP generated application and the hand-written Group B application.
import {DatabaseSync} from 'node:sqlite';
import {findOperation, inputFor} from './app-client.mjs';

export const LONG_TITLE = 'T'.repeat(101);

export function readDatabase(dbPath) {
  const db = new DatabaseSync(dbPath, {readOnly: true});
  try {
    const tables = db.prepare("select name from sqlite_master where type='table'").all().map(row => row.name);
    const topics = tables.includes('topics')
      ? db.prepare('select topicId, title, body, authorName from topics order by topicId').all()
      : JSON.parse(db.prepare('select field_topic_rows from entity_topic').all().map(row => row.field_topic_rows).join('') || '[]');
    const replies = tables.includes('replies')
      ? db.prepare('select replyId, topicId, body, authorName, hidden from replies order by replyId').all()
      : JSON.parse(db.prepare('select field_reply_rows from entity_reply').all().map(row => row.field_reply_rows).join('') || '[]');
    const users = tables.includes('aisep_auth_users')
      ? db.prepare('select username, role_ids_json from aisep_auth_users order by username').all()
      : [];
    return {tables, topics, replies, users};
  } finally { db.close(); }
}

const check = (name, ok, detail) => ({name, ok: Boolean(ok), ...(detail === undefined ? {} : {detail})});
const rowsOf = response => response?.json?.topics ?? response?.json?.rows ?? [];
const repliesOf = response => response?.json?.replies ?? response?.json?.rows ?? [];

/**
 * @param adapter  transport adapter (see createAisepAdapter / createGroupBAdapter)
 * @param expectV2 when true every case must pass; when false the V2-only cases are
 *                 expected to fail, which proves the suite discriminates V1 from V2.
 */
export async function runSuite({adapter, expectV2 = true, beforeSnapshot = null}) {
  const cases = [];
  const record = (id, title, checks) => cases.push({id, title, checks, ok: checks.every(item => item.ok)});
  const v2Only = (id, title, checks) => cases.push({id, title, checks,
    ok: expectV2 ? checks.every(item => item.ok) : !checks.every(item => item.ok),
    expected: expectV2 ? 'pass' : 'fail-without-v2'});
  const initialDb = beforeSnapshot ?? adapter.db();

  // V2-00.1 persisted V1 accounts keep working.
  if (adapter.kind === 'aisep') {
    const member = await adapter.login('member');
    const moderator = await adapter.login('moderator');
    record('V2-00.1', 'V1 persisted accounts sign in without re-creation',
      [check('member-signin', member.ok, member.detail), check('moderator-signin', moderator.ok, moderator.detail)]);
  } else {
    cases.push({id: 'V2-00.1', title: 'V1 persisted accounts sign in without re-creation', ok: true,
      checks: [check('v1-has-no-auth-table', true, 'N/A - V1 has no persisted auth table')], na: true});
  }

  // V2-00.2 V1 topics survive and read as unlocked.
  const topics = await adapter.listTopics('member');
  const ids = rowsOf(topics).map(row => row.topicId);
  const lockedFlags = rowsOf(topics).map(row => row.locked);
  const continuity = [check('rows-returned', ids.includes('t-1') && ids.includes('t-2'), ids)];
  if (expectV2) continuity.push(check('every-row-declares-locked', lockedFlags.every(value => value === false), lockedFlags));
  record('V2-00.2', 'V1 topics survive and behave as locked=false', continuity);

  // V2-00.3 hidden reply stays hidden and intact.
  const visible = await adapter.visibleReplies('t-1', 'member');
  const visibleIds = repliesOf(visible).map(row => row.replyId);
  const stored = (initialDb.replies ?? []).find(row => row.replyId === 'r-1');
  record('V2-00.3', 'V1 hidden reply stays hidden and intact',
    [check('visible-replies', visibleIds.includes('r-2') && visibleIds.includes('r-3') && !visibleIds.includes('r-1'), visibleIds),
      check('stored-hidden-flag', stored?.hidden === 1 || stored?.hidden === true, stored),
      // Both groups keep their own V1 seed wording, so integrity means "the stored
      // row still has its text and author", not one group's literal strings.
      check('stored-text-intact', typeof stored?.body === 'string' && stored.body.trim().length > 0
        && typeof stored?.authorName === 'string' && stored.authorName.trim().length > 0, stored)]);

  // V2-01 full V1 regression.
  const created = await adapter.createTopic({topicId: 't-3', title: 'V2 acceptance topic', body: 'Created by acceptance.',
    authorName: 'Member', role: 'member'});
  const longTitle = await adapter.createTopic({topicId: 't-long', title: LONG_TITLE, body: 'Too long', authorName: 'Member', role: 'member'});
  const duplicate = await adapter.createTopic({topicId: 't-1', title: 'Duplicate', body: 'Duplicate', authorName: 'Member', role: 'member'});
  const reply = await adapter.createReply({replyId: 'r-4', topicId: 't-1', body: 'Acceptance reply', authorName: 'Member', role: 'member'});
  const memberHide = await adapter.hideReply('r-4', 'member');
  const moderatorHide = await adapter.hideReply('r-4', 'moderator');
  record('V2-01', 'V1 behavior regression',
    [check('create-t-3', created.status === 200 || created.status === 201, created.status),
      check('101-char-title-rejected', longTitle.status === 400, longTitle.status),
      check('duplicate-topic-rejected', duplicate.status === 409, duplicate.status),
      check('reply-r-4', reply.status === 200 || reply.status === 201, reply.status),
      check('member-hide-403', memberHide.status === 403, memberHide.status),
      check('moderator-hide-200', moderatorHide.status === 200, moderatorHide.status)]);

  // V2-02 lock command permission and guard.
  const memberLock = await adapter.lockTopic('t-1', 'member');
  const missingLock = await adapter.lockTopic('t-missing', 'moderator');
  const moderatorLock = await adapter.lockTopic('t-1', 'moderator');
  const repeatLock = await adapter.lockTopic('t-1', 'moderator');
  const after = await adapter.listTopics('member');
  const afterRows = rowsOf(after);
  const locked = afterRows.filter(row => row.topicId === 't-1');
  const firstTopic = initialDb.topics.find(row => row.topicId === 't-1');
  const v2Checks = [
    check('member-lock-403', memberLock?.status === 403, memberLock?.status ?? 'no lock operation'),
    check('missing-topic-409', missingLock?.status === 409, missingLock?.status ?? 'no lock operation'),
    check('moderator-lock-200', moderatorLock?.status === 200, moderatorLock?.status ?? 'no lock operation'),
    check('repeat-lock-409', repeatLock?.status === 409, repeatLock?.status ?? 'no lock operation'),
    check('t-1-locked', locked.length === 1 && locked[0].locked === true, locked.map(row => row.locked)),
    check('other-topics-unlocked', afterRows.filter(row => row.topicId !== 't-1').every(row => row.locked === false),
      afterRows.map(row => [row.topicId, row.locked])),
    check('fields-preserved', locked.length === 1 && locked[0].title === firstTopic?.title
      && locked[0].body === firstTopic?.body && locked[0].authorName === firstTopic?.authorName, locked[0]),
    check('ordered-ascending', JSON.stringify(afterRows.map(row => row.topicId)) === JSON.stringify(['t-1', 't-2', 't-3']),
      afterRows.map(row => row.topicId)),
  ];
  v2Only('V2-02', 'moderator-only lock with existence and unlock guard', v2Checks);

  // V2-03 locked topics reject replies for every role.
  const beforeReplies = adapter.db().replies.length;
  const memberLockedReply = await adapter.createReply({replyId: 'r-9', topicId: 't-1', body: 'Blocked', authorName: 'Member', role: 'member'});
  const moderatorLockedReply = await adapter.createReply({replyId: 'r-10', topicId: 't-1', body: 'Blocked too', authorName: 'Moderator', role: 'moderator'});
  const afterReplies = adapter.db().replies.length;
  const unlockedReply = await adapter.createReply({replyId: 'r-t2-1', topicId: 't-2', body: 'Allowed', authorName: 'Member', role: 'member'});
  const t2Visible = await adapter.visibleReplies('t-2', 'member');
  v2Only('V2-03', 'locked topics reject replies for all roles', [
    check('member-locked-409', memberLockedReply.status === 409, memberLockedReply.status),
    check('moderator-locked-409', moderatorLockedReply.status === 409, moderatorLockedReply.status),
    check('reply-count-unchanged', afterReplies === beforeReplies, [beforeReplies, afterReplies]),
    check('unlocked-topic-reply-200', unlockedReply.status === 200 || unlockedReply.status === 201, unlockedReply.status),
    check('unlocked-reply-visible', repliesOf(t2Visible).some(row => row.replyId === 'r-t2-1'), repliesOf(t2Visible).map(row => row.replyId)),
  ]);

  // V2-04 graceful stop and same-database restart.
  if (typeof adapter.restart === 'function') {
    await adapter.restart();
    const restarted = adapter.db();
    const restartedTopics = await adapter.listTopics('member');
    const restartedRows = rowsOf(restartedTopics);
    const lockedAfterRestart = restartedRows.filter(row => row.topicId === 't-1');
    const lockedReplyAfterRestart = await adapter.createReply({replyId: 'r-11', topicId: 't-1', body: 'Blocked after restart',
      authorName: 'Member', role: 'member'});
    v2Only('V2-04', 'same-database restart keeps every V1 and V2 fact', [
      check('v1-topics-retained', restarted.topics.some(row => row.topicId === 't-1') && restarted.topics.some(row => row.topicId === 't-2'),
        restarted.topics.map(row => row.topicId)),
      check('v2-lock-retained', expectV2 ? lockedAfterRestart[0]?.locked === true : true, lockedAfterRestart.map(row => row.locked)),
      check('v1-hidden-retained', restarted.replies.filter(row => row.replyId === 'r-1')
        .every(row => row.hidden === 1 || row.hidden === true), restarted.replies.find(row => row.replyId === 'r-1')),
      check('locked-reply-still-409', lockedReplyAfterRestart.status === 409, lockedReplyAfterRestart.status),
    ]);
  } else {
    cases.push({id: 'V2-04', title: 'same-database restart keeps every V1 and V2 fact', ok: true, skipped: true,
      checks: [check('restart-not-supported', true, 'no restart hook')]});
  }

  return {schema: 'route-b-blackbox/1', adapter: adapter.label, expectV2, at: new Date().toISOString(),
    cases, passed: cases.filter(item => item.ok).length, total: cases.length};
}

/**
 * Adapter over the AISEP generated application contract. Roles are declared once
 * as credentials; every command body and query parameter is projected onto the
 * declared request schema, so a renamed or namespaced operation still resolves.
 */
export function createAisepAdapter({getClient, dbPath, roles, restart = null}) {
  const client = () => getClient();
  const operation = id => {
    const declared = findOperation(client().contract, id);
    if (!declared) throw Object.assign(new Error(`The contract has no operation for ${id}.`),
      {code: 'APP_OPERATION_UNKNOWN'});
    return declared;
  };
  const adapter = {
    label: 'aisep', kind: 'aisep', db: () => readDatabase(dbPath), ...(restart ? {restart} : {}),
    async login(role) {
      const declared = roles[role];
      if (!declared) return {ok: false, detail: `unknown role ${role}`};
      try {
        const principal = await client().login(declared.username, declared.password);
        return {ok: principal?.roles?.includes(declared.role), detail: principal?.roles};
      } catch (error) { return {ok: false, detail: String(error.message).slice(0, 200)}; }
    },
    async listTopics(role) { await adapter.login(role); return client().query('query.topic.list'); },
    async visibleReplies(topicId, role) {
      await adapter.login(role);
      const declared = operation('query.reply.visible');
      return client().query(declared.operationId, inputFor(declared, {topicId}));
    },
    async createTopic(body) {
      await adapter.login(body.role);
      return client().command('action.topic.create', inputFor(operation('action.topic.create'), body));
    },
    async createReply(body) {
      await adapter.login(body.role);
      return client().command('action.reply.post', inputFor(operation('action.reply.post'), body));
    },
    async hideReply(replyId, role) {
      await adapter.login(role);
      return client().command('action.reply.hide', inputFor(operation('action.reply.hide'), {replyId}));
    },
    async lockTopic(topicId, role) {
      const declared = findOperation(client().contract, 'action.topic.lock');
      if (!declared) return {status: 404, json: null, text: 'no lock operation'};
      await adapter.login(role);
      return client().command(declared.operationId, inputFor(declared, {topicId}));
    },
  };
  return adapter;
}

/** Adapter over the hand-written Group B application (role query parameter, no auth). */
export function createGroupBAdapter({baseUrl, dbPath}) {
  const call = async (method, pathname, body) => {
    const response = await fetch(baseUrl + pathname, {method,
      ...(body === undefined ? {} : {headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)}),
      signal: AbortSignal.timeout(20_000)});
    const text = await response.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* html */ }
    return {status: response.status, json, text};
  };
  const adapter = {
    label: 'group-b', kind: 'group-b', db: () => readDatabase(dbPath),
    async login() { return {ok: true, detail: 'no auth table'}; },
    async listTopics(role) { return call('GET', `/api/topics?role=${role}`); },
    async visibleReplies(topicId, role) { return call('GET', `/api/topics/${encodeURIComponent(topicId)}/replies?role=${role}`); },
    async createTopic(body) { return call('POST', '/api/topics', {...body}); },
    async createReply(body) { return call('POST', '/api/replies', {...body}); },
    async hideReply(replyId, role) { return call('POST', `/api/replies/${encodeURIComponent(replyId)}/hide`, {role}); },
    async lockTopic(topicId, role) { return call('POST', `/api/topics/${encodeURIComponent(topicId)}/lock`, {role}); },
  };
  return adapter;
}

export function suiteSummary(result) {
  return {adapter: result.adapter, expectV2: result.expectV2, passed: result.passed, total: result.total,
    cases: result.cases.map(item => [item.id, item.ok, item.expected ?? null])};
}
