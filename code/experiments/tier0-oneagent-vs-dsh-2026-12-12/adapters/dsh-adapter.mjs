// Adapter for the DSH direct-output application. It calls exactly the neutral
// HTTP JSON contract that was attached to the Tier 0 specification.
import {defaultReadReplyRow, defaultCountReplies} from '../accept.mjs';

async function call(baseUrl, pathname, {method = 'GET', body} = {}) {
  const response = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers: body === undefined ? {} : {'Content-Type': 'application/json'},
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  const text = await response.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  return {status: response.status, text: text.slice(0, 4000), json};
}

export function createDshAdapter({getBaseUrl, getDbPath, getPort, stop, start}) {
  return {
    label: 'dsh-direct',
    get baseUrl() { return getBaseUrl(); },
    get dbPath() { return getDbPath(); },
    get port() { return getPort(); },
    roles: {member: 'member', moderator: 'moderator'},
    health: async () => {
      try { return (await fetch(`${getBaseUrl()}/health`, {signal: AbortSignal.timeout(3000)})).ok; }
      catch { return false; }
    },
    stop, start,
    createTopic: ({topicId, title, body, authorName, role}) =>
      call(getBaseUrl(), '/api/topics', {method: 'POST', body: {topicId, title, body, authorName, role}}),
    listTopics: async ({role}) => {
      const response = await call(getBaseUrl(), `/api/topics?role=${encodeURIComponent(role)}`);
      return {...response, topics: response.json?.topics ?? []};
    },
    createReply: ({replyId, topicId, body, authorName, role}) =>
      call(getBaseUrl(), '/api/replies', {method: 'POST', body: {replyId, topicId, body, authorName, role}}),
    listVisibleReplies: async ({topicId, role}) => {
      const response = await call(getBaseUrl(), `/api/topics/${encodeURIComponent(topicId)}/replies?role=${encodeURIComponent(role)}`);
      return {...response, replies: response.json?.replies ?? []};
    },
    hideReply: ({replyId, role}) =>
      call(getBaseUrl(), `/api/replies/${encodeURIComponent(replyId)}/hide`, {method: 'POST', body: {role}}),
    readReplyRow: replyId => defaultReadReplyRow(getDbPath(), replyId),
    countReplies: () => defaultCountReplies(getDbPath()),
  };
}
