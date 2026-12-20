// Read the saved measurements without starting Studio, submitting requests or changing projects.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read = name => readFileSync(new URL(name, import.meta.url), 'utf8').trim();
const json = name => JSON.parse(read(name));
const before = json('before.json'), after = json('after.json'), live = json('live.json');
assert.equal(before.length, 10);
assert.equal(after.length, 10);
const originals = json('../2026-12-15-activities/showcase.json');
assert.equal(originals.length, 8);
assert.equal(live.length, 16);
for (const width of [1440, 1280]) {
  const old = task => before.find(row => row.width === width && row.task === task);
  assert.equal(old('trial').chat, 0);
  assert.equal(old('review').tabs.length, 5);
  assert.equal(old('review').chatActions.length, 4);
  const views = after.filter(row => row.width === width);
  assert.deepEqual(views.map(row => row.task).sort(), ['board','intro','list','review','trial']);
  for (const row of views) {
    assert.ok(row.projectList && row.overflow === 0 && !row.errors.length && !row.posts.length);
    if (row.task === 'intro') continue;
    assert.deepEqual(row.tabs, ['prototype','understanding']);
    assert.ok(!row.chatActions.length && row.canvas > row.chat && row.chat > 300);
    assert.ok(row.chatOverflow <= 1 && row.canvasOverflow <= 1);
    assert.equal(row.reviewOnRight, row.task === 'review');
    assert.equal(row.reviewControls, row.reviewOnRight ? 0 : 1);
  }
  const expected = views.find(row => row.task === 'trial');
  for (const {id} of originals) {
    const row = live.find(item => item.id === id && item.width === width);
    assert.ok(row.title && !row.errors.length && !row.posts.length && !row.clips.length);
    assert.equal(row.chatControls, 0);
    assert.ok(row.overflow <= 1);
    assert.deepEqual([row.chatWidth,row.prototypeWidth],[expected.chat,expected.canvas]);
  }
}
const journey = json('journey-checks.json');
assert.equal(journey.steps.length, 8);
assert.deepEqual(journey.errors, []);
const {initial,final} = journey.steps.find(step => step.observed).observed;
assert.equal(final - initial, 250);
assert.deepEqual(journey.writes.filter(row => row.kind !== 'query').map(row => [row.path.split('/').at(-1),row.kind]),
  [['trials','command'],['approval-rule','preview'],['text-rule','preview']]);
const flow = json('flow-report.json');
assert.ok(flow.synthetic && flow.ok && !flow.errors.length && flow.steps.length === 7);
assert.equal(flow.fixtureResponses, 1);
assert.equal(flow.externalCalls, 0);
assert.equal(flow.posts.filter(row => row.action === 'adopt').length, 1);
assert.ok(flow.posts.every(row => !row.path.endsWith('/messages') && !['confirm','fast-confirm'].includes(row.action)));
const replay = JSON.parse(read('replay.log').split('\n').at(-1));
assert.ok(replay.passed && replay.outboundCalls === 0 && replay.cases.length === 11);
assert.ok(replay.cases.every(row => row.status === 'prototype' && !row.errors.length && row.active && row.archiveReads === 1));
const tests = read('regression.log');
for (const [key,n] of Object.entries({tests:839, pass:838, fail:0, cancelled:0, skipped:1})) {
  assert.ok(tests.split(/\r?\n/).some(line => line.endsWith(` ${key} ${n}`)));
}
assert.match(tests, /OS denied creating a synthetic file symlink/);
console.log(`Verified 10 comparison views, 16 live views, 8 interactions, a simulated review, 11 replays and 839 tests. Trial ${initial} -> ${final}.`);
