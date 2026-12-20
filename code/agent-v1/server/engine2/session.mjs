// server/engine2/session.mjs：v2 持久会话存储（文件即状态，无 DB）。
// 只做「读/写/确定性压缩」，不调用模型；压缩策略在 P0 阶段是确定性的（保留 system + 最近消息 + 旧内容摘要）。
import path from 'node:path';

import { readJsonFile, writeJsonAtomic } from '../store.mjs';

export const SESSION_SCHEMA = 'aisep-session/1';

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function messageChars(messages) {
  let total = 0;
  for (const message of asArray(messages)) {
    if (!message || typeof message !== 'object') continue;
    const content = message.content;
    if (typeof content === 'string') total += content.length;
    else if (Array.isArray(content)) {
      for (const part of content) {
        if (part && typeof part.text === 'string') total += part.text.length;
        else total += 64;
      }
    }
    if (Array.isArray(message.tool_calls)) {
      for (const call of message.tool_calls) total += JSON.stringify(call).length;
    }
    total += 32;
  }
  return total;
}

/** 从旧消息里提取一段确定性摘要（不调用模型）。 */
function summarizeMessages(messages) {
  const lines = [];
  for (const message of asArray(messages)) {
    if (!message || typeof message !== 'object') continue;
    const role = message.role;
    if (role === 'user') {
      const text = typeof message.content === 'string' ? message.content : '';
      if (text) lines.push(`- 用户：${text.replace(/\s+/g, ' ').slice(0, 200)}`);
    } else if (role === 'assistant') {
      const text = typeof message.content === 'string' ? message.content : '';
      if (text) lines.push(`- 助手：${text.replace(/\s+/g, ' ').slice(0, 160)}`);
      for (const call of asArray(message.tool_calls)) {
        const name = call && call.function ? call.function.name : '';
        if (name) lines.push(`- 调用工具：${name}`);
      }
    } else if (role === 'tool') {
      const text = typeof message.content === 'string' ? message.content : '';
      const summary = text.replace(/\s+/g, ' ').slice(0, 120);
      if (summary) lines.push(`- 工具结果：${summary}`);
    }
  }
  // 摘要保持有界
  return lines.slice(-60).join('\n').slice(0, 12000);
}

export class SessionStore {
  constructor({ store }) {
    if (!store) throw new Error('SessionStore 需要 store');
    this.store = store;
  }

  file(pid) {
    return path.join(this.store.projectDir(pid), 'session.json');
  }

  /** @returns {{schema,messages:Array,summary:string,tokenUsage:object,updatedAt:string|null}} */
  load(pid) {
    const stored = readJsonFile(this.file(pid), null);
    if (!stored || typeof stored !== 'object') {
      return { schema: SESSION_SCHEMA, messages: [], summary: '', tokenUsage: {}, updatedAt: null };
    }
    return {
      schema: SESSION_SCHEMA,
      messages: asArray(stored.messages),
      summary: typeof stored.summary === 'string' ? stored.summary : '',
      tokenUsage: stored.tokenUsage && typeof stored.tokenUsage === 'object' ? stored.tokenUsage : {},
      updatedAt: typeof stored.updatedAt === 'string' ? stored.updatedAt : null,
    };
  }

  save(pid, session) {
    const next = {
      schema: SESSION_SCHEMA,
      messages: asArray(session && session.messages),
      summary: typeof (session && session.summary) === 'string' ? session.summary : '',
      tokenUsage: session && session.tokenUsage && typeof session.tokenUsage === 'object' ? session.tokenUsage : {},
      updatedAt: new Date().toISOString(),
    };
    writeJsonAtomic(this.file(pid), next);
    return next;
  }

  /**
   * 确定性压缩：保留开头的 system 消息与最近若干消息，较早内容折成 summary。
   * 不调用模型，保证可复现、可测试。
   */
  compact(pid, session, { maxMessages = 24, maxChars = 60000 } = {}) {
    const messages = asArray(session && session.messages);
    const summaryPrefix = typeof (session && session.summary) === 'string' ? session.summary : '';
    const leadingSystem = [];
    let index = 0;
    while (index < messages.length && messages[index] && messages[index].role === 'system') {
      leadingSystem.push(messages[index]);
      index += 1;
    }
    const rest = messages.slice(index);
    let keepCount = Math.min(maxMessages, rest.length);
    // 从尾部保留到字符预算
    const tail = rest.slice(rest.length - keepCount);
    while (keepCount > 2 && messageChars(tail) > maxChars) {
      keepCount = Math.max(2, Math.floor(keepCount / 2));
      tail.splice(0, tail.length - keepCount);
    }
    const dropped = rest.slice(0, rest.length - tail.length);
    const droppedSummary = dropped.length ? summarizeMessages(dropped) : '';
    const summary = [summaryPrefix, droppedSummary].filter(Boolean).join('\n').slice(-16000);
    const next = {
      schema: SESSION_SCHEMA,
      messages: [...leadingSystem, ...tail],
      summary,
      tokenUsage: session && session.tokenUsage && typeof session.tokenUsage === 'object' ? session.tokenUsage : {},
      updatedAt: new Date().toISOString(),
    };
    writeJsonAtomic(this.file(pid), next);
    return next;
  }

  /** 记录一次模型调用的 usage，并返回累计值。 */
  addUsage(pid, usage) {
    const session = this.load(pid);
    const total = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };
    for (const key of Object.keys(total)) {
      total[key] = Number(session.tokenUsage[key]) || 0;
    }
    for (const key of Object.keys(total)) {
      const value = Number(usage && usage[key]);
      if (Number.isFinite(value) && value > 0) total[key] += value;
    }
    const next = { ...session, tokenUsage: total, updatedAt: new Date().toISOString() };
    writeJsonAtomic(this.file(pid), next);
    return total;
  }
}
