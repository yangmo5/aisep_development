import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { testContract } from '../runtime/replay.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { contract, externDir } from './local.mjs';

// Keep SQLite and the synchronous sandbox deadline together off the HTTP thread.
if (!isMainThread && workerData?.kernel) {
  const { expectation, ...options } = workerData.kernel;
  if (expectation && (options.filename !== ':memory:' || !options.scenarioId)) throw new Error('Isolated data required');
  const spec = expectation ? testContract(contract, expectation) : contract;
  const kernel = openKernel(spec, { ...options, externDir, now:expectation?.now });
  parentPort.on('message', ({ seq, method, args }) => {
    if (method === 'close') {
      kernel.close();
      parentPort.close();
      return;
    }
    try {
      const result = kernel[method](...args);
      parentPort.postMessage({ seq, result });
    } catch { parentPort.postMessage({ seq, failed:true }); }
  });
  parentPort.postMessage({ seq:0 });
}

async function connect(kernel) {
  const worker = new Worker(new URL(import.meta.url), { workerData:{ kernel }, execArgv:[], env:{} });
  const pending = new Map();
  let serial = 0, stopped = false;
  const ready = Promise.withResolvers();
  pending.set(0, ready);
  function stop() {
    stopped = true;
    for (const task of pending.values()) task.reject(new Error('Kernel unavailable'));
    pending.clear();
  }
  worker.on('message', ({ seq, result, failed }) => {
    const task = pending.get(seq);
    pending.delete(seq);
    if (failed) task?.reject(new Error('Operation failed'));
    else task?.resolve(result);
  });
  worker.on('error', stop);
  const exited = new Promise(resolve => worker.once('exit', () => { stop(); resolve(); }));
  await ready.promise;
  return {
    get running() { return !stopped; },
    get size() { return pending.size; },
    call(method, args) {
      if (stopped || pending.size >= 128) throw new Error('Kernel unavailable');
      const task = Promise.withResolvers();
      pending.set(++serial,task);
      worker.postMessage({ seq:serial, method, args });
      return task.promise;
    },
    close() {
      if (!stopped) worker.postMessage({method:'close'});
      return exited;
    },
  };
}

export async function openWorkers(options) {
  const writer = await connect(options), readers = [];
  let closing;
  const close = () => closing ??= (async () => {
    // Drain and close read-only workers sequentially before the writer closes SQLite WAL
    // to prevent concurrent multi-thread isolate/handle teardown races on Windows.
    for (const reader of readers) await reader.close();
    await writer.close();
  })();
  try {
    // A replay owns one in-memory connection. On disk reads observe committed snapshots.
    if (options.filename !== ':memory:') {
      readers.push(await connect({ ...options, readOnly:true }));
      readers.push(await connect({ ...options, readOnly:true }));
    }
    return {
      close,
      call(method, ...args) {
        if (closing) throw new Error('Kernel unavailable');
        if (method === 'command' || !readers.length) return writer.call(method,args);
        // Exit clears the queue. Only fresh reads may be routed to a surviving reader.
        const live = readers.filter(reader => reader.running);
        if (!live.length) throw new Error('Kernel unavailable');
        return live.reduce((a,b) => a.size <= b.size ? a : b).call(method,args);
      },
    };
  } catch (error) { await close(); throw error; }
}
