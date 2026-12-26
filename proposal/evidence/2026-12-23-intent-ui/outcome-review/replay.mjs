import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { pairedReply, readCases, readJson, receiptReader, sha256 } from '../candidate-evidence.mjs';

export const out = import.meta.dirname;
export const study = resolve(out, '..');
export const repo = resolve(study, '../../..');
export const frozen = join(repo, 'tmp/intent-ui/candidate');
const frozenHarness = join(frozen, 'proposal/evidence/2026-12-23-intent-ui');
const openModule = path => import(pathToFileURL(path).href);
export const fromFrozen = file => openModule(join(frozenHarness, file));
export const fromRepo = file => openModule(join(repo, file));
export const hashJson = value => sha256(JSON.stringify(value));
export const save = (dir, file, data) => writeFileSync(join(dir, file), JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
export const draftFile = 'code/kernel/gen/product-review.mjs';

export async function frozenSources() {
  const { verifySnapshot } = await fromFrozen('freeze-candidate.mjs');
  const { digest, frozenAt, ...manifest } = readJson(join(study, 'final-candidate.json'));
  assert.equal(digest, '389eabea2efb2164ff80d4e92631a5bd3c63e6a5b5b7022dfdaec4fc4b464bc8');
  assert.equal(hashJson(manifest), digest);
  verifySnapshot(frozen, study, manifest);
  return { digest, frozenAt, manifest };
}

export function archivedCases(digest) {
  const read = receiptReader(study, { allowHold: true });
  return readCases(study, 'hold', '19,20,22,24', { allowHold: true }).map(({ id, text }) => {
    const scope = id === '24' ? 'hold-increment/hold' : 'candidate/hold';
    const receipt = read(scope, 'D', id);
    assert.equal(receipt.source.digest, digest);
    assert.equal(receipt.attempts.length, 2);
    assert.equal(receipt.unsettled.length + receipt.invalidUsageLines, 0);
    const [draft, review] = receipt.attempts.map(({ input }) => {
      const hit = pairedReply(read, receipt, input);
      assert(hit, `Unable to verify stored D response for ${id}/${input.stage}`);
      assert.equal(hit.usage.finish, 'stop');
      assert.equal(input.data.text, text);
      return hit;
    });
    assert.equal(draft.input.stage, 'productDraft');
    assert.equal(review.input.stage, 'productReview');
    assert.equal(draft.raw, review.input.data.draft);
    assert.equal(draft.raw, readFileSync(join(receipt.dir, 'product-draft.md'), 'utf8'));
    return { id, text, scope, receipt, draft, review };
  });
}

async function replay() {
  const { digest, frozenAt } = await frozenSources();
  const { evaluateIntake, loadProduction } = await fromFrozen('candidate-run.mjs');
  const engine = await loadProduction(frozen);
  const archivedPrompts = await openModule(join(frozen, draftFile));
  const before = await fromRepo(draftFile);
  const sourceTest = readFileSync(join(repo, 'code/kernel/test/product-review.test.mjs'), 'utf8');
  const priorDraft = sha256(before.productDraftPrompt);
  assert(sourceTest.includes(priorDraft), 'Record the production prompt before editing it');
  const replayDir = join(out, 'replayed');
  mkdirSync(replayDir);

  const cases = [];
  for (const { id, text, scope, receipt, draft, review } of archivedCases(digest)) {
    const dir = join(replayDir, id);
    mkdirSync(dir);
    const expected = [draft, review];
    let position = 0;
    const actual = await evaluateIntake(engine, {
      group: 'D', text, dir,
      send(input) {
        assert(position < expected.length, `Unexpected offline stage for ${id}`);
        const hit = expected[position++];
        assert.equal(JSON.stringify(input), JSON.stringify(hit.input), `Frozen request drift for ${id}`);
        return hit.raw;
      },
    });
    assert.equal(position, expected.length);
    const archivedResult = receipt.result;
    assert(archivedResult && !archivedResult.error);
    const { total, shared, ...recorded } = archivedResult;
    assert.deepEqual(actual, recorded);
    assert.deepEqual(readJson(join(dir, 'intake.json')), readJson(join(receipt.dir, 'intake.json')));
    cases.push({
      id, scope, group: 'D', draft: draft.proof, review: review.proof,
      sealedResultSha256: hashJson(recorded),
      questions: actual.decisions.map(({ text, options }) => ({ text, options })),
      brief: actual.brief,
    });
  }

  const report = {
    at: new Date().toISOString(), mode: 'offline', newCalls: 0, digest, frozenAt,
    archivedDraftPromptSha256: sha256(archivedPrompts.productDraftPrompt),
    archivedReviewPromptSha256: sha256(archivedPrompts.productReviewPrompt),
    previousProductionDraftPromptSha256: priorDraft,
    previousProductionReviewPromptSha256: sha256(before.productReviewPrompt),
    frozenNewRequestsSha256: sha256(readFileSync(join(out, 'new-requests.json'))),
    cases,
  };
  save(out, 'archive-replay.json', report);
  console.log(JSON.stringify({ newCalls: 0, cases: cases.map(({ id, questions }) => [id, questions.length]) }));
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  await replay();
}
