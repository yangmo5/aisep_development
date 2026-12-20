import {AsyncLocalStorage} from 'node:async_hooks';
import {createParallelSlots} from './parallel-slots.mjs';
import {selectNotes} from '../../../../../../../lib/context-notes.mjs';
import {isWorkflowError, workflowError} from '../contracts.mjs';
import {coordinatorTool, validateCoordinatorToolArguments} from './coordinator-tools.mjs';

const SCHEMA = 'aisep-workflow-orchestration/1';
export const AISEP_STAGES = Object.freeze({
  requirements: Object.freeze({role: 'coordinator', label: 'Requirements Coordinator', active: true}),
  planning: Object.freeze({role: 'planning.coordinator', label: 'Planning Coordinator', active: false}),
  execution: Object.freeze({role: 'execution.coordinator', label: 'Execution Coordinator', active: false}),
});
const DEFAULT_LIMITS = Object.freeze({maxDepth: 8, maxChildTurns: 16, maxParallel: 5,
  softContextChars: 64_000, hardContextChars: 96_000});
const MAX_ACTIVE_NOTES = 64;
const MAX_NOTE_CHARS = 4_000;
const MAX_NATIVE_NOTE_PREVIEW_CHARS = 1_200;
const MAX_BUDGET_PREVIEW_CHARS = 160;
const MAX_RETAINED_IDS = 32;
const MAX_DELEGATE_GOAL_CHARS = 2_000;
const MAX_DELEGATE_LABEL_CHARS = 80;
const TERMINAL_TOOLS = new Set(['submit_verified_candidate', 'emit_clarification', 'report_blocked']);
const INSPECTION_TOOLS = new Set(['read_source_clauses', 'read_spec_details', 'read_verifier_trace']);
const CAPABILITIES = new Map([
  ['coordinator', null],
  ['extractor', new Set(['extract_obligations'])],
  ['knowledge', new Set(['search_knowledge'])],
  ['domain.schema', new Set(['design_domain_schema'])],
  ['domain.unit', new Set(['model_behavior_units'])],
  ['property.unit', new Set(['synthesize_properties', 'synthesize_property_units'])],
  ['semantic.auditor', new Set(['audit_semantic_grounding'])],
]);
const RECOVERABLE_CHILD_FAILURES = new Set(['WORKFLOW_ORCHESTRATION_INCOMPLETE', 'WORKFLOW_COORDINATOR_INCOMPLETE',
  'WORKFLOW_CALL_BUDGET_EXCEEDED', 'WORKFLOW_TOOL_CALLS_INVALID', 'WORKFLOW_VALIDATION_REJECTED',
  'WORKFLOW_RESPONSE_BUDGET_EXCEEDED', 'WORKFLOW_RESPONSE_TRUNCATED', 'WORKFLOW_PACKET_BUDGET_EXCEEDED',
  'WORKFLOW_REQUEST_BUDGET_EXCEEDED']);
const CONTEXT_EVENTS = new Set(['model.started', 'context.note_added', 'context.compacted', 'context.restored']);
const text = {type: 'string', minLength: 1, maxLength: MAX_NOTE_CHARS};
const noteIds = {type: 'array', minItems: 1, maxItems: 16, uniqueItems: true,
  items: {type: 'string', pattern: '^note-[1-9][0-9]*$', maxLength: 20}};
const anchorDetails = {type: 'array', items: {type: 'string', maxLength: 300}, maxItems: 12};
const summaryAnchors = {type: 'object', properties: {
  conclusions: anchorDetails,
  retainedIds: {type: 'array', items: {type: 'string', maxLength: 128}, maxItems: MAX_RETAINED_IDS},
  openIssues: anchorDetails,
}, additionalProperties: false};
const TOOL_DEFINITIONS = [
  coordinatorTool('delegate', 'Assign a bounded task to a registered role. The agent sees the current native state and only the active noteIds you select.',
    {role: {...text, enum: [...CAPABILITIES.keys()]}, goal: {...text, maxLength: MAX_DELEGATE_GOAL_CHARS}, noteIds: {...noteIds, minItems: 0},
      label: {...text, maxLength: MAX_DELEGATE_LABEL_CHARS}}, ['role', 'goal']),
  coordinatorTool('record_note', 'Keep a working note in your own context for later turns or delegation.', {text}, ['text']),
  coordinatorTool('compact_context', 'Archive IDs from orchestration.compactableNoteIds. The summary text and summary with serialized anchors must each be shorter than the corresponding selected content.',
    {ids: noteIds, summary: text, anchors: summaryAnchors}, ['ids', 'summary']),
  coordinatorTool('restore_context', 'Restore archived working notes verbatim, or show the exact saved native result for a native note ID on your next turn.', {ids: noteIds}, ['ids']),
  coordinatorTool('complete_delegation', 'Return a concise result to your caller after performing the assigned work.', {result: text}, ['result']),
];

export const ORCHESTRATION_GUIDANCE = `Follow orchestration.complexity.recommendedTier.
Tier 1 (tier1-minimal): Use native tools directly without delegate calls. Repair a single failed unit through its assigned tool.
Tier 2 (tier2-parallel-specialists): Preserve unchanged units. Batch independent ready units or delegate specialist goals together. Wait for prerequisites.
Tier 3 (tier3-multi-domain-tree): Delegate independent domains together with labels such as Procurement, Inventory or AP Reconciliation. Each domain coordinator may route its own specialists. Avoid overlapping assignments.
Escalate after extraction reveals cross-domain work, repeated repairs or elevated context pressure. Compact completed phase notes with anchors. Limit delegates to orchestration.delegateRoles and share the budget. A child receives current state and only its selected notes.
Use record_note for working decisions. Large native results leave a noteId. Use the state board and note summary for routing, and call restore_context on that ID when exact details are needed before verification or audit. The exact nativeResult appears in orchestration.notes for one turn with restoredNativeOriginal set to true. When orchestration.context.pressureLevel is elevated or critical, fold completed phase notes with compact_context using only the current orchestration.compactableNoteIds. When calling compact_context, keep summary below the sum of selected notes' textChars and summary plus serialized anchors below the sum of their chars. Preserve key facts in anchors.conclusions, native IDs in anchors.retainedIds, and pending work in anchors.openIssues. Pass concise handoff notes to delegates. Business facts and permissions come from native source and artifact state. Only Requirements Coordinator can submit, emit clarification or report a stage blocker.`;

const hasText = value => typeof value === 'string' && value.trim().length > 0;
const rejection = (message, code = 'WORKFLOW_TOOL_ARGUMENTS_INVALID') => ({ok: false, error: {code, message}});
const serializedChars = value => typeof value === 'string' ? value.length : (JSON.stringify(value)?.length ?? 0);
const noteChars = note => note.text.length + (note.anchors ? serializedChars(note.anchors) : 0);
const noteTotal = notes => notes.reduce((size, note) => size + noteChars(note), 0);
const activeNotes = agent => [...agent.notes.values()].filter(note => !note.archived);
const activeChars = agent => noteTotal(activeNotes(agent));

function delegateArguments(args, schema) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return {error: 'delegate requires an argument object.'};
  const unknown = Object.keys(args).find(field => !Object.hasOwn(schema.properties, field));
  if (unknown !== undefined) return {error: `Unknown delegate argument ${JSON.stringify(unknown)}.`};
  const {role} = args;
  const goal = typeof args.goal === 'string' ? args.goal.trim() : args.goal;
  const label = typeof args.label === 'string' ? args.label.trim() : args.label;
  if (!CAPABILITIES.has(role)) return {error: 'delegate.role must be a registered role.'};
  if (!hasText(goal) || goal.length > MAX_DELEGATE_GOAL_CHARS) {
    return {error: `delegate.goal must contain 1 to ${MAX_DELEGATE_GOAL_CHARS} characters.`};
  }
  if (args.label !== undefined && (!hasText(label) || label.length > MAX_DELEGATE_LABEL_CHARS)) {
    return {error: `delegate.label must contain 1 to ${MAX_DELEGATE_LABEL_CHARS} characters when supplied.`};
  }
  const ids = Array.isArray(args.noteIds) ? [...new Set(args.noteIds.map(id => typeof id === 'string' ? id.trim() : id))] : args.noteIds;
  if (args.noteIds !== undefined) {
    try { validateCoordinatorToolArguments({noteIds: ids}, {...schema, required: []}); }
    catch { return {error: 'delegate.noteIds must be an array of up to 16 valid note IDs.'}; }
  }
  return {args: {...args, goal, ...(label === undefined ? {} : {label}), ...(ids === undefined ? {} : {noteIds: ids})}};
}

function extractionTarget(toolCall) {
  if (toolCall?.name !== 'extract_obligations') return undefined;
  const {clauseIds} = JSON.parse(toolCall.arguments);
  if (clauseIds.length < 2) return clauseIds[0];
  return `${clauseIds[0]} to ${clauseIds.at(-1)} (${clauseIds.length} clauses)`;
}

/** Count the content of prepared messages, or the context sections before message assembly. */
export function estimateContextChars(context) {
  if (Array.isArray(context)) return serializedChars(context);
  const {system, dynamic, recent, turnIndex, instruction} = context;
  return serializedChars(system) + serializedChars(dynamic) + serializedChars(instruction)
    + (recent?.length ? serializedChars(recent) : 0) + (turnIndex?.length ? serializedChars(turnIndex) : 0);
}

export function resolveOrchestrationLimits(limits = {}) {
  if (limits === null || typeof limits !== 'object' || Array.isArray(limits)
    || Object.keys(limits).some(key => !Object.hasOwn(DEFAULT_LIMITS, key))) {
    throw workflowError('WORKFLOW_LIMITS_INVALID', 'Use explicit delegation and context limits.');
  }
  const resolved = {...DEFAULT_LIMITS, ...limits};
  const {maxDepth, maxChildTurns, maxParallel, softContextChars, hardContextChars} = resolved;
  const inRange = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;
  if (!inRange(maxDepth, 0, 12) || !inRange(maxChildTurns, 1, 32) || !inRange(maxParallel, 1, 10)
    || !inRange(softContextChars, 1_000, 400_000) || !inRange(hardContextChars, 2_000, 600_000)
    || hardContextChars < softContextChars) {
    throw workflowError('WORKFLOW_LIMITS_INVALID', 'Use delegation and context limits within their allowed ranges.');
  }
  return resolved;
}

export function orchestrationContextLimitsFromEnv(env) {
  const limits = {};
  for (const [key, name] of Object.entries({
    softContextChars: 'AISEP_ORCHESTRATION_SOFT_CONTEXT_CHARS',
    hardContextChars: 'AISEP_ORCHESTRATION_HARD_CONTEXT_CHARS',
  })) {
    if (env[name] !== undefined) limits[key] = /^\d+$/.test(env[name]) ? Number(env[name]) : NaN;
  }
  return resolveOrchestrationLimits(limits);
}

export function createWorkflowOrchestration({store, goal, nativeTools = [], limits, stage, dispatchTier, isGlobalFailure = () => false}) {
  const definition = Object.hasOwn(AISEP_STAGES, stage) ? AISEP_STAGES[stage] : null;
  if (stage !== undefined && !definition?.active) {
    throw workflowError('WORKFLOW_STAGE_UNAVAILABLE', 'The requested AISEP stage is unavailable.');
  }
  const {maxDepth, maxChildTurns, maxParallel, softContextChars, hardContextChars} = resolveOrchestrationLimits(limits);
  const maxActiveNoteChars = Math.max(MAX_NOTE_CHARS, Math.floor(softContextChars / 2));
  const dispatchScope = new AsyncLocalStorage();
  const parallelScope = new AsyncLocalStorage();
  const contextTotals = new WeakMap();
  const {acquire: acquireParallelSlot, release: releaseParallelSlot} = createParallelSlots(maxParallel);
  const events = [];
  let agentNumber = definition ? -1 : 0, noteNumber = 0;
  const createAgent = (parent, role, objective, kind, handoff = [], label = null) => ({
    id: `agent-${++agentNumber}`, parentId: parent?.id ?? null, role, kind, label: label ?? role,
    depth: parent ? parent.depth + 1 : 0, goal: objective,
    notes: new Map(handoff.map(note => [note.id, {...note}])), visibleOnce: new Set(handoff.map(note => note.id)),
    exactNativeNotes: new Map(), result: null,
  });
  const platformRoot = definition
    ? createAgent(null, 'aisep.coordinator', 'Route the project stage and retain its outcome.', 'coordinator', [], 'AISEP Coordinator') : null;
  const root = createAgent(platformRoot, definition?.role ?? 'coordinator', goal, 'coordinator', [], definition?.label);
  const relativeDepth = agent => agent.depth - root.depth;
  let stageStarted = false, stageFinished = false;
  const activeCalls = new Map();
  const roleAvailable = role => role === 'coordinator' || nativeTools.some(tool => CAPABILITIES.get(role)?.has(tool.function.name));
  const delegateRoles = agent => agent.kind === 'coordinator' && agent.role === 'coordinator' && relativeDepth(agent) < maxDepth
    ? [...CAPABILITIES.keys()].filter(roleAvailable) : [];

  async function withParallelSlot(fn) {
    const {delegationNotes} = parallelScope.getStore() ?? {};
    await acquireParallelSlot();
    try { return await parallelScope.run({holdingSlot: true, delegationNotes}, fn); }
    finally { releaseParallelSlot(); }
  }
  async function withoutParallelSlot(fn) {
    const {holdingSlot} = parallelScope.getStore() ?? {};
    // A waiting parent leaves one slot for its children, even when the limit is one.
    if (holdingSlot) releaseParallelSlot();
    const delegationNotes = new Map();
    try { return await parallelScope.run({holdingSlot: false, delegationNotes}, fn); }
    finally {
      try {
        for (const [agent, noteIds] of delegationNotes) finishDelegationNotes(agent, noteIds);
      } finally {
        if (holdingSlot) await acquireParallelSlot();
      }
    }
  }
  const utilization = totalChars => Math.min(100, Math.round((totalChars / softContextChars) * 100));
  function context(agent, totalChars) {
    contextTotals.set(agent, totalChars);
    const utilizationPct = utilization(totalChars);
    const pressureLevel = totalChars >= hardContextChars ? 'critical' : utilizationPct >= 65 ? 'elevated' : 'normal';
    const recommendedAction = pressureLevel === 'critical' ? 'compact_now'
      : pressureLevel === 'elevated' ? 'compact_at_phase_boundary' : 'none';
    return {totalChars, activeNoteChars: activeChars(agent), softLimitChars: softContextChars, hardLimitChars: hardContextChars,
      utilizationPct, pressureLevel, recommendedAction};
  }
  function needsCompactBoard(agent, totalChars = contextTotals.get(agent)) {
    return totalChars >= softContextChars;
  }
  function event(agent, type, details = {}) {
    if (agent === root && type === 'agent.started') {
      stageStarted = true;
      dispatchTier = details.dispatchTier ?? dispatchTier;
      if (platformRoot) {
        event(platformRoot, 'agent.started', {goal: platformRoot.goal});
        event(platformRoot, 'agent.delegated', {dispatch: 'stage', stage, childId: root.id,
          childRole: root.role, childLabel: root.label, goal: root.goal});
      }
    }
    const {id: agentId, parentId, role, depth, kind, label} = agent;
    const contextChars = contextTotals.get(agent);
    const telemetry = CONTEXT_EVENTS.has(type) && contextChars !== undefined
      ? {contextChars, softLimitChars: softContextChars, hardLimitChars: hardContextChars, utilizationPct: utilization(contextChars)} : {};
    const tier = agent === root && type === 'agent.started' && dispatchTier ? {dispatchTier} : {};
    events.push({seq: events.length + 1, time: new Date().toISOString(), type, agentId, parentId, role, depth, kind,
      ...(label && label !== role ? {label} : {}), ...telemetry, ...tier, ...details});
    if (agent === root && type === 'agent.finished') {
      stageFinished = true;
      if (platformRoot) event(platformRoot, 'agent.finished', details);
    }
  }
  function setDispatchTier(value) {
    if (dispatchTier === value) return;
    dispatchTier = value;
    if (stageStarted && !stageFinished) event(root, 'orchestration.tier_evaluated', {dispatchTier});
  }
  function nativeAllowed(agent, name) {
    if (agent === root) return true;
    if (TERMINAL_TOOLS.has(name)) return false;
    return CAPABILITIES.get(agent.role) === null || INSPECTION_TOOLS.has(name) || CAPABILITIES.get(agent.role).has(name);
  }
  function tools(agent) {
    if (agent === platformRoot) return [];
    const extras = TOOL_DEFINITIONS.filter(({function: {name}}) => name === 'delegate' ? delegateRoles(agent).length > 0
      : name !== 'complete_delegation' || agent !== root);
    return [...nativeTools.filter(({function: {name}}) => nativeAllowed(agent, name)), ...extras];
  }
  function projection(agent, {archiveIds, appendedNote, budgetSummary = agent.budgetSummary} = {}) {
    const {id, role, goal, label} = agent;
    const parentId = agent === root ? null : agent.parentId;
    const depth = relativeDepth(agent);
    const notes = [], archived = [], compactableNoteIds = [];
    const source = [...agent.notes.values()];
    if (appendedNote) source.push(appendedNote);
    let activeNoteChars = 0;
    for (const note of source) {
      const {id, role, text, anchors, nativeTool} = note;
      const exact = agent.exactNativeNotes.get(id);
      const active = !note.archived && !archiveIds?.has(id);
      const chars = active ? noteChars(note) : 0;
      if (active) {
        activeNoteChars += chars;
        compactableNoteIds.push(id);
      }
      const provenance = nativeTool ? {nativeTool} : {};
      if (!active && exact === undefined) archived.push({id, role, chars: text.length, ...provenance});
      else {
        const content = exact === undefined ? {text} : {nativeResult: exact, restoredNativeOriginal: true, archived: !active};
        notes.push({id, role, ...provenance, ...content, ...(active ? {textChars: text.length, chars} : {}),
          ...(anchors ? {anchors} : {})});
      }
    }
    return {agent: {id, parentId, role, depth, goal, ...(label !== role ? {label} : {})}, notes, archived, compactableNoteIds,
      delegateRoles: delegateRoles(agent), maxDepth, maxChildTurns, maxActiveNoteChars, activeNoteChars,
      ...(budgetSummary ? {budgetSummary} : {})};
  }
  const projectedMessageSize = state => estimateContextChars([{role: 'system', content: JSON.stringify(state)}]);
  const projectionSize = agent => projectedMessageSize(projection(agent));
  const measuredProjectionSize = agent => contextTotals.has(agent) ? projectionSize(agent) : null;
  function updateNoteTelemetry(agent, before) {
    if (before !== null) contextTotals.set(agent, Math.max(0, contextTotals.get(agent) + projectionSize(agent) - before));
  }
  function nextNote(role, value, anchors) {
    return {id: `note-${noteNumber + 1}`, role, text: value, ...(anchors ? {anchors} : {})};
  }
  function persistNote(agent, note, selected = [], nativeResult) {
    const before = measuredProjectionSize(agent);
    const record = {schema: 'aisep-workflow-orchestration-note/1', ...note, ...(nativeResult === undefined ? {} : {nativeResult})};
    const hash = store.putContent(record);
    noteNumber++;
    for (const archived of selected) archived.archived = true;
    agent.notes.set(note.id, {...note, hash, archived: false});
    updateNoteTelemetry(agent, before);
    event(agent, 'context.note_added', {noteId: note.id, noteHash: hash, chars: note.text.length,
      ...(note.nativeTool ? {nativeTool: note.nativeTool, retainedIds: note.anchors?.retainedIds ?? []} : {})});
    return note.id;
  }
  function addNote(agent, role, value, {anchors, selected = []} = {}) {
    const note = nextNote(role, value, anchors);
    const active = activeNotes(agent);
    if (active.length + 1 - selected.length > MAX_ACTIVE_NOTES
      || noteTotal(active) + noteChars(note) - noteTotal(selected) > maxActiveNoteChars) return null;
    return persistNote(agent, note, selected);
  }
  function compact(agent, selected, {summary, anchors}, trigger, {inline = false, showPreview = true} = {}) {
    const beforeChars = activeChars(agent);
    const beforeContextChars = contextTotals.get(agent);
    const summaryId = inline ? null : addNote(agent, 'summary', summary, {anchors, selected});
    if (!summaryId) {
      if (!inline) return null;
      const before = measuredProjectionSize(agent);
      for (const note of selected) note.archived = true;
      if (showPreview) agent.budgetSummary = {summary, anchors};
      updateNoteTelemetry(agent, before);
    }
    event(agent, 'context.compacted', {ids: selected.map(note => note.id), ...(summaryId ? {summaryId} : {}),
      ...(inline ? {summaryRetained: showPreview} : {}),
      ...(beforeContextChars !== undefined ? {beforeContextChars} : {}),
      summary, ...(anchors ? {anchors} : {}), beforeChars, afterChars: activeChars(agent), trigger});
    return {ok: true, ...(summaryId ? {summaryId} : {})};
  }
  function summarizeArchivedNotes(selected) {
    const archiveIds = new Set(selected.map(note => note.id));
    const previousIds = selected.flatMap(note => note.anchors?.retainedIds ?? []);
    const retainedIds = [...new Set([selected[0].id, ...previousIds, ...archiveIds])].slice(0, MAX_RETAINED_IDS);
    const preview = selected[0].text.slice(0, MAX_BUDGET_PREVIEW_CHARS).trim();
    return {archiveIds, summary: preview || 'Archived working notes.', anchors: {retainedIds}};
  }
  function finishDelegationNotes(agent, noteIds) {
    const active = activeNotes(agent);
    let count = active.length, chars = noteTotal(active);
    const selected = [];
    for (const note of active) {
      if (count <= MAX_ACTIVE_NOTES && chars <= maxActiveNoteChars) break;
      if (agent.visibleOnce.has(note.id)) continue;
      selected.push(note);
      count--;
      chars -= noteChars(note);
    }
    if (selected.length) {
      const {archiveIds, summary, anchors} = summarizeArchivedNotes(selected);
      const withPreview = projection(agent, {archiveIds, budgetSummary: {summary, anchors}});
      // The trace retains the preview even when showing it would increase model context.
      const showPreview = projectedMessageSize(withPreview) < projectionSize(agent);
      compact(agent, selected, {summary, anchors}, 'budget', {inline: true, showPreview});
    }
    for (const id of noteIds) {
      if (!agent.notes.get(id).archived) agent.visibleOnce.add(id);
    }
  }
  function recordDelegationNote(agent, role, result) {
    const noteId = persistNote(agent, nextNote(role, result));
    const {delegationNotes} = parallelScope.getStore() ?? {};
    if (delegationNotes) {
      // Queued siblings still need the original active notes specified in the same turn.
      if (!delegationNotes.has(agent)) delegationNotes.set(agent, []);
      delegationNotes.get(agent).push(noteId);
    } else finishDelegationNotes(agent, [noteId]);
    return noteId;
  }
  function recordNativeNote(agent, nativeTool, nativeResult, {retainedIds = [], showOriginal = false} = {}) {
    const boundedIds = [...new Set(retainedIds)].slice(0, MAX_RETAINED_IDS);
    const anchors = boundedIds.length ? {retainedIds: boundedIds} : undefined;
    const summary = JSON.stringify(nativeResult).slice(0, MAX_NATIVE_NOTE_PREVIEW_CHARS).replace(/[\uD800-\uDBFF]$/u, '');
    const note = {...nextNote('native', `${nativeTool}: ${summary}...`, anchors), nativeTool};
    if (showOriginal) note.showOriginal = true;
    const noteId = persistNote(agent, note, [], nativeResult);
    finishDelegationNotes(agent, []);
    return {ok: true, noteId, summaryPreview: `${nativeTool} saved as ${noteId}.`};
  }
  function autoCompactIfNeeded(agent, totalChars) {
    context(agent, totalChars);
    const beforeChars = activeChars(agent);
    const activePressure = beforeChars > maxActiveNoteChars * 0.9;
    if (totalChars < hardContextChars && !activePressure) return false;
    const activeTarget = activePressure ? Math.floor(maxActiveNoteChars * 0.75) : beforeChars;
    const targetSavings = Math.max(1, totalChars - Math.floor(hardContextChars * 0.9));
    const before = projectionSize(agent);
    const selected = [];
    const canAddSummaryNote = activeNotes(agent).length < MAX_ACTIVE_NOTES;
    let best;
    for (const note of agent.notes.values()) {
      if (note.archived || agent.visibleOnce.has(note.id)) continue;
      selected.push(note);
      const {archiveIds, summary, anchors} = summarizeArchivedNotes(selected);
      const proposed = projection(agent, {archiveIds, ...(canAddSummaryNote ? {appendedNote: nextNote('summary', summary, anchors)}
        : {budgetSummary: {summary, anchors}})});
      const savings = before - projectedMessageSize(proposed);
      if (savings <= 0 || proposed.activeNoteChars >= beforeChars) continue;
      if (!best || savings > best.savings) best = {selected: [...selected], summary, anchors, savings};
      if (savings >= targetSavings && proposed.activeNoteChars <= activeTarget) break;
    }
    return best ? compact(agent, best.selected, best, 'budget', {inline: !canAddSummaryNote}) !== null : false;
  }
  function clearVisibleOnce(agent) {
    agent.visibleOnce.clear();
    agent.exactNativeNotes.clear();
  }
  async function apply(agent, name, args, runChild) {
    if (agent === platformRoot || (name === 'complete_delegation' && agent === root)) {
      return rejection('This tool is unavailable to the caller.');
    }
    const schema = TOOL_DEFINITIONS.find(tool => tool.function.name === name)?.function.parameters;
    if (name === 'delegate') {
      const normalized = delegateArguments(args, schema);
      if (normalized.error) return rejection(normalized.error);
      args = normalized.args;
    }
    try { validateCoordinatorToolArguments(args, schema); }
    catch (error) { return rejection(error.message, error.code); }
    switch (name) {
      case 'record_note': {
        if (!hasText(args.text)) return rejection('A working note must contain text.');
        const noteId = addNote(agent, agent.role, args.text);
        return noteId ? {ok: true, noteId} : rejection('The active note allowance is full. Compact active notes before recording more.');
      }
      case 'compact_context': {
        const selected = selectNotes(agent.notes, args.ids, false);
        if (!selected) {
          const compactableNoteIds = activeNotes(agent).map(note => note.id);
          const invalidIds = args.ids.filter(id => !compactableNoteIds.includes(id));
          return {...rejection(`Select IDs from orchestration.compactableNoteIds. Archived or unavailable IDs were ${invalidIds.join(', ')}.`),
            compactableNoteIds};
        }
        if (!hasText(args.summary)) return rejection('Supply a nonempty summary.');
        const summaryChars = args.summary.length;
        const selectedTextChars = selected.reduce((size, note) => size + note.text.length, 0);
        if (summaryChars >= selectedTextChars) {
          return rejection(`The summary (${summaryChars} characters) must be shorter than the selected text (${selectedTextChars} characters). `
            + `Use at most ${selectedTextChars - 1} characters.`);
        }
        const anchors = args.anchors === undefined ? undefined : structuredClone(args.anchors);
        const proposedChars = noteChars({text: args.summary, anchors});
        const selectedTotalChars = noteTotal(selected);
        if (proposedChars >= selectedTotalChars) {
          return rejection(`The summary and serialized anchors (${proposedChars} characters) must be shorter than the selected notes (${selectedTotalChars} characters). `
            + `Use at most ${selectedTotalChars - 1} characters combined.`);
        }
        return compact(agent, selected, {summary: args.summary, anchors}, 'model') ?? rejection('The summary does not fit the active note allowance.');
      }
      case 'restore_context': {
        const selected = args.ids.map(id => agent.notes.get(id));
        if (selected.some(note => !note || (!note.archived && !note.nativeTool))) {
          return rejection('Select archived working notes or native note IDs belonging to this agent.');
        }
        const working = selected.filter(note => !note.nativeTool);
        const active = activeNotes(agent);
        const beforeChars = noteTotal(active);
        if (working.length && (active.length + working.length > MAX_ACTIVE_NOTES || noteTotal(working) + beforeChars > maxActiveNoteChars)) {
          return rejection('Compact other active notes to make room for exact restoration.');
        }
        const native = selected.filter(note => note.nativeTool).map(note => [note.id, store.readContent(note.hash).nativeResult]);
        const before = measuredProjectionSize(agent);
        for (const [id, result] of native) agent.exactNativeNotes.set(id, result);
        for (const note of selected) {
          if (!note.nativeTool) note.archived = false;
          agent.visibleOnce.add(note.id);
        }
        updateNoteTelemetry(agent, before);
        event(agent, 'context.restored', {ids: args.ids, beforeChars, afterChars: activeChars(agent)});
        return {ok: true, ids: args.ids};
      }
      case 'delegate': {
        if (!delegateRoles(agent).includes(args.role)) {
          return rejection('delegate.role must be available to this caller in the current stage.');
        }
        const selected = args.noteIds?.length ? selectNotes(agent.notes, args.noteIds, false) : [];
        if (!selected) return rejection('delegate.noteIds must refer to active notes belonging to the caller.');
        const child = createAgent(agent, args.role, args.goal, 'coordinator', selected, args.label);
        event(agent, 'agent.delegated', {childId: child.id, childRole: child.role, childLabel: child.label, goal: child.goal,
          noteIds: selected.map(note => note.id), noteHashes: selected.map(note => note.hash)});
        event(child, 'agent.started', {goal: child.goal});
        try {
          await runChild(child);
          if (!hasText(child.result)) throw workflowError('WORKFLOW_ORCHESTRATION_INCOMPLETE', 'The delegate did not return a result.');
        } catch (error) {
          event(child, 'agent.finished', {status: 'failed', errorCode: error?.code ?? 'WORKFLOW_OPERATION_FAILED'});
          if (isWorkflowError(error) && RECOVERABLE_CHILD_FAILURES.has(error.code) && !isGlobalFailure(error)) {
            return rejection(error.message, error.code);
          }
          throw error;
        }
        event(child, 'agent.finished', {status: 'completed', result: child.result});
        const noteId = recordDelegationNote(agent, child.role, child.result);
        return {ok: true, childId: child.id, result: child.result, noteId};
      }
      case 'complete_delegation': {
        if (!hasText(args.result)) return rejection('Return a nonempty result to your caller.');
        agent.result = args.result;
        return {ok: true};
      }
    }
    throw workflowError('WORKFLOW_TOOL_UNKNOWN', 'The orchestration tool is unavailable.');
  }
  const domainCoordinators = new Map();
  function domainCoordinator(label) {
    if (domainCoordinators.has(label)) return domainCoordinators.get(label);
    const goal = `Coordinate scoped structural work for ${label}.`;
    const child = createAgent(root, 'coordinator', goal, 'coordinator', [], label);
    event(root, 'agent.delegated', {childId: child.id, childRole: child.role, childLabel: label, goal});
    event(child, 'agent.started', {goal});
    domainCoordinators.set(label, child);
    return child;
  }
  function finishDomainCoordinators(details) {
    for (const child of domainCoordinators.values()) event(child, 'agent.finished', details);
  }
  function observeModel(agent, toolCall = null) {
    return ({phase, call, role, status, errorCode, inputHash, targetLabel}) => {
      if (phase === 'started') {
        const performer = role === 'coordinator' ? agent
          : createAgent(agent, role, toolCall?.name ?? role, 'specialist', [], targetLabel ?? extractionTarget(toolCall));
        activeCalls.set(call, performer);
        if (performer !== agent) event(performer, 'agent.started', {goal: performer.goal});
        else clearVisibleOnce(agent);
        event(performer, 'model.started', {call, status, inputHash, ...(toolCall ? {toolCallId: toolCall.id, tool: toolCall.name} : {})});
        return;
      }
      const performer = activeCalls.get(call);
      activeCalls.delete(call);
      event(performer, 'model.finished', {call, status, ...(errorCode ? {errorCode} : {})});
      if (performer !== agent) event(performer, 'agent.finished', {status: status === 'ok' ? 'completed' : 'failed',
        ...(errorCode ? {errorCode} : {})});
    };
  }
  function dispatchNative(agent, call, execute) {
    return dispatchScope.run({agent, call}, execute);
  }
  function bindSpecialists(specialists) {
    function controlFor(control = {}) {
      const {agent, call} = dispatchScope.getStore();
      return {...control, onModelEvent: observeModel(agent, call), reserveCalls: (control.reserveCalls ?? 0) + relativeDepth(agent)};
    }
    return {...specialists,
      runSingle: (role, packet, control) => specialists.runSingle(role, packet, controlFor(control)),
      runParallelBatch: (tasks, control) => specialists.runParallelBatch(tasks, controlFor(control))};
  }
  return {root, stageRoot: root, platformRoot, relativeDepth, setDispatchTier,
    tools, projection, event, apply, domainCoordinator, finishDomainCoordinators, observeModel, dispatchNative, bindSpecialists, maxChildTurns,
    context, needsCompactBoard, recordNativeNote, autoCompactIfNeeded, clearVisibleOnce, withParallelSlot, withoutParallelSlot,
    isTool: name => TOOL_DEFINITIONS.some(tool => tool.function.name === name), trace: () => ({schema: SCHEMA, events})};
}
