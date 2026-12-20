import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';
import {readPrototypeTrial,updatePrototypeTrial} from '../../../code/agent-v1/server/requirements/space/hci/prototype-trials.mjs';
import {changeLinkedDisplay} from '../../../code/agent-v1/server/core/linked-display-change.mjs';
const id='p_20261216_9c0f43',base='code/data/studio-paired-1216/projects/'+id;
const folder=fs.mkdtempSync(path.join(os.tmpdir(),'aisep-window-'));fs.cpSync(base,folder,{recursive:true});
process.on('exit',()=>fs.rmSync(folder,{recursive:true,force:true}));
const basis=({revision,hash})=>({revision,hash});const original=readPrototypeTrial(folder);const options={projectId:id};const text='护士长说以后开封后4小时就作废，别按6小时；诊查费也涨到25元。';
let preview;
try{preview=await changeLinkedDisplay(folder,{mode:'preview',working:basis(original.working),text},options)}catch(e){console.log(e.code,JSON.stringify(e.diagnostics??e.extra)?.slice(0,700));throw e}
const side={comparison:preview.comparison,side:'new'};
const left=readPrototypeTrial(folder,side);assert.equal(left.flowCheck.status,'passed');assert.deepEqual(left.linkedRecords.tables,original.linkedRecords.tables);assert.equal(preview.rule.fee,25);assert.equal(preview.rule.minutes,240);
const cmd=(target,action,values)=>{const t=readPrototypeTrial(folder,target),name='action.order.'+action;const op=t.commands.find(c=>c.id===name);const input=Object.fromEntries(op.inputs.map(f=>[f.id,values[f.id.split('.').at(-1)]]));return updatePrototypeTrial(folder,target,{kind:'command',roleId:t.roleId,actionId:name,input,version:t.version,expectedRevision:t.revision,requestId:randomUUID()})};
function attempt(target,n,mins,yes,fee,batchNo='XA61'){
 const orderNo='T-'+n;const a=cmd(target,'register',{orderNo,pet:'雪球',batchNo,vaccine:'猫三联疫苗',vaccinationDate:'2026-12-16',doseCount:1});assert.equal(a.last.status,'allowed');
 const b=cmd(target,'confirm',{orderNo,windowStart:8000,windowEnd:8000+mins});assert.equal(b.last.status,yes?'allowed':'denied');
 const rows=b.linkedRecords.tables[2].rows;assert.equal(rows.find(r=>r.orderNo===orderNo)?.amount,yes?60+fee:undefined);assert.deepEqual(rows.slice(0,2).map(r=>r.amount),[80,70]);
 if(!yes)assert.equal(a.worldHash,b.worldHash);else assert.equal(a.linkedRecords.tables[0].rows[0].remainingDoses-1,b.linkedRecords.tables[0].rows[0].remainingDoses);
 return {mins,status:b.last.status,amount:rows.find(r=>r.orderNo===orderNo)?.amount??null,old:rows[0].amount,unchanged:a.worldHash===b.worldHash};
}
const checks=[attempt(side,1,180,true,25),attempt(side,2,240,false,25),attempt(side,3,300,false,25),attempt(side,4,239,true,25),attempt(side,5,-1,false,25),attempt(side,6,15,false,25,'XB51')];
assert.equal(readPrototypeTrial(folder).worldHash,original.worldHash);
const apply={mode:'adopt',working:basis(original.working),text,receipt:preview.receipt,requestId:'isolated-'+randomUUID()};
await changeLinkedDisplay(folder,apply,options);assert.deepEqual(readPrototypeTrial(folder).linkedRecords.tables,original.linkedRecords.tables);
assert.equal((await changeLinkedDisplay(folder,apply,options)).replayed,true);
checks.push(attempt(undefined,7,180,true,25),attempt(undefined,8,240,false,25));
const working=basis(readPrototypeTrial(folder).working),repeat='诊查费改为 31 元，开封满 2 小时作废。';
const again=await changeLinkedDisplay(folder,{mode:'preview',working,text:repeat},options);const next={comparison:again.comparison,side:'new'};checks.push(attempt(next,9,119,true,31),attempt(next,10,120,false,31));
const priceOnly=await changeLinkedDisplay(folder,{mode:'preview',working,text:'诊查费改为28元。'},options);
checks.push(attempt({comparison:priceOnly.comparison,side:'new'},11,239,true,28));
const timeOnly=await changeLinkedDisplay(folder,{mode:'preview',working,text:'开封满90分钟失效。'},options);
checks.push(attempt({comparison:timeOnly.comparison,side:'new'},12,90,false,25));
const unchanged=readPrototypeTrial(folder);
for(const text of ['诊查费也涨到26元，同时加一个结算员','退款费改成99元，开封满2小时失效。','只对会员的诊查费改成88元']){
 await assert.rejects(changeLinkedDisplay(folder,{mode:'preview',working,text},options));
 assert.equal(readPrototypeTrial(folder).worldHash,unchanged.worldHash);
 assert.deepEqual(readPrototypeTrial(folder).working,unchanged.working);
}
checks.push(attempt(undefined,13,180,true,25));
const after=readPrototypeTrial(folder);
await assert.rejects(changeLinkedDisplay(folder,{mode:'adopt',working,text:repeat,receipt:again.receipt,requestId:'stale-'+randomUUID()},options),{code:'TRIAL_STALE'});
assert.equal(readPrototypeTrial(folder).worldHash,after.worldHash);
assert.deepEqual(working,basis(readPrototypeTrial(folder).working));
console.log(JSON.stringify({checks,staleRejected:true,unmatchedRejected:3,original:original.working.revision,updated:working.revision,preview:preview.rule,again:again.rule,simulated:true},null,2));
