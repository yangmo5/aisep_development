import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {canonicalHash} from '../server/requirements/identity.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {createSpaceRecord,readSpaceRecord,mutateSpaceRecord,spaceDir} from '../server/requirements/space/space-store.mjs';
import {readRequirementsConversation} from '../server/requirements/space/hci/conversation.mjs';
import {registerFullcaseRequirements,postFullcaseRequirementsConversation,readFullcaseRequirements} from '../server/cases/phone-inspection/fullcase-requirements/conversation.mjs';

const draft=()=>JSON.parse(fs.readFileSync(new URL('./fixtures/space/library-draft.json',import.meta.url),'utf8'));
const target={kind:'action',id:'action.book.borrow'};
test('the real conversation store resumes a persisted business card, previews a local candidate and adopts through native CAS',async t=>{
 const projectDir=fs.mkdtempSync(path.join(os.tmpdir(),'aisep-fullcase-chat-'));
 t.after(()=>fs.rmSync(projectDir,{recursive:true,force:true}));
 const original=draft(), installed=createSpaceRecord(projectDir,compileDraft(original).space);
 registerFullcaseRequirements(projectDir,{draft:original,contract:{schema:'test-contract',components:{}},space:installed.space});
 const replacement=structuredClone(original.actions.find(item=>item.id===target.id));
 replacement.guard.and.push({compare:['lte',{input:'borrow.quantity'},{literal:{type:'integer',unit:'item',value:2}}]});
 const responses=[{objectIds:[target]},{questions:[{id:'role',text:'Which existing role should this limit apply to?',required:true,options:[
  {id:'reader',label:'Existing reader role',text:'Apply this limit to the existing reader role.'},
  {id:'librarian',label:'Existing librarian role',text:'Apply this limit to the existing librarian role.'}]}]},
  {changes:[{...target,replacement}],interpretations:['Borrow at most 2 books per request.','The existing reader role.'],clauseKinds:['policy','policy']}];
 const outbound=[];
 const context={projectId:'project.test',selection:{provider:'test-provider',model:'test-model'},modelClient:{chat:async messages=>{
  outbound.push(messages);return{provider:'test-provider',model:'test-model',content:JSON.stringify(responses.shift())};}}};
 const first={requestId:'feedback.first',intent:'feedback',text:'每次最多借2本。'};
 const question=await postFullcaseRequirementsConversation(projectDir,first,context);
 assert.equal(question.status,'blocked');
 assert.equal(question.result.clarification.schema,'aisep-recurring-feedback-clarification/2');
 assert.equal(readSpaceRecord(projectDir).revision,installed.revision);
 assert.deepEqual(await postFullcaseRequirementsConversation(projectDir,first,context),question);
 const card=question.result.clarification;
 const follow={requestId:'feedback.answer',intent:'confirm-feedback',feedbackRequestId:first.requestId,
  questionnaireHash:card.questionnaireHash,expectedRevision:0,answers:[{questionId:'role',text:'The existing reader role.'}]};
 const proposal=await postFullcaseRequirementsConversation(projectDir,follow,context);
 assert.equal(proposal.status,'candidate');
 assert.equal(readSpaceRecord(projectDir).revision,installed.revision);
 const local=JSON.parse(outbound[2][1].content).context;
 assert.ok(!JSON.stringify(local.objects).includes('action.book.return'));
 assert.ok(!JSON.stringify(local.objects).includes('return.quantity'));
 const before=readSpaceRecord(projectDir).space.base.model.actions.find(item=>item.id==='action.book.return');
 const adopted=await postFullcaseRequirementsConversation(projectDir,{requestId:'feedback.adopt',intent:'adopt',candidateId:proposal.requestId,text:'Adopt changes'},context);
 assert.equal(adopted.status,'adopted');
 assert.equal(readSpaceRecord(projectDir).revision,installed.revision+1);
 assert.deepEqual(readSpaceRecord(projectDir).space.base.model.actions.find(item=>item.id==='action.book.return'),before);
 assert.equal(readFullcaseRequirements(projectDir).draft.actions.find(item=>item.id===target.id).guard.and.length,replacement.guard.and.length);
 const turns=readRequirementsConversation(projectDir).turns;
 assert.equal(turns.length,3);
 assert.equal(turns[1].answers[0].text,'The existing reader role.');
 assert.ok(fs.existsSync(path.join(projectDir,'.aisep','fullcase-requirements','model-recordings','feedback.answer.proposal','response.json')));
 await assert.rejects(()=>postFullcaseRequirementsConversation(projectDir,{...first,text:'A conflicting source'},context),{code:'FULLCASE_FEEDBACK_REQUEST_CONFLICT'});
});

test('unmarked projects retain the existing conversation path',async t=>{
 const projectDir=fs.mkdtempSync(path.join(os.tmpdir(),'aisep-fullcase-unmarked-'));
 t.after(()=>fs.rmSync(projectDir,{recursive:true,force:true}));
 assert.equal(await postFullcaseRequirementsConversation(projectDir,{requestId:'feedback.none',text:'Change a rule'}),null);
});

test('new scope clarification rejects non-English model questions without changing the working definition', async t => {
 const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aisep-fullcase-scope-language-'));
 t.after(() => fs.rmSync(projectDir, {recursive: true, force: true}));
 const original = draft(), installed = createSpaceRecord(projectDir, compileDraft(original).space);
 registerFullcaseRequirements(projectDir, {draft: original, contract: {schema: 'test-contract', components: {}}, space: installed.space});
 const before = canonicalHash(readSpaceRecord(projectDir).space);
 const context = {projectId: 'project.test', modelClient: {chat: async () => ({content: JSON.stringify({
  objectIds: [], candidates: [target], question: '\u8981\u4fee\u6539\u54ea\u4e2a\u9700\u6c42\uff1f',
 })})}};
 await assert.rejects(() => postFullcaseRequirementsConversation(projectDir, {
  requestId: 'scope.language', intent: 'feedback', text: 'Change the borrowing limit.',
 }, context), {code: 'FULLCASE_NARRATIVE_ENGLISH_REQUIRED'});
 assert.equal(canonicalHash(readSpaceRecord(projectDir).space), before);
});

test('the actual feedback path retains model clause kinds and rejects untyped fresh proposals without writes', async t => {
 const projectDir=fs.mkdtempSync(path.join(os.tmpdir(),'aisep-fullcase-typed-'));
 t.after(()=>fs.rmSync(projectDir,{recursive:true,force:true}));
 const original=draft(),installed=createSpaceRecord(projectDir,compileDraft(original).space);
 registerFullcaseRequirements(projectDir,{draft:original,contract:{schema:'test-contract',components:{}},space:installed.space});
 const replacement=structuredClone(original.actions.find(item=>item.id===target.id));
 replacement.guard.and.push({compare:['lte',{input:'borrow.quantity'},{literal:{type:'integer',unit:'item',value:2}}]});
 const previous=original.actions.find(item=>item.id===target.id);
 const parsed={changes:[{...target,baseObjectHash:canonicalHash(previous),properties:[{path:'/guard',baseValueHash:canonicalHash(previous.guard),value:replacement.guard}]}],interpretations:['Borrow at most 2 books per request.','Ask about any missing exception.'],clauseKinds:['policy','interaction_request']};
 const context={projectId:'project.test',modelClient:{chat:async()=>({provider:'test-provider',model:'test-model',content:JSON.stringify(parsed)})}};
 const body={requestId:'typed.feedback',intent:'feedback',text:'Borrow at most 2 books per request; ask about any missing exception.',reference:{objectKind:target.kind,objectId:target.id}};
 const proposal=await postFullcaseRequirementsConversation(projectDir,body,context);
 assert.deepEqual(proposal.result.source.clauseKinds,parsed.clauseKinds);
 assert.equal(proposal.result.proof.generation.propertyProjection.schema,'aisep-scoped-property-projection/1');
 await postFullcaseRequirementsConversation(projectDir,{requestId:'typed.adopt',intent:'adopt',candidateId:proposal.requestId},context);
 assert.deepEqual(readSpaceRecord(projectDir).space.sourceLedger.obligations.slice(-2).map(item=>item.kind),parsed.clauseKinds);
 const before=canonicalHash(readSpaceRecord(projectDir).space);
 const currentAction=readFullcaseRequirements(projectDir).draft.actions.find(item=>item.id===target.id);
 parsed.changes[0].baseObjectHash=canonicalHash(currentAction);
 parsed.changes[0].properties[0].baseValueHash=canonicalHash(currentAction.guard);
 delete parsed.clauseKinds;
 await assert.rejects(()=>postFullcaseRequirementsConversation(projectDir,{...body,requestId:'typed.missing'},context),{code:'RULE_FEEDBACK_CLASSIFICATION_INCOMPLETE'});
 assert.equal(canonicalHash(readSpaceRecord(projectDir).space),before);
});

test('native definition drift is rejected before any model request',async t=>{
 const projectDir=fs.mkdtempSync(path.join(os.tmpdir(),'aisep-fullcase-stale-'));
 t.after(()=>fs.rmSync(projectDir,{recursive:true,force:true}));
 const original=draft(),installed=createSpaceRecord(projectDir,compileDraft(original).space);
 registerFullcaseRequirements(projectDir,{draft:original,contract:{schema:'test-contract',components:{}},space:installed.space});
 mutateSpaceRecord(projectDir,{expectedRevision:installed.revision},space=>{space.base.model.actions.find(action=>action.id===target.id).name='Changed elsewhere';});
 let calls=0;
 await assert.rejects(()=>postFullcaseRequirementsConversation(projectDir,{requestId:'feedback.stale',text:'Limit each request to two books.'},
  {projectId:'project.test',modelClient:{chat:async()=>{calls++;throw new Error('must not call');}}}),{code:'FULLCASE_FEEDBACK_SOURCE_STALE'});
 assert.equal(calls,0);
});

test('retrying a rejected model output preserves every provider recording',async t=>{
 const projectDir=fs.mkdtempSync(path.join(os.tmpdir(),'aisep-fullcase-recordings-'));
 t.after(()=>fs.rmSync(projectDir,{recursive:true,force:true}));
 const original=draft(),installed=createSpaceRecord(projectDir,compileDraft(original).space);
 registerFullcaseRequirements(projectDir,{draft:original,contract:{schema:'test-contract',components:{}},space:installed.space});
 const replacement=structuredClone(original.actions.find(item=>item.id===target.id));
 replacement.guard.and.push({compare:['lte',{input:'borrow.quantity'},{literal:{type:'integer',unit:'item',value:2}}]});
 const responses=[{changes:[{...target,replacement}],interpretations:[]},
  {changes:[{...target,replacement}],interpretations:['Borrow at most 2 books per request.'],clauseKinds:['policy']}];
 const context={projectId:'project.test',modelClient:{chat:async()=>({provider:'test-provider',model:'test-model',content:JSON.stringify(responses.shift())})}};
 const body={requestId:'retry.recorded',intent:'feedback',text:'每次最多借2本。',reference:{objectKind:target.kind,objectId:target.id}};
 await assert.rejects(()=>postFullcaseRequirementsConversation(projectDir,body,context),{code:'RULE_FEEDBACK_MEANING_INCOMPLETE'});
 const dir=path.join(projectDir,'.aisep','fullcase-requirements','model-recordings');
 const first=fs.readFileSync(path.join(dir,'retry.recorded.proposal','response.json'),'utf8');
 const proposal=await postFullcaseRequirementsConversation(projectDir,body,context);assert.equal(proposal.status,'candidate');
 assert.equal(fs.readFileSync(path.join(dir,'retry.recorded.proposal','response.json'),'utf8'),first);
 assert.ok(fs.existsSync(path.join(dir,'retry.recorded.proposal.retry-2','response.json')));
});

test('a committed native adoption recovers its registry and receipt after an interrupted multi-file handoff',async t=>{
 const projectDir=fs.mkdtempSync(path.join(os.tmpdir(),'aisep-fullcase-recovery-'));
 t.after(()=>fs.rmSync(projectDir,{recursive:true,force:true}));
 const original=draft(),installed=createSpaceRecord(projectDir,compileDraft(original).space);
 registerFullcaseRequirements(projectDir,{draft:original,contract:{schema:'test-contract',components:{}},space:installed.space});
 const sourceFile=path.join(projectDir,'.aisep','fullcase-requirements','source.json'),beforeSource=fs.readFileSync(sourceFile,'utf8');
 const replacement=structuredClone(original.actions.find(item=>item.id===target.id));
 replacement.guard.and.push({compare:['lte',{input:'borrow.quantity'},{literal:{type:'integer',unit:'item',value:2}}]});
 const context={projectId:'project.test',selection:{provider:'test-provider',model:'test-model'},modelClient:{chat:async()=>({provider:'test-provider',model:'test-model',
  content:JSON.stringify({changes:[{...target,replacement}],interpretations:['Borrow at most 2 books per request.'],clauseKinds:['policy']})})}};
 const proposal=await postFullcaseRequirementsConversation(projectDir,{requestId:'recovery.proposal',intent:'feedback',text:'每次最多借2本。',
  reference:{objectKind:target.kind,objectId:target.id}},context);
 const actualChatFile=path.join(spaceDir(projectDir),'conversation.json');
 const beforeChat=fs.readFileSync(actualChatFile,'utf8');
 const request={requestId:'recovery.adopt',intent:'adopt',candidateId:proposal.requestId,text:'Adopt changes'};
 const adopted=await postFullcaseRequirementsConversation(projectDir,request,context);
 assert.equal(adopted.status,'adopted');
 const journalFile=path.join(projectDir,'.aisep','fullcase-requirements','pending-adoption.json');
 assert.ok(fs.existsSync(journalFile),'Every native commit has a recoverable prepared adoption journal');
 const journal=JSON.parse(fs.readFileSync(journalFile,'utf8'));
 assert.equal(journal.status,'complete');
 // Reconstruct a process interruption immediately after the native commit.
 fs.writeFileSync(sourceFile,beforeSource);fs.writeFileSync(actualChatFile,beforeChat);
 fs.rmSync(path.join(projectDir,'.aisep','fullcase-requirements','adoptions',request.requestId+'.json'));
 const prepared={schema:journal.schema,status:'prepared',transaction:journal.transaction};
 fs.writeFileSync(journalFile,JSON.stringify({...prepared,hash:canonicalHash(prepared)}));
 const revision=readSpaceRecord(projectDir).revision;
 const snapshot=directory=>Object.fromEntries(fs.readdirSync(directory,{withFileTypes:true}).flatMap(entry=>{
  const file=path.join(directory,entry.name);return entry.isDirectory()?Object.entries(snapshot(file)):[[file,canonicalHash(fs.readFileSync(file,'utf8'))]];
 }));
 const beforeReadonly=snapshot(projectDir);
 assert.throws(()=>readFullcaseRequirements(projectDir,{recover:false}),{code:'FULLCASE_FEEDBACK_RECOVERY_REQUIRED'});
 assert.deepEqual(snapshot(projectDir),beforeReadonly,'Status/publication reads never repair or write adoption records');
 const recovered=readFullcaseRequirements(projectDir);
 assert.deepEqual(recovered.draft.actions.find(item=>item.id===target.id),replacement);
 assert.equal(readSpaceRecord(projectDir).revision,revision,'Recovery never repeats the native commit');
 assert.equal(JSON.parse(fs.readFileSync(journalFile,'utf8')).status,'complete');
 assert.deepEqual(await postFullcaseRequirementsConversation(projectDir,request,context),adopted);
 // A later semantic write cannot be mistaken for an audit-only revision.
 fs.writeFileSync(sourceFile,beforeSource);fs.writeFileSync(journalFile,JSON.stringify({...prepared,hash:canonicalHash(prepared)}));
 mutateSpaceRecord(projectDir,{expectedRevision:revision},space=>{space.base.defaults['field.book.stock']=88;});
 assert.throws(()=>readFullcaseRequirements(projectDir),{code:'FULLCASE_FEEDBACK_ADOPTION_RECOVERY_CONFLICT'});
 assert.equal(fs.readFileSync(sourceFile,'utf8'),beforeSource,'A conflicting recovery never rewrites the source registry');
});
