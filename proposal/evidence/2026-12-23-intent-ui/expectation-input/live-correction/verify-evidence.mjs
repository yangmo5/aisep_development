import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempDisposableSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { verificationSummary, verifyExpectations } from '../../../../../code/kernel/gen/expectation.mjs';

const root = import.meta.dirname;
const archive = '../../studio/lab-r3/requests/df5b9193-23ff-4f9e-8329-267bd29f7f20';
const model = archive + '/model/e608044a-b71e-471c-8fd7-d8af8ad7152f';
const historicalPath = archive + '/snapshot/verification.json';
const read = name => readFileSync(join(root, name), 'utf8');
const load = name => JSON.parse(read(name));
const hash = text => createHash('sha256').update(text).digest('hex');
const original = read(model + '/raw/05.txt');
const correction = read('live/raw/01.txt');

const snapshot = load(historicalPath);
const preview = load('preview/request-review.json');
const launch = load('live/launch-1.json');
const body = load('live/request-body.json');
const usage = load('live/usage.jsonl');
const meter = load('live/summary.json');
assert.deepEqual([snapshot.passed, snapshot.total], [1, 6]);
assert.equal(hash(read(historicalPath)), meter.originalSnapshotSha256);
assert.equal(hash(original), preview.firstOutputHash);
assert.equal(hash(JSON.stringify(body)), launch.requestSha256);
assert.deepEqual(body.messages, preview.messages);
assert.equal(Buffer.byteLength(JSON.stringify(body.messages)) + 256 + body.max_tokens, launch.reservation);
assert(launch.reservation <= launch.maxKnownTokens);
assert.equal(launch.transportRetries, 0);
assert.deepEqual(JSON.parse(body.messages[1].content), load(archive + '/generation/expectation-input.json'));
assert.deepEqual([usage.mode, usage.stage, usage.call, usage.retry, usage.finish, usage.tokens],
  ['live', 'expectation', 1, 1, 'stop', 12854]);
assert.equal(usage.promptTokens + usage.completionTokens, usage.tokens);
assert.equal(meter.transportDispatches, 1);
assert.equal(load('offline-replay/summary.json').transportDispatches, 0);
for (const file of ['expectation-input', 'expectation-failure-1', 'expectations', 'observations-1', 'comparison']) {
  assert.deepEqual(load('live/' + file + '.json'), load('offline-replay/' + file + '.json'));
}
const observations = load('live/observations-1.json');
assert.deepEqual(observations.map(scene => scene.steps.length), [9, 5, 9, 13]);
assert.equal(observations.flatMap(scene => scene.steps).filter(step => step.passed).length, 36);
assert.equal(observations.flatMap(scene => scene.steps)
  .filter(step => step.actual.code === 'GUARD' && step.unchanged === true).length, 6);

const clock = value => value.includes('T') ? value.slice(11, 16) : value;
const shape = (start, end, previous) => {
  if (start === previous.start && end === previous.end) return 'identical';
  if (start >= previous.start && end <= previous.end) return 'inside';
  if (start <= previous.start && end >= previous.end) return 'contains';
  return start < previous.start ? 'overlap-start' : 'overlap-end';
};
function coverage({ actors, scenarios }) {
  const denials = [], instrumentLists = [], adjacent = [], otherInstrument = [];
  let writes = 0, visible = 0, empty = 0;
  const scenes = scenarios.map((scene, index) => {
    const id = scene.id ?? 'scenario_' + (index + 1), booked = [];
    for (const [i, step] of scene.steps.entries()) {
      const actor = step.actor ?? scene.actor;
      const at = { id, step: i + 1, actor };
      if (step.query) {
        const rows = step.expect.rows.length;
        if (rows) visible++; else empty++;
        if (step.query === 'listInstruments') instrumentLists.push({ ...at, rows });
      }
      if (step.command && step.expect.id) writes++;
      if (step.command !== 'bookInstrument') continue;
      const { instrument, startTime, endTime } = step.input;
      const start = clock(startTime), end = clock(endTime);
      const intersects = previous => start < previous.end && end > previous.start;
      if (step.expect.reject === 'GUARD') {
        const next = scene.steps[i + 1];
        denials.push({ ...at, interval: [start, end],
          conflicts: booked.filter(previous => previous.instrument === instrument && intersects(previous))
            .map(previous => ({ ...previous, shape: shape(start, end, previous) })),
          readBack: next?.query === 'instrumentBookings' && next.input.instrument === instrument });
        continue;
      }
      for (const previous of booked) {
        if (previous.instrument === instrument && (previous.end === start || previous.start === end)) {
          adjacent.push({ ...at, afterExisting: previous.end === start });
        } else if (previous.instrument !== instrument && intersects(previous)) {
          otherInstrument.push({ ...at, identical: previous.start === start && previous.end === end });
        }
      }
      booked.push({ actor, instrument, start, end });
    }
    return { id, sources: scene.sources, steps: scene.steps.length };
  });
  return { actors, scenes, writes, visible, empty, denials, instrumentLists, adjacent, otherInstrument };
}

const before = coverage(JSON.parse(original));
const after = coverage(JSON.parse(correction));
assert.deepEqual(before.actors, after.actors);
const crossPerson = cases => cases.denials.filter(probe => probe.conflicts.some(row => row.actor !== probe.actor)).length;
const identical = cases => cases.denials.filter(probe => probe.conflicts.some(row => row.shape === 'identical')).length;
assert.deepEqual([crossPerson(before), crossPerson(after)], [1, 0]);
assert.deepEqual([identical(before), identical(after)], [1, 0]);
assert(before.denials.every(probe => probe.readBack) && after.denials.every(probe => probe.readBack));

// Exercise the current prompt with two archived replies and no model provider.
const signature = load(archive + '/generation/expectation-input.json');
const contract = load(archive + '/generation/contract-before-alignment.json');
using dir = mkdtempDisposableSync(join(root, 'verify-'));
assert.equal(dirname(resolve(dir.path)), resolve(root));
let calls = 0, correctedFields;
const replay = await verifyExpectations({
  dir: dir.path, candidate: { contract }, sources: signature.sources,
  ask: async (stage, prompt, data, retry) => {
    assert.equal(stage, 'expectation');
    assert.equal(retry, calls++);
    if (!retry) {
      assert.deepEqual(data, signature);
      return original;
    }
    const { correction: requested, ...publicData } = data;
    assert.deepEqual(publicData, signature);
    assert.equal(requested.previousOutput, original);
    const oldDiagnostics = load('live/expectation-failure-1.json').diagnostics;
    assert.deepEqual(requested.fields, oldDiagnostics.map(issue => issue.path));
    assert.match(prompt, /原有场景和步骤均不得增删、合并或重排/);
    assert.match(prompt, /故意断言 TYPE 的反例.*原样保留/);
    correctedFields = requested.fields.length;
    return correction;
  },
  revise: async () => assert.fail('Unexpected contract revision'),
});
assert.equal(calls, 2);
assert.equal(correctedFields, 56);
assert.deepEqual(replay.contract, contract);
assert.deepEqual(verificationSummary(replay.verification), meter.verification);
process.stdout.write(JSON.stringify({
  historical: { passed: snapshot.passed, total: snapshot.total },
  live: { usage, reserved: launch.reservation, passedScenarios: 4, passedSteps: 36 },
  before, after, currentPrompt: { replayedReplies: calls, correctedFields, newRequests: 0,
    archivedReplyStillAccepted: true },
}, null, 2) + '\n');
