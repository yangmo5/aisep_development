import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { existsSync, readFileSync } from 'node:fs';
import { canPreserveLayout } from '../runtime/layout.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { startTrial, previewChange, version } from '../gen/change.mjs';
import { tempFile } from './database.mjs';
import { example, alice, bob, now } from './example.mjs';

function trial(t) {
  const filename = tempFile(t), contract = example(), actors = {alice,bob};
  {
    using app = openKernel(contract,{filename,now});
    assert.equal(app.command('create',alice,{qty:6},{idempotencyKey:'first'}).id,1);
    assert.equal(app.command('create',bob,{qty:5}).id,2);
  }
  startTrial(filename,{contract,html:'<html></html>'});
  const next = structuredClone(contract);
  next.entities[0].fields.push({id:'label',type:'text'}, {id:'priority',type:'integer',required:true,default:2});
  next.commands[0].modifies.push('item.label','item.priority');
  next.queries[0].fields.push('label','priority');
  return {filename,now,actors,candidate:{contract:next,html:'<html></html>'},preserveRows:true};
}

test('compatible edits preview real records, preserve their keys and never adopt preview writes', t => {
  const opts = trial(t), {filename,candidate:{contract}} = opts;
  const bytes=readFileSync(filename);
  using discarded = previewChange(opts);
  assert.equal(discarded.clearedRows,0);
  assert.equal(discarded.preservedRows,2);
  assert.equal(discarded.layoutChanged,true);
  assert.ok(discarded.impact.every(r=>!r.removed.length && !r.added.length));
  {
    using preview = openKernel(contract,{filename:discarded.filename,now});
    assert.deepEqual(preview.query('own',alice).rows,[{_id:1,_rev:1,_createdAt:now,_createdBy:'a',active:true,qty:6,label:null,priority:2}]);
    assert.equal(preview.command('create',alice,{qty:7}).id,3);
  }
  discarded.discard();
  assert.deepEqual(readFileSync(filename),bytes);
  using change = previewChange(opts);
  { using preview = openKernel(contract,{filename:change.filename,now}); preview.command('create',alice,{qty:3}); }
  assert.equal(change.adopt('keep').number,2);
  assert.equal(change.adopt('keep').number,2);
  assert.equal(existsSync(change.filename),false);
  assert.deepEqual(version(filename,1).contract,example());
  using app = openKernel(contract,{filename,now});
  assert.equal(app.query('own',alice).rows.length,1);
  assert.equal(app.query('own',bob).rows[0].qty,5);
  assert.equal(app.command('create',alice,{qty:6},{idempotencyKey:'first'}).id,1);
  assert.equal(app.command('create',bob,{qty:4}).id,3);
});

test('missing defaults, tighter field bounds or changed meanings cannot silently clear the trial', t=>{
  for(const [update,code] of [
    [f=>delete f.at(-1).default,'TYPE'], [f=>f[0].max=5,'TYPE'], [f=>f.splice(1,1,{id:'active',type:'integer',default:1}),'MAPPING'],
  ]) {
    const opts=trial(t), bytes=readFileSync(opts.filename);
    update(opts.candidate.contract.entities[0].fields);
    assert.throws(()=>previewChange(opts),{code});
    assert.deepEqual(readFileSync(opts.filename),bytes);
  }
});

test('new visibility is measured with migrated records and failed history insertion rolls back every change', t=>{
  const opts=trial(t);
  opts.candidate.contract.queries[0].where=true;
  using preview=previewChange(opts);
  assert.deepEqual(preview.visibility.map(x=>x.added),[[2],[1]]);
  { using db = new DatabaseSync(opts.filename); db.exec("CREATE TRIGGER stop BEFORE INSERT ON _versions BEGIN SELECT RAISE(ABORT,'history'); END"); }
  assert.throws(()=>preview.adopt('keep'), /STALE/);
  using retry=previewChange(opts);
  assert.throws(()=>retry.adopt('retry'), /history/);
  assert.equal(version(opts.filename).number,1);
  using app=openKernel(example(),{filename:opts.filename,now});
  assert.deepEqual(app.query('own',alice).rows.map(r=>r.qty), [6]);
});

test('appearance history survives a later compatible schema change including rollback and restart',t=>{
  const opts=trial(t), base=version(opts.filename);
  const appearance={...base,html:'<html>wide</html>'};
  using style=previewChange({...opts,candidate:appearance,presentationOnly:true});style.adopt('design');
  const bytes=readFileSync(opts.filename);
  using discard=previewChange(opts);discard.discard();assert.deepEqual(readFileSync(opts.filename),bytes);
  using preview=previewChange(opts);preview.adopt('extra');
  assert.equal(version(opts.filename,1).html,appearance.html);
  assert.deepEqual(version(opts.filename,1).appearances,['design']);
  assert.equal(version(opts.filename).number,2);
  using app=openKernel(opts.candidate.contract,{filename:opts.filename,now});
  assert.equal(app.query('own',alice).rows[0].priority,2);
});


test('a new row after an empty preview cannot be replaced by the no-backfill plan',t=>{
  const opts=trial(t), {filename,candidate:{contract}}=opts;
  { using db=new DatabaseSync(filename);db.exec('DELETE FROM item'); }
  delete contract.entities[0].fields.at(-1).default;
  contract.commands[0].effects[0].set.priority=['input','qty'];
  assert.equal(canPreserveLayout(example(),contract),false);
  assert.equal(canPreserveLayout(example(),contract,filename),true);
  using change=previewChange(opts);
  assert.equal(change.preservedRows,0);
  { using app=openKernel(example(),{filename,now});assert.equal(app.command('create',alice,{qty:5}).id,3); }
  const live=readFileSync(filename);
  assert.throws(()=>change.adopt('outdated'),{code:'STALE_BASE'});
  assert.equal(canPreserveLayout(example(),contract,filename),false);
  assert.throws(()=>previewChange(opts),{code:'TYPE'});
  assert.deepEqual(readFileSync(filename),live);
  using app=openKernel(example(),{filename,now});
  assert.equal(app.query('own',alice).rows[0].qty,5);
});
