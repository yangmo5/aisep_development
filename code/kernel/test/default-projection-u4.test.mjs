import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { mkdirSync } from 'node:fs';
import test from 'node:test';
import { startTrial, version } from '../gen/change.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { buildVisualModel } from '../../server/core/kernel-visual-model.mjs';
import { prepareStudioDelivery } from '../../server/core/kernel-delivery-evidence.mjs';
import { projectAiDefaults } from '../../server/core/kernel-defaults.mjs';
import { tempFile } from './database.mjs';
import { example } from './example.mjs';

const initial = { id: 'order', label: '最早建议', summary: '按记录编号显示。', ruleRefs: [] };
const answered = { id: 'empty', label: '空值建议', summary: '拒绝空内容。', ruleRefs: ['commands.create'] };
const discarded = { id: 'abandoned', label: '放弃的建议', summary: '不能进入当前版本。', ruleRefs: [] };
const turns = [
  { requestId: 'intake', status: 'clarification', result: { aiDefaults: [initial] } },
  { requestId: 'first', initial: true, status: 'prototype', intakeRequestId: 'intake', result: { aiDefaults: [answered] } },
  { requestId: 'discarded', status: 'note', result: { aiDefaults: [discarded], revokedDefaults: ['empty'], preview: { steps: ['discarded'] } } },
];

test('an adopted snapshot stores its own provisional records', t => {
  const root = dirname(tempFile(t)), file = join(root, 'u4.sqlite');
  mkdirSync(root, { recursive: true });
  const contract = example();
  openKernel(contract, { filename: file }).close();
  startTrial(file, { contract, html: '<main>example</main>', aiDefaults: [initial, answered] });
  assert.deepEqual(version(file).aiDefaults, [initial, answered]);
});

test('legacy visual and delivery projections follow the adopted answer, not discarded candidates', () => {
  const current = { number: 1, request: 'first', contract: example(), extern: {} };
  const ids = value => value.map(item => item.id).sort();
  const visual = buildVisualModel({ spec: current, turns });
  const review = prepareStudioDelivery({ current, versions: [current], turns }).review;
  assert.deepEqual(ids(visual.aiDefaults), ['empty', 'order']);
  assert.deepEqual(ids(review.items), ['empty', 'order']);
  assert.equal(visual.aiDefaults.find(item => item.id === 'empty').active, true);
  assert.equal(review.items.find(item => item.id === 'empty').active, true);
  assert.equal(review.items.find(item => item.id === 'order').applicability, 'unknown');
});

test('an active suggestion is not evidence that its referenced behavior was implemented or tested', () => {
  const current = { number: 1, request: 'first', contract: example(), extern: {}, aiDefaults: [answered] };
  const visual = buildVisualModel({ spec: current, turns: [turns[1]] });
  assert.equal(visual.aiDefaults[0].applicability, 'unknown');
  assert.equal(visual.aiDefaults[0].verification, 'unverified');
  const review = prepareStudioDelivery({ current, versions: [current], turns: [turns[1]] }).review;
  assert.equal(review.items[0].applicability, 'unknown');
});

test('adopted revisions retain earlier same-id suggestions, while discarded revocations do not change them', () => {
  const second = { ...answered, label: '改口后的建议', summary: '新内容需要人工核对。' };
  const firstSpec = { number: 1, request: 'first', contract: example(), aiDefaults: [initial, answered] };
  const nextSpec = { number: 2, request: 'adopted', contract: example(), aiDefaults: [initial, second] };
  const allTurns = [...turns, { requestId: 'adopted', status: 'note', result: { aiDefaults: [second], preview: { steps: ['adopted'] } } },
    { requestId: 'revocation', status: 'note', result: { revokedDefaults: ['empty'], preview: { steps: ['revocation'] } } }];
  const versions = [firstSpec, nextSpec];
  const history = projectAiDefaults({ spec: firstSpec, versions, turns: allTurns });
  const current = projectAiDefaults({ spec: nextSpec, versions, turns: allTurns });
  assert.equal(history.find(item => item.id === 'empty').label, answered.label);
  const currentItem = current.find(item => item.id === 'empty');
  assert.equal(currentItem.label, second.label);
  assert.deepEqual(currentItem.previousSuggestions, [{ label: answered.label, summary: answered.summary }]);
  assert.equal(currentItem.revocationRequested, undefined);
  assert.equal(projectAiDefaults({ spec: nextSpec, versions, turns: allTurns,
    previewSteps: [{ requestId: 'revocation', spec: { aiDefaults: [{ ...second, active: false }] } }] })
    .find(item => item.id === 'empty').revocationRequested, true);
});

test('an unlinked legacy version retains uncertain records without claiming known abandoned previews', () => {
  const current = { number: 2, request: 'missing', contract: example() };
  const legacy = { requestId: 'old', status: 'prototype', result: { aiDefaults: [answered] } };
  const unknown = projectAiDefaults({ spec: current, versions: [current], turns: [legacy, turns[2]] });
  assert.deepEqual(unknown.map(item => [item.id, item.attribution]), [['empty', 'unknown']]);
});

test('a preview that returns to the adopted rules does not retain intermediate suggestions', () => {
  const current = { number: 1, request: 'first', contract: example(), aiDefaults: [initial, answered] };
  const preview = { ...current, request: 'style' };
  const previewSteps = [{ requestId: 'discarded', spec: { aiDefaults: [discarded] } },
    { requestId: 'style', presentationOnly: true, spec: { aiDefaults: [initial, answered] } }];
  assert.deepEqual(projectAiDefaults({ spec: preview, versions: [current], turns, previewSteps }).map(item => item.id).sort(), ['empty', 'order']);
});

test('a new same-id suggestion does not inherit an earlier suggestion’s close request', () => {
  const revised = { ...answered, label: '后来的建议', summary: '不同内容。' };
  const firstSpec = { number: 1, request: 'first', contract: example(), aiDefaults: [answered] };
  const revokedSpec = { number: 2, request: 'closed', contract: example(), aiDefaults: [{ ...answered, active: false }] };
  const newSpec = { number: 3, request: 'new', contract: example(), aiDefaults: [revised] };
  const records = [...turns.slice(0, 2),
    { requestId: 'closed', status: 'note', result: { revokedDefaults: ['empty'], preview: { steps: ['closed'] } } },
    { requestId: 'new', status: 'note', result: { aiDefaults: [revised], preview: { steps: ['new'] } } }];
  const item = projectAiDefaults({ spec: newSpec, versions: [firstSpec, revokedSpec, newSpec], turns: records })
    .find(value => value.id === 'empty');
  assert.equal(item.label, revised.label);
  assert.equal(item.revocationRequested, undefined);
  assert.equal(item.previousSuggestions[0].revocationRequested, true);
});
