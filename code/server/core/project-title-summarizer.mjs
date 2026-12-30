// server/core/project-title-summarizer.mjs
// Lightweight per-turn AI project title summarizer.
// Synthesizes a concise, up-to-date project title from the cumulative conversation
// and latest requirement evolution, with safe fallback to prototype title and
// zero impact on turn reliability if the title call fails or times out.

import { limitProjectTitle } from '../../shared/project-title.js';

const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/gu;
const DIRECTIONAL = /[\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\uFEFF]/gu;
const WRAP_PAIRS = [
  ['「', '」'],
  ['『', '』'],
  ['《', '》'],
  ['【', '】'],
  ['"', '"'],
  ["'", "'"],
  ['“', '”'],
  ['‘', '’'],
  ['`', '`'],
];
const GENERIC_PLACEHOLDERS = new Set([
  'untitled project',
  'new project',
  'requirements project',
  '新项目',
  '未命名项目',
]);

export const AUTO_TITLE_SOURCES = Object.freeze(['opening', 'fallback', 'prototype', 'ai', 'provider']);

export function canAutoUpdateTitle(project) {
  if (!project || typeof project !== 'object') return false;
  if (!project.titleSource) return true;
  return AUTO_TITLE_SOURCES.includes(project.titleSource);
}

// Older projects did not record which request supplied the automatic title.
// Recover only when its timestamp identifies a later, unadopted turn. Do not
// inspect title words or replace a name chosen by the user.
export function projectTitleForWorkingVersion(project, turns, current) {
  if (!project || !['ai', 'provider', 'prototype'].includes(project.titleSource) ||
      project.titleBasisRequestId || !current?.request || !Array.isArray(turns)) return project;
  const updated = Date.parse(project.titleUpdatedAt);
  if (!Number.isFinite(updated)) return project;
  const sourceIndex = turns.findLastIndex((turn) => {
    const finished = Date.parse(turn?.finishedAt);
    return Number.isFinite(finished) && finished <= updated && updated - finished <= 30_000;
  });
  const currentIndex = turns.findIndex((turn) => turn?.requestId === current.request);
  if (sourceIndex <= currentIndex || currentIndex < 0) return project;
  const source = turns[sourceIndex];
  if (!['clarification', 'note', 'blocked'].includes(source?.status) ||
      current.appearances?.includes(source.requestId)) return project;
  const initial = turns.find((turn) => turn?.initial && turn.status === 'prototype');
  const intake = initial?.intakeRequestId && turns.find((turn) => turn.requestId === initial.intakeRequestId);
  const heading = typeof intake?.result?.productDraft === 'string'
    ? intake.result.productDraft.match(/^#\s*(?:业务理解|Business understanding)\s*[:：]\s*(.+)$/imu)?.[1]
    : '';
  const recovered = sanitizeSummarizedTitle(heading || '') || sanitizeSummarizedTitle(initial?.result?.title || '');
  return recovered ? { ...project, title: recovered } : project;
}

function truncateUtf8(value, maxBytes) {
  const input = String(value || '');
  if (Buffer.byteLength(input, 'utf8') <= maxBytes) return input;
  let used = 0;
  let output = '';
  for (const ch of input) {
    const size = Buffer.byteLength(ch, 'utf8');
    if (used + size > maxBytes) break;
    output += ch;
    used += size;
  }
  return output;
}

export function sanitizeSummarizedTitle(raw) {
  if (typeof raw !== 'string') return '';
  let text = raw
    .replace(CONTROL, '')
    .replace(DIRECTIONAL, '')
    .replace(/[\r\n]+/gu, ' ')
    .trim();
  // Strip leading labels like "标题：" or "Project title: "
  text = text.replace(/^(?:项目标题|项目名称|应用名称|产品名称|标题|project\s*title|title)\s*[:：]\s*/iu, '').trim();
  // Strip trailing punctuation & wrapping quotes/brackets iteratively
  let changed = true;
  while (changed && text.length >= 1) {
    changed = false;
    const strippedPunct = text.replace(/[。！？.!?；;，,、]+$/gu, '').trim();
    if (strippedPunct !== text) {
      text = strippedPunct;
      changed = true;
    }
    if (text.length >= 2) {
      for (const [left, right] of WRAP_PAIRS) {
        if (text.startsWith(left) && text.endsWith(right)) {
          text = text.slice(left.length, text.length - right.length).trim();
          changed = true;
        }
      }
    }
  }
  text = text.replace(/\s+/gu, ' ').trim();
  const limited = limitProjectTitle(truncateUtf8(text, 80));
  if (!limited || GENERIC_PLACEHOLDERS.has(limited.toLowerCase())) return '';
  return limited;
}

function excerpt(value, maxChars = 200) {
  if (typeof value !== 'string') return '';
  const cleaned = value.replace(/\s+/gu, ' ').trim();
  if (!cleaned) return '';
  const chars = Array.from(cleaned);
  return chars.length > maxChars ? `${chars.slice(0, maxChars - 1).join('')}…` : cleaned;
}

export function extractContractSummary(spec) {
  const contract = spec?.contract ?? spec;
  if (!contract || typeof contract !== 'object') return null;
  const labels = spec?.labels ?? {};
  const labelOf = (group, id) => {
    const val = labels?.[group]?.[id];
    return typeof val === 'string' && val.trim() ? val.trim() : id;
  };
  const entities = Array.isArray(contract.entities)
    ? contract.entities.slice(0, 8).map((e) => labelOf('entities', e.id)).filter(Boolean)
    : [];
  const roles = Array.isArray(contract.roles)
    ? contract.roles.slice(0, 8).map((r) => labelOf('roles', r)).filter(Boolean)
    : [];
  const commands = Array.isArray(contract.commands)
    ? contract.commands.slice(0, 10).map((c) => labelOf('commands', c.id)).filter(Boolean)
    : [];
  if (!entities.length && !roles.length && !commands.length) return null;
  return { entities, roles, commands };
}

export function buildTitleSummaryInput({
  currentTitle = '',
  titleSource = '',
  turns = [],
  latestTurn = null,
  latestText = '',
  contractSummary = null,
} = {}) {
  const safeTurns = Array.isArray(turns) ? turns : [];
  const hasLatestInList = latestTurn?.requestId && safeTurns.some((t) => t?.requestId === latestTurn.requestId);
  const allTurns = hasLatestInList || !latestTurn ? safeTurns : [...safeTurns, latestTurn];
  const recent = allTurns.slice(-8).map((turn, idx) => {
    const answers = Array.isArray(turn?.answers)
      ? turn.answers.map((a) => excerpt(a?.text, 80)).filter(Boolean)
      : [];
    return {
      round: allTurns.length - Math.min(allTurns.length, 8) + idx + 1,
      status: turn?.status || 'unknown',
      userText: excerpt(turn?.text, 220),
      ...(answers.length ? { userAnswers: answers } : {}),
      ...(turn?.result?.title ? { prototypeTitle: excerpt(turn.result.title, 60) } : {}),
      ...(turn?.result?.message ? { assistantSummary: excerpt(turn.result.message, 160) } : {}),
    };
  });
  const safeCurrent = titleSource === 'fallback' || GENERIC_PLACEHOLDERS.has(String(currentTitle || '').trim().toLowerCase())
    ? ''
    : excerpt(currentTitle, 40);
  return {
    ...(safeCurrent ? { currentTitle: safeCurrent } : {}),
    latestUserInput: excerpt(latestText || latestTurn?.text || '', 240),
    ...(latestTurn?.status ? { latestTurnStatus: latestTurn.status } : {}),
    ...(latestTurn?.result?.title ? { latestPrototypeTitle: excerpt(latestTurn.result.title, 60) } : {}),
    ...(contractSummary ? { businessScope: contractSummary } : {}),
    recentConversation: recent,
  };
}

const TITLE_SYSTEM_PROMPT = `你是 AISEP 的项目标题总结助手。请根据当前项目的累计对话、业务范围与最新一轮需求变化，提炼一个最贴合当前主题的简短项目名称。

规则：
1. 使用与用户需求相同的语言（中文建议 4-14 个字，英文 2-5 个词，严禁超过 24 字）。
2. 随着每轮新需求演进，动态更新为最能代表当前整体核心主题的名称；如果本轮只是纯提问、闲聊或纯样式微调且未改变核心主题，则保持或仅小幅精炼原标题。
3. 抓住核心产品形态与关键特色（例如从「班级留言板」在加入审核与修订后可更新为「班级留言板与修订审核」），不要照抄冗长口语原句。
4. 禁止包含书名号、引号、版本号（如 V1/V2）、句号或「需求/演示/测试」等冗余后缀。
5. 只输出严格 JSON 对象：{"title":"..."}。`;

function parseTitleJson(content) {
  if (typeof content !== 'string') return '';
  const trimmed = content.trim();
  if (!trimmed) return '';
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed.title === 'string') return parsed.title;
  } catch {
    const match = trimmed.match(/\{[\s\S]*?"title"\s*:\s*"([^"]+)"[\s\S]*?\}/u);
    if (match?.[1]) return match[1];
  }
  return '';
}

export async function summarizeProjectTitle({
  currentTitle = '',
  titleSource = '',
  turns = [],
  latestTurn = null,
  latestText = '',
  contractSummary = null,
  modelClient = null,
  timeoutMs = 10_000,
} = {}) {
  const fallbackTitle = sanitizeSummarizedTitle(latestTurn?.result?.title || '');
  const input = buildTitleSummaryInput({
    currentTitle,
    titleSource,
    turns,
    latestTurn,
    latestText,
    contractSummary,
  });

  const hasSignal = Boolean(
    input.latestUserInput ||
    input.recentConversation.length > 0 ||
    input.businessScope,
  );
  if (!hasSignal) {
    return fallbackTitle ? { title: fallbackTitle, source: 'prototype', provider: null } : null;
  }

  if (modelClient && typeof modelClient.chat === 'function') {
    try {
      const response = await modelClient.chat(
        [
          { role: 'system', content: TITLE_SYSTEM_PROMPT },
          { role: 'user', content: JSON.stringify(input) },
        ],
        [],
        {
          temperature: 0.2,
          maxTokens: 256,
          reasoningEffort: 'off',
          responseFormat: 'json_object',
          requestTimeoutMs: timeoutMs,
        },
      );
      const rawTitle = parseTitleJson(response?.content ?? '');
      const clean = sanitizeSummarizedTitle(rawTitle);
      if (clean) {
        return {
          title: clean,
          source: 'ai',
          provider: typeof modelClient.model === 'string' && modelClient.model ? modelClient.model : null,
        };
      }
    } catch {
      // Never fail a user's conversation turn because of title summarization.
    }
  }

  if (fallbackTitle) {
    return { title: fallbackTitle, source: 'prototype', provider: null };
  }
  return null;
}
