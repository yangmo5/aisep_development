import assert from 'node:assert/strict';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';
import {canStartCollection,withCollectionIntake} from '../server/core/collection-intake.mjs';
import {startServer} from '../server/index.mjs';
import {createTempDir, httpJson, removeTempDir} from './helpers.mjs';
import {compileCollection, normalizeCollection} from '../server/core/collection-draft.mjs';
import {validateDraft} from '../server/requirements/space/drafting/draft-schema.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {validateCompiledSpace} from '../server/requirements/space/drafting/draft-gate.mjs';
import {readSpaceRecord} from '../server/requirements/space/space-store.mjs';

const text='做一个采购跟踪表，品名必填，最多 8 字，数量至少为 1，附注可以为空。能修改、删除、标记到货和撤销。';
const plan={title:'采购跟踪表',record:'采购项',fields:[{label:'品名',kind:'text',required:true,max:8},
  {label:'数量',kind:'integer',min:1},{label:'附注',kind:'text',required:false}],states:['待到货','已到货'],edit:true,remove:true};

test('one collection produces native CRUD, status and independent replayable scenario expectations',()=>{
  for(const [request,shape] of [[text,plan],['记录支出的日期和金额，只允许正数。',{title:'支出',record:'账目',fields:[{label:'日期',kind:'date'}, {label:'金额',kind:'money',min:0.01}],states:[],edit:true,remove:true}],['列出我的愿望',{title:'愿望清单',record:'愿望',fields:[{label:'愿望',kind:'text'}],states:[],edit:false,remove:false}]]) {
    const draft=compileCollection(request, normalizeCollection(shape,request));
    const checked=validateDraft(draft,{inputText:request});
    assert.equal(checked.valid,true,JSON.stringify(checked.diagnostics.slice(0,4)));
    const {space}=compileDraft(draft);
    const gate=validateCompiledSpace(space,{trajectoryId:space.trajectories[0].id});
    assert.equal(gate.ok,true,JSON.stringify(gate.diagnostics.slice(0,4)));
    assert.equal(draft.sources[0].text,request);
    assert.ok(draft.scenarios.every(item=>item.steps.every(step=>step.expect?.status)));
  }
});

test('unsupported plans and ungrounded bounds are not silently installed',()=>{
  for(const patch of [{unsupported:true},{fields:[]},{states:['x','x']},{fields:[{kind:'text',label:'品名',max:9}]},
    {fields:[{kind:'sql',label:'x'}]},{fields:[{kind:'integer',label:'上限',min:2.5}]}, {edit:'false'}, {fields:[plan.fields[0],plan.fields[0]]}]){
    assert.throws(()=>normalizeCollection({...plan,...patch},text));
  }
});

test('quick intake excludes complex requests and hands an unsupported response back to the full workflow',async()=>{
  const request={quickPrototype:true,text:'做个待办清单'};
  assert.equal(canStartCollection(request),true);
  for(const change of [{text:'做一个计算器'},{text:'做一个发帖和回帖的论坛'},{text:'借用记录需要管理员审批'},
    {text:'Inventory list with automatic restocking'},{quickPrototype:false},{materials:[{}]},{images:[{}]},{reference:{}}]) {
    assert.equal(canStartCollection({...request,...change}),false,JSON.stringify(change));
  }
  const flow=withCollectionIntake({modelClient:{chat:async()=>({content:'{"unsupported":true}'})},
    prepareIntake:p=>({questions:[p.text]}),draft:p=>p.text,reviewCandidate:()=>({kind:'full'})});
  assert.deepEqual(await flow.prepareIntake(request),{questions:[request.text]});
  assert.equal(await flow.draft(request),request.text);
  assert.equal((await flow.reviewCandidate(request)).kind,'full');
});

async function setup(t,output=plan,unifiedIntake=false) {
  const dataRoot=createTempDir('studio-collection-'); let calls=0;
  const modelClient={defaultSelection:{}, async chat(messages,tools,options){
    calls++;assert.equal(tools.length,0);assert.equal(options.responseFormat,'json_object');
    return {content:JSON.stringify(output),usage:{prompt_tokens:300,completion_tokens:120,total_tokens:420}};
  }};
  const start=()=>startServer({dataRoot,env:{},unifiedIntake,loadEnv:false,modelClient,engine:'v2',enableTitleGeneration:false,
    canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'}});
  let app=await start();t.after(async()=>{await app.close();removeTempDir(dataRoot);});
  const post=(url,body)=>httpJson(app.baseUrl,url,{method:'POST',body});
  const project=(await post('/api/projects',{title:'Goods'})).json.project.id;
  const dir=app.store.projectDir(project), base=`/api/projects/${project}/requirement-space`;
  const send=async(path,body)=>{const res=body?await post(base+path,body):await httpJson(app.baseUrl,base+path);
    assert.equal(res.status,200,res.text.slice(0,700));return res.json;};
  return {dir,send,project,store:app.store,request:(path,body)=>post(base+path,body),calls:()=>calls,restart:async()=>{await app.close();app=await start();}};
}

const first={requestId:'turn.first',intent:'requirements',text,quickPrototype:true};
test('a short prompt with optional classification starts empty and accepts blank or known choices only',async t=>{
  const {send,calls}=await setup(t,{title:'事项清单',record:'事项',states:['待处理','处理中','已完成'],edit:true,remove:true,
    fields:[{label:'标题',kind:'text'},{label:'日期',kind:'date',required:false},{label:'分类',kind:'choice',required:false,options:['日常','工作']}]});
  assert.equal((await send('/conversation',{...first,text:'做个事项清单'})).turn.status,'prototype');
  let trial=await send('/trials');
  for (const [i,choice] of ['','工作','不存在'].entries()) {
    trial=await send('/trials',{kind:'command',version:trial.version,expectedRevision:trial.revision,requestId:'entry.'+i,
      actionId:'action.collection.add',input:{'add.f1':'示例','add.f2':'','add.f3':choice}});
    assert.equal(trial.last.status,i<2?'allowed':'denied');
  }
  assert.equal(calls(),1);
});
test('changing a text limit previews real boundary outcomes, adopts exactly once, preserves records and rejects stale changes',async t=>{
  const {dir,send,request,calls}=await setup(t);
  await send('/conversation',first);
  const trial=await send('/trials');
  const {hash,revision}=trial.working,working={hash,revision};
  const write=await send('/trials',{kind:'command',version:trial.version,expectedRevision:trial.revision,requestId:'save.1',actionId:'action.collection.add',input:{'add.f1':'12345678','add.f2':1,'add.f3':''}});
  const preview={mode:'preview',working,selection:{field:'f1',max:5},locale:'zh-CN'};
  const result=await send('/text-rule',preview);
  assert.equal(readSpaceRecord(dir).revision,revision);
  assert.equal(result.actions.length,2);
  for (const row of result.actions) {
    assert.equal(row.before.max,8);assert.equal(row.after.max,5);
    assert.deepEqual(row.checks.map(c=>[c.length,c.before.status,c.after.status,c.after.written]),[
      [0,'denied','denied',false],[5,'allowed','allowed',true],[6,'allowed','denied',false]]);
  }
  const adopt={...preview,mode:'adopt',receipt:result.receipt,requestId:'apply.1'};
  assert.equal((await request('/text-rule',{...adopt,selection:{field:'f1',max:4}})).status,409);
  assert.equal((await request('/text-rule',{...preview,selection:{field:'f2',max:4}})).status,409);
  const applied=await send('/text-rule',adopt);
  assert.equal(applied.revision,revision+1);
  assert.equal((await send('/text-rule',adopt)).replayed,true);
  assert.equal((await request('/text-rule',preview)).status,409);
  assert.equal((await request('/collection-export',{working,locale:'en'})).status,409);
  const latest=await send('/trials');assert.equal(latest.worldHash,write.worldHash);
  const changed=await send('/trials',{kind:'command',version:latest.version,expectedRevision:latest.revision,requestId:'save.2',actionId:'action.collection.edit',input:{'edit.rowId':1,'edit.f1':'123456','edit.f2':1,'edit.f3':''}});
  assert.equal(changed.last.status,'denied');assert.equal(changed.worldHash,write.worldHash);
  const exported=await send('/collection-export',{working:{hash:latest.working.hash,revision:latest.working.revision},locale:'en'});
  assert.match(exported.html,/"max":5/u);assert.equal(calls(),1);
});
test('one Studio turn to persistent working trial, isolated duplicate names, no invalid writes, idempotent resend',async t=>{
  const {dir,send,calls,restart}=await setup(t);
  const {turn}=await send('/conversation',first);
  assert.equal(turn.status,'prototype',JSON.stringify(turn.result).slice(0,1000));
  assert.equal(turn.result.meta.collection.title,'采购跟踪表');
  assert.equal(turn.result.meta.usage.total_tokens,420);
  await send('/conversation',first);assert.equal(calls(),1);
  assert.equal(readSpaceRecord(dir).revision,2);
  let trial=await send('/trials');let number=0;
  const execute=async payload=>{trial=await send('/trials',{...payload,version:trial.version,expectedRevision:trial.revision,requestId:'try.'+(++number)});return trial.last;};
  const act=async(name,values,status='allowed')=>{
    const prior=trial.worldHash;
    const last=await execute({kind:'command',actionId:`action.collection.${name}`,input:Object.fromEntries(Object.entries(values).map(([k,v])=>[name+'.'+k,v]))});
    assert.equal(last.status,status,JSON.stringify(last)); if(status==='denied')assert.equal(trial.worldHash,prior);
  };
  const rows=async()=> (await execute({kind:'query',queryId:'query.collection.list',input:{}})).rows;
  const item={f1:' 😀1234567 ',f2:1,f3:''};
  await act('add',{...item,f1:'  '},'denied');await act('add',{...item,f1:'12345678😀'},'denied');
  await act('add',{...item,f2:0},'denied');await act('add',item);await act('add',item);
  const added=await rows(); assert.deepEqual(added.map(r=>r.rowId),[1,2]);
  await act('stage',{rowId:2,status:'未知'},'denied');await act('stage',{rowId:2,status:'已到货'});
  await act('edit',{...item,rowId:2,f1:'新商品'});await act('remove',{rowId:1});
  await act('remove',{rowId:1},'denied');await act('add',item);
  await restart();trial=await send('/trials');
  assert.deepEqual(await rows(),[{rowId:2,f1:'新商品',f2:1,f3:'',status:'已到货'},{rowId:3,...item,status:'待到货'}]);
  assert.equal(calls(),1);
});

test('the downloadable prototype is self contained, bound to the native working version and starts without trial data',async t=>{
  const {send,dir}=await setup(t,{...plan,title:'采购</script><i>跟踪'});
  const {turn}=await send('/conversation',first);
  assert.equal(turn.status,'prototype');
  const trial=await send('/trials');
  await send('/trials',{kind:'command',version:trial.version,expectedRevision:trial.revision,requestId:'save.1',actionId:'action.collection.add',input:{'add.f1':'试用机密','add.f2':1,'add.f3':''}});
  const {hash,revision}=trial.working;
  const file=await send('/collection-export',{working:{hash,revision},locale:'zh-CN'});
  assert.equal(file.working.hash,hash);assert.equal(file.html.match(/<\/script>/gi).length,1);
  assert.match(file.html,/id="offline-language"/u);
  assert.doesNotMatch(file.html,/试用机密|node:fs|\bfetch\(|<script src|<i>跟踪/iu);
  assert.match(file.html,/function runCommand\(/u);
  const runtime=file.html.split('<script type="module">')[1].split('// Local file adapter')[0];
  const result=runInNewContext(runtime+`
    const input={'add.f1':'Desk','add.f2':1,'add.f3':''},actorRoles=['role.owner'];
    const first=runCommand('action.collection.add',{input,actorRoles});
    const second=runCommand('action.collection.add',{input,actorRoles,world:first.state});
    const full=runCommand('action.collection.add',{input,actorRoles,world:{'field.collection.rows':Array(256).fill({})}});
    [first.status,second.status,full.status,second.state['field.collection.rows'].map(row=>row.rowId).join(',')];`);
  assert.deepEqual([...result],['allowed','allowed','blocked','1,2']);
  assert.equal(readSpaceRecord(dir).revision,revision);
});

const quoteText='做个报价器，输入名称、单价、件数（正整数）、邮费，实时计算总价 = 单价 × 件数 + 邮费。可保存修改。';
const quotePlan={title:'报价器',record:'报价',fields:[{label:'名称',kind:'text'},{label:'单价',kind:'money'},
  {label:'件数',kind:'integer',min:1},{label:'邮费',kind:'money'}],states:[],edit:true,remove:true,
  calculation:{label:'总价',expression:['+',['*','单价','件数'],'邮费']}};

test('live tools route simple calculators and boards but leave restricted workflows and division to analysis',()=>{
  for(const [text,allowed] of [[quoteText,true],['做个选题看板，分为灵感、在做、完成三列',true],
    ['Build a packing calculator for cartons × pieces per carton',true],['做一个看板，成员只能看自己的卡片',false],
    ['记录人均费用 = 消费总额 ÷ 人数',false],['报价计算器，税率为 5%',false],['做个清单，普通成员不允许删除',false]]){
    assert.equal(canStartCollection({text,quickPrototype:true}),allowed,text);
  }
});
test('compact planning refuses lost formulas, invented operands, incompatible units and silent board downgrades',()=>{
  for(const expression of [undefined,['*','单价','邮费'],['+','件数','邮费'],['/','单价','件数'],['*','名称','件数'],['*','单价',100],
    ['-',['*','单价','件数'],'邮费'],['*','单价','件数'],['+',['*','单价','件数'],'未知']]){
    assert.throws(()=>normalizeCollection({...quotePlan,calculation:expression&&{label:'总价',expression}},quoteText),JSON.stringify(expression));
  }
  assert.throws(()=>normalizeCollection(plan,'做个选题看板，分为待到货、已到货、已退货三列'));
  const board=normalizeCollection({...plan,states:['待到货','已到货','已退货']},'做个选题看板，分为待到货、已到货、已退货三列，品名最多 8 字，数量至少 1');
  assert.equal(board.layout,'board');
});
test('calculated outputs are read-only native effects on both add and edit and run in exported service',async t=>{
  const {send,calls}=await setup(t,quotePlan);
  const {turn}=await send('/conversation',{...first,text:quoteText});
  assert.equal(turn.status,'prototype');
  assert.equal(turn.result.meta.collection.calculation?.kind,'money');
  let trial=await send('/trials');let n=0;
  const run=async operation=>{trial=await send('/trials',{...operation,version:trial.version,expectedRevision:trial.revision,requestId:'calc.'+(++n)});return trial.last;};
  const current=async()=> (await run({kind:'query',queryId:'query.collection.list',input:{}})).rows;
  const act=(op,qty)=>run({kind:'command',actionId:`action.collection.${op}`,input:{...(op==='edit'?{'edit.rowId':1}:{}),[op+'.f1']:'封面',[op+'.f2']:1235,[op+'.f3']:qty,[op+'.f4']:205}});
  assert.equal(trial.commands.find(c=>c.id.endsWith('.add')).inputs.length,4);
  assert.equal((await act('add',3)).status,'allowed');assert.equal((await current())[0].result,3910);
  assert.equal((await act('edit',4)).status,'allowed');assert.equal((await current())[0].result,5145);
  assert.equal((await act('edit',0)).status,'denied');assert.equal((await current())[0].result,5145);
  const {hash,revision}=trial.working;
  const file=await send('/collection-export',{working:{hash,revision},locale:'zh-CN'});
  const runtime=file.html.split('<script type="module">')[1].split('// Local file adapter')[0];
  const result=runInNewContext(runtime+`
    const input={'add.f1':'Flyers','add.f2':10,'add.f3':3,'add.f4':5},actorRoles=['role.owner'];
    const first=runCommand('action.collection.add',{input,actorRoles});
    first.state['field.collection.rows'][0].result;`);
  assert.equal(result,35);assert.equal(calls(),1);
});
test('a positive qualifier binds to the named input even if the calculator omits the bound',()=>{
  const text='计算总价 = 单价 × 件数 + 邮费。输入名称、单价（元）、件数（正整数）、邮费（元）。';
  const fields=quotePlan.fields.map(({min,...field})=>field);
  const normalized=normalizeCollection({...quotePlan,fields},text);
  assert.deepEqual(normalized.fields.map(f=>f.min),[undefined,undefined,1,undefined]);
  assert.throws(()=>normalizeCollection({...quotePlan,fields:fields.map(f=>f.label==='件数'?{...f,kind:'money'}:f)},text));
  assert.throws(()=>normalizeCollection({...quotePlan,fields:fields.map(f=>f.label==='件数'?{...f,kind:'integer',max:0}:f)},text));
});
test('a conversational limit retains the actual sentence, requires a matching preview, and keeps compute effects',async t=>{
  const {send,request,dir,calls}=await setup(t,quotePlan);
  await send('/conversation',{...first,text:quoteText});
  const current=await send('/trials');const {hash,revision}=current.working;
  const message='把名称上限改成 12 字。';
  const preview={working:{hash,revision},locale:'zh-CN',mode:'preview',selection:{field:'f1',max:12,request:message}};
  const result=await send('/text-rule',preview);
  assert.equal(result.source,message);assert.equal(readSpaceRecord(dir).revision,revision);
  const forged={...preview,selection:{...preview.selection,max:6}};
  assert.equal((await request('/text-rule',forged)).status,409);
  const adopt={...preview,mode:'adopt',receipt:result.receipt,requestId:'apply.live'};
  assert.equal((await request('/text-rule',{...adopt,selection:{...preview.selection,request:'名称最多 12 字'}})).status,409);
  assert.equal((await send('/text-rule',adopt)).revision,revision+1);
  assert.ok(JSON.stringify(readSpaceRecord(dir).space).includes(message));
  const next=await send('/trials');assert.equal(next.commands.find(c=>c.id.endsWith('.add')).inputs[0].textLimits.max,12);
  const exported=await send('/collection-export',{working:{hash:next.working.hash,revision:next.working.revision},locale:'en'});
  assert.ok(exported.html.includes('单价 × 件数 + 邮费'));assert.equal(calls(),1);
});
test('ground only the qualified input and refuse formulas that truncate an operand name',()=>{
  const priced={...quotePlan,fields:[{label:'价',kind:'money'},{label:'单价',kind:'money'},{label:'件数',kind:'integer'},{label:'邮费',kind:'money'}]};
  const input='做个报价器，价、单价（正数）、件数、邮费。计算总价 = 单价 × 件数 + 邮费。';
  assert.deepEqual(normalizeCollection(priced,input).fields.map(f=>f.min),[undefined,1,undefined,undefined]);
  assert.throws(()=>normalizeCollection({...priced,fields:priced.fields.map(f=>f.label==='邮费'?{...f,min:0.01}:f)},input));
  assert.throws(()=>normalizeCollection(priced,input.replace('件数 + 邮费。','件数 + 邮费补贴。')));
  const en={...quotePlan,fields:[{label:'Unit price',kind:'money'},{label:'Quantity',kind:'integer'}],calculation:{label:'Total',expression:['*','Unit price','Quantity']}};
  assert.equal(normalizeCollection(en,'Quote calculator. Unit price, quantity (positive integer). Total = unit price × quantity.').fields[1].min,1);
});

test('explicit portable copy keeps only current records, their statuses and the next id, independent of other exports',async t=>{
  const {send,calls}=await setup(t);
  await send('/conversation',first);
  let trial=await send('/trials');
  const act=async(op,values)=>{
    trial=await send('/trials',{kind:'command',version:trial.version,expectedRevision:trial.revision,requestId:'record.'+trial.revision,
      actionId:'action.collection.'+op,input:Object.fromEntries(Object.entries(values).map(([k,v])=>[op+'.'+k,v]))});
    assert.equal(trial.last.status,'allowed');
  };
  await act('add',{f1:'甲',f2:2,f3:'</script><em>花束'});
  await act('stage',{rowId:1,status:'已到货'});
  await act('add',{f1:'已删',f2:1,f3:'不打包此备注'});
  await act('remove',{rowId:2});
  const {worldHash,revision}=trial;
  const working={revision:trial.working.revision,hash:trial.working.hash};
  const body={working,locale:'en',includeRecords:true,worldHash};
  const one=await send('/collection-export',body);
  assert.equal(one.recordCount,1);
  assert.equal(one.html.match(/<\/script>/gi).length,1);
  assert.doesNotMatch(one.html,/不打包此备注|record\.0/);
  const unpack=file=>JSON.parse(file.html.match(/const bundle=(.+);\n/)[1]);
  const two=await send('/collection-export',body);
  const empty=await send('/collection-export',{working,locale:'en',worldHash});
  assert.equal(unpack(empty).initial,undefined);
  assert.notEqual(unpack(one).key,unpack(empty).key);
  assert.notEqual(unpack(one).key,unpack(two).key);
  const runtime=one.html.split('<script type="module">')[1].split('// Local file adapter')[0];
  const rows=runInNewContext(runtime+`
    const world=resolveWorld(bundle.initial),actorRoles=['role.owner'];
    const next=runCommand('action.collection.add',{world,actorRoles,input:{'add.f1':'乙','add.f2':3,'add.f3':''}});
    JSON.stringify(runQuery('query.collection.list',{world:next.state,actorRoles,input:{}}).rows);`);
  assert.deepEqual(JSON.parse(rows),[{rowId:1,f1:'甲',f2:2,f3:'</script><em>花束',status:'已到货'},{rowId:3,f1:'乙',f2:3,f3:'',status:'待到货'}]);
  assert.equal((await send('/trials')).revision,revision);
  assert.equal(calls(),1);
});

test('a portable download refuses missing or stale record snapshots even at the same working revision',async t=>{
  const {send,request}=await setup(t);await send('/conversation',first);
  const trial=await send('/trials');
  const {worldHash}=trial;
  const working={revision:trial.working.revision,hash:trial.working.hash};
  await send('/trials',{kind:'command',version:trial.version,expectedRevision:trial.revision,requestId:'change.1',actionId:'action.collection.add',input:{'add.f1':'新记录','add.f2':1,'add.f3':''}});
  for(const identity of [worldHash,undefined]){
    const res=await request('/collection-export',{working,locale:'zh-CN',worldHash:identity,includeRecords:true});
    assert.equal(res.status,409);assert.equal(res.json.error,'COLLECTION_RECORDS_STALE');
    assert.equal(res.json.html,undefined);
  }
});

test('batch add replays each native rule, discards the whole batch on denial and never resubmits successful rows',async t=>{
  const {send,request,calls}=await setup(t);
  await send('/conversation',first);
  const trial=await send('/trials');
  const item=(label,n)=>({'add.f1':label,'add.f2':n,'add.f3':''});
  const batch=(state,id,items)=>({kind:'command',version:state.version,expectedRevision:state.revision,requestId:id,
    actionId:'action.collection.add',batch:items});
  const failed=await send('/trials',batch(trial,'batch.fail',[item('a',1),item('b',0)]));
  assert.equal(failed.last.status,'denied');assert.equal(failed.last.batch.failedRow,2);
  assert.equal(failed.worldHash,trial.worldHash);
  for(const change of [{actionId:'action.collection.remove'},{input:item('c',2)},{batch:[]},{batch:Array(257).fill(item('d',2))}]){
    const res=await request('/trials',{...batch(failed,'invalid',[item('a',1)]),...change});assert.equal(res.status,400);
  }
  const body=batch(failed,'batch.pass',[item('a',1),item('a',2),item('a',3)]);
  const saved=await send('/trials',body);
  assert.equal(saved.last.status,'allowed');assert.equal(saved.last.batch.count,3);
  assert.equal(saved.history.length,2);assert.equal(saved.history[0].batch.failedRow,2);
  const replay=await send('/trials',body);assert.equal(replay.worldHash,saved.worldHash);
  const rows=await send('/trials',{kind:'query',version:saved.version,expectedRevision:saved.revision,requestId:'list',queryId:'query.collection.list',input:{}});
  assert.deepEqual(rows.last.rows.map(r=>[r.rowId,r.f2]),[[1,1],[2,2],[3,3]]);
  assert.equal(calls(),1);
});


test('the unified answer still renders the native CSV form when reopened and during editable scope review',async t=>{
  const {collectionPresentation}=await import('../server/core/collection-presentation.mjs');
  const {buildCandidates}=await import('../server/requirements/space/materialize.mjs');
  const {chooseWorkingCandidate}=await import('../server/requirements/space/hci/projection.mjs');
  const {suggestProcessReview,compileDirectReleaseContract}=await import('../server/requirements/space/hci/direct-release-compiler.mjs');
  const {dir,send,restart,calls}=await setup(t,{collection:{title:'作品报价',record:'作品',fields:[{label:'作品名',kind:'text',required:true},{label:'价格（元）',kind:'money',required:true}],states:[],edit:true,remove:true},effects:[{kind:'download.csv',fields:['作品名','价格（元）']}]},true);
  const {turn}=await send('/conversation',{...first,text:'记录作品名和价格，能导出 CSV。'});assert.equal(turn.status,'prototype');await restart();
  function check(){const {space}=readSpaceRecord(dir);const plan=collectionPresentation(dir,space,chooseWorkingCandidate(buildCandidates(space),space));assert.equal(plan?.effects.find(e=>e.kind==='download.csv')?.queryId,'query.collection.list');}
  check();const {working}=await send('/trials');suggestProcessReview(dir,{workingRevision:working.revision,workingHash:working.hash});check();
  const {actReleaseReview}=await import('../server/requirements/space/hci/release-workbench.mjs');
  const {contract,working:current}=compileDirectReleaseContract(dir);
  assert.equal(actReleaseReview(dir,{action:'set-acceptance',workingRevision:current.revision,workingHash:current.hash,acceptance:contract.acceptance,reviewedAcceptance:true}).ok,true);
  assert.ok(readSpaceRecord(dir).space.events.some(e=>e.kind==='space_acceptance_reviewed'));
  check();assert.equal(calls(),1);
});

test('local iteration after a native handoff edits only working terms and keeps the adopted package independent',async t=>{
  const {rdlProjectModeMarker}=await import('../server/engine2/requirements-package-adapter.mjs');
  const {dir,send,request,calls,project,store}=await setup(t,{collection:{title:'画廊价目',record:'画作',fields:[{label:'标题',kind:'text',required:true},{label:'标价',kind:'money',required:true}],states:[],edit:true,remove:true},effects:[{kind:'download.csv',fields:['标题','标价']}]},true);
  const {turn}=await send('/conversation',{...first,text:'画廊登记标题和标价，能导出 CSV。'});assert.equal(turn.status,'prototype');
  const before=await send('/trials'),working={revision:before.working.revision,hash:before.working.hash};
  const marker=source=>rdlProjectModeMarker({packageIdentity:{source,specHash:'a'.repeat(64)},developmentInputHash:'b'.repeat(64)});
  const preview={mode:'preview',working,text:'加一列会员价，按原价九折，导出也带上。'};
  store.updateProject(project,p=>({...p,rdlMode:marker('imported')}));assert.equal((await request('/rate-column',preview)).status,409);
  const pin=marker('confirmed-space-release');store.updateProject(project,p=>({...p,rdlMode:pin}));
  const {receipt}=await send('/rate-column',preview);assert.ok(receipt);
  assert.equal((await send('/trials')).working.hash,working.hash);
  await send('/rate-column',{...preview,mode:'adopt',requestId:'upgrade.price',receipt});
  const after=await send('/trials');assert.notEqual(after.working.hash,working.hash);assert.equal(after.worldHash,before.worldHash);
  assert.equal((await request('/rate-column',preview)).status,409);
  assert.deepEqual(store.readProject(project).rdlMode,pin);assert.equal(store.listRuns(project).length,0);assert.equal(calls(),1);
});

test('a requested field filter works in the native list with no model-built second list or extra request',async t=>{
  const collection={title:'底片档案',record:'底片',fields:[{label:'名称',kind:'text',required:true},{label:'片幅',kind:'text',required:false}],states:[],edit:true,remove:true};
  const {send,calls,restart}=await setup(t,{collection,interaction:'按片幅筛选，点击一个或多个标签匹配，可以清除筛选。'},true);
  const {turn}=await send('/conversation',{...first,text:'记录底片名称和片幅，按片幅筛选。'});
  assert.equal(turn.status,'prototype');assert.equal(calls(),1);assert.equal(turn.result.meta.collection.filterBy,'f2');
  assert.equal(turn.result.meta.interaction,undefined);await restart();
  const trial=await send('/workbench');assert.equal(trial.collection.filterBy,'f2');assert.equal(trial.trialView,undefined);assert.equal(calls(),1);
});

test('explicit filter binding respects field names, exclusions, ranges and additional visual requests',async()=>{
  const {collectionFilter,filterOnlyView}=await import('../server/core/collection-intake.mjs');
  const fields=[{id:'f1',label:'类别'},{id:'f2',label:'长度（cm）'},{id:'f3',label:'Library'}];
  assert.equal(collectionFilter('我需要按长度筛选',fields),'f2');
  assert.equal(collectionFilter('Filter by library.',fields),'f3');
  for(const text of ['不要按类别筛选','按长度范围筛选','按长度筛选区间','按长度筛选大于 20 的记录','Filter by library code','No filter by library.','不筛选','记录类别'])assert.equal(collectionFilter(text,fields),undefined,text);
  assert.equal(filterOnlyView('按类别筛选','类别筛选标签，点选可清除',{fields,filterBy:'f1'}),true);
  for(const [text,view] of [['按类别筛选并绘制饼图','类别筛选标签'],['按类别筛选','类别筛选标签，展示地图'],['按类别筛选','年历分组'],['按类别筛选','类别筛选后拖拽排序']])assert.equal(filterOnlyView(text,view,{fields,filterBy:'f1'}),false,view);
});

test('unified/10 collections keep the original compact form and reject unknown versions on upgrade',async t=>{
  const {readFileSync,writeFileSync}=await import('node:fs');
  const {join}=await import('node:path');
  const {spaceDir}=await import('../server/requirements/space/space-store.mjs');
  const {dir,send,restart}=await setup(t,{collection:{title:'清单',record:'物品',fields:[{label:'物品名',kind:'text',required:true}],states:[],edit:true,remove:true}},true);
  assert.equal((await send('/conversation',{...first,text:'记下家里的物品名'})).turn.status,'prototype');
  const file=join(spaceDir(dir),'conversation.json'),history=JSON.parse(readFileSync(file));
  for(const promptVersion of ['unified/10','unified/999']){
    history.turns[0].result.meta.promptVersion=promptVersion;
    writeFileSync(file,JSON.stringify(history));await restart();
    assert.equal((await send('/workbench')).collection?.title,promptVersion==='unified/10'?'清单':undefined);
  }
});

test('a prompt revision cannot retire a compatible installed collection or admit a future or mismatched one', async t => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const {spaceDir} = await import('../server/requirements/space/space-store.mjs');
  const {collectionPresentation} = await import('../server/core/collection-presentation.mjs');
  const {buildCandidates} = await import('../server/requirements/space/materialize.mjs');
  const {chooseWorkingCandidate} = await import('../server/requirements/space/hci/projection.mjs');
  const {dir, send, calls} = await setup(t, {collection:plan}, true);
  assert.equal((await send('/conversation',first)).turn.status,'prototype');
  const file = path.join(spaceDir(dir), 'conversation.json');
  const conversation = JSON.parse(fs.readFileSync(file, 'utf8'));
  const meta = conversation.turns.find(t => t.status==='prototype').result.meta;
  const {space} = readSpaceRecord(dir), candidate = chooseWorkingCandidate(buildCandidates(space), space);
  const readAs = version => {
    meta.promptVersion = version;
    fs.writeFileSync(file, JSON.stringify(conversation));
    return collectionPresentation(dir, space, candidate);
  };
  for (const version of ['unified/19','unified/18',meta.promptVersion,'unified/decisions-3','unified/expanded-2']) {
    assert.equal(readAs(version)?.title, plan.title, version);
  }
  for (const version of ['unified/9999','unified/0','unified/020','unified/other-3']) assert.equal(readAs(version),null);
  meta.collection.fields[0].label = '其他字段';
  assert.equal(readAs('unified/19'), null);
  assert.equal(calls(),1);
});
