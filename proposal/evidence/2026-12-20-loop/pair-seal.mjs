import {load,save,hash,dir} from './common.mjs';import {verify} from './verify.mjs';import {readFileSync} from 'node:fs';import {join} from 'node:path';import assert from 'node:assert/strict';
const [mode,...authors]=process.argv.slice(2);assert.equal(authors.length,2);
const read=n=>readFileSync(join(dir,n+'.md'),'utf8');
const items=authors.flatMap(a=>{assert(load(a).status==='SUCCESS');const raw=read(a);const data=JSON.parse(raw.slice(raw.indexOf('{'),raw.lastIndexOf('}')+1));return data.items.map(item=>({...item,author:a}));});
assert.deepEqual(items.map(i=>i.key),['L1','L2','L3','K1','K2','K3']);
if(mode==='seal'){
 const criteria=read('pair-review'),revision=verify('candidate18');assert(items.every(item=>criteria.includes(item.key)));
 const hashOf=hash(JSON.stringify(items));save('pair6',{at:new Date().toISOString(),protocol:hash(read('protocol-next')),criteria:hash(criteria),revision,authors,items,seal:hashOf});console.log('sealed',hashOf);
}else console.log(items);
