import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { dirname,join } from 'node:path';
import { readFileSync,writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { alice, example } from './example.mjs';
import { desktop } from '../ladder/browser.mjs';
import { tempFile } from './database.mjs';

async function exercise(t, variant) {
  const contract=JSON.parse(readFileSync(new URL('../gen/library.json',import.meta.url)));
  const dir=dirname(tempFile(t)), uiFile=join(dir,'index.html');
  const level={browser:{by:'a', do:'write',input:{Title:'selected'}}};
  const binding={actors:{a:{id:'a',roles:['reader']}},actions:{write:{id:'borrow',entity:'loan',inputs:{Title:'title'}}},
    button:'Save',queries:[{id:'loans',entity:'loan',fields:{Title:'title'}}]};
  const markup=variant==='radio' ? '<label><input type="radio" name="title" value="first">First</label><label><input type="radio" name="title" value="selected">Selected</label>'
    : variant==='legacy' ? '<label for="real">Title</label><input name="custom" id="real">'
    : '<label for="real">Title</label><input id="real" data-aisep-input="title" name="title">';
  const attr=variant==='legacy' ? '' : 'data-aisep-command="borrow"';
  writeFileSync(uiFile,`<!doctype html><html><head></head><body>
    <section ${attr}><label>Title<input name="title" id="other"></label></section>
    <section id="active" ${attr}><span id="title">text</span>${markup}${variant==='ambiguous' ? '<input name="title">' : ''}<button type="button" hidden>Save</button></section>
    <main></main><script>
    const button=document.querySelector('button');
    aisep.caps().then(()=>setTimeout(()=>{button.hidden=false},180));
    button.onclick=async()=>{
      const el=document.querySelector('#active input:checked') || document.querySelector('#active input');
      const {id}=await aisep.command('borrow',{title:el.value});
      await aisep.query('loans');
      const row=document.createElement('p');row.dataset.aisepEntity='loan';row.dataset.aisepId=id;row.textContent=el.value;document.querySelector('main').append(row);
    };</script></body></html>`);
  return desktop({dir,level,contract,uiFile,binding});
}

test('the actual button scopes same-named controls even when another region uses the same command',async t=>{
  try{createRequire(import.meta.url).resolve('playwright');}catch{return t.skip('Playwright not on NODE_PATH.');}
  for(const kind of ['tagged','legacy','radio']) assert.equal((await exercise(t,kind)).passed,true,kind);
  await assert.rejects(exercise(t,'ambiguous'),/Non-unique control/);
});

// Each page gets a fresh real HTTP server, browser context and SQLite file. Check writes
// after desktop() closes the server, including for actions that were supposed to fail.
function scenario(t, { contract=example(), input={qty:7}, compare=[], enums, other='',
  controls='<input type="number" name="qty">', setup='', send='{qty:Number(form.querySelector("input").value)}',
  after='const {rows}=await aisep.query("own"); for(const row of rows) draw(row.qty);' }={}) {
  const dir=dirname(tempFile(t)), uiFile=join(dir,'index.html');
  const identity=names=>Object.fromEntries(names.map(name=>[name,name]));
  const level={browser:{by:'a',do:'write',input}};
  const binding={actors:{a:alice},actions:{write:{id:'create',entity:'item',inputs:identity(Object.keys(input))}},
    button:'Save',queries:[{id:'own',entity:'item',fields:identity(compare)}],compare,enums,outside:[]};
  writeFileSync(uiFile,`<!doctype html><html><head></head><body>${other}
    <section data-aisep-command="create">${controls}<button type="button">Save</button></section><main></main><script>
    const form=document.querySelector('section'), button=form.querySelector('button'), main=document.querySelector('main');
    const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
    aisep.caps().then(async()=>{${setup}});
    button.onclick=async()=>{
      const {id}=await aisep.command('create',${send});
      function draw(value) {
        const p=document.createElement('p'); p.dataset.aisepEntity='item'; p.dataset.aisepId=id;
        p.textContent=value; main.append(p); return p;
      }
      ${after}
    };</script></body></html>`);
  return {
    run:()=>desktop({dir,level,contract,uiFile,binding,timezoneId:'Asia/Kathmandu'}),
    rows:()=>{
      using db=new DatabaseSync(join(dir,'desktop.sqlite'),{readOnly:true});
      return db.prepare('SELECT * FROM item ORDER BY _id').all().map(row=>({...row}));
    },
  };
}

function check(name, body) {
  test(name,async t=>{
    try{createRequire(import.meta.url).resolve('playwright');}catch{return t.skip('Playwright not on NODE_PATH.');}
    await body(t);
  });
}

check('a late input in the active form is awaited even when another form already has the same name',async t=>{
  const page=scenario(t,{
    other:'<form data-aisep-command="create"><input name="qty" value="2"></form>', controls:'<input name="unrelated">',
    setup:`await aisep.query('own'); await delay(350); form.insertAdjacentHTML('afterbegin','<input name="qty" type="number">');`,
    send:`{qty:Number(form.querySelector('[name=qty]')?.value ?? 0)}`,
  });
  assert.equal((await page.run()).passed,true);
  assert.deepEqual(page.rows().map(r=>r.qty),[7]);
});

check('ignore hidden fields and non-entry buttons, but reject ambiguous live controls before submitting',async t=>{
  const good=scenario(t,{controls:`<input hidden name="qty"><input type="hidden" name="qty"><input type="reset" name="qty">
    <span id="qty"></span><input type="number" name="qty">`,send:`{qty:Number(form.querySelector('[type=number]').value)}`});
  assert.equal((await good.run()).passed,true);
  assert.deepEqual(good.rows().map(r=>r.qty),[7]);
  for(const controls of ['<input name="qty"><textarea name="qty"></textarea>',
    '<input type="radio" data-aisep-input="qty" name="x" value="7"><input type="radio" data-aisep-input="qty" name="y" value="4">']) {
    const bad=scenario(t,{controls});
    await assert.rejects(bad.run(),/Non-unique control/);
    assert.deepEqual(bad.rows(),[]);
  }
});

check('a field changed by an input handler is rejected before the single click',async t=>{
  const page=scenario(t,{setup:`form.querySelector('input').oninput=e=>{e.target.value='6'};`});
  await assert.rejects(page.run(),/Control value.*qty/);
  assert.deepEqual(page.rows(),[]);
});

check('no-input actions still click exactly once',async t=>{
  const contract=example();
  contract.commands[0].input=[];
  contract.commands[0].effects[0].set.qty=3;
  const page=scenario(t,{contract,input:{},controls:'',send:'{}'});
  assert.equal((await page.run()).passed,true);
  assert.deepEqual(page.rows().map(r=>r.qty),[3]);
});

function withFields(...fields) {
  const c=example(), op=c.commands[0];
  for(const field of fields) {
    if (!c.entities[0].fields.some(f=>f.id===field.id)) {
      c.entities[0].fields.push(field);
      op.modifies.push(`item.${field.id}`);
      c.queries[0].fields.push(field.id);
    }
    op.input.push(field);
    op.effects[0].set[field.id]=['input',field.id];
  }
  return c;
}

check('integer, false and translated enum survive controls, query and delayed visible readback',async t=>{
  const contract=withFields({id:'active',type:'boolean',required:true},{id:'phase',type:'enum',values:['open','closed'],required:true});
  const input={qty:7,active:false,phase:'First'};
  const page=scenario(t,{contract,input,compare:Object.keys(input),enums:{item:{phase:{First:'open'}}},
    controls:`<input type="number" name="qty"><input type="checkbox" name="active" checked>
      <select name="phase"><option value="closed">Last</option><option value="open">First</option></select>`,
    send:`{qty:Number(form.children[0].value),active:form.children[1].checked,phase:form.children[2].value}`,
    after:`const {rows:[row]}=await aisep.query('own'); const p=draw('Loading'); await delay(300); p.textContent='';
      for(const text of [row.qty,row.active,row.phase==='open'?'First':'Last']) {
        const span=document.createElement('span'); span.textContent=text; p.append(span);
      }`});
  assert.equal((await page.run()).passed,true);
  assert.deepEqual(page.rows().map(({qty,active,phase})=>[qty,active,phase]),[[7,0,'open']]);
});

check('datetime-local keeps the requested UTC instant in the browser timezone',async t=>{
  const contract=withFields({id:'instant',type:'time',required:true});
  const instant='2026-05-06T21:43:12.123Z';
  const page=scenario(t,{contract,input:{qty:7,instant},compare:['instant'],
    controls:'<input type="number" name="qty"><input type="datetime-local" step="0.001" name="instant">',
    send:`{qty:Number(form.children[0].value),instant:new Date(form.children[1].value).toISOString()}`,
    after:`const {rows:[row]}=await aisep.query('own'); draw(row.instant);`});
  assert.equal((await page.run()).passed,true);
  assert.deepEqual(page.rows().map(r=>r.instant),[instant]);
});

check('the right stored value cannot stand in for a wrong visible value or a hidden exact match',async t=>{
  const contract=withFields({id:'note',type:'text',required:true});
  const page=scenario(t,{contract,input:{qty:7,note:'chosen'},compare:['note'],
    controls:'<input name="qty"><input name="note">',send:`{qty:Number(form.children[0].value),note:form.children[1].value}`,
    after:`const {rows:[row]}=await aisep.query('own'); const p=draw(row.note+'-extra');
      const hidden=document.createElement('span'); hidden.hidden=true; hidden.textContent=row.note; p.append(hidden);`});
  await assert.rejects(page.run(),/visible.*note/i);
  assert.deepEqual(page.rows().map(r=>r.note),['chosen']);
});

check('an optimistic DOM echo cannot override the actual persisted value',async t=>{
  const contract=example();
  contract.commands[0].effects[0].set.qty=['add',['input','qty'],1];
  const page=scenario(t,{contract,compare:['qty'],after:`const {rows}=await aisep.query('own'); draw('7');`});
  await assert.rejects(page.run(),/8 !== 7/);
  assert.deepEqual(page.rows().map(r=>r.qty),[8]);
});

check('an invisible record must stay absent through the page refresh, including transient rendering',async t=>{
  const contract=example();
  contract.queries[0].where=false;
  const refresh=`await delay(420); await aisep.query('own'); await delay(90);`;
  const leaked=scenario(t,{contract,setup:`await aisep.query('own');`,after:refresh+`draw(7);`});
  await assert.rejects(leaked.run(),/unexpected.*record/i);
  assert.deepEqual(leaked.rows().map(r=>r.qty),[7]);
  const transient=scenario(t,{contract,setup:`await aisep.query('own');`,after:`await delay(140); draw(7); ${refresh} main.replaceChildren();`});
  assert.equal((await transient.run()).visible,false);
  assert.deepEqual(transient.rows().map(r=>r.qty),[7]);
  const good=scenario(t,{contract,after:refresh+`main.textContent='Done';`});
  assert.equal((await good.run()).visible,false);
  assert.deepEqual(good.rows().map(r=>r.qty),[7]);
});

check('an initial read or the verifier’s HTTP call cannot substitute for the page’s post-command read',async t=>{
  const contract=example();
  contract.queries[0].where=false;
  const page=scenario(t,{contract,setup:`await aisep.query('own');`,after:`await aisep.caps();`});
  await assert.rejects(page.run(),/did not re-read/i);
  assert.deepEqual(page.rows().map(r=>r.qty),[7]);
});

check('a different column or a numeric prefix is not evidence for the requested field',async t=>{
  const page=scenario(t,{compare:['qty'],after:`const {rows:[row]}=await aisep.query('own'); const p=draw('');
    p.innerHTML='<span data-aisep-field="qty">70</span><span data-aisep-field="other">7</span>';`});
  await assert.rejects(page.run(),/visible.*qty/i);
  assert.deepEqual(page.rows().map(r=>r.qty),[7]);
});
