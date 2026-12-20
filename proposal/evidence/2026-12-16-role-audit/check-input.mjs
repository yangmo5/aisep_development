import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import {randomUUID} from 'node:crypto';import assert from 'node:assert/strict';
import {readPrototypeTrial,updatePrototypeTrial} from '../../../code/agent-v1/server/requirements/space/hci/prototype-trials.mjs';
import {displayRequest} from '../../../code/agent-v1/ui/shared/linked-display.js';
import {linkedGroups} from '../../../code/agent-v1/ui/studio/linked-records.js';
const id='p_20261216_9c0f43';const source=path.resolve('code/data/studio-roles-1216/projects',id);
const d=fs.mkdtempSync(path.join(os.tmpdir(),'aisep-role-input-'));
try{
 fs.cpSync(source,d,{recursive:true});let t=readPrototypeTrial(d);const version=t.working.hash,world=t.worldHash;
 const text='护士长说以后开封后4小时就作废，别按6小时；诊查费也涨到25元。';
 const out={id,text,kind:'local routing only, no model or business command',roles:[]};
 for(const roleId of ['role.nurse',null,'role.nurse']){
  t=updatePrototypeTrial(d,{},{kind:'role',roleId,version:t.version,expectedRevision:t.revision,requestId:randomUUID()});
  assert.equal(t.working.hash,version);assert.equal(t.worldHash,world);
  out.roles.push({roleId,workingHash:t.working.hash,linked:t.linkedRecords?.tables.length??0,request:displayRequest(text,t),facts:t.businessRules?.length??0});
 }
 const which=t.linkedRecords.tables.find(q=>q.queryId==='query.orders.read');const query=term=>linkedGroups(which,term).rows.map(r=>r[which.key]);
 out.search=Object.fromEntries(['X0','X1','X2','X3','XA61','豆丁','未确认'].map(q=>[q,query(q)]));
 out.persistedOrder=t.inputs?.['action.order.confirm']?.['input.action.order.confirm.orderNo'];
 out.mappings=t.linkedRecords.tables.map(q=>({query:q.queryId,create:q.create.map(a=>a.actionId),rowActions:q.links.map(a=>a.actionId)}));
 assert.deepEqual(out.roles.map(r=>r.request),['transaction',null,'transaction']);assert.equal(which.rows.find(r=>r.orderNo==='X0').pet,'豆丁');assert.deepEqual(out.search.X0,[]);assert.deepEqual(out.search['豆丁'],['X0']);
 fs.writeFileSync(new URL('./input-check.json',import.meta.url),JSON.stringify(out,null,2));console.log(JSON.stringify(out,null,2));
}finally{if(path.dirname(d)===path.resolve(os.tmpdir())&&path.basename(d).startsWith('aisep-role-input-'))fs.rmSync(d,{recursive:true,force:true});}
