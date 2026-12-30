// Offline probe: the authoring guard is outside G3's write scope. No model is called.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { deriveFallbackPresentation, walkPresentationNode } from '../../../../code/kernel/dsl/presentation.mjs';
import { generateNativePresentation } from '../../../../code/kernel/gen/presentation-gen.mjs';

const fields = ['alpha', 'beta', 'gamma'];
const rule = { roles: ['operator'], sources: ['request'] };
const contract = {
  version: 'rdl-k/1', roles: ['operator'], sources: [{ id: 'request', text: 'A control with three independent results.' }],
  entities: [{ id: 'session', fields: fields.map(id => ({ id, type: 'integer', required: true })) }],
  commands: [{ ...rule, id: 'start', input: [], guard: true,
    effects: [{ op: 'insert', entity: 'session', set: { alpha: 1, beta: 2, gamma: 3 } }],
    modifies: fields.map(id => `session.${id}`), ensures: [] }],
  queries: [{ ...rule, id: 'sessions', entity: 'session', input: [], where: true, fields: ['_id', ...fields] }],
  invariants: [], scenarios: [], gaps: [],
};
const uiHints = { createPlacement: 'inline-console' };
const candidate = deriveFallbackPresentation(contract, {}, {}, uiHints);
const root = candidate.views[0].root;
root.children = root.children.filter(node => node.id === 'card_console_hero_session' || node.id === 'card_console_actions_session');
const hero = root.children.find(node => node.id === 'card_console_hero_session');
hero.children = hero.children.filter(node => node.id === 'console_display_session');
hero.children[0].children = hero.children[0].children.filter(node => node.id === 'console_slot_session_alpha');
const result = await generateNativePresentation({ contract, guidancePack: { slices: { uiHints } }, ask: async () => JSON.stringify(candidate) });
const visibleFields = [];
walkPresentationNode(result.presentation.views[0].root, node => {
  if (node.query === 'sessions' && node.field) visibleFields.push(node.field);
});
const observation = { modelCalls: 0, authoring: 'local deterministic stub', resultMode: result.mode,
  expectedFields: fields, boundFields: visibleFields, note: 'The authoring guard checks structure, not completeness of independent result bindings.' };
await writeFile(new URL('console-guard-observation.json', import.meta.url), JSON.stringify(observation, null, 2) + '\n');
assert.equal(result.mode, 'native');
assert.deepEqual(visibleFields, ['alpha']);
