import {readPrototypeTrial} from '../../../code/agent-v1/server/requirements/space/hci/prototype-trials.mjs';
import {readDraftTranslations} from '../../../code/agent-v1/server/requirements/space/hci/dsl-translations.mjs';
import {createTranslator} from '../../../code/agent-v1/ui/shared/i18n.js';
import {projectUnderstanding} from '../../../code/agent-v1/ui/studio/trial-guide.js';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
const results=[],seen=new Set();
for(const group of ['roles-1216','business-1216','task-1216-showcase','cross-showcase','clarification-showcase','activities-showcase','unified-showcase','effects-showcase','interaction-showcase']){
 const root='code/data/studio-'+group+'/projects/';if(!fs.existsSync(root))continue;
 for(const id of fs.readdirSync(root)){
  if(seen.has(id)||!id.startsWith('p_'))continue;seen.add(id);
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'aisep-role-check-'));
  try{
   fs.cpSync(root+id,dir,{recursive:true});
   const t=readPrototypeTrial(dir);const zh=createTranslator(readDraftTranslations(dir),'zh-CN');
   const out=projectUnderstanding(t,t.working,zh),en=projectUnderstanding(t,t.working,createTranslator(null,'en'));
   const kind=t.surface?.plan.kind??(t.activity?'activity':t.linkedRecords?'linked':t.recordBoard?'board':t.timer?'timer':'other');
   results.push({group,id,kind,rows:out?.rows.length??0,english:!!en,stale:projectUnderstanding(t,{...t.working,revision:t.working.revision+1},zh)===null});
   console.log(id,kind,out?.rows.slice(0,2).map(r=>r.label+' '+r.text.slice(0,62)).join(' / '));
  }catch(e){results.push({group,id,error:e.code??e.name});console.log(id,e.code??e.name,e.message.slice(0,68));}finally{fs.rmSync(dir,{recursive:true,force:true});}
 }
}
fs.writeFileSync(new URL('./archive.json',import.meta.url),JSON.stringify(results,null,2));
console.log(results.length,results.filter(x=>x.rows&&x.english&&x.stale).length);
