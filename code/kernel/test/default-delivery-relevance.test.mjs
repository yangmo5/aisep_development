import assert from 'node:assert/strict';
import { test } from 'node:test';
import { projectAiDefaults } from '../../server/core/kernel-defaults.mjs';
import { defaultsReviewAccepted, prepareStudioDelivery } from '../../server/core/kernel-delivery-evidence.mjs';

const initialText = '记录并查看条目。';
const changeText = '只有内部人员可以查看记录。';
const suggestions = [
  { id: 'write', label: '录入权限', summary: '内部人员可以录入，访客不能录入。', ruleRefs: ['save'], sourceRef: 'initial/turn' },
  { id: 'read', label: '读取权限', summary: '内部人员与访客都可以查看全部记录。', ruleRefs: ['list'], sourceRef: 'initial/turn' },
];
const oldContract = () => ({ version: 'rdl-k/1', roles: ['reader', 'guest', 'auditor'],
  sources: [{ id: 's1', text: initialText }], entities: [{ id: 'entry', fields: [] }], invariants: [],
  commands: [{ id: 'save', roles: ['reader'], guard: true, sources: ['s1'], effects: [{ op: 'insert', entity: 'entry', set: {} }] }],
  queries: [{ id: 'list', roles: ['reader', 'guest', 'auditor'], where: true, entity: 'entry', fields: [], sources: ['s1'] }],
  scenarios: [], gaps: [] });
function fixture() {
  const a = { number: 1, request: 'initial', contract: oldContract(), labels: { roles: { reader: '内部人员', guest: '访客', auditor: '审计员' } }, aiDefaults: structuredClone(suggestions) };
  const b = structuredClone(a); b.number = 2; b.request = 'changed';
  b.contract.sources.push({ id: 's2', text: changeText });
  b.contract.queries[0].sources.push('s2');
  b.contract.queries[0].roles = ['reader', 'auditor'];
  const turns = [{ requestId: 'initial', initial: true, status: 'prototype', text: initialText,
    result: { aiDefaults: structuredClone(suggestions) } },
  { requestId: 'changed', status: 'note', text: changeText, result: { preview: { steps: ['changed'] } } }];
  return { a, b, turns };
}
function review(a, b, turns) { return prepareStudioDelivery({ current: b, versions: [a, b], turns }).review; }

test('an adopted role restriction moves only the conflicting old suggestion to history', () => {
  const { a, b, turns } = fixture();
  const r = review(a, b, turns);
  assert.deepEqual(r.items.map(x => x.id), ['write']);
  assert.deepEqual(r.historicalItems.map(x => x.id), ['read']);
  assert.equal(r.historicalItems[0].decisionStatus, 'provisional');
  assert.deepEqual(r.historicalItems[0].relevance, { status: 'historical_conflict', basis: 'role_removed',
    originalVersion: 1, changedVersion: 2, ruleRef: 'queries.list', role: 'guest', roleLabel: '访客', sourceRefs: ['s2'] });
  assert.equal(r.items[0].implementationEvidence, 'declared_in_contract');
  const approval = { confirmed: true, version: r.version, hash: r.hash, reviewDigest: r.digest, reviewedIds: ['write'] };
  assert.equal(defaultsReviewAccepted(r, undefined), false);
  assert.equal(defaultsReviewAccepted(r, { ...approval, reviewedIds: [] }), false);
  assert.equal(defaultsReviewAccepted(r, { ...approval, reviewedIds: ['write', 'read'] }), false);
  assert.equal(defaultsReviewAccepted(r, { ...approval, reviewDigest: 'old' }), false);
  assert.equal(defaultsReviewAccepted(r, approval), true);
  assert.equal(projectAiDefaults({ spec: a, versions: [a, b], turns }).find(x => x.id === 'read').relevance, undefined);
});

test('missing provenance, ambiguous references and unrelated or restored roles remain reviewable', () => {
  for (const scenario of ['missing source', 'missing source turn', 'ambiguous', 'unrelated role', 'restored', 'only preview']) {
    const { a, b, turns } = fixture();
    if (scenario === 'missing source') b.contract.queries[0].sources = ['s1'];
    if (scenario === 'missing source turn') turns.pop();
    if (scenario === 'ambiguous') a.contract.commands.push({ id: 'list', roles: ['reader'], guard: true });
    if (scenario === 'unrelated role') b.contract.queries[0].roles = ['reader', 'guest'];
    if (scenario === 'restored') b.contract.queries[0].roles = ['reader', 'guest', 'auditor', 'writer'];
    if (scenario === 'only preview') { b.number = 1; b.request = 'initial'; }
    const r = review(a, b, turns);
    assert.ok(r.items.some(x => x.id === 'read'), scenario);
    assert.ok(!r.historicalItems?.some(x => x.id === 'read'), scenario);
  }
});

test('negative and ambiguous wording never attributes a removed role grant', () => {
  for (const summary of ['访客不能查看，内部人员可以查看。', 'Visitors cannot view records.',
    '内部人员可以查看，访客需要另行确认。', 'The auditor can view all records.',
    '管理员可以为访客分配身份。', 'The administrator can assign the visitor to a group.']) {
    const { a, b, turns } = fixture();
    for (const s of [a, b]) s.aiDefaults.find(x => x.id === 'read').summary = summary;
    turns[0].result.aiDefaults.find(x => x.id === 'read').summary = summary;
    assert.ok(review(a, b, turns).items.some(x => x.id === 'read'), summary);
  }
});

test('a later restriction preserves the actual earlier decision status rather than inventing acceptance', () => {
  const { a, b, turns } = fixture();
  for (const snapshot of [a, b]) snapshot.aiDefaults.find(x => x.id === 'read').decisionStatus = 'accepted';
  turns[0].result.aiDefaults.find(x => x.id === 'read').decisionStatus = 'accepted';
  const r = review(a, b, turns);
  assert.equal(r.historicalItems.find(x => x.id === 'read').decisionStatus, 'accepted');
  assert.equal(r.items.find(x => x.id === 'write').decisionStatus, 'provisional');
});

test('history changes invalidate approval even when the current contract and item list do not change', () => {
  const { a, b, turns } = fixture();
  for (const snapshot of [a, b]) snapshot.aiDefaults.find(x => x.id === 'read').summary = '内部人员与访客角色都可以查看全部记录。';
  turns[0].result.aiDefaults.find(x => x.id === 'read').summary = '内部人员与访客角色都可以查看全部记录。';
  const before = review(a, b, turns);
  const approval = { confirmed: true, version: before.version, hash: before.hash,
    reviewDigest: before.digest, reviewedIds: before.items.map(x => x.id) };
  a.labels.roles.guest = '访客角色';
  const after = review(a, b, turns);
  assert.equal(after.hash, before.hash);
  assert.deepEqual(after.items, before.items);
  assert.notEqual(after.digest, before.digest);
  assert.equal(defaultsReviewAccepted(after, approval), false);
});

test('English positive grant is recognized, but a draft or an unrelated role is not', () => {
  const { a, b, turns } = fixture();
  a.labels.roles.guest = b.labels.roles.guest = 'visitor';
  for (const s of [a, b]) s.aiDefaults.find(x => x.id === 'read').summary = 'Members and visitors can view all records.';
  // Exact role aliases are required: an unseen plural or synonym is not proof.
  turns[0].result.aiDefaults.find(x => x.id === 'read').summary = 'Members and visitors can view all records.';
  assert.ok(review(a, b, turns).items.some(x => x.id === 'read'));
  for (const s of [a, b]) s.aiDefaults.find(x => x.id === 'read').summary = 'Member and visitor can view all records.';
  turns[0].result.aiDefaults.find(x => x.id === 'read').summary = 'Member and visitor can view all records.';
  assert.ok(review(a, b, turns).historicalItems.some(x => x.id === 'read'));
});

test('a definitely false adopted visibility condition contradicts an unconditional grant', () => {
  const { a, b, turns } = fixture();
  b.contract.queries[0].roles = [...a.contract.queries[0].roles];
  b.contract.queries[0].where = false;
  const r = review(a, b, turns);
  assert.equal(r.historicalItems.find(x => x.id === 'read').relevance.basis, 'condition_denied');
  b.contract.queries[0].where = ['eq', ['row', 'status'], 'open'];
  assert.ok(review(a, b, turns).items.some(x => x.id === 'read'), 'arbitrary filters need independent interpretation');
});

test('a rejected executable bare reference remains a blocking conflict', () => {
  const { a, b, turns } = fixture();
  for (const s of [a, b]) s.aiDefaults = [{ id: 'deny', label: '关闭录入', summary: '不需要录入。', ruleRefs: ['save'],
    active: false, decisionStatus: 'rejected' }];
  turns[0].result.aiDefaults = structuredClone(a.aiDefaults);
  const r = review(a, b, turns);
  assert.deepEqual(r.blockedRejected.map(x => x.id), ['deny']);
  const approval = { confirmed: true, version: r.version, hash: r.hash, reviewDigest: r.digest, reviewedIds: ['deny'] };
  assert.equal(defaultsReviewAccepted(r, approval), false);
});

test('a rejected ambiguous reference and a scoped shared query cannot silently pass export', () => {
  const { a, b, turns } = fixture();
  for (const s of [a, b]) {
    s.contract.commands.push({ id: 'list', roles: ['guest'], guard: true, effects: [{ op: 'insert', entity: 'entry' }] });
    s.contract.queries[0].roles.push('guest');
    s.aiDefaults = [{ id: 'deny', label: '访客不能读取', summary: '访客不应读取记录。', ruleRefs: ['list'],
      scope: { actor: 'guest' }, active: false, decisionStatus: 'rejected' }];
  }
  turns[0].result.aiDefaults = structuredClone(a.aiDefaults);
  const r = review(a, b, turns);
  assert.deepEqual(r.blockedRejected[0].ruleRefs.sort(), ['commands.list', 'queries.list']);
  const approval = { confirmed: true, version: r.version, hash: r.hash, reviewDigest: r.digest, reviewedIds: ['deny'] };
  assert.equal(defaultsReviewAccepted(r, approval), false);
});

test('unverified and unlinked suggestions remain reviewable without becoming approved facts', () => {
  const { a, turns } = fixture();
  a.aiDefaults = [
    { id: 'existing', label: '暂定权限', summary: '内部人员可以录入。', ruleRefs: ['save'] },
    { id: 'unknown', label: '可选署名', summary: '也许支持署名。', ruleRefs: [] },
    { id: 'unresolved', label: '数据权限待定', summary: '适用范围尚待确认。', ruleRefs: [], reversible: false },
  ];
  turns[0].result.aiDefaults = structuredClone(a.aiDefaults);
  const r = prepareStudioDelivery({ current: a, versions: [a], turns }).review;
  assert.equal(r.confirmationScope, 'implemented_working_version');
  assert.deepEqual(r.items.map(item => item.id), ['existing', 'unknown', 'unresolved']);
  assert.equal(r.items.find(item => item.id === 'existing').implementationEvidence, 'declared_in_contract');
  assert.equal(r.items.find(item => item.id === 'unknown').implementationEvidence, 'unlinked');
  assert.ok(r.items.every(item => item.decisionStatus === 'provisional' && item.verification === 'unverified'));
  const approval = { confirmed: true, version: r.version, hash: r.hash, reviewDigest: r.digest,
    confirmationScope: r.confirmationScope, reviewedIds: r.items.map(item => item.id) };
  assert.equal(defaultsReviewAccepted(r, { ...approval, confirmationScope: 'all_suggestions' }), false);
  assert.equal(defaultsReviewAccepted(r, { ...approval, reviewedIds: ['existing'] }), false);
  assert.equal(defaultsReviewAccepted(r, approval), true);
  assert.ok(projectAiDefaults({ spec: a, versions: [a], turns }).every(item => item.decisionStatus === 'provisional'));
});
