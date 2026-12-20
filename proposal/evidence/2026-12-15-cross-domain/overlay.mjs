import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {hash,file,put,read} from './shared.mjs';
const [prior,label,...files]=process.argv.slice(2);assert.match(prior+label,/^[A-Za-z0-9-]+$/);const target=file('../../../tmp/cross-'+label);assert.ok(!fs.existsSync(target));const base=read(prior+'.json');
for(const [rel,checksum] of Object.entries(base.files))assert.equal(hash('../../../tmp/cross-'+prior+'/'+rel),checksum);
fs.cpSync(file('../../../tmp/cross-'+prior),target,{recursive:true});const overlay={};
for(const name of files){assert.ok(Object.hasOwn(base.files,name));fs.copyFileSync(file('../../../'+name),path.join(target,name));overlay[name]=hash('../../../'+name);}
put(label+'-changes.json',{prior,label,overlay});
