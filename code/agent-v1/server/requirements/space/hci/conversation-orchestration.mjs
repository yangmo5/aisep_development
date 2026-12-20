import fs from 'node:fs';
import path from 'node:path';

import {writeJsonAtomic} from '../../../store.mjs';
import {canonicalHash, HASH_TEXT} from '../../identity-core.mjs';
import {createWorkflowStore} from '../agents/workflow/store.mjs';

const SCHEMA = 'aisep-conversation-orchestration/1';
const TRACE_SCHEMA = 'aisep-workflow-orchestration/1';
const stages = new Set(['intake', 'feedback', 'draft', 'review']);

export const isOrchestrationRequestId = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/u.test(value);
const directory = projectDir => path.join(projectDir, '.aisep', 'requirements-orchestration');
const filenameFor = requestId => `${canonicalHash(requestId)}.json`;
const fileFor = (projectDir, requestId) => path.join(directory(projectDir), filenameFor(requestId));
const failuresDirectory = projectDir => path.join(directory(projectDir), 'failed-turns');

function read(projectDir, projectId, requestId) {
  let record;
  try { record = JSON.parse(fs.readFileSync(fileFor(projectDir, requestId), 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  if (record.schema !== SCHEMA || record.projectId !== projectId || record.requestId !== requestId || !Array.isArray(record.runs)) {
    throw new Error('The saved orchestration trace has an invalid project or request identity.');
  }
  return record;
}

/** Index already persisted native evidence by the conversation request that generated it. */
export function recordConversationOrchestration(projectDir, projectId, requestId, {requestId: originatingRequestId,
  stage, attempt = 0, status, inputWorking = null, sourceBundleHash = null, sourceHash = null, nativeTraceHash, trace} = {}) {
  if (!isOrchestrationRequestId(requestId) || requestId !== originatingRequestId || !stages.has(stage)
    || !Number.isSafeInteger(attempt) || attempt < 0 || typeof status !== 'string' || !HASH_TEXT.test(nativeTraceHash ?? '')
    || trace?.schema !== TRACE_SCHEMA || !Array.isArray(trace.events) || !trace.events.length) {
    throw new Error('The coordinator reported an invalid orchestration trace.');
  }
  const record = read(projectDir, projectId, requestId) ?? {schema: SCHEMA, projectId, requestId, runs: []};
  const run = {stage, attempt, status, inputWorking, sourceBundleHash, sourceHash, nativeTraceHash};
  const runId = canonicalHash(run);
  if (record.runs.some(existing => existing.runId === runId)) return;
  record.runs.push({runId, ...run});
  writeJsonAtomic(fileFor(projectDir, requestId), record);
}

function readFailure(projectDir, projectId, filename) {
  let failure;
  try { failure = JSON.parse(fs.readFileSync(path.join(failuresDirectory(projectDir), filename), 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  if (failure?.projectId !== projectId || !isOrchestrationRequestId(failure.turn?.requestId)
    || filename !== filenameFor(failure.turn.requestId)) {
    throw new Error('The saved orchestration failure has an invalid project or request identity.');
  }
  return failure;
}

function matchesNativeRequest(projectDir, projectId, turn) {
  const failure = readFailure(projectDir, projectId, filenameFor(turn.requestId));
  return !failure || (typeof failure.requestHash === 'string' && failure.requestHash === turn.fullcaseRequestHash);
}

export function withConversationOrchestration(projectDir, projectId, turn) {
  return isOrchestrationRequestId(turn.requestId)
    && fs.existsSync(fileFor(projectDir, turn.requestId)) && matchesNativeRequest(projectDir, projectId, turn)
    ? {...turn, orchestrationAvailable: true}
    : turn;
}

/** Project rejected submissions from replay metadata while preserving native request identity. */
export function recordConversationOrchestrationFailure(projectDir, projectId, body, run, error) {
  const {requestId, intent = 'requirements'} = body;
  const {code, message} = error;
  const topic = typeof body.topic === 'string' ? body.topic : 'Project overview';
  const text = typeof body.text === 'string' ? body.text : '';
  const createdAt = run.trace.events[0].time;
  const turn = {requestId, intent, topic, text, createdAt, status: 'blocked', orchestrationAvailable: true,
    result: {code, message, blockers: [{code, message}]}};
  writeJsonAtomic(path.join(failuresDirectory(projectDir), filenameFor(requestId)),
    {projectId, requestHash: canonicalHash(body), turn});
}

export function projectConversationOrchestration(projectDir, projectId, conversation) {
  const turns = conversation.turns.map(turn => withConversationOrchestration(projectDir, projectId, turn));
  let files;
  try { files = fs.readdirSync(failuresDirectory(projectDir)); }
  catch (error) { if (error.code === 'ENOENT') return {...conversation, turns}; throw error; }
  const nativeRequestIds = new Set(turns.map(turn => turn.requestId));
  const failures = [];
  for (const file of files) {
    if (!/^[a-f0-9]{64}\.json$/u.test(file)) continue;
    const failure = readFailure(projectDir, projectId, file);
    if (failure && !nativeRequestIds.has(failure.turn.requestId)) failures.push(failure.turn);
  }
  if (failures.length) {
    turns.push(...failures);
    turns.sort((left, right) => (left.createdAt ?? '').localeCompare(right.createdAt ?? ''));
  }
  return {...conversation, turns};
}

function readRunNoteContents(store, events) {
  const noteContents = {};
  const hashes = new Set();
  for (const event of events) {
    if (typeof event?.noteHash === 'string' && HASH_TEXT.test(event.noteHash)) hashes.add(event.noteHash);
    if (Array.isArray(event?.noteHashes)) {
      for (const hash of event.noteHashes) {
        if (typeof hash === 'string' && HASH_TEXT.test(hash)) hashes.add(hash);
      }
    }
  }
  for (const hash of hashes) {
    try {
      const note = store.readContent(hash);
      if (note?.schema === 'aisep-workflow-orchestration-note/1' && typeof note.text === 'string') {
        noteContents[hash] = {
          id: note.id,
          role: note.role,
          text: note.showOriginal === true ? JSON.stringify(note.nativeResult, null, 2) : note.text,
          ...(note.anchors ? {anchors: note.anchors} : {}),
        };
      }
    } catch {
      // Missing or unreadable optional note content must not block trace replay.
    }
  }
  return Object.keys(noteContents).length ? noteContents : null;
}

export function readConversationOrchestration(projectDir, projectId, requestId, turn) {
  const record = read(projectDir, projectId, requestId);
  if (!record || (turn && !matchesNativeRequest(projectDir, projectId, turn))) return null;
  const store = createWorkflowStore(projectDir);
  const installation = turn?.status === 'prototype' ? turn.orchestrationInstallation : null;
  const runs = record.runs.map(run => {
    const {orchestration} = store.readContent(run.nativeTraceHash);
    if (orchestration?.schema !== TRACE_SCHEMA || !Array.isArray(orchestration.events) || !orchestration.events.length) {
      throw new Error('The indexed orchestration trace could not be verified.');
    }
    const outputWorking = run.stage === 'draft' && run.status === 'verified' && run.attempt === installation?.attempt
      ? installation.working : null;
    const noteContents = readRunNoteContents(store, orchestration.events);
    return {...run, outputWorking, events: orchestration.events, ...(noteContents ? {noteContents} : {})};
  });
  return {...record, runs};
}
