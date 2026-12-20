// Isolated copy of the actual declared handoff. No model credit, data or approval required.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';
import {readSpaceRecord} from '../../../code/agent-v1/server/requirements/space/space-store.mjs';
import {readPrototypeTrial} from '../../../code/agent-v1/server/requirements/space/hci/prototype-trials.mjs';
import {changeLinkedDisplay} from '../../../code/agent-v1/server/core/linked-display-change.mjs';
import {createTempDir,removeTempDir} from '../../../code/agent-v1/tests/helpers.mjs';
const {id:projectId,text}=JSON.parse(fs.readFileSync(path.join(import.meta.dirname,'print-change-initial/result.json')));
const dir=createTempDir('repeat-policy-');
try{
 fs.cpSync(path.resolve('code/data/studio-engineering-1217unseen/projects',projectId),dir,{recursive:true});
 const t=readPrototypeTrial(dir);const working={revision:t.working.revision,hash:t.working.hash};
 let calls=0;const modelClient={async chat(){calls++;return {content:JSON.stringify({actionId:'action.printTask.start',approver:'role.submitter',limit:2,reserve:20,unit:'g',verb:'重打'})}}};
 const result=await changeLinkedDisplay(dir,{mode:'preview',working,text},{projectId,modelClient});
 console.log('preview',result.rule, result.checks,'calls',calls);assert.deepEqual(readPrototypeTrial(dir).worldHash,t.worldHash);
 assert.equal(result.rule.kind,'repeat');assert.equal(result.rule.limit,2);assert.equal(result.rule.reserve,20);
 result.trial=readPrototypeTrial(dir,{comparison:result.comparison,side:'new'});
 console.log('old',t.linkedRecords.tables[0].rows.length,'new',result.trial.linkedRecords.tables[0].rows.length);
 assert.equal(result.trial.linkedRecords.tables[0].rows[0].retryCount,0);
 const adopted=await changeLinkedDisplay(dir,{mode:'adopt',working,text,requestId:'test.repeat.policy',receipt:result.receipt},{projectId});
 const live=readPrototypeTrial(dir);assert.equal(live.linkedRecords.tables[0].rows[0].retryCount,0);console.log('adopted in test',adopted.revision);
} catch(e){console.log(e.code,e.message,JSON.stringify(e.diagnostics??[]).slice(0,2100));throw e;}finally{removeTempDir(dir)}
