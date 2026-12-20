// Read saved observations and assertions without starting a service, calling the model or changing trial data.
import fs from 'node:fs';
import assert from 'node:assert/strict';
const read=name=>fs.readFileSync(new URL(name,import.meta.url),'utf8').replace(/^\uFEFF/,'');
const data=name=>JSON.parse(read(name+'.json'));
const clinic=data('clinic-browser'),roles=data('roles-browser'),lang=data('language-browser'),txn=data('transaction');
assert.ok(clinic.simulation&&roles.simulation&&txn.simulated);
assert.deepEqual(clinic.base.bills,[80,70]);assert.equal(clinic.base.stock,7);
assert.deepEqual(clinic.adopted.bills,clinic.base.bills);assert.equal(clinic.adopted.stock,clinic.base.stock);
assert.notEqual(clinic.base.version,clinic.adopted.version);assert.equal(clinic.final.version,clinic.adopted.version);
assert.deepEqual(clinic.observations.map(x=>[x.end,x.status,x.stock,x.worldChanged]),[
 ['12:00','allowed',6,true],['13:00','denied',6,false],['12:59','allowed',6,true],['14:00','denied',6,false]
]);
for(const x of clinic.observations)assert.deepEqual(x.amounts,[80,70,85]);
assert.equal(txn.checks.length,13);assert.equal(txn.staleRejected,true);assert.equal(txn.unmatchedRejected,3);
for(const r of txn.checks){assert.equal(r.old,80);if(r.status==='denied'){assert.equal(r.unchanged,true);assert.equal(r.amount,null);}}
assert.deepEqual(txn.checks.filter(x=>x.status==='allowed').map(x=>x.amount),[85,85,85,91,88,85]);
const [forum,print,water]=roles.records;
assert.deepEqual([forum.publish,forum.own,forum.unchanged,forum.other,forum.hidden],['allowed','denied',true,'allowed','allowed']);
assert.deepEqual([print.before,print.material,print.after],['denied','allowed','allowed']);
assert.deepEqual([water.goal,water.remaining,water.restored],[1800,1550,true]);
assert.deepEqual([lang.draft,lang.filter,lang.sameWorld,lang.first,lang.again],['restored','restored',true,0,0]);
assert.deepEqual(lang.posts,['dsl-translations','dsl-translations']);
assert.ok([...clinic.posts,...roles.posts].every(x=>['linked-display','trials'].includes(x)));
const real=data('translation-provider').data;
assert.deepEqual(real.map(r=>[r.calls,r.added]),[[1,7],[0,0]]);
const usage=real[0].usage;assert.equal(usage.prompt_tokens+usage.completion_tokens,usage.total_tokens);
assert.deepEqual([usage.prompt_tokens,usage.completion_tokens,usage.total_tokens,real[0].elapsed,real[1].elapsed],[207,277,484,1805,32]);
const desktop=data('desktop'),archive=data('archive');assert.equal(desktop.posts,0);assert.equal(desktop.results.length,16);
for(const [width,height] of [[1280,800],[1440,900]]){
 const set=desktop.results.filter(x=>x.width===width&&x.height===height);assert.equal(new Set(set.map(x=>x.id)).size,8);
 for(const x of set){const img=fs.readFileSync(new URL(x.file,import.meta.url));assert.equal(img.readUInt32BE(16),width);assert.equal(img.readUInt32BE(20),height);assert.ok(x.rows>0);}
 const tx=set.find(x=>x.id.endsWith('_9c0f43'));assert.equal(tx.version,clinic.base.version);assert.equal(tx.world,clinic.base.world);
}
assert.equal(archive.length,81);assert.equal(archive.filter(x=>x.rows&&x.english&&x.stale).length,78);assert.equal(archive.filter(x=>x.error==='TRIAL_SPACE_MISSING').length,3);
const log=read('regression-final.log');for(const s of ['tests 1426','pass 1425','fail 0','skipped 1','denied creating a synthetic file symlink'])assert.ok(log.includes(s),s);
console.log('Verified saved evidence for the clinic, forum, printing, water, translation, 16 desktop views, 81 archived projects and full regression.');
