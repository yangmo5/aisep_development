import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const { verifyExpectations } = await import(pathToFileURL(resolve('code/kernel/gen/expectation.mjs')));
const evidence = 'proposal/evidence/2026-12-23-intent-ui';
const timeOnly = join(evidence, 'expectation-input/time-only/live');
const lab = join(evidence, 'studio/lab-r3/requests/df5b9193-23ff-4f9e-8329-267bd29f7f20');
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const json = path => JSON.parse(readFileSync(path, 'utf8'));
const raw = readFileSync(join(lab, 'model/e608044a-b71e-471c-8fd7-d8af8ad7152f/raw/05.txt'), 'utf8');
const corrected = readFileSync(join(timeOnly, 'raw/01.txt'), 'utf8');
const [prompt, input] = json(join(timeOnly, 'request-body.json')).messages;
const [instruction] = prompt.content.split('\ncorrection.previousOutput');
const { correction, ...signature } = JSON.parse(input.content);
assert.equal(correction.previousOutput, raw);
assert.equal(sha256(instruction), '8a14d33d224edabd8e29154bc93dfe280e078b9161ac00cc474fe482ba5ec566');
assert.equal(sha256(prompt.content), '5d98e788edb6bb2d6d10ce847a8fd7d44e65e993709cf1b6f97a23bfdd10c445');
assert.equal(sha256(raw), '90680c7ac628e7be013088f8e720f04a254266725045a90bf2ed2c9ef2a486f2');
assert.equal(sha256(corrected), 'f6a8ba8d9fb8dd47c3e70b2861dbf717ef2a9f5cfae91d537a0c5ac3c045cbd6');

using work = mkdtempDisposableSync(join(tmpdir(), 'legacy-'));
const contract = json(join(lab, 'generation/contract-before-alignment.json'));
const calls = [];
const result = await verifyExpectations({
  dir: work.path,
  candidate: { contract },
  sources: signature.sources,
  archivedScenarioActorInstruction: instruction,
  ask(stage, text, data, retry) {
    assert.equal(stage, 'expectation');
    assert.equal(retry, calls.length);
    assert.ok(retry < 2);
    assert.equal(text, retry ? prompt.content : instruction);
    assert.deepEqual(data, retry ? { ...signature, correction } : signature);
    calls.push({ retry, promptSha256: sha256(text), dataSha256: sha256(JSON.stringify(data)) });
    return retry ? corrected : raw;
  },
  revise() { assert.fail('Unexpected contract revision'); },
});
assert.equal(calls.length, 2);
assert.deepEqual(result.contract, contract);
assert.equal(result.verification.passedIds.length, 6);

const names = ['expectation-input', 'expectation-failure-1', 'expectations', 'observations-1', 'comparison'];
const files = names.map(name => {
  const file = name + '.json';
  const original = readFileSync(join(timeOnly, file));
  const generated = readFileSync(join(work.path, file));
  writeFileSync(join(process.env.AISEP_FINAL_TRACE, file), generated, { flag: 'wx' });
  return { file, archiveSha256: sha256(original), replaySha256: sha256(generated),
    archiveBytes: original.length, replayBytes: generated.length, identical: generated.equals(original) };
});
const observations = json(join(work.path, 'observations-1.json'));
assert.equal(observations.length, 6);
assert.equal(observations.flatMap(scene => scene.steps).filter(step => step.passed).length, 36);
process.stdout.write(JSON.stringify({ externalModelCalls: 0, calls, files }, null, 2) + '\n');
assert.ok(files.every(file => file.identical), 'Historical JSON bytes differ from the archived files');
