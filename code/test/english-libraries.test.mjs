import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {currentPractices,practiceEntries,resolvePractice,applicablePracticeEntries} from '../agent-v1/server/knowledge/practices.mjs';
import {createTemplateRagIndex,buildRagMaterial} from '../agent-v1/server/requirements/space/hci/rag.mjs';
import {createSpaceKnowledgeMaintenance} from '../agent-v1/server/requirements/space/knowledge-maintenance.mjs';
import {createTemplateStore,validateTemplateRegistry,generateTemplateCatalog} from '../agent-v1/server/dsl/template-store.mjs';
import {assessTemplateManifest} from '../agent-v1/server/requirements/template-manifest.mjs';
import {withUnifiedIntake} from '../agent-v1/server/core/unified-intake.mjs';
import {practiceImpact} from '../agent-v1/scripts/practice-impact.mjs';
import {createTemplateMaintenance} from '../agent-v1/server/template-maintenance.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex');
const load=name=>JSON.parse(fs.readFileSync(new URL('../software_engineering_templates/'+name+'.json',import.meta.url),'utf8'));
const ids=text=>practiceEntries(text).map(x=>resolvePractice(x).id);
function temp(t){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'aisep-libraries-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return dir;}

test('the current edition reaches the unified model boundary in English with the original user message intact',async()=>{
 const text='按班次排班，一人不同时值两班。';
 let sent;
 const adapter=withUnifiedIntake({modelClient:{async chat(messages){sent=messages;return {content:'{}'}}},prepareIntake:()=>({})});
 const knowledgeEntries=practiceEntries(text);
 await adapter.prepareIntake({text,knowledgeEntries});
 assert.equal(sent[1].content,text);
 const rule=knowledgeEntries.find(e=>e.id==='knowledge.practice.interval-policy');
 assert.ok(rule);assert.ok(sent[0].content.includes(rule.text));assert.doesNotMatch(rule.text,/\p{Script=Han}/u);
 assert.equal(rule.applicability.guidanceOnly,true);
 assert.deepEqual(practiceEntries(text,{useTemplateDefaults:false}),[]);
 assert.equal(resolvePractice({...rule,text:rule.text+'!'}),null);
});

test('one project can match multiple independent decisions while negated actions and similar words stay out',()=>{
 for(const [id,a,b,no] of [
  ['interval-policy','教室排期，预约时段不能重叠','Schedule a room booking with overlapping time slots','只做预约说明，不需要排期'],
  ['record-identity','给同名顾客分别修改地址','Edit one of two customers with the same name','只记录姓名'],
  ['reserve-release','物料按订单预占再领用','Reserve stock before picking materials','只做计算，不预占库存'],
  ['allocation-total','费用按重量分摊，有尾差','Split a bill by weight with a remainder','不要分摊费用'],
  ['snapshot-membership','锁定当次出勤名单，保留历史版本','Keep a roster snapshot for each session','打印通讯录'],
  ['anchored-segments','按录音片段标注说话人','Annotate audio segments with speakers','录音文件清单'],
  ['table-reconciliation','两张表按编号对账','Reconcile two tables by identifier','仅导出一张表'],
  ['coordinate-units','拖动折线端点，显示实际长度','Measure a polyline using grid coordinates','只显示一张照片'],
  ['concurrent-edits','两人同时编辑一条记录','Detect concurrent edits from two windows','单人编辑笔记'],
 ]) {for(const text of [a,b])assert.ok(ids(text).includes(id),`${id}: ${text}`);assert.ok(!ids(no).includes(id),no);}
 const combined=ids('逐项算出物料，再按订单预占库存，按重量分摊费用。');
 assert.ok(combined.includes('reserve-release')&&combined.includes('allocation-total'));
 assert.ok(!ids('Create a list without stock reservations.').includes('reserve-release'));
 const pins=practiceEntries('订单预占物料，按重量分摊费用。');
 const kept=applicablePracticeEntries(pins,'订单预占物料，按重量分摊费用。\n取消预占，只算用量。',{});
 assert.ok(!kept.some(x=>x.id.endsWith('reserve-release'))&&kept.some(x=>x.id.endsWith('allocation-total')));
});

test('English sources, display translations and historical project pins keep distinct identities',t=>{
 const dataRoot=temp(t);fs.mkdirSync(path.join(dataRoot,'projects'));
 const library=createSpaceKnowledgeMaintenance({dataRoot});
 const items=library.list().practices;
 const edition=load('practices/'+load('practices/manifest').current);
 assert.doesNotMatch(JSON.stringify(edition),/\p{Script=Han}/u);
 for(const p of edition){
  const displayed=items.find(item=>item.id===p.id);
  for(const field of ['title','scope','guidance','exceptions','check']){
   assert.ok(p[field]?.trim(),p.id);assert.equal(displayed[field][1],p[field]);assert.match(displayed[field][0],/\p{Script=Han}/u);
  }
  assert.equal(displayed.hash,sha(JSON.stringify(p)));assert.ok(p.sources.length&&p.basis);
 }
 assert.deepEqual(practiceImpact(dataRoot).changes,[]);
 const candidate=edition.map((p,i)=>({...p,version:'99.9.9',...(!i?{exceptions:'New exception.'}:{})}));
 assert.deepEqual(practiceImpact(dataRoot,candidate).changes,[{id:'form-errors',fields:['exceptions']}]);
 for(const v of ['1.0.0','1.1.0'])for(const p of load('practices/'+v))for(const i of [0,1]){
  const text=(i?'Default only where the user is silent. ':'仅补全用户未指定的部分。')+p.guidance[i];
  assert.equal(resolvePractice({id:'knowledge.practice.'+p.id,version:v,hash:sha(JSON.stringify(p)),text})?.version,v);
 }
});

test('working templates resolve to independent English clauses, with the reviewed adapters and immutable releases intact',t=>{
 const store=createTemplateStore(),registry=store.readRegistry();const library=createSpaceKnowledgeMaintenance({dataRoot:temp(t)});
 assert.deepEqual(validateTemplateRegistry(registry,{root:store.root}),[]);
 assert.deepEqual(generateTemplateCatalog(registry),load('catalog'));
 assert.deepEqual(store.loadRegistry().diagnostics,[]);assert.equal(assessTemplateManifest().current.templatesCurrent,true);
 const examples=new Set();
 for(const entry of registry.templates){
  const {existingSource:source}=library.sourceDetail(entry.id);
  assert.equal(source.sourceChanged,false);assert.equal(sha(source.text),entry.sourceHash);
  assert.doesNotMatch(source.text,/\p{Script=Han}/u);
  for(const suffix of ['decision-rules','worked-example','boundary-check','change-review']){
   const clause=source.clauses.find(c=>c.id===entry.id+':'+suffix);assert.ok(clause,`${entry.id}:${suffix}`);
   assert.equal(sha(clause.text),clause.hash);
   if(suffix==='worked-example')examples.add(clause.text);
  }
 }
 assert.equal(examples.size,registry.templates.length);
});

test('Chinese and English questions reach the same relevant English judgment in the directory and clause picker',t=>{
 const dataRoot=temp(t),library=createSpaceKnowledgeMaintenance({dataRoot}),rag=createTemplateRagIndex({dataRoot});
 for(const [id,zh,en] of [
  ['inventory_management','库存对账与批次追溯','inventory reconciliation by lot'],['expense_reimbursement','报销审批','expense reimbursement approval'],
  ['data_pipeline','数据管道','data pipeline'],['contract_review','合同版本','contract review'],['performance_test','性能测试','performance test'],
  ['ui_ux_flow','界面交互','user interface flow'],['internal_knowledge_base','知识库维护','internal knowledge base'],
 ]){
  assert.ok(library.list(zh).sources.some(s=>s.id===id),zh);
  for(const text of [zh,en]){
   const hits=rag.search(text,{limit:4});const item=hits.find(h=>h.templateId===id&&/decision-rules|boundary-check|worked-example|change-review/.test(h.clauseId));
   assert.ok(item,text+' '+hits.map(h=>h.clauseId));assert.equal(item.excerptHash,sha(item.text));
   assert.ok(buildRagMaterial(hits,text).results.some(x=>x.clauseId===item.clauseId));
  }
 }
 assert.deepEqual(rag.search('无需审批，不需要库存'),[]);
 const editor=createTemplateMaintenance({dataRoot});editor.save('inventory_management',{version:'7.0.1',title:'Local warehouse',content:'# Local warehouse\n\n## Local bins\n\nPick by storage bay. Preserve the local definitions after a change to the registered reference. Show each aisle, shelf, inventory batch and the latest count. Keep an unresolved location separate from a confirmed bin.'});editor.publish('inventory_management');
 const [local]=createTemplateRagIndex({dataRoot}).search('storage bay');assert.equal(local.templateVersion,'7.0.1');assert.match(local.text,/Pick by storage bay/);
});

test('a mixed request reaches both decisions while automatic desktop retrieval omits the mobile reference',async()=>{
 const {createKnowledgeRetriever}=await import('../agent-v1/server/requirements/space/agents/workflow/knowledge.mjs');
 const rag=createTemplateRagIndex();
 const selected=rag.search('库存管理和采购审批都需要，先核对供应商',{limit:4});
 for(const id of ['inventory_management','procurement_approval'])assert.ok(selected.some(row=>row.templateId===id&&row.title==='Decision rules'),id);
 const manual=rag.search('mobile app');assert.ok(manual.some(row=>row.templateId==='mobile_app'));
 const auto=createKnowledgeRetriever().retrieve({questions:['mobile app']});
 assert.ok(!auto.provenance.some(x=>x.templateId==='mobile_app'));
});

test('the actual titles of all registered templates find their own guidance in either language',async()=>{
 const rag=createTemplateRagIndex();
 const {templateAliases}=await import('../agent-v1/server/requirements/knowledge/template-aliases.mjs');
 const missed=[];
 for(const row of createTemplateStore().readRegistry().templates){
  for(const term of [row.title,templateAliases(row.id).split(' ')[0]]){
   const [first]=rag.search(term);if(first?.templateId!==row.id)missed.push({term,id:row.id,actual:first?.templateId});
  }
 }
 assert.deepEqual(missed,[]);
});

test('directory searches respect word starts, user language and local scope',t=>{
 const dataRoot=temp(t),library=createSpaceKnowledgeMaintenance({dataRoot});
 const hits=library.list('reserve');
 assert.ok(hits.sources.some(e=>e.id==='inventory_management'));
 assert.ok(hits.practices.some(e=>e.id==='reserve-release'));
 assert.ok(!hits.practices.some(e=>e.id==='form-errors'));
 assert.ok(!hits.sources.some(e=>e.id==='contract_review'));
 assert.ok(library.list('预占').practices.some(e=>e.id==='reserve-release'));
 assert.ok(library.list('Money-boundaries').practices.some(e=>e.id==='money-boundaries'));
});

test('baseline suggestions keep user wording separate and preserve complete English clauses in focused references',async t=>{
 const {buildNormBaseline,focusNormMaterial}=await import('../agent-v1/server/requirements/space/hci/norm-baseline.mjs');
 const library=createSpaceKnowledgeMaintenance({dataRoot:temp(t)});
 const sourceDetail=id=>library.sourceDetail(id).existingSource;
 const workbench={capabilities:[{id:'a',name:'Expense reimbursement'},{id:'b',name:'采购审批'}],requirements:[]};
 const b=buildNormBaseline({workbench,sourceDetail});
 assert.deepEqual(b.capabilities.map(c=>c.template.id),['expense_reimbursement','procurement_approval']);
 const focused=focusNormMaterial(b,'Expense reimbursement');
 assert.deepEqual(focused.capabilities,['a']);assert.doesNotMatch(focused.prompt,/\p{Script=Han}/u);
 assert.match(focused.material.text,/expense_reimbursement:decision-rules/);
 assert.ok(focused.material.text.includes(sourceDetail('expense_reimbursement').clauses.find(c=>c.title==='Decision rules').text));
 assert.ok(b.material.text.includes('采购审批'));assert.ok(!b.material.text.includes('可优先按模板默认'));
});

test('the workflow keeps complementary clauses under a two-record budget and preserves business restrictions',async()=>{
 const {createKnowledgeRetriever}=await import('../agent-v1/server/requirements/space/agents/workflow/knowledge.mjs');
 const index=createTemplateRagIndex(),service=createKnowledgeRetriever({templateIndex:index});
 for(const question of ['采购审批后预占物料','Inventory management and procurement approval.']) {
  const actual=service.retrieve({questions:[question],limits:{maxRecords:2}}).provenance.map(p=>p.templateId).sort();
  assert.deepEqual(actual,['inventory_management','procurement_approval']);
 }
 assert.ok(!index.search('无须报销，只做物料预占').some(hit=>hit.templateId==='expense_reimbursement'));
 assert.equal(index.search('取消订单后释放库存')[0]?.templateId,'inventory_management');
});

test('user exclusions stay separate from limits on an operation and from cancellations within a workflow',()=>{
 for(const text of ['教室预约不能重叠','No overlapping shifts for the same person','会议室预约冲突时提示'])assert.ok(ids(text).includes('interval-policy'),text);
 for(const text of ['无须排班','不需要排期','No shifts required','预约说明文案'])assert.ok(!ids(text).includes('interval-policy'),text);
 assert.ok(ids('取消订单后释放库存').includes('reserve-release'));
 assert.ok(!ids('取消预占，只算用量').includes('reserve-release'));
 assert.ok(!ids('无须审批，只记录备注').includes('guarded-transitions'));
});

test('an operation finds a specific usable clause in either language without treating sample data as user decisions',()=>{
 const rag=createTemplateRagIndex();
 for (const [template,key,zh,en,practice] of [
  ['enterprise_workflow_app','booking-intervals','教室预约不能重叠','No overlapping bookings in the same room','interval-policy'],
  ['crud_admin_system','repeated-names','同名的人分别改地址','Names repeat. Change the address of one customer.','record-identity'],
  ['inventory_management','material-reservations','物料按订单预占再领用','Reserve stock before picking materials','reserve-release'],
  ['financial_reporting','weighted-allocations','趟次运费按重量均摊，尾差归第一车','Split shipping charges by weight and distribute the remainder','allocation-total'],
  ['data_model','roster-snapshots','锁定当次出勤名单','Record a roster snapshot for each session','snapshot-membership'],
  ['ui_ux_flow','time-based-annotations','按录音片段标注说话人','Turn audio segments into transcript annotations','anchored-segments'],
  ['data_pipeline','table-reconciliation','两张表按编号对账','Reconcile two tables by identifier','table-reconciliation'],
  ['ui_ux_flow','geometry-and-scale','画一段折线，拉端点时显示实际长度','Measure a polyline using grid coordinates','coordinate-units'],
  ['crud_admin_system','concurrent-edits','两个窗口同时修改同一个单据，别覆盖','Prevent stale updates in two windows','concurrent-edits'],
  ['data_pipeline','row-imports','每天导入 CSV，按旧编号去重，坏行单列','Import spreadsheet rows and report rejected rows'],
 ])for(const q of [zh,en]) {
   const first=rag.search(q,{limit:4})[0];assert.equal(first?.clauseId,`${template}:${key}`,q);
   if(practice)assert.ok(ids(q).includes(practice),q);
   const body=buildRagMaterial([first],q);assert.ok(body.text.includes(first.text));assert.equal(first.excerptHash,sha(first.text));
 }
 assert.ok(!rag.search('No stock reservations, just split costs').some(x=>x.clauseId.endsWith(':material-reservations')));
 assert.ok(!ids('Label the price axis').includes('money-boundaries'));
});

test('context separates charts, drawings, image annotations, timed segments and technical endpoints',t=>{
 const index=createTemplateRagIndex(),library=createSpaceKnowledgeMaintenance({dataRoot:temp(t)});
 for(const q of ['做一个看每月走势的折线图','修改 API 端点','Capture a revenue line chart'])assert.ok(!ids(q).includes('coordinate-units'),q);
 for(const q of ['按月做一个折线图','A sales trend line chart'])assert.equal(index.search(q)[0]?.templateId,'data_dashboard',q);
 for(const q of ['给图片上的瑕疵标注位置','Annotate a scanned picture']) {
   assert.ok(ids(q).includes('anchored-segments'));
   assert.equal(index.search(q)[0]?.clauseId,'ui_ux_flow:image-annotations');
 }
 for(const q of ['只做用量试算，不预占库存','只看排班，无须库存预占'])assert.ok(!index.search(q).some(row=>row.templateId==='inventory_management'));
 for(const [term,id] of [['同名','crud_admin_system'],['折线','ui_ux_flow'],['名单快照','data_model'],['批量导入','data_pipeline'],['录音','ui_ux_flow'],['并发编辑','crud_admin_system']])assert.ok(library.list(term).sources.some(x=>x.id===id),term);
});

test('short everyday requests keep application data apart from engineering logs and pipelines',()=>{
 const index=createTemplateRagIndex();
 for(const [q,id] of [
  ['每天记录室温，想看近几天的变化','data_dashboard:readings-and-increments'],['Record daily meter readings','data_dashboard:readings-and-increments'],
  ['根据人数自动算食材用量','domain_modeling:dependent-quantities'],['Scale ingredient quantities with the batch size','domain_modeling:dependent-quantities'],
  ['同一项会出现两次，想单独调顺序','data_model:ordered-occurrences'],['Reorder a playlist with repeated tracks','data_model:ordered-occurrences'],
  ['会议室预约，时间撞了要提示','enterprise_workflow_app:booking-intervals'],['分段标记播客音频，点击试听','ui_ux_flow:time-based-annotations'],
  ['把点图圈出的地方存下来','ui_ux_flow:image-annotations'],['夜班跨天统计时长','enterprise_workflow_app:booking-intervals'],
  ['快递费按各自重量分，合计要跟账单对上','financial_reporting:weighted-allocations'],['看板，卡片可以点选移动','ui_ux_flow:board-movement'],
 ]) {
  const hits=index.search(q,{limit:4}); assert.equal(hits[0]?.clauseId,id,q);
  assert.ok(!hits.some(r=>['ci_cd','incident_response'].includes(r.templateId)),q);
 }
 for(const q of ['每天记录一个数','登记一下地址','我需要一个记录工具'])assert.ok(!index.search(q).some(r=>['ci_cd','incident_response'].includes(r.templateId)),q);
 assert.ok(!ids('这份是食材说明，先不做用量计算').includes('reserve-release'));
 assert.ok(!ids('展示商品价格走势折线图').includes('coordinate-units'));
});

test('common business operations have a matching counterexample without prescribing a domain or backend',()=>{
 const rag=createTemplateRagIndex();
 for(const [q,key] of [
  ['为每场演出选座，不能重复分配','capacity-and-waiting-lists'],['Enroll from the waitlist when a seat opens','capacity-and-waiting-lists'],
  ['评委独立打分，互相不能看','independent-reviews'],['Independent scoring by two reviewers','independent-reviews'],
  ['报价按数量乘单价，保存每一笔','amounts-and-rounding'],['Quote a unit price times quantity','amounts-and-rounding'],
  ['每批原料分装后还能追到来源','lot-lineage'],['Trace a lot after repacking','lot-lineage'],
  ['修改后保留之前发布的版本','published-revisions'],['Keep the previous published revision readable','published-revisions'],
  ['标签按纸张自动排版，打印几页','print-layout'],['Print a sheet of labels','print-layout'],
  ['用分界线比较两张修订图','visual-comparison'],['Compare before and after images','visual-comparison'],
  ['入场后才允许出场，办完可以退回重开','guarded-workflow'],['Editors review submissions and return drafts to writers','guarded-workflow'],
 ]) assert.ok(rag.search(q,{limit:3}).some(r=>r.clauseId.endsWith(':'+key)),q);
 assert.ok(!ids('仅有库存批次追溯').includes('change-history'));
 assert.ok(!ids('数据看板显示营业额走势图').includes('board-move'));
});

test('the baseline, workflow and first-turn practice agree on the operation and each preserves the original source',async t=>{
 const {buildNormBaseline}=await import('../agent-v1/server/requirements/space/hci/norm-baseline.mjs');
 const library=createSpaceKnowledgeMaintenance({dataRoot:temp(t)}), index=createTemplateRagIndex();
 for(const [q,id,clause] of [['有两份词表，找出同一个词翻译不一致的行','table-reconciliation','data_pipeline:table-reconciliation'],['把视频中不同片段标下来','anchored-segments','ui_ux_flow:time-based-annotations'],['Reserve materials for our order','reserve-release','inventory_management:material-reservations']]){
   const [hit]=index.search(q);assert.equal(hit?.clauseId,clause,q);
   const baseline=buildNormBaseline({workbench:{capabilities:[{id:'op',name:q}]},sourceDetail:key=>library.sourceDetail(key).existingSource});
   assert.equal(baseline.norms[0]?.clauseId,clause,q);
   assert.ok(baseline.material.text.includes(hit.text));
   const pin=practiceEntries(q).find(p=>p.id===`knowledge.practice.${id}`);
   assert.ok(pin,q);const rule=resolvePractice(pin);assert.ok(pin.text.includes(rule.exceptions));assert.ok(!pin.text.includes(rule.check));
 }
});

test('short community, lending, personal goals and ledger requests find reusable guidance without inventing approval',()=>{
 const rag=createTemplateRagIndex();
 for(const [a,b,key] of [['做个网页论坛','Create a message board for a small team','posts-and-replies'],['图书借用管理','Equipment loans and returns','loans-and-returns'],['每日饮水提醒与记录小工具','Water intake reminders','daily-goals-and-reminders'],['家庭记账','Personal expense tracker','personal-ledger']]){
  for(const q of [a,b]) {assert.equal(rag.search(q)[0]?.clauseId.split(':')[1],key,q);assert.ok(!ids(q).includes('guarded-transitions'));}
 }
 assert.ok(!ids('Create a message board for a small team').includes('board-move'));
 assert.ok(!ids('库存预占，不要报销').includes('form-errors'));
 assert.ok(!rag.search('每天只记录，不需要饮水提醒').some(h=>h.clauseId.endsWith(':daily-goals-and-reminders')));
});

test('both directory APIs find operational synonyms and identify the real source clause',async t=>{
 const {createKnowledgeCatalog}=await import('../agent-v1/server/requirements/knowledge/catalog.mjs');
 const dataRoot=temp(t),library=createSpaceKnowledgeMaintenance({dataRoot}),catalog=createKnowledgeCatalog({dataRoot});
 for(const [term,id,suffix] of [['message board','web_application','posts-and-replies'],['做个网页论坛','web_application','posts-and-replies'],['水温按天记录','data_dashboard','readings-and-increments'],['Split shipping charges','financial_reporting','weighted-allocations']]){
   assert.ok(library.list(term).sources.some(s=>s.id===id),term);
   const item=catalog.search(term).sources.find(x=>x.id===id);
   assert.ok(item?.matches.some(c=>c.id===id+':'+suffix),term);
 }
 const editor=createTemplateMaintenance({dataRoot});editor.save('web_application',{version:'9.1.3',title:'Local desktop notes',content:'# Local notes\n\n## Read the local notes\n\nA locally published document only describes how to read the notes. It no longer includes a community example or related discussions. Check the local author, revision identifier and history before using a note for review.'});editor.publish('web_application');
 assert.ok(!library.list('message board').sources.some(s=>s.id==='web_application'));
});

test('English service and release terms work without filling the remaining context with weak single-word matches',async()=>{
 const {createKnowledgeRetriever}=await import('../agent-v1/server/requirements/space/agents/workflow/knowledge.mjs');
 const index=createTemplateRagIndex(),workflow=createKnowledgeRetriever({templateIndex:index});
 for (const [q,id] of [['Show planned downtime and service health','reliability_sre'],['Identify candidates for a controlled rollout','release_plan'],['Measure service availability after maintenance','reliability_sre'],['Plan a staged rollout to staff','release_plan']])assert.equal(index.search(q)[0]?.templateId,id,q);
 for(const [q,id] of [['Daily water intake reminders','data_dashboard'],['Measure a polyline using grid coordinates','ui_ux_flow'],['Two operators make concurrent edits','crud_admin_system']]){
  const names=workflow.retrieve({questions:[q],limits:{maxRecords:4}}).provenance.map(x=>x.templateId);
  assert.deepEqual([...new Set(names)],[id]);
 }
});

test('simple desktop interactions retrieve their own constraints without making them mandatory for similar words',()=>{
 const index=createTemplateRagIndex();
 for(const [key,a,b,negative] of [
  ['attendance-by-date','点名册，按每节课出勤打勾','Mark attendance for each session','导出通讯录'],
  ['reveal-and-reset','做个错题卡，点开看答案','Flashcards with an answer on the back','在看板上移动卡片'],
  ['local-media-preview','管理音频，拖入文件能试听','Preview a local audio file','按录音片段标注说话人'],
  ['source-and-preview','写 Markdown，右侧同步预览','Live preview for Markdown notes','预览订单状态'],
  ['recursive-relationships','组织架构树，可以展开多级','Show a family tree with three generations','接口层级权限'],
  ['decimal-measures','跑步距离记到小数点后两位','Log distances in kilometres','单价保留小数点后两位'],
 ]){
  for(const q of [a,b])assert.ok(index.search(q,{limit:3}).some(r=>r.clauseId.endsWith(':'+key)),q);
  assert.ok(!index.search(negative,{limit:3}).some(r=>r.clauseId.endsWith(':'+key)),negative);
 }
});
