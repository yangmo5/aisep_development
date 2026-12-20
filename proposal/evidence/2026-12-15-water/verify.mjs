// Validate the receipts and report business mismatches separately. A consistent receipt need not mean the software passed.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';
const f=n=>path.join(import.meta.dirname,n);const read=n=>JSON.parse(fs.readFileSync(f(n+'.json'),'utf8'));
const first=read('first'),trace=read('trace'),b=read('browser'),local=read('local'),link=read('link'),t=b.timer;
assert.equal(first.http,200);assert.equal(first.status,'prototype');assert.equal(first.request.text,first.input);assert.equal(first.request.materials+first.request.images,0);
assert.equal(first.posts.filter(s=>s.endsWith('/conversation')).length,1);
assert.equal(trace.completed,first.calls);assert.equal(trace.unknown,0);assert.equal(trace.usage.total,first.accountedTokens);
assert.ok(b.completed&&b.sameWorking&&local.completed);assert.deepEqual([first.id,trace.id,b.id,local.id],[first.id,first.id,first.id,first.id]);assert.equal(b.initial.working.hash,local.working.hash);
assert.equal(b.modelAttempts+local.modelAttempts+b.engineeringRuns+local.engineeringRuns,0);assert.deepEqual([...b.errors,...local.errors,...link.errors,...link.blocked],[]);assert.ok(link.status.length===2&&link.status.every(s=>s.http===200));
assert.ok(b.posts.every(p=>p.path.endsWith('/trials')));assert.equal(t.saved.length,1);assert.equal(t.saved[0].reminderTime,t.hhmm);assert.equal(t.saved[0].active,true);
assert.ok(t.waitStart<t.due&&t.waitEnd>t.due);assert.equal(t.before.length,0);assert.ok(t.earlyAt<t.due+3600000);
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const checks={
 '能用自定义容量记下 250 和 300 ml 两笔明细':eq(b.today.map(r=>r.amountMl),[250,300]),
 '记录后反馈或首页显示合计 550':/\b550\b/.test(b.homeAfter+'\n'+b.afterCup2),
 '录入表单预填 250 ml':b.defaults.some(d=>d.name.endsWith('amountMl')&&d.value==='250'),
 '已启用的到点提醒在刷新后的已送达列表出现':t.after.some(row=>row.reminderTime===t.hhmm),
 '记录在刷新与服务和浏览器重启后均恢复':eq(b.today,b.afterReload)&&eq(b.today,b.afterRestart),
 '客户端仅允许连接本机服务时可记入并读回':eq(b.today,local.rows)&&local.externalRequests===0,
 '同一时刻的手动发送不会重复记账':!t.repeat.changed,
 '不能提前手动送达未来提醒':!t.sentEarly.changed,
 '同一时刻关闭后再手动送达不写入':!t.sentAfterDisable.changed,
 '负容量不写入':!b.negative.changed,
 '任意文本日期不写入':!b.badDate.changed,
};
const verdict={receiptChecks:'consistent',tests:checks,unattended:{secondsObserved:(t.waitEnd-t.waitStart)/1000,secondsPastDue:(t.waitEnd-t.due)/1000,sameWorld:t.startHash===t.endHash,sameViewText:t.textBefore===t.textAfter,posts:t.unattendedPosts.length,dialogs:b.dialogs.length,rowsAfterRefresh:t.after,rowsAfterManual:t.afterManual},scope:'Observed case only. Some checks are extra probes. No combined pass rate. See receipt.md for untested and reference-only requirements.'};
fs.writeFileSync(f('verdict.json'),JSON.stringify(verdict,null,2)+'\n');console.log(verdict);
