import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { preserveBusiness } from '../../server/core/kernel-preservation.mjs';
import { checkpointHistoryAnchors, createCheckpointPreserver } from '../../server/core/kernel-preservation-checkpoints.mjs';
import { createKernelTrial } from '../../server/core/kernel-trial.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { digest } from '../runtime/storage.mjs';
import { previewChange, startTrial, rollbackToVersion, version } from '../gen/change.mjs';
import { tempFile } from './database.mjs';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/time-preservation-live-20261230.json', import.meta.url), 'utf8'));
const change = '每次预约固定30分钟，同一台设备的两次预约之间至少间隔10分钟；已有预约保持不变，其他设备不受影响。';
const html = '<html><body>synthetic fixture</body></html>';
const actors = { 'member-1': { id:'member-1', roles:['member'] } };
const denied = error => error?.code === 'BUSINESS_REGRESSION';

function setup(t) {
  const { before, after, verification, priorVerification } = structuredClone(fixture);
  const filename = tempFile(t);
  openKernel(before, { filename }).close();
  startTrial(filename, { contract:before, verification:priorVerification, html });
  const journal = [];
  const anchors = checkpointHistoryAnchors({ filename, turns:() => journal });
  const previous = anchors.trustedVersion(1);
  const candidate = { contract:after, verification, html };
  const calls = [];
  const ask = async (stage, _prompt, input) => {
    calls.push(stage);
    // Test double, not a model call or a user's approval.
    return JSON.stringify({ answers:input.probes.map(({ id }) =>
      ({ id, outcome:'deny', source:'s8', quote:'每次预约固定30分钟' })) });
  };
  const guard = (old, originals = [change], reviewer = ask, extra = {}) => createCheckpointPreserver({
    previous:old, originals, ask:reviewer, ...anchors, mayReview:() => true, ...extra,
    preserve:(source, _dir, commandCheckpoints) => preserveBusiness(old, source, { originals, commandCheckpoints }),
  });
  return { filename, journal, anchors, previous, candidate, calls, guard };
}

test('guard recovers the original historical failure and binds a simulated adopted SQLite version', async t => {
  const { filename, journal, anchors, previous, candidate, calls, guard } = setup(t);
  assert.throws(() => preserveBusiness(previous, candidate, { originals:[change] }),
    error => error.diagnostic?.reason === 'OUTCOME_EVIDENCE_MISSING');
  const result = await guard(previous)(candidate);
  assert.deepEqual(calls, ['expectation']);
  assert.equal(result.verification.preservationCommandCheckpoints.length, 7);
  assert.ok(result.preservation.held >= 48);
  assert.ok(result.preservation.replaced.length >= 10);
  const request = 'simulated-adoption-request';
  const draft = previewChange({ filename, candidate:{ ...candidate, verification:result.verification }, actors });
  const adopted = draft.adopt(request); // This is a simulated adoption, not a human approval.
  journal.push({ requestId:request, status:'note', text:change, result:{ preview:{
    base:{ revision:1, hash:digest(previous.contract) }, parentRequestId:null, steps:[request],
  } } });
  assert.deepEqual(anchors.trustedOriginals(2), [change]);
  const repeated = await guard(adopted)({ ...candidate, verification:result.verification });
  assert.equal(repeated.verification.preservationCommandCheckpoints.length, 7);
  assert.deepEqual(calls, ['expectation']);
  journal[0].text = '没有相应原话';
  await assert.rejects(guard(adopted)({ ...candidate, verification:result.verification }),
    error => error.diagnostic?.reason === 'CHECKPOINT_SOURCE_ANCHOR_MISMATCH');
  journal[0].text = change;
  journal[0].result.preview.steps.unshift('discarded-draft');
  await assert.rejects(guard(adopted)({ ...candidate, verification:result.verification }), denied);
  journal[0].result.preview.steps.shift();
  rollbackToVersion(filename, { versionNumber:1 });
  await assert.rejects(guard(adopted)({ ...candidate, verification:result.verification }), denied);
});

test('untrusted sources, unrelated operation changes, and exhausted review budget are rejected', async t => {
  const { previous, candidate, calls, guard } = setup(t);
  await assert.rejects(guard(previous, [])(candidate), denied);
  assert.deepEqual(calls, []);
  const altered = structuredClone(candidate);
  altered.contract.commands.find(command => command.id === 'registerDevice').effects[0].set.location = 'unauthorized';
  await assert.rejects(guard(previous)(altered), denied);
  assert.deepEqual(calls, []);
  await assert.rejects(guard(previous, [change], undefined, { mayReview:() => false })(candidate),
    error => error.diagnostic?.reason === 'OUTCOME_EVIDENCE_MISSING');
  assert.deepEqual(calls, []);
});

test('an inconclusive independent review stops rather than spending a second recovery', async t => {
  const { previous, candidate, guard } = setup(t);
  let calls = 0;
  const attempt = guard(previous, [change], async (_stage, _prompt, input) => {
    calls++;
    return JSON.stringify({ answers:input.probes.map(({id}) =>
      ({ id, outcome:'unresolved', source:'s8', quote:'每次预约固定30分钟' })) });
  });
  await assert.rejects(attempt(candidate), error => error.code === 'CHECKPOINT_REVIEW_UNRESOLVED' && error.checkpointReviewUsed);
  assert.equal(attempt.reviewUsed(), true);
  await assert.rejects(attempt(candidate), denied);
  assert.equal(calls, 1);
});

test('adopted source resolution follows the exact saved card, not questions or other turns', t => {
  const { filename, journal, anchors, previous, candidate } = setup(t);
  const request = 'answered-adoption', origin = 'question-owner';
  const draft = previewChange({ filename, candidate, actors });
  draft.adopt(request);
  const reply = '实际回答';
  journal.push({ requestId:origin, status:'clarification', text:change, result:{ clarification:{
    requestId:origin, revision:1, working:{ hash:digest(previous.contract) }, previewRequestId:null,
    questions:[{ id:'q1', text:'模型问题，不是用户答案' }],
  } } });
  journal.push({ requestId:request, status:'note', text:'', feedbackRequestId:origin,
    answers:[{ questionId:'q1', text:reply }], result:{ preview:{
      base:{ revision:1, hash:digest(previous.contract) }, parentRequestId:null, steps:[request],
    } } });
  journal.push({ requestId:'discarded', status:'note', text:'无关废弃原话', result:{} });
  assert.deepEqual(anchors.trustedOriginals(2), [change, reply]);
  journal[1].answers[0].questionId = 'unknown';
  assert.deepEqual(anchors.trustedOriginals(2), []);
});

for (const orchestration of [true, false]) test(`guarded Studio (${orchestration ? 'coordinated' : 'direct'}) reaches checkpoint review`, async t => {
  const projectDir = dirname(tempFile(t)), root = join(projectDir, 'kernel');
  mkdirSync(root);
  const filename = join(root, 'working.sqlite');
  const { before, after, verification, priorVerification } = structuredClone(fixture);
  openKernel(before, { filename }).close();
  startTrial(filename, { contract:before, verification:priorVerification, html });
  writeFileSync(join(root, 'conversation.json'), JSON.stringify({ turns:[{
    requestId:'initial', initial:true, intent:'requirements', text:before.sources[0].text, status:'prototype', result:{},
  }] }));
  const calls = [];
  const modelClient = { model:'simulated-checkpoint', async chat(turns) {
    const data = JSON.parse(turns.at(-1).content);
    if (data.probes) {
      calls.push('checkpoint');
      assert.ok(data.sources.every(source => source.text === change));
      const source = data.sources.find(item => item.text === change).id;
      return { content:JSON.stringify({ answers:data.probes.map(({id}) =>
        ({ id, outcome:'deny', source, quote:'每次预约固定30分钟' })) }), usage:{ total_tokens:10 } };
    }
    if (data.commands && data.entities) {
      calls.push('expectation');
      const byText = new Map(data.sources.map(source => [source.text, source.id]));
      const oldText = new Map(verification.sources.map(source => [source.id, source.text]));
      const scenarios = verification.scenarios.map(scene => ({ ...scene,
        sources:scene.sources.map(id => byText.get(oldText.get(id))).filter(Boolean) }));
      return { content:JSON.stringify({ scenarios }), usage:{ total_tokens:10 } };
    }
    if (data.contract && data.direction) return { content:html, usage:{ total_tokens:10 } };
    calls.push('author');
    return { content:JSON.stringify({ contract:after,
      turn:{ plan:{ tasks:[{ use:'verify' }, { use:'preserve', after:['verify'] }, { use:'inspectView', after:['verify'] }] } } }),
      usage:{ total_tokens:10 } };
  } };
  const trial = createKernelTrial(projectDir, { modelClient, orchestration, inspect:async () => ({ controls:[] }) });
  t.after(() => trial.close());
  const result = await trial.submit({ requestId:'new-change', text:change, base:1 });
  assert.equal(result.status, 'note');
  assert.equal(calls.filter(item => item === 'checkpoint').length, 1);
  const preview = trial.view().kernel.preview;
  assert.ok(preview);
  assert.equal(version(filename).number, 1, 'a preview is not adoption');
  trial.action({ method:'adopt', session:trial.view().kernel.session }); // simulated, never a human approval
  const adopted = version(filename, 2);
  assert.equal(adopted.verification.preservationCommandCheckpoints.length, 7);
  const anchors = checkpointHistoryAnchors({ filename, turns:() => trial.turns() });
  assert.deepEqual(anchors.trustedOriginals(2), [change]);
});
