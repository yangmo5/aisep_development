// Minimal in-process fixture application used ONLY by the offline pre-check.
// It implements the same neutral HTTP contract as the shared acceptance suite
// and can be switched into deliberately defective modes (wrong ordering, no RBAC).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';

const LIMITS = {title: 100, body: 500, topicBody: 1000};

function openDb(dbPath) {
  fs.mkdirSync(path.dirname(dbPath), {recursive: true});
  const database = new DatabaseSync(dbPath);
  database.exec(`
    CREATE TABLE IF NOT EXISTS topics (
      topicId TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      authorName TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS replies (
      replyId TEXT PRIMARY KEY,
      topicId TEXT NOT NULL REFERENCES topics(topicId),
      body TEXT NOT NULL,
      authorName TEXT NOT NULL,
      hidden INTEGER NOT NULL DEFAULT 0
    ) STRICT;
  `);
  return database;
}

const text = value => typeof value === 'string' && value.trim() ? value : null;
const roleOf = value => value === 'moderator' ? 'moderator' : value === 'member' ? 'member' : null;
const send = (response, status, payload) => {
  response.writeHead(status, {'Content-Type': 'application/json'});
  response.end(JSON.stringify(payload));
};

export function createFixtureApp({dbPath, port = 0, defects = {}}) {
  const database = openDb(dbPath);
  const order = defects.order === 'desc' ? 'DESC' : 'ASC';
  const rbac = defects.rbac !== false;
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    const segments = url.pathname.split('/').filter(Boolean);
    if (request.method === 'GET' && url.pathname === '/health') return send(response, 200, {ok: true});
    let body = {};
    if (request.method === 'POST') {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      try { body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}; } catch { return send(response, 400, {error: 'BAD_JSON'}); }
    }
    try {
      if (request.method === 'GET' && segments.length === 2 && segments[1] === 'topics') {
        const rows = database.prepare(`SELECT * FROM topics ORDER BY topicId ${order}`).all();
        return send(response, 200, {topics: rows});
      }
      if (request.method === 'POST' && segments.length === 2 && segments[1] === 'topics') {
        const role = roleOf(body.role);
        const topicId = text(body.topicId), title = text(body.title), content = text(body.body), author = text(body.authorName);
        if (!role || !topicId || !title || !content || !author || title.length > LIMITS.title || content.length > LIMITS.topicBody) {
          return send(response, 400, {error: 'TOPIC_INVALID'});
        }
        if (database.prepare('SELECT 1 FROM topics WHERE topicId = ?').get(topicId)) return send(response, 409, {error: 'DUPLICATE_TOPIC'});
        database.prepare('INSERT INTO topics (topicId,title,body,authorName) VALUES (?,?,?,?)').run(topicId, title, content, author);
        return send(response, 201, {topicId});
      }
      if (request.method === 'GET' && segments.length === 4 && segments[1] === 'topics' && segments[3] === 'replies') {
        const topicId = decodeURIComponent(segments[2]);
        if (!database.prepare('SELECT 1 FROM topics WHERE topicId = ?').get(topicId)) return send(response, 404, {error: 'TOPIC_UNKNOWN'});
        const rows = database.prepare(`SELECT * FROM replies WHERE topicId = ? AND hidden = 0 ORDER BY replyId ${order}`).all(topicId);
        return send(response, 200, {replies: rows.map(row => ({...row, hidden: row.hidden === 1}))});
      }
      if (request.method === 'POST' && segments.length === 2 && segments[1] === 'replies') {
        const role = roleOf(body.role);
        const replyId = text(body.replyId), topicId = text(body.topicId), content = text(body.body), author = text(body.authorName);
        if (!role || !replyId || !topicId || !content || !author || content.length > LIMITS.body) return send(response, 400, {error: 'REPLY_INVALID'});
        if (!database.prepare('SELECT 1 FROM topics WHERE topicId = ?').get(topicId)) return send(response, 404, {error: 'TOPIC_UNKNOWN'});
        if (database.prepare('SELECT 1 FROM replies WHERE replyId = ?').get(replyId)) return send(response, 409, {error: 'DUPLICATE_REPLY'});
        database.prepare('INSERT INTO replies (replyId,topicId,body,authorName,hidden) VALUES (?,?,?,?,0)').run(replyId, topicId, content, author);
        return send(response, 201, {replyId, hidden: false});
      }
      if (request.method === 'POST' && segments.length === 4 && segments[1] === 'replies' && segments[3] === 'hide') {
        const role = roleOf(body.role);
        const replyId = decodeURIComponent(segments[2]);
        if (rbac && role !== 'moderator') return send(response, 403, {error: 'ROLE_DENIED'});
        const row = database.prepare('SELECT * FROM replies WHERE replyId = ?').get(replyId);
        if (!row) return send(response, 404, {error: 'REPLY_UNKNOWN'});
        if (row.hidden === 1) return send(response, 409, {error: 'ALREADY_HIDDEN'});
        database.prepare('UPDATE replies SET hidden = 1 WHERE replyId = ?').run(replyId);
        return send(response, 200, {replyId, hidden: true});
      }
      return send(response, 404, {error: 'NOT_FOUND'});
    } catch (error) {
      return send(response, 500, {error: 'INTERNAL', message: String(error?.message ?? error)});
    }
  });
  return {
    listen: () => new Promise(resolve => server.listen(port, '127.0.0.1', () => resolve(server.address().port))),
    close: () => new Promise(resolve => { server.closeAllConnections?.(); server.close(() => { database.close(); resolve(); }); }),
    dbPath,
  };
}
