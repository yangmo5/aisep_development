import test from 'node:test';
import assert from 'node:assert/strict';
import {generateViewFragment, validateViewFragment} from '../agent-v1/server/requirements/space/agents/workflow/view-fragment.mjs';
import {createPrototypeViewHost} from '../agent-v1/ui/studio/prototype-view-host.js';

const context = {projectId:'project-a', version:'working-1', roleId:'editor', actorId:'member-a'};
const declaration = {
  version:context.version,
  queries:{markers:{input:{}, output:[{id:'string', at:'number'}]}},
  commands:{pin:{input:{id:'string'}, output:{saved:'boolean'}}},
  effects:{play:{input:{id:'string'}, output:null}},
};
const request = '把两段录音的标记放在同一时间轴，点某个标记从对应片段试听。';
const candidate = {version:context.version, html:'<section id="axis"></section>', css:'.pin { color: #156; }', js:`
const rows = await view.query("markers", {});
for (const row of rows) {
  ui.add("axis", "button", row.id, String(row.at), "pin");
  ui.on(row.id, async () => { await view.emit("play", {id:row.id}); });
}`};
const check = changes => validateViewFragment({candidate:{...candidate,...changes}, declaration});
const options = () => ({declaration:structuredClone(declaration), getContext:()=>({...context}),
  query:()=>[{id:'a',at:0.4,hidden:'private'}], command:()=>({saved:true}), emit:()=>({ignored:true})});

test('reject wrong version, added powers, active HTML, resource CSS, unavailable bindings and invalid JS', () => {
  for (const change of [
    {version:'old'}, {commands:['approve']}, {html:'<a href="/">open</a>'},
    {html:'<div onclick="save()">Save</div>'}, {html:'<iframe></iframe>'},
    {css:'@import "theme.css";'}, {css:'.pin{background:url(tag.png)}'},
    {js:'await view.query("allProjects", {});'}, {js:'view.command("play", {});'},
    {js:'await view.emit(selected, {});'}, {js:'fetch("/api")'}, {js:'localStorage.clear()'},
    {js:'const x = ;'}, {js:'   '}, {js:'1'.repeat(65537)},
  ]) {
    const result = check(change);
    assert.equal(result.ok, false, JSON.stringify(change).slice(0,100));
    assert.equal(result.fragment, null);
    assert.ok(result.error.code && result.error.message);
  }
});

test('approved bindings and source are pinned independently and survive JSON reload', () => {
  const {ok,fragment} = check({});
  assert.ok(ok);
  assert.match(fragment.sourceHash,/^[a-f0-9]{64}$/);
  assert.match(fragment.declarationHash,/^[a-f0-9]{64}$/);
  assert.equal(fragment.js,candidate.js);
  assert.notEqual(check({css:''}).fragment.sourceHash, fragment.sourceHash);
  const changed = structuredClone(declaration);
  changed.queries.markers.output[0].track = 'string';
  assert.notEqual(validateViewFragment({candidate, declaration:changed}).fragment.declarationHash, fragment.declarationHash);
  assert.deepEqual(JSON.parse(JSON.stringify(fragment)),fragment);
});

test('explicit generation sends only projected signatures and synthetic values and accepts the Studio chat result',async()=>{
  const calls=[];
  const result = await generateViewFragment({request, declaration:{...declaration,scope:contextScope()},
    records:['real recording'], generate: async ({messages,signal})=>{
      calls.push(messages);
      assert.equal(signal.aborted,false);
      return {content:JSON.stringify(candidate),model:'synthetic',usage:{total_tokens:50,privateData:'omit'}};
    }});
  assert.equal(result.ok,true,JSON.stringify(result.error));
  assert.equal(calls.length,1);
  const user = JSON.parse(calls[0].at(-1).content);
  assert.equal(user.request,request);
  assert.deepEqual(user.declaration.queries,declaration.queries);
  assert.deepEqual(Object.keys(user.samples.markers[0]).sort(),['at','id']);
  assert.doesNotMatch(JSON.stringify(calls),/real recording|member-a|project-a/);
  assert.equal(result.meta.calls,1);
  assert.equal(result.meta.model,'synthetic');
  assert.deepEqual(result.meta.usage,{total_tokens:50});
  assert.equal(result.fragment.sourceHash,check({}).fragment.sourceHash);
});
function contextScope(){ return {projectId:context.projectId,roleId:context.roleId,actorId:context.actorId}; }

test('generation describes units, relationships and typed acknowledgements without exposing project data',async()=>{
  const grant={...declaration,scope:contextScope(),queries:{...declaration.queries,
    tracks:{input:{},output:[{id:'string',duration:'number'}]}},
    effects:{play:{input:{id:'string'},output:{label:'string'}}}};
  const semantics={fields:{'markers.at':{unit:'秒',meaning:'相对录音起点的偏移'},'tracks.duration':'录音总秒数'},
    relations:['markers.id → play.id'],completion:{play:'仅确认已开始'}};
  const samples={markers:[{id:'demo',at:0.5,extra:'private field'}]};
  let sent;
  const result=await generateViewFragment({request,declaration:grant,semantics,samples,records:['private row'],
    generate:args=>{sent=args;return candidate;}});
  assert.ok(result.ok,JSON.stringify(result.error));
  const data=JSON.parse(sent.messages.at(-1).content);
  assert.deepEqual(data.semantics,semantics);
  assert.deepEqual(data.samples,{markers:[{id:'demo',at:0.5}],tracks:[{duration:1,id:'example'}]});
  assert.deepEqual(data.resultExamples.effects.play,{label:'example'});
  assert.deepEqual(data.resultExamples.commands.pin,{saved:true});
  assert.doesNotMatch(JSON.stringify(sent.messages),/private|member-a|project-a|12288|32768|characters each/);
  assert.equal(result.fragment.declarationHash,validateViewFragment({candidate,declaration:grant}).fragment.declarationHash);
  assert.equal(samples.markers[0].extra,'private field');
});

test('empty samples override placeholders, null outputs stay null and metadata grants no new calls',async()=>{
  let data;
  const result=await generateViewFragment({request,declaration,samples:{markers:[]},semantics:{queries:{other:'example'}},
    generate:({messages})=>{data=JSON.parse(messages.at(-1).content);return {...candidate,js:'await view.query("other", {});'};}});
  assert.deepEqual(data.samples.markers,[]);
  assert.equal(data.resultExamples.effects.play,null);
  assert.equal(result.error.code,'binding');
  assert.equal(result.fragment,null);
});

test('a public rows description and typed display samples accept zero, negative and fractional values',async()=>{
  const queries={rows:{input:{},output:[{f1:'string',f2:'number'}]}};
  const semantics={fields:[{id:'f1',label:'名称'},{id:'f2',label:'温度',unit:'°C',precision:2}],
    rows:'One sample per row. Values are already in display units.'};
  const samples={rows:[{f1:'A',f2:-1.25},{f1:'B',f2:0}]};
  let data;
  const result=await generateViewFragment({request,declaration:{version:context.version,queries},semantics,samples,
    timeoutMs:240000,generate:({messages})=>{
      data=JSON.parse(messages.at(-1).content);
      return {...candidate,js:'const rows=await view.query("rows",{}); ui.text("axis",String(rows.length));'};
    }});
  assert.ok(result.ok);
  assert.deepEqual(data.semantics,semantics);
  assert.deepEqual(data.samples,samples);
  assert.deepEqual(data.resultExamples,{commands:{},effects:{}});
});

test('bad metadata or a mismatched query sample fails before the callback without leaking its content',async()=>{
  const cycle={};cycle.fields=cycle;
  const invalid=[{semantics:[]},{semantics:null},{semantics:cycle},{semantics:{size:NaN}},
    {semantics:{fields:new Date()}},{semantics:{fn:()=>{}}},{semantics:{records:[{id:'private'}]}},
    {semantics:{rows:[{id:'private'}]}},{semantics:{scope:contextScope()}},
    {semantics:{name:'x'.repeat(70000)}},{samples:null},{samples:{pin:[{id:'private'}]}},
    {samples:{markers:[{id:'private',at:'0.2'}]}},{samples:{markers:[{at:0.2}]}},
    {samples:{markers:Array(513).fill({at:0.2,id:'private'})}}];
  let calls=0;
  for(const options of invalid){
    const result=await generateViewFragment({request,declaration,...options,generate:()=>{calls++;return candidate;}});
    assert.equal(result.ok,false);
    assert.equal(result.meta.calls,0);
    assert.equal(result.fragment,null);
    assert.doesNotMatch(JSON.stringify(result),/private/);
  }
  assert.equal(calls,0);
});

test('a longer public request and complete response fit with finite source and node budgets',async()=>{
  const source={...candidate,html:candidate.html+' '.repeat(15000),css:' '.repeat(16000),
    js:candidate.js+'\n//'+ '\\'.repeat(54000)};
  const raw=JSON.stringify(source);
  assert.ok(raw.length>131072);
  const result=await generateViewFragment({request:request.repeat(100),declaration,generate:()=>raw});
  assert.ok(result.ok,JSON.stringify(result.error));
  assert.equal(result.fragment.js,source.js);
  for(const change of [{css:' '.repeat(24577)},{html:'<div></div>'+' '.repeat(24576)},{js:'x'.repeat(65537)}]){
    assert.equal(check(change).error.code,'source');
  }
  assert.equal(check({html:'<div></div>'.repeat(257)}).error.code,'html');
  assert.equal((await generateViewFragment({request:'x'.repeat(20000),declaration,generate:()=>candidate})).meta.calls,0);
  const excessive=await generateViewFragment({request,declaration,generate:()=>JSON.stringify(candidate)+' '.repeat(262144)});
  assert.equal(excessive.error.code,'response');
});

test('default generation outlasts a 240 s transport and still honours caller cancellation',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const cancel=new AbortController();
  let inner;
  const pending=generateViewFragment({request,declaration,signal:cancel.signal,
    generate:({signal})=>{inner=signal;return new Promise(()=>{});}});
  t.mock.timers.tick(240000);
  assert.equal(inner.aborted,false);
  cancel.abort();
  assert.equal(inner.aborted,true);
  assert.equal((await pending).error.code,'cancelled');
  const timeout=generateViewFragment({request,declaration,generate:()=>new Promise(()=>{})});
  t.mock.timers.tick(300000);
  assert.equal((await timeout).error.code,'timeout');
});

test('no generator, bad signature, expired scope and cancellation fail before generation, invalid replies never install',async()=>{
  let calls=0;
  const generate=()=>{calls++;return 'invalid JSON'};
  for(const override of [{generate:null},{request:''},{signal:AbortSignal.abort()},
    {declaration:{...declaration, expiresAt:Date.now()-1}},
    {declaration:{...declaration, effects:{play:{input:{id:'any'},output:null}}}},
    {declaration:{...declaration, queries:{markers:{input:{},output:[{} ,{}]}}}},
    {declaration:{...declaration, commands:{constructor:{input:{},output:null}}}},
  ]) {
    const result=await generateViewFragment({request,declaration,generate,...override});
    assert.equal(result.ok,false);
    assert.equal(result.meta.calls,0);
  }
  assert.equal(calls,0);
  const invalid=await generateViewFragment({request,declaration,generate});
  assert.equal(invalid.ok,false);
  assert.equal(invalid.fragment,null);
  assert.equal(calls,1);
  const failed=await generateViewFragment({request,declaration,generate(){throw Error('sensitive upstream response')}});
  assert.equal(failed.ok,false);
  assert.doesNotMatch(JSON.stringify(failed),/sensitive/);
  const cancelled=await generateViewFragment({request,declaration,timeoutMs:20,generate:()=>new Promise(()=>{})});
  assert.equal(cancelled.error.code,'timeout');
});

test('project declared outputs only, check exact inputs and dispatch by capability kind',async t=>{
  const writes=[];
  const settings=options();
  const host=createPrototypeViewHost({...settings,
    command(id,input,{context:active}){writes.push([id,input,active]);return {saved:true,internal:'private'};},
    emit(id,input){writes.push([id,input]);return {ignored:true};},
  });
  t.after(()=>host.destroy());
  settings.declaration.commands.unbound={input:{},output:null};
  assert.deepEqual(await host.query('markers',{}),[{id:'a',at:0.4}]);
  for(const [id,input] of [['play',{id:'a'}],['unbound',{}],['pin',{id:'a',projectId:'other'}],
    ['pin',{id:1}],['pin',{}],['pin',[]],['constructor',{}],['toString',{}]]){
    await assert.rejects(host.command(id,input));
  }
  await assert.rejects(host.emit('pin',{id:'a'}));
  assert.deepEqual(writes,[]);
  assert.deepEqual(await host.command('pin',{id:'a'}),{saved:true});
  assert.equal(await host.emit('play',{id:'b'}),null);
  assert.deepEqual(writes,[['pin',{id:'a'},context],['play',{id:'b'}]]);
});

test('invalid outputs and rejected operations disclose no handler details or additional fields',async t=>{
  const host=createPrototypeViewHost({...options(),query:()=>[{id:'hidden',at:NaN}],command:()=>{throw Error('private label')}});
  t.after(()=>host.destroy());
  await assert.rejects(host.query('markers',{}),{code:'output'});
  await assert.rejects(host.command('pin',{id:'a'}),e=>e.code==='denied' && !e.message.includes('private'));
});

test('no access with missing, mismatched or expired context and no change after disposal',async()=>{
  let writes=0;
  for(const patch of [{getContext:()=>null},{getContext:()=>({...context,version:'old'})},
    {declaration:{...declaration,scope:{...contextScope(),actorId:'other'}}},
    {declaration:{...declaration,expiresAt:Date.now()-1}}]){
    assert.throws(()=>createPrototypeViewHost({...options(),...patch,command(){writes++;}}));
  }
  const host=createPrototypeViewHost({...options(),command(){writes++;}});
  host.destroy();
  await assert.rejects(host.command('pin',{id:'a'}));
  assert.equal(writes,0);
});

test('a late reply cannot cross a role, actor, project or working version change',async()=>{
  for(const key of Object.keys(context)){
    const current={...context}, wait=Promise.withResolvers();
    let disposed=0, notify;
    const host=createPrototypeViewHost({...options(),getContext:()=>current,
      query(id,input,resources){notify=resources;resources.onDispose(()=>disposed++);return wait.promise;}});
    const pending=host.query('markers',{});
    current[key]='changed';
    wait.resolve([{id:'a',at:1}]);
    await assert.rejects(pending,{code:'stale'});
    assert.ok(notify.signal.aborted);
    assert.equal(notify.context[key],context[key]);
    assert.equal(host.refresh(),false);
    notify.onDispose(()=>disposed++);
    host.destroy();
    assert.equal(disposed,2);
  }
});

test('explicit revocation aborts even a handler that never settles, cleans up once and cannot be undone by switching back',async()=>{
  const current={...context};
  const clean=[];
  const host=createPrototypeViewHost({...options(),getContext:()=>current,query(id,input,{onDispose}){
    onDispose(()=>clean.push('first'));onDispose(()=>{throw Error('cleanup')});onDispose(()=>clean.push('last'));
    return new Promise(()=>{});
  }});
  const pending=host.query('markers',{});
  current.roleId='reader';
  assert.equal(host.refresh(),false);
  current.roleId=context.roleId;
  await assert.rejects(pending,{code:'stale'});
  assert.equal(host.refresh(),false);
  host.destroy();
  assert.deepEqual(clean,['last','first']);
});

test('allowed vertical positioning works, while timers and navigation are outside the view API',()=>{
  assert.ok(check({js:'ui.style("axis", "top", "10px");'}).ok);
  for (const js of ['setInterval(()=>{},10);','setTimeout(()=>{},1);','location.assign("/")']) {
    assert.equal(check({js}).ok,false);
  }
});

test('a local layout variable and data fields do not refer to browsing contexts',()=>{
  for(const js of [
    'for (let i=0;i<2;i++) { const top = i * 32; ui.style("axis", "top", top + "px"); }',
    'let top = 3; const parent = "axis"; ui.style(parent,"top",`${top}px`);',
    'const point = {top: 1, parent:"root"}; ui.text("axis", point.parent + point.top);',
    'const parent = "axis"; if (parent) { const top = 1; ui.style(parent,"top",String(top)); }',
  ]) assert.ok(check({js}).ok,js);
});

test('local names do not allow global access elsewhere or change binding checks',()=>{
  for(const js of ['top','parent','self','window.top','globalThis.top','top.location',
    'if (true) { const top=7; } ui.text("axis",String(top));',
    'function layout(){ const parent="axis"; } parent;',
    'const label="const top=1"; top;', '/* let parent=1 */ parent;',
    'const top = 2; window;', 'const top = 1; await view.query("undeclared",{});']) {
    assert.equal(check({js}).ok,false,js);
  }
});

test('a partial or tool-calling model reply cannot install even when its JSON parses',async()=>{
  for (const extra of [{finishReason:'length'},{toolCalls:[{name:'save'}]}]) {
    const result=await generateViewFragment({request,declaration,generate:()=>({content:JSON.stringify(candidate),...extra})});
    assert.equal(result.ok,false);
    assert.equal(result.fragment,null);
  }
});

test('a live expiry or abort stops pending work without any subsequent refresh',async()=>{
  for(const mode of ['expiry','abort']){
    const controller=new AbortController();
    let cleaned=0;
    const host=createPrototypeViewHost({...options(),signal:controller.signal,
      declaration:mode==='expiry'?{...declaration,expiresAt:Date.now()+50}:declaration,
      query(id,input,{onDispose}){onDispose(()=>{cleaned++;});return new Promise(()=>{});}});
    const pending=host.query('markers',{});
    if(mode==='abort')controller.abort();
    await assert.rejects(pending);
    assert.equal(cleaned,1);
    assert.equal(host.refresh(),false);
  }
});

test('an in-flight synthetic generator is cancelled on expiry and a late answer is not installed',async()=>{
  let inner;
  const result=await generateViewFragment({request,declaration:{...declaration,expiresAt:Date.now()+45},timeoutMs:300,
    generate:({signal})=>{inner=signal;return new Promise(()=>{});}});
  assert.equal(inner.aborted,true);
  assert.equal(result.error.code,'expired');
  assert.equal(result.fragment,null);
});

test('local Chrome exercises the actual isolated timeline, playback, revocation and fallback',{timeout:45000},async t=>{
  const {createRequire}=await import('node:module');
  const {existsSync}=await import('node:fs');
  const require=createRequire(import.meta.url);
  try {require.resolve('playwright');} catch {return t.skip('Playwright not on NODE_PATH. Run the standalone desktop experiment with Playwright.');}
  if(!existsSync(process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe')) return t.skip('Set CHROME_PATH to a local desktop Chrome.');
  const {runFragmentExperiment}=await import('../agent-v1/scripts/check-prototype-view-host.mjs');
  const result=await runFragmentExperiment({widths:[1280]});
  assert.equal(result.ok,true);
  assert.equal(result.modelCalls,0);
  assert.equal(result.runs[0].nativeSurvived,true);
  assert.deepEqual(result.runs[0].feedback,{
    afterEnd:'已开始试听 · 乙 1.25 秒',declined:'未记下，请重试',saved:'已记下标记'});
});

test('literal approved RDL names and labels are allowed even when they include the word view',()=>{
  const grant={...declaration,queries:{'query.view':declaration.queries.markers}};
  const js='const rows=await view.query("query.view", {}); ui.text("axis", "Marker view");';
  assert.equal(validateViewFragment({candidate:{...candidate,js},declaration:grant}).ok,true);
});

test('invalid or unapproved capability names cannot be smuggled in as ordinary declarations',async()=>{
  for (const patch of [{actorId:'other'},{unknown:{}},{scope:{unapproved:true}},{commands:{save:{input:{},output:null,extra:true}}}]){
    assert.equal(validateViewFragment({candidate,declaration:{...declaration,...patch}}).ok,false);
  }
  const settings=options();
  const host=createPrototypeViewHost({...settings,query:undefined});
  await assert.rejects(host.query('markers',{}),{code:'binding'});
  host.destroy();
});
