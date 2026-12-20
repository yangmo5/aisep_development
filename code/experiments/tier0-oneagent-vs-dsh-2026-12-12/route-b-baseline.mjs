// Route B Gate 1: clone the frozen V1 sources and snapshot the stored V1 data.
//
// The V1 originals are never written. The snapshot proves, before any V2 work, exactly which
// topics, replies, hidden flags and accounts the upgrade must preserve.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';

const DATA = 'E:/AISEP_New/code/data';
const ROOT = path.join(DATA, 'route-b-v1-to-v2-20261213');
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

function copyTree(from, to) {
  fs.mkdirSync(to, {recursive: true});
  for (const entry of fs.readdirSync(from, {withFileTypes: true})) {
    const source = path.join(from, entry.name);
    const target = path.join(to, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) copyTree(source, target);
    else if (entry.isFile()) fs.copyFileSync(source, target);
  }
}

function countFiles(directory) {
  let files = 0;
  const visit = current => {
    for (const entry of fs.readdirSync(current, {withFileTypes: true})) {
      const target = path.join(current, entry.name);
      if (entry.isDirectory()) visit(target);
      else if (entry.isFile()) files += 1;
    }
  };
  if (fs.existsSync(directory)) visit(directory);
  return files;
}

/** Every table of a cloned V1 database, bounded and normalised for comparison. */
function snapshotDatabase(file) {
  const writer = new DatabaseSync(file);
  try { writer.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch { /* already checkpointed */ } finally { writer.close(); }
  const db = new DatabaseSync(file, {readOnly: true});
  try {
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all().map(row => row.name);
    const tablesView = {};
    for (const table of tables) {
      const columns = db.prepare('PRAGMA table_info(' + table + ')').all().map(column => column.name);
      const rows = db.prepare('SELECT * FROM ' + table + ' LIMIT 500').all();
      tablesView[table] = {columns, rows};
    }
    // A generated AISEP store keeps one JSON array per list column; a hand-written store keeps
    // one row per record. Both are projected into the same topic/reply view.
    const listFrom = table => {
      const view = tablesView[table];
      if (!view) return null;
      const jsonColumn = view.columns.find(name => name.startsWith('field_') && name.endsWith('_rows'));
      if (jsonColumn) return view.rows.length ? JSON.parse(view.rows[0][jsonColumn]) : [];
      return view.rows;
    };
    const pick = (...names) => names.find(name => Object.hasOwn(tablesView, name)) ?? null;
    const topics = listFrom(pick('entity_topic', 'topics'));
    const replies = listFrom(pick('entity_reply', 'replies'));
    const userTable = pick('aisep_auth_users', 'users', 'accounts');
    const users = userTable
      ? tablesView[userTable].rows.map(row => ({
        username: row.username ?? row.name ?? null,
        roles: row.role_ids_json ? JSON.parse(row.role_ids_json) : (row.roles ? JSON.parse(row.roles) : []),
        disabled: row.disabled ?? 0,
      }))
      : [];
    return {tables, tablesView, topics, replies, users};
  } finally {
    db.close();
  }
}
function main() {
  fs.mkdirSync(ROOT, {recursive: true});
  const aSource = path.join(DATA, 'tier0-route-a-graduated-20261212-124000', 'aisep-a2-replay', 'projects', 'p_20261213_484aaf');
  const bApp = path.join(DATA, 'tier0-oneagent-vs-dsh-20261212-124000', 'dsh-direct-app');
  const bData = path.join(DATA, 'tier0-oneagent-vs-dsh-20261212-124000', 'dsh-app-data');

  const groupA = path.join(ROOT, 'group-a');
  const groupB = path.join(ROOT, 'group-b');
  if (!fs.existsSync(groupA)) copyTree(aSource, groupA);
  if (!fs.existsSync(groupB)) {
    copyTree(bApp, path.join(groupB, 'app'));
    copyTree(bData, path.join(groupB, 'data'));
  }

  // Frozen V2 incremental requirement (English, identical for both groups).
  const v2 = [
    'V2 Incremental Requirement — Topic Locking by Moderators (preserving all existing V1 behavior and stored SQLite data):',
    '',
    '1. Data Evolution & Backward Compatibility (V2-R1):',
    '   - Add a boolean field `locked` (default `false`) to each topic record.',
    '   - Newly created topics start with `locked = false`.',
    '   - All existing V1 topics already stored in SQLite (whose JSON records omit `locked`) must seamlessly behave as `locked = false` without data loss.',
    '   - All existing V1 topics, replies, hidden flags, and user accounts must remain intact.',
    '',
    '2. Moderator Lock Topic Command (V2-R2):',
    '   - Add a command `lockTopic` (`action.topic.lock` / `/api/commands/action-topic-lock` or equivalent declared route) restricted strictly to `role.moderator`.',
    '   - Requests by `role.member` must be rejected with HTTP `403`.',
    '   - Input requires non-empty text `topicId`.',
    '   - Guard & Effects: Succeeds (`200`) only when a topic with matching `topicId` exists and has `locked === false`; sets `locked = true` on that topic while preserving `topicId`, `title`, `body`, `authorName`, and all other topics and replies unchanged.',
    '   - Unknown `topicId` or an already-locked topic must be rejected (`409`) with stored state unchanged.',
    '',
    '3. Reply Guard Update on Locked Topics (V2-R3):',
    '   - Update reply posting (`action.reply.post`) so that posting a new reply to a locked topic (`topic.locked === true`) MUST be rejected (`409`) for ALL roles (including both `role.member` and `role.moderator`), leaving stored replies unchanged.',
    '   - Posting replies to unlocked topics (`locked === false`) continues to enforce all V1 rules identically.',
    '',
    '4. Topic List Query & Web UI (V2-R4):',
    '   - The topic list query (`query.topic.list`) must continue returning topics ordered ascending by `topicId` and include the boolean `locked` field on every returned topic row (`false` for unlocked or migrated V1 topics, `true` for locked topics).',
    '   - Update the web UI so authenticated users can see each topic\'s lock status and moderators can lock an unlocked topic (while keeping V1 sign-in, topic creation, replies, and reply hiding working).',
    '',
  ].join('\n');
  const v2File = path.join(ROOT, 'v2-requirement.txt');
  if (!fs.existsSync(v2File)) fs.writeFileSync(v2File, v2);

  const aDbFile = path.join(groupA, 'deployment-application-data');
  const databases = fs.existsSync(aDbFile)
    ? fs.readdirSync(aDbFile, {withFileTypes: true}).filter(entry => entry.isDirectory())
      .map(entry => path.join(aDbFile, entry.name, 'application.sqlite')).filter(file => fs.existsSync(file))
    : [];
  const aDb = databases[0] ?? null;
  const bDb = path.join(groupB, 'data', 'forum.sqlite');

  const baseline = {
    schema: 'route-b-v1-baseline/1', capturedAt: new Date().toISOString(),
    frozenV2: {path: 'v2-requirement.txt', sha256: sha256(Buffer.from(v2, 'utf8')), bytes: Buffer.byteLength(v2, 'utf8')},
    groupA: {
      source: aSource, clone: 'group-a', files: countFiles(groupA),
      database: aDb ? {file: path.relative(ROOT, aDb).split(path.sep).join('/'), ...snapshotDatabase(aDb)} : null,
    },
    groupB: {
      source: bApp, clone: 'group-b/app', files: countFiles(path.join(groupB, 'app')),
      database: fs.existsSync(bDb) ? {file: path.relative(ROOT, bDb).split(path.sep).join('/'), ...snapshotDatabase(bDb)} : null,
    },
  };
  fs.writeFileSync(path.join(ROOT, 'baseline.json'), JSON.stringify(baseline, null, 2) + '\n');
  console.log('groupA files', baseline.groupA.files, 'db', baseline.groupA.database?.file ?? 'none');
  console.log('groupA topics', JSON.stringify(baseline.groupA.database?.topics?.map(row => row.topicId)));
  console.log('groupA replies', JSON.stringify(baseline.groupA.database?.replies?.map(row => [row.replyId, row.hidden])));
  console.log('groupA users', JSON.stringify(baseline.groupA.database?.users?.map(row => row.username)));
  console.log('groupB files', baseline.groupB.files, 'db', baseline.groupB.database?.file ?? 'none');
  console.log('groupB topics', JSON.stringify(baseline.groupB.database?.topics?.map(row => row.topicId)));
  console.log('groupB replies', JSON.stringify(baseline.groupB.database?.replies?.map(row => [row.replyId, row.hidden])));
  console.log('groupB users', JSON.stringify(baseline.groupB.database?.users?.map(row => row.username)));
  console.log('v2 sha256', baseline.frozenV2.sha256);
}

main();
