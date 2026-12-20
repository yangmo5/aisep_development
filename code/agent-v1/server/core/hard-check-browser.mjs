// Observe browser launch failures without changing the owning checker or its probes.
import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {performance} from 'node:perf_hooks';

const text = (value, limit = 2048) => typeof value === 'string' ? value.slice(0, limit) : undefined;
const optionNames = ['chromePath', 'port', 'userDataDir', 'timeoutMs', 'loadTimeoutMs', 'launchTimeoutMs'];

function observedOptions(options) {
  const result = {};
  for (const key of optionNames) {
    const value = options?.[key];
    if (typeof value === 'string') result[key] = text(value, 4096);
    else if (typeof value === 'number' && Number.isFinite(value)) result[key] = value;
  }
  return result;
}

function causeChain(error) {
  const result = [], seen = new Set();
  let current = error;
  while (current !== undefined && current !== null && result.length < 12 && !seen.has(current)) {
    seen.add(current);
    const record = {name: text(current?.name, 128) ?? 'Error',
      message: text(current?.message) ?? text(String(current))};
    for (const key of ['code', 'errno', 'syscall', 'address', 'port']) {
      const value = current?.[key];
      if (typeof value === 'string') record[key] = text(value, 256);
      else if (typeof value === 'number' && Number.isFinite(value)) record[key] = value;
    }
    // Native fetch can aggregate connection errors before attaching its cause.
    if (Array.isArray(current?.errors)) record.errors = current.errors.slice(0, 8).map(item => ({
      name: text(item?.name, 128) ?? 'Error', message: text(item?.message) ?? text(String(item)),
      ...(typeof item?.code === 'string' ? {code: text(item.code, 256)} : {}),
      ...(typeof item?.address === 'string' ? {address: text(item.address, 256)} : {}),
      ...(Number.isFinite(item?.port) ? {port: item.port} : {}),
    }));
    result.push(record);
    current = current?.cause;
  }
  return result;
}

async function launchFailure(error, {diagnosticDirectory, startedAt, started, options}) {
  const failedAt = new Date().toISOString();
  const failure = new Error(error?.message || 'The actual hard-check browser could not be launched.', {cause: error});
  failure.code = error?.code ?? 'HARD_CHECK_BROWSER_LAUNCH_FAILED';
  if (typeof error?.fixHint === 'string') failure.fixHint = error.fixHint;
  if (Number.isInteger(error?.status)) failure.status = error.status;
  const record = {schema: 'aisep-hard-check-browser-launch-failure/1', startedAt, failedAt,
    elapsedMs: Math.max(0, Math.round(performance.now() - started)),
    options: observedOptions(options), causes: causeChain(error)};
  try {
    await fs.mkdir(diagnosticDirectory, {recursive: true});
    const name = 'launch-failure-' + failedAt.replace(/[:.]/gu, '-') + '-' + randomUUID() + '.json';
    const file = path.join(diagnosticDirectory, name);
    await fs.writeFile(file, JSON.stringify(record, null, 2) + '\n', {flag: 'wx'});
    failure.diagnosticPath = file;
  } catch (archiveError) {
    failure.diagnosticError = causeChain(archiveError);
  }
  return failure;
}

/** Use input.browserOptions exactly; callers own any launch-timeout hypothesis. */
export async function runHardChecksWithObservedBrowser({runHardChecks, openBrowser, input = {}, diagnosticDirectory} = {}) {
  if (typeof runHardChecks !== 'function' || typeof openBrowser !== 'function') {
    throw new TypeError('The actual browser opener and owning hard checker are required.');
  }
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      typeof diagnosticDirectory !== 'string' || !path.isAbsolute(diagnosticDirectory)) {
    throw new TypeError('A checker input object and absolute diagnostic directory are required.');
  }
  const options = input.browserOptions ?? {};
  const startedAt = new Date().toISOString(), started = performance.now();
  let handle, operationError;
  try {
    try {
      handle = await openBrowser(options);
      if (!handle?.session || typeof handle.close !== 'function') {
        throw Object.assign(new Error('The actual browser opener returned an incomplete session handle.'),
          {code: 'HARD_CHECK_BROWSER_HANDLE_INVALID'});
      }
    } catch (error) {
      throw await launchFailure(error, {diagnosticDirectory, startedAt, started, options});
    }
    return await runHardChecks({...input, browser: handle.session});
  } catch (error) {
    operationError = error;
    throw error;
  } finally {
    if (typeof handle?.close === 'function') {
      try { await handle.close(); }
      catch (cleanupError) {
        if (!operationError) throw cleanupError;
        throw new AggregateError([operationError, cleanupError],
          'Hard checks failed and the actual browser could not be closed.', {cause: operationError});
      }
    }
  }
}
