export function createParallelSlots(limit) {
  let active = 0;
  const waiters = new Set();

  function acquire(signal) {
    if (signal?.aborted) return Promise.reject(signal.reason);
    if (active < limit) {
      active++;
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      function grant() {
        waiters.delete(grant);
        signal?.removeEventListener('abort', cancel);
        resolve();
      }
      function cancel() {
        waiters.delete(grant);
        reject(signal.reason);
      }
      waiters.add(grant);
      signal?.addEventListener('abort', cancel, {once: true});
    });
  }

  function release() {
    const next = waiters.values().next().value;
    if (next) next();
    else active--;
  }

  return {acquire, release};
}
