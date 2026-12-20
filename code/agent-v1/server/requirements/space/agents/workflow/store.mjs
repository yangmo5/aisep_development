import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {canonicalHash} from '../../../identity-core.mjs';
import {jsonClone, workflowError, isWorkflowError} from './contracts.mjs';

const active = new Map();
const HASH = /^[a-f0-9]{64}$/;
const safeCode = value => typeof value === 'string' && /^(?:WORKFLOW|CHANGE|FEEDBACK|EVOLUTION|FULLCASE|INITIAL_INTAKE|SOURCE|SCOPE|AUTHORITY)_[A-Z0-9_]+$/.test(value);
const clone = value => jsonClone(value, 'WORKFLOW_STORE_INVALID', 10_000_000);
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const invalid = () => {throw workflowError('WORKFLOW_STORE_CORRUPT', 'Persisted workflow evidence is incomplete or its content identity differs.');};

/** Immutable content objects plus durable operation states; no working-version or acceptance authority. */
export function createWorkflowStore(projectDir) {
  if (typeof projectDir !== 'string' || !path.isAbsolute(projectDir)) {
    throw workflowError('WORKFLOW_STORE_INVALID', 'Workflow storage requires an absolute project directory.');
  }
  const root = path.join(projectDir, '.aisep', 'requirements-workflow');
  const operations = path.join(root, 'operations'), objects = path.join(root, 'objects'), calls = path.join(root, 'calls');
  for (const directory of [operations, objects, calls]) fs.mkdirSync(directory, {recursive: true});
  const owner = fs.realpathSync(root);
  function content(value) {
    const frozen = clone(value), hash = canonicalHash(frozen), file = path.join(objects, hash + '.json');
    try {fs.writeFileSync(file, JSON.stringify(frozen) + '\n', {flag: 'wx'});}
    catch (error) {if (error.code !== 'EEXIST') throw error; loadContent(hash);}
    return hash;
  }
  function loadContent(hash) {
    if (!HASH.test(hash ?? '')) invalid();
    let result;
    try {result = clone(read(path.join(objects, hash + '.json')));} catch {invalid();}
    if (canonicalHash(result) !== hash) invalid();
    return result;
  }
  function saveState(directory, state) {
    const temporary = path.join(directory, 'state.' + randomUUID() + '.tmp');
    fs.writeFileSync(temporary, JSON.stringify(state) + '\n', {flag: 'wx'});
    fs.renameSync(temporary, path.join(directory, 'state.json'));
  }
  function previous(directory, requestId, stage, inputHash) {
    let state;
    try {state = read(path.join(directory, 'state.json'));} catch {invalid();}
    if (state.schema !== 'aisep-requirements-workflow-operation/1' || state.requestId !== requestId || state.stage !== stage) invalid();
    if (state.inputHash !== inputHash) throw workflowError('WORKFLOW_REQUEST_CONFLICT', 'This request and stage already belong to different exact input.');
    loadContent(state.inputHash);
    if (state.status === 'succeeded') return {found: true, value: loadContent(state.outputHash)};
    if (state.status === 'failed') throw workflowError('WORKFLOW_PREVIOUS_FAILURE', 'This exact operation previously failed; its retained failure cannot be replayed as success.',
      [{code: 'WORKFLOW_PREVIOUS_FAILURE', previousCode: state.error?.code ?? 'WORKFLOW_OPERATION_FAILED',
        ...(state.error?.retryable === true ? {retryable: true} : {})}]);
    if (state.status !== 'running') invalid();
    if (!Number.isSafeInteger(state.pid) || state.pid <= 0) invalid();
    let alive = false;
    try {process.kill(state.pid, 0); alive = true;} catch (error) {alive = error.code === 'EPERM';}
    throw workflowError(alive ? 'WORKFLOW_OPERATION_IN_PROGRESS' : 'WORKFLOW_OPERATION_INTERRUPTED',
      alive ? 'This exact operation is owned by another active execution.' : 'The prior execution ended before recording a completed operation.');
  }
  async function run(requestId, stage, input, operation, {canRetryFailure} = {}) {
    if (typeof requestId !== 'string' || !requestId.trim() || requestId.length > 200
      || typeof stage !== 'string' || !stage.trim() || stage.length > 100 || typeof operation !== 'function') {
      throw workflowError('WORKFLOW_STORE_INVALID', 'A durable operation requires bounded request/stage identities and an operation.');
    }
    const frozenInput = clone(input), inputHash = canonicalHash(frozenInput), key = canonicalHash({requestId, stage});
    const activeKey = owner + ':' + key, existing = active.get(activeKey);
    if (existing) {
      if (existing.inputHash !== inputHash) throw workflowError('WORKFLOW_REQUEST_CONFLICT', 'An active request and stage already belong to different exact input.');
      return clone(await existing.promise);
    }
    const directory = path.join(operations, key);
    try {fs.mkdirSync(directory);} catch (error) {
      if (error.code !== 'EEXIST') throw error;
      return clone(previous(directory, requestId, stage, inputHash).value);
    }
    const state = {schema: 'aisep-requirements-workflow-operation/1', requestId, stage, inputHash,
      status: 'running', pid: process.pid, startedAt: new Date().toISOString()};
    content(frozenInput); saveState(directory, state);
    const promise = Promise.resolve().then(async () => {
      try {
        const result = clone(await operation());
        const outputHash = content(result);
        saveState(directory, {...state, status: 'succeeded', completedAt: new Date().toISOString(), outputHash});
        return result;
      } catch (cause) {
        const code = safeCode(cause?.code) ? cause.code : 'WORKFLOW_OPERATION_FAILED';
        const error = isWorkflowError(cause) ? cause : workflowError(code, 'The workflow operation failed; arbitrary exception text is withheld.');
        saveState(directory, {...state, status: 'failed', completedAt: new Date().toISOString(),
          error: {code, message: error.message, diagnostics: clone(error.diagnostics),
            ...(canRetryFailure?.(cause) === true ? {retryable: true} : {})}});
        throw error;
      } finally {active.delete(activeKey);}
    });
    active.set(activeKey, {inputHash, promise});
    return clone(await promise);
  }
  function appendCall(record) {
    const value = clone(record), hash = content(value);
    let sequence = fs.readdirSync(calls).filter(name => /^\d{8}\.json$/.test(name)).length + 1;
    // Exclusive creation is also the allocation fence for another store instance or process.
    for (let attempt = 0; attempt < 100; attempt++, sequence++) {
      const entry = {schema: 'aisep-requirements-workflow-call-reference/1', sequence, hash};
      try {
        fs.writeFileSync(path.join(calls, String(sequence).padStart(8, '0') + '.json'), JSON.stringify(entry) + '\n', {flag: 'wx'});
        return entry;
      } catch (error) {if (error.code !== 'EEXIST') throw error;}
    }
    throw workflowError('WORKFLOW_STORE_BUSY', 'Concurrent call allocation exceeded its bounded retry allowance.');
  }
  function readCalls() {
    return fs.readdirSync(calls).filter(name => /^\d{8}\.json$/.test(name)).sort().map(name => {
      let entry;
      try {entry = read(path.join(calls, name));} catch {invalid();}
      if (entry.schema !== 'aisep-requirements-workflow-call-reference/1' || String(entry.sequence).padStart(8, '0') + '.json' !== name) invalid();
      return loadContent(entry.hash);
    });
  }
  function readCompletedOperations(stagePrefix = '') {
    if (typeof stagePrefix !== 'string' || stagePrefix.length > 100)
      throw workflowError('WORKFLOW_STORE_INVALID', 'Use a bounded native operation stage prefix.');
    const result = [];
    for (const entry of fs.readdirSync(operations, {withFileTypes: true})) {
      if (!entry.isDirectory() || !HASH.test(entry.name)) invalid();
      let state;
      try {state = read(path.join(operations, entry.name, 'state.json'));} catch(error) {
        // run() first allocates the directory, then publishes state atomically.
        // A not-yet-published/interrupted allocation is not a completed result.
        if(error.code==='ENOENT')continue;
        invalid();
      }
      if (state.schema !== 'aisep-requirements-workflow-operation/1'
        || typeof state.requestId !== 'string' || typeof state.stage !== 'string'
        || canonicalHash({requestId: state.requestId, stage: state.stage}) !== entry.name
        || !['running', 'failed', 'succeeded'].includes(state.status)) invalid();
      if (state.status !== 'succeeded' || !state.stage.startsWith(stagePrefix)) continue;
      result.push({requestId: state.requestId, stage: state.stage,
        input: loadContent(state.inputHash), output: loadContent(state.outputHash)});
    }
    return result;
  }
  return {run, appendCall, readCalls, readCompletedOperations, putContent: content, readContent: loadContent};
}
