import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {hash,hashBytes} from './hash.mjs';
export const implementationRoot=fileURLToPath(new URL('../../',import.meta.url));
export function captureImplementationManifest(root=implementationRoot,{mode='source_observation'}={}){
 const files={};
 const collect=relative=>{const full=path.join(root,relative);if(!fs.existsSync(full))return;for(const entry of fs.readdirSync(full,{withFileTypes:true})){const child=relative+'/'+entry.name;if(entry.isDirectory())collect(child);else if(entry.isFile())files[child]=hashBytes(fs.readFileSync(path.join(root,child)));}};
 for(const relative of ['server','ui','rilc','prompts'])collect(relative);
 return {schema:'aisep-implementation-snapshot/1',mode,files,buildHash:hash(files)};
}
export function verifyImplementationManifest(manifest,root=implementationRoot){
 if(manifest?.schema!=='aisep-implementation-snapshot/1'||!manifest.files||manifest.buildHash!==hash(manifest.files))throw new Error('CONTRACT_STALE: missing or invalid actual implementation manifest');
 const current=captureImplementationManifest(root,{mode:manifest.mode});if(current.buildHash!==manifest.buildHash)throw new Error('CONTRACT_STALE: pinned implementation bytes differ');return structuredClone(manifest);
}
