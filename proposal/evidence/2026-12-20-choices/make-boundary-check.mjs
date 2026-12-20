import {load,dir,save,hash} from './common.mjs';
import {verify} from './verify.mjs';
import {readFileSync,statSync} from 'node:fs';
import {join} from 'node:path';
import assert from 'node:assert/strict';
const version=process.argv[2]??'delivery';
assert(['boundary','reviewed','delivery'].includes(version));
const legacy=version==='boundary',final=version==='delivery';
const [allCount,focusCount]=legacy?[2066,77]:final?[2070,81]:[2069,80];
const label=legacy?'verified-final':`${version}-verified`;
const directTag=legacy?'boundary-final-direct':`${version}-direct`;
const navigationTag=legacy?'boundary-final-navigation':`${version}-navigation`;
const sampleTag=legacy?'sample-audit-verified':`${version}-samples`;
const zeroTag=legacy?'zero-final':`${version}-zero`;
const revision=verify(version),frozen=load(version),base=load(label);
assert.equal(revision,hash(JSON.stringify(frozen.files)));
assert.equal(base.revision,revision);
assert.equal(base.direct,directTag);
const digest=/^[0-9a-f]{64}$/;
const widths=[1440,1280];
const sum=(rows,key)=>rows.reduce((n,r)=>n+r[key],0);
function suite(name) {
 const log=readFileSync(join(dir,name+'.log'),'utf8');
 return Object.fromEntries([...log.matchAll(/ℹ (tests|pass|fail|skipped|cancelled|todo) (\d+)/g)].map(([,k,v])=>[k,+v]));
}
const suiteTag=final?'delivery-12':version;
if(final)assert.equal(base.suiteTag,suiteTag);
const all=suite(`suite-${suiteTag}`),focus=suite(`${version}-focus`);
assert.deepEqual(all,base.results);
assert.deepEqual(all,{tests:allCount,pass:allCount-1,fail:0,cancelled:0,skipped:1,todo:0});
assert.match(readFileSync(join(dir,`suite-${suiteTag}.log`),'utf8'),/The OS denied creating a synthetic file symlink/);
assert.deepEqual(focus,{tests:focusCount,pass:focusCount,fail:0,cancelled:0,skipped:0,todo:0});
const http=[];
for (const name of ['N1','N2','N3','N4','K1','L2','M2','words-N1','words-N4','words-S2','words-C1','teams','chain']) {
 const r=load(version+'-'+name);
 assert.equal(r.productRevision,revision);assert.equal(r.ok,true);assert.equal(r.calls,0);assert.equal(r.approved,false);
 assert.ok(r.steps.length>0);
 const denied=r.steps.filter(s=>s.actual?.status==='denied');
 for(const item of denied){assert.match(item.actual.before,digest);assert.equal(item.actual.before,item.actual.after);}
 const group={steps:r.steps.length,denials:denied.length};
 assert.deepEqual(group,base.http[name]);http.push({name,...group});
}
const pairs=tag=>{
 const data=load(`${tag}/receipt`);assert.deepEqual(data.map(r=>r.width),widths);
 for(const r of data){assert.equal(r.ok,true);assert.deepEqual(r.errors,[]);assert.deepEqual(r.models,[]);assert.deepEqual(r.replays,[]);}
 return data;
};
const ui={};
for(const kind of ['desktop','advanced','live-desktop','cards']){
 const group=pairs(version+'-'+kind);
 ui[kind]=group.map(r=>{
  if(kind==='cards'){
   assert.equal(r.steps.length,6);assert.equal(new Set(r.steps.map(s=>s.src)).size,6);assert.deepEqual(r.posts,[]);
   for(const step of r.steps){assert.equal(step.ok,true);assert.equal(step.layout.overflow,false);}
  }else{
   assert.equal(r.steps.length,r.posts.length);assert.ok(r.posts.length>0);
   for(const route of r.posts)assert.equal(route,'trials');
  }
  return {width:r.width,steps:r.steps.length,posts:r.posts.length};
 });assert.deepEqual(ui[kind],base.ui[kind]);
}
const navigation=pairs(navigationTag).map(r=>{
 assert.deepEqual(r.posts,[]);assert.deepEqual(r.steps.map(s=>[s.i,s.lang]),[[0,'zh-CN'],[1,'zh-CN'],[2,'zh-CN'],[0,'en'],[0,'zh-CN']]);
 for(const s of r.steps){assert.match(s.hash,digest);assert.equal(s.first,['action.rules.registerItem','action.rules.createPot','action.rules.createSetlist'][s.i]);}
 assert.equal(new Set(r.steps.filter(s=>s.i===0).map(s=>s.hash)).size,1);
 assert.equal(r.screens.length,r.steps.length);for(const png of r.screens)assert(statSync(join(dir,navigationTag,png)).size>0);
 return {width:r.width,steps:r.steps.length,posts:r.posts.length};
});
const direct=load(directTag+'/receipt');assert.equal(direct.length,16);
const pids=[...new Set(direct.map(r=>r.pid))];assert.equal(pids.length,8);
for(const pid of pids)assert.deepEqual(direct.filter(r=>r.pid===pid).map(r=>r.width),widths);
for(const r of direct){assert.equal(r.ok,true);assert.equal(r.overflow,false);assert.deepEqual(r.errors,[]);assert.deepEqual(r.posts,[]);assert.equal(r.url,`http://127.0.0.1:4395/?lang=zh-CN&project=${r.pid}`);}
const zero=load(zeroTag);assert.equal(zero.revision,revision);assert.equal(zero.ok,true);assert.equal(zero.model,'stub');assert.equal(zero.liveCalls,0);assert.equal(zero.generated,false);
assert.equal(zero.inputs.length,2);assert.equal(zero.issues.length,1);assert.match(zero.issues[0].message,/DIVISION_BY_ZERO/);
assert.deepEqual(zero.steps.map(s=>[s.qty,s.last.status]),[[0,'denied'],[80,'denied'],[4,'allowed'],[3,'allowed']]);
for(const s of zero.steps){assert.match(s.before,digest);assert.match(s.after,digest);assert.equal(s.before===s.after,s.last.status==='denied');}
assert.deepEqual(zero.afterRestart,[{id:'t4',share:25},{id:'t3',share:33}]);
// Replays must be a prefix of the exact real outputs, in request order.
// Do not substitute a later, better declaration for an initial sample.
const original=load('freeze').revision;
const archived=['N1','N2','N3','N4'].map(id=>{
 const files=[`fresh-${id}`];
 if(['N1','N4'].includes(id))files.push(`answerfresh-${id}`);
 const attempts=files.map(load);
 for(const a of attempts){assert.equal(a.revision,original);assert.equal(a.liveCalls,a.calls.length);}
 const calls=attempts.flatMap(a=>a.calls),source=`${version}-replay-${id}`,replay=load(source);
 assert.equal(replay.revision,revision);assert.equal(replay.liveCalls,0);assert.equal(replay.approved,false);
 assert.equal(load(`${version}-${id}`).source,source);
 assert(replay.calls.length>0);const evidence=replay.calls.map(({content},i)=>{
  assert.equal(content,calls[i]?.content,`${id} reply ${i+1}`);return hash(content);
 });
 return {id,files,source,initialRequests:calls.length,replayedReplies:evidence.length,matchedContentHashes:evidence};
});
assert.equal(sum(archived,'initialRequests'),10);assert.equal(sum(archived,'replayedReplies'),6);
const audit=load(sampleTag);assert.equal(audit.revision,revision);assert.equal(audit.liveCalls,0);
assert.deepEqual(audit.counts,load('sample-audit-final').counts);assert.deepEqual(audit.records.map(s=>s.boundaries.length),[10,0,0,9]);
for(const s of audit.records){assert(s.boundaries.length<=24);assert.equal(s.added,s.boundaries.length);assert(s.boundaries.every(b=>!b.failure));}
assert.deepEqual(audit.records[2].independent.checks.map(c=>[c.value,c.status,c.before===c.after]),[[0,'denied',true],[11,'denied',true]]);
const controls=legacy?[]:pairs(`${version}-controls`).map(r=>{
 assert.equal(r.revision,revision);assert.equal(r.nativeDraftFixture,true);
 assert.deepEqual(r.posts,['trials','trials']);assert.equal(r.steps[0][4],'allowed');
 assert.deepEqual(r.controls.map(row=>[row.i,row.role,row.action,row.shortcut]),[[0,'role.r1',1,1],[1,'role.r1',0,0],[1,null,1,1]]);
 if(final){
  assert.match(r.roleSummary[0].member,/注册设备/);assert.match(r.roleSummary[0].guest,/注册设备/);
  assert.doesNotMatch(r.roleSummary[1].member,/注册账号/);assert.match(r.roleSummary[1].guest,/注册账号/);
 }
 return {width:r.width,posts:r.posts.length,controls:r.controls,roleSummary:r.roleSummary};
});
const runs=load(`${version}-runs`);
let auditTrail;
if(final){
 const initial=suite('suite-delivery'),isolated=suite('delivery-effect-retry');
 assert.deepEqual(initial,{tests:2070,pass:2068,fail:1,cancelled:0,skipped:1,todo:0});
 assert.match(readFileSync(join(dir,'suite-delivery.log'),'utf8'),/Missing downloaded file/);
 assert.deepEqual(isolated,{tests:7,pass:7,fail:0,cancelled:0,skipped:0,todo:0});
 assert.equal(runs.length,7);assert(runs.slice(0,6).every(r=>r.exit===0));
 assert.equal(runs[6].task,'suite-delivery');assert.equal(runs[6].exit,1);
 const rerun=load('delivery-retry');assert.equal(rerun.revision,revision);assert.equal(rerun.exit,0);assert.equal(rerun.task,'suite-'+suiteTag);
 const served=load('delivery-served');assert.equal(served.revision,revision);assert.equal(served.http,200);assert.equal(served.assets.length,4);
 assert.equal(served.projects.length,8);assert(served.projects.every(p=>pids.includes(p.pid)&&p.worldMatched&&p.workingMatched));
 assert(served.assets.every(a=>a.served===frozen.files[a.key]));
 auditTrail={initial,isolated,rerun,served:'delivery-served.json',failed:'suite-delivery.log',isolatedLog:'delivery-effect-retry.log',rerunLog:'suite-delivery-12.log'};
}else if(!legacy)assert.ok(runs.length===7&&runs.every(r=>r.exit===0));
const summary={http:sum(http,'steps'),deniedUnchanged:sum(http,'denials'),firstFour:sum(http.slice(0,4),'steps'),chromeTrialPosts:sum(Object.values(ui).flat(),'posts'),cardChecks:sum(ui.cards,'steps'),directChecks:direct.length,modelsDuringTrial:0};
assert.deepEqual(summary,base.summary);assert.deepEqual(summary,{http:221,deniedUnchanged:43,firstFour:73,chromeTrialPosts:102,cardChecks:12,directChecks:16,modelsDuringTrial:0});
assert.equal(verify(version),revision);
const report={version,revision,checkedAt:new Date().toISOString(),files:Object.keys(frozen.files).length,suite:all,auditTrail,focus,summary,archived,http,ui,navigation,direct:{pids,widths,checks:direct.length,posts:0,errors:0,overflow:false},zero:{stubResponses:zero.inputs.length,liveCalls:zero.liveCalls,afterRestart:zero.afterRestart},probes:{liveCalls:audit.liveCalls,counts:audit.counts,independentScoreChecks:audit.records[2].independent},additionalBrowserPosts:sum(controls,'posts'),controls,evidence:[label+'.json',version+'-runs.json',navigationTag+'/receipt.json',directTag+'/receipt.json',zeroTag+'.json',sampleTag+'.json',...(!legacy?[version+'-controls/receipt.json']:[])]};
save(version+'-check',report,'w');console.log(revision,report.suite,report.summary,report.navigation);
