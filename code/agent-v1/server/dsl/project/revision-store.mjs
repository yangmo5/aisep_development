import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {hashBytes} from '../hash.mjs';

const queues = new Map();
const digest = value => hashBytes(JSON.stringify(value));
const filePattern = /^state-[1-9][0-9]*-[a-f0-9-]{36}\.json$/;

export class ProjectError extends Error {
  constructor(code, message = code, details = {}) {super(`${code}: ${message}`); this.name = 'ProjectError'; this.code = code; Object.assign(this, details);}
}

export function cloneJSON(value) {
  const seen = new Set(); let objects = 0;
  function visit(item, depth = 0) {
    if (item === null || typeof item === 'string' || typeof item === 'boolean') return;
    if (typeof item === 'number' && Number.isSafeInteger(item) && !Object.is(item, -0)) return;
    if (!item || typeof item !== 'object' || depth > 256 || seen.has(item)) throw new ProjectError('PROJECT_INPUT_INVALID', 'Acyclic JSON values are required');
    if (++objects > 250000 || !Array.isArray(item) && ![Object.prototype, null].includes(Object.getPrototypeOf(item))) throw new ProjectError('PROJECT_INPUT_INVALID', 'Plain JSON objects are required');
    if (Object.getOwnPropertySymbols(item).length || Array.isArray(item) && Object.keys(item).length !== item.length) throw new ProjectError('PROJECT_INPUT_INVALID', 'Dense JSON arrays and string keys are required');
    seen.add(item);
    for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(item))) {
      if (Array.isArray(item) && key === 'length') continue;
      if (!descriptor.enumerable || descriptor.get || descriptor.set) throw new ProjectError('PROJECT_INPUT_INVALID', 'JSON properties must be enumerable data');
      visit(descriptor.value, depth + 1);
    }
    seen.delete(item);
  }
  visit(value);
  const encoded = JSON.stringify(value);
  if (Buffer.byteLength(encoded) > 32 * 1024 * 1024) throw new ProjectError('PROJECT_INPUT_INVALID', 'Project snapshot exceeds 32 MiB');
  return JSON.parse(encoded);
}

function flushWrite(file, bytes) {
  const descriptor = fs.openSync(file, 'wx');
  try {fs.writeFileSync(descriptor, bytes); fs.fsyncSync(descriptor);} finally {fs.closeSync(descriptor);}
}
function flushDirectory(directory) {
  // Windows does not expose directory fsync through this API. File flushes and rename still apply.
  if (process.platform === 'win32') return;
  const descriptor = fs.openSync(directory, 'r');
  try {fs.fsyncSync(descriptor);} finally {fs.closeSync(descriptor);}
}

export function createRevisionStore({directory}) {
  if (typeof directory !== 'string' || !directory) throw new ProjectError('PROJECT_INPUT_INVALID', 'Store directory is required');
  directory = path.resolve(directory);
  const queueKey = process.platform === 'win32' ? directory.toLowerCase() : directory;
  const statesDirectory = path.join(directory, 'states'), pointerFile = path.join(directory, 'current.json'), identityFile = path.join(directory, 'identity.json');
  const corrupt = message => {throw new ProjectError('PROJECT_STORE_CORRUPT', message);};
  function readChain() {
    const hasIdentity = fs.existsSync(identityFile), hasPointer = fs.existsSync(pointerFile);
    if (!hasIdentity && !hasPointer) return [];
    if (!hasIdentity || !hasPointer) return corrupt('Committed store identity or current pointer is missing');
    try {
      const identity = JSON.parse(fs.readFileSync(identityFile, 'utf8'));
      const pointer = JSON.parse(fs.readFileSync(pointerFile, 'utf8'));
      if (identity.schema !== 'aisep-project-store/1' || typeof identity.id !== 'string' || pointer.schema !== 'aisep-project-pointer/1' || digest(pointer.payload) !== pointer.checksum) return corrupt('Store identity or pointer checksum differs');
      const chain = [], seen = new Set(); let reference = pointer.payload;
      while (reference) {
        if (chain.length >= 10000 || !filePattern.test(reference.file || '') || !Number.isSafeInteger(reference.revision) || reference.revision < 1 || seen.has(reference.file)) return corrupt('Invalid history reference');
        seen.add(reference.file);
        const bytes = fs.readFileSync(path.join(statesDirectory, reference.file));
        if (hashBytes(bytes) !== reference.stateHash) return corrupt('Immutable state bytes differ');
        const envelope = JSON.parse(bytes.toString('utf8')), payload = envelope.payload;
        if (envelope.schema !== 'aisep-project-state/1' || digest(payload) !== envelope.checksum || payload.storeId !== identity.id || payload.revision !== reference.revision || typeof payload.operation !== 'string' || typeof payload.recordedAt !== 'string' || !Object.hasOwn(payload, 'state')) return corrupt('State checksum or identity differs');
        if (payload.revision === 1 ? payload.previous !== null : payload.previous?.revision !== payload.revision - 1) return corrupt('History revision sequence differs');
        cloneJSON(payload.state);
        chain.push({...payload, stateHash: reference.stateHash, file: reference.file});
        reference = payload.previous;
      }
      return chain.reverse();
    } catch (error) {
      if (error.code === 'PROJECT_STORE_CORRUPT') throw error;
      return corrupt(`Cannot read committed history: ${error.message}`);
    }
  }
  function read() {
    const latest = readChain().at(-1);
    return latest ? cloneJSON(latest) : {revision: 0, state: null, stateHash: null};
  }
  async function transact(expectedRevision, operation, mutator) {
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw new ProjectError('EXPECTED_REVISION_REQUIRED', 'A nonnegative integer expectedRevision is mandatory');
    if (typeof operation !== 'string' || !operation || typeof mutator !== 'function') throw new ProjectError('PROJECT_INPUT_INVALID', 'Operation and mutator are required');
    const previousQueue = queues.get(queueKey) ?? Promise.resolve();
    const pending = previousQueue.catch(() => {}).then(async () => {
      const current = read();
      if (current.revision !== expectedRevision) throw new ProjectError('REVISION_CONFLICT', 'Refresh the current project revision', {currentRevision: current.revision, expectedRevision});
      const changed = await mutator(cloneJSON(current.state), cloneJSON(current));
      if (!changed || !Object.hasOwn(changed, 'state')) throw new ProjectError('PROJECT_INPUT_INVALID', 'Mutation must return a state');
      const nextState = cloneJSON(changed.state), result = cloneJSON(changed.result ?? {});
      fs.mkdirSync(statesDirectory, {recursive: true});
      if (!fs.existsSync(identityFile)) flushWrite(identityFile, JSON.stringify({schema: 'aisep-project-store/1', id: randomUUID()}));
      const identity = JSON.parse(fs.readFileSync(identityFile, 'utf8'));
      const revision = current.revision + 1;
      const payload = {storeId: identity.id, revision, previous: current.revision ? {file: current.file, stateHash: current.stateHash, revision: current.revision} : null, operation, recordedAt: new Date().toISOString(), state: nextState};
      const bytes = JSON.stringify({schema: 'aisep-project-state/1', payload, checksum: digest(payload)}) + '\n';
      const file = `state-${revision}-${randomUUID()}.json`, stateHash = hashBytes(bytes);
      flushWrite(path.join(statesDirectory, file), bytes);
      flushDirectory(statesDirectory);
      const pointerPayload = {file, revision, stateHash};
      const temporary = path.join(directory, `current-${randomUUID()}.tmp`);
      try {
        flushWrite(temporary, JSON.stringify({schema: 'aisep-project-pointer/1', payload: pointerPayload, checksum: digest(pointerPayload)}) + '\n');
        fs.renameSync(temporary, pointerFile);
        flushDirectory(directory);
      } finally {if (fs.existsSync(temporary)) fs.unlinkSync(temporary);}
      return {revision, ...result};
    });
    queues.set(queueKey, pending);
    try {return await pending;} finally {if (queues.get(queueKey) === pending) queues.delete(queueKey);}
  }
  return {directory, read, history: () => cloneJSON(readChain()), transact};
}
