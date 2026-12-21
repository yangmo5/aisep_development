import assert from 'node:assert/strict';
import test from 'node:test';
import { archivePlanForCurrentSources, archiveSourceMap } from '../ladder/l4/archive-source-map.mjs';

const current = [
  { id: 'cur-request', text: 'make a tool' },
  { id: 'cur-question', text: 'who can use it?' },
  { id: 'cur-answer', text: 'the owner can use it\nadmins can review it' },
];
const archived = [
  { id: 'old-request', text: 'make a tool' },
  { id: 'old-question', text: 'who can use it?' },
  { id: 'old-answer', text: 'the owner can use it\nadmins can review it' },
];

test('maps exact historical sources and remaps plans to current ids without assuming s1 names', () => {
  const map = archiveSourceMap(current, archived);
  assert.deepEqual([...map.entries()], [
    ['old-request', [0]],
    ['old-question', [1]],
    ['old-answer', [2]],
  ]);
  const plan = archivePlanForCurrentSources(JSON.stringify({
    scenarios: [{ id: 'one', sources: ['old-answer', 'old-request'] }],
  }), map, current);
  assert.deepEqual(JSON.parse(plan), {
    scenarios: [{ id: 'one', sources: ['cur-request', 'cur-answer'] }],
  });
});

test('maps the one known grouped answer source losslessly', () => {
  const groupedCurrent = [
    { id: 's1', text: 'request' },
    { id: 's2', text: 'question one' },
    { id: 's3', text: 'answer one' },
    { id: 's4', text: 'question two' },
    { id: 's5', text: 'answer two' },
  ];
  const groupedArchived = [
    { id: 'request', text: 'request' },
    { id: 'question-1', text: 'question one' },
    { id: 'answers', text: 'answer one\nquestion two\nanswer two' },
  ];
  const map = archiveSourceMap(groupedCurrent, groupedArchived);
  assert.deepEqual([...map.entries()], [
    ['request', [0]],
    ['question-1', [1]],
    ['answers', [2, 3, 4]],
  ]);
});

test('rejects ambiguous or lossy source lists', () => {
  assert.equal(archiveSourceMap(
    [{ id: 'a', text: 'same' }, { id: 'b', text: 'same' }],
    [{ id: 'old', text: 'same' }],
  ), null);
  assert.equal(archiveSourceMap(
    [{ id: 'a', text: 'one' }, { id: 'b', text: 'two' }],
    [{ id: 'old', text: 'one' }],
  ), null);
  assert.equal(archiveSourceMap(
    [{ id: 'a', text: 'one', options: [] }],
    [{ id: 'old', text: 'one' }],
  ), null);
  assert.equal(archiveSourceMap(
    [{ id: 'a', text: 'one' }],
    [{ id: 'old', text: 'one' }, { id: 'old', text: 'two' }],
  ), null);
});

test('fails closed on unknown, duplicate or multiply mapped archived ids', () => {
  const map = archiveSourceMap(current, archived);
  assert.throws(() => archivePlanForCurrentSources(
    JSON.stringify({ scenarios: [{ sources: ['missing'] }] }), map, current,
  ), /Unknown archived source id/);
  assert.throws(() => archivePlanForCurrentSources(
    JSON.stringify({ scenarios: [{ sources: ['old-request', 'old-request'] }] }), map, current,
  ), /duplicate/);
  assert.throws(() => archivePlanForCurrentSources(
    JSON.stringify({ scenarios: [{ sources: 'old-request' }] }), map, current,
  ), /sources/);
});
