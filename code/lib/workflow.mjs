import { selectNotes } from './context-notes.mjs';

const DEFAULT_LIMITS = Object.freeze({
  calls: 24,
  depth: 3,
  parallel: 3,
  timeMs: 120_000,
  softLimitChars: 12_000,
});

const ACTION_FIELDS = {
  delegate: ['tasks'],
  compact: ['ids', 'summary'],
  restore: ['ids'],
  complete: ['result'],
  propose: ['candidate'],
  clarify: ['questions'],
};

const CALL_LIMIT = 'The workflow reached its model call limit.';
const TIME_LIMIT = 'The workflow reached its time limit.';
const MODEL_FAILURE = 'The model request failed. Check the model connection and try again.';
const TIMED_OUT = Symbol('timed out');

function isRecord(value) {
  if (value === null || typeof value !== 'object') return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function hasText(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function hasFields(value, fields) {
  if (!isRecord(value)) return false;
  const keys = Object.keys(value);
  return keys.length === fields.length && keys.every((key) => fields.includes(key));
}

function hasTextItems(value) {
  return Array.isArray(value) && value.length > 0 && Array.from(value).every(hasText);
}

function traceText(value, maxChars = 1_200) {
  const printable = value.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, ' ');
  return printable.length > maxChars ? `${printable.slice(0, maxChars - 1).toWellFormed()}…` : printable;
}

function decisionProblem(decision, depth) {
  const keys = isRecord(decision) ? Object.keys(decision) : [];
  if (!keys.includes('action') || !keys.includes('reason')) {
    return 'Return one JSON decision object with an action and a public reason.';
  }
  const { action, reason } = decision;
  if (typeof action !== 'string' || !Object.hasOwn(ACTION_FIELDS, action)) {
    return 'Use a supported action: delegate, compact, restore, complete, propose, or clarify.';
  }
  if (!hasText(reason)) return 'Give a short public reason for the decision.';
  if (depth === 0 && action === 'complete') {
    return 'The complete action is for specialists. Use propose or clarify to finish the coordinator.';
  }
  if (depth > 0 && (action === 'propose' || action === 'clarify')) {
    return 'Only the coordinator can propose or clarify. Use complete to return your analysis.';
  }
  const fields = ['action', 'reason', ...ACTION_FIELDS[action]];
  if (keys.some((field) => !fields.includes(field))) {
    return `The ${action} decision accepts only these fields: ${fields.join(', ')}.`;
  }
  return undefined;
}

function candidateViolations(candidate, prompt) {
  if (!hasFields(candidate, ['title', 'requirements'])) {
    return ['candidate must contain exactly title and requirements.'];
  }
  const violations = [];
  if (!hasText(candidate.title)) violations.push('candidate.title must be nonempty text.');
  if (!Array.isArray(candidate.requirements) || candidate.requirements.length === 0) {
    return [...violations, 'candidate.requirements must be a nonempty array.'];
  }

  const seenIds = new Set();
  const scenarioFields = ['given', 'when', 'then'];
  for (const [index, requirement] of candidate.requirements.entries()) {
    if (violations.length >= 8) break;
    const path = `candidate.requirements[${index}]`;
    if (!hasFields(requirement, ['id', 'rule', 'quote', 'scenario'])) {
      violations.push(`${path} must contain exactly id, rule, quote, and scenario.`);
      continue;
    }
    if (!hasText(requirement.id) || seenIds.has(requirement.id.trim())) {
      violations.push(`${path}.id must be nonempty and unique.`);
    } else {
      seenIds.add(requirement.id.trim());
    }
    if (!hasText(requirement.rule)) violations.push(`${path}.rule must be nonempty text.`);
    if (!hasText(requirement.quote) || !prompt.includes(requirement.quote)) {
      violations.push(`${path}.quote must be a nonempty, verbatim excerpt from the prompt.`);
    }
    if (!hasFields(requirement.scenario, scenarioFields)) {
      violations.push(`${path}.scenario must contain exactly given, when, and then.`);
      continue;
    }
    for (const field of scenarioFields) {
      if (!hasText(requirement.scenario[field])) violations.push(`${path}.scenario.${field} must be nonempty text.`);
    }
  }
  return violations.slice(0, 8);
}

function blocked(message) {
  return { status: 'blocked', message };
}

export async function runWorkflow({ prompt, decide, emit = () => {}, limits = {} }) {
  if (!hasText(prompt)) throw new TypeError('prompt must be nonempty text.');
  if (typeof decide !== 'function' || typeof emit !== 'function') {
    throw new TypeError('decide and emit must be functions.');
  }
  if (!isRecord(limits)) throw new TypeError('limits must be an object.');
  for (const [key, value] of Object.entries(limits)) {
    if (!Object.hasOwn(DEFAULT_LIMITS, key) || !Number.isSafeInteger(value) || value < 1) {
      throw new TypeError(`limits.${key} must be a supported positive integer limit.`);
    }
  }
  const settings = { ...DEFAULT_LIMITS, ...limits };
  const { calls, depth, parallel, timeMs, softLimitChars } = settings;
  const controller = new AbortController();
  const deadline = performance.now() + timeMs;
  const timeout = Promise.withResolvers();
  const waiting = [];
  let timer;
  let agentNumber = 0;
  let noteNumber = 0;
  let callNumber = 0;
  let activeCalls = 0;

  function timeExpired() {
    if (performance.now() < deadline) return false;
    if (!controller.signal.aborted) {
      controller.abort();
      timeout.resolve(TIMED_OUT);
    }
    return true;
  }

  function scheduleDeadline() {
    if (timeExpired()) return;
    const delay = Math.min(2_147_483_647, Math.ceil(deadline - performance.now()));
    timer = setTimeout(scheduleDeadline, delay);
  }

  function event(agent, type, data) {
    emit({ type, agentId: agent.id, parentId: agent.parentId, role: agent.role, depth: agent.depth, data });
  }

  async function callModel(agent, makePacket) {
    if (timeExpired()) return { final: blocked(TIME_LIMIT) };
    if (callNumber >= calls) return { final: blocked(CALL_LIMIT) };

    // Reserve a call before queuing. Release the concurrency slot before a decision can delegate.
    const call = ++callNumber;
    if (activeCalls < parallel) activeCalls++;
    else await new Promise((resolve) => waiting.push(resolve));

    try {
      if (timeExpired()) return { final: blocked(TIME_LIMIT) };
      const packet = makePacket();
      if (timeExpired()) return { final: blocked(TIME_LIMIT) };
      event(agent, 'model.started', { call, status: 'running' });

      let decision;
      let requestFailed = false;
      try {
        decision = await Promise.race([timeout.promise, decide(packet, { signal: controller.signal })]);
      } catch {
        requestFailed = true;
      }
      if (decision === TIMED_OUT || timeExpired()) {
        event(agent, 'model.finished', { call, status: 'timed_out' });
        return { final: blocked(TIME_LIMIT) };
      }
      if (requestFailed) {
        event(agent, 'model.finished', { call, status: 'failed' });
        return { final: { status: 'failed', message: MODEL_FAILURE } };
      }
      event(agent, 'model.finished', { call, status: 'ok' });
      return { decision };
    } finally {
      const next = waiting.shift();
      if (next) next();
      else activeCalls--;
    }
  }

  function textSize(notes) {
    let chars = prompt.length;
    for (const note of notes.values()) if (!note.archived) chars += note.text.length;
    return chars;
  }

  function addNote(notes, role, text) {
    const id = `note-${++noteNumber}`;
    notes.set(id, { id, role, text, archived: false });
    return id;
  }

  function compact(agent, notes, selected, summary, trigger) {
    const beforeChars = textSize(notes);
    for (const note of selected) note.archived = true;
    const summaryId = summary ? addNote(notes, 'summary', summary) : undefined;
    event(agent, 'context.compacted', {
      ids: selected.map(({ id }) => id), summary: traceText(summary), beforeChars,
      afterChars: textSize(notes), trigger, ...(summaryId ? { summaryId } : {}),
    });
  }

  function fitContext(agent, notes, visibleOnce) {
    let active = textSize(notes);
    if (active <= softLimitChars) return;
    const target = prompt.length + Math.max(0, Math.floor((softLimitChars - prompt.length) * 0.75));
    const previewRoom = Math.min(240, Math.floor((target - prompt.length) / 4));
    const selected = [];
    for (const note of notes.values()) {
      if (active <= target - previewRoom) break;
      if (note.archived || visibleOnce?.has(note.id)) continue;
      selected.push(note);
      active -= note.text.length;
    }
    if (selected.length === 0) return;

    const previewLength = Math.min(previewRoom, target - active);
    const source = selected.find(({ role }) => role !== 'summary');
    const summary = previewLength > 0 && source ? traceText(source.text, previewLength).trim() : '';
    compact(agent, notes, selected, summary, 'budget');
  }

  function packetFor(agent, notes, feedback, visibleOnce) {
    fitContext(agent, notes, visibleOnce);
    const visible = [];
    const archived = [];
    for (const { id, role, text, archived: hidden } of notes.values()) {
      if (hidden) archived.push({ id, role, chars: text.length });
      else visible.push({ id, role, text });
    }
    return {
      agent: { ...agent },
      prompt,
      notes: visible,
      archived,
      budget: {
        remainingCalls: calls - callNumber,
        depthRemaining: depth - agent.depth,
        maxParallel: parallel,
        activeChars: textSize(notes),
        softLimitChars,
      },
      ...(feedback ? { feedback } : {}),
    };
  }

  async function resolveAgent(agent, handoff) {
    const notes = new Map(handoff.map((note) => [note.id, { ...note }]));
    let feedback;
    let visibleOnce = notes.size ? new Set(notes.keys()) : undefined;
    for (;;) {
      const { decision, final } = await callModel(agent, () => packetFor(agent, notes, feedback, visibleOnce));
      visibleOnce = undefined;
      if (final) {
        if (final.message === CALL_LIMIT && feedback) return blocked(traceText(`${CALL_LIMIT} ${feedback}`));
        return final;
      }
      feedback = decisionProblem(decision, agent.depth);
      if (feedback) continue;

      event(agent, 'decision.made', { action: decision.action, reason: traceText(decision.reason, 300) });
      switch (decision.action) {
        case 'delegate': {
          const { tasks } = decision;
          if (agent.depth >= depth) {
            feedback = 'Delegation would exceed the depth limit. Finish this agent using the available context.';
            break;
          }
          if (!Array.isArray(tasks) || tasks.length === 0 || !Array.from(tasks).every((task) => (
            (hasFields(task, ['role', 'goal']) || hasFields(task, ['role', 'goal', 'noteIds']))
            && hasText(task.role) && task.role.length <= 80 && hasText(task.goal) && task.goal.length <= 1_000
          ))) {
            feedback = 'Provide at least one task using role (up to 80 characters), goal (up to 1000 characters), and optional noteIds.';
            break;
          }
          if (tasks.length > calls - callNumber) {
            feedback = 'There are too few remaining model calls for these tasks. Delegate fewer tasks or work with the available context.';
            break;
          }
          const handoffs = tasks.map((task) => {
            const { noteIds } = task;
            if (!Object.hasOwn(task, 'noteIds') || (Array.isArray(noteIds) && noteIds.length === 0)) return [];
            return selectNotes(notes, noteIds, false);
          });
          const invalid = handoffs.indexOf(undefined);
          if (invalid !== -1) {
            feedback = `Use distinct active note IDs from your notes in tasks[${invalid}].noteIds, or omit noteIds.`;
            break;
          }
          const results = await Promise.all(tasks.map(({ role, goal }, index) => {
            const child = {
              id: `agent-${++agentNumber}`, parentId: agent.id, role, goal, depth: agent.depth + 1,
            };
            const handoff = handoffs[index];
            event(agent, 'agent.delegated', {
              childId: child.id, childRole: role, goal: traceText(goal),
              ...(handoff.length ? { noteIds: handoff.map(({ id }) => id) } : {}),
            });
            return startAgent(child, handoff);
          }));
          if (timeExpired()) return blocked(TIME_LIMIT);
          const unfinished = results.find(({ status }) => status !== 'completed');
          if (unfinished) return unfinished;
          for (const [index, result] of results.entries()) addNote(notes, tasks[index].role, result.result);
          break;
        }
        case 'compact': {
          const selected = selectNotes(notes, decision.ids, false);
          if (!selected || !hasText(decision.summary)) {
            feedback = 'Provide distinct active note IDs and a nonempty summary to compact them.';
            break;
          }
          const originalChars = selected.reduce((size, { text }) => size + text.length, 0);
          if (decision.summary.length >= originalChars) {
            feedback = 'The summary must be shorter than the selected notes.';
            break;
          }
          compact(agent, notes, selected, decision.summary, 'model');
          break;
        }
        case 'restore': {
          const selected = selectNotes(notes, decision.ids, true);
          if (!selected) {
            feedback = 'Use distinct archived note IDs visible to this agent.';
            break;
          }
          const beforeChars = textSize(notes);
          for (const note of selected) note.archived = false;
          visibleOnce = new Set(decision.ids);
          event(agent, 'context.restored', { ids: [...visibleOnce], beforeChars, afterChars: textSize(notes) });
          break;
        }
        case 'complete': {
          if (hasText(decision.result)) return { status: 'completed', result: decision.result };
          feedback = 'Return your analysis in a nonempty result string.';
          break;
        }
        case 'propose': {
          const violations = candidateViolations(decision.candidate, prompt);
          if (violations.length === 0) {
            event(agent, 'candidate.validated', { ok: true });
            return { status: 'candidate', candidate: structuredClone(decision.candidate) };
          }
          event(agent, 'candidate.validated', { ok: false, violations: [...violations] });
          feedback = violations.join(' ');
          break;
        }
        case 'clarify': {
          if (hasTextItems(decision.questions)) {
            return { status: 'needs_clarification', questions: [...decision.questions] };
          }
          feedback = 'Return at least one nonempty clarification question.';
          break;
        }
      }
    }
  }

  async function startAgent(agent, handoff = []) {
    event(agent, 'agent.started', { goal: traceText(agent.goal) });
    const outcome = await resolveAgent(agent, handoff);
    const { status, result, message } = outcome;
    event(agent, 'agent.finished', {
      status,
      ...(result ? { result: traceText(result) } : {}),
      ...(message ? { message } : {}),
    });
    return outcome;
  }

  scheduleDeadline();
  try {
    return await startAgent({
      id: `agent-${++agentNumber}`,
      parentId: null,
      role: 'Coordinator',
      goal: '整理 ERP 需求，提出带原文依据和验收场景的候选，或列出待澄清问题。',
      depth: 0,
    });
  } finally {
    clearTimeout(timer);
  }
}
