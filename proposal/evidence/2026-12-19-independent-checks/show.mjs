// Seed only the isolated local Studio copy, using actual trial commands. Never modify the archived original.
import {load,save,temp} from './common.mjs';
import {startServer} from '../../../code/agent-v1/server/index.mjs';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {cpSync,mkdirSync} from 'node:fs';
import assert from 'node:assert/strict';
const [source='final-http',tag='show']=process.argv.slice(2);
const {pid}=load(source).projects[0],dataRoot=join(temp,tag);
mkdirSync(dataRoot);cpSync(join(temp,source),dataRoot,{recursive:true,errorOnExist:true,force:false});
let attempted=0;
const modelClient={defaultSelection:{},async chat(){attempted++;throw Error('unexpected model request during ordinary trial')}};
const app=await startServer({port:0,dataRoot,env:{},loadEnv:false,modelClient,engine:'v2',enableTitleGeneration:false,canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'},unifiedIntake:true});
try{
 const url=app.baseUrl+'/api/projects/'+pid+'/requirement-space/trials';
 const request=async body=>{const r=await fetch(url,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});const j=await r.json();assert(r.ok);return j};
 let t=await request();assert.equal(t.businessCheck?.status,'passed');const date=t.businessDate;
 const iso=offset=>new Date(Date.parse(date)+offset*86400000).toISOString().slice(0,10);
 assert.equal(t.revision,0);assert.equal(t.businessRules.find(f=>f.kind==='calendarGate').offset,27);
 for(const [code,offset] of [['青柠皂-001',-27],['艾草皂-002',-26],['燕麦皂-003',-7]]){
   t=await request({kind:'command',version:t.version,expectedRevision:t.revision,requestId:'seed.'+randomUUID(),actionId:'action.rules.createBatch',input:{'rules.createBatch.id':randomUUID(),'rules.createBatch.code':code,'rules.createBatch.madeDate':iso(offset)}});
   assert.equal(t.last.status,'allowed');
 }
 const saved=await request();assert.equal(saved.worldHash,t.worldHash);assert.equal(attempted,0);
 const rows=saved.linkedRecords.tables[0].rows;assert.equal(rows.length,3);assert(rows.every(r=>r.status==='晾制中'));
 const result={source,pid,businessDate:date,rows,flow:saved.flowCheck.status,modelCalls:attempted,adopted:false,worldHash:t.worldHash,workingHash:t.working.hash};save(tag,result);console.log(result);
}finally{await app.close()}
