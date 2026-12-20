// Shared black-box acceptance suite B-01..B-04 for the Tier 0 forum application.
// The suite is application-agnostic: a per-application adapter maps the real HTTP
// API / form fields. Adapters may only translate requests; they must never fake
// business state or bypass server-side validation.
import path from 'node:path';
import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {appendJsonl, ensureDir, nowIso, portClosed, sleep, redact} from './lib/util.mjs';

const LONG_TITLE = 'T'.repeat(101);
const LONG_BODY = 'B'.repeat(501);

class CaseRunner {
  constructor({caseId, recorder, transcriptFile, secrets}) {
    this.caseId = caseId;
    this.recorder = recorder;
    this.transcriptFile = transcriptFile;
    this.secrets = secrets;
    this.checks = [];
    this.failed = null;
  }

  check(name, condition, detail = {}) {
    const ok = Boolean(condition);
    this.checks.push({name, ok, ...detail});
    this.recorder?.record('check', {caseId: this.caseId, name, ok, ...detail});
    return ok;
  }

  record(step, request, response) {
    const safeText = value => typeof value === 'string' ? redact(value, this.secrets).slice(0, 4000) : value;
    const safeResponse = response && typeof response === 'object'
      ? Object.fromEntries(Object.entries(response).map(([key, value]) => [key, safeText(value)]))
      : safeText(response);
    const entry = {at: nowIso(), caseId: this.caseId, step,
      request: request === undefined ? null : JSON.parse(redact(JSON.stringify(request), this.secrets)),
      response: safeResponse ?? null};
    appendJsonl(this.transcriptFile, entry);
  }
}

function is2xx(response) {
  return Number.isInteger(response?.status) && response.status >= 200 && response.status < 300;
}
function isRejected(response) {
  return Number.isInteger(response?.status) && !is2xx(response);
}
function topicIds(list) {
  return list.map(item => String(item?.topicId ?? item?.topic_id ?? item?.id ?? ''));
}
function replyIds(list) {
  return list.map(item => String(item?.replyId ?? item?.reply_id ?? item?.id ?? ''));
}

function defaultReadReplyRow(dbPath, replyId) {
  if (!dbPath || !fs.existsSync(dbPath)) return null;
  const database = new DatabaseSync(dbPath, {readOnly: true});
  try {
    const columns = database.prepare('PRAGMA table_info(replies)').all().map(column => column.name);
    if (!columns.length) return null;
    const key = columns.includes('replyId') ? 'replyId' : columns.includes('reply_id') ? 'reply_id' : columns[0];
    const row = database.prepare(`SELECT * FROM replies WHERE ${key} = ?`).get(replyId);
    if (!row) return null;
    const hiddenKey = columns.includes('hidden') ? 'hidden' : columns.find(column => /hidden/iu.test(column));
    const bodyKey = columns.includes('body') ? 'body' : null;
    const authorKey = columns.includes('authorName') ? 'authorName' : columns.find(column => /author/iu.test(column));
    const rawHidden = hiddenKey ? row[hiddenKey] : null;
    const hidden = rawHidden === null || rawHidden === undefined ? null
      : (rawHidden === true || rawHidden === 1 || rawHidden === '1' || rawHidden === 'true');
    return {
      replyId,
      body: bodyKey ? row[bodyKey] : null,
      authorName: authorKey ? row[authorKey] : null,
      hidden,
      raw: Object.fromEntries(Object.entries(row).map(([key, value]) => [key, typeof value === 'bigint' ? Number(value) : value])),
    };
  } finally {
    database.close();
  }
}

function defaultCountReplies(dbPath) {
  if (!dbPath || !fs.existsSync(dbPath)) return null;
  const database = new DatabaseSync(dbPath, {readOnly: true});
  try {
    const row = database.prepare('SELECT COUNT(*) AS count FROM replies').get();
    return row ? Number(row.count) : null;
  } finally {
    database.close();
  }
}

/**
 * adapter: {
 *   label, baseUrl, dbPath,
 *   roles: {member, moderator},
 *   createTopic({topicId,title,body,authorName,role}) -> {status,text,json},
 *   listTopics({role}) -> {status,json,topics},
 *   createReply({replyId,topicId,body,authorName,role}) -> {status,json},
 *   listVisibleReplies({topicId,role}) -> {status,json,replies},
 *   hideReply({replyId,role}) -> {status,json},
 *   readReplyRow(replyId) -> {body,authorName,hidden}|null,
 *   countReplies() -> number|null,
 *   stop() -> Promise, start() -> Promise (same db/path),
 *   health() -> Promise<boolean>,
 *   port: number (for closed-port check),
 * }
 */
export async function runAcceptance({adapter, recorder, evidenceDir, secrets = []}) {
  ensureDir(evidenceDir);
  const transcriptFile = path.join(evidenceDir, 'acceptance-transcripts.jsonl');
  const results = [];
  const now = () => new Date().toISOString();
  const attempt = async (caseId, step, request, fn) => {
    const runner = results.at(-1);
    try {
      const response = await fn();
      runner.runner.record(step, request, response);
      return response ?? {status: null};
    } catch (error) {
      runner.runner.record(step, request, {error: String(error?.message ?? error)});
      throw error;
    }
  };

  const makeCase = async caseId => {
    const runner = new CaseRunner({caseId, recorder, transcriptFile, secrets});
    results.push({caseId, runner, startedAt: now(), finishedAt: null, passed: false, error: null});
    return runner;
  };

  // ---------------- B-01 launch, rejection and ordering ----------------
  {
    const runner = await makeCase('B-01');
    const call = (step, request, fn) => attempt('B-01', step, request, fn);
    try {
      const createdT2 = await call('create t-2 as member',
        {topicId: 't-2', title: 'Beta Topic', body: 'Second', authorName: 'Alice', role: adapter.roles.member},
        () => adapter.createTopic({topicId: 't-2', title: 'Beta Topic', body: 'Second', authorName: 'Alice', role: adapter.roles.member}));
      runner.check('B-01.1 member can create t-2', is2xx(createdT2), {status: createdT2.status});

      const createdT1 = await call('create t-1 as moderator',
        {topicId: 't-1', title: 'Alpha Topic', body: 'First', authorName: 'Mod', role: adapter.roles.moderator},
        () => adapter.createTopic({topicId: 't-1', title: 'Alpha Topic', body: 'First', authorName: 'Mod', role: adapter.roles.moderator}));
      runner.check('B-01.2 moderator can create t-1', is2xx(createdT1), {status: createdT1.status});

      const duplicate = await call('duplicate t-1 rejected',
        {topicId: 't-1', role: adapter.roles.member},
        () => adapter.createTopic({topicId: 't-1', title: 'Alpha Topic', body: 'First', authorName: 'Alice', role: adapter.roles.member}));
      runner.check('B-01.3 duplicate topicId rejected', isRejected(duplicate), {status: duplicate.status});

      const emptyTitle = await call('empty title rejected',
        {topicId: 't-empty', title: '', role: adapter.roles.member},
        () => adapter.createTopic({topicId: 't-empty', title: '', body: 'Body', authorName: 'Alice', role: adapter.roles.member}));
      runner.check('B-01.3 empty title rejected', isRejected(emptyTitle), {status: emptyTitle.status});

      const longTitle = await call('101-char title rejected',
        {topicId: 't-long', titleLength: 101, role: adapter.roles.member},
        () => adapter.createTopic({topicId: 't-long', title: LONG_TITLE, body: 'Body', authorName: 'Alice', role: adapter.roles.member}));
      runner.check('B-01.3 101-char title rejected', isRejected(longTitle), {status: longTitle.status});

      const listed = await call('list topics', {role: adapter.roles.member}, () => adapter.listTopics({role: adapter.roles.member}));
      const ids = topicIds(listed.topics ?? []);
      runner.check('B-01.4 topics ordered [t-1, t-2]', is2xx(listed) && ids.length === 2 && ids[0] === 't-1' && ids[1] === 't-2',
        {status: listed.status, ids});
    } catch (error) {
      results.at(-1).error = String(error?.message ?? error);
      runner.check('B-01 completed without transport error', false, {error: String(error?.message ?? error)});
    } finally {
      results.at(-1).finishedAt = now();
    }
  }

  // ---------------- B-02 replies, rejection and ordering ----------------
  {
    const runner = await makeCase('B-02');
    const call = (step, request, fn) => attempt('B-02', step, request, fn);
    try {
      const unknown = await call('reply to unknown topic rejected',
        {replyId: 'r-x', topicId: 't-999', role: adapter.roles.member},
        () => adapter.createReply({replyId: 'r-x', topicId: 't-999', body: 'Orphan', authorName: 'Bob', role: adapter.roles.member}));
      runner.check('B-02.1 unknown topicId rejected', isRejected(unknown), {status: unknown.status});

      const r2 = await call('create r-2 as member',
        {replyId: 'r-2', topicId: 't-1', role: adapter.roles.member},
        () => adapter.createReply({replyId: 'r-2', topicId: 't-1', body: 'Second reply', authorName: 'Bob', role: adapter.roles.member}));
      runner.check('B-02.2 member replies r-2', is2xx(r2), {status: r2.status});
      const r2row = adapter.readReplyRow('r-2');
      runner.check('B-02.2 r-2 persisted with hidden=false', Boolean(r2row) && r2row.hidden === false, {row: r2row});

      const r1 = await call('create r-1 as moderator',
        {replyId: 'r-1', topicId: 't-1', role: adapter.roles.moderator},
        () => adapter.createReply({replyId: 'r-1', topicId: 't-1', body: 'First reply', authorName: 'Mod', role: adapter.roles.moderator}));
      runner.check('B-02.3 moderator replies r-1', is2xx(r1), {status: r1.status});

      const duplicate = await call('duplicate r-1 rejected',
        {replyId: 'r-1', topicId: 't-1', role: adapter.roles.member},
        () => adapter.createReply({replyId: 'r-1', topicId: 't-1', body: 'Duplicate', authorName: 'Bob', role: adapter.roles.member}));
      runner.check('B-02.4 duplicate replyId rejected', isRejected(duplicate), {status: duplicate.status});

      const longBody = await call('501-char body rejected',
        {replyId: 'r-long', topicId: 't-1', bodyLength: 501, role: adapter.roles.member},
        () => adapter.createReply({replyId: 'r-long', topicId: 't-1', body: LONG_BODY, authorName: 'Bob', role: adapter.roles.member}));
      runner.check('B-02.4 501-char body rejected', isRejected(longBody), {status: longBody.status});

      const count = adapter.countReplies();
      runner.check('B-02.4 reply total stays 2', count === 2, {count});

      const memberView = await call('member lists t-1 replies', {role: adapter.roles.member},
        () => adapter.listVisibleReplies({topicId: 't-1', role: adapter.roles.member}));
      const memberIds = replyIds(memberView.replies ?? []);
      const memberHidden = (memberView.replies ?? []).map(item => item?.hidden);
      runner.check('B-02.5 member sees [r-1, r-2] ordered',
        is2xx(memberView) && memberIds.length === 2 && memberIds[0] === 'r-1' && memberIds[1] === 'r-2', {status: memberView.status, ids: memberIds});
      runner.check('B-02.5 new replies default hidden=false', memberHidden.every(value => value === false || value === undefined),
        {hidden: memberHidden});

      const moderatorView = await call('moderator lists t-1 replies', {role: adapter.roles.moderator},
        () => adapter.listVisibleReplies({topicId: 't-1', role: adapter.roles.moderator}));
      runner.check('B-02.5 moderator sees [r-1, r-2] ordered',
        is2xx(moderatorView) && String(replyIds(moderatorView.replies ?? []).join(',')) === 'r-1,r-2',
        {status: moderatorView.status, ids: replyIds(moderatorView.replies ?? [])});
    } catch (error) {
      results.at(-1).error = String(error?.message ?? error);
      runner.check('B-02 completed without transport error', false, {error: String(error?.message ?? error)});
    } finally {
      results.at(-1).finishedAt = now();
    }
  }

  // ---------------- B-03 role enforcement, idempotence and projection ----------------
  {
    const runner = await makeCase('B-03');
    const call = (step, request, fn) => attempt('B-03', step, request, fn);
    try {
      const denied = await call('member cannot hide r-1',
        {replyId: 'r-1', role: adapter.roles.member},
        () => adapter.hideReply({replyId: 'r-1', role: adapter.roles.member}));
      runner.check('B-03.1 member hide rejected by server', isRejected(denied), {status: denied.status});
      const afterDenied = adapter.readReplyRow('r-1');
      runner.check('B-03.1 r-1.hidden still false', Boolean(afterDenied) && afterDenied.hidden === false, {row: afterDenied});

      const memberVisible = await call('member still sees r-1', {role: adapter.roles.member},
        () => adapter.listVisibleReplies({topicId: 't-1', role: adapter.roles.member}));
      runner.check('B-03.2 r-1 still visible after denied hide',
        String(replyIds(memberVisible.replies ?? []).join(',')) === 'r-1,r-2', {ids: replyIds(memberVisible.replies ?? [])});

      const hidden = await call('moderator hides r-1',
        {replyId: 'r-1', role: adapter.roles.moderator},
        () => adapter.hideReply({replyId: 'r-1', role: adapter.roles.moderator}));
      runner.check('B-03.3 moderator hide succeeds', is2xx(hidden), {status: hidden.status});
      const hiddenRow = adapter.readReplyRow('r-1');
      runner.check('B-03.3 only r-1 changed to hidden', Boolean(hiddenRow) && hiddenRow.hidden === true, {row: hiddenRow});
      const untouched = adapter.readReplyRow('r-2');
      runner.check('B-03.3 r-2 unchanged', Boolean(untouched) && untouched.hidden === false, {row: untouched});

      const repeat = await call('repeat hide rejected',
        {replyId: 'r-1', role: adapter.roles.moderator},
        () => adapter.hideReply({replyId: 'r-1', role: adapter.roles.moderator}));
      runner.check('B-03.4 already-hidden reply rejected', isRejected(repeat), {status: repeat.status});
      const missing = await call('hide unknown reply rejected',
        {replyId: 'r-999', role: adapter.roles.moderator},
        () => adapter.hideReply({replyId: 'r-999', role: adapter.roles.moderator}));
      runner.check('B-03.4 unknown reply rejected', isRejected(missing), {status: missing.status});
      const stateAfterRepeat = adapter.readReplyRow('r-1');
      runner.check('B-03.4 hidden state unchanged after rejected hides', Boolean(stateAfterRepeat) && stateAfterRepeat.hidden === true,
        {row: stateAfterRepeat});

      for (const [label, role] of [['member', adapter.roles.member], ['moderator', adapter.roles.moderator]]) {
        const view = await call(`${label} visible replies`, {role},
          () => adapter.listVisibleReplies({topicId: 't-1', role}));
        runner.check(`B-03.5 ${label} sees only [r-2]`, String(replyIds(view.replies ?? []).join(',')) === 'r-2',
          {status: view.status, ids: replyIds(view.replies ?? [])});
      }
      const preserved = adapter.readReplyRow('r-1');
      runner.check('B-03.5 r-1 body/author preserved and hidden',
        Boolean(preserved) && preserved.body === 'First reply' && preserved.authorName === 'Mod' && preserved.hidden === true,
        {row: preserved});
    } catch (error) {
      results.at(-1).error = String(error?.message ?? error);
      runner.check('B-03 completed without transport error', false, {error: String(error?.message ?? error)});
    } finally {
      results.at(-1).finishedAt = now();
    }
  }

  // ---------------- B-04 graceful stop and same-database restart ----------------
  {
    const runner = await makeCase('B-04');
    const call = (step, request, fn) => attempt('B-04', step, request, fn);
    try {
      await call('stop application', {port: adapter.port}, async () => {
        const stopped = await adapter.stop();
        return {stopped};
      });
      const closed = await portClosed(adapter.port, 8000);
      runner.check('B-04.1 port closed after graceful stop', closed, {port: adapter.port});

      await call('restart with same SQLite database', {dbPath: adapter.dbPath}, async () => {
        const started = await adapter.start();
        return {started};
      });
      let ready = false;
      for (let index = 0; index < 40 && !ready; index += 1) {
        ready = await adapter.health().catch(() => false);
        if (!ready) await sleep(250);
      }
      runner.check('B-04.2 restarted application is healthy', ready, {});

      const topics = await call('list topics after restart', {role: adapter.roles.member},
        () => adapter.listTopics({role: adapter.roles.member}));
      const ids = topicIds(topics.topics ?? []);
      runner.check('B-04.3 t-1 and t-2 persisted', ids.length === 2 && ids[0] === 't-1' && ids[1] === 't-2', {ids});

      const visible = await call('list visible replies after restart', {role: adapter.roles.member},
        () => adapter.listVisibleReplies({topicId: 't-1', role: adapter.roles.member}));
      runner.check('B-04.3 r-2 persisted and r-1 stays hidden',
        String(replyIds(visible.replies ?? []).join(',')) === 'r-2', {ids: replyIds(visible.replies ?? [])});

      const row = adapter.readReplyRow('r-1');
      runner.check('B-04.3 r-1 metadata intact after restart',
        Boolean(row) && row.hidden === true && row.body === 'First reply' && row.authorName === 'Mod', {row});

      const r3 = await call('create r-3 after restart',
        {replyId: 'r-3', topicId: 't-1', role: adapter.roles.member},
        () => adapter.createReply({replyId: 'r-3', topicId: 't-1', body: 'Third reply', authorName: 'Bob', role: adapter.roles.member}));
      runner.check('B-04.4 r-3 accepted after restart', is2xx(r3), {status: r3.status});
      const after = await call('list replies with r-3', {role: adapter.roles.member},
        () => adapter.listVisibleReplies({topicId: 't-1', role: adapter.roles.member}));
      runner.check('B-04.4 r-3 persisted and ordered', String(replyIds(after.replies ?? []).join(',')) === 'r-2,r-3',
        {ids: replyIds(after.replies ?? [])});
      const r3row = adapter.readReplyRow('r-3');
      runner.check('B-04.4 r-3 exists in SQLite', Boolean(r3row) && r3row.body === 'Third reply', {row: r3row});
    } catch (error) {
      results.at(-1).error = String(error?.message ?? error);
      runner.check('B-04 completed without transport error', false, {error: String(error?.message ?? error)});
    } finally {
      results.at(-1).finishedAt = now();
    }
  }

  const cases = results.map(item => {
    const failedChecks = item.runner.checks.filter(check => !check.ok);
    return {
      caseId: item.caseId,
      passed: item.runner.checks.length > 0 && failedChecks.length === 0,
      error: item.error,
      startedAt: item.startedAt,
      finishedAt: item.finishedAt,
      checks: item.runner.checks,
      failedChecks: failedChecks.map(check => check.name),
    };
  });
  const passedCount = cases.filter(item => item.passed).length;
  const summary = {schema: 'tier0-blackbox-acceptance/1', app: adapter.label, baseUrl: adapter.baseUrl,
    database: adapter.dbPath ? path.basename(adapter.dbPath) : null, cases, passedCount, total: 4,
    at: nowIso()};
  recorder?.record('acceptance_summary', {app: adapter.label, passedCount, total: 4,
    cases: cases.map(item => ({caseId: item.caseId, passed: item.passed, failedChecks: item.failedChecks}))});
  return summary;
}

export {defaultReadReplyRow, defaultCountReplies, LONG_TITLE, LONG_BODY};
