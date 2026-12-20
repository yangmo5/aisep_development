import assert from 'node:assert/strict';
import {texts} from './fixtures.mjs';
import {experiment} from './live-kit.mjs';
const id=process.argv[3]??'talk-first';
const {record,page,begin,close,trial,shot,elapsed,send:get}=await experiment(id,texts.thread,{max:3});
let error;
try{
  const turn=await begin();assert.equal(turn.status,'prototype');
  const ui=s=>page.locator('#studio-prototype '+s),draft=ui('.tf-compose textarea'),log=ui('.tf-messages');
  const idle=async()=>page.locator('.studio-bp[aria-busy=false] .tf-app').waitFor();
  await draft.waitFor();assert.equal(await draft.isEnabled(),true);record.usableMs=elapsed();
  const data=await trial();const [a,b,c]=data.surface.people;
  record.flowCheck=data.flowCheck;record.timer=await page.locator('.studio-work-receipt summary').first().innerText();await shot('-first');
  const choose=async p=>{await ui('.studio-bp-host select').selectOption(p.roleId+(p.number===1?'':'#'+p.number));await idle();};
  const contact=async p=>{await ui('.tf-contact').filter({hasText:p.display}).first().click();};
  const send=async s=>{await draft.fill(s);await draft.press('Enter');await log.getByText(s,{exact:true}).waitFor();};
  const marker='一会儿在图书馆见？我带了新书。',answer='好啊，靠窗的老位置见！',other='这本书我帮你留着。';
  await contact(b);await send(marker);await choose(b);await log.getByText(marker).waitFor();await send(answer);
  await choose(a);await log.getByText(answer).waitFor();record.twoWayMs=elapsed();record.checks.push('A selects B and writes, B reads and replies, A reads back');
  await contact(c);assert.doesNotMatch(await log.innerText(),/图书馆/);await send(other);await choose(b);assert.doesNotMatch(await ui('.tf-app').innerText(),/帮你留着/);
  await choose(a);await contact(b);await page.reload();await idle();await log.getByText(answer).waitFor();assert.doesNotMatch(await log.innerText(),/帮你留着/);
  const data2=await trial();assert.equal(data2.surface.rows.length,3);assert.equal(data2.surface.rows.find(r=>r.f1===marker).target,b.id);
  record.checks.push('Separate third person, restored selected recipient and 3 persisted rows after reload');
  const status=page.getByTestId('review-status');await status.waitFor();
  await page.waitForFunction(()=>{const e=document.querySelector('[data-testid=review-status]');return e&&!e.textContent.includes('正在')},null,{timeout:68000});
  record.review=await get(`/api/projects/${record.project}/requirement-space/conversation?taskReview=${data2.working.hash}&revision=${data2.working.revision}`);
  record.reviewObservedMs=elapsed();record.checks.push('AI review '+record.review.status+' separately from interaction');
  await shot('');await page.setViewportSize({width:1280,height:800});await shot('-1280');
  assert.equal(record.builds,0);assert.deepEqual(record.errors,[]);
}catch(e){error=e;}finally{await close(error);}

