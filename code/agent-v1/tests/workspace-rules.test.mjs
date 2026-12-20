import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {compileWorkspace} from '../server/core/workspace-draft.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {validateDraft} from '../server/requirements/space/drafting/draft-schema.mjs';
import {createSpaceRecord,readSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {readPrototypeTrial,updatePrototypeTrial} from '../server/requirements/space/hci/prototype-trials.mjs';
import {changeLinkedDisplay} from '../server/core/linked-display-change.mjs';
import {displayRequest} from '../ui/shared/linked-display.js';
import {studioReply} from '../ui/shared/conversation-content.js';
import {createTempDir,removeTempDir} from './helpers.mjs';
const entity=name=>({name,fields:[{label:name+'名称',kind:'text',required:true}],read:['登记人'],add:{label:'登记'+name,roles:['登记人']}});
const plan=(parent='展柜',child='展品')=>({title:'登记',summary:'选择一条记录，登记明细',roles:['登记人'],records:[entity(parent),{...entity(child),parent}]});
const base='布展员登记展柜，选中展柜只看对应展品，可以往里面登记展品。';
function fixture(t,text,workspace){
 const {draft,meta}=compileWorkspace(text,workspace);
 const checked=validateDraft(draft,{inputText:text});assert.ok(checked.valid,JSON.stringify(checked.diagnostics));
 const {space}=compileDraft(draft),dir=createTempDir('working-limits-');t.after(()=>removeTempDir(dir));createSpaceRecord(dir,space);
 const read=(target={})=>readPrototypeTrial(dir,target);
 const run=(op,values,target={})=>{const {version,revision,roleId}=read(target);return updatePrototypeTrial(dir,target,{version,roleId,kind:'command',expectedRevision:revision,requestId:randomUUID(),actionId:'action.work.'+op,input:Object.fromEntries(Object.entries(values).map(([k,v])=>[op+'.'+k,v]))});};
 const put=(parentId,fields={},target)=>run('add1',{id:randomUUID(),f1:'样本',parentId,...fields},target);
 const preview=async text=>{
  const t=read(),{revision,hash}=t.working,working={revision,hash};assert.equal(displayRequest(text,t),'capacity');
  const config={projectId:'synthetic'};
  const p=await changeLinkedDisplay(dir,{mode:'preview',text,working},config);
  const adopt=()=>changeLinkedDisplay(dir,{mode:'adopt',working,receipt:p.receipt,text,requestId:'apply.'+randomUUID()},config);
  return {p,adopt,target:{comparison:p.comparison,side:'new'}};
 };
 assert.equal(read().flowCheck.status,'passed',JSON.stringify(read().flowCheck));
 return {dir,read,run,put,meta,preview};
}
for(const cap of [null,1,2,3,20])test(`independent source condition on otherwise identical workspace, cap ${cap}`,t=>{
 const {read,run,put,meta}=fixture(t,base+(cap?`每个展柜最多放${cap===2?'两':cap}件展品，超出拒绝登记。`:''),plan());
 for(const id of ['a','b'])run('add0',{id,f1:'同名'});
 if(cap){assert.equal(meta.workspace.capacity.limit,cap);assert.equal(meta.workspace.corrected,true);assert.ok(read().flowCheck.scenarios.some(s=>s.id==='scenario.work.boundary1'&&s.status==='passed'));}
 for(let i=0;i<(cap??4);i++)assert.equal(put('a').last.status,'allowed');
 const before=read();const result=put('a');assert.equal(result.last.status,cap?'denied':'allowed');
 if(cap){assert.equal(result.worldHash,before.worldHash);assert.equal(read().linkedRecords.tables[0].capacity.rows[0].used,cap);}
 assert.equal(put('b').last.status,'allowed');
});
test('keeps historical rows, trial of proposed change starts from current state, tries stay separate, re-edit uses new threshold',async t=>{
 const {read,run,put,preview,dir}=fixture(t,base,plan());for(const id of ['A01','B01'])run('add0',{id,f1:'同名'});
 for(let i=0;i<4;i++)put('A01');put('B01');const before=read();
 const {p,adopt,target}=await preview('以后每个展柜最多放 2 件，原来的保留。');
 assert.ok(p.comparison);assert.equal(p.checks.status,'passed');assert.equal(p.impact.over,1);assert.equal(p.impact.total,5);
 assert.equal(read(target).worldHash,before.worldHash);assert.equal(put('A01',{},target).last.status,'denied');
 assert.equal(put('B01',{},target).last.status,'allowed');const trial=read(target);assert.equal(put('B01',{},target).last.status,'denied');assert.equal(read(target).worldHash,trial.worldHash);
 assert.equal(read().worldHash,before.worldHash);await adopt();assert.equal(read().worldHash,before.worldHash);
 assert.equal(put('A01').last.status,'denied');assert.equal(put('B01').last.status,'allowed');assert.equal(put('B01').last.status,'denied');
 assert.equal(read().flowCheck.status,'passed');const next=await preview('每个展柜最多放三件展品。');await next.adopt();assert.equal(put('B01').last.status,'allowed');assert.equal(put('B01').last.status,'denied');
 const end=await preview('每个展柜最多放一件。');await end.adopt();assert.equal(read().flowCheck.status,'passed');assert.equal(put('B01').last.status,'denied');
 assert.equal(readSpaceRecord(dir).space.events.filter(e=>e.kind==='space-evolution-adopted').length,3);
});
test('direct design from field names and scoped numeric totals, no domain template',t=>{
 const w=plan('工单','完工登记');w.records[0].fields.push({label:'计划数量',kind:'integer',required:true});w.records[1].fields.push({label:'本次数量',kind:'integer',required:true});
 w.view={title:'工单名称',subtitle:['计划数量'],accent:'indigo',metrics:['records','remaining'],layout:'cards'};
 w.capacity={child:'完工登记',limitField:'计划数量',sum:'本次数量'};
 const {run,put,read,meta}=fixture(t,'每张工单可分批登记完工，本次数量合计不能超过计划数量。',w);
 assert.equal(meta.display.view.title,'f1');assert.equal(meta.display.layout,'cards');assert.equal(run('add0',{id:'a',f1:'包材',f2:9}).last.status,'allowed');
 for(const n of [5,4])assert.equal(put('a',{f2:n}).last.status,'allowed');
 for(const n of [1,0,-1])assert.equal(put('a',{f2:n}).last.status,'denied');assert.equal(read().linkedRecords.tables[0].capacity.rows[0].used,9);
});
test('returning one loan releases the quota, old loans cannot consume another member’s allowance',t=>{
 const w=plan('成员','借用');w.records[1].flags=[{label:'已归还',set:'归还',roles:['登记人']}];w.capacity={child:'借用',limit:2,excludeFlag:'已归还'};
 const {run,put,read}=fixture(t,'每个成员最多同时借两台设备，归还后释放额度。',w);run('add0',{id:'a',f1:'李'});
 put('a',{id:'item'});put('a');assert.equal(put('a').last.status,'denied');assert.equal(run('set1flag1',{id:'item'}).last.status,'allowed');
 assert.equal(read().linkedRecords.tables[0].capacity.rows[0].used,1);assert.equal(put('a').last.status,'allowed');
});
test('ambiguous, contradicted or unstated rules cannot become silent limits',t=>{
 const w=plan();w.capacity={child:'展品',limit:4};assert.throws(()=>compileWorkspace(base,w));
 assert.throws(()=>compileWorkspace(base+'每柜最多两件，每天最多三件。',w));
 const {read}=fixture(t,base,plan());for(const text of ['每柜最多两件，旧的删掉。','每柜最多两件，管理员除外。','每柜每天最多两件。','每柜最多两件，另外显示数量和排序。','每件最多两张照片。'])assert.equal(displayRequest(text,read()),null,text);
});
test('stale proposal cannot ignore a later record, and a second preview never inherits earlier attempts',async t=>{
 const {run,put,preview,read}=fixture(t,base,plan());run('add0',{id:'a',f1:'甲'});
 const a=await preview('今后每个展柜最多放两件展品。旧记录保留，已满的展柜拒绝新登记。');put('a',{},a.target);
 const b=await preview('每个展柜最多放两件展品。');assert.equal(read(b.target).worldHash,read().worldHash);put('a');await assert.rejects(a.adopt(),{code:'TRIAL_STALE'});
});
test('reply is tied to the actual linked records and verified boundary',()=>{
 const {meta}=compileWorkspace(base+'每个展柜最多两件。',plan());const turn={status:'prototype',result:{meta,readiness:{status:'passed'}}};
 assert.match(studioReply(turn,'zh-CN'),/展柜.*展品/s);assert.match(studioReply(turn,'zh-CN'),/2/);assert.match(studioReply(turn,'en'),/2/);
});
import {withUnifiedIntake} from '../server/core/unified-intake.mjs';
import * as conversation from '../ui/shared/conversation-content.js';

test('Chinese short group name binds the school class, not every course or the global quota',t=>{
 const w=plan('班级','学员');w.capacity={child:'学员',limit:20};
 const {read}=fixture(t,'我办培训班，想登记班级和每个班的报名名单，每个班最多20人，满了禁止继续报名。按课程分组显示班级卡片。',w);
 assert.equal(read().linkedRecords.tables[0].capacity.limit,20);
 assert.throws(()=>compileWorkspace('我办培训班，登记班级和每个班的报名名单，整个学校最多20人。',w));
});
test('render a turn duration for this attempt only and summarize business evidence in either language',()=>{
 const turn={createdAt:'2026-12-16T01:00:00Z',startedAt:'2026-12-16T01:01:02Z',finishedAt:'2026-12-16T01:01:05Z',status:'prototype',result:{readiness:{status:'passed',count:3,passed:3}}};
 assert.equal(conversation.turnDuration?.(turn),3000);assert.equal(conversation.turnDuration({}),null);
 assert.match(conversation.turnSummary(turn,'zh-CN').join(' '),/3/);assert.match(conversation.turnSummary(turn,'en').join(' '),/3/);
});
test('a custom linked visualization may read only declared projected fields and actual authorized counts, no extra question',async()=>{
 const w=plan('园区','树木');w.interaction='绘制园区树木数量比较图';w.count='树木';
 const text='登记园区和对应的树木，按树木数量做一个气泡图比较各园区。';let calls=0;
 const workflow=withUnifiedIntake({modelClient:{async chat(messages){calls++;if(calls===1)return {content:JSON.stringify({workspace:w})};
   const packet=JSON.parse(messages.at(-1).content),{declaration}=packet;
   assert.deepEqual(declaration.commands,{});assert.deepEqual(declaration.queries.rows.output,[{f1:'string',relatedCount:'number'}]);
   return {content:JSON.stringify({version:declaration.version,html:'<div id="chart"></div>',css:'',js:'const rows = await view.query("rows", {}); ui.text("chart", String(rows.length));'})};}},prepareIntake:()=>({fallback:true})},{projectId:'sandbox'});
 const intake=await workflow.prepareIntake({text});assert.ok(!intake.fallback);const built=await workflow.draft({text,sourceBundle:{userMessages:[text]}});
 assert.equal(calls,2);assert.equal(built.meta.calls,2);assert.equal(built.meta.trialView.ok,true,JSON.stringify(built.meta.trialView.error));
});
test('a complete English sentence in a summary uses the draft limit, not the label limit',t=>{
 const w=plan('Workshop','Participant');w.summary='Register workshops and add up to six people to each';
 const {read}=fixture(t,'I run a print studio. Register workshops, then add people to the selected workshop. At most six people per workshop.',w);
 assert.equal(read().linkedRecords.tables[0].capacity.limit,6);
});
test('chart channels bind by field identity, plus derived counts, independently of the domain',()=>{
 const w=plan('样地','鸟类');w.records[0].fields.push(...['海拔','温度'].map(label=>({label,kind:'integer',required:true})));
 w.count='鸟类';w.interaction='点图';w.plot={mark:'point',x:'海拔',y:'温度',size:'$count',label:'样地名称'};
 const {meta}=compileWorkspace('登记样地和其中的鸟类，气泡横轴海拔，纵轴温度，大小按鸟类数量。',w);
 assert.deepEqual(meta.display.plot,{mark:'point',x:'f2',y:'f3',size:'relatedCount',label:'f1'});assert.equal(meta.interaction,undefined);
 w.plot.y='不存在';assert.throws(()=>compileWorkspace('画一个图',w));
});
import {currentDisplay} from '../server/requirements/space/hci/linked-records.mjs';
test('a scoped layout revision previews actual rows and preserves its field bindings after adoption',async t=>{
 const w=plan('班级','学员');w.records[0].fields.push({label:'课程',kind:'text',required:true});
 const {read,run,dir}=fixture(t,'按班级登记学员，每个班级最多两人。',w);run('add0',{id:'A',f1:'甲班',f2:'绘画'});
 const text='改成蓝色三列卡片，按课程分组。',t0=read(),{revision,hash}=t0.working,working={revision,hash};
 assert.equal(displayRequest(text,t0),'design');const config={projectId:'sandbox'};
 const p=await changeLinkedDisplay(dir,{mode:'preview',text,working},config);
 assert.equal(p.rule.view.groupBy,'f2');assert.equal(p.rule.view.accent,'blue');assert.equal(p.rule.view.columns,3);
 assert.equal(read({comparison:p.comparison,side:'new'}).worldHash,t0.worldHash);
 assert.equal(read().working.hash,hash);
 await changeLinkedDisplay(dir,{mode:'adopt',text,working,receipt:p.receipt,requestId:'apply.'+randomUUID()},config);
 assert.equal(read().worldHash,t0.worldHash);assert.equal(read().linkedRecords.tables[0].capacity.limit,2);
 assert.equal(currentDisplay(dir,readSpaceRecord(dir).space).view.groupBy,'f2');
});
test('a follow-up can name the single active limit, but cannot ignore a time window, exception or unrelated amount',t=>{
 const {read}=fixture(t,base+'每个展柜最多放2件。',plan());const data=read();
 for(const text of ['把上限改成三件。','改为3件','上限调整为 1','每柜最多放两件。'])assert.equal(displayRequest(text,data),'capacity',text);
 for(const text of ['每个展柜最多放三件，不保留旧记录。','每个展柜最多放2.5件。','每天最多放1件','改成3元','以后每个展柜最多放 2 件，同时也要新增审批。'])assert.equal(displayRequest(text,data),null,text);
});
test('an omitted reference quantity cannot quietly become an unconstrained detail list',()=>{
 assert.throws(()=>compileWorkspace('登记主单和批次，累计不能超过计划数量。',plan('主单','批次')));
 assert.throws(()=>compileWorkspace('每个主单最多三份批次，只有周末例外。',plan('主单','批次')));
});
test('a later request can add a real custom view to a plain workspace without passing any trial records to generation',async t=>{
 const {read,run,dir,put}=fixture(t,base,plan());run('add0',{id:'Y',f1:'private-title'});put('Y');
 const t0=read(),{revision,hash}=t0.working,working={revision,hash},text='在列表上面加一个图表，按展品数量轮流展示各展柜。';
 let calls=0;const config={projectId:'sandbox',modelClient:{async chat(messages){calls++;assert.doesNotMatch(JSON.stringify(messages),/private-title/);
   const {declaration}=JSON.parse(messages.at(-1).content);assert.deepEqual(declaration.commands,{});assert.deepEqual(declaration.queries.rows.output,[{f1:'string',relatedCount:'number'}]);
   return {content:JSON.stringify({version:declaration.version,html:'<p id="info"></p>',css:'',js:'const rows=await view.query("rows", {});ui.text("info",String(rows.length));'})};}}};
 assert.equal(displayRequest(text,t0),'visual');assert.equal(displayRequest('加个图表并删除所有展品',t0),null);
 const p=await changeLinkedDisplay(dir,{mode:'preview',text,working},config);assert.equal(p.rule.trialView.ok,true);
 assert.equal(read().worldHash,t0.worldHash);assert.deepEqual(read({comparison:p.comparison,side:'new'}).linkedRecords.tables[0].counts,[1]);
 await changeLinkedDisplay(dir,{mode:'adopt',text,receipt:p.receipt,requestId:'adopt.'+randomUUID(),working},config);
 const actual=currentDisplay(dir,readSpaceRecord(dir).space,{includeView:true});assert.equal(actual.trialView.ok,true);
 assert.equal(actual.visualPlan.roleId,t0.roleId);assert.deepEqual(read().linkedRecords.tables[0].counts,[1]);assert.equal(calls,1);
});
test('a reader allowed to see only parents sees no child capacity, counts or detail actions',t=>{
 const w=plan();w.roles.push('参观者');w.records[0].read.push('参观者');
 const {read,run,put,dir}=fixture(t,base+'每个展柜最多两件。',w);
 run('add0',{id:'a',f1:'A'});put('a');const t0=read();assert.equal(t0.linkedRecords.tables[0].capacity.rows[0].used,1);
 const switchRole=roleId=>{const {version,revision}=read();return updatePrototypeTrial(dir,{}, {version,expectedRevision:revision,kind:'role',roleId,requestId:randomUUID()});};
 const viewer=switchRole('role.r2'),parent=viewer.linkedRecords?.tables[0];assert.equal(parent?.capacity,undefined);assert.equal(parent?.counts,undefined);assert.ok(!parent?.related.length);
 assert.equal(put('a').last.status,'denied');assert.equal(read().worldHash,t0.worldHash);
 const writer=switchRole('role.r1');assert.equal(writer.linkedRecords.tables[0].capacity.rows[0].used,1);
});
test('a second chart call runs separately from the usable prototype and is not restarted by a retry or a read',async t=>{
 const {startServer}=await import('../server/index.mjs'),{httpJson}=await import('./helpers.mjs');
 const w=plan('展区','展品');w.count='展品';w.interaction='轮换显示所选展区';
 const release=Promise.withResolvers();let calls=0;
 const dataRoot=createTempDir('workspace-http-');const app=await startServer({port:0,dataRoot,env:{},loadEnv:false,unifiedIntake:true,engine:'v2',canonicalNarrative:true,narrativeGate:'advisory',enableTitleGeneration:false,requirementsWorkflow:{mode:'workflow-v3'},modelClient:{defaultSelection:{},async chat(messages){
   if(++calls===1)return {content:JSON.stringify({workspace:w})};
   const {declaration}=JSON.parse(messages.at(-1).content);await release.promise;
   return {content:JSON.stringify({version:declaration.version,html:'<p id="info"></p>',css:'',js:'const rows=await view.query("rows", {});ui.text("info",String(rows.length));'}),usage:{total_tokens:1023}};
 }}});
 t.after(async()=>{release.resolve();await app.close();removeTempDir(dataRoot);});
 const request=async(path,body)=>{const res=await httpJson(app.baseUrl,path,body?{method:'POST',body}:{});assert.equal(res.status,200);return res.json;};
 const project=(await request('/api/projects',{title:'轮换查看'})).project.id,api='/api/projects/'+project+'/requirement-space';
 const body={requestId:'turn.custom',intent:'requirements',quickPrototype:true,text:'登记展区和对应展品，在列表上方做一个展品数量的轮换图表。'};
 const {turn}=await request(api+'/conversation',body);assert.equal(turn.status,'prototype');assert.equal(calls,2);
 const poll=()=>request(api+'/conversation?workspaceView='+turn.result.draftHash);const inFlight=await poll();assert.equal(inFlight.pending,true);assert.ok(Number.isFinite(inFlight.elapsedMs));
 assert.equal((await request(api+'/trials')).flowCheck.status,'passed');
 assert.deepEqual((await request(api+'/conversation?progress=turn.custom')),{running:false});
 release.resolve();let ready;for(let i=0;i<60;i++){ready=await poll();if(!ready.pending)break;await new Promise(r=>setTimeout(r,25));}
 assert.equal(ready.ok,true);assert.equal(ready.meta.usage.total_tokens,1023);assert.ok(ready.elapsedMs>=inFlight.elapsedMs);assert.equal((await poll()).elapsedMs,ready.elapsedMs);
 await request(api+'/conversation',body);await request(api+'/workbench');assert.equal(calls,2);
});

test('a per-record quantity must not degrade into a count of batches if only its parent limit was recognized',()=>{
 const w=plan('工单','完工登记');w.records[0].fields.push({label:'计划数量',kind:'integer',required:true});w.records[1].fields.push({label:'本次数量',kind:'integer',required:true});
 w.capacity={child:'完工登记',limitField:'计划数量'};
 const request='每张工单登记本次数量，累计完工不能超过计划数量。';
 assert.throws(()=>compileWorkspace(request,w));
 w.capacity.sum='本次数量';assert.equal(compileWorkspace(request,w).meta.workspace.capacity.sum,'f2');
 delete w.capacity.limitField;w.capacity.limit=10;
 const {meta}=compileWorkspace('每张工单累计完工数量最多十件。',w);
 const reply=studioReply({status:'prototype',result:{meta,readiness:{status:'passed'}}},'zh-CN');
 assert.match(reply,/10/);assert.doesNotMatch(reply,/填写的数值/);
});

test('single-direction transitions reject a new request on an already changed row',t=>{
 const w=plan();w.records=w.records.slice(0,1);w.records[0].flags=[{label:'已装箱',set:'装箱',roles:['登记人']}];
 const {run,read}=fixture(t,'登记展柜，只能把未装箱的展柜标为已装箱。',w);
 assert.equal(run('add0',{id:'A',f1:'柜子'}).last.status,'allowed');
 const changed=run('set0flag1',{id:'A'});assert.equal(changed.last.status,'allowed');
 const repeated=run('set0flag1',{id:'A'});assert.equal(repeated.last.status,'denied');
 assert.equal(read().worldHash,changed.worldHash);
});
