// Scheduled locally once per manually requested group; never retry or replace.
import {spawnSync} from 'node:child_process';import {join} from 'node:path';import {existsSync} from 'node:fs';import assert from 'node:assert/strict';import {dir,load} from './common.mjs';import {verify} from './verify.mjs';
const [prefix,version,mode,stage,...keys]=process.argv.slice(2);assert.match(prefix,/^[a-zA-Z0-9_-]+$/);assert(['ask','reply'].includes(stage));const dataset='blind12';const data=load(dataset);if(prefix==='blind')assert.equal(data.revision,verify(version));
for(const key of keys){
 assert(data.items.some(i=>i.key===key));const first=prefix+'-'+key,reply=stage==='reply',tag=reply?prefix+'-q'+key:first;assert(!existsSync(join(dir,tag+'.json')));
 if(reply)assert(existsSync(join(dir,first+'-answers.json')));
 const r=spawnSync(process.execPath,[join(dir,'holdout.mjs'),tag,key,version,reply?'continue:'+first:'live',reply?first+'-answers':'none',dataset,mode],{stdio:'inherit'});
 if(r.status!==0&&!existsSync(join(dir,tag+'.json')))throw r.error??Error('runner failed');
 const row=load(tag);console.log(new Date().toISOString(),row.tag,row.combined,row.failure?.error??row.error??'',row.turns.at(-1)?.code??'');
 if(r.signal||r.error)throw r.error??Error(r.signal);
}
verify(version);
