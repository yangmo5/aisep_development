import assert from 'node:assert/strict';
import { join } from 'node:path';
import { evidence, save } from './paths.mjs';
import { bench, chrome, instance, project, query, releases } from './studio.mjs';
import { action, desktop, field, input, noSideEffects, open, row, runCommand, shot, shown, sizes, until } from './browser-support.mjs';

const [key,label=`visual-${key}-chrome`,phase='exercise'] = process.argv.slice(2);
assert.ok(['points','booking'].includes(key));
assert.match(label,/^[a-z][a-z0-9-]+$/u);
const site=project(key);

async function points(ui) {
  const read=async()=>(await query(site.id,'scorer-1','currentGame')).rows[0];
  const initial=await read();
  if (phase==='exercise' && ui.width===1440 && !initial) {
    const first=await runCommand(ui,'scoreLeftStart',action(ui,'scoreLeftStart'),'currentGame',{actor:'scorer-1',keyboard:'Enter'});
    assert.equal(first.result.status,'ok');
    assert.deepEqual([first.readResult.rows[0].scoreLeft,first.readResult.rows[0].scoreRight],[1,0]);
  }
  if (phase==='exercise' && ui.width===1280 && (await read()).scoreRight===0) {
    const next=await runCommand(ui,'scoreRight',action(ui,'scoreRight'),'currentGame',{actor:'scorer-1'});
    assert.equal(next.result.status,'ok');
    assert.deepEqual([next.readResult.rows[0].scoreLeft,next.readResult.rows[0].scoreRight],[1,1]);
  }
  const expectedRight = phase==='exercise' && ui.width===1440 && !initial ? 0 : 1;
  const score=row(ui,'Game',1);
  const verify = async()=>{
    await shown(field(score,'scoreLeft'),/^1$/u);
    await shown(field(score,'scoreRight'),new RegExp(`^${expectedRight}$`,'u'));
  };
  await verify();
  await ui.page.reload({waitUntil:'domcontentloaded'});
  await verify();
  await shot(ui,`${label}-score`);
  const final=await read();
  assert.deepEqual([final.scoreLeft,final.scoreRight],[1,expectedRight]);
  return {initial,final};
}

async function booking(ui) {
  const read=async()=>(await query(site.id,'lab_member-1','instrumentBookings',{instrument:1})).rows;
  await row(ui,'instrument',1).waitFor();
  await row(ui,'booking',1).waitFor();
  const initial=await read();
  if (phase==='exercise' && ui.width===1440 && initial.length===1) {
    await input(ui,'startTime').fill('2026-12-24T10:00');
    await input(ui,'endTime').fill('2026-12-24T11:00');
    const second=await runCommand(ui,'bookInstrument',action(ui,'bookInstrument'),'instrumentBookings',{actor:'lab_member-1'});
    assert.equal(second.result.status,'ok');
    assert.equal(second.readResult.rows.find(item=>item._id===second.result.id).startTime,'2026-12-24T02:00:00.000Z');
  }
  await row(ui,'booking',2).waitFor();
  await ui.page.reload({waitUntil:'domcontentloaded'});
  await row(ui,'booking',2).waitFor();
  const before=await read();
  assert.deepEqual(before.map(item=>item.startTime),['2026-12-24T01:00:00.000Z','2026-12-24T02:00:00.000Z']);
  if (phase==='exercise' && ui.width===1280) {
    await input(ui,'startTime').fill('2026-12-24T09:30');
    await input(ui,'endTime').fill('2026-12-24T10:30');
    const overlap=await runCommand(ui,'bookInstrument',action(ui,'bookInstrument'),null,{actor:'lab_member-1'});
    assert.equal(overlap.result.status,'denied');
    assert.equal(overlap.result.code,'GUARD');
    const feedback=ui.frame.getByRole('status').filter({hasText:/未新增预约|冲突/u}).first();
    await feedback.waitFor();
    assert.equal(await input(ui,'startTime').inputValue(),'2026-12-24T09:30');
    assert.equal(await input(ui,'endTime').inputValue(),'2026-12-24T10:30');
    await row(ui,'booking',2).waitFor();
  }
  const final=await read();
  assert.deepEqual(final,before);
  await shot(ui,`${label}-bookings`);
  return {initial,before,final};
}

const active=await instance();
const before=await bench(site.id);
const beforeExports=releases(site.id);
const browser=await chrome();
const results=[];
try {
  for (const [width,height] of sizes) {
    const ui=await desktop(browser,width,height);
    const {images,commands,traffic,errors,external}=ui;
    const value={width,height,images,commands,traffic,errors,external};
    try {
      await open(ui,site.link);
      value.result=await (key==='points' ? points(ui) : booking(ui));
      noSideEffects(traffic);
      assert.deepEqual(errors,[]);
      assert.deepEqual(external,[]);
    } catch(error) {
      value.failure=error.message;
      await shot(ui,`${label}-failure`).catch(()=>{});
    } finally { await ui.context.close(); }
    results.push(value);
  }
} finally { await browser.close(); }
assert.deepEqual((await bench(site.id)).working,before.working);
assert.deepEqual(releases(site.id),beforeExports);
save(join(evidence,`${label}.json`),{ key,link:site.link,phase,instanceId:active.id,browser:browser.version(),results });
console.log(JSON.stringify({key,link:site.link,browser:browser.version(),results:results.map(item=>({width:item.width,commands:item.commands.length,failure:item.failure}))},null,2));
if (results.some(item=>item.failure)) process.exitCode=1;
