import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import assert from 'node:assert/strict';
const root=path.resolve(import.meta.dirname,'../../..'),dir=import.meta.dirname;
const load=f=>JSON.parse(fs.readFileSync(path.resolve(dir,f+'.json'),'utf8')),hash=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const locked=hash(path.join(dir,'plan.json'));assert.equal(locked,'269da243fdda903401fddecf76ea0c3331dbaeebccfcd0625a62aa44b16fe75f');
const plan=load('plan');assert.equal(hash(path.join(dir,'../2026-12-15-model-freedom/final-runtime.zip')),plan.baseline);
for(const label of ['candidate','final-runtime']){const manifest=load(label);assert.equal(hash(path.join(dir,label+'.zip')),manifest.baseline);assert.equal(Object.keys(manifest.files).length,1011);
 if(process.argv.includes('--current')&&label==='final-runtime')for(const [p,v]of Object.entries(manifest.files))assert.equal(hash(path.join(root,p)),v,p);
}
const groups={},seen=new Set();let total=0,calls=0,unknown=0;
for(const f of fs.readdirSync(dir).filter(f=>f.endsWith('.json'))){const r=load(f.slice(0,-5));if(!r.locked||f==='usage.json')continue;
 assert.equal(r.locked,locked);const {arm,key,index,events}=r;assert.equal(f,`${arm}-${key}-${index}.json`);if(plan.cases[key])assert.equal(r.text,plan.cases[key][index]);
 assert.equal(r.total,events.reduce((s,e)=>s+e.usage.total_tokens,0));assert.ok(events.length<=15&&r.total<=145000);
 for(const event of events){assert.equal(event.http,200);assert.equal(event.model,plan.model);assert.equal(event.effort,plan.reasoning);assert.ok(['tool_calls','stop'].includes(event.stop));assert.equal(event.responseModel,plan.model);if(arm!=='old')assert.equal(event.maxTokens,null);}
 const group=groups[arm]??={calls:0,tokens:0};group.calls+=events.length;group.tokens+=r.total;
 calls+=events.length;total+=r.total;unknown+=r.unknown;seen.add(f);
}
assert.equal(unknown,0);assert.equal(calls,55);assert.equal(total,386744);
const phases={};for(const [tag,arm]of [['live','new'],['metered','new'],['release','new'],['repeat','dev3']]){
 const phase=phases[tag]={};for(const k of ['L','R']){const r=load(`${tag}-${k}`);assert.ok(r.pass&&r.initialPass&&r.change1&&r.change2&&r.simulatedAdoption&&r.liveModel);assert.equal(r.builds,0);assert.deepEqual(r.errors,[]);assert.equal(r.unexpected,0);
 const a=[load(`${arm}-${k}-0`),...['1','2'].map(i=>load(`${tag==='live'?'new':tag}-${k}-${i}`))];assert.ok(a.every(e=>e.id===r.id));assert.deepEqual(a.map(e=>e.status),['prototype','adopted-in-simulation','adopted-in-simulation']);assert.equal(a[0].prompt,'unified/1');
 if(tag!=='live')assert.deepEqual(a.map(e=>e.events.length),k==='L'?[1,0,1]:[1,1,1]);
 if(k==='R'){const reads=r.steps.filter(s=>s.visible);assert.deepEqual(reads.map(x=>x.visible.length),[2,2,1]);assert.ok(reads.every(s=>s.rejected==='denied'&&s.noChange));assert.equal(a[1].rule.kind,'filter');assert.equal(a[2].rule.kind,'visibility');}
 else{assert.equal(a[2].rule.order,'desc');assert.ok(r.steps.find(s=>s.name==='list2-3').text.includes('· 3'))}
 phase[k]={requests:a.reduce((sum,e)=>sum+e.events.length,0),tokens:a.reduce((sum,e)=>sum+e.total,0),ms:a.map(e=>e.readyMs),firstActionMs:r.firstActionMs,firstTrialMs:r.initialTrialMs};}}
assert.equal(load('old-L-0').cut,'calls');assert.equal(load('old-R-0').status,'prototype');assert.ok(load('oldCheck').steps.some(s=>s.text.includes('DATA_UNAVAILABLE')));
for(const f of ['direct-L-verify','direct-R-final']){const d=load(f);assert.deepEqual(d.steps.map(x=>x.pass),[true,true,true]);assert.deepEqual(d.errors,[])}
assert.deepEqual(load('browser').changed,[]);assert.equal(load('legacy').duplicate.at(-1).status,'denied');assert.deepEqual(load('legacy').control.at(-1).claimed,['红伞']);
for(const name of ['devcheck-A','devcheck-B','permission-E','birds-D','sample-F','sample-G'])assert.equal(load(name).pass,true);
const draw=load('draw2');assert.equal(new Set(draw.views.slice(1,4).map(v=>v.match(/本轮抽中\n([^\n]+)\n/)[1])).size,3);assert.match(draw.views.at(-1),/新一轮/);assert.match(draw.reload,/已载入 3/);
const desktop=load('desktop');assert.equal(desktop.views.length,12);assert.ok(desktop.views.every(x=>x.pass&&!x.overflow));assert.deepEqual(desktop.modelOrBuildPosts,[]);assert.deepEqual(desktop.errors,[]);
assert.equal(load('journey').pass,true);assert.equal(Object.keys(load('showcase').projects).length,6);const log=fs.readFileSync(path.join(dir,'full-final.log'),'utf8');assert.match(log,/pass 1160[\s\S]+fail 0[\s\S]+skipped 1/);
const summary={scope:'Every recorded live call, including development, retries on distinct copies and failures. The phase rows reuse the initial projects where stated and are not additive.',locked,calls,total,unknown,groups,phases,price:null};
if(process.argv.includes('--save'))fs.writeFileSync(path.join(dir,'usage.json'),JSON.stringify(summary,null,2)+'\n',{flag:'wx'});else assert.deepEqual(load('usage'),summary);
console.log({orderedReceipts:seen.size,calls,total,unknown,final:phases.repeat,desktop:desktop.views.length});

