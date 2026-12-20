import assert from 'node:assert/strict';import {session} from './harness.mjs';
const {run,open,el,read,report,reset,shot,check,command}=await session(process.argv[2]||'wall');
await run(async()=>{
 const id=process.argv[3]||'B';assert.ok(['B','C'].includes(id));
 const page=await open(id,1280);await reset();
 assert.equal(await el('minutes').inputValue(),id==='B'?'45':'60');assert.equal(await el('quick').count(),id==='B'?0:1);
 if(id==='C'){await command('quick');await el('amount').fill('300');await command('add');assert.equal(await el('total').innerText(),'550');}
 await el('minutes').fill('1');const {activity}=await command('start');
 const anchor=Date.parse(activity.startedAt);assert.ok(Number.isFinite(anchor));const due=anchor+60000;
 const posts=report.posts.length;
 await check('one minute armed',{anchor,due,countdown:await el('countdown').innerText()});
 await page.waitForTimeout(Math.max(0,due-Date.now()-1800));assert.ok(await el('notice').isHidden());
 await check('still quiet before due',{deltaMs:Date.now()-due,countdown:await el('countdown').innerText()});
 await el('notice').waitFor({timeout:11000});const seen=Date.now();
 assert.equal(await el('notice').getAttribute('data-kind'),'automatic');assert.match(await el('notice').innerText(),id==='B'?/站/:/喝/);
 assert.ok(seen>=due);assert.equal(report.posts.length,posts);
 await check('visible without input',{elapsedMs:seen-anchor,deltaMs:seen-due,notice:await el('notice').innerText(),postCount:report.posts.length-posts});await shot('notice');
 await el('dismiss').click();await page.reload();await el('stop').waitFor();await page.waitForTimeout(900);assert.ok(await el('notice').isHidden());
 await command('stop');assert.equal((await read()).activity.enabled,false);await check('no duplicate on reload, stopped');
});
