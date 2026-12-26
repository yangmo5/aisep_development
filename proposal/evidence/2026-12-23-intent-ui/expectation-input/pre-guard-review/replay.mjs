import assert from 'node:assert/strict';
import { existsSync, mkdtempDisposableSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { generateCandidate, generateContract } from '../../../code/kernel/gen/pipeline.mjs';
import { verifyExpectations, verificationSummary } from '../../../code/kernel/gen/expectation.mjs';

const root = 'proposal/evidence/2026-12-23-intent-ui';
const lab = 'studio/lab-r3/requests/df5b9193-23ff-4f9e-8329-267bd29f7f20';
const read = file => readFileSync(join(root, file), 'utf8');
const load = file => JSON.parse(read(file));
const baseline = load(lab + '/generation/contract-before-alignment.json');
const signature = load(lab + '/generation/expectation-input.json');
const oldExpectation = read(lab + '/model/e608044a-b71e-471c-8fd7-d8af8ad7152f/raw/05.txt');
const shortened = read('expectation-input/live-correction/live/raw/01.txt');
const timeOnly = load('expectation-input/lab-r3-corrected.json');
const poll = 'studio/poll-slots/requests/a70b19b9-d193-4f6b-8556-ff40dd08140d';
const pollRaw = read(poll + '/model/ea8fa2ad-585a-466a-9b5c-efc90b0485fb/raw/04.txt');
const here = import.meta.dirname;
const now = '2026-01-01T00:00:00.000Z';
const prototype = '<html><title>Test</title><p>Local fixture</p></html>';

async function contractCorrection(name, invalid, expectedPath, expectedCode) {
  using dir = mkdtempDisposableSync(join(here, name + '-'));
  const requests = [];
  const result = await generateCandidate({
    dir: dir.path, text: baseline.sources[0].text, now,
    ask: async (stage, _prompt, data, retry) => {
      assert.equal(stage, 'contract');
      requests.push(data.failure);
      return retry ? JSON.stringify(baseline) : JSON.stringify(invalid);
    },
  });
  assert.equal(requests.length, 2);
  assert.equal(result.report.passed, true);
  assert.equal(requests[1].path, expectedPath);
  assert.equal(requests[1].code, expectedCode);
  return [name, requests[1].path, requests[1].code ?? 'original diagnostic', result.attempts];
}

const malformed = structuredClone(baseline);
malformed.scenarios[0].steps[0].expect = null;
const missingInput = structuredClone(baseline);
delete missingInput.commands[0].input;
const contractCases = [
  await contractCorrection('bad-stage-shape', malformed, '$.scenarios[0].steps[0].expect'),
  await contractCorrection('required-input', missingInput, '$.commands[0].input'),
  await contractCorrection('poll-legacy-time', JSON.parse(pollRaw), 'scenarios[1].initial.TimeSlot[0].start', 'TIME_FORMAT'),
];

async function uiCase(variant) {
  using dir = mkdtempDisposableSync(join(here, variant + '-'));
  const corrected = structuredClone(baseline);
  corrected.scenarios[0].id = 'revisedScenario';
  let inspected = 0;
  const uiRequests = [];
  const expectations = JSON.parse(shortened);
  for (const scenario of expectations.scenarios) scenario.sources = ['s1'];
  const firstWrite = expectations.scenarios[0].steps.find(step => step.command && step.expect.id);
  firstWrite.expect.id += 200;
  const result = await generateContract({
    dir: dir.path, text: baseline.sources[0].text, now,
    parallelUi: { inspect: async () => {
      inspected++;
      if (variant === 'invalid-page') throw Object.assign(new Error('Unbound row'), {
        diagnostic: { code: 'UI_RECORD_BINDING' },
      });
      return { controls: [] };
    } },
    ask: async (stage, _prompt, data) => {
      if (stage === 'contract') {
        const label = variant === 'labels-changed' && data.failure ? 'Changed' : 'Initial';
        return JSON.stringify({ contract: data.failure ? corrected : baseline,
          labels: { commands: { bookInstrument: label } } });
      }
      if (stage === 'expectation') return JSON.stringify(expectations);
      assert.equal(stage, 'ui');
      const label = data.labels.commands.bookInstrument;
      uiRequests.push(label);
      return prototype.replace('Local fixture', label);
    },
  });
  assert.equal(result.contract.scenarios[0].id, 'revisedScenario');
  assert.equal(result.verification.aligned, false);
  if (variant === 'invalid-page') {
    assert.equal(result.pageError.code, 'UI_INVALID');
    assert.equal(result.page, undefined);
    assert.equal(existsSync(join(dir.path, 'ui', 'index.html')), false);
  } else {
    assert.equal(result.pageError, undefined);
    assert.equal(uiRequests.length, variant === 'labels-changed' ? 2 : 1);
    assert.match(result.page.html, new RegExp(variant === 'labels-changed' ? 'Changed' : 'Initial'));
  }
  return { variant, uiRequests, inspected, page: Boolean(result.page), pageError: result.pageError?.code };
}

async function expectationCase(name, contract, corrected) {
  using dir = mkdtempDisposableSync(join(here, name + '-'));
  let fields;
  let disagreements;
  const result = await verifyExpectations({
    dir: dir.path, candidate: { contract }, sources: signature.sources,
    ask: async (stage, _prompt, data, retry) => {
      assert.equal(stage, 'expectation');
      if (!retry) return oldExpectation;
      assert.equal(data.correction.previousOutput, oldExpectation);
      assert.equal(data.sources.some(source => source.options), false);
      fields = data.correction.fields.length;
      return typeof corrected === 'string' ? corrected : JSON.stringify(corrected);
    },
    revise: async failure => {
      disagreements = [...new Set(failure.disagreements.map(item => item.scenario))];
      return { error: 'REPLAY_NO_REVISION' };
    },
  });
  assert.equal(fields, 56);
  const { passed, total, aligned } = verificationSummary(result.verification);
  return { name, passed, total, aligned, disagreements,
    sources: result.verification.scenarios.map(s => s.sources) };
}

const selfConflictOnly = structuredClone(baseline);
const booking = selfConflictOnly.commands.find(op => op.id === 'bookInstrument');
booking.guard[3][1][2].push(['eq', ['row', 'booker'], ['actor.id']]);
const questionOnly = JSON.parse(shortened);
questionOnly.scenarios[0].sources = ['s2'];
const uiCases = [];
for (const variant of ['same', 'labels-changed', 'invalid-page']) uiCases.push(await uiCase(variant));
const expectationCases = [
  await expectationCase('archived-shortened', baseline, shortened),
  await expectationCase('keep-six-scenes', baseline, timeOnly),
  await expectationCase('shortened-with-missing-cross-person-guard', selfConflictOnly, shortened),
  await expectationCase('six-scenes-with-missing-cross-person-guard', selfConflictOnly, timeOnly),
  await expectationCase('question-only-source-id', baseline, questionOnly),
];
assert.deepEqual(expectationCases.map(result => [result.passed, result.total]), [[4,4],[6,6],[4,4],[5,6],[4,4]]);
assert.deepEqual(expectationCases[3].disagreements, ['cross_person_conflict']);
assert.deepEqual(expectationCases[4].sources[0], ['s2']);
process.stdout.write(JSON.stringify({ contractCases, uiCases, expectationCases }, null, 2) + '\n');
