import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizePresentation } from '../dsl/presentation.mjs';
import { alignQueryLabels, creatorRestrictedCommands } from '../dsl/query-scope.mjs';
import { generateNativePresentation } from '../gen/presentation-gen.mjs';
import { example } from './example.mjs';

const own = ['eq', ['row', '_createdBy'], ['actor.id']];
const mixed = ['or', ['eq', ['row', 'state'], 'published'], own];

function fixture(where = mixed, sources = [{ id: 's', text: 'Members can read published records or their own.' }]) {
  return {
    contract: {
      roles: ['member'], sources,
      queries: [{ id: 'list', entity: 'record', roles: ['member'], fields: ['_id', '_createdBy', 'body'], where }],
      commands: [
        { id: 'removeOwn', target: { entity: 'record', by: 'id' }, guard: own },
        { id: 'review', target: { entity: 'record', by: 'id' }, guard: true },
      ],
    },
    presentation: { version: 'aisep-p/1', views: [{ id: 'work', title: 'Workspace', root: {
      id: 'root', type: 'stack', children: [
        { id: 'count', type: 'metric', query: 'list', aggregate: 'count', label: '我的记录数' },
        { id: 'card', type: 'card', title: '我的记录', children: [{
          id: 'table', type: 'table', query: 'list', emptyText: '暂无我的记录', columns: [{ field: 'body', label: '内容' }],
          rowActions: [
            { id: 'remove', type: 'button', command: 'removeOwn', label: '删除我的记录' },
            { id: 'review', type: 'button', command: 'review', label: '审核我的记录' },
          ],
        }] },
      ],
    } }] },
  };
}

function nodes(f) {
  const normalized = normalizePresentation(f.contract, f.presentation);
  const [metric, card] = normalized.views[0].root.children;
  return { metric, card, table: card.children[0] };
}

test('mixed visibility does not turn the list, total, empty state or unrestricted action into a personal claim', () => {
  const f = fixture();
  const { metric, card, table } = nodes(f);
  assert.equal(card.title, '可见记录');
  assert.equal(metric.label, '可见记录数');
  assert.equal(table.emptyText, '暂无可见记录');
  assert.equal(table.rowActions[0].label, '删除我的记录');
  assert.equal(table.rowActions[1].label, '审核记录');
  assert.equal(f.presentation.views[0].root.children[1].title, '我的记录', 'saved P is not mutated');
});

test('a predicate that requires the current actor preserves a real personal view, even with other constraints', () => {
  const { metric, card, table } = nodes(fixture(['and', own, ['eq', ['row', 'state'], 'open']]));
  assert.equal(card.title, '我的记录');
  assert.equal(metric.label, '我的记录数');
  assert.equal(table.emptyText, '暂无我的记录');
  assert.equal(table.rowActions[1].label, '审核我的记录');
});

test('OR and role-dependent alternatives cannot be inferred personal from just one branch', () => {
  for (const where of [mixed, ['if', ['actor.hasRole', 'member'], own, true], true]) {
    const f = fixture(where);
    if (Array.isArray(where) && where[0] === 'if') f.contract.queries[0].roles = ['member', 'other'];
    assert.equal(nodes(f).card.title, '可见记录');
  }
});

test('a single authorized role can prove the applicable branch without inspecting records', () => {
  const f = fixture(['if', ['actor.hasRole', 'member'], own, true]);
  f.presentation.views[0].roles = ['member'];
  assert.equal(nodes(f).card.title, '我的记录');
});

test('an explicit user-chosen label is retained; English and a different domain are also handled', () => {
  const explicit = fixture(mixed, [{ id: 's', text: '请把标题写成“我的记录”。' }]);
  assert.equal(nodes(explicit).card.title, '我的记录');
  const other = fixture();
  other.presentation.views[0].root.children[0].label = 'My reservations';
  other.presentation.views[0].root.children[1].title = 'My reservations';
  other.presentation.views[0].root.children[1].children[0].emptyText = 'No my reservations';
  const n = nodes(other);
  assert.equal(n.card.title, 'Visible reservations');
  assert.equal(n.metric.label, 'Visible reservations');
});

test('a card aggregating different queries is not relabeled from an arbitrary child', () => {
  const f = fixture();
  f.contract.queries.push({ id: 'mine', entity: 'record', roles: ['member'], fields: ['_id'], where: own });
  f.presentation.views[0].root.children[1].children.push({ id: 'second', type: 'table', query: 'mine', columns: [] });
  assert.equal(nodes(f).card.title, '我的记录');
});

test('a single-query view and its navigation label cannot claim personal scope for a mixed query', () => {
  const f = fixture();
  f.presentation.views[0].title = '我的记录';
  assert.equal(normalizePresentation(f.contract, f.presentation).views[0].title, '可见记录');
  assert.equal(alignQueryLabels(f.contract, { queries: { list: { zh: '我的记录', en: 'My records' } } }).queries.list.zh, '可见记录');
});

test('only an unconditional creator requirement may prove an owned row from capabilities', () => {
  const f = fixture();
  f.contract.commands.push({ id: 'managerCanOverride', target: { entity: 'record', by: 'id' }, guard: ['or', own, ['actor.hasRole', 'manager']] });
  f.contract.commands.push({ id: 'assignedToMe', target: { entity: 'record', by: 'id' }, guard: ['eq', ['row', 'assignee'], ['actor.id']] });
  assert.deepEqual(creatorRestrictedCommands(f.contract), ['removeOwn']);
});

test('a query whose only known results happen to belong to the viewer is still shared', () => {
  const f = fixture(true);
  const result = nodes(f);
  assert.equal(result.card.title, '可见记录');
  assert.equal(result.metric.label, '可见记录数');
});

test('equivalent first-person wording is corrected across domains and languages', () => {
  const f = fixture();
  f.presentation.views[0].root.children[0].label = '我提交的申请数';
  f.presentation.views[0].root.children[1].title = '我提交的申请';
  f.presentation.views[0].root.children[1].children[0].emptyText = '暂无我提交的申请';
  const result = nodes(f);
  assert.equal(result.metric.label, '可见的申请数');
  assert.equal(result.card.title, '可见的申请');
  assert.equal(result.table.emptyText, '暂无可见的申请');
  result.card.title = 'My own bookings';
  const english = fixture();
  english.presentation.views[0].root.children[1].title = 'My own bookings';
  assert.equal(nodes(english).card.title, 'Visible bookings');
});

test('alternative personal wording does not leave a mixed list mislabeled', () => {
  for (const [before, after] of [
    ['自己的预约', '可见预约'], ['本人的记录', '可见记录'], ['本人提交的申请', '可见的申请'],
    ['Records created by me', 'Records (visible)'], ['Items assigned to me', 'Items (visible)'],
  ]) {
    const f = fixture();
    f.presentation.views[0].root.children[1].title = before;
    assert.equal(nodes(f).card.title, after);
  }
});

test('creator-specific wording is not justified by a different actor relationship', () => {
  const f = fixture(['eq', ['row', 'assignee'], ['actor.id']]);
  f.presentation.views[0].root.children[1].title = 'Records created by me';
  f.presentation.views[0].root.children[1].children[0].rowActions[1].label = '审核我提交的记录';
  assert.equal(nodes(f).card.title, 'Records (visible)');
  assert.equal(nodes(f).table.rowActions[1].label, '审核记录');
  assert.equal(alignQueryLabels(f.contract, { queries: { list: 'Records created by me' } }).queries.list, 'Records (visible)');
});

test('a different explicit actor-bound guard preserves a personal action without claiming creator identity', () => {
  const f = fixture();
  f.contract.commands[1].guard = ['eq', ['row', 'assignee'], ['actor.id']];
  assert.equal(nodes(f).table.rowActions[1].label, '审核我的记录');
});

test('a different actor relationship does not prove a record was created by the actor', () => {
  const f = fixture(['eq', ['row', 'assignee'], ['actor.id']]);
  f.presentation.views[0].root.children[1].title = '我创建的记录';
  assert.equal(nodes(f).card.title, '可见的记录');
});

test('normalizing an existing candidate can defer scope repair to rendering so unrelated P stays frozen', () => {
  const f = fixture();
  const unchanged = normalizePresentation(f.contract, f.presentation, {}, { alignQueryScope: false });
  assert.equal(unchanged.views[0].root.children[1].title, '我的记录');
  assert.equal(unchanged.views[0].root.children[0].label, '我的记录数');
});

test('native page author receives the actual query scope, action guard and source instead of only role and fields', async () => {
  const contract = example();
  contract.queries[0].where = ['or', ['eq', ['row', 'active'], true], own];
  contract.commands[1].guard = own;
  let received, guide;
  await generateNativePresentation({ contract, ask: async (_stage, instruction, data) => {
    received = data.contract;
    guide = instruction;
    return JSON.stringify(data.basePresentation);
  } });
  assert.deepEqual(received.queries[0].where, contract.queries[0].where);
  assert.deepEqual(received.commands[1].guard, contract.commands[1].guard);
  assert.deepEqual(received.sources, contract.sources);
  assert.deepEqual(received.queries[0].sources, contract.queries[0].sources);
  assert.match(guide, /where.*guard/su);
  assert.equal(received.scenarios, undefined, 'verification scenarios are not given as the page answer');
});
