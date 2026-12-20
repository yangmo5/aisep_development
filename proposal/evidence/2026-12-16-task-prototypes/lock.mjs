import {readFileSync,readdirSync,writeFileSync,existsSync} from 'node:fs';
import {join,relative,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {file} from './fixtures.mjs';
import assert from 'node:assert/strict';
export const sha=s=>createHash('sha256').update(s).digest('hex');
export function manifest(){
  const files={};
  for(const folder of ['code/agent-v1/server','code/agent-v1/ui','code/agent-v1/prompts','code/knowledge','code/templates','code/agent-v1/knowledge']){
    if(!existsSync(folder))continue;
    for(const entry of readdirSync(folder,{recursive:true,withFileTypes:true}).filter(e=>e.isFile()&&/\.(?:m?js|json|html|css|txt|md|svg)$/.test(e.name))){
      const path=join(entry.parentPath,entry.name);files[path.replaceAll('\\','/')]=sha(readFileSync(path));
    }
  }
  for(const path of ['code/studio-config.mjs','code/studio.mjs','code/package.json'])files[path]=sha(readFileSync(path));
  return {files,sha:sha(JSON.stringify(Object.entries(files).sort())),count:Object.keys(files).length};
}
export function verify(name='lock'){
 const before=JSON.parse(readFileSync(file(name+'.json'),'utf8')),after=manifest();assert.equal(after.sha,before.sha);return after.sha;
}
if(process.argv[2]==='--lock'){
 const m=manifest();writeFileSync(file((process.argv[3]??'lock')+'.json'),JSON.stringify({at:new Date().toISOString(),...m},null,2)+'\n',{flag:'wx'});console.log(m.count,m.sha);
}
