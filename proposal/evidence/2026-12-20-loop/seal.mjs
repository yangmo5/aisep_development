// Fixed provenance of blind prompts. Nothing in the product imports this file.
import {load,save,hash,dir} from './common.mjs';
import {readFileSync} from 'node:fs';import {join} from 'node:path';import assert from 'node:assert/strict';
import {verify} from './verify.mjs';
const [name='blind12',...args]=process.argv.slice(2),tags=args.length?args:['carbon9','carbon10b','carbon11','carbon12'],groups='MDSV';
assert.equal(tags.length,4);const authors=[],items=[];
const read=name=>readFileSync(join(dir,name),'utf8').replace(/^\uFEFF/,'');
for(const [i,tag] of tags.entries()){
 const author=load(tag);assert.equal(author.status,'SUCCESS');assert.equal(author.continued,undefined);
 const raw=read(tag+'.md'),content=raw.trim().replace(/^```(?:json)?\s*/iu,'').replace(/\s*```$/u,'');const data=JSON.parse(content);assert.equal(data.items.length,3);
 for(const [n,item] of data.items.entries()){assert.equal(item.key,groups[i]+(n+1));assert.equal(typeof item.first,'string');assert(item.first.length>6);assert(Array.isArray(item.checks));assert(Array.isArray(item.facts));items.push(item);}
 authors.push({tag,model:author.model,hash:hash(raw),end:author.end,promptHash:hash(read(tag+'.txt')),id:author.conversation_id});
}
assert.equal(new Set(authors.map(a=>a.id)).size,4);const revision=verify('candidate10');
const hashes=Object.fromEntries(['protocol12.md','blind-review.md','holdout.mjs','verify.mjs'].map(f=>[f,hash(read(f))]));
save(name,{revision,authors,hashes,freeze:new Date().toISOString(),items});console.log(name,revision,items.map(i=>i.key+' '+i.title));
