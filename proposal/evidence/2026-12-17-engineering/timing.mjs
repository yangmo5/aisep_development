import assert from 'node:assert/strict';import path from 'node:path';import fs from 'node:fs';
const [tag,project='9c0f43',port='4367']=process.argv.slice(2);assert.match(tag,/^[a-z0-9-]+$/);assert.match(project,/^[0-9a-f]+$/);assert.match(port,/^\d+$/);
const target='http://127.0.0.1:'+port+'/api/projects/p_20261216_'+project,measure=[];
for (const route of ['lifecycle','deployment','lifecycle']){
 const now=Date.now();const r=await fetch(target+'/'+route),j=await r.json();const row={route,ms:Date.now()-now,http:r.status,status:j.deployment?.status||j.status,revision:j.deployment?.revision||j.revision,open:j.permittedActions?.openSystem};measure.push(row);console.log(row);assert.equal(row.status,'running');
}
fs.writeFileSync(path.join(import.meta.dirname,tag+'.json'),JSON.stringify(measure,null,2),{flag:'wx'});
