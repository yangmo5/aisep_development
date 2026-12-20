// Real composable follow-up and isolated trial. No adoption endpoint is used.
import {cpSync,readFileSync,writeFileSync,mkdtempSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {startServer} from '../../agent-v1/server/index.mjs';
import {createModelClient,resolveModelConfig} from '../../agent-v1/server/model.mjs';
import {readStudioConfig} from '../../studio-config.mjs';
import {readPrototypeTrial} from '../../agent-v1/server/requirements/space/hci/prototype-trials.mjs';
const root=resolve(import.meta.dirname,'../../..'), ev=join(root,'proposal/evidence/2026-12-20-audience');
const [tag,mode='replay']=process.argv.slice(2);assert.match(tag,/^\w+$/);assert.ok(['live','replay'].includes(mode));
const read=name=>JSON.parse(readFileSync(join(ev,name+'.json'),'utf8'));
const config=readStudioConfig({root:join(root,'code')});
const {pid,selected}=read('fresh-watch'),dataRoot=mkdtempSync(join(root,'tmp/audience/feedback-'));
const dir=join(dataRoot,'projects',pid);cpSync(join(root,'tmp/audience/fresh-watch/projects',pid),dir,{recursive:true});
const client=mode==='live'?createModelClient({...resolveModelConfig(config.options.env),model:selected.model},{maxRetries:0}):null;
const record={mode,selected,modelRequests:0,approvals:0,text:'审核前改为仅社长能看，社长审核通过后其他社员才能看到，不能重复通过。已有记录也照此执行，其余不变。',expect:'Writer cannot see prior pending row in preview, still visible in the working prototype. No additional model calls.'};
const save=(flag='w')=>writeFileSync(join(ev,tag+'.json'),JSON.stringify(record,null,2)+'\n',{flag});save('wx');
const app=await startServer({...config.options,newTrialBackend:'rdl-v2',modelClient:{defaultSelection:selected,async chat(messages,tools,options){
 assert.equal(++record.modelRequests,1);record.prompt=createHash('sha256').update(JSON.stringify(messages)).digest('hex');
 if(!client){const answer=read('modifyLive');record.samePrompt=record.prompt===answer.prompt;return {content:answer.content};}
 const result=await client.chat(messages,tools,{...options,...selected,requestTimeoutMs:120000});record.tokens=result.usage?.total_tokens;record.content=result.content;save();return result;
}},port:0,dataRoot,enableTitleGeneration:false});
const start=Date.now(),url=app.baseUrl+'/api/projects/'+pid+'/requirement-space/';
try{
 const post=async(path,body)=>{const r=await fetch(url+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const v=await r.json();if(!r.ok)throw Error(v.error+' '+v.message);return v;};
 const current=readPrototypeTrial(dir),op=current.commands[0];const trial=await post('trials',{version:current.version,expectedRevision:current.revision,working:current.working,kind:'command',requestId:randomUUID(),roleId:current.roleId,participant:1,actionId:op.id,input:Object.fromEntries(op.inputs.map(f=>[f.id,({species:'红隼',location:'湖畔',id:'r1'})[f.id.split('.').at(-1)]]))});
 const rows=t=>t.linkedRecords.tables[0].rows.length;assert.equal(rows(trial),1);
 const data=await post('linked-display',{working:{hash:trial.working.hash,revision:trial.working.revision},mode:'preview',text:record.text});
 const preview=readPrototypeTrial(dir,{comparison:data.comparison,side:'new'}),original=readPrototypeTrial(dir);
 Object.assign(record,{status:'preview',original:rows(original),preview:rows(preview),peer:preview.contract.peerCheck,access:preview.queries[0].access,sameWorld:original.worldHash===trial.worldHash&&preview.worldHash===trial.worldHash,edits:data.impact?.edits});
 assert.equal(record.original,1);assert.equal(record.preview,0);assert.ok(record.sameWorld);assert.equal(record.peer.status,'passed');assert.equal(record.peer.ownVisible,false);
 record.status='passed';
}catch(error){record.failure=error.message.slice(0,210);process.exitCode=1;}finally{record.ms=Date.now()-start;save();console.log({...record,content:undefined});await app.close()}

