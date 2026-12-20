import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {readPrototypeTrial,refreshBusinessEvidence} from '../../../code/agent-v1/server/requirements/space/hci/prototype-trials.mjs';
import {computeImplementationHash} from '../../../code/agent-v1/server/requirements/identity.mjs';
const folder=fileURLToPath(new URL('.',import.meta.url));
const result={time:new Date().toISOString(),implementation:computeImplementationHash(),mode:'Explicitly rerun isolated business checks for two demo projects. Save verification evidence only.',examples:[]};
for(const [key,id] of [['board','p_20261219_933fe9'],['procurement','p_20261219_2935d7']]){
 const dir=path.resolve(folder,'../../../code/data/studio-20261219-release/projects',id);
 const read=()=>readPrototypeTrial(dir,{}, {readOnlyChecks:true});
 const before=read();const previous=before.businessCheck;
 const actual=refreshBusinessEvidence(dir);const after=read();
 const state=({version,revision,worldHash,participant,roleId})=>({version,revision,worldHash,participant,roleId});
 const evidence={key,id,before:state(before),previous,actual,after:state(after),readback:after.businessCheck.status};
 result.examples.push(evidence);assert.deepEqual(evidence.before,evidence.after);
 assert.equal(previous.subjectKey,actual.subjectKey);assert.deepEqual(actual,after.businessCheck);
 console.log(key,previous.status,actual.status,actual.checks.length,evidence.readback);
}
fs.writeFileSync(path.join(folder,'sample-checks.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});
for(const e of result.examples)assert.equal(e.readback,'passed');
