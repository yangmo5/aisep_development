import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { openKernel } from '../../../../code/kernel/runtime/runtime.mjs';
import { previewChange, startTrial, version } from '../../../../code/kernel/gen/change.mjs';
import { archived, json, loadSnapshot, root, save, sha } from './cases.mjs';
import { identities } from './browser-cases.mjs';

const original = archived('expense');
const report = process.argv[2] ?? 'continuity';
assert.match(report, /^[a-z0-9-]+$/u);
const layout = loadSnapshot(join(root, 'runs/revision/expense-layout/snapshot'));
const field = loadSnapshot(join(root, 'runs/revision/expense-field/snapshot'));
const [author, other, manager] = identities.expense;
const actors = { author, other, manager };
const parent = realpathSync(tmpdir());
const scratch = mkdtempSync(join(parent, 'aisep-continuity-'));
const filename = join(scratch, 'working.sqlite');
const now = '2026-12-23T00:00:00.000Z';
const open = (contract, file = filename) => openKernel(contract, { filename:file, now:() => now });
const my = (kernel, actor = author) => kernel.query('myClaims', actor).rows;
const pending = kernel => kernel.query('pendingApprovals', manager).rows;
const add = (kernel, actor, amount, reason, note) => kernel.command('submitClaim', actor, { amount, reason, ...(note && {note}) });
const receipt = { mode:'fixed contract fixture and isolated trial', modelCalls:0 };

try {
  let before;
  {
    using kernel = open(original.contract);
    assert.equal(add(kernel, author, 300, '原来的待批单').status, 'ok');
    assert.equal(add(kernel, other, 200, '另一人的记录').status, 'ok');
    before = my(kernel);
  }
  startTrial(filename, original);
  const first = previewChange({ filename, actors, candidate:layout, presentationOnly:true, now });
  const adoptedLayout = first.adopt('appearance');
  assert.deepEqual(adoptedLayout.appearances, ['appearance']);
  assert.equal(adoptedLayout.number, 1);
  const next = previewChange({ filename, actors, candidate:field, preserveRows:true, now });
  assert.equal(next.preservedRows, 2);
  assert.equal(next.clearedRows, 0);
  {
    using draft = open(field.contract, next.filename);
    assert.deepEqual(my(draft), before.map(row => ({ ...row, note:null })));
    assert.equal(add(draft, author, 201, '仅在预览', '不进入工作库').status, 'ok');
  }
  const adoptedField = next.adopt('business');
  assert.equal(adoptedField.number, 2);
  assert.equal(adoptedField.html, field.html);
  {
    using kernel = open(field.contract);
    assert.deepEqual(my(kernel), before.map(row => ({ ...row, note:null })));
    assert.equal(my(kernel, other)[0].reason, '另一人的记录');
    assert.equal(add(kernel, author, 300, '有备注的新单', '原样保留').status, 'ok');
    assert.deepEqual(pending(kernel).map(row => [row.amount,row.note]), [[300,null],[300,'原样保留']]);
  }
  receipt.versions = { layout:adoptedLayout.number, field:adoptedField.number, html:sha(version(filename).html), rowsCarried:next.preservedRows, previewRowsCopied:0 };

  // This fixture changes future writes while reading and processing old rows by their stored state.
  const future = structuredClone(field.contract);
  const create = future.commands.find(op => op.id === 'submitClaim');
  create.effects[0].set.status[1][2] = 500;
  create.ensures[0][2][1][2] = 500;
  future.commands.find(op => op.id === 'approveClaim').guard = ['eq',['row','status'],'pending'];
  future.queries.find(query => query.id === 'pendingApprovals').where = ['eq',['row','status'],'pending'];
  const rulePreview = previewChange({ filename, actors, candidate:{ ...field, contract:future }, now });
  {
    using draft = open(future, rulePreview.filename);
    assert.deepEqual(pending(draft).map(row => row._id), [1,3]);
    const cases = [[200,'approved'],[201,'approved'],[300,'approved'],[500,'approved'],[501,'pending']];
    for (const [amount] of cases) assert.equal(add(draft, author, amount, `新单 ${amount}`).status, 'ok');
    assert.deepEqual(my(draft).slice(-5).map(row => [row.amount,row.status]), cases);
    assert.equal(draft.command('approveClaim', manager, { claimId:1 }).status, 'ok');
    assert.equal(my(draft)[0].status, 'approved');
    assert.equal(my(draft, other).length, 1);
    receipt.future = { oldPendingBeforeApproval:[1,3], oldApproval:'approved', newResults:cases };
  }
  rulePreview.discard();
  {
    using kernel = open(field.contract);
    assert.deepEqual(my(kernel).map(row => row.status), ['pending','pending']);
  }
  receipt.geometry = [480,760,1440].map(width => {
    const mode = width === 1440 ? 'standalone' : 'embed';
    const result = stage => json(join(root, 'browser/visual', stage, `${mode}-${width}`, 'result.json'));
    const a = result('expense-layout'), b = result('expense-field');
    assert.equal(a.result, 'completed');
    assert.equal(b.result, 'completed');
    assert.deepEqual(a.entry.amount, b.entry.amount);
    assert.deepEqual(a.entry.submit, b.entry.submit);
    assert.ok(b.entry.note.y > b.entry.submit.y + b.entry.submit.height);
    return { width, ...b.entry };
  });
  save(join(root, `${report}.json`), receipt);
  console.log(JSON.stringify(receipt));
} finally {
  assert.match(relative(parent, realpathSync(scratch)), /^aisep-continuity-[a-z0-9]+$/iu);
  rmSync(scratch, { recursive:true });
}
