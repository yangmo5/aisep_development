// A holdout uses a hash for every tested product file, not just a git label.
import {load,hash,root,config,model,reasoningEffort} from './common.mjs';
import {readFileSync,statSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import assert from 'node:assert/strict';
export function verify(name){
 const snap=load(name);const files={};
 function verifyNode(k){const path=join(root,'code',k);if(statSync(path).isFile()){files[k]=hash(readFileSync(path));assert.equal(files[k],snap.files[k],k);return}
 for(const e of readdirSync(path,{withFileTypes:true})){if(e.isSymbolicLink()||e.name.startsWith('.')||['node_modules','__pycache__'].includes(e.name))continue;verifyNode(k+'/'+e.name)}}
 for(const k of ['studio.mjs','studio-config.mjs','agent-v1/server','agent-v1/ui','agent-v1/prompts','agent-v1/tests','software_engineering_templates','project_knowledge'])verifyNode(k);
 assert.deepEqual(files,snap.files);assert.equal(model,snap.model);assert.equal(reasoningEffort,snap.reasoningEffort);
 for(const [key,value] of Object.entries(snap.config))assert.deepEqual(config.summary[key],value);
 return snap.revision;
}
