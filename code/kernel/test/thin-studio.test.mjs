import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname } from 'node:path';
import { readStudioConfig } from '../../studio-config.mjs';
import { createKernelTrial } from '../../agent-v1/server/core/kernel-trial.mjs';
import { tempFile } from './database.mjs';

function candidate(more = false) {
  const op = { roles:['writer'], input:{title:{type:'text',required:true}},guard:'input.title.length > 0',
    effects:[{op:'insert',entity:'entry',set:{title:'input.title'}}],modifies:['entry.title'],ensures:['row.title === input.title'] };
  if(more) op.modifies.push('entry.star');
  return {
    roles:['writer'],entities:{entry:{fields:{title:{type:'text',required:true},...(more && {star:{type:'boolean',default:false}})}}},
    commands:{add:op},queries:{mine:{entity:'entry',roles:['writer'],where:'row._createdBy === actor.id',fields:more?['_id','title','star']:['_id','title']}},
    scenarios:{core:{steps:[{actor:{id:'a',roles:['writer']},command:'add',input:{title:'Hello'},expect:{status:'ok',id:1}}]}},
  };
}

test('Studio isolates a generation experiment from the normal launcher and rejects unknown modes', t => {
  const root=dirname(tempFile(t));
  const read=mode=>readStudioConfig({root,env:{AISEP_STUDIO_TRIAL_BACKEND:'kernel',AISEP_KERNEL_AUTHORING:mode}});
  assert.equal(read().options.kernelAuthoring,'rdl');
  assert.equal(read('thin').options.kernelAuthoring,'thin');
  assert.notEqual(read().options.studioInstanceId, read('thin').options.studioInstanceId);
  assert.throws(()=>read('unknown'),/AISEP_KERNEL_AUTHORING/);
});

test('a lightweight contract reaches Studio, isolated preview, adoption, reload and isolated trial data',async t=>{
  const root=dirname(tempFile(t));
  const calls=[];
  const modelClient={async chat(turns){
    const data=JSON.parse(turns.at(-1).content);
    calls.push(data);
    const actor={id:'a',roles:['writer']};
    const value=data.sources ? {scenarios:[{id:'oracle',sources:['s1'],steps:[
      {actor,command:'add',input:{title:'Hi'},expect:{status:'ok',id:1}},
      {actor,query:'mine',expect:{status:'ok',rows:[{_id:1,title:'Hi',...(data.queries[0].fields.includes('star')&&{star:false})}]}},
      {actor:{...actor,id:'b'},query:'mine',expect:{status:'ok',rows:[]}},
    ]}]} : data.contract ? '<html><body>Sample</body></html>' : candidate(!!data.previous);
    return {content:typeof value==='string'?value:JSON.stringify(value),usage:{total_tokens:10}};
  }};
  const open=()=>createKernelTrial(root,{authoring:'thin',modelClient,inspect:async()=>({controls:[]})});
  let app=open();
  t.after(()=>app.close());
  const view = ()=>app.view().kernel;
  const perform=(method,data={})=>app.action({method,session:view().session,actor:'writer-1',...data});
  const add=title=>perform('command',{id:'add',input:{title}});
  const list=()=>perform('query',{id:'mine'}).rows;
  await app.submit({requestId:'V1',text:'Only the creator can see an entry.'});
  assert.equal(add('Old').id,1);
  await app.submit({requestId:'V2',text:'Add a star, default off. Keep existing rows.'});
  assert.equal(view().preview.preservedRows,1);
  assert.equal(view().preview.clearedRows,0);
  assert.deepEqual(list(),[{_id:1,title:'Old',star:false}]);
  add('Draft');
  perform('discard');
  assert.deepEqual(list(),[{_id:1,title:'Old'}]);
  perform('preview');
  perform('adopt');
  app.close();app=open();
  assert.equal(view().current.number,2);
  assert.equal(view().current.verification.aligned,true);
  assert.deepEqual(list(),[{_id:1,title:'Old',star:false}]);
  assert.deepEqual(perform('query',{id:'mine',actor:'writer-2'}).rows,[]);
  assert.equal(calls.length,6);
});
