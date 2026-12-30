import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createKernelTrial } from '../../server/core/kernel-trial.mjs';
import { deriveFallbackPresentation, walkPresentationNode } from '../dsl/presentation.mjs';
import { verifyChangeStability } from '../dsl/stability-guard.mjs';
import { computeImpactScope } from '../gen/contract-helpers.mjs';
import { generateNativePresentation } from '../gen/presentation-gen.mjs';
import { generateTurn, generateUi } from '../gen/pipeline.mjs';
import { startTrial, version } from '../gen/change.mjs';
import { renderPresentationHtml } from '../render/index.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { alice, example } from './example.mjs';
import { tempFile } from './database.mjs';

const fields = ['alpha', 'beta', 'gamma'];
const rule = { roles: ['operator'], sources: ['request'] };
const consoleContract = {
  version: 'rdl-k/1', roles: ['operator'], sources: [{ id: 'request', text: 'A control with three independent results.' }],
  entities: [{ id: 'session', fields: fields.map(id => ({ id, type: 'integer', required: true })) }],
  commands: [{ ...rule, id: 'start', input: [], guard: true,
    effects: [{ op: 'insert', entity: 'session', set: { alpha: 1, beta: 2, gamma: 3 } }],
    modifies: fields.map(id => `session.${id}`), ensures: [] }],
  queries: [{ ...rule, id: 'sessions', entity: 'session', input: [], where: true, fields: ['_id', ...fields] }],
  invariants: [], scenarios: [], gaps: [],
};
const uiHints = { createPlacement: 'inline-console' };
function boundFields(presentation) {
  const found = new Set();
  for (const view of presentation.views) walkPresentationNode(view.root, node => {
    if (node.query === 'sessions' && node.field) found.add(node.field);
  });
  return found;
}

test('a console candidate cannot lose two independently bound live results', async t => {
  const candidate = deriveFallbackPresentation(consoleContract, {}, {}, uiHints);
  const root = candidate.views[0].root;
  root.children = root.children.filter(node => node.id === 'card_console_hero_session' || node.id === 'card_console_actions_session');
  const hero = root.children.find(node => node.id === 'card_console_hero_session');
  hero.children = hero.children.filter(node => node.id === 'console_display_session');
  hero.children[0].children = hero.children[0].children.filter(node => node.id === 'console_slot_session_alpha');
  const failures = [];
  const result = await generateNativePresentation({ contract: consoleContract, guidancePack: { slices: { uiHints } },
    ask: async (_stage, _prompt, data) => { if (data.failure) failures.push(data.failure); return JSON.stringify(candidate); } });
  assert.equal(result.mode, 'fallback');
  assert.deepEqual(boundFields(result.presentation), new Set(fields));
  assert.ok(failures.flat().some(error => error.code === 'CONSOLE_RESULT_BINDING_MISSING'));
  assert.ok(result.diagnostics.some(error => error.code === 'CONSOLE_RESULT_BINDING_MISSING'
    && error.missing.some(item => item.field === 'beta')));
  const dir = dirname(tempFile(t));
  const page = await generateUi({ native: true, contract: consoleContract, dir,
    guidancePack: { slices: { uiHints } }, ask: async () => JSON.stringify(candidate) });
  assert.equal(page.mode, 'fallback');
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'ui-check.json'), 'utf8')).diagnostics, page.diagnostics);
});

test('a different console layout with the same live result bindings is accepted', async () => {
  const candidate = deriveFallbackPresentation(consoleContract, {}, {}, uiHints);
  const hero = candidate.views[0].root.children.find(node => node.id === 'card_console_hero_session');
  hero.children = [{ id: 'alternate_results', type: 'stack', dir: 'v', gap: 'md', children: hero.children }];
  const result = await generateNativePresentation({ contract: consoleContract, guidancePack: { slices: { uiHints } },
    ask: async () => JSON.stringify(candidate) });
  assert.equal(result.mode, 'native');
  assert.deepEqual(boundFields(result.presentation), new Set(fields));
});

test('a console candidate cannot keep the readouts while removing an authorized action', async () => {
  const candidate = deriveFallbackPresentation(consoleContract, {}, {}, uiHints);
  candidate.views[0].root.children = candidate.views[0].root.children
    .filter(node => node.id !== 'card_console_actions_session');
  const failures = [];
  const result = await generateNativePresentation({ contract: consoleContract, guidancePack: { slices: { uiHints } },
    ask: async (_stage, _prompt, data) => { if (data.failure) failures.push(data.failure); return JSON.stringify(candidate); } });
  assert.equal(result.mode, 'fallback');
  assert.ok(failures.flat().some(error => error.code === 'CONSOLE_ACTION_BINDING_MISSING'
    && error.missing.some(item => item.command === 'start' && item.role === 'operator')));
});

test('a console action hidden from an authorized operator is not counted as reachable', async () => {
  const contract = structuredClone(consoleContract);
  contract.roles.push('observer');
  contract.commands[0].roles.push('observer');
  contract.queries[0].roles.push('observer');
  const candidate = deriveFallbackPresentation(contract, {}, {}, uiHints);
  for (const view of candidate.views) walkPresentationNode(view.root, node => {
    if (node.command === 'start') node.visibleTo = ['observer'];
  });
  const result = await generateNativePresentation({ contract, guidancePack: { slices: { uiHints } },
    ask: async () => JSON.stringify(candidate) });
  assert.equal(result.mode, 'fallback');
});

test('a console creation action on a result row alone is unavailable when there are no rows', async () => {
  const candidate = deriveFallbackPresentation(consoleContract, {}, {}, uiHints);
  candidate.views[0].root.children = candidate.views[0].root.children
    .filter(node => node.id !== 'card_console_actions_session');
  for (const view of candidate.views) walkPresentationNode(view.root, node => {
    if (node.type === 'table' && node.query === 'sessions') {
      node.rowActions = [{ id: 'start_from_result', type: 'button', label: 'Start', command: 'start' }];
    }
  });
  const result = await generateNativePresentation({ contract: consoleContract, guidancePack: { slices: { uiHints } },
    ask: async () => JSON.stringify(candidate) });
  assert.equal(result.mode, 'fallback');
});

test('bindings hidden in ignored primitive children do not count as rendered results or actions', async () => {
  const candidate = deriveFallbackPresentation(consoleContract, {}, {}, uiHints);
  const root = candidate.views[0].root;
  root.children = [{ id: 'ignored_content', type: 'callout', title: 'Status', children: root.children }];
  const result = await generateNativePresentation({ contract: consoleContract, guidancePack: { slices: { uiHints } },
    ask: async () => JSON.stringify(candidate) });
  assert.equal(result.mode, 'fallback');
});

test('the same authorized console action may use an accessible overlay instead', async () => {
  const candidate = deriveFallbackPresentation(consoleContract, {}, {}, uiHints);
  const actionCard = candidate.views[0].root.children.find(node => node.id === 'card_console_actions_session');
  const actions = actionCard.children[0];
  actions.children = [{ id: 'alternative_action', type: 'modal', title: 'Start', triggerLabel: 'Open action',
    content: { id: 'alternative_start', type: 'button', label: 'Start', command: 'start' } }];
  const result = await generateNativePresentation({ contract: consoleContract, guidancePack: { slices: { uiHints } },
    ask: async () => JSON.stringify(candidate) });
  assert.equal(result.mode, 'native');
});

test('a console with an input form still checks every live result', async () => {
  const contract = structuredClone(consoleContract);
  contract.commands[0].input = [{ id: 'value', type: 'integer', required: true }];
  const candidate = deriveFallbackPresentation(contract, {}, {}, uiHints);
  const hero = candidate.views[0].root.children.find(node => node.id === 'card_console_hero_session');
  const display = hero.children.find(node => node.id === 'console_display_session');
  display.children = display.children.filter(node => node.id !== 'console_slot_session_beta');
  const result = await generateNativePresentation({ contract, guidancePack: { slices: { uiHints } },
    ask: async () => JSON.stringify(candidate) });
  assert.equal(result.mode, 'fallback');
});

test('a console action form cannot omit a required command input', async () => {
  const contract = structuredClone(consoleContract);
  contract.commands[0].input = [
    { id: 'value', type: 'integer', required: true },
    { id: 'note', type: 'text', required: true },
  ];
  const candidate = deriveFallbackPresentation(contract, {}, {}, uiHints);
  for (const view of candidate.views) walkPresentationNode(view.root, node => {
    if (node.type === 'form' && node.command === 'start') node.fields = node.fields.filter(field => field.name !== 'note');
  });
  const result = await generateNativePresentation({ contract, guidancePack: { slices: { uiHints } },
    ask: async () => JSON.stringify(candidate) });
  assert.equal(result.mode, 'fallback');
});

test('a console result hidden from an authorized reader is not counted as present', async () => {
  const contract = structuredClone(consoleContract);
  contract.roles.push('observer');
  contract.queries[0].roles.push('observer');
  const candidate = deriveFallbackPresentation(contract, {}, {}, uiHints);
  for (const view of candidate.views) walkPresentationNode(view.root, node => {
    if (node.query === 'sessions' && node.field === 'beta') node.visibleTo = ['observer'];
  });
  const result = await generateNativePresentation({ contract, guidancePack: { slices: { uiHints } },
    ask: async () => JSON.stringify(candidate) });
  assert.equal(result.mode, 'fallback');
});

test('a filtered latest metric cannot impersonate an unfiltered live result', async () => {
  const candidate = deriveFallbackPresentation(consoleContract, {}, {}, uiHints);
  for (const view of candidate.views) walkPresentationNode(view.root, node => {
    if (node.query === 'sessions' && node.field === 'gamma') node.filter = { field: 'alpha', op: 'eq', value: 1 };
  });
  const result = await generateNativePresentation({ contract: consoleContract, guidancePack: { slices: { uiHints } },
    ask: async () => JSON.stringify(candidate) });
  assert.equal(result.mode, 'fallback');
});

test('a repeat showing many rows cannot impersonate the current live result', async () => {
  const candidate = deriveFallbackPresentation(consoleContract, {}, {}, uiHints);
  const root = candidate.views[0].root;
  const hero = root.children.find(node => node.id === 'card_console_hero_session');
  hero.children = [{ id: 'history_repeat', type: 'repeat', query: 'sessions', layout: 'list',
    item: { id: 'history_values', type: 'stack', children: fields.map(field => ({
      id: `history_${field}`, type: 'text', query: 'sessions', field,
    })) } }];
  const result = await generateNativePresentation({ contract: consoleContract, guidancePack: { slices: { uiHints } },
    ask: async () => JSON.stringify(candidate) });
  assert.equal(result.mode, 'fallback');
});

test('a proposed readout filter is not silently discarded before completeness checking', async () => {
  const candidate = deriveFallbackPresentation(consoleContract, {}, {}, uiHints);
  for (const view of candidate.views) walkPresentationNode(view.root, node => {
    if (node.type === 'text' && node.query === 'sessions' && node.field === 'alpha') {
      node.filter = { field: 'alpha', op: 'eq', value: 1 };
    }
  });
  const result = await generateNativePresentation({ contract: consoleContract, guidancePack: { slices: { uiHints } },
    ask: async () => JSON.stringify(candidate) });
  assert.notEqual(result.mode, 'native');
});

test('a later console revision can propose hiding a result for explicit review', async () => {
  const presentation = deriveFallbackPresentation(consoleContract, {}, {}, uiHints);
  const previous = { contract: consoleContract, presentation, html: renderPresentationHtml({ contract: consoleContract, presentation }) };
  const candidate = structuredClone(presentation);
  const hero = candidate.views[0].root.children.find(node => node.id === 'card_console_hero_session');
  const display = hero.children.find(node => node.id === 'console_display_session');
  display.children = display.children.filter(node => node.id !== 'console_slot_session_beta');
  const out = await generateNativePresentation({ contract: consoleContract, previous, request: '重新组织这个面板',
    guidancePack: { slices: { uiHints } }, ask: async () => JSON.stringify(candidate) });
  assert.equal(out.mode, 'native');
  assert.equal(out.stabilityReceipt.verdict, 'UNKNOWN_SCOPE');
  assert.ok(out.stabilityReceipt.actualChanges.some(change => change.change === 'removed'));
});

test('one task view may contain bindings for two entities even when a shell hint is present', async () => {
  const contract = structuredClone(consoleContract);
  contract.entities.push({ id: 'device', fields: [{ id: 'name', type: 'text', required: true }] });
  contract.queries.push({ ...rule, id: 'devices', entity: 'device', input: [], where: true, fields: ['_id', 'name'] });
  const candidate = deriveFallbackPresentation(contract, {});
  assert.equal(candidate.views.length, 2);
  candidate.views[0].root.children.push(candidate.views[1].root);
  candidate.views = [candidate.views[0]];
  candidate.navigation = 'single';
  const hints = { lockShell: true, canonicalViews: true };
  let prompt;
  const out = await generateNativePresentation({ contract, guidancePack: { slices: { uiHints: hints } },
    ask: async (_stage, instruction) => { prompt = instruction; return JSON.stringify(candidate); } });
  assert.equal(out.mode, 'native');
  assert.equal(out.presentation.views.length, 1);
  assert.match(JSON.stringify(out.presentation), /"query":"devices"/u);
  assert.doesNotMatch(prompt, /保留每个实体视图|新建放 modal|目标操作放 table\.rowActions/u);
});

test('an ambiguous natural layout request keeps the changed candidate for review', async () => {
  const previous = previousExample();
  const candidate = structuredClone(previous.presentation);
  candidate.views[0].title = 'A different task focus';
  const out = await generateNativePresentation({ contract: previous.contract, previous,
    request: '布局再舒服些', ask: async () => JSON.stringify(candidate) });
  assert.equal(out.presentation.views[0].title, candidate.views[0].title);
  assert.equal(out.stabilityReceipt.verdict, 'UNKNOWN_SCOPE');
  assert.ok(out.stabilityReceipt.actualChanges.some(change => change.key === `view:${candidate.views[0].id}`));
});

function previousExample() {
  const contract = example();
  contract.queries[0].fields = ['_id', 'qty'];
  contract.scenarios = [{ id: 'created', sources: ['request'], steps: [
    { actor: { id: 'a', roles: ['member'] }, command: 'create', input: { qty: 1 }, expect: { status: 'ok', id: 1 } },
  ] }];
  const presentation = deriveFallbackPresentation(contract, {});
  return { contract, presentation, html: renderPresentationHtml({ contract, presentation }), extern: {} };
}

test('direct selected P patches carry an independently checked receipt', async t => {
  const previous = previousExample();
  const selectedTarget = { target: 'm_item_total::value', viewId: 'view_item' };
  const out = await generateTurn({ text: '把这个数字改成蓝色', previous, selectedTarget, native: true,
    conversation: true, orchestration: {}, dir: dirname(tempFile(t)),
    ask: async () => JSON.stringify({ turn: { view: { nativePatch: { styleOverrides: [
      { target: selectedTarget.target, style: { color: 'blue' } },
    ] } } } }) });
  assert.equal(out.page.stabilityReceipt.verdict, 'PASS');
  assert.ok(out.page.stabilityReceipt.actualChanges.some(change => change.key === 'override:m_item_total::value'));
});

test('an unscoped layout patch keeps a concrete UNKNOWN_SCOPE difference', async () => {
  const previous = previousExample();
  const title = 'Reorganized workspace';
  const out = await generateNativePresentation({ contract: previous.contract, previous, cosmetic: true,
    request: '调整布局', ask: async () => JSON.stringify({ appPatch: { brandTitle: title } }) });
  assert.equal(out.mode, 'patch');
  assert.equal(out.presentation.brandTitle, title);
  assert.equal(out.stabilityReceipt.verdict, 'UNKNOWN_SCOPE');
  assert.ok(out.stabilityReceipt.actualChanges.some(change => change.key === 'app:shell-theme'));
});

test('a stale selected node cannot receive a direct native patch', async t => {
  const previous = previousExample();
  const selectedTarget = { target: 'missing_node::value', viewId: 'view_item' };
  await assert.rejects(generateTurn({ text: '把这个数字改成蓝色', previous, selectedTarget, native: true,
    conversation: true, orchestration: {}, dir: dirname(tempFile(t)),
    ask: async () => JSON.stringify({ turn: { view: { nativePatch: { styleOverrides: [
      { target: selectedTarget.target, style: { color: 'blue' } },
    ] } } } }) }), { code: 'UI_EDIT_SCOPE' });
});

test('a model-authored override without an observed target remains unresolved', async () => {
  const previous = previousExample();
  const out = await generateNativePresentation({ contract: previous.contract, previous, cosmetic: true,
    request: '调整布局', ask: async () => JSON.stringify({ styleOverrides: [{ target: 'missing::value', style: { color: 'blue' } }] }) });
  assert.equal(out.stabilityReceipt.verdict, 'UNKNOWN_SCOPE');
  assert.ok(out.stabilityReceipt.unresolvedChanges.includes('override:missing::value'));
});

test('changing a saved style anchor is a real unresolved change even if its color stays the same', () => {
  const previous = previousExample();
  previous.presentation.overrides = [{ id: 'old', target: 'm_item_total::value',
    semanticAnchor: { query: 'own', field: 'qty', part: 'value' }, style: { color: 'blue' } }];
  const after = structuredClone(previous.presentation);
  after.overrides[0].semanticAnchor = { query: 'another', field: 'qty', part: 'value' };
  const receipt = verifyChangeStability({ beforeContract: previous.contract, afterContract: previous.contract,
    beforePresentation: previous.presentation, afterPresentation: after,
    scopeConfig: { status: 'known', views: ['view_item'], nodes: ['m_item_total'], styleTargets: ['m_item_total::value'] }, replayControls: false });
  assert.ok(receipt.actualChanges.some(change => change.key === 'override:m_item_total::value'));
  assert.equal(receipt.verdict, 'UNKNOWN_SCOPE');
});

test('a lost style target in an unknown change is reviewable rather than a proven violation', () => {
  const previous = previousExample();
  previous.presentation.overrides = [{ id: 'old', target: 'm_item_total::value', style: { color: 'blue' } }];
  const after = structuredClone(previous.presentation);
  const root = after.views[0].root;
  function remove(node) {
    if (Array.isArray(node.children)) {
      node.children = node.children.filter(child => child.id !== 'm_item_total');
      node.children.forEach(remove);
    }
  }
  remove(root);
  const receipt = verifyChangeStability({ beforeContract: previous.contract, afterContract: previous.contract,
    beforePresentation: previous.presentation, afterPresentation: after, scopeConfig: { status: 'unknown' }, replayControls: false });
  assert.equal(receipt.verdict, 'UNKNOWN_SCOPE');
  assert.ok(receipt.unresolvedChanges.includes('override:m_item_total::value'));
});

test('a verified style patch keeps its existing anchor when no new anchor was requested', async t => {
  const previous = previousExample();
  const target = 'm_item_total::value';
  previous.presentation.overrides = [{ id: 'old', target,
    semanticAnchor: { query: 'own', field: 'qty', part: 'value' }, style: { color: 'blue' } }];
  const out = await generateTurn({ text: '把这个数字改成红色', previous, selectedTarget: { target }, native: true,
    conversation: true, orchestration: {}, dir: dirname(tempFile(t)),
    ask: async () => JSON.stringify({ turn: { view: { nativePatch: { styleOverrides: [
      { target, style: { color: 'rose' } },
    ] } } } }) });
  assert.deepEqual(out.page.presentation.overrides[0].semanticAnchor, previous.presentation.overrides[0].semanticAnchor);
  assert.equal(out.page.stabilityReceipt.verdict, 'PASS');
});

test('a mixed native patch retains the rule change and the style in its receipt', async t => {
  const previous = previousExample();
  const selectedTarget = { target: 'btn_own_change', viewId: 'view_item' };
  const out = await generateTurn({ text: '把按钮改成蓝色，同时这个最少 2', previous, selectedTarget,
    native: true, conversation: true, orchestration: {}, dir: dirname(tempFile(t)),
    async ask(stage) {
      if (stage === 'contract') return JSON.stringify({ ruleEdits: [{ at: ['commands', 'change', 'guard', 2], from: 0, to: 1 }],
        turn: { view: { nativePatch: { styleOverrides: [{ target: selectedTarget.target, style: { color: 'blue' } }] } } } });
      if (stage === 'expectation') return JSON.stringify({ actors: { a: { roles: ['member'] }, v: { roles: ['viewer'] } }, scenarios: [
        { id: 's1', sources: ['s1'], steps: [
          { actor: 'v', command: 'create', input: { qty: 1 }, expect: { reject: 'ROLE' } },
          { actor: 'a', command: 'create', input: { qty: 1 }, expect: { id: 1 } },
          { actor: 'a', query: 'own', expect: { rows: [{ _id: 1, qty: 1 }] } },
        ] },
      ] });
      throw new Error(`Unexpected stage: ${stage}`);
    },
  });
  assert.equal(out.contract.commands.find(command => command.id === 'change').guard[2], 1);
  assert.ok(out.page.stabilityReceipt.actualChanges.some(change => change.key === 'command:change'));
  assert.ok(out.page.stabilityReceipt.actualChanges.some(change => change.key === 'override:btn_own_change'));
});

for (const withStyle of [false, true]) {
  test(`a known unrelated rule change cannot publish through ${withStyle ? 'mixed style' : 'native reuse'}`, async t => {
    const previous = previousExample();
    const selectedTarget = { target: 'btn_own_change', viewId: 'view_item' };
    await assert.rejects(generateTurn({ text: '这个最少 2', previous, selectedTarget,
      native: true, conversation: true, orchestration: {}, dir: dirname(tempFile(t)),
      async ask(stage) {
        if (stage === 'contract') return JSON.stringify({ ruleEdits: [
          { at: ['commands', 'change', 'guard', 2], from: 0, to: 1 },
          { at: ['commands', 'create', 'guard'], from: true, to: ['gt', ['input', 'qty'], 0] },
        ], ...(withStyle ? { turn: { view: { nativePatch: { styleOverrides: [
          { target: selectedTarget.target, style: { color: 'blue' } },
        ] } } } } : {}) });
        if (stage === 'expectation') return JSON.stringify({ actors: { a: { roles: ['member'] }, v: { roles: ['viewer'] } }, scenarios: [
          { id: 's1', sources: ['s1'], steps: [
            { actor: 'v', command: 'create', input: { qty: 1 }, expect: { reject: 'ROLE' } },
            { actor: 'a', command: 'create', input: { qty: 1 }, expect: { id: 1 } },
            { actor: 'a', query: 'own', expect: { rows: [{ _id: 1, qty: 1 }] } },
          ] },
        ] });
        throw new Error(`Unexpected stage: ${stage}`);
      },
    }), error => error.code === 'UI_INVALID' && error.failure?.code === 'UI_CHANGE_SCOPE'
      && error.failure.violations.some(violation => violation.key === 'command:create'));
  });
}

for (const unrelated of [false, true]) {
  test(`the non-coordinated trial ${unrelated ? 'blocks an unrelated rule' : 'reviews the named query edit'}`, async t => {
    let trial;
    t.after(() => trial?.close());
    const project = dirname(tempFile(t));
    const root = join(project, 'kernel');
    mkdirSync(root, { recursive: true });
    const file = join(root, 'working.sqlite');
    const previous = previousExample();
    const request = '修改查询 own 的筛选条件';
    const candidate = structuredClone(previous.contract);
    candidate.sources.push({ id: 'revision', text: request });
    candidate.queries[0].sources.push('revision');
    candidate.queries[0].where = ['and', candidate.queries[0].where, ['gt', ['row', 'qty'], 0]];
    if (unrelated) candidate.commands.find(command => command.id === 'create').guard = ['gte', ['input', 'qty'], 0];
    openKernel(previous.contract, { filename: file }).close();
    startTrial(file, { ...previous, verification: { aligned: true, sources: previous.contract.sources,
      scenarios: previous.contract.scenarios, passedIds: ['created'], disagreements: [] } });
    trial = createKernelTrial(project, { orchestration: false, designReview: false, nativePresentation: true,
      runtimePolicy: { routing: { enablePreTriage: false, enablePlanGate: false } },
      modelClient: { async chat(turns) {
        const input = JSON.parse(turns.at(-1).content);
        const content = input.basePresentation ? previous.presentation : input.sources
          ? { actors: { a: { roles: ['member'] }, v: { roles: ['viewer'] } }, scenarios: [{ id: 's1', sources: ['s1'], steps: [
              { actor: 'v', command: 'create', input: { qty: 1 }, expect: { reject: 'ROLE' } },
              { actor: 'a', command: 'create', input: { qty: 1 }, expect: { id: 1 } },
              { actor: 'a', query: 'own', expect: { rows: [{ _id: 1, qty: 1 }] } },
            ] }] }
          : { contract: candidate };
        return { content: JSON.stringify(content), usage: { total_tokens: 1 } };
      } } });
    const submit = () => trial.submit({ requestId: `legacy-${unrelated}`, text: request, session: trial.view().kernel.session });
    if (unrelated) {
      await assert.rejects(submit(), error => error.code === 'UI_INVALID' && error.failure?.code === 'UI_CHANGE_SCOPE'
        && error.failure.violations.some(violation => violation.key === 'command:create'));
      assert.equal(trial.view().kernel.preview, undefined);
      assert.deepEqual(version(file).contract.commands.find(command => command.id === 'create').guard, true);
    } else {
      const turn = await submit();
      assert.equal(turn.result.stabilityReceipt.verdict, 'UNKNOWN_SCOPE');
      assert.ok(turn.result.stabilityReceipt.unresolvedChanges.includes('view:view_item'));
      assert.ok(turn.result.stabilityReceipt.actualChanges.some(change => change.key === 'query:own'));
      assert.ok(trial.view().kernel.preview);
    }
  });
}

test('a view control replay uses its real starting row without writing the trial', t => {
  const previous = previousExample();
  previous.contract.scenarios = [{ id: 'showCurrent', sources: ['request'],
    initial: { item: [{ _id: 1, _rev: 1, _createdBy: 'a', _createdAt: '2026-12-30T00:00:00.000Z', qty: 3, active: true }] },
    steps: [{ actor: alice, query: 'own', expect: { status: 'ok', rows: [{ _id: 1, qty: 3 }] } }] }];
  const file = tempFile(t);
  const trial = openKernel(previous.contract, { filename: file });
  assert.equal(trial.command('create', alice, { qty: 7 }).status, 'ok');
  const before = trial.query('own', alice);
  const receipt = verifyChangeStability({ beforeContract: previous.contract, afterContract: previous.contract,
    beforePresentation: previous.presentation, afterPresentation: previous.presentation,
    scopeConfig: { styleTargets: ['m_item_total::value'] } });
  assert.equal(receipt.scenarioReplays[0].baselinePass, true);
  assert.equal(receipt.scenarioReplays[0].candidatePass, true);
  assert.deepEqual(trial.query('own', alice), before);
  assert.equal(trial.query('own', alice).rows[0].qty, 7);
  trial.close();
});

test('an unresolved reorder shows the before and after positions in the existing preview', async t => {
  let trial;
  t.after(() => trial?.close());
  const project = dirname(tempFile(t));
  const root = join(project, 'kernel');
  mkdirSync(root, { recursive: true });
  const file = join(root, 'working.sqlite');
  const previous = previousExample();
  const candidate = structuredClone(previous.presentation);
  const nodes = candidate.views[0].root.children;
  assert.ok(nodes.length > 1);
  const moved = nodes[0].id;
  nodes.reverse();
  openKernel(previous.contract, { filename: file }).close();
  startTrial(file, { ...previous, verification: { aligned: true, sources: previous.contract.sources,
    scenarios: previous.contract.scenarios, passedIds: ['created'], disagreements: [] } });
  const replies = [{ turn: { view: true } }, candidate];
  trial = createKernelTrial(project, { orchestration: true, designReview: false, nativePresentation: true,
    runtimePolicy: { routing: { enablePreTriage: false, enablePlanGate: false } },
    modelClient: { async chat() { return { content: JSON.stringify(replies.shift()), usage: { total_tokens: 1 } }; } } });
  const turn = await trial.submit({ requestId: 'reorder-preview', text: '调整页面布局', session: trial.view().kernel.session });
  assert.equal(turn.result.stabilityReceipt.verdict, 'UNKNOWN_SCOPE');
  assert.ok(turn.result.stabilityReceipt.actualChanges.some(change => change.id === moved && change.detail === 'order'));
  const line = turn.result.message.split('\n').find(value => value.includes(moved));
  assert.doesNotMatch(line, /\{"/u);
  assert.ok(turn.result.message.length < 1200);
  const detail = turn.result.stabilityReceipt.reviewDetails.find(value => value.id === moved);
  assert.equal(detail.before.index, 0);
  assert.equal(detail.after.index, nodes.length - 1);
  assert.ok(trial.view().kernel.preview);
});

test('an unresolved real style target is previewed with its difference and can be adopted after review', async t => {
  const project = dirname(tempFile(t));
  const root = join(project, 'kernel');
  mkdirSync(root, { recursive: true });
  const file = join(root, 'working.sqlite');
  const previous = previousExample();
  previous.stabilityReceipt = { passed: true, verdict: 'PASS', frozenReport: [] };
  openKernel(previous.contract, { filename: file }).close();
  startTrial(file, { ...previous, verification: { aligned: true, sources: previous.contract.sources,
    scenarios: previous.contract.scenarios, passedIds: ['created'], disagreements: [] } });
  const selectedTarget = { target: 'card_own::title', viewId: 'view_item' };
  const opts = { orchestration: true, designReview: false, nativePresentation: true,
    runtimePolicy: { routing: { enablePreTriage: false, enablePlanGate: false } },
    modelClient: { async chat() { return { content: JSON.stringify({ turn: { view: { nativePatch: {
      styleOverrides: [{ target: selectedTarget.target, style: { color: 'blue' } }],
    } } } }), usage: { total_tokens: 1 } }; } } };
  let trial = createKernelTrial(project, opts);
  t.after(() => trial.close());
  const turn = await trial.submit({ requestId: 'unresolved-style', text: '把这个标题改成蓝色', selectedTarget,
    session: trial.view().kernel.session });
  assert.notEqual(turn.result.directApplied, true);
  assert.equal(turn.result.stabilityReceipt.verdict, 'UNKNOWN_SCOPE');
  assert.match(turn.result.message, /card_own::title/u);
  assert.equal(trial.view().kernel.preview.stabilityReceipt.verdict, 'UNKNOWN_SCOPE');
  assert.equal(trial.view().kernel.preview.diffSummary.frozenCount, 0);
  assert.equal(version(file).presentation.overrides.length, 0);
  trial.close();
  trial = createKernelTrial(project, opts);
  assert.equal(trial.view().kernel.preview.stabilityReceipt.verdict, 'UNKNOWN_SCOPE');
  assert.match(trial.turns().at(-1).result.message, /card_own::title/u);
  trial.action({ method: 'adopt', session: trial.view().kernel.session, previewRequestId: 'unresolved-style' });
  assert.equal(version(file).presentation.overrides[0].target, selectedTarget.target);
  assert.equal(trial.view().kernel.current.stabilityReceipt.verdict, 'UNKNOWN_SCOPE');
  trial.close();
  trial = createKernelTrial(project, opts);
  assert.equal(trial.view().kernel.current.stabilityReceipt.verdict, 'UNKNOWN_SCOPE');
  assert.equal(trial.turns().at(-1).result.stabilityReceipt.verdict, 'UNKNOWN_SCOPE');
});

test('a verified selected metric style retains the existing direct apply path', async t => {
  const project = dirname(tempFile(t));
  const root = join(project, 'kernel');
  mkdirSync(root, { recursive: true });
  const file = join(root, 'working.sqlite');
  const previous = previousExample();
  openKernel(previous.contract, { filename: file }).close();
  startTrial(file, { ...previous, verification: { aligned: true, sources: previous.contract.sources,
    scenarios: previous.contract.scenarios, passedIds: ['created'], disagreements: [] } });
  const selectedTarget = { target: 'm_item_total::value', viewId: 'view_item' };
  const trial = createKernelTrial(project, { orchestration: true, designReview: false, nativePresentation: true,
    runtimePolicy: { routing: { enablePreTriage: false, enablePlanGate: false } },
    modelClient: { async chat() { return { content: JSON.stringify({ turn: { view: { nativePatch: {
      styleOverrides: [{ target: selectedTarget.target, style: { color: 'blue' } }],
    } } } }), usage: { total_tokens: 1 } }; } } });
  t.after(() => trial.close());
  const turn = await trial.submit({ requestId: 'verified-style', text: '把这个数字改成蓝色', selectedTarget,
    session: trial.view().kernel.session });
  assert.equal(turn.result.stabilityReceipt.verdict, 'PASS');
  assert.equal(turn.result.directApplied, true);
  assert.equal(trial.view().kernel.preview, undefined);
  assert.equal(version(file).presentation.overrides[0].target, selectedTarget.target);
});

test('a later passing edit cannot turn an earlier unresolved preview into a verified whole', async t => {
  let trial;
  t.after(() => trial?.close());
  const project = dirname(tempFile(t));
  const root = join(project, 'kernel');
  mkdirSync(root, { recursive: true });
  const file = join(root, 'working.sqlite');
  const previous = previousExample();
  openKernel(previous.contract, { filename: file }).close();
  startTrial(file, { ...previous, verification: { aligned: true, sources: previous.contract.sources,
    scenarios: previous.contract.scenarios, passedIds: ['created'], disagreements: [] } });
  const pending = [
    { target: 'card_own::title', color: 'blue' },
    { target: 'm_item_total::value', color: 'rose' },
  ];
  trial = createKernelTrial(project, { orchestration: true, designReview: false, nativePresentation: true,
    runtimePolicy: { routing: { enablePreTriage: false, enablePlanGate: false } },
    modelClient: { async chat() { const { target, color } = pending.shift(); return { content: JSON.stringify({
      turn: { view: { nativePatch: { styleOverrides: [{ target, style: { color } }] } } },
    }), usage: { total_tokens: 1 } }; } } });
  await trial.submit({ requestId: 'first-style', text: '把这个标题改成蓝色', selectedTarget: { target: 'card_own::title' },
    session: trial.view().kernel.session });
  const second = await trial.submit({ requestId: 'second-style', text: '把这个数字改成红色', selectedTarget: { target: 'm_item_total::value' },
    session: trial.view().kernel.session, previewRequestId: 'first-style' });
  const preview = trial.view().kernel.preview;
  assert.equal(preview.stabilityReceipt.verdict, 'UNKNOWN_SCOPE');
  assert.equal(preview.diffSummary.frozenCount, 0);
  for (const target of ['card_own::title', 'm_item_total::value']) {
    assert.ok(preview.stabilityReceipt.actualChanges.some(change => change.key === `override:${target}`));
    assert.match(second.result.message, new RegExp(target.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), 'u'));
  }
  trial.close();
  trial = createKernelTrial(project, { orchestration: true, designReview: false, nativePresentation: true,
    runtimePolicy: { routing: { enablePreTriage: false, enablePlanGate: false } }, modelClient: { async chat() { throw new Error('unexpected'); } } });
  assert.equal(trial.view().kernel.preview.stabilityReceipt.verdict, 'UNKNOWN_SCOPE');
  trial.action({ method: 'adopt', session: trial.view().kernel.session, previewRequestId: 'second-style' });
  assert.equal(trial.view().kernel.current.stabilityReceipt.verdict, 'UNKNOWN_SCOPE');
  trial.close();
  trial = createKernelTrial(project, { orchestration: true, designReview: false, nativePresentation: true,
    runtimePolicy: { routing: { enablePreTriage: false, enablePlanGate: false } }, modelClient: { async chat() { throw new Error('unexpected'); } } });
  assert.equal(trial.view().kernel.current.stabilityReceipt.verdict, 'UNKNOWN_SCOPE');
});

test('the preview frozen count comes from the actual passing receipt', async t => {
  let trial;
  t.after(() => trial?.close());
  const project = dirname(tempFile(t));
  const root = join(project, 'kernel');
  mkdirSync(root, { recursive: true });
  const file = join(root, 'working.sqlite');
  const previous = previousExample();
  openKernel(previous.contract, { filename: file }).close();
  startTrial(file, { ...previous, verification: { aligned: true, sources: previous.contract.sources,
    scenarios: previous.contract.scenarios, passedIds: ['created'], disagreements: [] } });
  const selectedTarget = { target: 'm_item_total::value' };
  trial = createKernelTrial(project, { orchestration: true, designReview: false, nativePresentation: true,
    runtimePolicy: { routing: { enablePreTriage: false, enablePlanGate: false, autoStyleDirectApply: false } },
    modelClient: { async chat() { return { content: JSON.stringify({ turn: { view: { nativePatch: {
      styleOverrides: [{ target: selectedTarget.target, style: { color: 'blue' } }],
    } } } }), usage: { total_tokens: 1 } }; } } });
  await trial.submit({ requestId: 'review-style', text: '把这个数字改成蓝色', selectedTarget,
    session: trial.view().kernel.session });
  const preview = trial.view().kernel.preview;
  assert.equal(preview.stabilityReceipt.verdict, 'PASS');
  assert.ok(preview.diffSummary.frozenCount > 0);
  assert.equal(preview.diffSummary.frozenCount, preview.stabilityReceipt.frozenReport.filter(item => item.intact).length);
});

test('the real QA archive keeps a different query frozen when one query is named', t => {
  const file = process.env.AISEP_QA_ARCHIVE || resolve('tmp/goal-20261230/qa/studio/projects/p_20261229_71fab3/kernel/working.sqlite');
  if (!existsSync(file)) return t.skip('The separate QA archive is not available.');
  using db = new DatabaseSync(file, { readOnly: true });
  const previous = JSON.parse(db.prepare('SELECT spec FROM _versions ORDER BY number DESC LIMIT 1').get().spec);
  const scope = computeImpactScope({ text: '修改查询 myOrders 的筛选条件', previous });
  assert.equal(scope.status, 'known');
  assert.deepEqual(scope.queries, ['myOrders']);
  const candidate = structuredClone(previous.contract);
  candidate.queries.find(query => query.id === 'stockOrders').where = false;
  const receipt = verifyChangeStability({ beforeContract: previous.contract, afterContract: candidate,
    beforePresentation: previous.presentation, afterPresentation: previous.presentation, scopeConfig: scope, replayControls: false });
  assert.equal(receipt.verdict, 'BLOCKED_SCOPE_VIOLATION');
  assert.ok(receipt.violations.some(violation => violation.key === 'query:stockOrders'));
});

test('explicit whole-page restyle unlocks shell theme while keeping business rules and frozen views intact', () => {
  const previous = previousExample();
  previous.contract.entities.push({ id: 'note', fields: [{ id: 'text', type: 'text', required: true }] });
  previous.contract.commands.push({ id: 'addNote', roles: ['member'], sources: ['request'],
    input: [{ id: 'text', type: 'text', required: true }], guard: true,
    effects: [{ op: 'insert', entity: 'note', set: { text: ['input', 'text'] } }], modifies: ['note.text'], ensures: [] });
  previous.contract.queries.push({ id: 'notes', roles: ['member'], sources: ['request'],
    entity: 'note', input: [], where: true, fields: ['_id', 'text'] });
  previous.presentation = deriveFallbackPresentation(previous.contract, {});
  let noteNodeId;
  walkPresentationNode(previous.presentation.views.find(v => v.id === 'view_note').root, node => {
    if (!noteNodeId && node.id && node.type !== 'stack' && node.type !== 'grid') noteNodeId = node.id;
  });
  assert.ok(noteNodeId);
  const noteTarget = noteNodeId;
  previous.presentation.overrides = [{ id: 'keep-note', target: noteTarget, style: { color: 'emerald' } }];

  // Explicit whole-page style reset unlocks shell theme without unlocking business rules or untouched views
  const scope = computeImpactScope({ text: '整页重设风格，换成深色简约主题', previous, cosmetic: true });
  assert.equal(scope.allowShellChange, true);
  assert.equal(scope.status, 'known');

  const restyled = structuredClone(previous.presentation);
  restyled.theme = { ...(restyled.theme || {}), primaryColor: 'slate', surfaceMode: 'dark' };
  const okReceipt = verifyChangeStability({
    beforeContract: previous.contract, afterContract: previous.contract,
    beforePresentation: previous.presentation, afterPresentation: restyled,
    scopeConfig: scope, replayControls: true,
  });
  assert.equal(okReceipt.verdict, 'PASS');
  assert.ok(okReceipt.actualChanges.some(c => c.key === 'app:shell-theme'));
  assert.equal(okReceipt.overrideAudit.find(o => o.target === noteTarget)?.status, 'SURVIVED_EXACT');

  // Sneaking a business rule change during explicit whole-page restyle MUST fail closed
  const rogueContract = structuredClone(previous.contract);
  rogueContract.commands[0].guard = false;
  const badReceipt = verifyChangeStability({
    beforeContract: previous.contract, afterContract: rogueContract,
    beforePresentation: previous.presentation, afterPresentation: restyled,
    scopeConfig: scope, replayControls: false,
  });
  assert.equal(badReceipt.verdict, 'BLOCKED_SCOPE_VIOLATION');
  assert.ok(badReceipt.violations.some(v => v.key === 'command:create'));
});

test('picked element with business permission or threshold rule is never collapsed into cosmetic style', async () => {
  const { assessTurnStrategy } = await import('../gen/thinking-mode.mjs');
  const previous = previousExample();
  for (const text of [
    '把这个蓝色按钮改成只有作者才能删除',
    '把这个按钮的背景保持蓝色，但改成最少输入 2 件才能提交',
    '把红色按钮改成仅本人可操作',
  ]) {
    const decision = assessTurnStrategy({
      text, previous, selectedTarget: { target: 'btn_own_change', viewId: 'view_item' }, semanticStyleOnly: true,
    });
    assert.equal(decision.signals.isPickedStyleFastLane, false, text);
    assert.equal(decision.signals.isStyleLike, false, text);
  }
});

test('ambiguous shared-label target asks user to reselect with zero model calls instead of silently guessing', async t => {
  const { generateCandidate } = await import('../gen/pipeline.mjs');
  const previous = previousExample();
  previous.contract.commands.push({
    ...structuredClone(previous.contract.commands[1]),
    id: 'adjustSecondary',
  });
  previous.labels = {
    entities: { item: '记录' },
    commands: { create: '新建', change: '调整数量', adjustSecondary: '调整数量' },
    queries: { own: '我的记录' },
  };
  let calls = 0;
  const out = await generateCandidate({
    text: '修改调整数量的规则',
    previous,
    conversation: true,
    orchestration: {},
    dir: dirname(tempFile(t)),
    ask: async () => { calls++; return '{}'; },
  });
  assert.equal(calls, 0);
  assert.ok(Array.isArray(out.decisions) && out.decisions.length === 1);
  assert.ok(out.decisions[0].options.some(opt => opt.includes('change')));
  assert.ok(out.decisions[0].options.some(opt => opt.includes('adjustSecondary')));
});

test('continuous evolution chain (add capability -> partial rejection -> cosmetic restyle -> approval rule) keeps untouched records, preferences, and views frozen', () => {
  const contract0 = example();
  contract0.entities.push({ id: 'ledger', fields: [{ id: 'title', type: 'text', required: true }] });
  contract0.commands.push({ id: 'addLedger', roles: ['member'], sources: ['request'],
    input: [{ id: 'title', type: 'text', required: true }], guard: true,
    effects: [{ op: 'insert', entity: 'ledger', set: { title: ['input', 'title'] } }],
    modifies: ['ledger.title'], ensures: [] });
  contract0.queries.push({ id: 'ledgers', roles: ['member'], sources: ['request'],
    entity: 'ledger', input: [], where: true, fields: ['_id', 'title'] });
  contract0.queries[0].fields = ['_id', 'qty'];
  contract0.scenarios = [{ id: 'ledgerControl', sources: ['request'], steps: [
    { actor: alice, command: 'addLedger', input: { title: 'keep-me' }, expect: { status: 'ok', id: 1 } },
    { actor: alice, query: 'ledgers', expect: { status: 'ok', rows: [{ _id: 1, title: 'keep-me' }] } },
  ] }];
  const pres0 = deriveFallbackPresentation(contract0, {});
  let ledgerNodeId, itemMetricId;
  walkPresentationNode(pres0.views.find(v => v.id === 'view_ledger').root, node => {
    if (!ledgerNodeId && node.id && node.type !== 'stack' && node.type !== 'grid') ledgerNodeId = node.id;
  });
  walkPresentationNode(pres0.views.find(v => v.id === 'view_item').root, node => {
    if (!itemMetricId && node.type === 'metric') itemMetricId = node.id;
  });
  assert.ok(ledgerNodeId && itemMetricId);
  const ledgerTarget = ledgerNodeId, itemTarget = `${itemMetricId}::value`;
  pres0.overrides = [{ id: 'ovr-ledger', target: ledgerTarget, style: { color: 'emerald' } }];

  // Step 1: add capability (new field + command guard on item only) -> ledger frozen & control scenario replays cleanly
  const contract1 = structuredClone(contract0);
  contract1.entities[0].fields.push({ id: 'priority', type: 'integer', required: false, default: 1 });
  contract1.commands[0].input.push({ id: 'priority', type: 'integer', required: false });
  contract1.commands[0].effects[0].set.priority = 1;
  contract1.commands[0].modifies.push('item.priority');
  const scope1 = { status: 'known', entities: ['item'], commands: ['create'], views: ['view_item'] };
  const receipt1 = verifyChangeStability({ beforeContract: contract0, afterContract: contract1,
    beforePresentation: pres0, afterPresentation: pres0, scopeConfig: scope1, replayControls: true });
  assert.equal(receipt1.verdict, 'PASS', JSON.stringify(receipt1.violations));
  assert.equal(receipt1.scenarioReplays.find(r => r.scenarioId === 'ledgerControl')?.pass, true);
  assert.equal(receipt1.overrideAudit.find(o => o.target === ledgerTarget)?.status, 'SURVIVED_EXACT');

  // Step 2: partial rejection (rogue edit touches frozen ledger command during item-only edit) -> BLOCKED
  const rogue2 = structuredClone(contract1);
  rogue2.commands.find(c => c.id === 'addLedger').guard = false;
  const receipt2 = verifyChangeStability({ beforeContract: contract1, afterContract: rogue2,
    beforePresentation: pres0, afterPresentation: pres0, scopeConfig: { status: 'known', commands: ['change'] }, replayControls: true });
  assert.equal(receipt2.verdict, 'BLOCKED_SCOPE_VIOLATION');
  assert.ok(receipt2.violations.some(v => v.key === 'command:addLedger'));

  // Step 3: cosmetic restyle on item metric -> ledger view, ledger override, and business contract stay 100% intact
  const pres3 = structuredClone(pres0);
  pres3.overrides.push({ id: 'ovr-item', target: itemTarget, style: { color: 'blue' } });
  const scope3 = computeImpactScope({ text: '把这个数字改成蓝色', previous: { contract: contract1, presentation: pres0 },
    selectedTarget: { target: itemTarget }, cosmetic: true });
  const receipt3 = verifyChangeStability({ beforeContract: contract1, afterContract: contract1,
    beforePresentation: pres0, afterPresentation: pres3, scopeConfig: scope3, replayControls: true });
  assert.equal(receipt3.verdict, 'PASS', JSON.stringify(receipt3.violations));
  assert.equal(receipt3.overrideAudit.find(o => o.target === ledgerTarget)?.status, 'SURVIVED_EXACT');

  // Step 4: approval/rule tightening on item.change -> ledger control, item override & ledger override stay intact
  const contract4 = structuredClone(contract1);
  contract4.commands.find(c => c.id === 'change').guard = ['gt', ['input', 'delta'], 1];
  const scope4 = computeImpactScope({ text: '修改命令 change 的条件', previous: { contract: contract1, presentation: pres3 } });
  const receipt4 = verifyChangeStability({ beforeContract: contract1, afterContract: contract4,
    beforePresentation: pres3, afterPresentation: pres3, scopeConfig: scope4, replayControls: true });
  assert.equal(receipt4.verdict, 'PASS', JSON.stringify(receipt4.violations));
  assert.equal(receipt4.scenarioReplays.find(r => r.scenarioId === 'ledgerControl')?.pass, true);
  assert.equal(receipt4.overrideAudit.every(o => o.status === 'SURVIVED_EXACT'), true);
});
