import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {compileFlow} from '../server/core/flow-draft.mjs';
import {buildCandidates} from '../server/requirements/space/materialize.mjs';
import {createSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {readApplicationEnvironmentContract} from '../server/requirements/space/hci/application-environment-contract.mjs';
import {adoptDirectApplicationEnvironment,suggestProcessReview,sealDirectReleaseReview} from '../server/requirements/space/hci/direct-release-compiler.mjs';
import {readReleaseReview} from '../server/requirements/space/hci/release-workbench.mjs';
import {createTempDir,removeTempDir} from './helpers.mjs';
const chat={title:'班级消息',subject:'留言',summary:'同学之间留言。',layout:'thread',address:'person',roles:[{name:'同学'}],submit:'发送',fields:[{label:'内容',kind:'longText'}],pending:['留言附文件']};
const make=()=>compileDraft(compileFlow(chat.summary,chat).draft).space;
test('coverage before building uses the actual approved layout and lists missing functions, without changing the working version',async t=>{
 const {previewApplicationMapping}=await import('../server/harness/application-scaffold-seeder.mjs');
 const dir=createTempDir('app-forecast-');t.after(()=>removeTempDir(dir));createSpaceRecord(dir,make());
 const read=()=>readApplicationEnvironmentContract(dir,{previewApplicationMapping});const {working:first}=read();assert.equal(read().mapping,undefined);
 suggestProcessReview(dir,{workingRevision:first.revision,workingHash:first.hash});assert.ok(sealDirectReleaseReview(dir).ok);
 await adoptDirectApplicationEnvironment(dir,readReleaseReview(dir).working);assert.equal(read().mapping,undefined);
 // This project includes reviewable examples and must follow the full review.
 const {working:second}=readReleaseReview(dir);suggestProcessReview(dir,{workingRevision:second.revision,workingHash:second.hash});
 assert.ok(sealDirectReleaseReview(dir).ok);const {working}=readReleaseReview(dir);
 const {mapping,selected}=read();assert.deepEqual(mapping,{kind:'supported',pending:['留言附文件'],contacts:true});
 assert.deepEqual(read().working,{hash:working.hash,revision:working.revision});assert.equal(readReleaseReview(dir).versions.length,0);
 const spec=buildCandidates(make()).candidates.find(v=>v.valid).specification;
 const missing=structuredClone(selected.contract);missing.http.operations.pop();assert.equal(previewApplicationMapping({contract:missing,specification:spec}).kind,'additional');
});
test('an account request receives an implementation notice instead of suggesting the trial account form is a login system',async()=>{
 const {previewApplicationMapping}=await import('../server/harness/application-scaffold-seeder.mjs');
 const specification={model:{title:'社区',actions:[{id:'action.signup',allowedRoles:[],inputFields:[{id:'signup.credential'}]}],roles:[]},queryModule:{queries:[]}};
 assert.deepEqual(previewApplicationMapping({contract:{http:{operations:[]}},specification}),{kind:'additional',accounts:true});
});
