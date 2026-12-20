import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import os from 'node:os';
import {computeImplementationManifest,withValidatorSnapshot} from '../server/requirements/identity.mjs';

test('one status projection can reuse a validator snapshot, but never a changed implementation or a previous request',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'aisep-implementation-'));
 const f=path.join(root,'server/requirements/input.mjs');fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,'export const n=1;');
 t.after(()=>{assert.equal(path.dirname(root),path.resolve(os.tmpdir()));fs.rmSync(root,{recursive:true,force:true})});
 const before=computeImplementationManifest({root});const n=await withValidatorSnapshot(async()=>{
   const a=computeImplementationManifest({root}),b=computeImplementationManifest({root});assert.deepEqual(a,b);
   a.modules.pop();assert.deepEqual(b,before);return b.hash;
 },{root});assert.equal(n,before.hash);
 await assert.rejects(withValidatorSnapshot(async()=>{
   computeImplementationManifest({root});fs.writeFileSync(f,'export const n=2;');return 'discard this result';
 },{root}),{code:'RELEASE_REPLAY_IMPLEMENTATION_CHANGED'});
 assert.notEqual(computeImplementationManifest({root}).hash,n);
 assert.equal(await withValidatorSnapshot(async()=>computeImplementationManifest({root}).hash,{root}),computeImplementationManifest({root}).hash);
});

test('unchanged modules are not reopened at every projection, while additions, same-length edits and removals change identity',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'aisep-module-'));
 t.after(()=>{assert.equal(path.dirname(root),path.resolve(os.tmpdir()));fs.rmSync(root,{recursive:true,force:true})});
 const directory=path.join(root,'server/requirements');fs.mkdirSync(directory,{recursive:true});
 const file=path.join(directory,'input.mjs'),other=path.join(directory,'extra.mjs');fs.writeFileSync(file,'export const n=1;');
 const old=fs.statSync(file);const manifest=()=>computeImplementationManifest({root});const read=t.mock.method(fs,'readFileSync');
 const first=manifest();for(let i=0;i<10;i++)assert.deepEqual(manifest(),first);
 assert.ok(read.mock.calls.filter(c=>c.arguments[0]===file).length<=2,'unchanged files should only require a cheap fingerprint check');
 fs.writeFileSync(other,'export {}');const second=manifest();assert.notEqual(first.hash,second.hash);
 fs.unlinkSync(other);assert.equal(manifest().hash,first.hash);
 fs.writeFileSync(file,'export const n=2;');fs.utimesSync(file,old.atime,old.mtime);const third=manifest();assert.notEqual(first.hash,third.hash);
 fs.renameSync(file,other);fs.writeFileSync(file,'export const n=3;');fs.unlinkSync(other);fs.utimesSync(file,old.atime,old.mtime);
 assert.notEqual(third.hash,manifest().hash);
});

test('a later read checks the bytes even if its backing store reports unchanged metadata',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'aisep-epoch-'));
 const file=path.join(root,'server/requirements/input.mjs');fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,'export const n=1;');
 t.after(()=>{assert.equal(path.dirname(root),path.resolve(os.tmpdir()));fs.rmSync(root,{recursive:true,force:true})});
 const read=fs.readFileSync;let generation=1;
 t.mock.method(fs,'readFileSync',(name,...args)=>name===file?Buffer.from(`export const n=${generation};`):read(name,...args));
 const manifest=()=>computeImplementationManifest({root}).hash;
 const first=manifest();await Promise.resolve();generation=2;
 const second=manifest();assert.notEqual(second,first,'an independent audit must see the new implementation');
 generation=3;const third=await withValidatorSnapshot(async()=>manifest(),{root});
 assert.notEqual(third,second,'the first snapshot for a new request must be fresh');
 await assert.rejects(withValidatorSnapshot(async()=>{manifest();generation=4;},{root}),{code:'RELEASE_REPLAY_IMPLEMENTATION_CHANGED'});
 assert.notEqual(manifest(),third);
});
