import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deriveFallbackPresentation, validatePresentation, applyPresentationPatch } from '../dsl/index.mjs';
import { renderPresentationHtml } from '../render/index.mjs';
import { prototypePage } from '../http.mjs';

const sampleContract = {
  version: 'rdl-k/1',
  roles: ['operator', 'auditor'],
  sources: [{ id: 's1', text: 'Track stock items.' }],
  entities: [
    {
      id: 'item',
      fields: [
        { id: 'sku', type: 'text', required: true },
        { id: 'qty', type: 'integer', required: true, min: 0 },
        { id: 'state', type: 'enum', values: ['open', 'closed'], required: true, default: 'open' },
      ],
    },
  ],
  queries: [
    { id: 'listItems', sources: ['s1'], roles: ['operator', 'auditor'], entity: 'item', where: true, fields: ['_id', 'sku', 'qty', 'state'] },
  ],
  commands: [
    {
      id: 'addItem',
      sources: ['s1'],
      roles: ['operator'],
      input: [{ id: 'sku', type: 'text', required: true }, { id: 'qty', type: 'integer', required: true, min: 0 }],
      guard: ['gt', ['len', ['input', 'sku']], 0],
      effects: [{ op: 'insert', entity: 'item', set: { sku: ['input', 'sku'], qty: ['input', 'qty'], state: 'open' } }],
      modifies: ['item.sku', 'item.qty', 'item.state'],
      ensures: [['eq', ['row', 'state'], 'open']],
    },
    {
      id: 'closeItem',
      sources: ['s1'],
      roles: ['auditor'],
      target: { entity: 'item', by: 'itemId' },
      input: [{ id: 'itemId', type: 'ref(item)', required: true }],
      guard: ['eq', ['row', 'state'], 'open'],
      effects: [{ op: 'update', entity: 'item', set: { state: 'closed' } }],
      modifies: ['item.state'],
      ensures: [['eq', ['row', 'state'], 'closed']],
    },
  ],
  invariants: [],
  scenarios: [
    {
      id: 'flow',
      sources: ['s1'],
      steps: [
        { actor: { id: 'operator-1', roles: ['operator'] }, command: 'addItem', input: { sku: 'X-1', qty: 3 }, expect: { status: 'ok', id: 1 } },
      ],
    },
  ],
  gaps: [],
};

test('renderPresentationHtml produces CSP-safe zero-external-resource HTML embedding Presentation P + overrides[]', () => {
  const baseP = deriveFallbackPresentation(sampleContract, { entities: { item: 'Stock Ledger' } });
  const { presentation } = applyPresentationPatch(baseP, {
    styleOverrides: [{ target: 'm_item_total::value', style: { color: 'emerald', fontSize: '2xl' } }],
  });
  assert.equal(validatePresentation(sampleContract, presentation).ok, true);

  const html = renderPresentationHtml({ contract: sampleContract, presentation, labels: { entities: { item: 'Stock Ledger' } } });
  assert.match(html, /^<!doctype html>/iu);
  assert.match(html, /id="aisep-native-spec"/u);
  assert.match(html, /m_item_total::value/u);

  const [framed, mime, csp] = prototypePage(html);
  assert.equal(mime, 'text/html; charset=utf-8');
  assert.match(csp, /script-src 'sha256-/u);
  assert.match(csp, /style-src 'sha256-/u);
  assert.ok(framed.includes('window.aisep'));
});
