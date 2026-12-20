import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {createTemplateStore,generateTemplateCatalog,validateTemplateRegistry} from '../../../code/agent-v1/server/dsl/template-store.mjs';
import {assessTemplateManifest} from '../../../code/agent-v1/server/requirements/template-manifest.mjs';
import {readRequiredInputs} from '../../../code/agent-v1/server/requirements/templates.mjs';
import {parseClauses} from '../../../code/agent-v1/server/requirements/knowledge/catalog.mjs';
import {templateAliases} from '../../../code/agent-v1/server/requirements/knowledge/template-aliases.mjs';
import {createProjectKnowledgeStore,verifyProjectKnowledgeSnapshot} from '../../../code/agent-v1/server/knowledge/project-knowledge.mjs';
import {practiceImpact} from '../../../code/agent-v1/scripts/practice-impact.mjs';
const here=import.meta.dirname, root=path.resolve(here,'../../..'), current=path.join(root,'code');
const old=path.resolve(process.argv[2]??path.join(root,'tmp/english-library/baseline'),'code');
const json=file=>JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/u,''));
const sha=data=>createHash('sha256').update(data).digest('hex');
const tally=values=>Object.fromEntries([...new Set(values)].sort().map(v=>[v,values.filter(x=>v===x).length]));
const archive=json(path.join(here,'baseline.json'));
for(const [name,digest] of Object.entries(archive.shared))assert.equal(sha(fs.readFileSync(path.join(old,'..',name))),digest);
const verifyEnglish=text=>assert.doesNotMatch(text,/\p{Script=Han}/u);
const store=createTemplateStore(),registry=store.readRegistry(),prefix='software_engineering_templates';
const stable=json(path.join(old,prefix,'registry.json'));
assert.deepEqual(validateTemplateRegistry(registry,{root:store.root}),[]);
assert.deepEqual(generateTemplateCatalog(registry),json(path.join(store.root,'catalog.json')));
for(const field of ['releases','checkers','legacyCore'])assert.deepEqual(registry[field],stable[field]);
for(const release of registry.releases)assert.deepEqual(store.resolve(release).diagnostics,[]);
for(const f of ['1.0.0.json','1.1.0.json','1.2.0.json','review.mjs'])assert.deepEqual(fs.readFileSync(path.join(old,prefix,'practices',f)),fs.readFileSync(path.join(store.root,'practices',f)));
const checks=[],examples=new Set();let fieldLists=0;
for(const row of [...registry.templates,...registry.documentationAssets]) {
 const bytes=fs.readFileSync(path.join(store.root,row.path)),text=bytes.toString('utf8');
 const prior=fs.readFileSync(path.join(old,prefix,row.path));
 verifyEnglish(text);assert.equal(sha(bytes),row.sourceHash);
 if(row.kind!=='template')continue;
 const fields=readRequiredInputs(bytes);assert.deepEqual(fields,readRequiredInputs(prior));if(fields.length)fieldLists++;
 const clauses=parseClauses(row.id,text);const seen=new Set(clauses.map(c=>c.id));assert.equal(clauses.length,seen.size);
 for(const name of ['decision-rules','worked-example','boundary-check','change-review','delivery-evidence']) assert.ok(seen.has(`${row.id}:${name}`));
 for (const c of clauses)assert.equal(sha(c.text),c.hash);
 examples.add(clauses.find(c=>c.title==='Worked example').text);
 checks.push({id:row.id,originalHash:sha(prior),hash:row.sourceHash,inputFields:fields.length,clauses:clauses.length,extra:clauses.slice(8).map(c=>c.id)});
}
assert.equal(examples.size,59);
const manifest=assessTemplateManifest();assert.equal(manifest.current.templatesCurrent,true);assert.deepEqual(manifest.diagnostics,[]);
const snapshot=createProjectKnowledgeStore().snapshot('galaxy-phone-inspection');assert.ok(verifyProjectKnowledgeSnapshot(snapshot).ok);
const records=[...snapshot.metadata.decisions,...snapshot.metadata.contextStatements];
for(const record of records){verifyEnglish(record.interpretation);assert.ok(record.interpretation?.trim()&&record.original?.trim())}
const impact=practiceImpact(path.join(current,'data/studio-cross-showcase')).projects;
const pins=impact.flatMap(p=>p.pins??[]);
const planFile=path.join(root,'proposal/plans/2026-12-15-aisep-cases.json');const plan=json(planFile);
const cases=[...plan.historical,...plan.public].map(({id,firstMessage})=>({id,text:firstMessage}));
const diagnostics=[
 ['论坛留言板','web_application'],['Daily water intake reminders','data_dashboard'],['工具借用和归还','inventory_management'],['个人记账','financial_reporting'],
 ['排班预约时段需要校验','enterprise_workflow_app'],['Two order lines reserve stock before issue','inventory_management'],['按参加人数分摊费用','financial_reporting'],
 ['Assign two independent reviews','security_review'],['按照片标注瑕疵','ui_ux_flow'],['Two operators make concurrent edits','crud_admin_system'],
 ['按旧表编号核对两张表','data_pipeline'],['Keep roster snapshots for past lessons','data_model'],['报价单按单价和件数计算','domain_modeling'],['报销审批有金额门槛','expense_reimbursement'],
 ['设置合同版本和签署审批','contract_review'],['Show planned downtime and service health','reliability_sre'],['更换工单处理人','ticket_service_desk'],['Measure a polyline using grid coordinates','ui_ux_flow'],
 ['旧系统切换后验证数据迁移','legacy_migration'],['Review an API design for pagination','api_design'],['印制标签并核对打印排版','ui_ux_flow'],['Identify candidates for a controlled rollout','release_plan'],
 ['识别同名顾客后改地址','crud_admin_system'],['审批拒绝不改变订单，仓库再做库存预占','inventory_management']
];
const negations=[['不需要排班，只做单人记录','interval-policy'],['无需库存预占，只做计算','reserve-release'],['不要分摊，只显示金额','allocation-total'],['一个销售折线图','coordinate-units'],['修改 API 端点','coordinate-units'],['只显示数据看板','board-move'],['Create a community message board','board-move'],['Without stock reservations, split costs only','reserve-release'],['记录水温，别用货币','money-boundaries'],['无需审批','guarded-transitions'],['库存批次追溯','change-history'],['只保存录音文件名','anchored-segments']];
async function measure(dir) {
 const load=name=>import(pathToFileURL(path.join(dir,'agent-v1/server',name)).href);
 const {createTemplateRagIndex}=await load('requirements/space/hci/rag.mjs');
 const {practiceEntries,currentPractices}=await load('knowledge/practices.mjs');
 const {createKnowledgeRetriever}=await load('requirements/space/agents/workflow/knowledge.mjs');
 const index=createTemplateRagIndex(),workflow=createKnowledgeRetriever({templateIndex:index});
 const practiceIds=q=>practiceEntries(q).map(p=>p.id.split('.').at(-1));
 const titles=registry.templates.flatMap(t=>[t.title,templateAliases(t.id).split(' ')[0]].map(q=>({q,expected:t.id,first:index.search(q,{limit:1})[0]?.templateId??null})));
 const attempts=diagnostics.map(([q,expected])=>{
  const result=index.search(q,{limit:4});const sent=workflow.retrieve({questions:[q],limits:{maxRecords:4}});
  return {q,expected,top:result.map(h=>h.clauseId),workflow:sent.provenance.map(p=>p.clauseId),matched:result.some(h=>h.templateId===expected),first:result[0]?.templateId===expected,inPacket:sent.provenance.some(p=>p.templateId===expected)};
 });
 const controls=negations.map(([q,excluded])=>({q,excluded,matched:practiceIds(q).includes(excluded)}));
 const examples=cases.map(({id,text})=>{
  const records=practiceEntries(text),top=index.search(text,{limit:4});
  return {id,firstMessageHash:sha(text),practices:practiceIds(text),characters:records.reduce((n,p)=>n+p.text.length,0),clauses:top.map(p=>p.clauseId)};
 });
 const summary={practices:currentPractices.length,edition:currentPractices[0].version,documents:index.documentCount,titlesAt1:titles.filter(t=>t.first===t.expected).length,titleQueries:titles.length,targetAt1:attempts.filter(t=>t.first).length,targetAt4:attempts.filter(t=>t.matched).length,workflowAt4:attempts.filter(t=>t.inPacket).length,targetQueries:attempts.length,falseActivations:controls.filter(t=>t.matched).length,negativeControls:controls.length,publicRequests:examples.length,withPractice:examples.filter(e=>e.practices.length).length,withTemplateHit:examples.filter(e=>e.clauses.length).length,withoutTemplateHit:examples.filter(e=>!e.clauses.length).map(e=>e.id),practiceCharacters:examples.reduce((n,e)=>n+e.characters,0),publicFirstHitsInCIorIncidents:examples.filter(e=>/^(ci_cd|incident_response):/.test(e.clauses[0]??'')).map(e=>e.id)};
 return {summary,attempts,controls,examples,titles};
}
const baseline=await measure(old), now=await measure(current);
const audit={registry:{templates:checks.length,documentation:registry.documentationAssets.length,examples:examples.size,fieldLists,changed:checks.filter(c=>c.hash!==c.originalHash).length,clauses:checks.reduce((n,c)=>n+c.clauses,0),immutableReleases:registry.releases.length,adapters:manifest.registry.executableCurrentAdapterIds,projections:manifest.registry.reviewProjectionIds,manual:manifest.registry.unsupportedManual.length,mapping:manifest.verification.mapping,external:manifest.verification.externalBusinessVerification},projectBackground:{version:snapshot.version,status:snapshot.metadata.status,documents:snapshot.documents.length,sources:snapshot.sources.length,originals:records.length,originalsWithChinese:records.filter(r=>/\p{Script=Han}/u.test(r.original)).length,interpretations:records.length,unresolved:snapshot.metadata.unresolved.length},showcase:{projects:impact.length,status:tally(impact.map(p=>p.status)),practicePins:pins.length,versions:tally(pins.map(p=>p.version)),unresolved:pins.filter(p=>p.fields.includes('unresolved')).length},firstMessagesSHA256:sha(fs.readFileSync(planFile)),baseline:baseline.summary,now:now.summary};
for(const [file,report] of Object.entries({'audit.json':audit,'paired.json':{baseline,now},'sources.json':checks}))fs.writeFileSync(path.join(here,file),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(audit,null,2));console.log('target misses',now.attempts.filter(r=>!r.inPacket).map(r=>r.q));
