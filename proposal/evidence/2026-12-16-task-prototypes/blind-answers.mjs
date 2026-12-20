import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {existsSync} from 'node:fs';
import {archive,file} from './fixtures.mjs';
import {verify} from './lock.mjs';
import {experiment} from './live-kit.mjs';
const batch=process.argv[3]??'first',tag=batch==='first'?'lock':batch+'-lock';
const answers={volume:{'worksheet-rules':'长、宽、厚度都用厘米，三项大于0。长乘宽乘厚度除以1000得到升数；从上次更换日期满7天显示该换，点已更换更新为今天。'},personal:{'track-columns':'姓名、公司、行业、电话、上次联系日期。同名不同公司保留为两条，我自己可修改或删除。','track-signals':'超过90天没联系的标出来，按上次联系日期从早到晚排序。可按行业筛选。'},shared:{'track-columns':'每户有单元、门牌、签字意见和备注。单元加门牌对应一户，几个志愿者都能更新同一户。','track-steps':'先选择志愿者，逐户更新同意、反对、待定或未联系。每户只统计最新状态。','track-signals':'显示同意户数除以全部登记户数的百分比，以及总户数和未联系户数。'}};
// Only answer questions actually posed. Fixed before sending this batch.
const retest={
 personal:['超过90天','每人手写填写行业文字','姓名加公司，同名不同公司分开。','每次联系后更新该联系人的最近联系日期'],
 numeric:['箱号','按本次符合条件的数量乘单份估重，单位为千克。','只在这次试用中用符合条件的数量大于等于3作为提示标准。'],
 shared:['单元加门牌，每户一条。','同意、反对、待定、未联系，每户只统计最新状态。','全部登记户数。']
};
for(const key of process.argv.slice(4)){
 const prev=archive(`blind-${batch}-${key}`),id=prev.project,out=`blind-${batch}-${key}-answers`;if(existsSync(file(out+'.json')))continue;
 if(batch==='retest'){
  assert.equal(prev.questions.length,retest[key].length);
  answers[key]=Object.fromEntries(prev.questions.map((q,i)=>[q.id,retest[key][i]]));
 }
 const total=prev.requests.reduce((n,q)=>n+(q.usage?.total_tokens??0),0);verify(tag);
 const {app,record,page,close,trial,shot,send}=await experiment(out,prev.text,{max:3-prev.requests.length,maxKnown:35000-total,dataDir:resolve('code/data/studio-task-1216-'+batch)});let error;
 try{
  record.lock=verify(tag);record.project=id;record.answers=answers[key];await page.goto(app.baseUrl+'/?lang=zh-CN&project='+id);
  const card=page.getByTestId('studio-intake-card');await card.waitFor();
  for(const [i,q] of prev.questions.entries()){
   const answer=answers[key][q.id];assert.ok(answer,q.id);
   const custom=card.getByText('自己填写',{exact:true}).filter({visible:true});if(await custom.count())await custom.first().click();
   await card.locator('textarea[data-question-id="'+q.id+'"]').fill(answer);
   if(i+1<prev.questions.length)await card.getByRole('button',{name:'下一题'}).click();
  }
  const response=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/conversation'),{timeout:350000});
  const started=Date.now();await page.getByTestId('studio-intake-submit').click();const r=await response;record.serverRoundTripMs=Date.now()-started;
  const turn=(await r.json()).turn;record.turn={status:turn?.status,code:turn?.result?.code,readiness:turn?.result?.readiness};
  if(turn?.status==='prototype'){
   await page.locator('.studio-bp[aria-busy=false]').waitFor();record.usableMs=Date.now()-started;
   const t=await trial();record.summary={title:t.title,commands:t.commands.map(c=>[c.name,c.inputs.map(i=>i.name)]),plan:t.surface?.plan,queries:t.queries.map(q=>q.name),roles:t.roles,flowCheck:t.flowCheck.status};
  }
  await page.locator('.studio-work-live').waitFor({state:'hidden'}).catch(()=>{});record.visible=await page.locator('body').innerText();await shot('');record.lockAfter=verify(tag);console.log(key,record.turn.status,record.summary?.title);
 }catch(e){error=e;}finally{await close(error)}
}

