import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createTempDir,removeTempDir} from '../agent-v1/tests/helpers.mjs';
import {Store} from '../agent-v1/server/store.mjs';
import {OpenAIChatClient} from '../agent-v1/server/model.mjs';
import {createPractice} from '../experiments/record-workflow/fixture.mjs';
import {readPrototypeTrial,updatePrototypeTrial} from '../agent-v1/server/requirements/space/hci/prototype-trials.mjs';
import {practiceEntries,resolvePractice,practiceContext,probeStockRetry,retryPolicy,currentPractices} from '../agent-v1/server/knowledge/practices.mjs';
import {installedPractices} from '../agent-v1/server/requirements/space/hci/installed-practices.mjs';
import {createProjectKnowledgeStore} from '../agent-v1/server/knowledge/project-knowledge.mjs';
import {createSpaceKnowledgeMaintenance} from '../agent-v1/server/requirements/space/knowledge-maintenance.mjs';
import {createTemplateMaintenance,readPublishedTemplateOverlay} from '../agent-v1/server/template-maintenance.mjs';
import {createTemplateRagIndex} from '../agent-v1/server/requirements/space/hci/rag.mjs';
import {bindKnowledgeSelectionMaterials,verifiedKnowledgeMaterial} from '../agent-v1/server/requirements/space/hci/knowledge-selection-material.mjs';
import {bundleSourceCandidates,buildConversationSourceBundle,writeSourceBundle} from '../agent-v1/server/requirements/space/hci/conversation-sources.mjs';
import {prepareWorkflowKnowledgeInput} from '../agent-v1/server/requirements/space/agents/workflow/knowledge.mjs';
import {buildWorkflowKnowledgeContext} from '../agent-v1/server/requirements/space/agents/workflow/packets.mjs';
import {canStartCollection} from '../agent-v1/server/core/collection-intake.mjs';
import {normalizeCollection,compileCollection} from '../agent-v1/server/core/collection-draft.mjs';

function temporary(t){const dataRoot=createTempDir('aisep-practice-');t.after(()=>removeTempDir(dataRoot));return dataRoot;}

test('Flash sends the high default to the provider, preserving explicit choices',async()=>{
  const sent=[];
  const client=new OpenAIChatClient({apiKey:'stub',model:'deepseek-flash',fetchImpl:async(url,options)=>{
    sent.push(JSON.parse(options.body));return Response.json({choices:[{message:{content:'ok'},finish_reason:'stop'}]});
  }});
  for(const effort of [undefined,'low','off'])await client.chat([{role:'user',content:'Test'}],[],{reasoningEffort:effort});
  assert.deepEqual(sent.map(s=>s.reasoning_effort),['high','low',undefined]);
  assert.equal(sent[2].thinking.type,'disabled');
});

test('A project chooses the actual defaults once, with no authority for arbitrary search hits or modified advice',t=>{
  const root=temporary(t),text='做一个待办看板，不需要库存管理';
  const knowledge=practiceEntries(text);
  assert.deepEqual(knowledge.map(p=>resolvePractice(p).id),['form-errors','board-move']);
  assert.equal(resolvePractice({...knowledge[0],text:'delete required'}),null);
  assert.deepEqual(practiceEntries('仅展示静态图片，不涉及调拨过账'),[]);
  const input=prepareWorkflowKnowledgeInput({suppliedEntries:[...knowledge,{id:'other',text:'Introduce a fee.'}]});
  const result=buildWorkflowKnowledgeContext(practiceContext(input,{records:[],provenance:[]}));
  assert.deepEqual(result.records.map(r=>r.id),knowledge.map(r=>r.id));
  assert.ok(result.provenance.every(p=>p.selected&&!p.adopted));
  for(const enabled of [true,false]){
    const bundle=buildConversationSourceBundle({projectId:'demo',requestId:'test',userMessages:[{id:'source.user.1',text}],knowledge:enabled?knowledge:[]});
    writeSourceBundle(root,bundle);
    const space={events:[{kind:'space_draft_installed',sourceBundleHash:bundle.hash}],sources:[{kind:'user_stated',text:'调拨过账'}]};
    assert.deepEqual(installedPractices(root,space,{legacy:true}).map(p=>p.hash),enabled?knowledge.map(p=>p.hash):[]);
  }
});

test('User preferences win over the model, without enabling a single-owner shortcut for conditional permissions',()=>{
  const plan={title:'Tasks',record:'Task',fields:[{label:'Name',kind:'text'}],states:['Open','Closed'],edit:false,remove:true};
  for(const text of ['待办看板，允许编辑，禁止删除，不要拖动','看板，允许编辑，不允许删除，不用拖动，点选状态即可。','Task board. Allow editing, no deletion or dragging.']) {
    assert.ok(canStartCollection({quickPrototype:true,text}));
    const result=normalizeCollection(plan,text);
    assert.deepEqual([result.edit,result.remove,result.drag],[true,false,false]);
    assert.deepEqual(compileCollection(text,result).actions.map(a=>a.id),['action.collection.add','action.collection.stage','action.collection.edit']);
  }
  for(const text of ['做个清单，普通成员不允许删除','待办看板，已完成不得删除','Task board. Guests cannot delete.','清单，允许删除，禁止删除'])assert.equal(canStartCollection({quickPrototype:true,text}),false);
});

test('One successful stock posting runs one isolated replay without changing the second role, history, revision or balances',t=>{
  const store=new Store({dataRoot:temporary(t)}),dir=store.projectDir(createPractice(store));
  let state=readPrototypeTrial(dir,{});
  function send(payload){state=updatePrototypeTrial(dir,{}, {requestId:`op-${state.revision}`,expectedRevision:state.revision,version:state.version,working:state.working,...payload});}
  function perform(n,values){const cmd=state.commands[n];send({kind:'command',roleId:state.roleId,actionId:cmd.id,input:Object.fromEntries(cmd.inputs.map(({id},i)=>[id,values[i]]))});}
  perform(1,['TR-99','A','B','SKU-01',99]);assert.equal(state.last.practiceCheck,undefined);
  perform(3,['TR-99','shipped']);
  assert.equal(state.revision,2);assert.equal(state.history.length,2);
  assert.equal(state.last.status,'allowed');
  const check=state.last.practiceCheck;
  assert.deepEqual([check.expected,check.status,check.unchanged,check.passed],['reject','denied',true,true]);
  assert.deepEqual(state.recordBoard.related[0].rows.map(r=>r.availableBalance),[201,99]);
  assert.deepEqual(readPrototypeTrial(dir,{}).practices[0].retry,check);
  send({kind:'role',roleId:state.roles[1].id});assert.equal(state.practices[0].retry,undefined);
});

test('The same retry can require refusal, an original response or an independent transaction',()=>{
  const practice=currentPractices.find(p=>p.id==='stock-retry');
  const action={id:'action.receive',name:'收货',effects:[{fieldId:'field.inventory'}],inputFields:[{id:'receiptId',name:'回执号'}]};
  const first={status:'allowed',state:{stock:1},before:{stock:0},result:{receipt:'A'}};
  const run=(text,execute)=>probeStockRetry({practice,action,sources:[{kind:'user_stated',text}],input:{receiptId:'A'},first,execute});
  const text='收货去重键由组织和收货回执号组成，重复回执返回原结果。';
  assert.equal(run(text,state=>({...first,state,before:state})).passed,true);
  assert.equal(run(text,state=>({...first,state,result:{receipt:'B'}})).passed,false);
  assert.equal(run(text,state=>({status:'denied',state})).passed,false);
  assert.equal(run('重复收货必须拒绝',state=>({status:'denied',state})).passed,true);
  assert.equal(run('收货入库',state=>{state.stock++;return {...first,state};}).passed,false);
  assert.equal(first.state.stock,1);
  assert.equal(run('允许重复收货',()=>{throw Error('unexpected replay');}).status,'excluded');
  assert.equal(retryPolicy([{kind:'knowledge',text},{kind:'feedback',text:'重复过账必须拒绝'}],'receipt'),'unchanged');
});

test('A missing PDF affects that source alone. A verified clause cannot be substituted or promoted to user input',async t=>{
  const root=temporary(t);fs.cpSync(new URL('../project_knowledge/',import.meta.url),path.join(root,'project_knowledge'),{recursive:true});
  const library=createSpaceKnowledgeMaintenance({dataRoot:root,projectKnowledgeStore:createProjectKnowledgeStore({root})});
  const result=library.list();assert.equal(result.totalSources,59);assert.deepEqual(result.unavailable[0].missing,['ecoatm','ctia']);
  assert.throws(()=>library.sourceDetail(result.unavailable[0].id),{code:'KNOWLEDGE_SOURCE_UNAVAILABLE'});
  const [hit]=createTemplateRagIndex().search('库存对账与批次追溯');
  const knowledgeSelection={schema:'aisep-template-selection/1',sourceId:hit.templateId,snapshot:{id:hit.templateId,version:hit.templateVersion,hash:hit.sourceHash},excerptIds:[hit.clauseId]};
  const material={name:'reference.md',text:hit.text,knowledgeSelection};
  const check=m=>bindKnowledgeSelectionMaterials([m],{sourceDetail:library.sourceDetail});
  const bound=(await check({...material,id:'source.material.1'}))[0];
  assert.ok(verifiedKnowledgeMaterial(bound));
  assert.equal(bundleSourceCandidates({userMaterials:[bound]})[0].kind,'knowledge');
  await assert.rejects(check({...material,text:hit.text+'!'}),{code:'CONVERSATION_KNOWLEDGE_CHANGED'});
  await assert.rejects(check({...material,knowledgeSelection:{...knowledgeSelection,snapshot:{...knowledgeSelection.snapshot,version:'former'}}}),{code:'CONVERSATION_KNOWLEDGE_STALE'});
});

test('Template publication preserves a version on retry, requires a new version on edit and retains its history',t=>{
  const dataRoot=temporary(t),editor=createTemplateMaintenance({dataRoot}),id='inventory_management';
  const {title,content}=editor.detail(id);
  editor.save(id,{title,content,version:'1.0.0'});
  const original=editor.publish(id);
  assert.deepEqual(editor.publish(id).history,original.history);
  editor.save(id,{title,content:content+'\nChanged',version:'1.0.0'});
  assert.throws(()=>editor.publish(id),/新版本号/u);
  assert.equal(readPublishedTemplateOverlay(dataRoot,id).content,content);
  editor.save(id,{title,content:content+'\nChanged',version:'1.0.1'});editor.publish(id);
  assert.equal(editor.restore(id,'1.0.0').version,'1.0.2');
  assert.equal(editor.detail(id).content,content);
});

test('business practices match only relevant workflows, keep old project pins and have checked sources',()=>{
  const ids=text=>practiceEntries(text).map(entry=>resolvePractice(entry).id);
  assert.ok(ids('主管审批付款，金额满1000元').includes('money-boundaries'));
  assert.ok(ids('主管审批付款，金额满1000元').includes('guarded-transitions'));
  assert.ok(ids('同一组织收货，待检不改变库存').includes('stock-consistency'));
  assert.ok(ids('管理员借出才扣可用数量，归还时加回库存').includes('stock-consistency'));
  assert.ok(ids('Approval threshold for CNY amounts').includes('change-history'));
  for(const s of ['普通待办清单','看板，不需要库存','无需审批','不涉及金额和付款','task list without approval']){
    assert.ok(ids(s).every(id=>['form-errors','board-move'].includes(id)),s);
  }
  const old=JSON.parse(fs.readFileSync(new URL('../software_engineering_templates/practices/1.0.0.json',import.meta.url),'utf8'))[0];
  const historic=resolvePractice({id:'knowledge.practice.'+old.id,version:old.version,text:'仅补全用户未指定的部分。'+old.guidance[0]});
  assert.equal(historic.version,'1.0.0');assert.notEqual(currentPractices[0].version,historic.version);
  for(const p of currentPractices)assert.ok(p.sources.length && p.sources.every(s=>s.url.startsWith('https://')));
});
