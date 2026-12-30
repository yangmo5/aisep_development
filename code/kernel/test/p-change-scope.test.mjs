import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { computeImpactScope, createCandidateChecker } from '../gen/contract-helpers.mjs';
import { buildImpactGraph, deriveFallbackPresentation, verifyChangeStability, walkPresentationNode } from '../dsl/index.mjs';
import { generateNativePresentation } from '../gen/presentation-gen.mjs';
import { generateUi } from '../gen/ui-pipeline.mjs';
import { openKernel } from '../runtime/runtime.mjs';

function instrumentCase() {
  const rule = { roles: ['keeper'], sources: ['request'] };
  const contract = {
    version: 'rdl-k/1', roles: ['keeper'], sources: [{ id: 'request', text: 'Manage instruments and their bookings.' }],
    entities: [
      { id: 'instrument', fields: [{ id: 'name', type: 'text', required: true }] },
      { id: 'booking', fields: [{ id: 'note', type: 'text', required: true }] },
    ],
    queries: [
      { ...rule, id: 'instruments', entity: 'instrument', where: true, fields: ['_id', 'name'] },
      { ...rule, id: 'bookings', entity: 'booking', where: true, fields: ['_id', 'note'] },
    ],
    commands: [
      { ...rule, id: 'registerInstrument', input: [{ id: 'name', type: 'text', required: true }], guard: true,
        effects: [{ op: 'insert', entity: 'instrument', set: { name: ['input', 'name'] } }], modifies: ['instrument.name'], ensures: [] },
      { ...rule, id: 'makeBooking', input: [{ id: 'note', type: 'text', required: true }], guard: true,
        effects: [{ op: 'insert', entity: 'booking', set: { note: ['input', 'note'] } }], modifies: ['booking.note'], ensures: [] },
    ], invariants: [], scenarios: [], gaps: [],
  };
  const presentation = { version: 'aisep-p/1', navigation: 'sidebar', theme: { accent: 'indigo' }, overrides: [], views: [
    { id: 'view_instrument', title: 'Instruments', roles: ['keeper'], root: { id: 'root_instrument', type: 'stack', children: [
      { id: 'm_instrument_total', type: 'metric', label: 'Instruments', query: 'instruments', aggregate: 'count' },
      { id: 'form_registerInstrument', type: 'form', command: 'registerInstrument', fields: [{ name: 'name', label: 'Name' }] },
      { id: 'tbl_instruments', type: 'table', query: 'instruments', columns: [{ field: 'name', label: 'Name' }] },
    ] } },
    { id: 'view_booking', title: 'Bookings', roles: ['keeper'], root: { id: 'root_booking', type: 'stack', children: [
      { id: 'm_booking_total', type: 'metric', label: 'Bookings', query: 'bookings', aggregate: 'count' },
      { id: 'form_makeBooking', type: 'form', command: 'makeBooking', fields: [{ name: 'note', label: 'Note' }] },
      { id: 'tbl_bookings', type: 'table', query: 'bookings', columns: [{ field: 'note', label: 'Note' }] },
    ] } },
  ] };
  return { contract, presentation, labels: {
    entities: { instrument: '乐器', booking: '预约' },
    commands: { registerInstrument: '登记乐器', makeBooking: '预约登记' },
    queries: { instruments: '乐器清单', bookings: '预约清单' },
  } };
}

const decision = { signals: { isQuestionLike: false, isStyleLike: false } };

test('a selected existing entity produces a usable scope before any protection is claimed', () => {
  const previous = {
    contract: { entities: [{ id: 'instrument' }, { id: 'reservation' }], commands: [], queries: [], invariants: [] },
  };
  const events = [];
  const scope = computeImpactScope({
    text: '修改 instrument 的位置', previous, selection: { entity: 'instrument' },
    strategyDecision: { signals: { isQuestionLike: false, isStyleLike: false } },
    ledger: { record: event => events.push(event) },
  });
  assert.deepEqual(scope?.inScopeEntities, ['instrument']);
  assert.deepEqual(scope?.frozenEntities, ['reservation']);
  assert.equal(scope?.nodeCount, 2);
  assert.equal(scope?.edgeCount, 0);
  assert.ok(!events.some(event => event.kind === 'scope-freeze' && event.status === 'completed'));
});

test('a compiled modular deletion is not recorded as completed freeze protection', t => {
  const previous = instrumentCase();
  const root = mkdtempSync(join(tmpdir(), 'aisep-p-delta-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const events = [];
  const check = createCandidateChecker({ previous, text: 'Remove the booking object.', data: {}, state: {}, dir: root,
    ledger: { record: event => events.push(event) } });
  assert.throws(() => check({ contractDelta: { removeEntities: ['booking'], removeCommands: ['makeBooking'],
    removeQueries: ['bookings'] } }, 1), { code: 'EMPTY_SCENARIOS' });
  assert.ok(events.length > 0);
  assert.ok(!events.some(event => event.kind === 'scope-freeze' && event.status === 'completed'));
});

test('scope uses the actual target and does not authorize a merely mentioned or invented object', () => {
  const previous = instrumentCase();
  const scope = computeImpactScope({ text: '修改乐器的名称，预约保持不变', previous, strategyDecision: decision });
  assert.deepEqual(scope.inScopeEntities, ['instrument']);
  assert.deepEqual(scope.frozenEntities, ['booking']);
  const unknown = computeImpactScope({ text: '结合预约考虑一下', previous,
    selection: { entity: 'madeUp' }, strategyDecision: decision });
  assert.equal(unknown.status, 'unknown');
  assert.deepEqual(unknown.inScopeEntities, []);
  assert.deepEqual(unknown.frozenEntities, []);
});

test('a shared label needs a real selection to resolve which object may change', () => {
  const previous = instrumentCase();
  previous.labels.entities.booking = previous.labels.entities.instrument;
  const unresolved = computeImpactScope({ text: '修改乐器的名称', previous, strategyDecision: decision });
  assert.equal(unresolved.status, 'unknown');
  assert.deepEqual(unresolved.inScopeEntities, []);
  const selected = computeImpactScope({ text: '修改乐器的名称', previous,
    selection: { entity: 'instrument' }, strategyDecision: decision });
  assert.equal(selected.status, 'known');
  assert.deepEqual(selected.inScopeEntities, ['instrument']);
});

test('a longer Chinese label does not authorize the shorter label it begins with', () => {
  const previous = instrumentCase();
  previous.labels.entities.booking = '乐器预约';
  const scope = computeImpactScope({ text: '修改乐器预约的说明', previous, strategyDecision: decision });
  assert.equal(scope.status, 'known');
  assert.deepEqual(scope.inScopeEntities, ['booking']);
  const both = computeImpactScope({ text: '修改乐器的名称，同时修改乐器预约的说明', previous, strategyDecision: decision });
  assert.deepEqual(new Set(both.inScopeEntities), new Set(['instrument', 'booking']));
});

test('selecting a control does not authorize changing its page title', () => {
  const previous = instrumentCase();
  const scope = computeImpactScope({ text: '这个最少 2 件', previous,
    selectedTarget: { target: 'form_registerInstrument::submit' }, strategyDecision: decision });
  const after = structuredClone(previous.presentation);
  after.views[0].title = 'Unrequested title';
  const receipt = verifyChangeStability({ beforeContract: previous.contract, afterContract: previous.contract,
    beforePresentation: previous.presentation, afterPresentation: after, scopeConfig: scope, replayControls: false });
  assert.equal(scope.status, 'known');
  assert.ok(receipt.actualChanges.some(change => change.key === 'view:view_instrument'));
  assert.equal(receipt.passed, false);
});

test('a requested page title near a selected control remains unverified instead of a false violation', () => {
  const previous = instrumentCase();
  const scope = computeImpactScope({ text: '把这个按钮所在页面的标题修改为新名称', previous,
    selectedTarget: { target: 'form_registerInstrument::submit' }, strategyDecision: decision });
  const after = structuredClone(previous.presentation);
  after.views[0].title = 'New title';
  const receipt = verifyChangeStability({ beforeContract: previous.contract, afterContract: previous.contract,
    beforePresentation: previous.presentation, afterPresentation: after, scopeConfig: scope, replayControls: false });
  assert.equal(receipt.verdict, 'UNKNOWN_SCOPE');
  assert.ok(receipt.unresolvedChanges.includes('view-meta:view_instrument'));
});

test('permission to modify a query does not silently authorize deleting it', () => {
  const previous = instrumentCase();
  const scope = computeImpactScope({ text: '修改乐器清单的筛选条件', previous, strategyDecision: decision });
  const after = structuredClone(previous.contract);
  after.queries = after.queries.filter(query => query.id !== 'instruments');
  const receipt = verifyChangeStability({ beforeContract: previous.contract, afterContract: after,
    scopeConfig: scope, replayControls: false });
  assert.equal(scope.status, 'known');
  assert.ok(receipt.actualChanges.some(change => change.key === 'query:instruments' && change.change === 'removed'));
  assert.equal(receipt.verdict, 'UNKNOWN_SCOPE');
});

test('an explicit request to delete a named query can authorize that removal', () => {
  const previous = instrumentCase();
  const scope = computeImpactScope({ text: '删除查询 instruments', previous, strategyDecision: decision });
  const after = structuredClone(previous.contract);
  after.queries = after.queries.filter(query => query.id !== 'instruments');
  const receipt = verifyChangeStability({ beforeContract: previous.contract, afterContract: after,
    scopeConfig: scope, replayControls: false });
  assert.equal(scope.status, 'known');
  assert.deepEqual(scope.removals, ['query:instruments']);
  assert.equal(receipt.verdict, 'PASS');
});

test('deleting part of a named query is not permission to delete the query', () => {
  const previous = instrumentCase();
  const scope = computeImpactScope({ text: '删除查询 instruments 的筛选条件', previous, strategyDecision: decision });
  const after = structuredClone(previous.contract);
  after.queries = after.queries.filter(query => query.id !== 'instruments');
  const receipt = verifyChangeStability({ beforeContract: previous.contract, afterContract: after,
    scopeConfig: scope, replayControls: false });
  assert.equal(scope.status, 'known');
  assert.deepEqual(scope.removals, []);
  assert.equal(receipt.verdict, 'UNKNOWN_SCOPE');
});

test('a query filter edit does not silently authorize a new reader role', () => {
  const previous = instrumentCase();
  previous.contract.roles.push('reviewer');
  const scope = computeImpactScope({ text: '修改乐器清单的筛选条件', previous, strategyDecision: decision });
  const after = structuredClone(previous.contract);
  after.queries[0].where = false;
  const verify = () => verifyChangeStability({ beforeContract: previous.contract, afterContract: after,
    scopeConfig: scope, replayControls: false });
  assert.equal(verify().verdict, 'PASS');
  after.queries[0].roles = [...after.queries[0].roles, 'reviewer'];
  const receipt = verify();
  assert.equal(receipt.verdict, 'UNKNOWN_SCOPE');
  assert.ok(receipt.unresolvedChanges.includes('query:instruments'));
});

test('a named query can explicitly add a known reader without changing another role', () => {
  const previous = instrumentCase();
  previous.contract.roles.push('reviewer');
  previous.labels.roles = { reviewer: '复核员' };
  const scope = computeImpactScope({ text: '修改乐器清单允许复核员查看', previous, strategyDecision: decision });
  const after = structuredClone(previous.contract);
  after.queries[0].roles = [...after.queries[0].roles, 'reviewer'];
  const verify = () => verifyChangeStability({ beforeContract: previous.contract, afterContract: after,
    scopeConfig: scope, replayControls: false });
  assert.equal(verify().verdict, 'PASS');
  after.queries[0].roles = ['reviewer'];
  const receipt = verify();
  assert.equal(receipt.verdict, 'UNKNOWN_SCOPE');
  assert.ok(receipt.unresolvedChanges.includes('query:instruments'));
});

test('permission to view an action is not permission to execute its command', () => {
  const previous = instrumentCase();
  previous.contract.roles.push('reviewer');
  previous.labels.roles = { reviewer: '复核员' };
  const scope = computeImpactScope({ text: '修改登记乐器允许复核员查看', previous, strategyDecision: decision });
  const after = structuredClone(previous.contract);
  after.commands[0].roles = [...after.commands[0].roles, 'reviewer'];
  const receipt = verifyChangeStability({ beforeContract: previous.contract, afterContract: after,
    scopeConfig: scope, replayControls: false });
  assert.equal(receipt.verdict, 'UNKNOWN_SCOPE');
});

test('a negative permission phrase does not authorize the opposite change', () => {
  const previous = instrumentCase();
  previous.contract.roles.push('reviewer');
  previous.labels.roles = { reviewer: '复核员' };
  const scope = computeImpactScope({ text: '修改乐器清单不应该允许复核员查看', previous, strategyDecision: decision });
  const after = structuredClone(previous.contract);
  after.queries[0].roles = [...after.queries[0].roles, 'reviewer'];
  const receipt = verifyChangeStability({ beforeContract: previous.contract, afterContract: after,
    scopeConfig: scope, replayControls: false });
  assert.equal(receipt.verdict, 'UNKNOWN_SCOPE');
});

test('a later answer does not leave an earlier permission as current evidence', () => {
  const previous = instrumentCase();
  previous.contract.roles.push('reviewer');
  previous.labels.roles = { reviewer: '复核员' };
  const scope = computeImpactScope({ text: '修改乐器清单允许复核员查看', answers: [{ text: '不允许复核员查看' }], previous, strategyDecision: decision });
  const after = structuredClone(previous.contract);
  after.queries[0].roles = [...after.queries[0].roles, 'reviewer'];
  const receipt = verifyChangeStability({ beforeContract: previous.contract, afterContract: after,
    scopeConfig: scope, replayControls: false });
  assert.equal(receipt.verdict, 'UNKNOWN_SCOPE');
});

test('a longer query name cannot supply a permission change for its shorter prefix', () => {
  const previous = instrumentCase();
  previous.contract.roles.push('reviewer');
  previous.labels.roles = { reviewer: '复核员' };
  previous.labels.queries.bookings = '乐器清单历史';
  const scope = computeImpactScope({ text: '修改乐器清单的条件，修改乐器清单历史允许复核员查看', previous, strategyDecision: decision });
  const after = structuredClone(previous.contract);
  after.queries[0].roles = [...after.queries[0].roles, 'reviewer'];
  const receipt = verifyChangeStability({ beforeContract: previous.contract, afterContract: after,
    scopeConfig: scope, replayControls: false });
  assert.equal(receipt.verdict, 'UNKNOWN_SCOPE');
});

test('removing fields within an editable query remains a separate unverified change', () => {
  const previous = instrumentCase();
  const scope = computeImpactScope({ text: '修改乐器清单的筛选条件', previous, strategyDecision: decision });
  const after = structuredClone(previous.contract);
  after.queries[0].fields = ['_id'];
  const receipt = verifyChangeStability({ beforeContract: previous.contract, afterContract: after,
    scopeConfig: scope, replayControls: false });
  assert.equal(receipt.verdict, 'UNKNOWN_SCOPE');
  assert.ok(receipt.actualChanges.some(change => change.key === 'query:instruments'));
  assert.ok(receipt.unresolvedChanges.includes('query:instruments'));
});

test('a selected reference in a read-only request does not grant a command change', () => {
  const previous = instrumentCase();
  const scope = computeImpactScope({ text: '看看这个按钮的情况', previous,
    selectedTarget: { target: 'form_registerInstrument::submit' }, strategyDecision: decision });
  assert.equal(scope.status, 'unknown');
  assert.deepEqual(scope.commands, []);
});

test('a polite explanatory question about a selected control grants no change permission', () => {
  const previous = instrumentCase();
  const scope = computeImpactScope({ text: '请解释这个按钮为什么需要审批', previous,
    selectedTarget: { target: 'form_registerInstrument::submit' }, strategyDecision: decision });
  assert.equal(scope.status, 'unknown');
  assert.deepEqual(scope.commands, []);
});

test('a substantive answer can resolve a selected change after a polite question', () => {
  const previous = instrumentCase();
  const scope = computeImpactScope({ text: '请问这个按钮的最低数量是多少？', answers: [{ text: '至少 2 件' }], previous,
    selectedTarget: { target: 'form_registerInstrument::submit' }, strategyDecision: decision });
  assert.equal(scope.status, 'known');
  assert.deepEqual(scope.commands, ['registerInstrument']);
});

test('a polite request phrased as a question can still explicitly change the selected control', () => {
  const previous = instrumentCase();
  const scope = computeImpactScope({ text: '能不能把这个按钮的条件改成至少 2 件？', previous,
    selectedTarget: { target: 'form_registerInstrument::submit' }, strategyDecision: decision });
  assert.equal(scope.status, 'known');
  assert.deepEqual(scope.commands, ['registerInstrument']);
});

test('an unrelated selection does not gain permission from another named target', () => {
  const previous = instrumentCase();
  const scope = computeImpactScope({ text: '修改乐器的名称，预约保持不变', previous,
    selection: { entity: 'booking' }, selectedTarget: { target: 'form_makeBooking::submit' }, strategyDecision: decision });
  assert.deepEqual(scope.entities, ['instrument']);
  assert.deepEqual(scope.commands, []);
  assert.deepEqual(scope.nodes, []);
});

test('an explanatory clause cannot authorize its selected control during a different change', () => {
  const previous = instrumentCase();
  const scope = computeImpactScope({ text: '请解释这个按钮为什么需要审批，修改乐器的名称', previous,
    selectedTarget: { target: 'form_makeBooking::submit' }, strategyDecision: decision });
  assert.deepEqual(scope.entities, ['instrument']);
  assert.deepEqual(scope.commands, []);
});

test('a question about one object does not authorize it during another named change', () => {
  const previous = instrumentCase();
  const scope = computeImpactScope({ text: '修改预约会影响什么？修改乐器的名称', previous, strategyDecision: decision });
  assert.deepEqual(scope.entities, ['instrument']);
  assert.deepEqual(scope.frozenEntities, ['booking']);
});

test('an explicitly preserved selected control does not gain permission from another named target', () => {
  const previous = instrumentCase();
  const scope = computeImpactScope({ text: '保留这个按钮，修改乐器的名称', previous,
    selectedTarget: { target: 'form_makeBooking::submit' }, strategyDecision: decision });
  assert.deepEqual(scope.entities, ['instrument']);
  assert.deepEqual(scope.commands, []);
  assert.deepEqual(scope.nodes, []);
});

test('an affirmative selected reference can accompany a separate named request', () => {
  const previous = instrumentCase();
  const scope = computeImpactScope({ text: '修改这个按钮的条件，同时修改乐器的名称', previous,
    selectedTarget: { target: 'form_makeBooking::submit' }, strategyDecision: decision });
  assert.deepEqual(scope.entities, ['instrument']);
  assert.deepEqual(scope.commands, ['makeBooking']);
});

test('a shared view and reads do not authorize writes to its other bindings', () => {
  const { contract, presentation } = instrumentCase();
  const shared = structuredClone(presentation);
  shared.views[0].root.children.push(structuredClone(shared.views[1].root));
  shared.views.splice(1, 1);
  const graph = buildImpactGraph(contract, shared, { entities: ['instrument'], views: [shared.views[0].id] });
  const frozen = new Set(graph.frozen.map(a => a.key));
  assert.ok(frozen.has('entity:booking'));
  assert.ok(frozen.has('command:makeBooking'));
  assert.ok(frozen.has('query:bookings'));
});

test('another view reading the selected entity is preserved and its proposed drift is disclosed', async () => {
  const previous = instrumentCase();
  previous.presentation.views.push({ id: 'view_instrument_readonly', title: 'Secondary', roles: ['keeper'],
    root: { id: 'secondary_root', type: 'text', query: 'instruments', field: 'name' } });
  const unrelated = structuredClone(previous.presentation.views.at(-1));
  const out = await generateNativePresentation({ contract: previous.contract, previous, request: '修改乐器的名称',
    changeContext: { text: '修改乐器的名称', selection: { entity: 'instrument' } },
    ask: async () => {
      const candidate = structuredClone(previous.presentation);
      candidate.views.at(-1).title = 'Unexpected';
      return JSON.stringify(candidate);
    } });
  assert.deepEqual(out.presentation.views.find(view => view.id === unrelated.id), unrelated);
  assert.equal(out.stabilityReceipt.verdict, 'UNKNOWN_SCOPE');
  assert.ok(out.stabilityReceipt.unresolvedChanges.includes(`view:${unrelated.id}`));
});

test('an unchanged old view does not certify a new entity field is exposed', async () => {
  const previous = instrumentCase();
  const contract = structuredClone(previous.contract);
  contract.entities[0].fields.push({ id: 'location', type: 'text' });
  const out = await generateNativePresentation({ contract, previous, request: '修改乐器，增加位置',
    changeContext: { text: '修改乐器，增加位置', selection: { entity: 'instrument' } },
    ask: async () => JSON.stringify(previous.presentation) });
  assert.equal(out.stabilityReceipt.verdict, 'UNKNOWN_SCOPE');
  assert.ok(out.stabilityReceipt.unresolvedChanges.includes('view:view_instrument'));
});

test('a query-only edit reports the actual edit and keeps unrelated changes outside scope', () => {
  const { contract, presentation } = instrumentCase();
  const after = structuredClone(contract);
  after.queries[0].where = false;
  after.commands[1].guard = false;
  const receipt = verifyChangeStability({ beforeContract: contract, afterContract: after,
    beforePresentation: presentation, afterPresentation: presentation,
    scopeConfig: { queries: ['instruments'] }, replayControls: false });
  assert.ok(receipt.actualChanges.some(c => c.key === 'query:instruments' && c.change === 'modified'));
  assert.ok(receipt.violations.some(v => v.key === 'command:makeBooking'));
  assert.ok(!receipt.violations.some(v => v.key === 'query:instruments'));
  assert.ok(receipt.retest.includes('view:view_instrument'));
});

test('a dependent rule change needs review rather than automatic permission or automatic rejection', () => {
  const { contract, presentation } = instrumentCase();
  const after = structuredClone(contract);
  after.commands[0].guard = false;
  const receipt = verifyChangeStability({ beforeContract: contract, afterContract: after,
    beforePresentation: presentation, afterPresentation: presentation,
    scopeConfig: { entities: ['instrument'] }, replayControls: false });
  assert.equal(receipt.verdict, 'UNKNOWN_SCOPE');
  assert.ok(receipt.unresolvedChanges.includes('command:registerInstrument'));
  assert.ok(!receipt.violations.some(v => v.key === 'command:registerInstrument'));
});

test('deletions and new cross-object writes cannot hide in an authorized command', () => {
  const { contract, presentation } = instrumentCase();
  const after = structuredClone(contract);
  after.queries = after.queries.filter(q => q.id !== 'bookings');
  after.commands[0].effects.push({ op: 'insert', entity: 'booking', set: { note: 'unexpected' } });
  after.commands[0].modifies.push('booking.note');
  const receipt = verifyChangeStability({ beforeContract: contract, afterContract: after,
    beforePresentation: presentation, afterPresentation: presentation,
    scopeConfig: { commands: ['registerInstrument'] }, replayControls: false });
  assert.ok(receipt.actualChanges.some(c => c.key === 'query:bookings' && c.change === 'removed'));
  assert.ok(receipt.violations.some(v => v.key === 'query:bookings'));
  assert.ok(receipt.violations.some(v => v.code === 'CROSS_ENTITY_WRITE' && v.id === 'registerInstrument'));
});

test('a newly authorized command cannot add an unrelated cross-object write', () => {
  const { contract, presentation } = instrumentCase();
  const after = structuredClone(contract);
  after.commands.push({ ...structuredClone(contract.commands[0]), id: 'checkInstrument',
    effects: [...structuredClone(contract.commands[0].effects), { op: 'insert', entity: 'booking', set: { note: 'unexpected' } }],
    modifies: ['instrument.name', 'booking.note'] });
  const receipt = verifyChangeStability({ beforeContract: contract, afterContract: after,
    beforePresentation: presentation, afterPresentation: presentation,
    scopeConfig: { commands: ['checkInstrument'], entities: ['instrument'] }, replayControls: false });
  assert.ok(receipt.violations.some(v => v.code === 'CROSS_ENTITY_WRITE' && v.id === 'checkInstrument'));
});

test('an explicitly requested follow-up write is not mistaken for an unrelated object', () => {
  const previous = instrumentCase();
  const scope = computeImpactScope({ text: '修改登记乐器，完成后更新预约', previous, strategyDecision: decision });
  const after = structuredClone(previous.contract);
  after.commands[0].effects.push({ op: 'update', entity: 'booking', set: { note: 'linked' } });
  after.commands[0].modifies.push('booking.note');
  const receipt = verifyChangeStability({ beforeContract: previous.contract, afterContract: after,
    scopeConfig: scope, replayControls: false });
  assert.ok(scope.entities.includes('booking'));
  assert.ok(scope.commands.includes('registerInstrument'));
  assert.equal(receipt.verdict, 'PASS');
  after.commands[0].effects.at(-1).op = 'insert';
  const differentWrite = verifyChangeStability({ beforeContract: previous.contract, afterContract: after,
    scopeConfig: scope, replayControls: false });
  assert.equal(differentWrite.verdict, 'UNKNOWN_SCOPE');
});

test('editing a command does not silently authorize a new delete operation on its original entity', () => {
  const previous = instrumentCase();
  const scope = computeImpactScope({ text: '修改登记乐器的条件', previous, strategyDecision: decision });
  const after = structuredClone(previous.contract);
  after.commands[0].effects.push({ op: 'delete', entity: 'instrument' });
  const receipt = verifyChangeStability({ beforeContract: previous.contract, afterContract: after,
    scopeConfig: scope, replayControls: false });
  assert.equal(receipt.verdict, 'UNKNOWN_SCOPE');
});

test('a new command cannot authorize its own first write target', () => {
  const { contract, presentation } = instrumentCase();
  const after = structuredClone(contract);
  after.commands.push({ ...structuredClone(contract.commands[1]), id: 'newCommand' });
  const receipt = verifyChangeStability({ beforeContract: contract, afterContract: after,
    beforePresentation: presentation, afterPresentation: presentation,
    scopeConfig: { commands: ['newCommand'] }, replayControls: false });
  assert.equal(receipt.verdict, 'UNKNOWN_SCOPE');
  assert.ok(receipt.unresolvedChanges.includes('command:newCommand'));
});

test('unknown scope is reported as unknown instead of a successful freeze', () => {
  const { contract, presentation } = instrumentCase();
  const receipt = verifyChangeStability({ beforeContract: contract, afterContract: contract,
    beforePresentation: presentation, afterPresentation: presentation,
    scopeConfig: { status: 'unknown' }, replayControls: false });
  assert.equal(receipt.passed, false);
  assert.equal(receipt.verdict, 'UNKNOWN_SCOPE');
});

test('an unresolved scope does not call a possible requested change an established violation', () => {
  const { contract, presentation } = instrumentCase();
  const after = structuredClone(contract);
  after.commands[0].guard = false;
  const receipt = verifyChangeStability({ beforeContract: contract, afterContract: after,
    beforePresentation: presentation, afterPresentation: presentation,
    scopeConfig: { status: 'unknown' } });
  assert.equal(receipt.verdict, 'UNKNOWN_SCOPE');
  assert.ok(receipt.actualChanges.some(change => change.key === 'command:registerInstrument'));
  assert.ok(!receipt.violations.some(violation => violation.key === 'command:registerInstrument'));
});

test('an unresolved scope does not claim an added cross-object write is a proven violation', () => {
  const { contract, presentation } = instrumentCase();
  const after = structuredClone(contract);
  after.commands[0].effects.push({ op: 'update', entity: 'booking', set: { note: 'linked' } });
  after.commands[0].modifies.push('booking.note');
  const receipt = verifyChangeStability({ beforeContract: contract, afterContract: after,
    beforePresentation: presentation, afterPresentation: presentation,
    scopeConfig: { status: 'unknown', commands: ['registerInstrument'] }, replayControls: false });
  assert.equal(receipt.verdict, 'UNKNOWN_SCOPE');
  assert.ok(receipt.unresolvedChanges.includes('command:registerInstrument'));
  assert.ok(!receipt.violations.some(violation => violation.code === 'CROSS_ENTITY_WRITE'));
});

test('a changed scenario for the selected command requires independent review instead of a false violation', () => {
  const { contract, presentation } = instrumentCase();
  contract.scenarios = [{ id: 'registerCase', sources: ['request'], steps: [
    { actor: { id: 'a', roles: ['keeper'] }, command: 'registerInstrument', input: { name: 'flute' }, expect: { status: 'ok', id: 1 } },
  ] }];
  const after = structuredClone(contract);
  after.commands[0].guard = false;
  after.scenarios[0].steps[0].expect = { status: 'denied', code: 'GUARD', ruleId: 'registerInstrument' };
  const receipt = verifyChangeStability({ beforeContract: contract, afterContract: after,
    beforePresentation: presentation, afterPresentation: presentation,
    scopeConfig: { commands: ['registerInstrument'] } });
  assert.equal(receipt.verdict, 'UNKNOWN_SCOPE');
  assert.ok(receipt.unresolvedChanges.includes('scenario:registerCase'));
  assert.ok(!receipt.violations.some(v => v.key === 'scenario:registerCase'));
});

test('role and quality changes appear in the actual differences', () => {
  const { contract, presentation } = instrumentCase();
  const after = structuredClone(contract);
  after.roles.push('auditor');
  after.qualityContracts = [{ id: 'latency', sources: ['request'], metric: 'latency', unit: 'ms', target: 100 }];
  const receipt = verifyChangeStability({ beforeContract: contract, afterContract: after,
    beforePresentation: presentation, afterPresentation: presentation,
    scopeConfig: { commands: ['makeBooking'] }, replayControls: false });
  assert.ok(receipt.actualChanges.some(c => c.key === 'role:auditor' && c.change === 'added'));
  assert.ok(receipt.actualChanges.some(c => c.key === 'quality:latency' && c.change === 'added'));
  assert.equal(receipt.verdict, 'UNKNOWN_SCOPE');
});

test('control replay uses the original initial state and steps in an isolated kernel', () => {
  const { contract, presentation } = instrumentCase();
  contract.scenarios = [{ id: 'readOriginal', sources: ['request'],
    initial: { instrument: [{ _id: 1, _rev: 1, _createdBy: 'a', _createdAt: '2026-12-30T00:00:00.000Z', name: 'flute' }] },
    steps: [{ actor: { id: 'a', roles: ['keeper'] }, query: 'instruments', expect: { status: 'ok', rows: [{ _id: 1, name: 'flute' }] } }] }];
  const after = structuredClone(contract);
  after.scenarios[0].initial.instrument[0].name = 'rewritten';
  const receipt = verifyChangeStability({ beforeContract: contract, afterContract: after,
    beforePresentation: presentation, afterPresentation: presentation, scopeConfig: { commands: ['makeBooking'] } });
  assert.equal(receipt.scenarioReplays.length, 1);
  assert.equal(receipt.scenarioReplays[0].pass, true);
});

test('control replay checks a real denial and does not alter a separate trial database', t => {
  const { contract, presentation } = instrumentCase();
  contract.commands[0].guard = false;
  contract.scenarios = [{ id: 'denyAndRead', sources: ['request'],
    initial: { instrument: [{ _id: 1, _rev: 1, _createdBy: 'a', _createdAt: '2026-12-30T00:00:00.000Z', name: 'flute' }] },
    steps: [
      { actor: { id: 'a', roles: ['keeper'] }, command: 'registerInstrument', input: { name: 'drum' },
        expect: { status: 'denied', code: 'GUARD', ruleId: 'registerInstrument' } },
      { actor: { id: 'a', roles: ['keeper'] }, query: 'instruments', expect: { status: 'ok', rows: [{ _id: 1, name: 'flute' }] } },
    ] }];
  const root = mkdtempSync(join(tmpdir(), 'aisep-p-control-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, 'trial.sqlite');
  const trial = openKernel(contract, { filename: file });
  assert.equal(trial.command('makeBooking', { id: 'a', roles: ['keeper'] }, { note: 'kept' }).status, 'ok');
  trial.close();
  const diskBefore = readFileSync(file);
  const after = structuredClone(contract);
  after.commands[0].guard = true;
  const receipt = verifyChangeStability({ beforeContract: contract, afterContract: after,
    beforePresentation: presentation, afterPresentation: presentation, scopeConfig: { commands: ['makeBooking'] } });
  assert.equal(receipt.scenarioReplays[0].baselinePass, true);
  assert.equal(receipt.scenarioReplays[0].candidatePass, false);
  assert.ok(receipt.violations.some(violation => violation.code === 'CONTROL_REGRESSION'));
  assert.deepEqual(readFileSync(file), diskBefore);
});

test('a failing baseline is not reported as a new regression or a successful control', () => {
  const { contract, presentation } = instrumentCase();
  contract.scenarios = [{ id: 'badBaseline', sources: ['request'], steps: [
    { actor: { id: 'a', roles: ['keeper'] }, query: 'instruments', expect: { status: 'ok', rows: [{ _id: 1, name: 'missing' }] } },
  ] }];
  const receipt = verifyChangeStability({ beforeContract: contract, afterContract: structuredClone(contract),
    beforePresentation: presentation, afterPresentation: presentation, scopeConfig: { commands: ['makeBooking'] } });
  assert.equal(receipt.scenarioReplays[0].baselinePass, false);
  assert.equal(receipt.verdict, 'UNKNOWN_SCOPE');
  assert.ok(!receipt.violations.some(v => v.code === 'CONTROL_REGRESSION'));
});

test('a valid selected style change is limited to that exact target', async () => {
  const previous = instrumentCase();
  const selectedTarget = { target: 'm_instrument_total::value' };
  const out = await generateNativePresentation({ contract: previous.contract, previous, request: '把这个数字改成蓝色',
    cosmetic: true, selectedTarget,
    ask: async () => JSON.stringify({ styleOverrides: [{ target: selectedTarget.target, style: { color: 'blue' } }] }),
  });
  assert.equal(out.mode, 'patch');
  assert.equal(out.stabilityReceipt.passed, true);
  assert.equal(out.presentation.overrides[0].target, selectedTarget.target);
  const rejected = await generateNativePresentation({ contract: previous.contract, previous, request: '把这个数字改成蓝色',
    cosmetic: true, selectedTarget,
    ask: async () => JSON.stringify({ themePatch: { accent: 'rose' }, styleOverrides: [{ target: selectedTarget.target, style: { color: 'blue' } }] }),
  });
  assert.equal(rejected.mode, 'patch-fallback');
  assert.ok(rejected.diagnostics.some(diagnostic => diagnostic.code === 'UI_EDIT_SCOPE'));
  assert.deepEqual(rejected.presentation, previous.presentation);
});

test('an existing node does not prove an invented style part exists', async () => {
  const previous = instrumentCase();
  const selectedTarget = { target: 'm_instrument_total::missing-part' };
  const out = await generateNativePresentation({ contract: previous.contract, previous, request: '把这个改成蓝色',
    cosmetic: true, selectedTarget,
    ask: async () => JSON.stringify({ styleOverrides: [{ target: selectedTarget.target, style: { color: 'blue' } }] }) });
  assert.equal(out.mode, 'patch');
  assert.equal(out.stabilityReceipt.verdict, 'UNKNOWN_SCOPE');
  assert.equal(out.stabilityReceipt.passed, false);
  assert.match(out.stabilityReceipt.scopeDiagnostic, /rendered part/u);
});

test('a surviving node ID does not prove its old style part survived a changed node', () => {
  const { contract, presentation } = instrumentCase();
  const before = structuredClone(presentation);
  before.overrides = [{ id: 'ovr', target: 'm_instrument_total::value', style: { color: 'blue' } }];
  const after = structuredClone(before);
  walkPresentationNode(after.views[0].root, node => {
    if (node.id === 'm_instrument_total') {
      for (const key of Object.keys(node)) delete node[key];
      Object.assign(node, { id: 'm_instrument_total', type: 'text', text: 'No metric' });
    }
  });
  const receipt = verifyChangeStability({ beforeContract: contract, afterContract: contract,
    beforePresentation: before, afterPresentation: after,
    scopeConfig: { views: [before.views[0].id], nodes: ['m_instrument_total'] }, replayControls: false });
  assert.equal(receipt.overrideAudit[0].status, 'TARGET_UNVERIFIED');
  assert.equal(receipt.verdict, 'UNKNOWN_SCOPE');
});

test('a stored semantic anchor alone does not prove a removed target still receives its style', () => {
  const { contract, presentation } = instrumentCase();
  const before = structuredClone(presentation);
  before.overrides = [{ id: 'ovr', target: 'm_instrument_total::value',
    semanticAnchor: { query: 'missingQuery', field: 'missingField', part: 'value' }, style: { color: 'blue' } }];
  const after = structuredClone(before);
  let removed = false;
  walkPresentationNode(after.views[0].root, (node, parent, slot) => {
    if (node.id !== 'm_instrument_total' || !parent) return;
    if (Array.isArray(parent[slot])) parent[slot] = parent[slot].filter(child => child !== node);
    else if (parent[slot] === node) delete parent[slot];
    removed = true;
  });
  assert.equal(removed, true);
  const receipt = verifyChangeStability({ beforeContract: contract, afterContract: contract,
    beforePresentation: before, afterPresentation: after,
    scopeConfig: { views: [before.views[0].id], nodes: ['m_instrument_total'] }, replayControls: false });
  assert.notEqual(receipt.overrideAudit[0].status, 'SURVIVED_ANCHOR');
  assert.equal(receipt.passed, false);
});

test('a selected business request builds the new bindings instead of returning a cosmetic patch', async () => {
  const previous = instrumentCase();
  const contract = structuredClone(previous.contract);
  contract.commands.push({ ...structuredClone(contract.commands[0]), id: 'checkInstrument' });
  contract.queries.push({ ...structuredClone(contract.queries[0]), id: 'instrumentHistory' });
  const button = (() => {
    let id;
    const walk = node => { if (!node || typeof node !== 'object') return;
      if (node.command === 'registerInstrument') id = node.id;
      for (const v of Object.values(node)) if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') walk(v);
    };
    previous.presentation.views.forEach(v => walk(v.root));
    return id;
  })();
  assert.ok(button);
  const out = await generateNativePresentation({ contract, previous, request: '这个新增检查并显示历史',
    selectedTarget: { target: `${button}::button` }, cosmetic: false,
    ask: async () => {
      const next = structuredClone(previous.presentation);
      next.views[0].root.children.push({ id: 'check_control', type: 'button', label: 'Check', command: 'checkInstrument' },
        { id: 'history_control', type: 'table', query: 'instrumentHistory', columns: [{ field: 'name', label: 'Name' }] });
      return JSON.stringify(next);
    },
  });
  assert.notEqual(out.mode, 'patch');
  const bindings = JSON.stringify(out.presentation);
  assert.match(bindings, /"command":"checkInstrument"/u);
  assert.match(bindings, /"query":"instrumentHistory"/u);
});

test('an unresolved selected reference keeps old content and exposes new bindings as unverified', async () => {
  const previous = instrumentCase();
  const contract = structuredClone(previous.contract);
  contract.commands.push({ ...structuredClone(contract.commands[0]), id: 'checkInstrument' });
  contract.queries.push({ ...structuredClone(contract.queries[0]), id: 'instrumentHistory' });
  const out = await generateNativePresentation({ contract, previous, request: '这个新增检查并显示历史',
    selectedTarget: { target: 'missing-control::button' }, cosmetic: false,
    ask: async (_stage, _prompt, data) => JSON.stringify(data.basePresentation || {}),
  });
  assert.equal(out.stabilityReceipt.verdict, 'UNKNOWN_SCOPE');
  const bindings = JSON.stringify(out.presentation);
  assert.match(bindings, /"command":"checkInstrument"/u);
  assert.match(bindings, /"query":"instrumentHistory"/u);
  assert.deepEqual(out.presentation.views.find(v => v.id === 'view_booking'), previous.presentation.views.find(v => v.id === 'view_booking'));
});

test('a shared view still catches a change to an unrelated control', () => {
  const { contract, presentation } = instrumentCase();
  const shared = structuredClone(presentation);
  shared.views[0].root.children.push(structuredClone(shared.views[1].root));
  shared.views.splice(1, 1);
  const after = structuredClone(shared);
  const booking = after.views[0].root.children.at(-1);
  let changed = false;
  walkPresentationNode(booking, node => {
    if (node.command === 'makeBooking') { node.submitLabel = 'unexpected'; changed = true; }
  });
  assert.equal(changed, true);
  const receipt = verifyChangeStability({ beforeContract: contract, afterContract: contract,
    beforePresentation: shared, afterPresentation: after,
    scopeConfig: { views: [shared.views[0].id], commands: ['registerInstrument'] }, replayControls: false });
  assert.ok(receipt.violations.some(v => v.kind === 'node'));
});

test('reordering unrelated controls in a selected view is included in the actual changes', () => {
  const { contract, presentation } = instrumentCase();
  const after = structuredClone(presentation);
  after.views[0].root.children.reverse();
  const receipt = verifyChangeStability({ beforeContract: contract, afterContract: contract,
    beforePresentation: presentation, afterPresentation: after,
    scopeConfig: { views: [presentation.views[0].id], commands: ['registerInstrument'] }, replayControls: false });
  assert.equal(receipt.passed, false);
  assert.ok(receipt.actualChanges.some(change => change.kind === 'node' && change.detail === 'order'));
});

test('moving a selected control past unchanged siblings does not report the siblings reordered', () => {
  const { contract, presentation } = instrumentCase();
  const before = structuredClone(presentation);
  before.views[0].root.children = [
    { id: 'first_text', type: 'text', text: 'First' },
    { id: 'selected_control', type: 'button', label: 'Register', command: 'registerInstrument' },
    { id: 'second_text', type: 'text', text: 'Second' },
  ];
  const after = structuredClone(before);
  after.views[0].root.children.unshift(after.views[0].root.children.splice(1, 1)[0]);
  const receipt = verifyChangeStability({ beforeContract: contract, afterContract: contract,
    beforePresentation: before, afterPresentation: after,
    scopeConfig: { views: [before.views[0].id], nodes: ['selected_control'], commands: ['registerInstrument'] }, replayControls: false });
  assert.equal(receipt.verdict, 'PASS');
  assert.ok(receipt.actualChanges.some(change => change.kind === 'node' && change.detail === 'order'));
});

test('adding an unrelated command control to a selected view is not reported as protected', () => {
  const { contract, presentation } = instrumentCase();
  const after = structuredClone(presentation);
  after.views[0].root.children.push({ id: 'new_unrelated', type: 'button', label: 'Other', command: 'makeBooking' });
  const receipt = verifyChangeStability({ beforeContract: contract, afterContract: contract,
    beforePresentation: presentation, afterPresentation: after,
    scopeConfig: { views: [presentation.views[0].id], commands: ['registerInstrument'] }, replayControls: false });
  assert.equal(receipt.passed, false);
  assert.equal(receipt.verdict, 'UNKNOWN_SCOPE');
  assert.ok(receipt.actualChanges.some(change => change.key === 'node:new_unrelated' && change.change === 'added'));
  assert.ok(receipt.unresolvedChanges.includes('node:new_unrelated'));
});

test('a new control tied to the selected command can be distinguished from an unbound addition', () => {
  const { contract, presentation } = instrumentCase();
  const after = structuredClone(presentation);
  after.views[0].root.children.push({ id: 'new_related', type: 'button', label: 'Register', command: 'registerInstrument' });
  const args = { beforeContract: contract, afterContract: contract, beforePresentation: presentation,
    afterPresentation: after, scopeConfig: { views: [presentation.views[0].id], commands: ['registerInstrument'] }, replayControls: false };
  assert.equal(verifyChangeStability(args).verdict, 'PASS');
  after.views[0].root.children.push({ id: 'unbound_text', type: 'text', text: 'Unrelated statement' });
  const receipt = verifyChangeStability(args);
  assert.equal(receipt.verdict, 'UNKNOWN_SCOPE');
  assert.ok(receipt.unresolvedChanges.includes('node:unbound_text'));
});

test('a selected style patch preserves valid unrelated controls without normalizing them', async () => {
  const previous = instrumentCase();
  previous.contract.commands.push({ id: 'finishBooking', sources: ['request'], roles: ['keeper'],
    target: { entity: 'booking', by: 'id' }, input: [{ id: 'id', type: 'ref(booking)', required: true }],
    guard: true, effects: [{ op: 'update', entity: 'booking', set: { note: 'done' } }], modifies: ['booking.note'], ensures: [] });
  previous.presentation.views.find(view => view.id === 'view_booking').root.children.push({
    id: 'actions_booking', type: 'table', query: 'bookings', columns: [{ field: 'note', label: 'Note' }],
    rowActions: [{ id: 'btn_finishBooking', type: 'button', label: 'Finish', command: 'finishBooking' }],
  });
  const otherView = structuredClone(previous.presentation.views.find(view => view.id === 'view_booking'));
  const target = 'm_instrument_total::value';
  const out = await generateNativePresentation({ contract: previous.contract, previous,
    request: '把这个数字改成蓝色', cosmetic: true, selectedTarget: { target },
    ask: async () => JSON.stringify({ styleOverrides: [{ target, style: { color: 'blue' } }] }) });
  assert.equal(out.mode, 'patch');
  assert.deepEqual(out.presentation.views.find(view => view.id === 'view_booking'), otherView);
  assert.equal(out.stabilityReceipt.verdict, 'PASS');
});

for (const [first, firstLabel, second, secondLabel] of [
  ['exhibit', '展品', 'loan', '借展'],
  ['specimen', '岩芯', 'analysis', '检测'],
  ['rehearsal', '排练', 'venue', '场地'],
]) {
  test(`scope does not treat a mentioned dependency as a target: ${first}`, () => {
    const previous = { contract: { entities: [{ id: first }, { id: second }], commands: [], queries: [], invariants: [] },
      labels: { entities: { [first]: firstLabel, [second]: secondLabel } } };
    const scope = computeImpactScope({ text: `修改${firstLabel}的状态，${secondLabel}保持不变`, previous, strategyDecision: decision });
    assert.deepEqual(scope.inScopeEntities, [first]);
    assert.deepEqual(scope.frozenEntities, [second]);
  });
}

test('a proven out-of-scope business edit is rejected before UI files are written', async t => {
  const previous = instrumentCase();
  const contract = structuredClone(previous.contract);
  contract.commands[1].guard = false;
  const root = mkdtempSync(join(tmpdir(), 'aisep-p-scope-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, 'output');
  await assert.rejects(generateUi({ native: true, contract, previous, dir,
    request: '修改这个登记条件', selectedTarget: { target: 'form_registerInstrument::submit' },
    ask: async (_stage, _prompt, data) => JSON.stringify(data.basePresentation || {}) }),
  error => error.code === 'UI_INVALID' && error.failure?.code === 'UI_CHANGE_SCOPE'
    && error.failure.violations.some(v => v.key === 'command:makeBooking'));
  assert.equal(existsSync(dir), false);
});
