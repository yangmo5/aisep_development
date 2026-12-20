/** A private, serial transaction store. Its only publication is a cloned snapshot. */
export function createFixtureStore(seed) {
  let state = structuredClone(seed);
  let tail = Promise.resolve();
  let locked = false;
  return Object.freeze({
    snapshot() { return structuredClone(state); },
    enqueue(callback) {
      const pending = tail.then(async () => {
        locked = true;
        try { return await callback(); }
        finally { locked = false; }
      });
      tail = pending.catch(() => {});
      return pending;
    },
    commit(next, expectedRevision) {
      if (!locked) throw new Error('COMMIT_OUTSIDE_TRANSACTION');
      if (state.revision !== expectedRevision) return false;
      if (next.revision !== expectedRevision + 1) throw new Error('INVALID_NEXT_REVISION');
      const replacement = structuredClone(next);
      state = replacement;
      return true;
    },
  });
}
