// Read-only replay of the saved synthetic QA contract, using a fresh in-memory Kernel.
// node code/kernel/test/intake-qa-baseline-replay.mjs <saved-contract.json> [--output=qa-replay-new.json]
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { openKernel } from '../runtime/runtime.mjs';

if (!process.argv[2]) throw new Error('Pass the archived synthetic QA contract path.');
const path = resolve(process.argv[2]);
const bytes = readFileSync(path);
const contract = JSON.parse(bytes);
const hash = createHash('sha256').update(bytes).digest('hex');
const buyer = { id: 'synthetic-buyer', roles: ['buyer'] };
const manager = { id: 'synthetic-manager', roles: ['manager'] };
const warehouse = { id: 'synthetic-warehouse', roles: ['warehouse'] };
const order = (materialName, qty) => ({ materialName, spec: 'synthetic', supplier: 'synthetic', qty, unit: 'piece' });
const observations = [];
using kernel = openKernel(contract, { now: () => '2026-12-30T00:00:00.000Z' });
for (const [name, amount] of [['A', 4], ['A', 6], ['B', 7]]) {
  const created = kernel.command('createOrder', buyer, order(name, amount));
  assert.equal(created.status, 'ok');
  const before = kernel.query('stockOrders', warehouse);
  const approved = kernel.command('approveOrder', manager, { orderId: created.id });
  assert.equal(approved.status, 'ok');
  const after = kernel.query('stockOrders', warehouse);
  assert.equal(before.status, 'ok');
  assert.equal(after.status, 'ok');
  observations.push({ order: created.id, before: before.rows, after: after.rows });
}
const rows = observations.at(-1).after;
assert.deepEqual(rows.map(row => [row.materialName, row.qty]), [['A', 4], ['A', 6], ['B', 7]]);
assert.deepEqual(contract.entities.map(entity => entity.id), ['purchaseOrder']);
assert.equal(contract.queries.find(query => query.id === 'stockOrders')?.entity, 'purchaseOrder');
assert.deepEqual(contract.commands.find(command => command.id === 'approveOrder')?.modifies, ['purchaseOrder.status']);
const result = { mode: 'archived-contract-in-memory-replay', contractSha256: hash,
  note: 'The current Kernel executes the archived QA contract in isolated memory. Three rows are order quantities, not a query returning a balance. No UI or new model call is exercised.',
  independentExpectedBalances: [{ material: 'A', qty: 10 }, { material: 'B', qty: 7 }],
  observations, baselineFinding: 'NO_MATERIAL_BALANCE_QUERY' };
const root = resolve(import.meta.dirname, '../../../proposal/evidence/2026-12-30-goal/intake');
const name = process.argv.find(arg => arg.startsWith('--output='))?.slice('--output='.length) ?? 'qa-kernel-replay.json';
const output = resolve(root, name);
if (!output.startsWith(root + sep)) throw new Error('Replay output must remain inside the intake evidence directory.');
writeFileSync(output, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
console.log('Archived QA contract replayed in memory: 3 approved orders; no material-balance query.');
