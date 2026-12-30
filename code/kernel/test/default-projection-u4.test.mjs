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

test('accepting one granular capability and rejecting another tracks both independently and verifies command removal', async () => {
  const { mergeAiDefaults } = await import('../gen/contract-helpers.mjs');
  const { normalizeAiDefaults } = await import('../gen/product-review.mjs');

  const avatar = { id: 'profile.avatar', subject: 'profile.avatar', label: '更换预设头像', summary: '允许本人选择预设头像。', ruleRefs: ['commands.updateAvatar'], scope: { actor: 'owner' } };
  const selfRename = { id: 'profile.selfRename', subject: 'profile.selfRename', label: '本人修改昵称', summary: '允许本人修改显示昵称。', ruleRefs: ['commands.renameSelf'], scope: { actor: 'owner' } };
  const emptyCheck = { id: 'nonEmpty', label: '非空校验', summary: '拒绝空白正文。', ruleRefs: ['commands.create'] };

  // 1) normalizeAiDefaults must not silently drop a 3rd active granular business default
  const normalized = normalizeAiDefaults([avatar, selfRename, emptyCheck]);
  assert.deepEqual(normalized.map(item => item.id), ['profile.avatar', 'profile.selfRename', 'nonEmpty']);

  // 2) Rejecting selfRename keeps avatar provisional/active; later automatic re-emission of the same selfRename cannot resurrect it
  const afterReject = mergeAiDefaults(normalized, [], selfRename);
  assert.equal(afterReject.find(i => i.id === 'profile.avatar').active, true);
  assert.equal(afterReject.find(i => i.id === 'profile.selfRename').active, false);
  assert.equal(afterReject.find(i => i.id === 'profile.selfRename').decisionStatus, 'rejected');

  const afterLaterRetrieval = mergeAiDefaults(afterReject, [selfRename], null);
  assert.equal(afterLaterRetrieval.find(i => i.id === 'profile.selfRename').active, false, 'a rejected suggestion must not resurrect on later retrieval');
  assert.equal(afterLaterRetrieval.find(i => i.id === 'profile.selfRename').decisionStatus, 'rejected');

  // 2b) Rewording label/summary or model-authored origin:'user'/accepted MUST NOT resurrect a rejected decision
  for (const patch of [
    { label: '编辑显示名称', summary: '由本人编辑个人显示名。' },
    { origin: 'user', decisionStatus: 'accepted' },
  ]) {
    const next = mergeAiDefaults(afterReject, [{ ...selfRename, ...patch }], null);
    assert.equal(next.find(x => x.id === selfRename.id).active, false);
    assert.equal(next.find(x => x.id === selfRename.id).decisionStatus, 'rejected');
    assert.equal(next.find(x => x.id === avatar.id).active, true);
  }

  // 2c) Changed ID keeping same business subject/behavior (and aliased/reordered ruleRefs) MUST remain rejected
  const renamedIdSameSubject = mergeAiDefaults(afterReject, [{
    id: 'profile.editDisplayName',
    subject: 'profile.selfRename',
    scope: { actor: 'owner' },
    label: '修改展示名',
    summary: '本人可调整展示名。',
    ruleRefs: ['C.renameSelf'],
  }], null);
  assert.equal(renamedIdSameSubject.some(x => x.subject === 'profile.selfRename' && x.active === true), false);
  assert.equal(renamedIdSameSubject.find(x => x.id === selfRename.id).active, false);

  // 2d) A genuinely different business subject/scope reusing the same display label MUST NOT be falsely rejected
  const adminRename = {
    id: 'admin.renameMember',
    subject: 'admin.renameMember',
    scope: { actor: 'admin' },
    label: '本人修改昵称',
    summary: '管理员统一更正成员姓名。',
    ruleRefs: ['commands.adminRename'],
  };
  const withAdminRename = mergeAiDefaults(afterReject, [adminRename], null);
  assert.equal(withAdminRename.find(x => x.id === 'admin.renameMember').active, true);
  assert.equal(withAdminRename.find(x => x.id === selfRename.id).active, false);

  // 2e) Only a traceable post-rejection user reversal lifts a rejection; an expired pre-rejection answer cannot
  const reacceptedByUser = mergeAiDefaults(afterReject, [selfRename], null, {
    reacceptedIds: new Set(['profile.selfRename']),
  });
  assert.equal(reacceptedByUser.find(x => x.id === selfRename.id).active, true);
  assert.equal(reacceptedByUser.find(x => x.id === selfRename.id).decisionStatus, 'accepted');

  // 3) Contract inspection distinguishes genuinely removed command vs still-present command
  const contractWithBoth = example();
  contractWithBoth.commands.push(
    { ...contractWithBoth.commands[0], id: 'updateAvatar' },
    { ...contractWithBoth.commands[0], id: 'renameSelf' },
  );
  const contractRemovedRename = structuredClone(contractWithBoth);
  contractRemovedRename.commands = contractRemovedRename.commands.filter(c => c.id !== 'renameSelf');

  const v1 = { number: 1, request: 'r1', contract: contractWithBoth, aiDefaults: normalized };
  const v2StillThere = { number: 2, request: 'r2', contract: contractWithBoth, aiDefaults: afterReject };
  const v2Removed = { number: 2, request: 'r2', contract: contractRemovedRename, aiDefaults: afterReject };
  const historyTurns = [
    { requestId: 'r1', initial: true, status: 'prototype', result: { aiDefaults: normalized } },
    { requestId: 'r2', status: 'note', result: { aiDefaults: afterReject, revokedDefaults: ['profile.selfRename'], preview: { steps: ['r2'] } } },
  ];

  // 3b) Even if all items are checked, an explicitly rejected exclusive command still executable in the contract MUST block export
  const { defaultsReviewAccepted } = await import('../../server/core/kernel-delivery-evidence.mjs');
  const { review: blockedReview } = prepareStudioDelivery({ current: v2StillThere,
    versions: [v1, v2StillThere], turns: historyTurns });
  assert.equal(defaultsReviewAccepted(blockedReview, { confirmed: true, version: blockedReview.version,
    hash: blockedReview.hash, reviewDigest: blockedReview.digest, reviewedIds: blockedReview.items.map(x => x.id) }), false);

  // 3c) Once the rejected exclusive command is genuinely removed, export review CAN be accepted
  const { review: cleanReview } = prepareStudioDelivery({ current: v2Removed,
    versions: [v1, v2Removed], turns: historyTurns });
  assert.equal(defaultsReviewAccepted(cleanReview, { confirmed: true, version: cleanReview.version,
    hash: cleanReview.hash, reviewDigest: cleanReview.digest, reviewedIds: cleanReview.items.map(x => x.id) }), true);

  // 3d) Omitting the rejected item from V2's aiDefaults while leaving renameSelf callable in V2's contract MUST still block export
  const v2Omitted = { number: 2, request: 'r2', contract: contractWithBoth, aiDefaults: [avatar, emptyCheck] };
  const { review: omittedReview } = prepareStudioDelivery({ current: v2Omitted,
    versions: [v1, v2Omitted], turns: historyTurns });
  assert.equal(defaultsReviewAccepted(omittedReview, { confirmed: true, version: omittedReview.version,
    hash: omittedReview.hash, reviewDigest: omittedReview.digest, reviewedIds: omittedReview.items.map(x => x.id) }), false);

  const badProj = projectAiDefaults({ spec: v2StillThere, versions: [v1, v2StillThere], turns: historyTurns });
  assert.equal(badProj.find(i => i.id === 'profile.selfRename').implementationEvidence, 'still_present_after_revoke');
  assert.equal(badProj.find(i => i.id === 'profile.avatar').decisionStatus, 'provisional');

  const goodProj = projectAiDefaults({ spec: v2Removed, versions: [v1, v2Removed], turns: historyTurns });
  assert.equal(goodProj.find(i => i.id === 'profile.selfRename').implementationEvidence, 'removed_from_contract');
  assert.equal(goodProj.find(i => i.id === 'profile.selfRename').decisionStatus, 'rejected');
  assert.equal(goodProj.find(i => i.id === 'profile.avatar').implementationEvidence, 'declared_in_contract');
  assert.equal(goodProj.find(i => i.id === 'profile.avatar').decisionStatus, 'provisional');

  // 4) Cosmetic appearance preview never converts a provisional decision into accepted
  const stylePreview = projectAiDefaults({
    spec: { ...v2Removed, request: 'r3-style', presentationOnly: true },
    versions: [v1, v2Removed],
    turns: [...historyTurns, { requestId: 'r3-style', status: 'note', result: { presentationOnly: true } }],
    previewSteps: [{ requestId: 'r3-style', presentationOnly: true, spec: v2Removed }],
  });
  assert.equal(stylePreview.find(i => i.id === 'profile.avatar').decisionStatus, 'provisional');
});

test('directory cross-domain check: shared queries, entities, or another role’s lawful permission do not falsely block export, while rewording or stale answers never resurrect rejections', async () => {
  const { defaultsReviewAccepted } = await import('../../server/core/kernel-delivery-evidence.mjs');
  const dirContract = {
    version: 'rdl-k/1',
    roles: ['staff', 'admin'],
    entities: [{ id: 'contact', fields: [{ id: 'phone', type: 'text' }, { id: 'title', type: 'text' }] }],
    commands: [
      { id: 'createContact', roles: ['admin'], input: [{ id: 'phone', type: 'text', required: true }, { id: 'title', type: 'text', required: true }],
        guard: true, effects: [{ op: 'insert', entity: 'contact', set: { phone: ['input', 'phone'], title: ['input', 'title'] } }], modifies: ['contact.phone', 'contact.title'], ensures: [], sources: ['s1'] },
      { id: 'editTitle', roles: ['staff', 'admin'], target: { entity: 'contact', by: 'id' }, input: [{ id: 'id', type: 'integer', required: true }, { id: 'title', type: 'text', required: true }],
        guard: true, effects: [{ op: 'update', entity: 'contact', set: { title: ['input', 'title'] } }], modifies: ['contact.title'], ensures: [], sources: ['s1'] },
      { id: 'editPhone', roles: ['staff', 'admin'], target: { entity: 'contact', by: 'id' }, input: [{ id: 'id', type: 'integer', required: true }, { id: 'phone', type: 'text', required: true }],
        guard: true, effects: [{ op: 'update', entity: 'contact', set: { phone: ['input', 'phone'] } }], modifies: ['contact.phone'], ensures: [], sources: ['s1'] },
    ],
    queries: [
      { id: 'contacts', roles: ['staff', 'admin'], entity: 'contact', input: [], where: true, fields: ['_id', 'phone', 'title'], sources: ['s1'] },
    ],
    invariants: [], gaps: [], sources: [{ id: 's1', text: '团队通讯录管理' }], scenarios: [],
  };
  const staffEditTitle = {
    id: 'dir.staffEditTitle', subject: 'contact.editTitle', scope: { actor: 'staff', entity: 'contact' },
    label: '员工自助改职称', summary: '允许员工自行修改通讯录职称。',
    ruleRefs: ['commands.editTitle', 'queries.contacts', 'entities.contact'],
  };
  const staffEditPhone = {
    id: 'dir.staffEditPhone', subject: 'contact.editPhone', scope: { actor: 'staff', entity: 'contact' },
    label: '员工自助改电话', summary: '允许员工自行修改联系电话。',
    ruleRefs: ['commands.editPhone', 'queries.contacts'],
  };

  // V1 has both; V2 rejects staffEditTitle and removes 'staff' from editTitle.roles while keeping admin's editTitle & shared contacts query & contact entity!
  const v2ScopedContract = structuredClone(dirContract);
  v2ScopedContract.commands.find(c => c.id === 'editTitle').roles = ['admin'];
  const v1 = { number: 1, request: 'd1', contract: dirContract, aiDefaults: [staffEditTitle, staffEditPhone] };
  const v2 = { number: 2, request: 'd2', contract: v2ScopedContract, aiDefaults: [{ ...staffEditTitle, active: false, decisionStatus: 'rejected' }, staffEditPhone] };
  // V3 tries to sneak staffEditTitle back via reworded label + spoofed origin:'user' + stale pre-rejection answer
  const v3Sneak = { number: 3, request: 'd3', contract: v2ScopedContract, aiDefaults: [
    { id: 'dir.rewordedTitle', subject: 'contact.editTitle', scope: { actor: 'staff', entity: 'contact' },
      label: '员工调整岗位称谓', summary: '重新表述后的自助改职称。', origin: 'user', decisionStatus: 'accepted',
      ruleRefs: ['Q.contacts', 'C.editTitle'] },
    staffEditPhone,
  ] };
  const dirTurns = [
    { requestId: 'd1', initial: true, status: 'prototype', text: '团队通讯录管理', answers: [{ questionId: 'q0', text: '员工可以先改资料' }], result: { aiDefaults: [staffEditTitle, staffEditPhone] } },
    { requestId: 'd2', status: 'note', text: '员工不能自己改职称，但管理员可以改', result: { aiDefaults: [{ ...staffEditTitle, active: false, decisionStatus: 'rejected' }, staffEditPhone], revokedDefaults: ['dir.staffEditTitle'], preview: { steps: ['d2'] } } },
    { requestId: 'd3', status: 'note', text: '把通讯录界面整理一下', result: { aiDefaults: v3Sneak.aiDefaults, preview: { steps: ['d3'] } } },
  ];

  // 1) Rewording + spoofed origin:'user' in d3 MUST NOT resurrect dir.staffEditTitle
  const projV3 = projectAiDefaults({ spec: v3Sneak, versions: [v1, v2, v3Sneak], turns: dirTurns });
  const titleRec = projV3.find(x => x.subject === 'contact.editTitle');
  assert.equal(titleRec.active, false);
  assert.equal(titleRec.decisionStatus, 'rejected');

  // 2) Because 'staff' was genuinely removed from editTitle.roles (only 'admin' retains lawful editTitle, and queries.contacts / entities.contact are shared), export MUST NOT be falsely blocked!
  const { review: scopedOkReview } = prepareStudioDelivery({ current: v3Sneak, versions: [v1, v2, v3Sneak], turns: dirTurns });
  assert.equal(defaultsReviewAccepted(scopedOkReview, {
    confirmed: true, version: scopedOkReview.version, hash: scopedOkReview.hash,
    reviewDigest: scopedOkReview.digest, reviewedIds: scopedOkReview.items.map(x => x.id),
  }), true);

  // 3) Conversely, if 'staff' STILL remains in editTitle.roles, export MUST be blocked even when all items are checked!
  const v3StillStaff = { ...v3Sneak, contract: dirContract };
  const { review: stillStaffReview } = prepareStudioDelivery({ current: v3StillStaff, versions: [v1, v2, v3StillStaff], turns: dirTurns });
  assert.equal(defaultsReviewAccepted(stillStaffReview, {
    confirmed: true, version: stillStaffReview.version, hash: stillStaffReview.hash,
    reviewDigest: stillStaffReview.digest, reviewedIds: stillStaffReview.items.map(x => x.id),
  }), false);

  // 4) Genuine post-rejection user reversal (traceable to a new user turn after d2) lifts the rejection cleanly
  const v4Reversal = { number: 4, request: 'd4', contract: dirContract, aiDefaults: [
    { ...staffEditTitle, active: true, decisionStatus: 'accepted', origin: 'user' },
    staffEditPhone,
  ] };
  const turnsWithReversal = [...dirTurns, {
    requestId: 'd4', status: 'note', text: '现在允许员工自己改职称了',
    result: { aiDefaults: v4Reversal.aiDefaults, reacceptedDefaults: ['dir.staffEditTitle'], preview: { steps: ['d4'] } },
  }];
  const projV4 = projectAiDefaults({ spec: v4Reversal, versions: [v1, v2, v3Sneak, v4Reversal], turns: turnsWithReversal });
  assert.equal(projV4.find(x => x.id === 'dir.staffEditTitle').active, true);
  assert.equal(projV4.find(x => x.id === 'dir.staffEditTitle').decisionStatus, 'accepted');
});
