import { join } from 'node:path';
import { readJsonFile, writeJsonAtomic } from '../store.mjs';
import { digest } from '../../kernel/runtime/storage.mjs';

const fail = code => { throw Object.assign(new Error(code), { code }); };

// Request receipts are separate from the conversation journal: polling or
// requesting a stop must not change the base being used by a running turn.
export function createConversationRequests(root) {
  const file = join(root, 'requests.json');
  let records = readJsonFile(file, []);
  if (!Array.isArray(records)) records = [];
  const find = id => records.find(item => item.requestId === id);
  const save = () => writeJsonAtomic(file, records);
  function matching(id, scope) {
    if (!scope || typeof scope !== 'object' || Array.isArray(scope)) fail('REQUEST_SCOPE');
    const record = find(id);
    if (record && digest(record.scope) !== digest(scope)) fail('REQUEST_SCOPE');
    return record;
  }
  function begin(requestId, scope) {
    if (matching(requestId, scope)) fail('REQUEST_FINISHED');
    const now = new Date().toISOString();
    records.push({ requestId, scope, status: 'running', startedAt: now, updatedAt: now });
    save();
  }
  function update(requestId, status, fields = {}) {
    const record = find(requestId);
    if (!record) return;
    Object.assign(record, fields, { status, updatedAt: new Date().toISOString() });
    save();
  }
  function noteLate(requestId, trialWork) {
    const record = find(requestId);
    if (record) update(requestId, record.status, { trialWork, lateSettledAt:new Date().toISOString() });
  }
  function status(requestId, scope, active, turns) {
    const record = matching(requestId, scope);
    if (!record) return { status: 'unknown' };
    const committed = turns.some(turn => turn.requestId === requestId);
    const state = committed ? 'committed' : active?.requestId === requestId ? record.status
      : ['running', 'stop_requested'].includes(record.status) ? 'unknown' : record.status;
    const { startedAt, updatedAt, stopRequestedAt, stoppedAt, trialWork, lateSettledAt, error, localClosed } = record;
    return { status: state, startedAt, updatedAt, ...(stoppedAt && { stoppedAt }),
      ...(stopRequestedAt && { stopRequestedAt }),
      ...(trialWork && { trialWork }), ...(lateSettledAt && { lateSettledAt }),
      ...(error && { error }),
      ...(state === 'unknown' && localClosed === true && { localClosed:true }),
      ...(active?.requestId === requestId && {
        steps: structuredClone(active.workSteps),
        ...(active.interimUnderstanding && { interimUnderstanding: structuredClone(active.interimUnderstanding) }),
      }) };
  }
  return { matching, begin, update, noteLate, status };
}

// The model adapter does not yet pass this signal to the upstream transport.
// Stop awaiting it locally and prevent a late result from resuming the turn.
export function untilStopped(promise, signal) {
  if (signal.aborted) return Promise.reject(Object.assign(new Error('REQUEST_STOPPED'), { code: 'REQUEST_STOPPED' }));
  return new Promise((resolve, reject) => {
    const stopped = () => reject(Object.assign(new Error('REQUEST_STOPPED'), { code: 'REQUEST_STOPPED' }));
    signal.addEventListener('abort', stopped, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', stopped));
  });
}
