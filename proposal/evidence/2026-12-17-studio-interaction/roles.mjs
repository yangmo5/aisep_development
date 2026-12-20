import {displayRequest} from '../../../code/agent-v1/ui/shared/linked-display.js';
// Run from the workspace root. Simulated role changes on temporary copies only.
// A null role is a control condition. It is not necessarily offered by the UI.
import {readPrototypeTrial,updatePrototypeTrial} from '../../../code/agent-v1/server/requirements/space/hci/prototype-trials.mjs';
import {projectUnderstanding} from '../../../code/agent-v1/ui/studio/trial-guide.js';
import {createTranslator} from '../../../code/agent-v1/ui/shared/i18n.js';
import {readDraftTranslations} from '../../../code/agent-v1/server/requirements/space/hci/dsl-translations.mjs';
import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import {randomUUID} from 'node:crypto';
const source=path.resolve('code/data/studio-roles-1216/projects');
const result=[];
for(const id of fs.readdirSync(source).filter(k=>k.startsWith('p_'))){
 const d=fs.mkdtempSync(path.join(os.tmpdir(),'aisep-inspect-roles-'));
 try{
  fs.cpSync(path.join(source,id),d,{recursive:true});
  let t=readPrototypeTrial(d);const tr=createTranslator(readDraftTranslations(d),'zh-CN');
  const start=t,ver=t.working.hash,world=t.worldHash;
  const capture=()=>{const summary=projectUnderstanding(t,t.working,tr);
   const permits=op=>!op.allowedRoles?.length||op.allowedRoles.includes(t.roleId);
   return {eligibleLocalChange:displayRequest('诊查费改为25元',t),id:t.roleId,participant:t.participant,workingMatches:t.working.hash===ver,worldMatches:t.worldHash===world,queryCount:t.queries.filter(permits).length,actionCount:t.commands.filter(permits).length,linked:t.linkedRecords?.tables.length??0,surface:t.surface?.plan.kind??(t.activity?'activity':t.timer?'timer':t.recordBoard?'board':null),facts:t.businessRules?.map(r=>r.kind)??[],summary:summary?.rows.map(r=>[r.label,r.text])};};
  const record={id,initial:capture(),roles:t.roles.map(r=>r.name),anonymousAccess:[...t.commands,...t.queries].filter(o=>!o.allowedRoles?.length).map(o=>o.id),results:[]};result.push(record);
  if(t.mode!=='role')continue;
  const candidates=t.participants??t.roles.map(({id})=>({roleId:id,number:1}));
  for(const {roleId,number} of [{roleId:null,number:1},...candidates]){
   try{t=updatePrototypeTrial(d,{}, {kind:'role',roleId,...(start.participants?{participant:number}:{}),expectedRevision:t.revision,version:t.version,requestId:randomUUID()});record.results.push(capture());}
   catch(e){record.results.push({id:roleId,error:e.code??e.name});}
  }
  const g=record.results[0];console.log(id,record.roles.join(','),'public',record.anonymousAccess.length,'initial',record.initial.linked,record.initial.surface,'guest',g.linked,g.surface,g.error,'facts',record.initial.facts.length,g.facts?.length,'tested',record.results.length);
 }finally{if(path.dirname(d)===path.resolve(os.tmpdir())&&path.basename(d).startsWith('aisep-inspect-roles-'))fs.rmSync(d,{recursive:true,force:true});}
}
console.log('totals',result.length,result.flatMap(r=>r.results).length,'changed/error',result.flatMap(r=>r.results).filter(r=>!r.workingMatches||!r.worldMatches||r.error));
fs.writeFileSync(new URL('roles.json',import.meta.url),JSON.stringify(result,null,2));

const diffs=result.flatMap(x=>x.results.filter(r=>r.error||!r.workingMatches||!r.worldMatches||r.eligibleLocalChange!==x.initial.eligibleLocalChange||JSON.stringify(r.summary)!==JSON.stringify(x.initial.summary)).map(r=>[x.id,r.id]));console.log('differences',diffs);if(diffs.length)process.exitCode=1;
