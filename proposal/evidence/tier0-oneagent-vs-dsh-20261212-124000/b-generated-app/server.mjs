import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const PORT = Number.parseInt(process.env.PORT || '3000', 10);
const HOST = '127.0.0.1';
const DB_PATH = process.env.DB_PATH || path.join(process.cwd(), 'forum.db');

if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
  console.error('Invalid PORT environment variable.');
  process.exit(1);
}

// Make sure the parent directory for a custom DB_PATH exists. The database
// itself remains a plain local SQLite file.
const dbDir = path.dirname(path.resolve(DB_PATH));
fs.mkdirSync(dbDir, { recursive: true });

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA journal_mode = WAL;');
db.exec(`
  CREATE TABLE IF NOT EXISTS topics (
    topicId TEXT PRIMARY KEY NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    authorName TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS replies (
    replyId TEXT PRIMARY KEY NOT NULL,
    topicId TEXT NOT NULL,
    body TEXT NOT NULL,
    authorName TEXT NOT NULL,
    hidden INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (topicId) REFERENCES topics(topicId) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_replies_topic_visibility
    ON replies(topicId, hidden, replyId);
`);

const statements = {
  listTopics: db.prepare('SELECT topicId, title, body, authorName FROM topics ORDER BY topicId ASC'),
  findTopic: db.prepare('SELECT topicId, title, body, authorName FROM topics WHERE topicId = ?'),
  insertTopic: db.prepare('INSERT INTO topics (topicId, title, body, authorName) VALUES (?, ?, ?, ?)'),
  listVisibleReplies: db.prepare(
    'SELECT replyId, topicId, body, authorName, hidden FROM replies WHERE topicId = ? AND hidden = 0 ORDER BY replyId ASC'
  ),
  findReply: db.prepare('SELECT replyId, topicId, body, authorName, hidden FROM replies WHERE replyId = ?'),
  insertReply: db.prepare(
    'INSERT INTO replies (replyId, topicId, body, authorName, hidden) VALUES (?, ?, ?, ?, 0)'
  ),
  hideReply: db.prepare('UPDATE replies SET hidden = 1 WHERE replyId = ? AND hidden = 0')
};

function publicTopic(row) {
  return {
    topicId: row.topicId,
    title: row.title,
    body: row.body,
    authorName: row.authorName
  };
}

function publicReply(row) {
  return {
    replyId: row.replyId,
    topicId: row.topicId,
    body: row.body,
    authorName: row.authorName,
    hidden: Boolean(row.hidden)
  };
}

function isNonBlankString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function validateRole(role) {
  return role === 'member' || role === 'moderator';
}

function sendJson(res, statusCode, body) {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store'
  });
  res.end(payload);
}

function sendError(res, statusCode, message) {
  sendJson(res, statusCode, { error: message });
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    let size = 0;
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      size += Buffer.byteLength(chunk);
      if (size > 64 * 1024) {
        reject(new Error('Request body too large.'));
        req.destroy();
        return;
      }
      raw += chunk;
    });
    req.on('end', () => {
      if (!raw.trim()) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(new Error('Request body must be a JSON object.'));
          return;
        }
        resolve(parsed);
      } catch {
        reject(new Error('Invalid JSON body.'));
      }
    });
    req.on('error', reject);
  });
}

function pathSegment(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

const uiHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Minimal Forum</title>
  <style>
    :root { color-scheme: light; font-family: system-ui, -apple-system, Segoe UI, sans-serif; }
    body { margin: 0; background: #f3f5f7; color: #18212b; }
    header { background: #17324d; color: white; padding: 18px 24px; }
    header h1 { margin: 0; font-size: 1.35rem; }
    main { max-width: 980px; margin: 22px auto; padding: 0 16px; display: grid; gap: 18px; }
    section { background: white; border: 1px solid #dbe2e8; border-radius: 10px; padding: 18px; }
    h2 { margin: 0 0 12px; font-size: 1.05rem; }
    .row { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; }
    label { display: grid; gap: 4px; font-size: .85rem; color: #405368; }
    input, textarea, select, button { font: inherit; }
    input, textarea, select { padding: 8px 9px; border: 1px solid #b9c6d2; border-radius: 6px; }
    textarea { min-height: 64px; resize: vertical; }
    button { padding: 8px 13px; border: 0; border-radius: 6px; background: #1f6feb; color: white; cursor: pointer; }
    button.secondary { background: #53687d; }
    button.danger { background: #b42318; }
    button:disabled { opacity: .55; cursor: not-allowed; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 10px; }
    .topic { border: 1px solid #dde5ec; border-radius: 8px; padding: 12px; margin-top: 10px; cursor: pointer; }
    .topic:hover { border-color: #1f6feb; }
    .meta { color: #61758a; font-size: .82rem; }
    .replies { margin-top: 12px; display: grid; gap: 8px; }
    .reply { border-left: 3px solid #9fb3c8; background: #f8fafc; padding: 9px 12px; border-radius: 4px; }
    pre { white-space: pre-wrap; margin: 6px 0; font-family: inherit; }
    #status { min-height: 1.4em; color: #405368; }
    .hidden-note { color: #9a6700; }
  </style>
</head>
<body>
<header><h1>Minimal Forum</h1></header>
<main>
  <section>
    <h2>Caller</h2>
    <div class="row">
      <label>Role
        <select id="role">
          <option value="member">member</option>
          <option value="moderator">moderator</option>
        </select>
      </label>
      <button id="refresh" class="secondary" type="button">Refresh topics</button>
    </div>
    <p id="status" aria-live="polite"></p>
  </section>

  <section>
    <h2>Start a topic</h2>
    <form id="topic-form">
      <div class="grid">
        <label>Topic ID <input id="topicId" required maxlength="200"></label>
        <label>Author <input id="topicAuthor" required></label>
      </div>
      <div class="grid" style="margin-top:10px">
        <label>Title <input id="topicTitle" required maxlength="100"></label>
      </div>
      <label style="margin-top:10px">Body <textarea id="topicBody" required maxlength="1000"></textarea></label>
      <div class="row" style="margin-top:10px"><button type="submit">Create topic</button></div>
    </form>
  </section>

  <section>
    <h2>Topics</h2>
    <div id="topics"></div>
    <div id="topic-detail" style="display:none; margin-top:18px; border-top:1px solid #dbe2e8; padding-top:16px">
      <h2 id="detail-title"></h2>
      <div id="detail-body"></div>
      <h2 style="margin-top:18px">Post a reply</h2>
      <form id="reply-form">
        <div class="grid">
          <label>Reply ID <input id="replyId" required maxlength="200"></label>
          <label>Author <input id="replyAuthor" required></label>
        </div>
        <label style="margin-top:10px">Body <textarea id="replyBody" required maxlength="500"></textarea></label>
        <div class="row" style="margin-top:10px"><button type="submit">Post reply</button></div>
      </form>
      <h2 style="margin-top:18px">Visible replies</h2>
      <div id="replies" class="replies"></div>
    </div>
  </section>
</main>
<script>
let selectedTopicId = null;
const $ = (id) => document.getElementById(id);
const role = () => $('role').value;

function setStatus(message, isError = false) {
  const el = $('status');
  el.textContent = message;
  el.style.color = isError ? '#b42318' : '#405368';
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || ('Request failed: ' + response.status));
  return data;
}

async function loadTopics() {
  try {
    const data = await api('/api/topics?role=' + encodeURIComponent(role()));
    const container = $('topics');
    container.innerHTML = '';
    if (data.topics.length === 0) {
      container.innerHTML = '<p class="meta">No topics yet.</p>';
      return;
    }
    for (const topic of data.topics) {
      const div = document.createElement('div');
      div.className = 'topic';
      div.innerHTML = '<strong></strong><div class="meta"></div><pre></pre>';
      div.querySelector('strong').textContent = topic.topicId + ' — ' + topic.title;
      div.querySelector('.meta').textContent = 'by ' + topic.authorName;
      div.querySelector('pre').textContent = topic.body;
      div.addEventListener('click', () => loadReplies(topic.topicId));
      container.appendChild(div);
    }
  } catch (error) {
    setStatus(error.message, true);
  }
}

async function loadReplies(topicId) {
  selectedTopicId = topicId;
  try {
    const topicsData = await api('/api/topics?role=' + encodeURIComponent(role()));
    const topic = topicsData.topics.find((item) => item.topicId === topicId);
    const repliesData = await api('/api/topics/' + encodeURIComponent(topicId) + '/replies?role=' + encodeURIComponent(role()));
    $('topic-detail').style.display = 'block';
    $('detail-title').textContent = topic ? (topic.topicId + ' — ' + topic.title) : topicId;
    $('detail-body').textContent = topic ? (topic.body + ' (by ' + topic.authorName + ')') : '';
    const replies = $('replies');
    replies.innerHTML = '';
    if (repliesData.replies.length === 0) {
      replies.innerHTML = '<p class="meta">No visible replies.</p>';
      return;
    }
    for (const reply of repliesData.replies) {
      const div = document.createElement('div');
      div.className = 'reply';
      div.innerHTML = '<div class="meta"></div><pre></pre><div class="row"></div>';
      div.querySelector('.meta').textContent = reply.replyId + ' — by ' + reply.authorName;
      div.querySelector('pre').textContent = reply.body;
      if (role() === 'moderator') {
        const hide = document.createElement('button');
        hide.className = 'danger';
        hide.textContent = 'Hide reply';
        hide.addEventListener('click', async () => {
          try {
            await api('/api/replies/' + encodeURIComponent(reply.replyId) + '/hide', {
              method: 'POST',
              body: JSON.stringify({ role: role() })
            });
            setStatus('Reply hidden.');
            await loadReplies(topicId);
          } catch (error) {
            setStatus(error.message, true);
          }
        });
        div.querySelector('.row').appendChild(hide);
      }
      replies.appendChild(div);
    }
  } catch (error) {
    setStatus(error.message, true);
  }
}

$('refresh').addEventListener('click', () => { loadTopics(); if (selectedTopicId) loadReplies(selectedTopicId); });
$('role').addEventListener('change', () => { loadTopics(); if (selectedTopicId) loadReplies(selectedTopicId); });

$('topic-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    await api('/api/topics', {
      method: 'POST',
      body: JSON.stringify({
        topicId: $('topicId').value,
        title: $('topicTitle').value,
        body: $('topicBody').value,
        authorName: $('topicAuthor').value,
        role: role()
      })
    });
    $('topic-form').reset();
    setStatus('Topic created.');
    await loadTopics();
  } catch (error) {
    setStatus(error.message, true);
  }
});

$('reply-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!selectedTopicId) return;
  try {
    await api('/api/replies', {
      method: 'POST',
      body: JSON.stringify({
        replyId: $('replyId').value,
        topicId: selectedTopicId,
        body: $('replyBody').value,
        authorName: $('replyAuthor').value,
        role: role()
      })
    });
    $('reply-form').reset();
    setStatus('Reply posted.');
    await loadReplies(selectedTopicId);
  } catch (error) {
    setStatus(error.message, true);
  }
});

loadTopics();
</script>
</body>
</html>`;

const server = http.createServer(async (req, res) => {
  const method = req.method || 'GET';
  let url;
  try {
    url = new URL(req.url || '/', `http://${HOST}:${PORT}`);
  } catch {
    sendError(res, 400, 'Invalid URL.');
    return;
  }

  try {
    if (method === 'GET' && url.pathname === '/health') {
      sendJson(res, 200, { ok: true });
      return;
    }

    if (method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(uiHtml);
      return;
    }

    if (method === 'POST' && url.pathname === '/api/topics') {
      const body = await readJsonBody(req);
      if (!validateRole(body.role)) {
        sendError(res, 403, 'A valid caller role is required.');
        return;
      }
      if (!isNonBlankString(body.topicId)) {
        sendError(res, 400, 'topicId must be a non-empty string.');
        return;
      }
      if (!isNonBlankString(body.title) || body.title.length > 100) {
        sendError(res, 400, 'title must be a non-empty string of at most 100 characters.');
        return;
      }
      if (!isNonBlankString(body.body) || body.body.length > 1000) {
        sendError(res, 400, 'body must be a non-empty string of at most 1000 characters.');
        return;
      }
      if (!isNonBlankString(body.authorName)) {
        sendError(res, 400, 'authorName must be a non-empty string.');
        return;
      }
      if (statements.findTopic.get(body.topicId)) {
        sendError(res, 409, 'A topic with that topicId already exists.');
        return;
      }
      try {
        statements.insertTopic.run(body.topicId, body.title, body.body, body.authorName);
      } catch (error) {
        if (String(error.message).includes('UNIQUE')) {
          sendError(res, 409, 'A topic with that topicId already exists.');
          return;
        }
        throw error;
      }
      const topic = statements.findTopic.get(body.topicId);
      sendJson(res, 201, { topic: publicTopic(topic) });
      return;
    }

    if (method === 'GET' && url.pathname === '/api/topics') {
      if (!validateRole(url.searchParams.get('role'))) {
        sendError(res, 403, 'A valid caller role is required.');
        return;
      }
      sendJson(res, 200, { topics: statements.listTopics.all().map(publicTopic) });
      return;
    }

    if (method === 'POST' && url.pathname === '/api/replies') {
      const body = await readJsonBody(req);
      if (!validateRole(body.role)) {
        sendError(res, 403, 'A valid caller role is required.');
        return;
      }
      if (!isNonBlankString(body.replyId)) {
        sendError(res, 400, 'replyId must be a non-empty string.');
        return;
      }
      if (!isNonBlankString(body.topicId)) {
        sendError(res, 400, 'topicId must be a non-empty string.');
        return;
      }
      if (!isNonBlankString(body.body) || body.body.length > 500) {
        sendError(res, 400, 'body must be a non-empty string of at most 500 characters.');
        return;
      }
      if (!isNonBlankString(body.authorName)) {
        sendError(res, 400, 'authorName must be a non-empty string.');
        return;
      }
      if (!statements.findTopic.get(body.topicId)) {
        sendError(res, 404, 'The referenced topic does not exist.');
        return;
      }
      if (statements.findReply.get(body.replyId)) {
        sendError(res, 409, 'A reply with that replyId already exists.');
        return;
      }
      try {
        statements.insertReply.run(body.replyId, body.topicId, body.body, body.authorName);
      } catch (error) {
        const message = String(error.message);
        if (message.includes('UNIQUE')) {
          sendError(res, 409, 'A reply with that replyId already exists.');
          return;
        }
        if (message.includes('FOREIGN KEY')) {
          sendError(res, 404, 'The referenced topic does not exist.');
          return;
        }
        throw error;
      }
      const reply = statements.findReply.get(body.replyId);
      sendJson(res, 201, { reply: publicReply(reply) });
      return;
    }

    if (method === 'GET' && url.pathname.startsWith('/api/topics/') && url.pathname.endsWith('/replies')) {
      if (!validateRole(url.searchParams.get('role'))) {
        sendError(res, 403, 'A valid caller role is required.');
        return;
      }
      const encodedTopicId = url.pathname.slice('/api/topics/'.length, -'/replies'.length);
      const topicId = pathSegment(encodedTopicId);
      if (topicId === null || !topicId) {
        sendError(res, 400, 'Invalid topicId.');
        return;
      }
      if (!statements.findTopic.get(topicId)) {
        sendError(res, 404, 'The referenced topic does not exist.');
        return;
      }
      const replies = statements.listVisibleReplies.all(topicId).map(publicReply);
      sendJson(res, 200, { replies });
      return;
    }

    if (method === 'POST' && url.pathname.startsWith('/api/replies/') && url.pathname.endsWith('/hide')) {
      const body = await readJsonBody(req);
      if (!validateRole(body.role)) {
        sendError(res, 403, 'A valid caller role is required.');
        return;
      }
      if (body.role !== 'moderator') {
        sendError(res, 403, 'Only moderators may hide replies.');
        return;
      }
      const encodedReplyId = url.pathname.slice('/api/replies/'.length, -'/hide'.length);
      const replyId = pathSegment(encodedReplyId);
      if (replyId === null || !replyId) {
        sendError(res, 400, 'Invalid replyId.');
        return;
      }
      const existing = statements.findReply.get(replyId);
      if (!existing) {
        sendError(res, 404, 'The referenced reply does not exist.');
        return;
      }
      if (Boolean(existing.hidden)) {
        sendError(res, 409, 'The reply is already hidden.');
        return;
      }
      const result = statements.hideReply.run(replyId);
      if (Number(result.changes) !== 1) {
        sendError(res, 409, 'The reply is already hidden.');
        return;
      }
      sendJson(res, 200, { reply: publicReply(statements.findReply.get(replyId)) });
      return;
    }

    sendError(res, 404, 'Not found.');
  } catch (error) {
    if (error && error.message === 'Request body too large.') {
      if (!res.headersSent) sendError(res, 413, error.message);
      return;
    }
    if (error && (error.message === 'Invalid JSON body.' || error.message === 'Request body must be a JSON object.')) {
      if (!res.headersSent) sendError(res, 400, error.message);
      return;
    }
    console.error('Unhandled request error:', error);
    if (!res.headersSent) sendError(res, 500, 'Internal server error.');
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Minimal forum listening on http://${HOST}:${PORT}`);
  console.log(`SQLite database: ${path.resolve(DB_PATH)}`);
});

function shutdown() {
  server.close(() => {
    try { db.close(); } catch { /* ignore */ }
    process.exit(0);
  });
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
