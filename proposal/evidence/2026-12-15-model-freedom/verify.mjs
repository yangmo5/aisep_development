// Offline. No service, provider, model responses with private reasoning, project data or Studio configuration needed.
import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import assert from 'node:assert/strict';import {execFileSync} from 'node:child_process';
const root=import.meta.dirname,buf=n=>fs.readFileSync(path.join(root,n)),read=n=>JSON.parse(buf(n)),hash=n=>crypto.createHash('sha256').update(buf(n)).digest('hex');
const plan=read('plan.json'),lock=hash('plan.json');assert.equal(lock,'fc28ab9d5e993d93365855c790fa441021d62ca4785391638ee57be7a2fa0d91');
const receipt=(a,k,s='first')=>read(`${a}-${k}-${s}.json`);
const keys=Object.keys(plan.cases);assert.deepEqual(keys,['I','N','L','R']);
const stages={direct:['INLR','INLR'],old:['INLR','N'],new:['INLR','NR'],repair:['I','IR'],candidate:['IL','IL']};
const totals={},trials=[];
const init=()=>({calls:0,prompt:0,cached:0,completion:0,reasoning:0,total:0,requestMs:0,toolRounds:0,omitted:0,unknown:0});totals.all=init();
for(const [arm,sets] of Object.entries(stages)){
 totals[arm]=init();
 for(const [i,stage] of ['first','change'].entries())for(const key of keys){
  const file=`${arm}-${key}-${stage}.json`;if(!sets[i].includes(key)){assert.ok(!fs.existsSync(path.join(root,file)));continue;}
  const s=read(file);assert.equal(s.locked,lock);assert.equal(s.input,plan.cases[key][i?'change':'input']);assert.deepEqual([s.arm,s.key,s.stage],[arm,key,stage]);assert.deepEqual(s.limits,plan.limits);assert.ok(s.finished&&s.events.length<=15&&s.total<=145000);assert.deepEqual(s.failures,[]);assert.equal(s.unknown,0);assert.ok(!s.builds);
  if(i&&arm!=='direct')assert.equal(s.id,receipt(arm==='repair'&&key==='R'?'new':arm,key).id);
  const row=init();for(const e of s.events){
   assert.equal(e.model,'deepseek-flash');assert.equal(e.responseModel,e.model);assert.equal(e.effort,'high');assert.equal(e.http,200);assert.ok(['stop','tool_calls'].includes(e.stop));assert.match(e.hash,/^[0-9a-f]{64}$/);assert.ok(e.atMs+e.ms<=480000);
   const text=`${arm}-${key}-${stage}-${e.call}.txt`;if(fs.existsSync(path.join(root,text)))assert.equal(hash(text),e.answerHash);
   if(arm==='direct')assert.equal(e.maxTokens,null);
   if(arm==='old')assert.ok(e.maxTokens>0);if(arm==='new')assert.equal(e.maxTokens,e.call===1?4096:null);
   if(arm==='candidate')assert.equal(e.maxTokens,!i&&e.call===1?4096:null);
   const u=e.usage;assert.equal(u.total_tokens,u.prompt_tokens+u.completion_tokens);row.prompt+=u.prompt_tokens;row.completion+=u.completion_tokens;row.total+=u.total_tokens;row.cached+=u.prompt_cache_hit_tokens;row.reasoning+=u.completion_tokens_details.reasoning_tokens;row.calls++;row.omitted+=+(e.maxTokens===null);row.toolRounds+=+(e.stop==='tool_calls');row.requestMs+=e.ms;
  }
  assert.equal(row.total,s.total);assert.ok((s.readyMs??s.responseMs??0)<480000);if(s.cut)assert.equal(s.cut,'calls');
  for(const key of Object.keys(row))for(const scope of [arm,'all'])totals[scope][key]+=row[key];
  trials.push({file,arm,key,stage,status:s.status??'no-preview',cut:s.cut??null,readyMs:s.readyMs??null,responseMs:s.responseMs??null,...row});
 }
}
assert.deepEqual(Object.values(totals).map(t=>[t.calls,t.total]),[[115,947924],[8,162002],[54,384558],[46,344692],[3,29452],[4,27220]]);
assert.equal(totals.new.omitted,42);assert.equal(totals.all.unknown,0);
for(const [a,k]of [['old','I'],['old','R'],['new','I']]){const s=receipt(a,k);assert.equal(s.status,'blocked');assert.equal(s.events.length,15);assert.equal(s.cut,'calls');}
for(const key of keys)for(const stage of ['first','change']){
 const q=read(`direct-${key}-ops-${stage}.json`);assert.equal(q.pass,true);assert.equal(q.locked,lock);assert.equal(q.receipt.receiptSha256,hash(`direct-${key}-${stage}.json`));
}
assert.equal(read('direct-summary.json').totals.both.checks,87);assert.equal(read('direct-summary.json').counts.emptyBeforeInput,3);
for(const [id,first,change]of [['old-N',true,false],['old-L',false,null],['new-L',false,null]]){const r=read(id+'-check.json');assert.equal(r.firstPass,first);assert.equal(r.changePass,change);assert.ok(r.originalUnchanged&&!r.modelCalls&&!r.builds);}
for(const [id,first,change]of [['new-N',true,true],['new-R',true,false],['repair-I',true,false],['candidate-I',true,true],['candidate-L',true,true]]){
 const r=read(id+'-check.json');assert.equal(r.first,first);assert.equal(r.change,change);assert.equal(r.trialCalls,0);assert.equal(r.builds,0);if(id!=='repair-I')assert.deepEqual(r.errors,[]);
}
assert.equal(read('repair-I-first.json').replay.tokens,receipt('new','I').events[0].usage.total_tokens);const replay=read('view-replay.json');assert.ok(replay.pass&&!replay.realCalls);assert.equal(replay.original,receipt('repair','I','change').events[0].answerHash);assert.ok(read('repair-R-check.json').pass);
const show=read('showcase-verified.json');assert.equal(show.tests.length,8);assert.deepEqual(show.errors,[]);assert.ok(show.legacy.opened);for(const width of [1440,1280])for(const key of keys){
 const q=show.tests.find(q=>q.key===key&&q.size.width===width);assert.ok(q.passed&&!q.overflow);assert.deepEqual(q.messages,[plan.cases[key].input,plan.cases[key].change]);const b=buf(`showcase-verified-${width}-${key}.png`);assert.deepEqual([b.readUInt32BE(16),b.readUInt32BE(20)],[width,q.size.height]);
 if(key==='I'){assert.equal(q.bars[0].width/q.bars[1].width,2);assert.match(q.bars[0].label,/白云/);}
 if(key==='L')assert.deepEqual(q.rows,['西厅\n参展作品 · 1','东厅\n参展作品 · 2']);
 if(key==='N')assert.deepEqual(q.rows,['漂洗液\n摄氏温度 · 2.75\n备注 · 试样','定影液\n摄氏温度 · 0.00','显影液\n摄氏温度 · -1.25']);
 if(key==='R'){assert.deepEqual(q.visitor,['手套']);assert.deepEqual(q.staff,['手套','红伞\nClaimed']);}
}
assert.deepEqual(read('studio-smoke.json').calls.map(c=>c.max),[4096,null,null,null]);assert.deepEqual(read('studio-smoke.json').errors,[]);
const reg=buf('regression-final.log').toString();for(const msg of ['tests 1157','pass 1156','fail 0','skipped 1','The OS denied creating a synthetic file symlink'])assert.ok(reg.includes(msg));
execFileSync('python',[path.join(root,'archive.py'),'--verify'],{stdio:'inherit'});execFileSync(process.execPath,[path.join(root,'host/verify.mjs')],{stdio:'inherit'});
const report={locked:lock,totals,trials};if(process.argv[2]==='--write-totals')fs.writeFileSync(path.join(root,'usage.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});else{
 assert.deepEqual(read('usage.json'),report);const index=read('manifest.json');for(const [p,h]of Object.entries(index.files)){assert.ok(!p.includes('..')&&!path.isAbsolute(p));assert.equal(hash(p),h,p);}console.log('Verified files',Object.keys(index.files).length);
}
console.log(JSON.stringify(totals,null,2));
