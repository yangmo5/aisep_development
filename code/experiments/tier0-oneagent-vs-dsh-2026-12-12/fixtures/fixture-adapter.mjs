// Adapter that maps the fixture application's HTTP API into the shared
// acceptance adapter interface. Test-only.
import {defaultReadReplyRow, defaultCountReplies} from '../accept.mjs';

async function json(baseUrl, pathname, {method = 'GET', body} = {}) {
  const response = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers: body === undefined ? {} : {'Content-Type': 'application/json'},
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let parsed = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = null; }
  return {status: response.status, text, json: parsed};
}

export function createFixtureAdapter({getBaseUrl, getDbPath, getPort, roles, stop, start}) {
  return {
    label: 'offline-fixture',
    get baseUrl() { return getBaseUrl(); },
    get dbPath() { return getDbPath(); },
    get port() { return getPort(); },
    roles,
    health: async () => (await fetch(`${getBaseUrl()}/health`)).ok,
    stop, start,
    createTopic: ({topicId, title, body, authorName, role}) => json(getBaseUrl(), '/api/topics', {method: 'POST', body: {topicId, title, body, authorName, role}}),
    listTopics: async ({role}) => {
      const response = await json(getBaseUrl(), '/api/topics');
      return {...response, topics: response.json?.topics ?? []};
    },
    createReply: ({replyId, topicId, body, authorName, role}) => json(getBaseUrl(), '/api/replies', {method: 'POST', body: {replyId, topicId, body, authorName, role}}),
    listVisibleReplies: async ({topicId, role}) => {
      const response = await json(getBaseUrl(), `/api/topics/${encodeURIComponent(topicId)}/replies?role=${encodeURIComponent(role)}`);
      return {...response, replies: response.json?.replies ?? []};
    },
    hideReply: ({replyId, role}) => json(getBaseUrl(), `/api/replies/${encodeURIComponent(replyId)}/hide`, {method: 'POST', body: {role}}),
    readReplyRow: replyId => defaultReadReplyRow(getDbPath(), replyId),
    countReplies: () => defaultCountReplies(getDbPath()),
  };
}
