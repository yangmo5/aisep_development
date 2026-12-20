// server/events.mjs：append-only 事件日志（events.jsonl）+ 内存订阅（SSE 推送）。
// 事件形状：{ seq, time, projectId, runId, type, payload }；seq 按项目全局递增。

import { nowIso } from './store.mjs';

export class EventLog {
  constructor({ store }) {
    if (!store) throw new Error('EventLog 需要 store');
    this.store = store;
    this.listeners = new Map(); // pid -> Set<fn>
    this.seqCache = new Map(); // pid -> last seq
  }

  #ensureSeq(pid) {
    if (!this.seqCache.has(pid)) {
      this.seqCache.set(pid, this.store.readMaxSeq(pid));
    }
    return this.seqCache.get(pid);
  }

  /** 追加事件并通知订阅者；返回完整事件 */
  append(pid, runId, type, payload = {}) {
    const seq = this.#ensureSeq(pid) + 1;
    this.seqCache.set(pid, seq);
    const event = {
      seq,
      time: nowIso(),
      projectId: pid,
      runId,
      type,
      payload: payload === undefined ? {} : payload,
    };
    this.store.appendEventLine(pid, runId, event);
    const listeners = this.listeners.get(pid);
    if (listeners) {
      for (const listener of [...listeners]) {
        try {
          listener(event);
        } catch {
          /* 单个订阅者异常不影响事件写入 */
        }
      }
    }
    return event;
  }

  latestSeq(pid) {
    return this.#ensureSeq(pid);
  }

  /** 读取项目事件（跨 run，按 seq 升序），after 为「已收到的最大 seq」 */
  read(pid, { after = 0, limit = 500 } = {}) {
    const afterSeq = Number.isFinite(Number(after)) ? Number(after) : 0;
    const max = Number.isFinite(Number(limit)) && Number(limit) > 0 ? Number(limit) : 500;
    return this.store
      .readAllEvents(pid)
      .filter((event) => event.seq > afterSeq)
      .slice(0, max);
  }

  subscribe(pid, listener) {
    if (typeof listener !== 'function') return () => {};
    if (!this.listeners.has(pid)) this.listeners.set(pid, new Set());
    this.listeners.get(pid).add(listener);
    return () => {
      const set = this.listeners.get(pid);
      if (!set) return;
      set.delete(listener);
      if (set.size === 0) this.listeners.delete(pid);
    };
  }

  /** 找到某个问题的 question_asked 事件（后写覆盖先写） */
  findQuestion(pid, questionId) {
    const events = this.store.readAllEvents(pid);
    for (let i = events.length - 1; i >= 0; i -= 1) {
      const event = events[i];
      if (event.type === 'question_asked' && event.payload && event.payload.questionId === questionId) {
        return event;
      }
    }
    return null;
  }

  /** 幂等判断：同一 qid + answerId 是否已存在 question_answered 事件 */
  findAnswer(pid, questionId, answerId) {
    if (!questionId) return null;
    const events = this.store.readAllEvents(pid);
    for (let i = events.length - 1; i >= 0; i -= 1) {
      const event = events[i];
      if (event.type !== 'question_answered' || !event.payload) continue;
      if (event.payload.questionId !== questionId) continue;
      if (answerId === undefined || event.payload.answerId === answerId) return event;
    }
    return null;
  }

  /** 项目里最近一次 question_asked（用于重启后恢复待答卡） */
  findLatestQuestion(pid) {
    const events = this.store.readAllEvents(pid);
    for (let i = events.length - 1; i >= 0; i -= 1) {
      if (events[i].type === 'question_asked' && events[i].payload) return events[i];
    }
    return null;
  }
}
