import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { dirname,join } from 'node:path';
import { readFileSync,writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { alice, bob, example } from './example.mjs';
import { openKernel } from '../runtime/runtime.mjs';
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
function scenario(t, { contract=example(), input={qty:7}, compare=[], enums, other='', seed=[], readOnly=false, aliases={}, say,
  controls='<input type="number" name="qty">', setup='', send='{qty:Number(form.querySelector("input").value)}',
  after='const {rows}=await aisep.query("own"); for(const row of rows) draw(row.qty,row._id);' }={}) {
  const dir=dirname(tempFile(t)), uiFile=join(dir,'index.html');
  const mapping=names=>Object.fromEntries(names.map(name=>[name,aliases[name] ?? name]));
  const trial=seed.length ? join(dir,'before.sqlite') : undefined;
  if (trial) {
    using kernel=openKernel(contract,{filename:trial});
    for (const [actor,qty] of seed) assert.equal(kernel.command('create',actor,{qty}).status,'ok');
  }
  const level=readOnly ? {actors:{a:{}},checks:[{by:'a'}]} : {say,browser:{by:'a',do:'write',input,...(seed.length && {switchFrom:'b'})}};
  const queries=contract.queries.map(({id,entity,fields})=>({id,entity,fields:mapping([...compare,...Object.keys(aliases)].filter(name=>fields.includes(aliases[name] ?? name)))}));
  const binding={actors:{a:alice,b:bob},actions:{write:{id:'create',entity:'item',inputs:mapping(Object.keys(input))}},
    button:'Save',queries,compare,enums,outside:[]};
  writeFileSync(uiFile,`<!doctype html><html><head></head><body>${other}
    <section data-aisep-command="create">${controls}<button type="button">Save</button></section><main></main><script>
    const form=document.querySelector('section'), button=form.querySelector('button'), main=document.querySelector('main');
    const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
    aisep.caps().then(async()=>{${setup}});
    button.onclick=async()=>{
      const {id}=await aisep.command('create',${send});
      function draw(value,rowId=id) {
        const p=document.createElement('p'); p.dataset.aisepEntity='item'; p.dataset.aisepId=rowId;
        p.textContent=value; main.append(p); return p;
      }
      ${after}
    };</script></body></html>`);
  return {
    run:()=>desktop({dir,level,contract,uiFile,binding,trial,timezoneId:'Asia/Kathmandu'}),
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

check('a numeric text input is submitted as its declared integer and read back by the original page',async t=>{
  const page=scenario(t,{controls:'<input type="text" inputmode="numeric" name="qty">',
    send:`{qty:form.querySelector('input').value}`,compare:['qty']});
  assert.equal((await page.run()).passed,true);
  assert.deepEqual(page.rows().map(r=>r.qty),[7]);
});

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

check('a cancelled checkbox click is never retried or followed by a submission',async t=>{
  const contract=withFields({id:'active',type:'boolean',required:true});
  const page=scenario(t,{contract,input:{qty:7,active:false},
    controls:'<input type="number" name="qty"><input type="checkbox" name="active" checked>',
    setup:`form.children[1].addEventListener('click',e=>e.preventDefault(),{once:true});`,
    send:`{qty:Number(form.children[0].value),active:form.children[1].checked}`});
  await assert.rejects(page.run(),/Clicking the checkbox did not change its state/);
  assert.deepEqual(page.rows(),[]);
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


check('a complete re-read may include older rows alongside the new id after switching identity',async t=>{
  const page=scenario(t,{seed:[[bob,8],[alice,2],[alice,5]],compare:['qty'],
    after:`const {rows}=await aisep.query('own'); for(const r of rows.reverse()) draw(r.qty,r._id);`});
  const result=await page.run();
  assert.equal(result.id,4);
  assert.equal(result.visible,true);
  assert.deepEqual(page.rows().map(r=>r.qty),[8,2,5,7]);
});

check('old rows can remain visible while the newly submitted row is not readable',async t=>{
  const contract=example();
  contract.queries[0].where=['lt',['row','qty'],5];
  const options={contract,seed:[[alice,2]]};
  const good=scenario(t,options);
  assert.equal((await good.run()).visible,false);
  assert.deepEqual(good.rows().map(r=>r.qty),[2,7]);
  const leaked=scenario(t,{...options,after:`await aisep.query('own'); draw(2,1); draw(7);`});
  await assert.rejects(leaked.run(),/unexpected.*record/i);
  await assert.rejects(scenario(t,{...options,compare:['qty']}).run(),/not readable/i);
});

check('filtered page re-reads cannot stand in for a complete authorized list, even with a plausible DOM',async t=>{
  for (const selected of ['id','1']) {
    const page=scenario(t,{seed:[[alice,2]],after:`await aisep.query('own',{_id:${selected}}); draw(2,1); draw(7);`});
    await assert.rejects(page.run(),/page re-read.*own/i);
    assert.deepEqual(page.rows().map(r=>r.qty),[2,7]);
  }
});

check('missing, duplicated and extra rows in the rendered entity cannot pass a correct network re-read',async t=>{
  for (const draw of ['draw(7);','draw(2,1);','draw(2,1); draw(7); draw(2,1);','draw(2,1); draw(7); draw(9,3);',
    'draw(2,1).hidden=true; draw(7);']) {
    const page=scenario(t,{seed:[[alice,2]],after:`await aisep.query('own'); ${draw}`});
    await assert.rejects(page.run(),/rendered.*record/i);
    assert.deepEqual(page.rows().map(r=>r.qty),[2,7]);
  }
});

check('the right value on a different row cannot cover a wrong echo on the new row',async t=>{
  const page=scenario(t,{seed:[[alice,2]],compare:['qty'],after:`await aisep.query('own'); draw(7,1); draw(2);`});
  await assert.rejects(page.run(),/visible.*qty/i);
});

check('wait for a late complementary query, merge its overlap and skip only genuine ROLE denials',async t=>{
  const contract=example(), first=contract.queries[0];
  contract.queries.push({...first,id:'rest',where:['gt',['row','qty'],3]}, {...first,id:'other',roles:['viewer']});
  first.where=['lt',['row','qty'],6];
  const seed=[[alice,2],[alice,4]];
  const page=scenario(t,{contract,seed,compare:['qty'],after:`const {rows}=await aisep.query('own');
    await delay(610); const {rows:more}=await aisep.query('rest');
    for (const [key,r] of new Map([...rows,...more].map(r=>[r._id,r]))) draw(r.qty,key);`});
  assert.equal((await page.run()).visible,true);
  assert.deepEqual(page.rows().map(r=>r.qty),[2,4,7]);
  const incomplete=scenario(t,{contract,seed,after:`await aisep.query('own'); draw(2,1); draw(4,2); draw(7);`});
  await assert.rejects(incomplete.run(),/did not re-read.*rest/i);
});

check('the verifier cannot supply a page read for an identity denied all bound queries',async t=>{
  const contract=example();
  contract.queries[0].roles=['viewer'];
  const page=scenario(t,{contract,after:`await aisep.query('own').catch(()=>{});`});
  await assert.rejects(page.run(),/denied|ROLE/);
});

check('read-only levels still exercise the page query on the adopted database with no writes',async t=>{
  const page=scenario(t,{readOnly:true,seed:[[alice,2]],setup:`const {rows}=await aisep.query('own');
    const p=document.createElement('p'); p.dataset.aisepEntity='item'; p.dataset.aisepId=rows[0]._id;
    p.textContent=rows[0].qty; main.append(p);`});
  assert.equal((await page.run()).query,'own');
  assert.deepEqual(page.rows().map(r=>r.qty),[2]);
});


check('a detail read before the full page refresh cannot displace its later list',async t=>{
  const page=scenario(t,{seed:[[alice,2]],compare:['qty'],after:`await aisep.query('own',{_id:id});
    await delay(320); const {rows}=await aisep.query('own'); for(const r of rows) draw(r.qty,r._id);`});
  assert.equal((await page.run()).visible,true);
});

check('check the projected field on the new row even when the input alias differs from its id',async t=>{
  for (const compare of [['Amount'],[]]) {
    const page=scenario(t,{input:{Amount:7},aliases:{Amount:'qty'},compare,seed:[[alice,2]],after:`
      await aisep.query('own'); draw(2,1); const p=draw('');
      p.innerHTML='<span data-aisep-field="qty">2</span><span data-aisep-field="other">7</span>';`});
    await assert.rejects(page.run(),/visible.*Amount/i);
    assert.deepEqual(page.rows().map(r=>r.qty),[2,7]);
  }
});

check('two writes from a single click cannot manufacture extra legitimate rows',async t=>{
  const page=scenario(t,{after:`await aisep.command('create',{qty:7});
    const {rows}=await aisep.query('own'); for(const r of rows) draw(r.qty,r._id);`});
  await assert.rejects(page.run(),/one command/i);
  assert.deepEqual(page.rows().map(r=>r.qty),[7,7]);
});

check('a delayed render of the full list is awaited even after the last response',async t=>{
  const page=scenario(t,{seed:[[alice,2]],compare:['qty'],after:`const {rows}=await aisep.query('own');
    await delay(750); for (const r of rows) draw(r.qty,r._id);`});
  assert.equal((await page.run()).visible,true);
});

check('one real read can cover two equivalent authorized projections but never a coincidentally identical result',async t=>{
  const contract=example();
  const alias={...contract.queries[0],id:'other'};
  contract.queries.push(alias);
  assert.equal((await scenario(t,{contract}).run()).visible,true);
  alias.where=true;
  await assert.rejects(scenario(t,{contract}).run(),/did not re-read.*other/i);
});

check('write-only actors do not read rows, show private values or manufacture a successful read',async t=>{
  const contract=example();
  contract.queries[0].roles=['viewer'];
  const good=scenario(t,{contract,after:`main.textContent='Done';`});
  assert.equal((await good.run()).visible,false);
  assert.deepEqual(good.rows().map(r=>r.qty),[7]);
  await assert.rejects(scenario(t,{contract,after:`draw(7);`}).run(),/unexpected.*record/i);
  await assert.rejects(scenario(t,{contract,compare:['qty'],after:`main.textContent='Done';`}).run(),/not readable/i);
});

check('an unmarked combined label must contain the complete projected values, never a partial word',async t=>{
  const contract=withFields({id:'note',type:'text',required:true});
  const options={contract,input:{qty:7,note:'alpha beta'},compare:['note','qty'],
    controls:'<input name="qty"><input name="note">',send:`{qty:Number(form.children[0].value),note:form.children[1].value}`};
  const make=value=>scenario(t,{...options,after:`await aisep.query('own'); draw('${value}');`});
  assert.equal((await make('alpha beta 7').run()).visible,true);
  for (const value of ['prefix alpha beta 7','alpha betax 7','alpha beta 70']) {
    await assert.rejects(make(value).run(),/visible.*(note|qty)/i);
  }
});

function enumEcho(t, markup, options={}) {
  const contract=withFields({id:'phase',type:'enum',values:['open','closed'],required:true});
  if (options.stored) contract.commands[0].effects[0].set.phase=options.stored;
  return scenario(t,{contract,aliases:{Phase:'phase',Quantity:'qty'},input:{Phase:'First step',Quantity:7},
    enums:{item:{phase:{'First step':'open','Last step':'closed'}}},say:'Quantity (1 to 7 packs). Total cost 7 coins.',
    controls:`<select name="phase"><option value="closed">Last step</option><option value="open">First step</option></select><input name="qty">`,
    send:`{phase:form.children[0].value,qty:Number(form.children[1].value)}`,
    after:`const {rows:[row]}=await aisep.query('own'); const p=draw(''); p.innerHTML=${JSON.stringify(markup)};`,...options});
}

check('enum echo accepts a complete translated segment beside the same projected quantity',async t=>{
  for(const text of ['First step · 7 packs','7 · First step',
    '<span data-aisep-field="phase">First step</span><span data-aisep-field="other">Last step</span><span data-aisep-field="qty">7</span>']) {
    const page=enumEcho(t,text);
    assert.equal((await page.run()).passed,true);
    assert.deepEqual(page.rows().map(({phase,qty})=>[phase,qty]),[['open',7]]);
  }
});

check('enum echo needs an explicit mapping and the submitted and persisted option even without compare',async t=>{
  const missing=enumEcho(t,'open · 7',{input:{Phase:'open',Quantity:7},enums:{}});
  await assert.rejects(missing.run(),/visible.*Phase/i);
  const stored=enumEcho(t,'First step · 7<span>closed</span>',{stored:'closed'});
  await assert.rejects(stored.run(),/Stored option differs for Phase/);
  assert.deepEqual(stored.rows().map(row=>row.phase),['closed']);
  const submitted=enumEcho(t,'First step · 7',{send:`{phase:'closed',qty:7}`});
  await assert.rejects(submitted.run(),e=>e.code==='ERR_ASSERTION' && e.actual==='closed' && e.expected==='open');
  assert.deepEqual(submitted.rows().map(row=>row.phase),['closed']);
});

check('enum echo rejects competing options in one field, even alongside an exact visible match',async t=>{
  for(const markup of ['Last step · 7', 'Last step · First step · 7', 'First step · 7<br><span>Last step</span>',
    '<span data-aisep-field="phase">First step</span><span data-aisep-field="phase">Last step</span><span>7</span>',
    '<span data-aisep-field="phase">First step</span><span data-aisep-field="Phase">Last step</span><span>7</span>',
    '<span>First step</span><span>closed · 7</span>']) {
    const page=enumEcho(t,markup);
    await assert.rejects(page.run(),/Phase/i,markup);
    assert.deepEqual(page.rows().map(row=>row.phase),['open']);
  }
});

check('enum echo rejects partial labels, wrong columns, hidden evidence and unrelated units',async t=>{
  for(const markup of ['First steps · 7','prefix First step · 7','First step·7', 'First step · 70',
    'First step · 7 coins','First step · 7 packs extra','First step · 6 packs<br><span>7</span>',
    '<span data-aisep-field="phase">Last step</span><span data-aisep-field="other">First step · 7</span><span>7</span>',
    '<span data-aisep-field="phase">Last step</span><span>First step · 7</span>',
    '<span data-aisep-field="other">First step · 7</span><span>7</span>',
    '<span hidden>First step · 7</span><span>7</span>',
    '<select><option selected>Last step</option><option>First step · 7</option></select><span>7</span>']) {
    const page=enumEcho(t,markup);
    await assert.rejects(page.run(),/Phase|Quantity/i,markup);
    assert.deepEqual(page.rows().map(row=>row.phase),['open']);
  }
});

check('enum echo never infers a unit from another field or borrows an ambiguous quantity',async t=>{
  for(const say of ['OtherQuantity (7 packs)','Quantity (17 packs)','Quantity (7 cans). Another (7 packs)']) {
    await assert.rejects(enumEcho(t,'First step · 7 packs',{say}).run(),/Phase/i,say);
  }
  const contract=withFields({id:'phase',type:'enum',values:['open','closed'],required:true},{id:'total',type:'integer',required:true});
  const two=enumEcho(t,'First step · 7',{contract,input:{Phase:'First step',Quantity:7,Total:7},
    aliases:{Phase:'phase',Quantity:'qty',Total:'total'},
    controls:'<select name="phase"><option value="open">First step</option></select><input name="qty"><input name="total">',
    send:'{phase:form.children[0].value,qty:Number(form.children[1].value),total:Number(form.children[2].value)}'});
  await assert.rejects(two.run(),/visible.*Phase/i);
  assert.deepEqual(two.rows().map(({qty,total})=>[qty,total]),[[7,7]]);
});

check('enum echo excludes transparent ancestors and zero-size text, using styles allowed by the page policy',async t=>{
  const other='<style>.transparent{opacity:0}.zero{font-size:0}.clear{color:transparent}</style>';
  for(const name of ['transparent','zero','clear']) {
    const page=enumEcho(t,'<span class="'+name+'"><i>First step · 7</i></span><br><span>7</span>',{other});
    await assert.rejects(page.run(),/Phase/i,name);
  }
});

check('enum echo rejects partial inline words, split numbers and contradictory pairings',async t=>{
  for(const markup of ['pre<span>First step · 7</span>','<span>7 · First step</span>s','<span>First step · 7</span>0',
    'First step · 7<br>First step · 8']) {
    await assert.rejects(enumEcho(t,markup).run(),/Phase|Quantity/i,markup);
  }
});

check('a complete labelled row matches by the exact business field, including explicit quantity units',async t=>{
  for(const line of ['Phase: First step · Quantity: 7 packs','Quantity：7 · Phase：First step']) {
    assert.equal((await enumEcho(t,line).run()).visible,true);
  }
  const direct=enumEcho(t,'阶段：open · 数量：7 件',{
    input:{阶段:'open',数量:7},aliases:{阶段:'phase',数量:'qty'},enums:{},say:'数量（整数，1 到 9 件）',
  });
  assert.equal((await direct.run()).visible,true);
});

check('a labelled value cannot use a different column, partial word, hidden label or unrelated unit',async t=>{
  for (const line of ['Other: First step · Quantity: 7','Phase: First steps · Quantity: 7',
    'Phase: Last step · Quantity: 7<br>Phase: First step · Quantity: 7',
    'Phase: First step · Quantity: 8 · Total: 7','Phase: First step · Quantity: 7 coins',
    'Phase: First step · Quantity: 7 packs<span>0</span>',
    'Phase: First step · Quantity: 7 · Quantity: 9',
    '<span class="transparent">Phase: First step · Quantity: 7</span>',
    '<button>Phase: First step · Quantity: 7</button>',
    '<span data-aisep-field="other">Phase: First step · Quantity: 7</span>',
    'First step · 7<br>Phase: Last step · Quantity: 8',
    '<span hidden>Phase: First step · Quantity: 7</span><span>7</span>',
    '<span data-aisep-field="phase">Last step</span><br>Phase: First step · Quantity: 7']) {
    // The prototype only permits stylesheet blocks, so an inline style would leave this text visible.
    await assert.rejects(enumEcho(t,line,{other:'<style>.transparent{opacity:0}</style>'}).run(),/Phase|Quantity/i,line);
  }
});

check('a labelled count takes precedence over a coincidental matching number in another field',async t=>{
  const page=scenario(t,{aliases:{Quantity:'qty'},input:{Quantity:7},
    after:`await aisep.query('own'); draw('Quantity: 8 · Other: 7');`});
  await assert.rejects(page.run(),/visible.*Quantity/i);
});

check('a labelled quantity must belong to the stated range and use the unit for the exact field',async t=>{
  for(const say of ['Quantity (10 to 17 packs)', 'Shipment Quantity (1 to 9 packs)',
    'Quantity (1 to 9 crates). Cost (1 to 9 packs)', 'Quantity (1 to 9 packs), Quantity (2 to 9 crates)']) {
    await assert.rejects(enumEcho(t,'Phase: First step · Quantity: 7 packs',{say}).run(),/Quantity/i,say);
  }
});

check('labelled measurements read explicit unit and interval clauses without borrowing other constraints',async t=>{
  const options={input:{数量:7},aliases:{数量:'qty'},after:`await aisep.query('own'); draw('数量：7 件');`};
  for (const say of ['填写数量（整数件，1 到 9 件，名称不能为空）','数量（正整数件，说明可不填）']) {
    assert.equal((await scenario(t,{...options,say}).run()).visible,true,say);
  }
  for (const say of ['数量（整数件，8 到 9 件，名称不能为空）','数量（正整数箱，1 到 9 件）','数量（正整数，另有 7 件）']) {
    await assert.rejects(scenario(t,{...options,say}).run(),/visible.*数量/i,say);
  }
  assert.ok((await enumEcho(t,'Phase: First step · Quantity: 7 packs',{say:'Enter “Quantity” (integer, 1 to 9 packs, required).'}).run()).visible);
});

check('a numeric echo cannot borrow another explicit label when its own field is missing',async t=>{
  for(const text of ['Total: 7','Total：7 · Price：9','Total: 7 packs']) {
    const page=scenario(t,{aliases:{Quantity:'qty'},input:{Quantity:7},after:`await aisep.query('own'); draw('${text}');`});
    await assert.rejects(page.run(),/visible.*Quantity/i,text);
  }
});

check('separate status tags and explicit wide-space columns do not hide a complete labelled value',async t=>{
  const page=markup=>scenario(t,{aliases:{Quantity:'qty'},input:{Quantity:7},say:'Quantity (1 to 9 packs)',
    after:`await aisep.query('own'); const p=draw('');p.innerHTML=${JSON.stringify(markup)};`});
  for(const text of ['<span class="tag">Open</span> <span>Quantity: 7</span>',
    '<span>Quantity: 7 packs</span> <span class="tag">Waiting</span>',
    'Quantity: 7 packs　Type: Normal　Total: 9']) {
    assert.ok((await page(text).run()).visible,text);
  }
  for(const text of ['Quantity: 7　Total: 9　Quantity: 8','Quantity: 7　0','<span>Quantity: 7</span><span class="tag">0</span>',
    '<span>Quantity: 7</span> <span>coins</span>','<span>Shipment</span> <span>Quantity: 7</span>']) {
    await assert.rejects(page(text).run(),/visible.*Quantity/i,text);
  }
});
