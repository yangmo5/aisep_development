import { createContext, runInContext, SourceTextModule } from 'node:vm';
import { workerData } from 'node:worker_threads';

const { buffer, source, data } = workerData;
const signal = new Int32Array(buffer, 0, 1);
function publish(result) {
  const bytes = new TextEncoder().encode(JSON.stringify(result));
  buffer.grow(bytes.length + 4);
  new Uint8Array(buffer, 4).set(bytes);
  Atomics.store(signal, 0, 1);
  Atomics.notify(signal, 0);
}

// Reject values that would disappear or change type in JSON, even in nested sets.
function checkData(value) {
  if (value === null || ['string', 'boolean'].includes(typeof value) || Number.isSafeInteger(value)) return;
  if (Array.isArray(value)) {
    if (Object.keys(value).length !== value.length) throw new TypeError();
    for (const item of value) checkData(item);
  } else if (typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    for (const item of Object.values(value)) checkData(item);
  } else throw new TypeError();
}

try {
  const context = createContext(Object.create(null), { codeGeneration: { strings: false, wasm: false } });
  // Allocate even the argument and all of its prototypes inside the guest realm.
  const ctx = runInContext(`JSON.parse(${JSON.stringify(data)})`, context);
  const mod = new SourceTextModule(source, { context });
  await mod.link(() => { throw new TypeError(); });
  await mod.evaluate();
  const result = mod.namespace.default(ctx);
  try {
    const value = structuredClone(result);
    checkData(value);
    publish({ value });
  } catch {
    publish({ code: 'EXTERN_RESULT' });
  }
} catch {
  publish({ code: 'EXTERN_THROW' });
}
