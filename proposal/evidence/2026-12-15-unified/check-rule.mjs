import {file,read,plan} from './kit.mjs';import fs from 'node:fs';import {readPrototypeTrial} from '../../../code/agent-v1/server/requirements/space/hci/prototype-trials.mjs';import {workingIdentity} from '../../../code/agent-v1/server/requirements/space/hci/governance.mjs';import {changeLinkedDisplay} from '../../../code/agent-v1/server/core/linked-display-change.mjs';
const id=read('dev1-E-0.json').id,dir=fs.mkdtempSync(file('../../../tmp/rule-test-'));fs.cpSync(file('../../../code/data/studio-unified-dev1-E/projects/'+id),dir,{recursive:true});const data=readPrototypeTrial(dir);console.log(data.roles,data.queries[0].columns.map(c=>c.id));
for(const text of plan.cases.R.slice(1)){
const {revision,hash}=workingIdentity(JSON.parse(fs.readFileSync(dir+'/dsl/requirement-space/space.json','utf8'))),body={working:{revision,hash},text},opts={projectId:id,modelClient:{chat:async()=>({content:JSON.stringify({roleId:'role.r2',column:'flag1',value:false})})}};
try{const {receipt,rule}=await changeLinkedDisplay(dir,{...body,mode:'preview'},opts);console.log(rule);console.log(await changeLinkedDisplay(dir,{...body,mode:'adopt',receipt,requestId:'test.'+crypto.randomUUID()},opts))}catch(e){console.log(e.stack?.slice(0,780),e.diagnostics?.slice(0,1))}
}

