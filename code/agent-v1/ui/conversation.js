/* 中间对话流：消息、问题卡、按 run 折叠的过程（模型调用/工具/编译/状态）。
   全部动态内容通过 textContent 或 DOM 节点写入，不拼接 HTML 字符串。 */

import { el, clear, icon, markdown, prettyJson, fmtDuration, oneLine, shortHash } from './dom.js';
import { api } from './api.js';
import { normalizeShots, screenshotThumb } from './engine2.js';
import {displayCheckDiagnostic} from './shared/check-diagnostics.js';
import {messagePresentation} from './shared/conversation-content.js';

const STATUS_LABELS = {
  running: 'Running',
  waiting_user: 'Awaiting answer',
  stopped: 'Stopped',
  failed: 'Failed',
  completed: 'Completed',
  interrupted: 'Interrupted',
  blocked: 'Execution state unresolved',
};

const REFERENCE_LABELS = {
  submit: 'Submit expense', 'submit.amount': 'Expense amount', approve: 'Approve expense', pay: 'Record payment',
  'payment.status': 'Payment status', 'payment.receipt': 'Payment receipt', 'expense.status': 'Expense status',
  'expense.assignee': 'Approval route', 'project.approval-policy': 'Project approval policy',
  'environment.offline-payment': 'Offline payment conditions', 'binding.expense.submit': 'Prototype · Submit expense',
  'binding.expense.approve': 'Prototype · Approve expense', 'binding.expense.pay': 'Prototype · Record payment',
  'binding.expense.payment.status': 'Prototype · Query payment',
};

function knowledgeReferenceLabel(ref) {
  if (ref.objectId) return REFERENCE_LABELS[ref.objectId] ?? 'Prototype object';
  return {prototype: 'Expense prototype', candidate: 'Policy change candidate', specification: 'Specification acceptance'}[ref.cardId?.split('-')[0]] ?? 'Linked card';
}

function statusTone(status) {
  if (status === 'completed') return 'ok';
  if (status === 'failed' || status === 'stopped' || status === 'interrupted') return 'bad';
  if (status === 'waiting_user') return 'warn';
  return '';
}

function usageText(usage) {
  if (!usage || typeof usage !== 'object') return '';
  const prompt = usage.prompt_tokens ?? usage.promptTokens ?? usage.input_tokens ?? usage.inputTokens;
  const completion = usage.completion_tokens ?? usage.completionTokens ?? usage.output_tokens ?? usage.outputTokens;
  const total = usage.total_tokens ?? usage.totalTokens;
  const parts = [];
  if (prompt !== undefined) parts.push(`Input ${prompt}`);
  if (completion !== undefined) parts.push(`Output ${completion}`);
  if (total !== undefined) parts.push(`Total ${total}`);
  return parts.length ? `tokens ${parts.join(' / ')}` : '';
}

function toolsText(toolCalls) {
  if (!Array.isArray(toolCalls) || !toolCalls.length) return '';
  const names = toolCalls.map((call) => (call && (call.name || call.function?.name)) || 'tool');
  return `Tool calls ${names.join(', ')}`;
}

function usageNumbers(usage) {
  if (!usage || typeof usage !== 'object') return { prompt: 0, completion: 0, cached: 0, total: 0 };
  const num = (value) => {
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
  };
  const prompt = num(usage.prompt_tokens ?? usage.promptTokens ?? usage.input_tokens ?? usage.inputTokens);
  const completion = num(usage.completion_tokens ?? usage.completionTokens ?? usage.output_tokens ?? usage.outputTokens);
  const cached = num(usage.prompt_tokens_details?.cached_tokens ?? usage.prompt_cache_hit_tokens);
  const total = num(usage.total_tokens ?? usage.totalTokens) || prompt + completion;
  return { prompt, completion, cached, total };
}

function addUsage(target, usage) {
  const next = usageNumbers(usage);
  target.prompt += next.prompt;
  target.completion += next.completion;
  target.cached += next.cached;
  target.total += next.total;
}

function fmtTokens(value) {
  const n = Number(value) || 0;
  if (n >= 1000000) return `${(n / 1000000).toFixed(1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

function answerLabel(payload, optionLabels = null) {
  if (!payload || typeof payload !== 'object') return 'Answered';
  if (payload.value) return optionLabels?.get(payload.value) || String(payload.value);
  if (payload.mode === 'ai_decide') return 'Let AI decide';
  if (payload.mode === 'generate_now') return 'Generate with current understanding';
  if (payload.answerId && !String(payload.answerId).startsWith('chat.answer.')) return String(payload.answerId);
  return 'Answered';
}

function answerSubmissionId() {
  return `chat.answer.${globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`}`;
}

const PENDING_ANSWER_SCHEMA = 'aisep.chat-pending-answer/1';
function clearSavedAnswer(card) {
  if (!card.storageKey) return;
  try { globalThis.localStorage?.removeItem(card.storageKey); } catch { /* Storage may be blocked or full. */ }
}
function savePendingAnswer(card) {
  if (!card.storageKey) return;
  const record = {schema: PENDING_ANSWER_SCHEMA, projectId: card.projectId, questionId: card.qid,
    fingerprint: card.fingerprint, answer: card.pendingAnswer};
  try { globalThis.localStorage?.setItem(card.storageKey, JSON.stringify(record)); } catch { /* Keep the in-memory retry available. */ }
}
function answerPayload(answer, options, allowFreeText, allowShortcuts = true) {
  if (!answer || typeof answer !== 'object' || Array.isArray(answer)
    || Object.keys(answer).some(key => !['mode', 'value', 'answerId'].includes(key))
    || typeof answer.answerId !== 'string' || !answer.answerId.trim() || answer.answerId.length > 120
    || !['option', 'text', 'ai_decide', 'generate_now'].includes(answer.mode)) return null;
  if (!allowShortcuts && !['option', 'text'].includes(answer.mode)) return null;
  if (['option', 'text'].includes(answer.mode)) {
    if (typeof answer.value !== 'string' || !answer.value.trim() || answer.value.length > 4000
      || (answer.mode === 'option' && !options.includes(answer.value))
      || (answer.mode === 'text' && !allowFreeText)) return null;
  } else if (Object.hasOwn(answer, 'value')) return null;
  return Object.freeze({...answer});
}
function restoredAnswer(card, options, allowFreeText) {
  if (!card.storageKey) return null;
  let raw;
  try { raw = globalThis.localStorage?.getItem(card.storageKey); } catch { return null; }
  if (!raw) return null;
  try {
    if (raw.length > 1000000) throw new Error('Oversized pending answer');
    const record = JSON.parse(raw);
    if (!record || typeof record !== 'object' || Array.isArray(record)
      || Object.keys(record).some(key => !['schema', 'projectId', 'questionId', 'fingerprint', 'answer'].includes(key))
      || record.schema !== PENDING_ANSWER_SCHEMA || record.projectId !== card.projectId
      || record.questionId !== card.qid || record.fingerprint !== card.fingerprint) throw new Error('Invalid pending answer');
    // Recovery supplies only a submission payload. The current server card remains
    // authoritative for the question, exact options and requirement link.
    const answer = answerPayload(record.answer, options, allowFreeText, card.allowShortcuts);
    if (!answer) throw new Error('Answer differs from the current card');
    return answer;
  } catch {
    clearSavedAnswer(card);
    return null;
  }
}

/* ---------- S75 自动复验（auto_verification / auto_repair_exhausted） ---------- */

const AUTO_VERIFICATION_TYPES = new Set(['auto_verification', 'auto_verification_round', 'auto_repair_exhausted']);

function autoList(value) {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => (typeof item === 'string' ? { message: item } : item))
    .filter((item) => item && (item.message || item.id || item.label));
}

function autoStepText(step) {
  if (typeof step === 'string') return step;
  if (!step || typeof step !== 'object') return String(step ?? '');
  return step.message || step.label || step.title || step.action || step.description || 'Failed step';
}

/* ---------- AISEP 2.0（v2）卡片助手 ---------- */

const V2_CHECK_LABELS = {
  'page-loaded': 'Page loaded',
  'console-errors': 'Console errors',
  'no-horizontal-overflow': 'No horizontal overflow',
  'responsive-screenshots': 'Responsive screenshots',
  'no-external-resources': 'No external resources',
  'min-font-size': 'Minimum font size',
  coverage: 'Requirement coverage',
  'requirement-coverage': 'Requirement coverage',
};

function v2CheckFailed(check) {
  if (!check || typeof check !== 'object') return false;
  return check.level === 'fail' || check.level === 'error' || check.ok === false;
}

function v2CheckLabel(check) {
  if (!check || typeof check !== 'object') return 'Check';
  const id = String(check.id || check.checkId || '');
  return V2_CHECK_LABELS[id] || check.title || check.label || id || 'Check';
}

function v2PayloadData(payload) {
  if (!payload || typeof payload !== 'object') return {};
  if (payload.result && typeof payload.result === 'object') return payload.result;
  if (payload.data && typeof payload.data === 'object') return payload.data;
  return {};
}

export class ConversationView {
  constructor({ root, scrollContainer, getProjectId, onAnswer, onOpenSnapshot, onStreamChanged, onToast, onOpenPreview, onKnowledgeCard, onOpenKnowledge, publicationInWorkflow = false, locale = 'en' }) {
    this.locale = locale;
    this.root = root;
    this.scrollContainer = scrollContainer;
    this.getProjectId = getProjectId;
    this.onAnswer = onAnswer;
    this.onOpenSnapshot = onOpenSnapshot;
    this.onOpenPreview = onOpenPreview;
    this.publicationInWorkflow = publicationInWorkflow;
    this.onKnowledgeCard = onKnowledgeCard;
    this.onOpenKnowledge = onOpenKnowledge;
    this.onStreamChanged = onStreamChanged || (() => {});
    this.onToast = onToast || (() => {});
    this.runs = new Map();
    this.cards = new Map();
    this.empty = null;
    this.ticker = null;
    this.activeRunId = null;
    this.engine = 'v1';
    this.v2Cards = new Set();
  }

  /** AISEP 2.0：app.js 检测到 health.engine==='v2' 时切换卡片渲染。 */
  setEngine(engine) {
    this.engine = engine === 'v2' ? 'v2' : 'v1';
  }

  reset() {
    for (const card of this.cards.values()) this.clearQuestionKeyHandler(card);
    clear(this.root);
    this.runs.clear();
    this.cards.clear();
    this.activeRunId = null;
    this.stopTicker();
    this.empty = null;
    this.showEmpty('Select a project or create a new one', 'Start with the current business workflow.');
  }

  showEmpty(title, description) {
    this.empty = el('div', { class: 'empty-state' },
      el('div', { class: 'empty-card' },
        el('h3', { text: title }),
        description ? el('p', { text: description }) : null,
      ),
    );
    this.root.appendChild(this.empty);
  }

  ensureEmpty() {
    if (this.empty) {
      this.empty.remove();
      this.empty = null;
    }
  }

  /** 处理一条事件；历史恢复与实时推送走同一条路径。 */
  applyEvent(event) {
    if (!event || typeof event !== 'object') return;
    const type = event.type || event.eventType;
    const runId = event.runId || event.run_id || (event.payload && (event.payload.runId || event.payload.run_id)) || '';
    switch (type) {
      case 'run_started': {
        this.startRun(runId, event);
        break;
      }
      case 'user_message': {
        this.ensureEmpty();
        this.appendUserMessage(event);
        if (!event.payload?.knowledgeEventId) this.ensureRunCard(runId, event);
        break;
      }
      case 'assistant_message': {
        this.ensureEmpty();
        if (!event.payload?.knowledgeEventId) this.ensureRunCard(runId, event);
        this.appendAssistantMessage(event);
        break;
      }
      case 'knowledge_card': {
        if (this.onKnowledgeCard) {
          this.ensureEmpty();
          this.root.appendChild(el('div', {class: 'stream-item'}, this.onKnowledgeCard(event.payload)));
        }
        break;
      }
      case 'question_asked': {
        this.ensureEmpty();
        const askedRun = this.ensureRunCard(runId, event);
        this.appendQuestionCard(event);
        if (askedRun && !askedRun.endedAt && askedRun.status !== 'blocked') {
          askedRun.status = 'waiting_user';
          this.updateRunSummary(askedRun);
        }
        break;
      }
      case 'question_answered': {
        const question = (event.payload && event.payload.questionId) || '';
        if (question) this.markAnswered(question, event.payload || {});
        const answeredRun = runId ? this.runs.get(runId) : null;
        if (answeredRun && !answeredRun.endedAt && answeredRun.status !== 'blocked' && !this.cards.get(question)?.linked) {
          answeredRun.status = 'running';
          this.updateRunSummary(answeredRun);
        }
        break;
      }
      case 'question_cancelled': {
        const payload = event.payload || {};
        if (payload.questionId) this.markQuestionCancelled(payload.questionId, payload);
        const cancelledRun = runId ? this.runs.get(runId) : null;
        if (cancelledRun && !cancelledRun.endedAt && cancelledRun.status !== 'blocked') {
          cancelledRun.status = 'running';
          this.updateRunSummary(cancelledRun);
        }
        break;
      }
      case 'question_answer_resumed': {
        const payload = event.payload || {};
        if (payload.questionId) this.markAnswerResumed(payload.questionId, payload);
        const resumedRun = this.runs.get(payload.resumeRunId || runId);
        if (resumedRun && !resumedRun.endedAt && resumedRun.status !== 'blocked') {
          resumedRun.status = 'running';
          this.updateRunSummary(resumedRun);
        }
        break;
      }
      case 'harness_termination_unknown': {
        this.ensureEmpty();
        this.markRunUnresolved(this.ensureRunCard(runId, event), event.payload || {});
        break;
      }
      case 'auto_verification':
      case 'auto_verification_round':
      case 'auto_repair_exhausted': {
        const hardStyle = type === 'auto_verification' && Array.isArray(event.payload && event.payload.checks);
        if (!(this.engine === 'v2' && hardStyle)) {
          this.ensureEmpty();
          const autoRun = this.ensureRunCard(runId, event);
          this.applyAutoVerification(autoRun, event, type);
        }
        break;
      }
      case 'model_request':
      case 'model_response':
      case 'tool_call':
      case 'tool_result':
      case 'compile_result':
      case 'preview_published':
      case 'run_finished':
      case 'error': {
        this.ensureEmpty();
        const run = this.ensureRunCard(runId, event);
        this.applyProcessEvent(run, event, type);
        break;
      }
      default:
        break;
    }
    if (this.engine === 'v2') this.applyV2Event(event, runId);
    this.onStreamChanged({ type, runId });
  }

  startRun(runId, event) {
    if (!runId) return;
    const existing = this.runs.get(runId);
    if (existing) return;
    const startedAt = event.time ? new Date(event.time).getTime() : Date.now();
    const run = {
      id: runId,
      status: 'running',
      startedAt,
      endedAt: null,
      model: (event.payload && event.payload.model) || '',
      prompt: (event.payload && event.payload.prompt) || '',
      modelCalls: new Map(),
      tools: new Map(),
      usage: { prompt: 0, completion: 0, cached: 0, total: 0 },
      compile: null,
      card: null,
      errorText: '',
      autoVerify: null,
    };
    this.runs.set(runId, run);
    this.activeRunId = runId;
    this.startTicker();
  }

  ensureRunCard(runId, event) {
    let run = runId ? this.runs.get(runId) : null;
    if (!run && runId) {
      run = { id: runId, status: 'running', startedAt: event.time ? new Date(event.time).getTime() : Date.now(), endedAt: null, model: '', prompt: '', modelCalls: new Map(), tools: new Map(), usage: { prompt: 0, completion: 0, cached: 0, total: 0 }, compile: null, card: null, errorText: '', autoVerify: null };
      this.runs.set(runId, run);
      this.startTicker();
    }
    if (!run) return null;
    if (!run.card) this.createRunCard(run);
    return run;
  }

  createRunCard(run) {
    const summary = el('span', { class: 'run-summary', text: 'Execution' });
    const details = el('details', { class: 'run-process stream-item' },
      el('summary', null, icon('chevron', 'chev'), summary),
    );
    const metrics = el('div', { class: 'run-metrics' });
    const body = el('div', { class: 'run-body' }, metrics);

    const modelSection = this.createSection('Model calls');
    const toolSection = this.createSection('Tool calls');
    const compileSection = this.createSection('Compilation');
    const autoSection = this.createSection('Automatic verification');
    const statusSection = this.createSection('Run status');
    const evidenceSection = this.createSection('Checks and screenshots');
    body.append(evidenceSection.node, modelSection.node, toolSection.node, compileSection.node, autoSection.node, statusSection.node);
    details.appendChild(body);
    this.root.appendChild(details);
    run.card = { details, summary, metrics, body, modelSection, toolSection, compileSection, autoSection, statusSection, evidenceSection };
    this.updateRunSummary(run);
  }

  createSection(title) {
    const list = el('div');
    const node = el('section', { class: 'run-section', hidden: true },
      el('div', { class: 'run-section-title', text: title }),
      list,
    );
    return { node, list, shown: false };
  }

  showSection(section) {
    if (!section.shown) {
      section.shown = true;
      section.node.hidden = false;
    }
  }

  updateRunSummary(run) {
    if (!run.card) return;
    const models = run.modelCalls.size;
    const tools = run.tools.size;
    const compile = run.compile ? (run.compile.ok ? 'Passed' : 'Failed') : '—';
    const duration = this.runDuration(run);
    const zh=this.locale==='zh-CN';
    const status=zh?({running:'进行中',waiting_user:'等待回答',stopped:'已停止',failed:'失败',completed:'完成',interrupted:'已中断',blocked:'等待核实'}[run.status]||'进行中'):STATUS_LABELS[run.status]||run.status||'Running';
    const separators = ' · ';
    const tokens = run.usage && run.usage.total > 0 ? `tokens ${fmtTokens(run.usage.total)}` : 'tokens —';
    const autoVerify = run.autoVerify ? ` · Automatic verification: ${run.autoVerify.rounds} rounds${run.autoVerify.exhausted ? ' (exhausted)' : ''}` : '';
    run.card.summary.textContent = `${zh?'执行记录':'Run record'}${separators}${status}${run.status === 'blocked' ? '' : `${separators}${duration}`}`;
    run.card.details.dataset.runStatus = run.status;
    run.card.metrics.textContent = zh?`模型调用 ${models}${separators}工具 ${tools}${separators}${tokens}${separators}编译 ${run.compile?(run.compile.ok?'通过':'未通过'):'—'}`:`Model calls ${models}${separators}Tools ${tools}${separators}${tokens}${separators}Compilation ${compile}${autoVerify}`;
    const titleParts = [];
    if (run.model) titleParts.push(`Model ${run.model}`);
    if (run.usage && run.usage.total > 0) {
      titleParts.push(`tokens input ${run.usage.prompt} / output ${run.usage.completion} / cached ${run.usage.cached}`);
    }
    if (run.prompt) titleParts.push(`User input: ${run.prompt}`);
    run.card.summary.title = titleParts.join('\n');
  }

  runDuration(run) {
    const end = run.endedAt || Date.now();
    return fmtDuration(Math.max(0, end - run.startedAt));
  }

  startTicker() {
    if (this.ticker) return;
    this.ticker = window.setInterval(() => {
      let active = false;
      for (const run of this.runs.values()) {
        if (!run.endedAt && run.status !== 'blocked') {
          active = true;
          this.updateRunSummary(run);
        }
      }
      if (!active) this.stopTicker();
    }, 1000);
  }

  stopTicker() {
    if (this.ticker) {
      window.clearInterval(this.ticker);
      this.ticker = null;
    }
  }

  markRunUnresolved(run, payload = {}) {
    if (!run) return;
    run.status = 'blocked';
    run.terminationConfirmed = false;
    // A recorded attempt end cannot establish that the external writer exited.
    run.endedAt = null;
    run.errorText = payload.message || run.errorText || 'Execution state must be reconciled before another writer can start.';
    this.activeRunId = run.id;
    if (!run.card) this.createRunCard(run);
    this.showSection(run.card.statusSection);
    if (!run.unresolvedLine) {
      run.unresolvedLine = el('div', {class: 'run-status-row', role: 'status'},
        el('span', {class: 'status-line is-bad'}));
      run.card.statusSection.list.appendChild(run.unresolvedLine);
    }
    run.unresolvedLine.firstChild.textContent = run.errorText;
    run.card.details.open = true;
    this.updateRunSummary(run);
    if (![...this.runs.values()].some(item => !item.endedAt && item.status !== 'blocked')) this.stopTicker();
  }

  clearRunUnresolved(run) {
    if (run.unresolvedLine) run.unresolvedLine.parentNode?.removeChild(run.unresolvedLine);
    run.unresolvedLine = null;
  }

  appendUserMessage(event) {
    const payload = event.payload || {};
    const text = payload.text || payload.content || '';
    const attachments = Array.isArray(payload.attachments) ? payload.attachments.filter((item) => item && item.url) : [];
    const article = el('article', { class: 'bubble user', ...(payload.knowledgeEventId && {id: `knowledge-${payload.sourceId}`, tabindex: '-1'}) },
      el('span', { class: 'bubble-role', text: 'You' }),
      el('div', { class: 'md', text: String(text) }),
    );
    if (payload.knowledgeRef && this.onOpenKnowledge) {
      const ref = payload.knowledgeRef;
      article.append(el('button', {class: 'btn ghost small expense-message-ref', type: 'button',
        on: {click: event => this.onOpenKnowledge(ref, event.currentTarget)}}, `${knowledgeReferenceLabel(ref)} · r${ref.specRevision}`));
    }
    if (attachments.length) {
      const grid = el('div', { class: 'bubble-attachments' });
      for (const attachment of attachments) {
        grid.appendChild(el('a', {
          class: 'bubble-attachment',
          href: attachment.url,
          target: '_blank',
          rel: 'noopener',
          title: attachment.note || attachment.name || 'Uploaded screenshot',
        }, el('img', { src: attachment.url, alt: attachment.name || 'Screenshot' })));
      }
      article.appendChild(grid);
    }
    this.root.appendChild(el('div', { class: 'stream-item' }, article));
  }

  appendAssistantMessage(event) {
    const content = (event.payload && (event.payload.content || event.payload.text)) || '';
    const shown = messagePresentation(content);
    this.root.appendChild(el('div', { class: 'stream-item' },
      el('article', { class: 'bubble assistant' },
        el('span', { class: 'bubble-role', text: 'AISEP' }),
        markdown(shown.preview),
        shown.collapsed ? el('details', {class: 'studio-message-details'},
          el('summary', {text: 'Read full response'}), markdown(shown.full)) : null,
      ),
    ));
  }

  setChangeConfirmation(info) {
    const active = Boolean(info && info.changeState === 'awaiting_user');
    if (!this.changeCardEl || !this.changeCardEl.isConnected) {
      this.changeCardEl = el('section', { class: 'change-card' });
      this.root.appendChild(this.changeCardEl);
    }
    if (!active) {
      this.changeCardEl.hidden = true;
      return;
    }
    this.changeCardEl.hidden = false;
    this.changeCardEl.replaceChildren(
      el('div', { class: 'change-card-eyebrow' }, el('span', { class: 'change-card-dot' }), 'Change round · Awaiting confirmation'),
      el('h3', { class: 'change-card-title', text: 'Changes are complete. Anything else to adjust?' }),
      el('p', { class: 'change-card-body', text: `Delivered version ${info.revision || ''}${info.rounds ? ` (${info.rounds} change rounds)` : ''}. Continue with another change or finish this iteration.` }),
      el('div', { class: 'change-card-actions' },
        el('button', { class: 'btn primary', type: 'button', on: { click: () => document.dispatchEvent(new CustomEvent('aisep:change-close')) } }, 'Finish iteration'),
        el('button', { class: 'btn', type: 'button', on: { click: () => document.dispatchEvent(new CustomEvent('aisep:change-continue')) } }, 'Continue changes'),
      ),
    );
  }

  appendQuestionCard(event) {
    const payload = event.payload || {};
    const qid = String(payload.questionId || payload.question_id || '');
    if (!qid || this.cards.has(qid)) return;
    const optionEntries = (Array.isArray(payload.options) ? payload.options : []).flatMap(item =>
      typeof item === 'string' ? [{value: item, label: item, description: ''}]
        : item && typeof item.id === 'string' && item.id && typeof item.label === 'string' && item.label
          ? [{value: item.id, label: item.label, description: typeof item.description === 'string' ? item.description : ''}] : []);
    const options = optionEntries.map(option => option.value);
    const engineering = payload.mode === 'engineering';
    const allowFreeText = payload.allowFreeText !== false;
    const mode = engineering ? 'Engineering question' : payload.mode === 'feedback' ? 'Feedback clarification' : 'Initial clarification';
    const questionNumber = Number(payload.questionNumber) || 0;
    const questionTotal = Number(payload.questionTotal) || 0;
    const progress = questionNumber && questionTotal ? `Question ${questionNumber}/${questionTotal}` : '';

    const statusEl = el('div', { class: 'qcard-status', text: '' });
    const optionsWrap = el('div', { class: 'qcard-options qcard-options-stack' });
    const freeInput = el('input', { type: 'text', 'data-question-field': 'answer-text', placeholder: allowFreeText ? 'Enter your own answer…' : 'Choose an option for this question', disabled: !allowFreeText });
    const retry = el('button', { class: 'btn', type: 'button', 'data-question-action': 'retry-answer', hidden: true, disabled: true }, 'Retry answer');
    const currentProject = this.v2ProjectId();
    const projectId = typeof currentProject === 'string' ? currentProject : '';
    const card = { qid, projectId, linked: Boolean(payload.interaction), options, allowFreeText, allowShortcuts: !engineering,
      optionLabels: new Map(optionEntries.map(option => [option.value, option.label])),
      el: null, answered: false, cancelled: false, submitting: false, pendingAnswer: null, answerSaved: false, statusEl, retry,
      storageKey: projectId ? `aisep.chat.pending-answer:${encodeURIComponent(projectId)}:${encodeURIComponent(qid)}` : '',
      fingerprint: JSON.stringify({question: String(payload.question || ''), options, allowFreeText, interaction: payload.interaction || null,
        ...(engineering ? {mode: 'engineering', optionEntries} : {})}),
      optionButtons: [], controls: [retry] };
    card.pendingAnswer = restoredAnswer(card, options, allowFreeText);
    this.cards.set(qid, card);

    const submit = async (modeValue, extra) => {
      if (card.answered || card.cancelled || card.submitting) return;
      // app.js posts to the selected project; detached cards must never submit there.
      if (this.cards.get(qid) !== card || (card.projectId && this.v2ProjectId() !== card.projectId)) {
        this.setCardDisabled(card, true);
        return;
      }
      const answer = card.pendingAnswer ||= answerPayload({ mode: modeValue, ...(extra || {}), answerId: answerSubmissionId() },
        options, allowFreeText, card.allowShortcuts);
      if (!answer) return;
      savePendingAnswer(card);
      card.submitting = true;
      this.setCardDisabled(card, true);
      retry.hidden = true;
      statusEl.textContent = 'Submitting…';
      statusEl.className = 'qcard-status';
      try {
        await this.onAnswer(qid, {...answer});
        this.completeQuestionAnswer(card, answer);
      } catch (cause) {
        card.submitting = false;
        if (card.answered || card.cancelled) {
          this.setCardDisabled(card, true);
          return;
        }
        this.setCardDisabled(card, false);
        const busy = cause?.status === 409 && [cause.payload?.error, cause.payload?.code].includes('busy');
        // A host event may have supplied the accepted competing answer while this
        // request was in flight. Its continuation remains repairable after a 409.
        const savedAnswer = card.answerSaved && card.pendingAnswer;
        if (cause && cause.status === 409 && !busy && !savedAnswer) {
          card.pendingAnswer = null;
          clearSavedAnswer(card);
          card.answered = true;
          card.el.classList.add('is-answered');
          statusEl.textContent = 'This question is no longer current. Synchronizing…';
          statusEl.className = 'qcard-status is-bad';
          this.setCardDisabled(card, true);
        } else {
          const uncertain = !cause?.status || cause.status >= 500;
          const retryable = uncertain || busy || savedAnswer;
          if (retryable) {
            this.setCardDisabled(card, true);
            retry.hidden = false;
            retry.disabled = false;
          } else {
            card.pendingAnswer = null;
            clearSavedAnswer(card);
          }
          const failure = card.answerSaved ? 'The answer is saved; the run has not resumed' : busy ? 'Another task is running' : (cause && cause.message) || 'Submission failed. Try again';
          statusEl.textContent = `${failure}${retryable ? '. Your original answer is retained. Retry the same submission.' : ''}`;
          statusEl.className = 'qcard-status is-bad';
        }
      }
    };
    retry.addEventListener('click', () => submit());

    for (const option of optionEntries) {
      const button = el('button', { class: 'qcard-option', type: 'button', 'data-question-action': `answer-option-${optionsWrap.children.length + 1}` },
        el('span', { class: 'qcard-num', text: String(optionsWrap.children.length + 1) }),
        el('span', { class: 'qcard-option-label' }, option.label,
          option.description ? el('small', {class: 'qcard-option-description', text: option.description}) : null),
      );
      button.addEventListener('click', () => submit('option', { value: option.value }));
      const row = el('div', { class: 'qcard-option-row' }, button);
      card.optionButtons.push(button);
      card.controls.push(button);
      optionsWrap.appendChild(row);
    }

    const freeSubmit = el('button', { class: 'btn primary', type: 'button', 'data-question-action': 'answer-text', disabled: !allowFreeText }, 'Submit');
    if (allowFreeText) {
      const sendText = () => {
        const value = freeInput.value;
        if (!value.trim()) return;
        return submit('text', { value: payload.interaction || engineering ? value : value.trim() });
      };
      freeSubmit.addEventListener('click', sendText);
      freeInput.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && !event.shiftKey) {
          event.preventDefault();
          sendText();
        }
      });
    }
    card.controls.push(freeSubmit, freeInput);

    const aiDecide = el('button', { class: 'btn', type: 'button', 'data-question-action': 'ai_decide' }, 'Let AI decide');
    aiDecide.addEventListener('click', () => submit('ai_decide'));
    const generateNow = el('button', { class: 'btn', type: 'button', 'data-question-action': 'generate_now' }, 'Generate with current understanding');
    generateNow.addEventListener('click', () => submit('generate_now'));
    if (!engineering) card.controls.push(aiDecide, generateNow);

    const toggle = el('button', { class: 'btn ghost small qcard-toggle', type: 'button', title: 'Collapse or expand (Esc)' }, 'Collapse');
    card.eyebrow = el('div', { class: 'qcard-eyebrow' }, el('span', { class: 'qcard-dot' }), `Your answer needed · ${mode}${progress ? ` · ${progress}` : ''}`);
    card.progress = el('span', { class: 'qcard-progress', text: progress || 'Awaiting answer' });
    const body = el('section', { class: 'qcard stream-item', dataset: { qid, questionKind: engineering ? 'engineering' : 'clarification' } },
      el('div', { class: 'qcard-head' },
        el('div', { class: 'qcard-heading' },
          card.eyebrow,
          el('h3', { class: 'qcard-question qcard-title', text: String(payload.question || '') }),
        ),
        toggle,
      ),
      payload.why ? el('div', { class: 'qcard-why qcard-detail' }, el('b', { text: 'Why this question: ' }), String(payload.why)) : null,
      payload.interaction ? el('p', { class: 'qcard-detail', 'data-question-link': 'requirement',
        text: `This answer is linked to ${payload.interaction.nodeId} · ${payload.interaction.questionId} · DSL v${payload.interaction.dslRevision}. Original text is preserved; its interpretation requires separate confirmation.` }) : null,
      options.length ? optionsWrap : null,
      allowFreeText ? el('div', { class: 'qcard-free qcard-custom' }, freeInput, freeSubmit) : null,
      el('div', { class: 'qcard-foot' },
        el('div', { class: 'qcard-pager' }, card.progress),
        engineering ? null : aiDecide,
        engineering ? null : generateNow,
        el('span', { class: 'spacer' }),
        engineering ? null : el('span', { class: 'qcard-hint', text: 'You can add details in the conversation.' }),
      ),
      statusEl,
      retry,
    );
    card.el = body;
    card.collapsed = false;
    card.setCollapsed = (collapsed) => {
      card.collapsed = Boolean(collapsed);
      body.classList.toggle('is-collapsed', card.collapsed);
      toggle.textContent = card.collapsed ? 'Expand' : 'Collapse';
    };
    toggle.addEventListener('click', () => card.setCollapsed(!card.collapsed));
    card.keyHandler = (event) => {
      if (card.answered || card.cancelled) return;
      const tag = String((event.target && event.target.tagName) || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea') return;
      if (event.key === 'Escape') {
        event.preventDefault();
        card.setCollapsed(!card.collapsed);
        return;
      }
      if (/^[1-9]$/.test(event.key) && card.optionButtons.length) {
        const button = card.optionButtons[Number(event.key) - 1];
        if (button && !button.disabled) {
          event.preventDefault();
          button.click();
        }
      }
    };
    document.addEventListener('keydown', card.keyHandler);
    this.root.appendChild(body);
    if (card.pendingAnswer) {
      statusEl.textContent = `Unfinished answer restored: ${answerLabel(card.pendingAnswer, card.optionLabels)}. Retry the original answer.`;
      statusEl.className = 'qcard-status is-bad';
      this.setCardDisabled(card, true);
      retry.hidden = false;
      retry.disabled = false;
    }
  }

  clearQuestionKeyHandler(card) {
    if (card && card.keyHandler) {
      document.removeEventListener('keydown', card.keyHandler);
      card.keyHandler = null;
    }
  }

  setCardDisabled(card, disabled) {
    for (const control of card.controls) control.disabled = disabled;
    if (!disabled && (card.answered || card.cancelled)) {
      for (const control of card.controls) control.disabled = true;
    }
  }

  markAnswered(qid, payload) {
    const card = this.cards.get(qid);
    if (!card || card.answered || card.cancelled) return;
    if (card.linked) {
      const answer = answerPayload({mode: payload.mode, answerId: payload.answerId,
        ...(payload.value === undefined ? {} : {value: payload.value})}, card.options, card.allowFreeText, card.allowShortcuts);
      if (!answer) return;
      card.pendingAnswer = answer;
      card.answerSaved = true;
      savePendingAnswer(card);
      card.statusEl.textContent = `Answer saved: ${answerLabel(answer, card.optionLabels)}. Waiting for the run to resume${card.submitting ? '…' : '. Retry the original answer.'}`;
      card.statusEl.className = 'qcard-status is-bad';
      this.setCardDisabled(card, true);
      card.retry.hidden = card.submitting;
      card.retry.disabled = card.submitting;
      return;
    }
    this.completeQuestionAnswer(card, payload);
  }

  markAnswerResumed(qid, payload) {
    const card = this.cards.get(qid);
    if (!card || card.answered || card.cancelled) return;
    this.completeQuestionAnswer(card, card.pendingAnswer?.answerId === payload.answerId ? card.pendingAnswer : payload);
  }

  completeQuestionAnswer(card, payload) {
    if (card.cancelled) return;
    card.answered = true;
    card.submitting = false;
    card.pendingAnswer = null;
    clearSavedAnswer(card);
    card.retry.hidden = true;
    card.el.classList.add('is-answered');
    if (!card.allowShortcuts) {
      card.eyebrow.textContent = 'Engineering question · Answered';
      card.progress.textContent = 'Answered';
    }
    card.statusEl.textContent = `Answered: ${answerLabel(payload, card.optionLabels)}`;
    card.statusEl.className = 'qcard-status is-ok';
    this.setCardDisabled(card, true);
    this.clearQuestionKeyHandler(card);
  }

  markQuestionCancelled(qid, payload) {
    const card = this.cards.get(qid);
    if (!card || card.answered || card.cancelled) return;
    card.cancelled = true;
    card.submitting = false;
    card.pendingAnswer = null;
    clearSavedAnswer(card);
    card.retry.hidden = true;
    card.el.classList.add('is-cancelled');
    if (!card.allowShortcuts) {
      card.eyebrow.textContent = 'Engineering question · Cancelled';
      card.progress.textContent = 'Cancelled';
    }
    card.statusEl.textContent = `Cancelled: ${payload.reason || 'This question is no longer waiting for an answer.'}`;
    card.statusEl.className = 'qcard-status';
    this.setCardDisabled(card, true);
    this.clearQuestionKeyHandler(card);
  }

  /** 刷新恢复时补一张不在事件流里的待答卡（防御式兜底）。 */
  setPendingQuestion(question) {
    if (!question) return;
    const qid = String(question.questionId || question.question_id || '');
    if (!qid || this.cards.has(qid)) return;
    const synthetic = {
      type: 'question_asked',
      payload: {
        questionId: qid,
        question: question.question,
        options: question.options || [],
        allowFreeText: question.allowFreeText !== false,
        why: question.why,
        mode: question.mode,
        questionNumber: question.questionNumber,
        questionTotal: question.questionTotal,
        interaction: question.interaction,
      },
    };
    this.appendQuestionCard(synthetic);
  }

  applyProcessEvent(run, event, type) {
    const payload = event.payload || {};
    if (type === 'model_request') {
      const n = Number(payload.n || 0) || this.runModelCount(run) + 1;
      const call = this.upsertModelCall(run, n);
      call.title.textContent = `Model call ${n}`;
      if (payload.path) call.sub.textContent = String(payload.path);
      this.syncModelButtons(call);
      return;
    }
    if (type === 'model_response') {
      const n = Number(payload.n || 0) || this.runModelCount(run);
      const call = this.upsertModelCall(run, n);
      call.title.textContent = `Model call ${n}`;
      const parts = [];
      const usage = usageText(payload.usage);
      if (usage) parts.push(usage);
      if (payload.finishReason || payload.finish_reason) parts.push(`Finish reason ${payload.finishReason || payload.finish_reason}`);
      const tools = toolsText(payload.toolCalls || payload.tool_calls);
      if (tools) parts.push(tools);
      call.sub.textContent = parts.join(' · ') || 'Returned';
      call.responseReady = true;
      this.syncModelButtons(call);
      addUsage(run.usage, payload.usage);
      this.updateRunSummary(run);
      return;
    }
    if (type === 'tool_call') {
      const callId = String(payload.callId || payload.call_id || payload.id || `${payload.name || 'tool'}-${run.tools.size + 1}`);
      let tool = run.tools.get(callId);
      const isNew = !tool;
      if (!tool) {
        const title = el('div', { class: 'row-title' });
        const sub = el('div', { class: 'row-sub' });
        const pre = el('pre', { class: 'run-json', hidden: true, text: prettyJson(payload.args ?? payload.arguments ?? {}) });
        const toggle = el('button', { class: 'btn ghost small', type: 'button' }, 'Arguments');
        const row = el('div', { class: 'run-row tool-row', dataset: { callId } },
          el('div', { class: 'row-main' }, title, sub, pre),
          el('div', { class: 'row-actions' }, toggle),
        );
        toggle.addEventListener('click', () => {
          pre.hidden = !pre.hidden;
          toggle.textContent = pre.hidden ? 'Arguments' : 'Hide arguments';
        });
        tool = { callId, row, title, sub, pre, toggle };
        run.tools.set(callId, tool);
        this.showSection(run.card.toolSection);
        run.card.toolSection.list.appendChild(row);
      }
      tool.name = String(payload.name || tool.name || 'tool');
      tool.args = payload.args ?? payload.arguments ?? tool.args;
      tool.title.textContent = `${tool.name}`;
      tool.sub.textContent = 'Calling…' + (isNew ? '' : '');
      if (tool.pre.textContent !== prettyJson(tool.args)) tool.pre.textContent = prettyJson(tool.args);
      this.updateRunSummary(run);
      return;
    }
    if (type === 'tool_result') {
      const callId = String(payload.callId || payload.call_id || payload.id || '');
      let tool = run.tools.get(callId);
      if (!tool) {
        tool = { callId, row: null, title: el('div', { class: 'row-title' }), sub: el('div', { class: 'row-sub' }), pre: el('pre', { class: 'run-json', hidden: true }) };
        tool.row = el('div', { class: 'run-row tool-row' }, el('div', { class: 'row-main' }, tool.title, tool.sub, tool.pre));
        run.tools.set(callId, tool);
        this.showSection(run.card.toolSection);
        run.card.toolSection.list.appendChild(tool.row);
      }
      tool.ok = payload.ok !== false;
      tool.name = String(payload.name || tool.name || 'tool');
      tool.row.classList.add(tool.ok ? 'is-ok' : 'is-bad');
      tool.title.textContent = `${tool.name} · ${tool.ok ? 'Succeeded' : 'Failed'}`;
      tool.sub.textContent = String(payload.summary || '');
      tool.pre.textContent = prettyJson({ args: tool.args ?? null, result: payload.result ?? null });
      this.showSection(run.card.toolSection);
      this.updateRunSummary(run);
      return;
    }
    if (type === 'compile_result') {
      run.compile = payload;
      this.showSection(run.card.compileSection);
      const list = run.card.compileSection.list;
      clear(list);
      const ok = payload.ok === true;
      const coverage = payload.coverage || {};
      const head = el('div', { class: 'run-row' },
        el('div', { class: 'row-main' },
          el('div', { class: 'row-title' }, el('span', { class: `status-line is-${ok ? 'ok' : 'bad'}` }, ok ? 'Compilation passed' : 'Compilation failed')),
          el('div', { class: 'row-sub', text: `Coverage ${coverage.coveredTotal ?? '—'}/${coverage.scopeTotal ?? '—'} · missing ${Array.isArray(coverage.missing) ? coverage.missing.length : coverage.missing ?? '—'} · buildHash ${(payload.buildHash || '').slice(0, 12)}${payload.buildHash ? '…' : ''}` }),
        ),
      );
      list.appendChild(head);
      const diagnostics = Array.isArray(payload.diagnostics) ? payload.diagnostics : [];
      for (const diagnostic of diagnostics) {
        list.appendChild(el('div', { class: `diag-row ${diagnostic.level === 'error' ? 'is-error' : 'is-warning'}` },
          el('span', { class: 'diag-line', text: diagnostic.line ? `L${diagnostic.line}` : '—' }),
          el('span', { class: 'chip', text: diagnostic.code || diagnostic.level || 'Diagnostic' }),
          el('span', { class: 'diag-msg', text: diagnostic.msg || diagnostic.message || '' }),
        ));
      }
      this.updateRunSummary(run);
      return;
    }
    if (type === 'preview_published') {
      this.showSection(run.card.statusSection);
      const revision = payload.revision || '';
      run.card.statusSection.list.appendChild(el('div', { class: 'run-status-row' },
        el('span', { class: 'status-line is-ok' }, `Preview published: ${revision}`, payload.buildHash ? ` · ${String(payload.buildHash).slice(0, 12)}…` : ''),
      ));
      return;
    }
    if (type === 'run_finished') {
      this.clearRunUnresolved(run);
      const status = payload.status || 'completed';
      run.status = status;
      run.endedAt = event.time ? new Date(event.time).getTime() : Date.now();
      run.errorText = payload.error || '';
      if (status === 'failed' || status === 'stopped' || status === 'interrupted') {
        this.activeRunId = null;
      } else {
        this.activeRunId = null;
      }
      this.showSection(run.card.statusSection);
      const error = payload.error ? `：${payload.error}` : '';
      const tone = status === 'completed' ? 'ok' : 'bad';
      const totals = usageNumbers(payload.usage);
      if (totals.total > run.usage.total) run.usage = totals;
      run.card.statusSection.list.appendChild(el('div', { class: 'run-status-row' },
        el('span', { class: `status-line is-${tone}` }, `Run ended · ${STATUS_LABELS[status] || status}${error}`),
      ));
      const autoRepair = payload.autoRepair || payload.auto_repair;
      if (autoRepair && typeof autoRepair === 'object') {
        const rounds = autoRepair.rounds ?? autoRepair.round ?? 0;
        run.card.statusSection.list.appendChild(el('div', { class: 'run-status-row' },
          el('span', { class: 'status-line is-warn', text: `Automatic verification repair: ${rounds} rounds` }),
        ));
      }
      this.updateRunSummary(run);
      if (status === 'failed' && payload.error) this.onToast(`Run failed: ${payload.error}`, 'danger', undefined, {representedInTranscript: true, runId: run.id});
      return;
    }
    if (type === 'error') {
      this.showSection(run.card.statusSection);
      run.card.statusSection.list.appendChild(el('div', { class: 'run-status-row' },
        el('span', { class: 'status-line is-bad', text: `Error: ${payload.message || 'Unknown error'}` }),
      ));
    }
  }

  /** S75 §4.2：自动复验事件只进 run 过程卡片，不进入普通消息流。 */
  applyAutoVerification(run, event, type) {
    if (!run || !run.card) return;
    const payload = event.payload || {};
    this.showSection(run.card.autoSection);
    const list = run.card.autoSection.list;
    const previousAuto = run.autoVerify || { rounds: 0 };
    if (type === 'auto_repair_exhausted') {
      const rounds = payload.rounds ?? payload.round ?? payload.roundCount ?? 0;
      run.autoVerify = {
        rounds: Math.max(previousAuto.rounds, Number(rounds) || previousAuto.rounds),
        exhausted: true,
        ok: false,
      };
      this.updateRunSummary(run);
      const box = el('div', { class: 'auto-verify is-bad' },
        el('div', { class: 'auto-verify-head' },
          el('span', { class: 'chip is-bad', text: 'Repair attempts exhausted' }),
          el('span', { class: 'auto-verify-title', text: rounds ? `${rounds} rounds` : 'Repair attempts exhausted' }),
        ),
      );
      const blockers = autoList(payload.blockers);
      if (blockers.length) {
        const items = el('div', { class: 'auto-verify-list' });
        for (const item of blockers.slice(0, 3)) {
          items.appendChild(el('div', { class: 'auto-verify-item', text: `· ${oneLine(item.message || item.id, 160)}` }));
        }
        box.appendChild(items);
      }
      if (payload.reason || payload.message) {
        box.appendChild(el('div', { class: 'auto-verify-note', text: String(payload.reason || payload.message) }));
      }
      box.appendChild(this.autoVerificationActions());
      list.appendChild(box);
      return;
    }
    const round = Number(payload.round ?? payload.rounds ?? 0) || 0;
    const ok = payload.ok === true;
    run.autoVerify = {
      rounds: Math.max(previousAuto.rounds, round || previousAuto.rounds + 1),
      exhausted: false,
      ok,
    };
    this.updateRunSummary(run);
    const blockers = autoList(payload.blockers);
    const advisories = autoList(payload.advisories);
    const failedCases = Array.isArray(payload.failedCases) ? payload.failedCases : [];
    const metaParts = [`Blockers ${blockers.length}`, `Suggestions ${advisories.length}`];
    if (failedCases.length) metaParts.push(`Failed cases ${failedCases.length}`);
    if (payload.revision) metaParts.push(String(payload.revision));
    const box = el('div', { class: `auto-verify ${ok ? 'is-ok' : 'is-bad'}` },
      el('div', { class: 'auto-verify-head' },
        el('span', { class: `chip ${ok ? 'is-ok' : 'is-bad'}`, text: ok ? 'Automatic verification passed' : 'Automatic verification failed' }),
        el('span', { class: 'auto-verify-title', text: round ? `Round ${round}` : 'Automatic verification' }),
      ),
      el('div', { class: 'auto-verify-meta', text: metaParts.join(' · ') }),
    );
    if (blockers.length) {
      const items = el('div', { class: 'auto-verify-list' });
      for (const item of blockers.slice(0, 3)) {
        items.appendChild(el('div', { class: 'auto-verify-item', text: `· ${oneLine(item.message || item.id, 160)}` }));
      }
      box.appendChild(items);
    }
    if (failedCases.length) {
      const details = el('details', { class: 'auto-verify-cases' }, el('summary', { text: `Failed cases ${failedCases.length}` }));
      for (const item of failedCases.slice(0, 5)) {
        const source = typeof item === 'string' ? { id: item } : (item || {});
        const steps = Array.isArray(source.failedSteps) && source.failedSteps.length
          ? source.failedSteps
          : Array.isArray(source.steps) ? source.steps : [];
        details.appendChild(el('div', { class: 'auto-verify-case' },
          el('div', {
            class: 'auto-verify-case-head',
            text: `${source.usecaseId || source.id || source.title || 'Case'}${source.title && source.id ? ` · ${source.title}` : ''}`,
          }),
          steps.length
            ? el('div', { class: 'auto-verify-case-steps', text: steps.slice(0, 5).map(autoStepText).join(' → ') })
            : (source.message ? el('div', { class: 'auto-verify-case-steps', text: String(source.message) }) : null),
        ));
      }
      box.appendChild(details);
    }
    box.appendChild(this.autoVerificationActions());
    list.appendChild(box);
  }

  autoVerificationActions() {
    const button = el('button', { class: 'btn ghost small', type: 'button', title: 'Open completion status' }, 'View completion status');
    button.addEventListener('click', () => {
      document.dispatchEvent(new CustomEvent('aisep:open-status'));
    });
    return el('div', { class: 'auto-verify-actions' }, button);
  }

  /* ---------------- AISEP 2.0（v2）聊天卡片 ---------------- */

  v2ProjectId() {
    try {
      return this.getProjectId ? this.getProjectId() || '' : '';
    } catch {
      return '';
    }
  }

  applyV2Event(event, runId) {
    if (!event || typeof event !== 'object') return;
    const type = event.type || event.eventType;
    const payload = event.payload || {};
    if (type === 'assistant_delta') {
      this.appendV2Delta(payload);
      return;
    }
    if (type === 'model_request') {
      this.clearV2Delta();
      this.showV2Status('Thinking…');
      return;
    }
    if (type === 'assistant_message' || type === 'run_finished') {
      this.clearV2Delta();
      this.clearV2Status();
      return;
    }
    if (type === 'tool_call' || type === 'tool_result') {
      this.clearV2Status();
    }
    if (type === 'tool_result') {
      const name = String(payload.name || '');
      if (name === 'browser_screenshot') this.appendV2ScreenshotCard(event, runId);
      else if (name === 'publish_preview') this.appendV2PublishCard(event, runId);
      else if (name === 'present') this.appendV2PresentCard(event, runId);
      return;
    }
    const hardCheckStyle = ['hard_checks', 'hard_checks_result', 'auto_hard_checks', 'auto_checks'].includes(type)
      || (type === 'auto_verification' && (Array.isArray(payload.checks) || Array.isArray(payload.failedChecks)));
    if (hardCheckStyle) {
      this.appendV2AutoChecksCard(event, runId);
      return;
    }
    if (type === 'delivery_confirmed' || type === 'delivery_presented') {
      document.dispatchEvent(new CustomEvent('aisep:engine2-refresh'));
    }
  }

  showV2Status(text) {
    if (!text) return;
    this.ensureEmpty();
    if (!this.liveStatus) {
      const node = el('div', { class: 'stream-item v2-live-status', text });
      this.root.appendChild(node);
      this.liveStatus = node;
    } else {
      this.liveStatus.textContent = text;
    }
    this.onStreamChanged({ type: 'v2-status' });
  }

  clearV2Status() {
    if (!this.liveStatus) return;
    this.liveStatus.remove();
    this.liveStatus = null;
  }

  appendV2Delta(payload) {
    const text = String((payload && payload.text) || '');
    if (!text) return;
    this.ensureEmpty();
    if (!this.liveDelta) {
      const label = el('span', { class: 'v2-live-label', text: 'Model output' });
      const body = el('div', { class: 'v2-live-text' });
      const node = el('div', { class: 'stream-item v2-live-delta' }, label, body);
      this.root.appendChild(node);
      this.liveDelta = { node, body };
    }
    if (payload.kind === 'reasoning') this.liveDelta.body.classList.add('is-reasoning');
    this.liveDelta.body.textContent += text;
    this.onStreamChanged({ type: 'assistant_delta' });
  }

  clearV2Delta() {
    if (!this.liveDelta) return;
    this.liveDelta.node.remove();
    this.liveDelta = null;
  }

  appendV2Card(card, { seq = undefined, callId = '', evidenceFor, event } = {}) {
    const key = seq !== undefined ? `seq:${seq}` : callId ? `call:${callId}` : '';
    if (key && this.v2Cards.has(key)) return null;
    if (key) this.v2Cards.add(key);
    this.ensureEmpty();
    const section = evidenceFor ? this.ensureRunCard(evidenceFor, event)?.card.evidenceSection : null;
    const node = el('div', { class: section ? 'v2-stream-item' : 'stream-item v2-stream-item' }, card);
    if (section) this.showSection(section);
    (section?.list ?? this.root).appendChild(node);
    if (!section) this.onStreamChanged({ type: 'v2-card' });
    return node;
  }

  v2CardActions(...buttons) {
    return el('div', { class: 'v2-card-actions' }, ...buttons);
  }

  v2CheckRows(checks, limit = 6) {
    const list = el('div', { class: 'v2-card-list' });
    for (const raw of checks.slice(0, limit)) {
      const check = typeof raw === 'string' ? { id: raw, level: 'fail', message: '' } : (raw || {});
      const tone = v2CheckFailed(check) ? 'bad' : check.level === 'warn' ? 'warn' : 'ok';
      const original = check.message || check.evidence || check.fixHint || check.suggestion || '';
      const message = displayCheckDiagnostic(original);
      list.appendChild(el('div', { class: `v2-card-check is-${tone}` },
        el('span', { class: 'v2-card-check-name', text: v2CheckLabel(check) }),
        el('span', { class: 'v2-card-check-msg', text: oneLine(message, 180) }),
      ));
      if (message !== String(original)) list.appendChild(el('details', {class:'v2-card-check-original'},
        el('summary', {text:'Original record'}), el('pre', {text:prettyJson(check)})));
    }
    return list;
  }

  appendV2ScreenshotCard(event, runId) {
    const payload = event.payload || {};
    const data = v2PayloadData(payload);
    const path = data.path || data.url || '';
    if (!path) return;
    const pid = this.v2ProjectId();
    const meta = [];
    if (data.width && data.height) meta.push(`${data.width}×${data.height}`);
    if (data.bytes) meta.push(`${Math.max(1, Math.round(Number(data.bytes) / 1024))} KB`);
    meta.push(oneLine(String(path), 70));
    const card = el('section', { class: 'v2-card v2-shot-card' },
      el('details', {class: 'v2-card-details', open: Boolean(runId)},
        el('summary', {text: 'Browser screenshot'}),
        el('div', {class: 'v2-card-meta mono', text: meta.filter(Boolean).join(' · ')}),
        screenshotThumb(pid, data, {className: 'v2-shot-thumb', alt: 'Browser screenshot'})),
    );
    this.appendV2Card(card, { seq: event.seq, callId: payload.callId, evidenceFor: runId, event });
  }

  appendV2PublishCard(event, runId) {
    const payload = event.payload || {};
    const data = v2PayloadData(payload);
    const revision = data.revision || payload.revision || '';
    const ok = data.ok !== false && payload.ok !== false;
    const checks = Array.isArray(data.checks) ? data.checks : [];
    const failed = Array.isArray(data.failedChecks) && data.failedChecks.length
      ? data.failedChecks
      : checks.filter(v2CheckFailed);
    const pid = this.v2ProjectId();
    const card = el('section', { class: `v2-card v2-publish-card ${ok ? 'is-ok' : 'is-bad'}` },
      el('div', { class: 'v2-card-head' },
        el('strong', { text: data.blocked ? 'Publication blocked' : ok ? (this.publicationInWorkflow ? 'Published' : 'Prototype ready') : 'Delivery checks failed' }),
        revision ? el('span', { class: 'v2-card-meta mono', text: revision }) : null,
      ),
      failed.length ? this.v2CheckRows(failed) : null,
      ok && this.onOpenPreview ? el('button', {class: 'btn primary small', type: 'button',
        on: {click: event => this.onOpenPreview(event.currentTarget)}}, 'View current prototype') : null,
      el('details', {class: 'v2-card-details', open: !ok}, el('summary', {text: 'Delivery checks'}),
        el('div', {class: 'v2-card-meta', text: [checks.length ? `${checks.length} checks completed` : '',
          data.buildHash ? shortHash(data.buildHash, 14) : ''].filter(Boolean).join(' · ')}),
        this.publicationInWorkflow ? null : this.v2PublishActions({ ok, revision, pid })),
    );
    this.appendV2Card(card, { seq: event.seq, callId: payload.callId, event,
      evidenceFor:this.publicationInWorkflow ? runId : undefined });
  }

  v2PublishActions({ ok, revision, pid }) {
    const rerun = el('button', { class: 'btn small', type: 'button', disabled: !pid, title: 'Run v2 hard checks again' }, 'Run checks again');
    rerun.addEventListener('click', () => void this.v2Action(rerun, 'Checking…', pid ? `/api/projects/${encodeURIComponent(pid)}/hard-checks` : '', {}, 'Hard checks completed', 'Run checks again', { keepEnabled: true }));
    const confirm = el('button', {
      class: 'btn small primary',
      type: 'button',
      disabled: !ok || !revision || !pid,
      title: !ok || !revision ? 'Publish the prototype and pass checks first' : 'Confirm the current published version',
    }, 'Confirm current delivery');
    confirm.addEventListener('click', () => void this.v2Action(confirm, 'Confirming…', pid ? `/api/projects/${encodeURIComponent(pid)}/deliver-confirm` : '', { confirmedBy: 'user' }, 'Delivery confirmed (verified)', 'Confirm current delivery'));
    return this.v2CardActions(rerun, confirm);
  }

  async v2Action(button, busyText, url, body, okText, restoreText, { keepEnabled = false } = {}) {
    if (!button || !url) return;
    button.disabled = true;
    button.textContent = busyText;
    try {
      await api.postJson(url, body || {});
      this.onToast(okText, 'success', 4800);
      button.textContent = restoreText || 'Done';
      button.disabled = !keepEnabled;
      document.dispatchEvent(new CustomEvent('aisep:engine2-refresh'));
      document.dispatchEvent(new CustomEvent('aisep:project-updated'));
    } catch (error) {
      if (error && error.status === 404) this.onToast('The v2 API is not available yet.', 'danger', 5200);
      else this.onToast((error && error.message) || 'Action failed', 'danger');
      button.disabled = false;
      button.textContent = restoreText || 'Retry';
    }
  }

  appendV2AutoChecksCard(event, runId) {
    const payload = event.payload || {};
    const data = payload.report && typeof payload.report === 'object'
      ? payload.report
      : (payload.result && typeof payload.result === 'object' ? payload.result : payload);
    const checks = Array.isArray(data.checks) ? data.checks : [];
    const failed = Array.isArray(data.failedChecks) && data.failedChecks.length
      ? data.failedChecks
      : checks.filter(v2CheckFailed);
    const ok = data.ok === true || (checks.length > 0 && failed.length === 0);
    const revision = data.revision || payload.revision || '';
    const total = Number.isFinite(Number(data.total)) ? Number(data.total) : checks.length;
    const shots = normalizeShots(data.screenshots);
    const pid = this.v2ProjectId();
    const viewStatus = el('button', { class: 'btn ghost small', type: 'button', title: 'Open status panel' }, 'View status');
    viewStatus.addEventListener('click', () => document.dispatchEvent(new CustomEvent('aisep:engine2-show-status')));
    const summary = `${ok ? 'Automatic checks passed' : 'Automatic checks failed'}${revision ? ` · ${revision}` : ''}`;
    const card = el('details', { class: `v2-card v2-card-details v2-checks-card ${ok ? 'is-ok' : 'is-bad'}`, open: Boolean(runId) || !ok },
      el('summary', {text: summary}),
      el('div', {class: 'v2-card-meta', text: `Checks ${total} · Failed ${failed.length}`}),
      failed.length ? this.v2CheckRows(failed) : null,
      shots.length
        ? el('div', { class: 'v2-card-shots' },
          ...shots.slice(0, 3).map((shot) => screenshotThumb(pid, shot, { className: 'v2-shot-thumb is-mini', alt: shot.label || 'Breakpoint screenshot' })))
        : null,
      this.v2CardActions(viewStatus),
    );
    this.appendV2Card(card, { seq: event.seq, evidenceFor: ok ? runId : undefined, event });
  }

  appendV2PresentCard(event, runId) {
    const payload = event.payload || {};
    const run = runId ? this.runs.get(runId) : null;
    const tool = payload.callId && run ? run.tools.get(payload.callId) : null;
    const args = (tool && tool.args) || payload.args || {};
    const data = v2PayloadData(payload);
    const summary = String(data.summary || args.summary || payload.summary || '');
    const files = Array.isArray(data.files)
      ? data.files
      : Array.isArray(args.files)
        ? args.files
        : Array.isArray(payload.files) ? payload.files : [];
    const pid = this.v2ProjectId();
    const confirm = el('button', { class: 'btn small primary', type: 'button', disabled: !pid }, 'Confirm delivery');
    confirm.addEventListener('click', () => void this.v2Action(confirm, 'Confirming…', pid ? `/api/projects/${encodeURIComponent(pid)}/deliver-confirm` : '', { confirmedBy: 'user' }, 'Delivery confirmed (verified)', 'Confirm delivery'));
    const fileList = el('div', { class: 'v2-file-list' });
    for (const file of files.slice(0, 20)) {
      fileList.appendChild(el('div', {
        class: 'v2-file-row mono',
        text: typeof file === 'string' ? file : (file && (file.path || file.name)) || prettyJson(file),
      }));
    }
    const card = el('section', { class: 'v2-card v2-present-card' },
      el('div', { class: 'v2-card-head' },
        el('span', { class: 'v2-card-eyebrow' }, icon('send'), ' Delivery'),
      ),
      summary ? el('div', { class: 'v2-present-summary', text: summary }) : null,
      files.length ? el('details', {class: 'v2-card-details'}, el('summary', {text: 'Delivery files'}), fileList) : null,
      this.v2CardActions(confirm),
    );
    this.appendV2Card(card, { seq: event.seq, callId: payload.callId ? `${payload.callId}:present` : '' });
  }

  runModelCount(run) {
    let max = 0;
    for (const key of run.modelCalls.keys()) max = Math.max(max, key);
    return max;
  }

  upsertModelCall(run, n) {
    let call = run.modelCalls.get(n);
    if (call) return call;
    const title = el('div', { class: 'row-title', text: `Model call ${n}` });
    const sub = el('div', { class: 'row-sub' });
    const requestBtn = el('button', { class: 'btn ghost small', type: 'button', title: 'View the context of this request (GET requests/:n snapshot)' }, 'Request context');
    const responseBtn = el('button', { class: 'btn ghost small', type: 'button', disabled: true }, 'Response snapshot');
    requestBtn.addEventListener('click', () => {
      if (this.onOpenSnapshot) this.onOpenSnapshot('requests', n, `Model request ${n}`);
    });
    responseBtn.addEventListener('click', () => {
      if (this.onOpenSnapshot) this.onOpenSnapshot('responses', n, `Model response ${n}`);
    });
    const row = el('div', { class: 'run-row' },
      el('div', { class: 'row-main' }, title, sub),
      el('div', { class: 'row-actions' }, requestBtn, responseBtn),
    );
    call = { n, row, title, sub, requestBtn, responseBtn, responseReady: false };
    run.modelCalls.set(n, call);
    this.showSection(run.card.modelSection);
    run.card.modelSection.list.appendChild(row);
    this.updateRunSummary(run);
    return call;
  }

  syncModelButtons(call) {
    if (!call) return;
    call.requestBtn.disabled = false;
    call.responseBtn.disabled = !call.responseReady;
  }

  /** 当前是否有活动 run；供发送区/停止按钮使用。 */
  activeRun() {
    if (!this.activeRunId) return null;
    return this.runs.get(this.activeRunId) || null;
  }

  /** 根据 GET /projects/:id 的 run 状态刷新（刷新恢复时使用）。 */
  setRunState(run) {
    if (!run || !run.id) return;
    let record = this.runs.get(run.id);
    if (!record) {
      this.startRun(run.id, { time: run.startedAt, payload: { model: run.model } });
      record = this.runs.get(run.id);
    }
    if (!record) return;
    if ((run.executor === 'deepseek' && run.terminationConfirmed === false) ||
        (record.terminationConfirmed === false && run.terminationConfirmed !== true)) {
      this.markRunUnresolved(record);
      return;
    }
    if (typeof run.terminationConfirmed === 'boolean') record.terminationConfirmed = run.terminationConfirmed;
    if (run.terminationConfirmed === true) this.clearRunUnresolved(record);
    if (run.status) record.status = run.status;
    if (run.endedAt) record.endedAt = new Date(run.endedAt).getTime();
    if (run.status === 'running' || run.status === 'waiting_user') this.activeRunId = run.id;
    else if (this.activeRunId === run.id) this.activeRunId = null;
    this.updateRunSummary(record);
  }
}
