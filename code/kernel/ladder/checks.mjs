import { isDeepStrictEqual } from 'node:util';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { openKernel } from '../runtime/runtime.mjs';
import { rowHashes } from '../row-hashes.mjs';

// Callers execute every read under the same identity, including queries that may return ROLE.
export function unionReads(queries, results, outside = false) {
  const rows = new Map();
  let allowed = false;
  for (const [index, result] of results.entries()) {
    if (result.status === 'denied' && result.code === 'ROLE') continue;
    if (result.status !== 'ok') return result;
    allowed = true;
    const { field } = queries[index];
    for (const row of result.rows) rows.set(row._id, { id: row._id, text: row[field] });
  }
  if (!allowed && !outside) return results[0];
  return { status: 'ok', rows: [...rows.values()].sort((a, b) => a.id - b.id) };
}

export function checkOperation({ kernel, filename, binding, saved }, step) {
  function lookup(key) {
    if (!saved.has(key)) throw new Error(`No record for ${key}`);
    return saved.get(key);
  }
  const actor = binding.actors[step.by];
  if (step.do) {
    const { id, input } = binding.actions[step.do];
    const value = step.target ? lookup(step.target).id : step.text;
    const before = step.reject && rowHashes(filename);
    const actual = kernel.command(id, actor, { [input]: value });
    if (step.reject) {
      const unchanged = isDeepStrictEqual(before, rowHashes(filename));
      const rejected = step.target ? actual.status === 'denied' && actual.code === 'GUARD' :
        (actual.status === 'denied' && ['GUARD','ENSURES','INVARIANT'].includes(actual.code)) ||
        (step.reject !== 'rule' && actual.status === 'invalid' && actual.code === 'TYPE');
      return { actual, unchanged, passed: rejected && unchanged };
    }
    const passed = actual.status === 'ok' && Number.isSafeInteger(actual.id) &&
      (step.target ? actual.id === value : ![...saved.values()].some(row => row.id === actual.id));
    if (passed && step.save) saved.set(step.save, { id: actual.id, text: step.text });
    return { actual, passed };
  }
  const id = step.detail ? lookup(step.detail).id : undefined;
  const byId = (a, b) => a.id - b.id;
  const expected = (step.list ?? (step.visible ? [step.detail] : [])).map(lookup).sort(byId);
  const results = binding.queries.map(q => kernel.query(q.id, actor, {}, { id }));
  const result = unionReads(binding.queries, results, step.outside);
  if (result.status !== 'ok') return { passed: false, expected, actual: result };
  const actual = result.rows;
  return { expected, actual, passed: isDeepStrictEqual(expected, actual) };
}

// Expected records come only from frozen text and IDs returned by successful creates.
export function verify({ dir, level, contract, externDir, binding, saved = new Map() }) {
  const filename = join(dir, 'checks.sqlite');
  const open = () => openKernel(contract, { filename, externDir });
  let kernel = open();
  try {
    const results = level.checks.map(step => {
      try {
        if (step.reopen) {
          kernel.close();
          kernel = open();
          return { step, passed: true };
        }
        return { step, ...checkOperation({ kernel, filename, binding, saved }, step) };
      }
      catch (e) { return { step, passed: false, error: String(e) }; }
    });
    writeFileSync(join(dir, 'checks.json'), JSON.stringify(results, null, 2) + '\n');
    return { passed: results.filter(r => r.passed).length, total: results.length };
  } finally { kernel.close(); }
}
