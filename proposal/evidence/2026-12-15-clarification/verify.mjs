// Read the saved receipts only. No requests, model calls or project writes.
import {readFileSync,statSync} from 'node:fs';
import {strict as assert} from 'node:assert';
const file = name => new URL(name,import.meta.url);
const text = name => readFileSync(file(name),'utf8');
const json = name => JSON.parse(text(`${name}.json`));
const exists = name => assert.ok(statSync(file(name)).size > 0, name);
const clean = r => {assert.equal(r.ok,true);assert.deepEqual(r.errors,[]);};
const live=json('live'), retest=json('retest');
const step=(r,key)=>r.steps.find(s=>s.key===key);
const sums=rows=>['input','output','total'].map(k=>rows.reduce((s,row)=>s+row[k],0));
for(const [r,count,total] of [[live,16,80829],[retest,5,33734]]){
  assert.equal(r.model,'deepseek-flash');assert.equal(r.effort,'high');
  assert.equal(r.calls.length,count);assert.equal(sums(r.calls)[2],total);
  for(const c of r.calls){assert.equal(c.error,undefined);assert.equal(c.input+c.output,c.total);assert.ok(c.ms>=0);}
  for(const s of r.steps){
    assert.equal(s.error,undefined);assert.equal(s.calls,r.calls.filter(c=>c.phase===s.key).length);
    assert.ok(s.questions.length<=4);
    for(const tr of s.translations){
      const q=s.questions.find(q=>q.id===tr.id);
      assert.deepEqual(q.options.map(o=>o.id).sort(),tr.zhCN.options.map(o=>o.id).sort());
    }
  }
  assert.equal(step(r,'approval').calls,0);assert.deepEqual(step(r,'approval').questions.map(q=>q.id),['approval-equality']);
  assert.equal(step(r,'answer').status,'prototype');assert.equal(r.threshold,100000);
  assert.equal(step(r,'feedback').status,'clarification');assert.equal(r.unchanged,true);
}
assert.equal(step(live,'water').status,'prototype');assert.equal(step(live,'water').questions.length,0);
assert.deepEqual(step(live,'library').questions.map(q=>q.id),['gap.admin-approval-policy','gap.overdue-borrowing-policy']);
assert.equal(step(live,'feedback').input.text,step(retest,'feedback').input.text);
assert.match(step(live,'feedback').translations[0].zhCN.question,/1000/);
assert.deepEqual(step(retest,'feedback').questions.map(q=>q.id),['gap.three-tier.boundaries','gap.three-tier.approvers']);
const b=json('boundary-report'),m=json('multi-report'),c=json('continuation-report');
for(const report of [b,m,c]){clean(report);assert.ok(report.synthetic);assert.equal(report.externalCalls,0);}
assert.match(json('before-report').error,/only the conversation/);assert.match(json('images-before-report').error,/1 !== 2/);
assert.deepEqual(b.steps.map(s=>[s.choice,...s.states]),[['review','待付款','待审批','待审批'],['direct','待付款','待付款','待审批']]);
assert.equal(b.fixtureResponses,2);assert.equal(m.trialUnchanged,true);assert.equal(m.steps.length,7);
assert.deepEqual(m.answers.map(a=>a.questionId),['approval','overdue','limit','renew']);assert.equal(m.answers[2].text,'普通读者 3 本\n教师 8 本');
assert.equal(m.feedback.intent,'confirm-feedback');assert.equal(c.steps.length,4);
assert.equal(c.pending.original,c.pending.actual);assert.notEqual(c.pending.original,c.pending.proposed);
assert.equal(c.location,'FEEDBACK_TARGET_AMBIGUOUS');assert.equal(c.lastStatus,'blocked');
const list=json('showcase'), views=json('views'),old=json('existing-projects');
clean(views);assert.deepEqual(views.posts,[]);assert.equal(views.views.length,16);assert.equal(old.length,16);
assert.equal(list.length,12);assert.equal(new Set(list.map(row=>row.id)).size,12);
for(const row of list){
  assert.equal(row.url,`http://127.0.0.1:4339/?lang=zh-CN&project=${row.id}`);
  for(const width of [1280,1440]){
    if(row.key.startsWith('activity-')){
      const v=old.find(v=>v.id===row.id&&v.width===width);assert.ok(v?.title);
      assert.deepEqual([...v.errors,...v.posts,...v.clips],[]);assert.ok(v.overflow<=1);assert.equal(v.chatControls,0);
    }else for(const locale of ['zh-CN','en']){
      const v=views.views.find(v=>v.key===row.key&&v.width===width&&v.locale===locale);
      assert.equal(v.height,width===1280?800:900);assert.equal(v.questions.length,({library:2,feedback:2,boundary:1,water:0})[row.key]);
      if(v.questions.length)exists(`view-${row.key}-${width}-${locale}.png`);
    }
  }
}
for(const [name,tests,pass,skipped] of [['targeted-final',289,289,0],['regression-final',853,852,1]]){
  const log=text(`${name}.log`);
  for(const [key,n] of Object.entries({tests,pass,fail:0,cancelled:0,skipped,todo:0}))assert.match(log,new RegExp(`^ℹ ${key} ${n}\\r?$`,'m'));
  if(skipped)assert.match(log,/The OS denied creating a synthetic file symlink/);
}
assert.match(text('tokens.log'),/Verified 39 shared design tokens/);
for(const script of ['boundary','multi','continuation','live','showcase','views','existing-projects'])exists(`${script}.mjs`);
const calls=[...live.calls,...retest.calls];const [input,output,total]=sums(calls);
console.log(JSON.stringify({verified:true,modelCalls:calls.length,input,output,total,nativeTrialRows:b.steps.flatMap(s=>s.states).length,showcaseProjects:list.length,desktopViews:views.views.length+old.length,targeted:289,regression:{tests:853,pass:852,fail:0,skipped:1},designTokens:39},null,2));
