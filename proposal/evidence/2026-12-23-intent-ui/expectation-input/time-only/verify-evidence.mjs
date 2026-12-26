import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempDisposableSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { verificationSummary, verifyExpectations } from '../../../../../code/kernel/gen/expectation.mjs';

assert.equal(process.argv.length, 2, 'Verification only accepts the archived replies');
const root = import.meta.dirname;
const archive = '../../studio/lab-r3/requests/df5b9193-23ff-4f9e-8329-267bd29f7f20';
const originalPath = archive + '/model/e608044a-b71e-471c-8fd7-d8af8ad7152f/raw/05.txt';
const correctedPath = 'live/raw/01.txt';
const signaturePath = archive + '/generation/expectation-input.json';
const contractPath = archive + '/generation/contract-before-alignment.json';
const historicalPath = archive + '/snapshot/verification.json';
const observationsPath = 'live/observations-1.json';
const read = name => readFileSync(join(root, name), 'utf8');
const load = name => JSON.parse(read(name));
const hash = text => createHash('sha256').update(text).digest('hex');

const original = read(originalPath);
const corrected = read(correctedPath);
const signature = load(signaturePath);
const preview = load('preview/request-review.json');
const body = load('live/request-body.json');
const launch = load('live/launch-1.json');
const summary = load('live/summary.json');
const usage = load('live/usage.jsonl');
const history = load(historicalPath);
for (const [path, expected] of Object.entries(preview.pinned)) assert.equal(hash(read(path)), expected, path);
assert.deepEqual([history.passed, history.total], [1, 6]);
assert.equal(hash(read(historicalPath)), summary.historicalSnapshotSha256);
assert.equal(hash(JSON.stringify(body)), launch.requestSha256);
assert.notEqual(launch.requestSha256, load('../live-correction/live/launch-1.json').requestSha256);
assert.deepEqual(body.messages, preview.messages);
assert.equal(Buffer.byteLength(JSON.stringify(body.messages)) + 256 + body.max_tokens, launch.reservation);
assert(usage.tokens <= launch.reservation && launch.reservation <= launch.maxKnownTokens);
assert.equal(launch.maxKnownTokens, 60000);
assert.deepEqual([usage.mode, usage.stage, usage.call, usage.retry, usage.model, usage.reasoningEffort, usage.finish],
  ['live', 'expectation', 1, 1, 'deepseek-flash', 'high', 'stop']);
assert.equal(usage.promptTokens + usage.completionTokens, usage.tokens);
assert.equal(summary.meter.knownTokens, usage.tokens);
assert.deepEqual([summary.meter.calls, summary.originalRepliesReplayed, summary.transportDispatches,
  launch.transportRetries, summary.contractRevisionSuppressed], [1, 1, 1, 0, 0]);

const { correction, ...publicData } = JSON.parse(body.messages[1].content);
assert.deepEqual(publicData, signature);
assert.deepEqual(Object.keys(correction).sort(), ['fields', 'previousOutput']);
assert.equal(correction.previousOutput, original);
const originalFailure = load('live/expectation-failure-1.json');
assert.deepEqual(correction.fields, originalFailure.diagnostics.map(issue => issue.timeField));
assert(body.messages[0].content.includes(originalFailure.failure));
assert.match(body.messages[0].content, /只修改 correction\.fields 列出的时间字段/);

function comparePaths(before, after, path = '$') {
  if (isDeepStrictEqual(before, after)) return [];
  if (Array.isArray(before) && Array.isArray(after)) {
    const indices = Array.from({ length: Math.max(before.length, after.length) }, (_, index) => index);
    return indices.flatMap(index => comparePaths(before[index], after[index], `${path}[${index}]`));
  }
  if (before && after && typeof before === 'object' && typeof after === 'object' &&
      !Array.isArray(before) && !Array.isArray(after)) {
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    return [...keys].flatMap(key => comparePaths(before[key], after[key], `${path}.${key}`));
  }
  return [{ path, before, after }];
}

const prior = JSON.parse(original);
const next = JSON.parse(corrected);
assert.deepEqual(prior.scenarios.map(scene => scene.steps.length), [4, 4, 6, 12, 6, 4]);
const changes = comparePaths(prior, next);
const allowed = new Set(correction.fields);
const otherChanges = changes.filter(change => !allowed.has(change.path));
const dates = new Set();
assert.equal(allowed.size, 56);
assert.deepEqual(otherChanges, []);
assert.deepEqual(new Set(changes.map(change => change.path)), allowed);
for (const { path, before, after } of changes) {
  assert.match(before, /^\d{2}:\d{2}$/u, path);
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}):00(?:\.000)?Z$/u.exec(after);
  assert(match, path);
  assert.equal(match[2], before, path);
  assert.equal(new Date(after).toISOString().slice(0, 10), match[1], path);
  dates.add(match[1]);
}
assert.equal(dates.size, 1);

const contract = load(contractPath);
const observations = load(observationsPath);
using temp = mkdtempDisposableSync(join(root, 'verify-'));
assert.equal(dirname(temp.path), root);
let replies = 0;
const replayed = await verifyExpectations({
  candidate: { contract }, dir: temp.path, sources: signature.sources,
  ask: async (stage, prompt, data, retry) => {
    assert.equal(stage, 'expectation');
    assert.equal(retry, replies++);
    if (retry === 0) {
      assert.deepEqual(data, signature);
      return original;
    }
    assert.equal(retry, 1);
    assert.equal(prompt, body.messages[0].content);
    assert.deepEqual(data, { ...signature, correction });
    return corrected;
  },
  revise: async () => assert.fail('Unexpected contract revision'),
});
assert.equal(replies, 2);
assert.deepEqual(replayed.contract, contract);
assert.deepEqual(verificationSummary(replayed.verification), summary.verification);
for (const name of ['expectation-input', 'expectation-failure-1', 'expectations', 'observations-1', 'comparison']) {
  assert.deepEqual(JSON.parse(readFileSync(join(temp.path, name + '.json'), 'utf8')), load('live/' + name + '.json'), name);
}
assert.deepEqual(observations.map(scene => scene.id), prior.scenarios.map(scene => scene.id));

const declaredTimePaths = new Set();
const guardReadbacks = [];
let intentionalTypeCases = 0;
const scenarios = next.scenarios.map((scene, scenarioIndex) => {
  const seen = [];
  const scenePath = `$.scenarios[${scenarioIndex}]`;
  const steps = scene.steps.map((step, index) => {
    const path = `${scenePath}.steps[${index}]`;
    const observation = observations[scenarioIndex].steps[index];
    const actor = step.actor ?? scene.actor;
    const operation = (step.command ? signature.commands : signature.queries)
      .find(item => item.id === (step.command ?? step.query));
    for (const field of operation.input ?? []) {
      if (field.type === 'time' && Object.hasOwn(step.input ?? {}, field.id)) {
        declaredTimePaths.add(`${path}.input.${field.id}`);
      }
    }
    if (step.query) {
      const entity = signature.entities.find(item => item.id === operation.entity);
      for (const [rowIndex, row] of (step.expect.rows ?? []).entries()) {
        for (const field of entity.fields) {
          if (field.type === 'time' && operation.fields.includes(field.id) && Object.hasOwn(row, field.id)) {
            declaredTimePaths.add(`${path}.expect.rows[${rowIndex}].${field.id}`);
          }
        }
      }
    }
    if (step.expect.reject === 'TYPE') intentionalTypeCases++;
    if (step.command === 'bookInstrument' && observation.actual.status === 'ok') {
      seen.push({ step: index + 1, id: observation.actual.id, actor, ...step.input });
    }
    if (step.expect.reject === 'GUARD') {
      const readStep = scene.steps[index + 1];
      const readback = observations[scenarioIndex].steps[index + 1];
      assert.equal(observation.actual.code, 'GUARD');
      assert.equal(observation.unchanged, true);
      assert.equal(readStep.query, 'instrumentBookings');
      assert.deepEqual(readStep.input, { instrument: step.input.instrument });
      const existing = seen.filter(row => row.instrument === step.input.instrument);
      assert.deepEqual(readback.actual.rows, existing.map(({ id, actor, instrument, startTime, endTime }) =>
        ({ _id: id, instrument, startTime, endTime, booker: actor })));
      guardReadbacks.push({ scenario: scene.id, deniedStep: index + 1, deniedActor: actor, attempted: step.input,
        denial: observation.actual, stateUnchanged: observation.unchanged, readStep: index + 2,
        readActor: readStep.actor ?? scene.actor, rows: readback.actual.rows });
    }
    assert(observation.passed, path);
    return { path, step: index + 1, actor, operation: operation.id, input: step.input,
      changedFields: changes.filter(change => change.path.startsWith(path + '.')).map(change => change.path),
      expected: step.expect, ...observation };
  });
  assert.equal(observations[scenarioIndex].steps.length, steps.length);
  assert(observations[scenarioIndex].passed, scene.id);
  return { id: scene.id, sources: scene.sources, steps };
});
assert.deepEqual(declaredTimePaths, allowed);
assert.equal(guardReadbacks.length, 6);
const adjacent = scenarios.find(scene => scene.id === 'adjacent_allowed').steps;
assert.equal(adjacent[3].input.endTime, adjacent[1].input.startTime);
assert.deepEqual([adjacent[3].actual.id, adjacent[5].actual.rows[2]._id], [3, 3]);
const exact = guardReadbacks.find(row => row.scenario === 'overlap_rejected' && row.deniedStep === 5);
const { instrument, startTime, endTime } = exact.rows[0];
assert.deepEqual(exact.attempted, { instrument, startTime, endTime });
const crossPerson = guardReadbacks.find(row => row.scenario === 'cross_person_conflict');
const booked = scenarios.find(scene => scene.id === 'cross_person_conflict').steps[1];
assert.deepEqual([booked.actor, booked.actual.id, crossPerson.deniedActor, crossPerson.readActor, crossPerson.rows[0].booker],
  ['b', 1, 'a', 'b', 'b']);

const report = {
  originalPath, correctedPath, signaturePath, contractPath, historicalPath, observationsPath,
  historical: { passed: history.passed, total: history.total, sha256: summary.historicalSnapshotSha256 },
  live: { launch, usage },
  offline: { replies, newRequests: 0, verifiedScenarios: scenarios.length,
    verifiedSteps: scenarios.reduce((total, scene) => total + scene.steps.length, 0) },
  preservation: { authorizedTimePaths: allowed.size, changedPaths: changes.length, otherChanges, intentionalTypeCases,
    dateUsed: [...dates][0], inputTimeEdits: changes.filter(change => change.path.includes('.input.')).length,
    returnTimeEdits: changes.filter(change => change.path.includes('.expect.rows[')).length },
  changes, actors: next.actors, scenarios, guardReadbacks,
};
process.stdout.write(JSON.stringify(report, null, 2) + '\n');
