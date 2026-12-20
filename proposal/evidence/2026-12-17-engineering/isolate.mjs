import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';
const name=process.argv[2];assert.match(name,/^[a-z][a-z0-9-]*$/);
const list=JSON.parse(fs.readFileSync(new URL('baseline.json',import.meta.url))).snapshot;
const dest='code/data/studio-engineering-1217'+name;assert.ok(!fs.existsSync(dest));
for(const row of list){const p=row.project;assert.match(p,/^p_\d+_[a-f0-9]+$/);fs.cpSync('code/data/studio-roles-1216/projects/'+p,dest+'/projects/'+p,{recursive:true,filter:file=>!fs.lstatSync(file).isSymbolicLink()&&!path.basename(file).startsWith('.env')});}
console.log(dest,list.length);
