import assert from 'node:assert/strict';
import { test } from 'node:test';
import { matchesExpectations } from '../ladder/replay-outputs.mjs';

const archive = (batch, run, stage, call, error) => ({ batch, run, stage, call, error });
test('the historical gate requires every call, rejecting only documented negative cases', () => {
  const original = [
    archive('live-2', 1, 'ui', 3), archive('live-2', 1, 'binding', 4, 'BINDING_INVALID'),
    ...[2, 3].flatMap(run => [archive('live-2', run, 'ui', 3), archive('live-2', run, 'binding', 4),
      archive('live-2', run, 'ui', 6, 'OUTPUT_TRUNCATED'), archive('live-2', run, 'ui', 7, run === 2 ? 'OUTPUT_TRUNCATED' : undefined)]),
    archive('live-3', 1, 'ui', 3), archive('live-3', 1, 'ui', 4), archive('live-3', 1, 'binding', 5, 'BINDING_INVALID'),
    ...[3,4,7,8].map(n => archive('live-3', 2, 'ui', n)), ...[5,9].map(n => archive('live-3', 2, 'binding', n)),
    ...[4,5,8,9].map(n => archive('live-3', 3, 'ui', n)), archive('live-3', 3, 'binding', 6),
  ];
  assert.equal(matchesExpectations(original), true);
  assert.equal(matchesExpectations(original.slice(1)), false);
  assert.equal(matchesExpectations([...original.slice(1), original[2]]), false);
  for (const record of original) {
    const rows = original.map(item => item === record ? { ...item, error: record.error ? undefined : 'UNEXPECTED' } : item);
    assert.equal(matchesExpectations(rows), false);
  }
});
