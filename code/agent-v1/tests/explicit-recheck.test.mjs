import test from 'node:test';import assert from 'node:assert/strict';
import {join} from 'node:path';import {readFileSync,readdirSync,writeFileSync,existsSync} from 'node:fs';
import {createTempDir,removeTempDir} from './helpers.mjs';
import {startServer} from '../server/index.mjs';
import {spaceDir,createSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {compileComposableRules} from '../server/core/composable-draft.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {missingEvidence} from '../ui/studio/project-summary.js';

async function stale(t,{wrong=false,extra=''}={}){
 const dataRoot=createTempDir('explicit-review-');t.after(()=>removeTempDir(dataRoot));
 let calls=0;
 const app=await startServer({dataRoot,port:0,env:{},loadEnv:false,modelClient:{defaultSelection:{},async chat(){calls++;throw Error('No model')}},engine:'v2',enableTitleGeneration:false,requirementsWorkflow:{mode:'workflow-v3'},unifiedIntake:true});
 t.after(async()=>{await app.close();assert.equal(calls,0)});
 const request=async(url,body,status=200)=>{const res=await fetch(app.baseUrl+url,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});const json=await res.json();assert.equal(res.status,status,JSON.stringify(json).slice(0,185));return json};
 const {project}=await request('/api/projects',{title:'试用核对'},200);
 const dir=app.store.projectDir(project.id),root='/api/projects/'+project.id+'/requirement-space/trials';
 const spec={title:'登记',summary:'按件登记',tables:[{key:'orders',label:'配货单',fields:[{key:'num',label:'件数',type:'integer'}]}],actions:[{key:'save',label:'登记',inputs:[{key:'num',label:'件数',type:'integer'}],checks:[{when:`num >= 1 && num <= ${wrong?6:5}`,message:'数量不对'}],effects:[{op:'insert',table:'orders',values:{num:'num'}}]}],examples:[{name:'新建配货单',steps:[{action:'save',input:{id:'sample',num:1},expect:'allowed'}]}]};
 const {space,diagnostics}=compileDraft(compileComposableRules('仓库装箱，填写件数，每笔至少1件，最多5件。'+extra,spec).draft);assert.deepEqual(diagnostics,[]);createSpaceRecord(dir,space);
 const receipts=join(spaceDir(dir),'business-checks');const read=()=>request(root);
 const trial=await read(),{working,businessCheck:{subjectKey},version,revision}=trial;
 const body={working:{hash:working.hash,revision:working.revision},subjectKey};
 const check=(patch={},status=200,query='')=>request(root+'?checks=business'+query,{...body,...patch},status);
 const write=()=>request(root,{requestId:'save.today',kind:'command',version,expectedRevision:revision,actionId:'action.rules.save',input:{'rules.save.id':'R-77','rules.save.num':4}});
 return {read,trial,check,receipts,write,subjectKey,body};
}

test('stale project: open and trial do not write or refresh checks; explicit recheck stores evidence only',async t=>{
 const {read,trial,check,receipts,write,subjectKey,body}=await stale(t);
 assert(missingEvidence(trial.businessCheck));assert.equal(existsSync(receipts),false);
 assert.equal((await check({subjectKey:'a'.repeat(64)},409)).error,'TRIAL_STALE');
 assert.equal((await check({working:{...body.working,revision:5}},409)).error,'TRIAL_STALE');
 await check({},400,'&comparison=other&side=old');assert.equal(existsSync(receipts),false);
 const written=await write();assert.equal(written.last.status,'allowed');assert(missingEvidence(written.businessCheck));
 const before=await read();assert.deepEqual(before.businessCheck,written.businessCheck);assert.equal(existsSync(receipts),false);
 const proof=await check();assert.equal(proof.businessCheck?.status,'passed');assert.equal(proof.businessCheck.subjectKey,subjectKey);
 assert.equal(missingEvidence(proof.businessCheck),false);assert.deepEqual(await read(),{...before,businessCheck:proof.businessCheck});
 assert.deepEqual(readdirSync(receipts),[subjectKey+'.json']);const file=join(receipts,subjectKey+'.json');
 const recorded=readFileSync(file,'utf8');assert.deepEqual(await check(),proof);assert.equal(readFileSync(file,'utf8'),recorded);
 writeFileSync(file,'{}');assert(missingEvidence((await read()).businessCheck));assert.equal(readFileSync(file,'utf8'),'{}');
 assert.deepEqual((await check()).businessCheck,proof.businessCheck);
});
for(const [expected,options]of [['failed',{wrong:true}],['unmeasured',{extra:'登记后必须通知客户。'}]])test('a valid '+expected+' observation is not an invitation to retry forever',async t=>{
 const {check,read}=await stale(t,options);const result=await check();assert.equal(result.businessCheck.status,expected);
 assert.equal(missingEvidence((await read()).businessCheck),false);
});

