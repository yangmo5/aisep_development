import {now,read,put,data,has,check,file} from './base.mjs';
import {resolveFeedbackScope} from '../../../code/agent-v1/server/requirements/space/hci/feedback-scope.mjs';
import {readSpaceRecord} from '../../../code/agent-v1/server/requirements/space/space-store.mjs';
import {suggestProcessReview} from '../../../code/agent-v1/server/requirements/space/hci/direct-release-compiler.mjs';
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';
const get=(k,id)=>path.join(data,'studio',k,'projects',id);
const out={at:now(),lock:check(),probes:[],review:[]};
for(const k of ['E1cA','C3xA','P3xA','E1rA','C3rA','U3rA','P1rA']){
 const r=read('runs/'+k+'.json'),dir=get(k,r.project),{space}=readSpaceRecord(dir);const rec=JSON.parse(fs.readFileSync(path.join(dir,'dsl/requirement-space/conversation.json'),'utf8')).turns.at(-1);
 const checkTarget=text=>{const scope=resolveFeedbackScope(space,{text,projectId:r.project,readOnly:true});return scope.clarification?{code:scope.clarification.code,candidates:scope.clarification.candidates.map(c=>c.label)}:{target:scope.target?.id,kind:scope.target?.kind}};
 const item={run:k,original:r.prompt,stored:rec.result.clarification?.code??(rec.result.scopeProposal?'scope proposal':rec.status),candidates:rec.result.clarification?.candidates?.length,observedModelMessages:r.requests.length,readOnly:checkTarget(r.prompt)};
 if(k==='E1cA'||k==='C3xA'){
 const part=k==='E1cA'?'Confirm vaccination order':'Read shared print tasks';item.addedDeclaredLabel=part;item.withLabel=checkTarget(part+' '+r.prompt);
 }
 console.log(k,item.stored,item.candidates,item.readOnly,item.withLabel);out.probes.push(item);
}
for(const k of ['E3mA','P3mA']){
 const r=read('runs/'+k+'.json'),src=get('inspect-'+k,r.project),dest=get('review-probe-'+k,r.project);
 if(!fs.existsSync(dest))fs.cpSync(src,dest,{recursive:true,force:false,errorOnExist:true});
 const w=read('trials/'+k+'.json').working;
 try{suggestProcessReview(dest,{workingRevision:w.revision,workingHash:w.hash});throw Error('mismatch')}
 catch(e){assert.equal(e.code,'DIRECT_RELEASE_REVIEW_BLOCKED');const diagnostics=e.diagnostics??e.details?.diagnostics??e.blockers??e.details?.blockers;out.review.push({run:k,code:e.code,diagnostics});console.log(k,e.code,Object.keys(e),JSON.stringify(diagnostics)?.slice(0,450))}
}
put('cause.json',out);
