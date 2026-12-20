import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';
const tag=process.argv[2];assert.match(tag,/^[a-z][a-z0-9-]*$/);const dest=path.resolve('tmp/eng-frozen-'+tag+'/code');assert.ok(!fs.existsSync(dest));
const targets=['agent-v1/server','agent-v1/ui','agent-v1/prompts','agent-v1/skills','agent-v1/runtime-dependencies','agent-v1/rilc','agent-v1/demo','lib','software_engineering_templates','project_knowledge','docs/ui','studio-config.mjs','studio.mjs','package.json','skills'];
const included=[],skipped=[],sha=createHash('sha256');let files=0;
for(const entry of targets){const source=path.resolve('code',entry);if(!fs.existsSync(source)){skipped.push(entry);continue;}
 fs.cpSync(source,path.join(dest,entry),{recursive:true,filter:f=>{const stat=fs.lstatSync(f);if(stat.isSymbolicLink()||/^\.env|^(node_modules|\.git|\.invocations|\.DS_Store)$/.test(path.basename(f)))return false;if(stat.isFile()){sha.update(path.relative(path.resolve('code'),f));sha.update(fs.readFileSync(f));files++}return true;}});included.push(entry);}
const setting={tag,created:new Date().toISOString(),included,skipped,files,sha:sha.digest('hex')};fs.writeFileSync(path.join(import.meta.dirname,'frozen-'+tag+'.json'),JSON.stringify(setting,null,2),{flag:'wx'});console.log(files,skipped);
