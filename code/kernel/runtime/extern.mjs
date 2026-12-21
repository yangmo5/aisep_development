import { readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Worker } from 'node:worker_threads';

// Only names already bound by the contract schema reach the filesystem.
export function loadExterns(operations, directory) {
  const sources = new Map();
  for (const { impl } of operations) {
    if (!impl || !directory || sources.has(impl.extern)) continue;
    try {
      const root = realpathSync(directory);
      const file = realpathSync(join(root, `${impl.extern}.mjs`));
      if (dirname(file) === root) sources.set(impl.extern, readFileSync(file, 'utf8'));
    } catch {
      // Missing implementations stay unavailable. Never substitute native effects.
    }
  }
  return sources;
}

// The caller owns a synchronous SQLite transaction. Publish only UTF-8 JSON and
// a completion flag across the thread boundary, never a database or host callback.
export function runExtern(source, { actor, input, now }, queries) {
  if (!source) return { code: 'EXTERN' };
  const buffer = new SharedArrayBuffer(4, { maxByteLength: 32 * 1024 * 1024 });
  const signal = new Int32Array(buffer, 0, 1);
  const data = JSON.stringify({ actor: { id: actor.id, roles: actor.roles, attrs: actor.attrs }, input, now, queries });
  const worker = new Worker(new URL('./extern-worker.mjs', import.meta.url), {
    workerData: { buffer, source, data }, env: {}, execArgv: ['--experimental-vm-modules', '--no-warnings'],
    resourceLimits: { maxOldGenerationSizeMb: 32, maxYoungGenerationSizeMb: 8, stackSizeMb: 2 },
  });
  // A worker that exits before signalling cannot supply a result.
  worker.on('error', () => {});
  try {
    if (Atomics.wait(signal, 0, 0, 1000) === 'timed-out') return { code: 'EXTERN_TIMEOUT' };
    return JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4)));
  } finally {
    void worker.terminate();
  }
}
