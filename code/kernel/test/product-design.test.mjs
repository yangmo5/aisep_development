import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';
import { generateContract, generateUi } from '../gen/pipeline.mjs';
import { contractPrompt } from '../gen/prompts.mjs';
import { thinPrompt } from '../gen/thin-prompt.mjs';
import { compileDraft, editableDraft } from '../gen/thin.mjs';
import { displayLabels } from '../gen/labels.mjs';
import { productDesign } from '../gen/design.mjs';
import { version } from '../gen/change.mjs';
import { runLadder } from '../ladder/run.mjs';
import { simulation } from './ladder-simulation.mjs';
import { createKernelTrial } from '../../agent-v1/server/core/kernel-trial.mjs';
import { tempFile } from './database.mjs';
import { example, alice, bob } from './example.mjs';

const design={goal:'跟踪个人领用数量',tasks:[{role:'member',task:'登记数量，核对余量',commands:['create','change'],queries:['own']}],
  flow:[{role:'member',step:'登记用量',command:'create'},{role:'member',step:'查看自己的记录',query:'own'}],
  layout:'左侧录入，右侧查看记录',visual:'紧凑表格，突出余量'};
const labels={roles:{member:'使用者'},commands:{create:'登记'}};
function source(){
  const contract=example();
  contract.scenarios=[{id:'add',sources:['request'],steps:[{actor:alice,command:'create',input:{qty:4},expect:{status:'ok',id:1}}]}];
  return contract;
}
const independent={scenarios:[{id:'check',sources:['s1'],steps:[
  {actor:alice,command:'create',input:{qty:3},expect:{status:'ok',id:1}},
  {actor:bob,query:'own',expect:{status:'ok',rows:[]}},
]}]};
const html='<html><body>Sample</body></html>';
const inspect=async()=>({controls:[]});
for(const authoring of ['rdl','thin']) test(`${authoring} design stays outside the executable contract and blind request and reaches the UI without extra calls`,async t=>{
  const contract=source(),dir=dirname(tempFile(t)),calls=[];
  const ask=async(stage,prompt,data)=>{
    calls.push({stage,data});
    if(stage==='ui')return html;
    if(stage==='expectation')return JSON.stringify(independent);
    return JSON.stringify({...(authoring==='rdl'?{contract}:editableDraft({contract})),labels,design});
  };
  const result=await generateContract({dir,authoring,text:contract.sources[0].text,ask});
  assert.deepEqual(result.design,design);
  assert.equal(result.verification.aligned,true);
  assert.equal(Object.hasOwn(result.contract,'design'),false);
  assert.doesNotMatch(JSON.stringify(calls[1].data),/个人领用|紧凑表格|"labels"|"design"/);
  await generateUi({dir,ask,inspect,...result});
  assert.deepEqual(calls.at(-1).data.design,design);
  assert.deepEqual(calls.map(x=>x.stage),['contract','expectation','ui']);
  assert.deepEqual(JSON.parse(readFileSync(join(dir,'design.json'))),design);
});
test('examples and invalid links use one display-only validator with no inferred permissions',()=>{
  const contract=source();
  assert.deepEqual(productDesign(contract,design),design);
  for(const invalid of [null,{}, {...design,tasks:[{...design.tasks[0],role:'viewer'}]},
    {...design,tasks:[{...design.tasks[0],commands:['own']}]},{...design,tasks:[{...design.tasks[0],queries:['missing']}]},
    {...design,flow:[{role:'viewer',step:'读',query:'own'}]}, {...design,flow:[{...design.flow[0],query:'own'}]},
    {...design,goal:'<b>markup</b>'},{...design,layout:'x'.repeat(500)}, {...design,flow:[]}]) {
    assert.equal(productDesign(contract,invalid),undefined);
  }
  assert.deepEqual(productDesign(contract,{...design,verified:true,html:'unused'}),design);
  const draft=JSON.parse(thinPrompt.split('\n').find(s=>s.startsWith('{') && s.includes('"design"')));
  const compiled=compileDraft(draft,{text:'录入后查看记录'});
  assert.ok(draft.design);assert.deepEqual(productDesign(compiled.contract,draft.design),draft.design);
  for(const prompt of [contractPrompt,thinPrompt])assert.match(prompt,/design.*tasks.*flow.*layout.*visual/);
  for(const prompt of [contractPrompt,thinPrompt])assert.match(prompt,/动作短句必须和本版实际命令语义一致/u);
});
test('Studio persists the right design through discard, re-preview, adoption, appearance edits and reopening',async t=>{
  const root=dirname(tempFile(t)),v1=source(),v2=source(),calls=[];
  const next={...design,goal:'跟踪数额和新增记录'};
  v2.sources.push({id:'next',text:'允许填写备注。'});
  v2.commands[0].input.push({id:'memo',type:'text'});
  const replies=[{contract:v1,design,labels},html,{contract:v2,design:next},html,{feedback:'appearance'},'<html><body>New</body></html>'];
  const open=()=>createKernelTrial(root,{inspect,modelClient:{async chat(turns){
    const data=JSON.parse(turns.at(-1).content);calls.push(data);
    const response=data.sources ? independent:replies.shift();
    return {content:typeof response==='string'?response:JSON.stringify(response),usage:{total_tokens:10}};
  }}});
  let app=open(); t.after(()=>app.close());
  const view=()=>app.view().kernel;
  const act=method=>app.action({method,session:view().session});
  await app.submit({requestId:'one',text:v1.sources[0].text});
  assert.deepEqual(view().current.design,design);
  await app.submit({requestId:'two',text:v2.sources[1].text});
  assert.deepEqual(calls[3].previous.design,design);
  assert.deepEqual(view().preview.design,next);assert.deepEqual(view().current.design,design);
  assert.deepEqual(calls[5].design,next);
  act('discard');app.close();app=open();assert.deepEqual(view().current.design,design);
  act('preview');assert.deepEqual(view().preview.design,next);act('adopt');app.close();app=open();
  assert.deepEqual(view().history[0].design,design);assert.deepEqual(view().current.design,next);
  const hash=view().working.hash;
  await app.submit({requestId:'repaint',text:'调大字号。'});
  assert.deepEqual(calls.at(-1).design,next);act('adopt');app.close();app=open();
  assert.equal(view().working.hash,hash);assert.equal(view().current.number,2);
  assert.deepEqual(view().current.design,next);assert.equal(calls.length,8);
});


test('a missing or invalid new brief cannot copy previous promises, trigger retries or reach UI generation',async t=>{
  for (const proposed of [undefined,{...design,flow:[{role:'viewer',command:'create',step:'不能授予此人权限'}]}]) {
    const dir=dirname(tempFile(t)),contract=source(),calls=[];
    const previous={contract:source(),design,labels};
    const text='只允许本人调整。';
    contract.sources.push({id:'new',text});
    const ask=async(stage,prompt,data)=>{
      calls.push({stage,data});
      if (stage==='ui') return html;
      return JSON.stringify(stage==='contract'?{contract,design:proposed}:independent);
    };
    const next=await generateContract({ask,text,previous,dir});
    assert.equal(next.design,undefined);
    assert.deepEqual(next.contract,contract);
    assert.deepEqual(previous.design,design);
    await generateUi({ask,inspect,dir,...next,design:proposed});
    assert.equal(Object.hasOwn(calls.at(-1).data,'design'),false);
    assert.deepEqual(calls.map(r=>r.stage),['contract','expectation','ui']);
  }
});

test('the simulated ladder uses each brief for its own UI and keeps it on adoption even when HTML is reused',async t=>{
  const out=join(dirname(tempFile(t)),'simulation'),briefs=new Map();
  const client=simulation((value,stage,level)=>{
    if(stage!=='contract' || !value.commands) return value;
    const command=value.commands[0],role=command.roles[0];
    const brief={...design,goal:`本次目标 ${level}`,tasks:[{role,task:'办理登记',commands:[command.id],queries:[]}],
      flow:[{role,command:command.id,step:'提交登记'}]};
    briefs.set(level,brief);
    return {contract:value,design:brief};
  });
  const result=await runLadder({out,to:'L3',client,inspect:async()=>({controls:['提交']}),smoke:async()=>({passed:true,simulated:true})});
  assert.equal(result.highest,'L3',JSON.stringify(result.levels.at(-1)));
  assert.equal(briefs.size,4);
  for(const {stage,level,data} of client.calls){
    if(stage==='ui')assert.deepEqual(data.design,briefs.get(level));
    if(stage==='expectation' || stage==='binding')assert.doesNotMatch(JSON.stringify(data),/本次目标|办理登记/);
  }
  assert.deepEqual(client.calls.find(c=>c.level==='L3').data.previous.design,briefs.get('L2'));
  assert.equal(result.levels[3].uiAttempts,0);
  const db=join(out,'L3','checks.sqlite');
  assert.deepEqual(version(db,1).design,briefs.get('L2'));
  assert.deepEqual(version(db,2).design,briefs.get('L3'));
  assert.equal(result.usage.product.calls,12);
  assert.equal(result.usage.binding.calls,4);
});

test('a recovered preview with an obsolete query reference drops its brief before display and adoption',async t=>{
  const root=dirname(tempFile(t)),original=source(),changed=source();
  changed.sources.push({id:'next',text:'每次登记最多九件。'});
  changed.commands[0].guard=['lte',['input','qty'],9];
  const replies=[{contract:original,design},html,{contract:changed,design}];
  const open=()=>createKernelTrial(root,{inspect,modelClient:{async chat(turns){
    const data=JSON.parse(turns.at(-1).content);
    const value=data.sources ? independent : replies.shift();
    assert.ok(value,'an obsolete display field must not add calls');
    return {content:typeof value==='string'?value:JSON.stringify(value),usage:{total_tokens:10}};
  }}});
  let trial=open(); t.after(()=>trial.close());
  const view=()=>trial.view().kernel;
  const action=method=>trial.action({method,session:view().session});
  await trial.submit({requestId:'first',text:original.sources[0].text});
  await trial.submit({requestId:'change',text:changed.sources[1].text});
  action('discard');trial.close();
  const path=join(root,'kernel','conversation.json');
  const stored=JSON.parse(readFileSync(path));
  stored.candidate.spec.design.flow[1].query='retired';
  writeFileSync(path,JSON.stringify(stored));
  trial=open();action('preview');
  assert.equal(view().preview.design,undefined);
  assert.deepEqual(view().current.design,design);
  action('adopt');
  assert.equal(view().current.design,undefined);
  assert.deepEqual(view().history[0].design,design);
  assert.equal(replies.length,0);
});

test('a flat display dictionary maps only unique public identifiers, preserving explicit names and rejecting collisions',()=>{
  const contract=source();
  const flat={member:'成员',item:'条目','item.qty':'数量',create:'新增','change.delta':'变更量',own:'个人明细',unknown:'未声明',change:'<b>修改</b>'};
  const displayed=displayLabels(contract,flat);
  assert.deepEqual(displayed,{roles:{member:'成员'},entities:{item:'条目'},fields:{'item.qty':'数量'},commands:{create:'新增'},inputs:{'change.delta':'变更量'},queries:{own:'个人明细'}});
  assert.equal(displayLabels(contract,{...flat,commands:{create:'新建'}}).commands.create,'新建');
  contract.roles.push('create');
  assert.equal(displayLabels(contract,{create:'不可归属'}),undefined);
  assert.deepEqual(displayLabels(contract,{commands:{create:'新建'},create:'不可归属'}),{commands:{create:'新建'}});
  assert.equal(displayLabels(contract,[flat]),undefined);
});
