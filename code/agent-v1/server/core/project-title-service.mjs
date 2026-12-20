// server/core/project-title-service.mjs
// AISEP 会话标题：确定性 fallback + 可选独立 LLM 标题。
// 参考 DSH 的 session-title 语义（Apache-2.0），但实现为 AISEP 自己的项目标题服务。

import { nowIso } from '../store.mjs';
import { PROJECT_TITLE_MAX_LENGTH, limitProjectTitle } from '../../ui/shared/project-title.js';

const DEFAULT_CONFIG = Object.freeze({
  mode: 'first-prompt',
  fallbackMaxWords: 5,
  fallbackMaxBytes: 40,
  maxTitleBytes: 80,
  targetWords: 5,
  targetCjkCharacters: 10,
  maxInputBytes: 4096,
  maxOutputTokens: 64,
  timeoutMs: 60000,
});

const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/gu;
const DIRECTIONAL = /[\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\uFEFF]/gu;

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function byteLength(value) {
  return Buffer.byteLength(String(value || ''), 'utf8');
}

function truncateUtf8(value, maxBytes) {
  const input = String(value || '');
  if (byteLength(input) <= maxBytes) return input;
  let used = 0;
  let output = '';
  for (const character of input) {
    const size = byteLength(character);
    if (used + size > maxBytes) break;
    output += character;
    used += size;
  }
  return output;
}

export function cleanTitleText(input) {
  return String(input || '')
    .replace(CONTROL, '')
    .replace(DIRECTIONAL, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

export function fallbackProjectTitle(input, config = {}) {
  const cfg = { ...DEFAULT_CONFIG, ...config };
  const words = cleanTitleText(input).split(' ').filter(Boolean).slice(0, cfg.fallbackMaxWords);
  return limitProjectTitle(truncateUtf8(words.join(' '), cfg.fallbackMaxBytes));
}

export function normalizeProjectTitle(input, maxBytes = DEFAULT_CONFIG.maxTitleBytes) {
  return limitProjectTitle(truncateUtf8(cleanTitleText(input), maxBytes));
}

export function titleFromModelOutput(content, maxBytes = DEFAULT_CONFIG.maxTitleBytes) {
  const line = String(content || '')
    .split(/\r?\n/u)
    .map((item) => item.trim())
    .find((item) => item.length > 0) || '';
  const match = /^(?<marker>\*{1,3})(?<inner>\S(?:.*\S)?)\k<marker>$/u.exec(line);
  const value = match && match.groups && !match.groups.inner.includes(match.groups.marker)
    ? match.groups.inner
    : line;
  return normalizeProjectTitle(value, maxBytes);
}

function systemPrompt(config, hasCurrentTitle) {
  return [
    'Create a concise title for an AI product-requirements session from the supplied human messages.',
    'Return only the title on one line, in plain text of the natural language used by the messages.',
    'No quotes, prefix, explanation, Markdown, XML, or terminal control codes. No code is allowed.',
    `Use a maximum of ${PROJECT_TITLE_MAX_LENGTH} characters.`,
    `Aim for about ${config.targetWords} words in non-CJK languages or ${config.targetCjkCharacters} CJK characters.`,
    'If the messages give little to name, still return a short best-effort title instead of explaining.',
    ...(hasCurrentTitle
      ? [
          'An existing title is supplied as currentTitle.',
          'If it still accurately describes the main topic, return it exactly unchanged.',
          'Follow-up questions, acknowledgements, and requests to continue do not justify a new title.',
          'Change it only when the messages materially change the main topic or task.',
        ]
      : []),
  ].join('\n');
}

function userMessageText(event) {
  if (!event || event.type !== 'user_message') return '';
  const payload = event.payload || {};
  if (payload.continuation) return '';
  return text(payload.text);
}

export class ProjectTitleService {
  constructor({ store, events, modelClient = null, modelName = 'unknown', config = {} } = {}) {
    if (!store) throw new Error('ProjectTitleService 需要 store');
    if (!events) throw new Error('ProjectTitleService 需要 events');
    this.store = store;
    this.events = events;
    this.modelClient = modelClient;
    this.modelName = modelName;
    this.config = { ...DEFAULT_CONFIG };
    for (const [key, value] of Object.entries(config || {})) {
      if (value !== undefined && value !== null) this.config[key] = value;
    }
    this.inFlight = new Map();
  }

  /** 标题是否被用户锁定（或旧项目没有 titleSource 时按用户标题保护）。 */
  isPinned(project) {
    if (!project) return false;
    if (project.titleSource === 'user') return true;
    // 兼容旧项目：没有来源、且不是默认标题时，视为用户命名，不自动覆盖。
    return !project.titleSource && Boolean(project.title) && project.title !== '未命名项目';
  }

  onPrototype(pid, title) {
    const project = this.store.readProject(pid);
    if (!['opening', 'fallback'].includes(project?.titleSource) || !text(title)) return project;
    return this.updateTitle(pid, title, {source: 'prototype'});
  }

  humanMessages(pid, currentText = null) {
    const events = this.events.read(pid, { limit: 5000 });
    const messages = [];
    for (const event of events) {
      const value = userMessageText(event);
      if (value) messages.push({ seq: event.seq, text: value });
    }
    if (messages.length === 0 && text(currentText)) messages.push({ seq: 0, text: text(currentText) });
    return messages;
  }

  updateTitle(pid, title, { source, messageSeqs = [], provider = null, runId = null } = {}) {
    const project = this.store.readProject(pid);
    if (!project || this.isPinned(project)) return project;
    const normalized = normalizeProjectTitle(title, this.config.maxTitleBytes);
    if (!normalized) return project;
    if (project.title === normalized && project.titleSource === source) return project;
    const updated = this.store.updateProject(pid, (current) => ({
      ...current,
      title: normalized,
      titleSource: source,
      titleProvider: provider,
      titleMessageSeqs: messageSeqs,
      titleUpdatedAt: nowIso(),
      updatedAt: nowIso(),
    }));
    if (runId) {
      this.events.append(pid, runId, 'project_title_updated', {
        title: normalized,
        source,
        provider,
        messageSeqs,
      });
    }
    return updated;
  }

  /**
   * 用户消息到达：先写 fallback，再按配置异步请求标题模型。
   * 返回 promise 只用于测试/调用方等待 LLM，不阻塞主 run。
   */
  async onUserMessage(pid, rawText, { runId = null, force = false } = {}) {
    const project = this.store.readProject(pid);
    if (!project || !text(rawText) || this.isPinned(project) || project.titleSource === 'prototype') return project;
    // Local names stay stable after the first message, even when a follow-up is just a short answer.
    if (this.config.mode === 'local' && project.title && !['未命名项目', 'Untitled project'].includes(project.title)) return project;
    const messages = this.humanMessages(pid, rawText);
    const first = messages[0];
    const fallback = fallbackProjectTitle(this.config.mode === 'local' ? first?.text ?? rawText : rawText, this.config);
    let current = project;

    if (!project.titleSource || project.titleSource === 'fallback' || project.title === '未命名项目') {
      if (fallback && fallback !== project.title) {
        current = this.updateTitle(pid, fallback, {
          source: 'fallback',
          messageSeqs: first ? [first.seq] : [],
          runId,
        });
      }
    }

    if (!this.modelClient || !messages.length || this.config.mode === 'local') return current;
    const mode = this.config.mode === 'all-prompts' ? 'all-prompts' : 'first-prompt';
    const shouldSchedule = force
      || mode === 'all-prompts'
      || (messages.length === 1 && !project.titleProviderAttempted);
    if (!shouldSchedule) return current;

    if (mode === 'first-prompt' && !project.titleProviderAttempted) {
      this.store.updateProject(pid, (item) => ({ ...item, titleProviderAttempted: true, updatedAt: nowIso() }));
    }
    const anchor = current.titleSource === 'provider' ? current.title : null;
    return this.generate(pid, messages, { runId, anchor });
  }

  /** 显式刷新：可被 API 调用；不覆盖用户标题。 */
  async refresh(pid, { runId = null } = {}) {
    const project = this.store.readProject(pid);
    if (!project || this.isPinned(project)) return project;
    const messages = this.humanMessages(pid);
    if (!messages.length || !this.modelClient) return project;
    return this.generate(pid, messages, {
      runId,
      anchor: project.titleSource === 'provider' ? project.title : null,
    });
  }

  clipMessages(messages) {
    const first = messages[0];
    const tail = [];
    let bytes = first ? byteLength(JSON.stringify([first])) : 0;
    for (let index = messages.length - 1; index >= 1; index -= 1) {
      const item = messages[index];
      const size = byteLength(JSON.stringify(item));
      if (bytes + size > this.config.maxInputBytes) break;
      tail.unshift(item);
      bytes += size;
    }
    return first ? [first, ...tail] : tail;
  }

  async generate(pid, messages, { runId = null, anchor = null } = {}) {
    if (this.inFlight.has(pid)) return this.inFlight.get(pid);
    const work = this.#generate(pid, messages, { runId, anchor }).finally(() => {
      this.inFlight.delete(pid);
    });
    this.inFlight.set(pid, work);
    return work;
  }

  async #generate(pid, messages, { runId = null, anchor = null } = {}) {
    const project = this.store.readProject(pid);
    if (!project || this.isPinned(project)) return project;
    const clipped = this.clipMessages(messages);
    if (!clipped.length) return project;
    const hasCurrentTitle = Boolean(anchor);
    const system = systemPrompt(this.config, hasCurrentTitle);
    const payload = hasCurrentTitle
      ? { currentTitle: anchor, messages: clipped }
      : clipped;
    const user = hasCurrentTitle
      ? `Update the session title from this JSON object:\n${JSON.stringify(payload)}`
      : `Generate the session title from this JSON array of human messages:\n${JSON.stringify(payload)}`;

    if (runId) {
      try {
        this.events.append(pid, runId, 'project_title_llm_request', {
          titleProvider: hasCurrentTitle ? 'all-prompts' : 'first-prompt',
          messageSeqs: clipped.map((item) => item.seq),
          model: this.modelName,
          system,
          input: user,
        });
      } catch {
        /* 审计事件失败不影响标题生成 */
      }
    }

    try {
      const response = await this.modelClient.chat(
        [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        [],
        { temperature: 0.2 },
      );
      const title = titleFromModelOutput(response && response.content, this.config.maxTitleBytes);
      if (!title) throw new Error('标题模型没有返回可用文本');
      const latest = this.store.readProject(pid);
      if (!latest || this.isPinned(latest)) return latest;
      const updated = this.updateTitle(pid, title, {
        source: 'provider',
        provider: this.modelName,
        messageSeqs: clipped.map((item) => item.seq),
        runId,
      });
      return updated;
    } catch (error) {
      if (runId) {
        try {
          this.events.append(pid, runId, 'project_title_llm_error', {
            message: error && error.message ? error.message : String(error),
          });
        } catch {
          /* 忽略审计失败 */
        }
      }
      return this.store.readProject(pid);
    }
  }
}

export const PROJECT_TITLE_DEFAULTS = DEFAULT_CONFIG;
