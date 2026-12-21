import assert from 'node:assert/strict';
import { existsSync, statSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { desktop } from '../ladder/browser.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { runLadder } from '../ladder/run.mjs';
import { tempFile } from './database.mjs';
import { simulation } from './ladder-simulation.mjs';

test('synthetic generation exercises the real four-level Chrome runner and screenshots', {timeout:90000}, async t => {
  try { createRequire(import.meta.url).resolve('playwright'); } catch { return t.skip('Playwright not on NODE_PATH.'); }
  if (process.platform === 'win32' && !existsSync(process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe')) {
    return t.skip('Set CHROME_PATH to a local desktop Chrome.');
  }
  const out = join(dirname(tempFile(t)), 'desktop');
  const result = await runLadder({out, to: 'L3', client: simulation((v, stage, level) => {
    if (['L2','L3'].includes(level) && stage === 'contract') {
      v.queries.push({ ...v.queries[0], id: 'restricted', roles: ['teacher'] });
    }
    if (['L2','L3'].includes(level) && stage === 'binding') {
      v.queries = [{ ...v.query, id: 'restricted' }, v.query];
      delete v.query;
    }
    return v;
  })});
  assert.equal(result.mode, 'simulated');
  assert.equal(result.highest, 'L3', JSON.stringify(result));
  for (const level of result.levels) {
    assert.equal(level.browser.passed, true);
    assert.ok(statSync(join(out, level.id, 'desktop.png')).size > 1000);
  }
});
test('desktop binds two inputs by name, checks the submitted values and uses the injected clock', async t => {
  try { createRequire(import.meta.url).resolve('playwright'); } catch { return t.skip('Playwright not on NODE_PATH.'); }
  const dir=dirname(tempFile(t)), uiFile=join(dir,'index.html');
  const contract=JSON.parse(readFileSync(new URL('../gen/library.json',import.meta.url)));
  const field={id:'qty',type:'integer',required:true};
  contract.scenarios=[];
  contract.commands[0].input.push(field);
  contract.entities[0].fields.push(field);
  contract.commands[0].effects[0].set.qty=['input','qty'];
  contract.commands[0].modifies.push('loan.qty');
  contract.queries[0].fields.push('qty','_createdAt');
  const binding={actors:{a:{id:'a',roles:['reader']}},actions:{create:{id:'borrow',entity:'loan',inputs:{Name:'title',Units:'qty'}}},
    button:'Add',queries:[{id:'loans',entity:'loan',fields:{Name:'title',Units:'qty'}}]};
  const level={browser:{by:'a',do:'create',input:{Name:'alpha',Units:6}}};
  const now='2027-03-01T09:00:00Z';
  writeFileSync(uiFile,`<html><head></head><body><input type="number" name="qty"><input name="title"><button>Add</button><main></main>
    <script>async function show(){const r=await aisep.query('loans');document.querySelector('main').innerHTML=r.rows.map(x=>
      '<div data-aisep-entity="loan" data-aisep-id="'+x._id+'">'+x.title+' '+x.qty+'</div>').join('')}
    document.querySelector('button').onclick=async()=>{await aisep.command('borrow',{title:document.querySelector('[name=title]').value,
      qty:Number(document.querySelector('[name=qty]').value)});await show()};show()</script></body></html>`);
  assert.equal((await desktop({dir,level,contract,uiFile,binding,browserNow:now})).passed,true);
  using kernel=openKernel(contract,{filename:join(dir,'desktop.sqlite')});
  assert.equal(kernel.query('loans',binding.actors.a).rows[0]._createdAt,now);
});

test('external topic derives an entry and reopens the adopted records for a read-only desktop task',async t=>{
  try { createRequire(import.meta.url).resolve('playwright'); } catch { return t.skip('Playwright not on NODE_PATH.'); }
  const {topic,adapters}=await import('./bench-simulation.mjs');
  const {bench}=await import('../ladder/bench.mjs');
  const root=dirname(tempFile(t)),set=join(root,'batch.json'),out=join(root,'out');
  writeFileSync(set,JSON.stringify([topic]));
  const result=await bench({set,out,runs:1,adapterFactory:()=>({client:adapters().client})});
  const run=join(out,topic.id,'run-1');
  const report=JSON.parse(readFileSync(join(run,'summary.json')));
  assert.equal(result.overall.passedRuns,1,JSON.stringify(report));
  assert.equal(report.levels[0].browser.switchFrom,'b');
  assert.equal(report.levels[0].browser.id,1);
  assert.equal(report.levels[1].browser.query,'loans');
  assert.equal(report.levels[1].browser.by,'b');
  for (const level of report.levels) assert.ok(statSync(join(run,level.id,'desktop.png')).size>1000);
});

test('a successful entry need not be readable by its creator if another identity has the read access',async t=>{
  try { createRequire(import.meta.url).resolve('playwright'); } catch { return t.skip('Playwright not on NODE_PATH.'); }
  const dir=dirname(tempFile(t)),uiFile=join(dir,'index.html');
  const contract=JSON.parse(readFileSync(new URL('../gen/library.json',import.meta.url)));
  contract.roles.push('writer');
  contract.commands[0].roles.push('writer');
  const binding={actors:{a:{id:'a',roles:['writer']}},actions:{create:{id:'borrow',entity:'loan',inputs:{Name:'title'}}},
    button:'Add',queries:[{id:'loans',entity:'loan',fields:{Name:'title'}}]};
  const level={browser:{by:'a',do:'create',input:{Name:'alpha'}}};
  writeFileSync(uiFile,`<html><head></head><body><input name="title"><button>Add</button><script>
    aisep.caps();document.querySelector('button').onclick=()=>aisep.command('borrow',{title:document.querySelector('input').value});
    </script></body></html>`);
  const result=await desktop({dir,level,contract,uiFile,binding});
  assert.equal(result.id,1);
  assert.equal(result.visible,false);
});
