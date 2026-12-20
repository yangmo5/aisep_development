// Zero-LLM executable DSL acceptance for the frozen Tier 0 forum (D-01..D-04).
//
// Everything here runs against the *installed* working space of one AISEP project:
//   * prototype-trials.mjs  — the native disposable trial session executes every
//                             command/query black-box (role policy, guards, effects,
//                             record rules, projection, ordering);
//   * query-executor.mjs    — a direct `executeQuery` probe re-checks the compiled
//                             query semantics on a synthetic world, so a query that
//                             silently ignores its filters cannot pass.
// No model call, no Build, no Deploy is made by this module.
//
// The four cases mirror the frozen specification and run in order on one trial session:
//   D-01  topic creation + ascending topic list + duplicate rejection
//   D-02  reply creation, reference validation, duplicate rejection, ascending list
//   D-03  RBAC hiding + visibility filtering (the failure this step fixes)
//   D-04  cross-topic isolation of the visible reply list
import fs from 'node:fs';
import path from 'node:path';

import {canonicalHash, computeImplementationHash} from '../../agent-v1/server/requirements/identity.mjs';
import {buildCandidates} from '../../agent-v1/server/requirements/space/materialize.mjs';
import {chooseWorkingCandidate} from '../../agent-v1/server/requirements/space/hci/projection.mjs';
import {buildInitialState, candidateSpecification} from '../../agent-v1/server/requirements/space/projectors.mjs';
import {readPrototypeTrial, updatePrototypeTrial} from '../../agent-v1/server/requirements/space/hci/prototype-trials.mjs';
import {spaceDir, createSpaceRecord} from '../../agent-v1/server/requirements/space/space-store.mjs';
import {executeQuery} from '../../agent-v1/server/requirements/query-executor.mjs';

export const DSL_CASE_IDS = Object.freeze(['D-01', 'D-02', 'D-03', 'D-04']);
export const DSL_CASE_TITLES = Object.freeze({
  'D-01': 'Topic creation, duplicate rejection and ascending topic list',
  'D-02': 'Reply creation, reference validation and ascending visible-reply list',
  'D-03': 'RBAC hiding and visibility filtering of the reply list',
  'D-04': 'Cross-topic isolation of the visible reply list',
});
let trialSessionSeq = 0;
const HIDDEN_COLUMN = /hidden|visible|deleted|removed|archived/iu;

// ---------------------------------------------------------------------------
// Column semantics: the same Tier 0 business columns under any legal ID spelling.
// ---------------------------------------------------------------------------
function columnRole(columnId) {
  const id = String(columnId ?? '').toLowerCase();
  if (!id) return null;
  if (/^reply_?id$/u.test(id) || id.endsWith('replyid')) return 'replyId';
  if (/^topic_?id$/u.test(id) || (id.endsWith('topicid') && !id.startsWith('reply'))) return 'topicId';
  if (id.endsWith('topicid') || /topic.*(ref|parent)/u.test(id)) return 'topicRef';
  if (HIDDEN_COLUMN.test(id)) return 'hidden';
  if (/title|subject|heading/u.test(id)) return 'title';
  if (/body|content|message|description|text/u.test(id)) return 'body';
  if (/author|poster|created_?by|username/u.test(id)) return 'author';
  return null;
}

function elementColumns(space, fieldId) {
  const field = (space.base?.model?.entities ?? []).flatMap(entity => entity.fields ?? []).find(entry => entry.id === fieldId);
  const columns = field?.valueType?.kind === 'list' ? field.valueType.elementType?.fields ?? [] : [];
  return columns.map(column => ({id: column.id, kind: column.valueType?.kind ?? null, role: columnRole(column.id)}));
}

const isListField = (space, fieldId) => elementColumns(space, fieldId).length > 0;
const rolesOf = columns => new Set(columns.map(column => column.role).filter(Boolean));
const columnForRole = (columns, role) => columns.find(column => column.role === role)?.id ?? null;

/** Build a complete record for one list column set from role/column aliases.
 *  Blank text columns are legal because element columns are declared nonEmpty:false. */
function rowFor(columns, values) {
  return Object.fromEntries(columns.map(column => {
    const keys = [column.id, column.role,
      column.role === 'topicRef' || column.role === 'topicId' ? 'topic' : null].filter(Boolean);
    const hit = keys.find(key => Object.hasOwn(values, key));
    return [column.id, hit ? values[hit] : column.kind === 'bool' ? false : column.kind === 'integer' ? 0 : ''];
  }));
}

// ---------------------------------------------------------------------------
// Expression scan: recover the input-id ⇄ result-column mapping from a compiled AST.
// ---------------------------------------------------------------------------
const isInputRef = node => node && node.op === 'field' && typeof node.id === 'string';
const rowGetFieldId = node => node && node.op === 'get' && node.record?.op === 'variable' ? node.fieldId : null;

function scanExpression(node, handlers, seen = new Set()) {
  if (!node || typeof node !== 'object' || seen.has(node)) return;
  seen.add(node);
  if (Array.isArray(node)) { for (const item of node) scanExpression(item, handlers, seen); return; }
  const rowGet = rowGetFieldId(node);
  if (rowGet) handlers.columnRef?.(rowGet);
  if (node.op === 'compare') {
    const leftColumn = rowGetFieldId(node.left);
    const rightColumn = rowGetFieldId(node.right);
    if (leftColumn && isInputRef(node.right)) handlers.bind?.(leftColumn, node.right.id);
    if (rightColumn && isInputRef(node.left)) handlers.bind?.(rightColumn, node.left.id);
  }
  if (node.op === 'record' && node.fields && typeof node.fields === 'object') {
    for (const [column, value] of Object.entries(node.fields)) {
      if (isInputRef(value)) handlers.bind?.(column, value.id);
      else handlers.literal?.(column, value);
    }
  }
  for (const value of Object.values(node)) scanExpression(value, handlers, seen);
}

/** Per-action evidence: input id → [{column, role}], written literal columns, append/update effects. */
function expressionSurface(action) {
  const bindings = new Map();
  const literals = new Map();
  const handlers = {
    bind: (column, inputId) => {
      const entries = bindings.get(inputId) ?? [];
      if (!entries.some(entry => entry.column === column)) entries.push({column, role: columnRole(column)});
      bindings.set(inputId, entries);
    },
    literal: (column, value) => {
      if (value?.op === 'literal') literals.set(column, {role: columnRole(column), value: value.value});
    },
  };
  scanExpression(action.guard, handlers);
  for (const effect of action.effects ?? []) scanExpression(effect.value, handlers);
  const inputsWithRole = role => [...bindings.entries()].filter(([, entries]) => entries.some(entry => entry.role === role))
    .map(([inputId]) => inputId);
  return {bindings, literals, inputsWithRole, inputIds: [...bindings.keys()]};
}

// ---------------------------------------------------------------------------
// Surface discovery: the Tier 0 commands and queries behind any legal naming.
// ---------------------------------------------------------------------------
export function discoverDslSurface(space) {
  const model = space.base?.model ?? {};
  const listFields = (model.entities ?? []).flatMap(entity => entity.fields ?? [])
    .map(field => ({id: field.id, columns: elementColumns(space, field.id)}))
    .filter(field => field.columns.length > 0);
  const topicField = listFields.find(field => rolesOf(field.columns).has('topicId') && !rolesOf(field.columns).has('replyId')) ?? null;
  const replyField = listFields.find(field => rolesOf(field.columns).has('replyId')) ?? null;
  const topicColumns = topicField?.columns ?? [];
  const replyColumns = replyField?.columns ?? [];
  const surface = {topicFieldId: topicField?.id ?? null, replyFieldId: replyField?.id ?? null,
    topicColumns, replyColumns, topicCreate: null, replyCreate: null, hide: null,
    topicQuery: null, replyQuery: null, queryCandidates: [], notes: []};
  // Column anchors: the same business column may be spelled topicId on the topic registry
  // and topicId (or replyTopicId) inside a reply record, so commands are located through
  // the column they actually bind instead of a global name convention.
  const replyIdColumn = columnForRole(replyColumns, 'replyId');
  const replyTopicColumn = replyColumns.find(column => column.role === 'topicRef' || column.role === 'topicId')?.id ?? null;
  const replyBodyColumn = columnForRole(replyColumns, 'body');
  const replyAuthorColumn = columnForRole(replyColumns, 'author');
  const topicIdColumn = columnForRole(topicColumns, 'topicId');
  const topicTitleColumn = columnForRole(topicColumns, 'title');
  const topicBodyColumn = columnForRole(topicColumns, 'body');
  const topicAuthorColumn = columnForRole(topicColumns, 'author');

  for (const action of model.actions ?? []) {
    const info = expressionSurface(action);
    const effects = action.effects ?? [];
    const appendTargets = effects.filter(effect => ['concat', 'appendRecord'].includes(effect.value?.op)).map(effect => effect.fieldId);
    const updateTargets = effects.filter(effect => effect.value?.op === 'map').map(effect => effect.fieldId);
    const appendedReply = appendTargets.find(fieldId => fieldId === replyField?.id);
    const appendedTopic = appendTargets.find(fieldId => fieldId === topicField?.id);
    const updateReply = updateTargets.find(fieldId => fieldId === replyField?.id);
    const replyRoles = rolesOf(elementColumns(space, appendedReply ?? ''));
    const topicRoles = rolesOf(elementColumns(space, appendedTopic ?? ''));
    const firstInput = role => info.inputsWithRole(role)[0] ?? null;
    const inputForColumn = column => column === null ? null
      : [...info.bindings.entries()].find(([, entries]) => entries.some(entry => entry.column === column))?.[0] ?? null;
    // Fallback: a compiled model may bind an input through a shape the scan does not
    // traverse, so the declared input IDs/names are matched as a second signal.
    const declaredInputs = action.inputFields ?? [];
    const named = (patterns, exclude = null) => declaredInputs.find(input => {
      const label = `${input.id} ${input.name ?? ''}`;
      return patterns.some(pattern => pattern.test(label)) && !(exclude && exclude.test(label));
    })?.id ?? null;
    const pick = (role, patterns, exclude = null) => firstInput(role) ?? named(patterns, exclude);
    const writesHiddenTrue = updateReply && [...info.literals.entries()]
      .some(([column, entry]) => columnRole(column) === 'hidden' && entry.value === true);

    if (appendedReply && replyRoles.has('replyId') && replyTopicColumn) {
      const replyIdInput = inputForColumn(replyIdColumn) ?? pick('replyId', [/reply.*id/iu], /topic/iu);
      const topicIdInput = inputForColumn(replyTopicColumn) ?? pick('topicRef', [/topic/iu]);
      const bodyInput = inputForColumn(replyBodyColumn) ?? pick('body', [/body|content|message|text/iu], /topic/iu);
      if (replyIdInput && topicIdInput && bodyInput) {
        surface.replyCreate ??= {actionId: action.id, targetFieldId: appendedReply,
          replyIdInput, topicIdInput, bodyInput,
          authorInput: inputForColumn(replyAuthorColumn) ?? pick('author', [/author|name|user/iu]),
          allowedRoles: [...(action.allowedRoles ?? [])]};
        continue;
      }
    }
    if (appendedTopic && topicRoles.has('topicId')) {
      const topicIdInput = inputForColumn(topicIdColumn) ?? pick('topicId', [/topic.*id/iu]);
      const bodyInput = inputForColumn(topicBodyColumn) ?? pick('body', [/body|content|message|text/iu]);
      if (topicIdInput && bodyInput) {
        surface.topicCreate ??= {actionId: action.id, targetFieldId: appendedTopic,
          topicIdInput, titleInput: inputForColumn(topicTitleColumn) ?? pick('title', [/title|subject|heading/iu]),
          bodyInput, authorInput: inputForColumn(topicAuthorColumn) ?? pick('author', [/author|name|user/iu]),
          allowedRoles: [...(action.allowedRoles ?? [])]};
        continue;
      }
    }
    if (updateReply && writesHiddenTrue && !inputForColumn(replyTopicColumn)) {
      const replyIdInput = inputForColumn(replyIdColumn) ?? pick('replyId', [/reply.*id/iu, /reply/iu]);
      if (replyIdInput) {
        surface.hide ??= {actionId: action.id, replyIdInput,
          allowedRoles: [...(action.allowedRoles ?? [])]};
      }
    }
  }

  const querySurface = query => {
    const info = expressionSurface({guard: query.predicate});
    const sourceFieldId = query.source?.op === 'field' ? query.source.id : null;
    const columns = elementColumns(space, sourceFieldId);
    const inputs = (query.inputFields ?? []).map(input => ({id: input.id, kind: input.valueType?.kind ?? null}));
    const topicInput = (query.inputFields ?? []).find(input => {
      const bound = info.bindings.get(input.id) ?? [];
      return bound.some(entry => entry.role === 'topicRef' || entry.role === 'topicId');
    })?.id ?? null;
    let filtersHidden = false;
    // A `{fieldId: hidden, equals: false}` filter compiles to compare(get(row,hidden), literal false);
    // that shape binds no query input, so the row column itself is the signal.
    scanExpression(query.predicate, {columnRef: column => { if (columnRole(column) === 'hidden') filtersHidden = true; },
      bind: column => { if (columnRole(column) === 'hidden') filtersHidden = true; },
      literal: column => { if (columnRole(column) === 'hidden') filtersHidden = true; }});
    return {
      id: query.id, name: query.name ?? null, sourceFieldId, columnRoles: [...rolesOf(columns)],
      hasTopicInput: Boolean(topicInput), topicInputId: topicInput, inputs, filtersHidden,
      orderBy: (query.orderBy ?? []).map(key => ({fieldId: key.fieldId, direction: key.direction})),
      predicate: query.predicate ?? null,
      businessKey: query.businessKey ?? null,
    };
  };
  const candidates = (model.queries ?? []).map(querySurface);
  surface.queryCandidates = candidates.map(({id, sourceFieldId, hasTopicInput, topicInputId, filtersHidden, orderBy}) =>
    ({id, sourceFieldId, hasTopicInput, topicInputId, filtersHidden, orderBy}));
  surface.topicQuery = candidates.find(entry => entry.sourceFieldId === topicField?.id
    && entry.orderBy.some(key => columnRole(key.fieldId) === 'topicId'))
    ?? candidates.find(entry => entry.sourceFieldId === topicField?.id) ?? null;
  const replyRank = entry => (entry.hasTopicInput ? 4 : 0) + (entry.filtersHidden ? 2 : 0)
    + (/visible|shown|unhidden/iu.test(String(entry.name ?? '')) ? 1 : 0);
  const replyCandidates = candidates.filter(entry => entry.sourceFieldId === replyField?.id);
  surface.replyQuery = [...replyCandidates].sort((left, right) => replyRank(right) - replyRank(left))[0] ?? null;

  if (!surface.topicCreate) surface.notes.push('No topic-create command was discovered from its append effect');
  if (!surface.replyCreate) surface.notes.push('No reply-create command was discovered from its append effect');
  if (!surface.hide) surface.notes.push('No moderator-only hide command was discovered');
  if (!surface.topicQuery) surface.notes.push('No topic query was discovered from the topic registry');
  if (!surface.replyQuery) surface.notes.push('No reply query was discovered from the reply registry');
  return surface;
}

/** The exact compiled AST the receipt must quote: predicate / inputFields / orderBy. */
export function describeQueryAst(space, queryId) {
  const query = (space.base?.model?.queries ?? []).find(entry => entry.id === queryId);
  if (!query) return null;
  return {
    id: query.id,
    name: query.name ?? null,
    sourceField: query.source?.op === 'field' ? query.source.id : null,
    predicateOp: query.predicate?.op ?? null,
    filterCount: query.predicate?.op === 'all' ? query.predicate.args.length : query.predicate?.op === 'literal' ? 0 : 1,
    predicate: query.predicate ?? null,
    inputFields: (query.inputFields ?? []).map(input => ({id: input.id, name: input.name ?? null, kind: input.valueType?.kind ?? null})),
    orderBy: (query.orderBy ?? []).map(key => ({fieldId: key.fieldId, direction: key.direction, nulls: key.nulls ?? null})),
    businessKey: query.businessKey ?? null,
  };
}

// ---------------------------------------------------------------------------
// Trial session: every command/query goes through the native prototype trial.
// ---------------------------------------------------------------------------
class TrialSession {
  constructor({projectDir, recorder = null, runToken = null}) {
    this.projectDir = projectDir;
    this.recorder = recorder;
    this.target = {};
    this.view = readPrototypeTrial(projectDir, this.target);
    this.counter = 0;
    this.sessionSeq = ++trialSessionSeq;
    // Trial request IDs are persisted and single-use per payload, so every session of one
    // run shares a token: a re-switch at a new revision must not collide with an earlier one.
    this.runToken = runToken ?? `dsl${Date.now().toString(36)}`;
  }

  nextId(label) { this.counter += 1; return `${this.runToken}.${this.sessionSeq}.${String(this.counter).padStart(2, '0')}.${label}`; }

  /** Apply one trial operation to the native session; the session file is the source of truth. */
  apply(kind, payload, label) {
    const requestId = payload.requestId ?? this.nextId(label);
    const body = {...payload, requestId, kind, version: this.view.version, expectedRevision: this.view.revision};
    try {
      this.view = updatePrototypeTrial(this.projectDir, this.target, body);
    } catch (error) {
      this.recorder?.record?.('dsl_trial_error', {kind, label, code: error?.code ?? null, message: String(error?.message ?? error)});
      throw error;
    }
    return {requestId, view: this.view};
  }

  submit(kind, payload, label) {
    const {requestId} = this.apply(kind, payload, label);
    const last = this.view.last ?? null;
    return {requestId, kind, label: label ?? null,
      operationId: last?.operationId ?? null, status: last?.status ?? null,
      reasonCodes: [...(last?.reasonCodes ?? [])], notices: last?.notices ?? null,
      rows: Array.isArray(last?.rows) ? last.rows : null,
      worldChanged: last ? last.before !== last.after : null,
      trialRevision: this.view.revision};
  }

  actAs(roleId) {
    if (this.view.mode === 'persona') {
      const persona = (this.view.personas ?? []).find(entry => (entry.roleIds ?? []).includes(roleId));
      if (!persona) throw Object.assign(new Error(`No persona carries role ${roleId}`), {code: 'DSL_PERSONA_MISSING'});
      if (this.view.personaId === persona.personaId) return null;
      this.apply('persona', {personaId: persona.personaId}, `persona:${roleId}`);
      if (this.view.personaId !== persona.personaId) throw Object.assign(new Error(`Persona switch to ${roleId} did not apply`), {code: 'DSL_PERSONA_SWITCH_FAILED'});
      return null;
    }
    if (this.view.roleId === roleId) return null;
    this.apply('role', {roleId}, `role:${roleId}`);
    if (this.view.roleId !== roleId) throw Object.assign(new Error(`Role switch to ${roleId} did not apply`), {code: 'DSL_ROLE_SWITCH_FAILED'});
    return null;
  }

  command(label, actionId, input) { return this.submit('command', {actionId, input}, label); }
  query(label, queryId, input = {}) { return this.submit('query', {queryId, input}, label); }

  /** Direct field read of the working trial world (the plan's 直查 field.reply.rows).
   *  The native session file is keyed by [comparison, side, revision, hash]; comparison
   *  trials (e.g. the A1a trial) share the same spec version, so the exact working file
   *  must be addressed instead of scanning by version. */
  world() {
    const working = this.view.working ?? null;
    if (!working || !Number.isSafeInteger(working.revision) || typeof working.hash !== 'string') return null;
    const file = path.join(spaceDir(this.projectDir), 'prototype-trials',
      `${canonicalHash([null, null, working.revision, working.hash])}.json`);
    try { return JSON.parse(fs.readFileSync(file, 'utf8'))?.world ?? null; } catch { return null; }
  }
}

// ---------------------------------------------------------------------------
// Assertions
// ---------------------------------------------------------------------------
const check = (failures, condition, message) => { if (!condition) failures.push(message); return Boolean(condition); };
const idsOf = (rows, key) => (rows ?? []).map(row => row?.[key]);

function expectOutcome(failures, step, expectedStatus, what) {
  check(failures, step.status === expectedStatus,
    `${what}: expected ${expectedStatus}, got ${step.status ?? 'none'} (${(step.reasonCodes ?? []).join(',')})`);
  if (expectedStatus === 'denied') check(failures, step.worldChanged === false, `${what}: a denied command must leave the stored state unchanged`);
}

function expectRows(failures, step, expectedIds, key, what) {
  check(failures, step.status === 'allowed', `${what}: query status ${step.status ?? 'none'} (${(step.reasonCodes ?? []).join(',')})`);
  const actual = idsOf(step.rows, key);
  check(failures, JSON.stringify(actual) === JSON.stringify(expectedIds),
    `${what}: expected ${JSON.stringify(expectedIds)}, got ${JSON.stringify(actual)}`);
}

// ---------------------------------------------------------------------------
// Runner
// ---------------------------------------------------------------------------
export function runDslChecks({projectDir, space, recorder = null, formalVerification = null, scratchDir = null}) {
  const startedAt = Date.now();
  const runToken = `dsl${Math.random().toString(36).slice(2, 8)}`;
  // The acceptance always starts from a pristine trial session: D-01 assumes an empty
  // registry, and a replay must not inherit a previous round's trial state. When a
  // scratch project is supplied the installed working space is copied into it.
  let acceptanceProjectDir = projectDir;
  let isolated = false;
  if (scratchDir) {
    fs.rmSync(scratchDir, {recursive: true, force: true});
    fs.mkdirSync(scratchDir, {recursive: true});
    createSpaceRecord(scratchDir, {...structuredClone(space), events: []});
    acceptanceProjectDir = scratchDir;
    isolated = true;
  }
  const surface = discoverDslSurface(space);
  const candidate = chooseWorkingCandidate(buildCandidates(space, {implementationHash: computeImplementationHash()}), space);
  const cases = [];
  const moduleEvidence = {candidateValid: Boolean(candidate?.valid),
    materializeDiagnostics: (candidate?.diagnostics ?? []).slice(0, 8).map(item => ({code: item.code, message: String(item.message ?? '').slice(0, 300)}))};

  const roles = (space.base?.model?.roles ?? []).map(role => ({id: role.id, name: String(role.name ?? '')}));
  const member = roles.find(role => /member|user|reader|participant/iu.test(role.name))?.id ?? null;
  const moderator = roles.find(role => /moderator|admin|manager/iu.test(role.name))?.id ?? null;
  const topicKey = columnForRole(surface.topicColumns, 'topicId') ?? 'topicId';
  const replyKey = columnForRole(surface.replyColumns, 'replyId') ?? 'replyId';
  const hiddenColumn = columnForRole(surface.replyColumns, 'hidden');

  const missing = [];
  if (!surface.topicCreate) missing.push('topic-create command');
  if (!surface.replyCreate) missing.push('reply-create command');
  if (!surface.hide) missing.push('moderator hide command');
  if (!surface.topicQuery) missing.push('topic list query');
  if (!surface.replyQuery) missing.push('reply query');
  if (!surface.replyQuery?.hasTopicInput) missing.push('reply query topic parameter (queries[].filters inputFieldId)');
  if (!member || !moderator) missing.push('member/moderator role');

  const newCase = id => { const entry = {id, title: DSL_CASE_TITLES[id], ok: false, failures: [], steps: [], evidence: {}}; cases.push(entry); return entry; };
  const finish = entry => { entry.ok = entry.failures.length === 0; return entry; };

  const topicInput = (topicId, title, body, author) => {
    const create = surface.topicCreate; const input = {};
    if (create.topicIdInput) input[create.topicIdInput] = topicId;
    if (create.titleInput) input[create.titleInput] = title;
    if (create.bodyInput) input[create.bodyInput] = body;
    if (create.authorInput) input[create.authorInput] = author;
    return input;
  };
  const replyInput = (replyId, topicId, body, author) => {
    const create = surface.replyCreate; const input = {};
    if (create.replyIdInput) input[create.replyIdInput] = replyId;
    if (create.topicIdInput) input[create.topicIdInput] = topicId;
    if (create.bodyInput) input[create.bodyInput] = body;
    if (create.authorInput) input[create.authorInput] = author;
    return input;
  };
  const topicParameter = topicId => (surface.replyQuery?.topicInputId ? {[surface.replyQuery.topicInputId]: topicId} : {});

  // ---- direct executor probe: the compiled query must really filter -----------------
  let probe = null;
  if (candidate?.valid && surface.replyQuery && surface.topicFieldId && surface.replyFieldId) {
    try {
      const {specification, specIdentity} = candidateSpecification(candidate);
      const baseWorld = buildInitialState(space, candidate, space.trajectories?.[0] ?? null);
      const topicColumns = surface.topicColumns;
      const replyColumns = surface.replyColumns;
      const columnsOf = (columns, values) => rowFor(columns, values);
      const probeWorld = {...baseWorld,
        [surface.topicFieldId]: [
          columnsOf(topicColumns, {'topicId': 't-1', 'title': 'First topic', 'body': 'First body', 'author': 'alice'}),
          columnsOf(topicColumns, {'topicId': 't-2', 'title': 'Second topic', 'body': 'Second body', 'author': 'carol'}),
        ],
        [surface.replyFieldId]: [
          columnsOf(replyColumns, {'replyId': 'r-1', 'topic': 't-1', 'body': 'Hidden reply', 'author': 'dave', 'hidden': true}),
          columnsOf(replyColumns, {'replyId': 'r-2', 'topic': 't-1', 'body': 'Visible reply', 'author': 'bob', 'hidden': false}),
          columnsOf(replyColumns, {'replyId': 'r-t2', 'topic': 't-2', 'body': 'Other topic', 'author': 'eve', 'hidden': false}),
        ]};
      const execution = executeQuery(surface.replyQuery.id, {specification, world: probeWorld, specIdentity,
        input: topicParameter('t-1'), actorRoles: member ? [member] : []});
      probe = {queryId: surface.replyQuery.id, status: execution.status,
        replyIds: execution.status === 'allowed' ? idsOf(execution.rows, replyKey) : null,
        reasonCodes: execution.reasonCodes,
        diagnostics: (execution.diagnostics ?? []).slice(0, 6).map(item => ({code: item.code, path: item.path ?? '', message: String(item.message ?? '').slice(0, 240)}))};
    } catch (error) {
      probe = {queryId: surface.replyQuery.id, status: 'error', message: String(error?.message ?? error)};
    }
  }
  moduleEvidence.directExecuteQuery = probe;

  // ---- D-01 -------------------------------------------------------------------------
  {
    const entry = newCase('D-01');
    if (!surface.topicCreate || !surface.topicQuery || !member || !moderator) {
      entry.failures.push(`D-01 cannot run: missing ${missing.join(', ')}`);
      finish(entry);
    } else {
      try {
        const session = new TrialSession({projectDir: acceptanceProjectDir, recorder, runToken});
        session.actAs(member);
        const second = session.command('create-topic-t-2', surface.topicCreate.actionId,
          topicInput('t-2', 'Second topic', 'Second topic body', 'member.one'));
        entry.steps.push(second);
        expectOutcome(entry.failures, second, 'allowed', 'member creates t-2');

        session.actAs(moderator);
        const first = session.command('create-topic-t-1', surface.topicCreate.actionId,
          topicInput('t-1', 'First topic', 'First topic body', 'moderator.one'));
        entry.steps.push(first);
        expectOutcome(entry.failures, first, 'allowed', 'moderator creates t-1');

        const duplicate = session.command('create-topic-t-1-again', surface.topicCreate.actionId,
          topicInput('t-1', 'First topic', 'First topic body', 'moderator.one'));
        entry.steps.push(duplicate);
        expectOutcome(entry.failures, duplicate, 'denied', 'duplicate topicId is rejected');

        const list = session.query('list-topics', surface.topicQuery.id, {});
        entry.steps.push(list);
        expectRows(entry.failures, list, ['t-1', 't-2'], topicKey, 'topic list ascending');

        const topics = session.world()?.[surface.topicFieldId] ?? null;
        const storedTopicIds = [...idsOf(topics ?? [], topicKey)].sort();
        entry.evidence = {topicRows: topics, trialRevision: session.view.revision};
        check(entry.failures, JSON.stringify(storedTopicIds) === JSON.stringify(['t-1', 't-2']),
          `stored topics must stay exactly [t-1, t-2], got ${JSON.stringify(storedTopicIds)}`);
      } catch (error) {
        entry.failures.push(`D-01 threw ${error?.code ?? 'ERROR'}: ${String(error?.message ?? error)}`);
      }
      finish(entry);
    }
  }

  // ---- D-02 -------------------------------------------------------------------------
  {
    const entry = newCase('D-02');
    if (!surface.replyCreate || !surface.replyQuery || !member || !moderator) {
      entry.failures.push(`D-02 cannot run: missing ${missing.join(', ')}`);
      finish(entry);
    } else {
      try {
        const session = new TrialSession({projectDir: acceptanceProjectDir, recorder, runToken});
        session.actAs(member);
        const unknown = session.command('reply-unknown-topic', surface.replyCreate.actionId,
          replyInput('r-999', 't-999', 'Reply to nowhere', 'member.two'));
        entry.steps.push(unknown);
        expectOutcome(entry.failures, unknown, 'denied', 'reply to unknown topicId is rejected');

        const second = session.command('reply-r-2', surface.replyCreate.actionId,
          replyInput('r-2', 't-1', 'Second reply', 'member.two'));
        entry.steps.push(second);
        expectOutcome(entry.failures, second, 'allowed', 'member posts r-2 to t-1');

        session.actAs(moderator);
        const first = session.command('reply-r-1', surface.replyCreate.actionId,
          replyInput('r-1', 't-1', 'First reply', 'moderator.two'));
        entry.steps.push(first);
        expectOutcome(entry.failures, first, 'allowed', 'moderator posts r-1 to t-1');

        const duplicate = session.command('reply-r-1-again', surface.replyCreate.actionId,
          replyInput('r-1', 't-1', 'First reply', 'moderator.two'));
        entry.steps.push(duplicate);
        expectOutcome(entry.failures, duplicate, 'denied', 'duplicate replyId is rejected');

        const list = session.query('list-visible-t-1', surface.replyQuery.id, topicParameter('t-1'));
        entry.steps.push(list);
        expectRows(entry.failures, list, ['r-1', 'r-2'], replyKey, 'visible replies ascend by replyId');

        const replies = session.world()?.[surface.replyFieldId] ?? null;
        entry.evidence = {replyRows: replies, replyCount: Array.isArray(replies) ? replies.length : null};
        check(entry.failures, Array.isArray(replies) && replies.length === 2,
          `rejected replies must not be stored: expected 2 rows, got ${Array.isArray(replies) ? replies.length : 'none'}`);
      } catch (error) {
        entry.failures.push(`D-02 threw ${error?.code ?? 'ERROR'}: ${String(error?.message ?? error)}`);
      }
      finish(entry);
    }
  }

  // ---- D-03 -------------------------------------------------------------------------
  {
    const entry = newCase('D-03');
    if (!surface.hide || !surface.replyQuery || !member || !moderator) {
      entry.failures.push(`D-03 cannot run: missing ${missing.join(', ')}`);
      finish(entry);
    } else {
      try {
        const session = new TrialSession({projectDir: acceptanceProjectDir, recorder, runToken});
        session.actAs(member);
        const memberHide = session.command('member-hide-r-1', surface.hide.actionId, {[surface.hide.replyIdInput]: 'r-1'});
        entry.steps.push(memberHide);
        expectOutcome(entry.failures, memberHide, 'denied', 'member hide is rejected (RBAC)');

        session.actAs(moderator);
        const moderatorHide = session.command('moderator-hide-r-1', surface.hide.actionId, {[surface.hide.replyIdInput]: 'r-1'});
        entry.steps.push(moderatorHide);
        expectOutcome(entry.failures, moderatorHide, 'allowed', 'moderator hides r-1');

        const repeat = session.command('moderator-hide-r-1-again', surface.hide.actionId, {[surface.hide.replyIdInput]: 'r-1'});
        entry.steps.push(repeat);
        expectOutcome(entry.failures, repeat, 'denied', 'hiding an already hidden reply is rejected');

        const unknown = session.command('moderator-hide-r-999', surface.hide.actionId, {[surface.hide.replyIdInput]: 'r-999'});
        entry.steps.push(unknown);
        expectOutcome(entry.failures, unknown, 'denied', 'hiding an unknown reply is rejected');

        const moderatorView = session.query('moderator-list-visible-t-1', surface.replyQuery.id, topicParameter('t-1'));
        entry.steps.push(moderatorView);
        session.actAs(member);
        const memberView = session.query('member-list-visible-t-1', surface.replyQuery.id, topicParameter('t-1'));
        entry.steps.push(memberView);
        expectRows(entry.failures, moderatorView, ['r-2'], replyKey, 'moderator visible replies for t-1');
        expectRows(entry.failures, memberView, ['r-2'], replyKey, 'member visible replies for t-1');

        const replies = session.world()?.[surface.replyFieldId] ?? null;
        const stored = (replies ?? []).find(row => row?.[replyKey] === 'r-1') ?? null;
        entry.evidence = {replyRows: replies, storedHiddenReply: stored, hiddenColumn, directProbe: probe};
        check(entry.failures, Boolean(stored), 'the hidden reply r-1 must stay stored');
        check(entry.failures, Boolean(stored) && (!hiddenColumn || stored[hiddenColumn] === true),
          `the stored reply r-1 must carry ${hiddenColumn ?? 'hidden'}=true`);
        for (const column of surface.replyColumns.filter(entry => ['body', 'author'].includes(entry.role))) {
          check(entry.failures, Boolean(stored) && typeof stored[column.id] === 'string' && stored[column.id].length > 0,
            `hiding must preserve the stored reply ${column.id}`);
        }
        check(entry.failures, probe?.status === 'allowed' && JSON.stringify(probe.replyIds) === JSON.stringify(['r-2']),
          `executeQuery must drop the hidden reply and the other topic: ${JSON.stringify(probe)}`);
      } catch (error) {
        entry.failures.push(`D-03 threw ${error?.code ?? 'ERROR'}: ${String(error?.message ?? error)}`);
      }
      finish(entry);
    }
  }

  // ---- D-04 -------------------------------------------------------------------------
  {
    const entry = newCase('D-04');
    if (!surface.replyCreate || !surface.replyQuery || !member) {
      entry.failures.push(`D-04 cannot run: missing ${missing.join(', ')}`);
      finish(entry);
    } else {
      try {
        const session = new TrialSession({projectDir: acceptanceProjectDir, recorder, runToken});
        session.actAs(member);
        const otherTopicReply = session.command('reply-t-2-r-t2', surface.replyCreate.actionId,
          replyInput('r-t2', 't-2', 'Reply on another topic', 'member.four'));
        entry.steps.push(otherTopicReply);
        expectOutcome(entry.failures, otherTopicReply, 'allowed', 'member posts r-t2 to t-2');

        const list = session.query('list-visible-t-1-again', surface.replyQuery.id, topicParameter('t-1'));
        entry.steps.push(list);
        expectRows(entry.failures, list, ['r-2'], replyKey, 't-1 visible replies never include t-2');

        entry.evidence = {replyRows: session.world()?.[surface.replyFieldId] ?? null, directProbe: probe};
        check(entry.failures, probe?.status === 'allowed' && JSON.stringify(probe.replyIds) === JSON.stringify(['r-2']),
          `executeQuery must isolate topics: ${JSON.stringify(probe)}`);
      } catch (error) {
        entry.failures.push(`D-04 threw ${error?.code ?? 'ERROR'}: ${String(error?.message ?? error)}`);
      }
      finish(entry);
    }
  }

  const passedCount = cases.filter(entry => entry.ok).length;
  const report = {
    schema: 'tier0-dsl-acceptance/1',
    at: new Date().toISOString(),
    elapsedMs: Date.now() - startedAt,
    modelCalls: 0,
    buildCalls: 0,
    deployCalls: 0,
    passedCount,
    total: cases.length,
    passRate: `${passedCount}/${cases.length}`,
    workspace: {isolated, sourceSpaceHash: canonicalHash(space.base?.model ?? {})},
    surface: {
      topicFieldId: surface.topicFieldId, replyFieldId: surface.replyFieldId,
      topicColumns: surface.topicColumns, replyColumns: surface.replyColumns,
      memberRole: member, moderatorRole: moderator,
      topicCreate: surface.topicCreate, replyCreate: surface.replyCreate, hide: surface.hide,
      topicQuery: surface.topicQuery ? {id: surface.topicQuery.id, orderBy: surface.topicQuery.orderBy} : null,
      replyQuery: surface.replyQuery ? {id: surface.replyQuery.id, topicInputId: surface.replyQuery.topicInputId,
        inputs: surface.replyQuery.inputs, orderBy: surface.replyQuery.orderBy} : null,
      queryCandidates: surface.queryCandidates, notes: surface.notes,
    },
    queryAst: {
      topicList: surface.topicQuery ? describeQueryAst(space, surface.topicQuery.id) : null,
      replyVisible: surface.replyQuery ? describeQueryAst(space, surface.replyQuery.id) : null,
    },
    moduleEvidence,
    formalVerification: formalVerification ? {
      ok: formalVerification.ok ?? null,
      checksCount: formalVerification.checksCount ?? null,
      narrativeGate: formalVerification.narrativeGate ?? null,
      narrativeWarnings: formalVerification.narrativeWarnings ?? null,
      failedChecks: formalVerification.failedChecks ?? null,
      diagnostics: (formalVerification.diagnostics ?? []).slice(0, 12)
        .map(item => ({code: item.code, path: item.path ?? '', message: String(item.message ?? '').slice(0, 300)})),
    } : null,
    cases: cases.map(entry => ({id: entry.id, title: entry.title, ok: entry.ok, failures: entry.failures,
      steps: entry.steps.map(step => ({requestId: step.requestId, kind: step.kind, operationId: step.operationId,
        status: step.status, reasonCodes: step.reasonCodes, worldChanged: step.worldChanged,
        rows: step.rows, notices: step.notices})),
      evidence: entry.evidence})),
  };
  recorder?.record?.('dsl_checks', {passedCount, total: cases.length,
    cases: cases.map(entry => ({id: entry.id, ok: entry.ok, failures: entry.failures})),
    replyQuery: report.queryAst.replyVisible ? {id: report.queryAst.replyVisible.id,
      predicateOp: report.queryAst.replyVisible.predicateOp,
      inputFields: report.queryAst.replyVisible.inputFields,
      orderBy: report.queryAst.replyVisible.orderBy} : null});
  return report;
}
