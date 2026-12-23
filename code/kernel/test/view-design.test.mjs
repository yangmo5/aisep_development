import assert from 'node:assert/strict';
import { test } from 'node:test';
import { designInstructions, displayLanguageInstructions, productDesign } from '../gen/design.mjs';
import { labelInstructions } from '../gen/labels.mjs';
import { uiPrompt, uiVisualGuidance, viewBindings } from '../gen/prompts.mjs';
import { thinPrompt } from '../gen/thin-prompt.mjs';
import { viewDirection } from '../gen/view-design.mjs';

const amount = { id: 'amount', type: 'integer' };
const phase = { id: 'phase', type: 'enum', values: ['active', 'closed'] };
const parent = { id: 'parent', type: 'ref(group)' };
const target = { entity: 'entry', by: 'key' };
const key = { id: 'key', type: 'ref(entry)', required: true };
const step = {
  id: 'advance', roles: ['operator'], input: [key], target,
  effects: [{ op: 'update', entity: 'entry', set: { amount: ['add', ['row', 'amount'], 1] } }],
};
const change = {
  id: 'close', roles: ['operator'], input: [key], target,
  effects: [{ op: 'update', entity: 'entry', set: { phase: 'closed' } }],
};
const add = {
  id: 'create', roles: ['operator'], input: [{ id: 'amount', type: 'integer', required: true }],
  effects: [{ op: 'insert', entity: 'entry', set: { amount: ['input', 'amount'] } }],
};
const read = { id: 'entries', roles: ['operator'], entity: 'entry', fields: ['_id', 'amount', 'phase', 'parent'] };
const groups = { id: 'groups', roles: ['operator'], entity: 'group', fields: ['_id', 'name'] };
const entities = [
  { id: 'entry', fields: [amount, phase, parent] },
  { id: 'group', fields: [{ id: 'name', type: 'text' }] },
];

function spec({ commands = [], queries = [read] } = {}) {
  return { roles: ['operator', 'viewer'], entities, queries, commands };
}

function practices(contract) {
  return viewDirection({ contract }).practices.map(({ id }) => id);
}

test('legacy design is unchanged and compact direction accepts independent optional fields', () => {
  const contract = spec({ commands: [step] });
  const legacy = {
    goal: '看清当前值', tasks: [{ role: 'operator', task: '推进当前项', commands: ['advance'], queries: ['entries'] }],
    flow: [{ role: 'operator', step: '推进所选项', command: 'advance' }, { role: 'operator', step: '查看最新值', query: 'entries' }],
    layout: '选中一项后展开同一条明细', visual: '清楚对齐数值',
  };
  assert.deepEqual(productDesign(contract, legacy), legacy);
  const oldView = viewDirection({ contract, design: legacy });
  assert.equal(oldView.business, undefined);

  const direction = { focus: '  当前数值  ', tone: '纸面记录感', action: '<button>', result: '过长'.repeat(200), internal: true };
  const clean = { focus: '当前数值', tone: '纸面记录感' };
  assert.deepEqual(productDesign(contract, { direction }), { direction: clean });
  assert.deepEqual(productDesign(contract, { ...legacy, direction }), { ...legacy, direction: clean });
  assert.deepEqual(productDesign(contract, { ...legacy, direction: { result: null } }), legacy);
  assert.equal(productDesign(contract, { direction: { focus: ' \n ' } }), undefined);
  assert.equal(productDesign(contract, { ...legacy, direction, flow: [{ ...legacy.flow[0], command: 'entries' }] }), undefined);
  assert.deepEqual(viewDirection({ contract, design: { direction } }).business, clean);
  assert.deepEqual(viewDirection({ contract, design: { direction: { result: 'See the new quantity' } } }).business,
    { result: 'See the new quantity' });
});

test('visible contract structure selects practices without inspecting title, source text, labels or scenarios', () => {
  const contract = spec({ commands: [step, change, add], queries: [read, groups] });
  const result = viewDirection({ contract });
  assert.deepEqual(result.practices.map(({ id }) => id), ['first-entry', 'state-feedback', 'record-action']);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result);
  assert.match(result.checks[0], /480.*760.*横向/u);
  for (const practice of result.practices) {
    assert.deepEqual(Object.keys(practice), ['id', 'use']);
    assert.ok(practice.use.length < 80);
  }
  assert.deepEqual(viewDirection({
    contract: { ...contract, title: '非常密集的列表', sources: [{ text: '所有内容按状态显示' }], scenarios: [{ id: 'example' }] },
    labels: { entities: { entry: '完全不同的业务' } },
  }), result);
  assert.deepEqual(practices(spec()), []);
});

test('practice selection respects actual write targets, projected fields and shared read roles', () => {
  assert.deepEqual(practices(spec({ commands: [step] })), ['record-action']);
  assert.deepEqual(practices(spec({ commands: [step], queries: [{ ...read, fields: ['_id'] }] })), []);
  assert.deepEqual(practices(spec({ commands: [step], queries: [{ ...read, roles: ['viewer'] }] })), []);
  assert.deepEqual(practices(spec({ commands: [{ ...step, input: [...step.input, amount] }] })), ['record-action']);
  assert.deepEqual(practices(spec({ commands: [change], queries: [{ ...read, fields: ['_id', 'amount'] }] })), ['record-action']);
  assert.deepEqual(practices(spec({ commands: [change] })), ['state-feedback', 'record-action']);
  assert.deepEqual(practices(spec({ commands: [change], queries: [{ ...read, where: false }, groups] })), []);
  assert.deepEqual(practices(spec({ commands: [add] })), ['first-entry']);
  assert.deepEqual(practices(spec({ commands: [{ ...add, guard: false }] })), []);
});

test('same-role and different-role read paths remain independent and scoped to the affected entity and record', () => {
  const other = { ...read, id: 'other', roles: ['viewer'], fields: ['_id', 'phase'] };
  const withReaders = queries => viewDirection({ contract: spec({ commands: [add], queries }) });
  assert.deepEqual(withReaders([read, { ...groups, roles: ['viewer'] }]).visibility, { currentRoleRead: true });
  assert.deepEqual(withReaders([read, other]).visibility, { currentRoleRead: true, otherRoleRead: true });
  const handoff = withReaders([other]);
  assert.deepEqual(handoff.visibility, { otherRoleRead: true });
  assert.deepEqual(handoff.practices.map(({ id }) => id), ['role-handoff']);
  assert.equal(withReaders([{ ...other, fields: ['phase'] }]).visibility, undefined);
  assert.deepEqual(withReaders([read, { ...other, where: false }]).visibility, { currentRoleRead: true });
  assert.deepEqual(viewDirection({ contract: spec({ commands: [{ ...add, roles: ['operator', 'viewer'] }], queries: [other] }) })
    .practices.map(({ id }) => id), ['role-handoff', 'first-entry']);

  const linked = { ...step, effects: [...step.effects, { op: 'insert', entity: 'group', set: { name: 'A' } }] };
  const contract = spec({ commands: [linked], queries: [read, { ...groups, roles: ['viewer'] }] });
  assert.deepEqual(viewDirection({ contract }).visibility, { currentRoleRead: true, otherRoleRead: true });
  assert.deepEqual(practices(contract), ['role-handoff', 'record-action']);
});

test('design, labels and page use the same project language without localizing keys or values', () => {
  for (const prompt of [designInstructions, labelInstructions, thinPrompt, uiPrompt]) {
    assert.ok(prompt.includes(displayLanguageInstructions));
    assert.doesNotMatch(prompt, /简明中文|简短中文|中文桌面|中文名只进/u);
  }
  assert.match(displayLanguageInstructions, /明确指定.*中文或英文.*首轮跟随用户原话.*后续沿用现有界面语言/u);
  assert.match(displayLanguageInstructions, /参考资料和格式示例的语言不代表用户偏好/u);
  assert.match(thinPrompt, /ASCII 标识符.*角色显示名只写入 labels/u);
  assert.match(labelInstructions, /不改变任何 id 或业务值/u);
  assert.match(uiPrompt, /previousHtml.*lang.*表单值和接口编号保持原样/u);
});

test('UI prompt keeps the real bindings on both legacy and direction-aware calls', () => {
  assert.ok(uiPrompt.includes(uiVisualGuidance));
  assert.doesNotMatch(uiVisualGuidance, /data\.direction|_id|caps/u);
  for (const key of ['business', 'visibility', 'checks', 'practices']) assert.ok(uiPrompt.includes(`data.direction.${key}`));
  assert.match(uiPrompt, /design.*contract.*caps/u);
  for (const marker of ['command', 'input', 'entity', 'id', 'field', 'rule', 'private']) {
    assert.ok(uiPrompt.includes(`data-aisep-${marker}`), marker);
  }
  for (const code of ['ROLE', 'GUARD', 'INVARIANT', 'ENSURES', 'TYPE', 'TARGET']) assert.ok(uiPrompt.includes(code), code);
  assert.match(uiPrompt, /datetime-local.*UTC/u);
  const bindings = viewBindings(spec({ commands: [step, add], queries: [read, groups] }));
  assert.match(bindings, /aisep\.query\('entries',\{\}\)/u);
  assert.match(bindings, /aisep\.query\('groups',\{\}\)/u);
  assert.match(bindings, /aisep\.command\('advance',input\).*input\.key.*row\._id/u);
  assert.match(bindings, /aisep\.command\('create',input\)/u);
});
