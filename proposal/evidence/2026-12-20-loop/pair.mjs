import {spawnSync} from 'node:child_process';import {join} from 'node:path';import {existsSync} from 'node:fs';import assert from 'node:assert/strict';import {dir,hash,load} from './common.mjs';import {verify} from './verify.mjs';
const [stage,...keys]=process.argv.slice(2),dataset='pair6',version='candidate18';assert(['ask','reply'].includes(stage));
const data=load(dataset);assert.equal(data.revision,verify(version));assert.equal(data.seal,hash(JSON.stringify(data.items)));
for(const key of keys){
 const i=data.items.findIndex(item=>item.key===key);assert(i>=0);
 for(const [prefix,mode] of (i%2?[['pi','intent'],['pu','unified']]:[['pu','unified'],['pi','intent']])){
 const first=prefix+'-'+key,reply=stage==='reply',tag=reply?prefix+'-q'+key:first;
 if(reply&&!load(first).turns[0]?.questions?.length)continue;
 assert(!existsSync(join(dir,tag+'.json')));if(reply)assert(existsSync(join(dir,first+'-answers.json')));
 const r=spawnSync(process.execPath,[join(dir,'pair-run.mjs'),tag,key,version,reply?'continue:'+first:'live',reply?first+'-answers':'none',dataset,mode],{stdio:'inherit'});
 if(r.status!==0&&!existsSync(join(dir,tag+'.json')))throw r.error??Error('runner failed');
 const row=load(tag);console.log(new Date().toISOString(),row.tag,row.combined,row.failure?.error??row.error??'',row.turns.at(-1)?.code??'');
 if(r.signal||r.error)throw r.error??Error(r.signal);
 }
}
verify(version);
