import test from 'node:test';
import assert from 'node:assert/strict';
import { dirname } from 'node:path';
import { generateContract, generateUi } from '../gen/pipeline.mjs';
import { startTrial, version, previewChange } from '../gen/change.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { example, alice, now } from './example.mjs';
import { tempFile } from './database.mjs';

const labels = {
  roles:{member:'车主',viewer:'访客'}, entities:{item:'入场记录'},commands:{create:'登记入场',change:'补录'},queries:{own:'我的入场记录'},
  fields:{'item.qty':'时长','item.active':'尚未离场'},inputs:{'create.qty':'时长','change.delta':'延长分钟数'},
  values:{'item.channel.walkin':'现场'},
};
function request(t) {
  const dir=dirname(tempFile(t)),contract=example();
  contract.entities[0].fields.push({id:'channel',type:'enum',values:['walkin','web'],default:'walkin'});
  contract.commands[0].modifies.push('item.channel');
  contract.scenarios=[{id:'one',sources:['request'],steps:[{actor:alice,command:'create',input:{qty:1},expect:{status:'ok',id:1}}]}];
  const text=contract.sources[0].text;
  const asks=[];
  const ask=async (stage,_prompt,data)=>{
    asks.push({stage,data});
    if(stage==='contract')return JSON.stringify({contract,labels:{...labels,
      roles:{...labels.roles,unknown:'幽灵'},fields:{...labels.fields,'wrong.qty':'错列'},
      values:{...labels.values,'item.channel.hidden':'不存在','item.channel.web':'界面\n说明'},verified:true}});
    if(stage==='ui')return '<html><body>Sample</body></html>';
    return JSON.stringify({scenarios:[{id:'direct',sources:['s1'],steps:[
      {actor:alice,command:'create',input:{qty:4},expect:{status:'ok',id:1}},
      {actor:{...alice,id:'b'},query:'own',expect:{status:'ok',rows:[]}},
    ]}]});
  };
  return {dir,contract,ask,asks,text};
}

test('display labels are tied to known ids and reach the UI, never the contract or blind probes',async t=>{
  const input=request(t);
  const result=await generateContract(input);
  assert.equal(result.verification.aligned,true);
  assert.deepEqual(result.labels,labels);
  assert.deepEqual(result.contract,input.contract);
  assert.doesNotMatch(JSON.stringify(input.asks.find(r=>r.stage==='expectation')),/车主|入场|错列|不存在/);
  await generateUi({...input,labels:result.labels,inspect:async()=>({controls:[]})});
  assert.deepEqual(input.asks.at(-1).data.labels,labels);
  assert.equal(input.asks.length,3);
});

test('a sparse presentation edit survives preview and reload, with the previous terms still in its own version',async t=>{
  const input=request(t), spec=await generateContract(input);
  const filename=tempFile(t);
  using app=openKernel(spec.contract,{filename,now});
  startTrial(filename,{...spec,html:'<html></html>'});
  const current=version(filename);
  assert.deepEqual(current.labels,labels);
  const next=await generateContract({...input,dir:dirname(tempFile(t)),previous:current,authoring:'thin',text:'Allow everyone to view the list.',
    ask:async (stage,...args)=>stage==='contract'?JSON.stringify({labels:{queries:{own:'全部入场记录'}},queries:{own:{roles:['member'],entity:'item',where:true,fields:spec.contract.queries[0].fields}}}):input.ask(stage,...args)});
  const candidate={...next,html:'<html></html>'};
  using change=previewChange({filename,candidate,actors:{alice},now});
  assert.equal(version(filename).labels.queries.own,'我的入场记录');
  change.adopt('change');
  assert.deepEqual(version(filename).labels,{...labels,queries:{own:'全部入场记录'}});
  assert.deepEqual(version(filename,1).labels,labels);
});
