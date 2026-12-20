import {visit} from './harness.mjs';
const [label,subset,batch='first']=process.argv.slice(2);
for(const k of subset)await visit(batch+'-'+k,label+'-'+k,async({page,bp,ready,s,trial,reload,shot,send,record,controls,base})=>{
 if('CD'.includes(k)){
  const el=id=>page.getByTestId('activity-'+id),state=async()=>({value:await el('total').innerText(),unit:await el('unit').innerText(),days:await el('history').locator('[role=listitem]').evaluateAll(es=>es.map(e=>e.title))});
  const today=await el('date').inputValue(),prev=new Date(Date.parse(today+'T12:00Z')-86400000).toISOString().slice(0,10);
  for(const [day,n] of [[prev,k==='C'?3:21],[today,20],[today,22]]){await el('amount').fill(String(n));await el('date').fill(day);const result=await send(()=>el('add').click());record('log',{day,n,result,...await state()});}
  await reload();await page.locator('.act-detail summary').click();const final=await state();record('reload',{...final,details:await page.locator('.act-detail').innerText()});await shot('after');s.finding=final.value+' '+final.unit;return;
 }
 if('ABPRQ'.includes(k)){
  const cp=page.getByTestId('collection'),inputs=cp.locator('form input.cp-input');await inputs.first().waitFor();
  const values=k==='R'?['2.75']:'PQ'.includes(k)?['青釉杯','36.50']:['本机样例站',base+'/bookmark-sample'];
  for(let i=0;i<values.length;i++)await inputs.nth(i).fill(values[i]);
  const result=await send(()=>inputs.last().press('Enter'));record('save',{values,result,text:await cp.innerText()});
  await reload();const row=cp.locator('.cp-row').first();await row.waitFor();record('reload',{row:await row.innerText(),controls:await controls()});
  if(k==='B'){
   const title=row.getByText(values[0],{exact:true}).first(),url=page.url(),before=page.context().pages().length;
   const dom=await title.evaluate(e=>({tag:e.tagName,interactive:!!e.closest('button,a,[role=link],[role=button]'),links:e.closest('.cp-row').querySelectorAll('a[href]').length}));
   await title.click();await page.waitForTimeout(550);const opened=page.url()!==url||page.context().pages().length!==before;
   record('click-title',{dom,opened,urls:page.context().pages().map(p=>new URL(p.url()).pathname),text:await cp.innerText()});s.finding='opened='+opened;
  }else s.finding=await row.innerText();await shot('after');return;
 }
 if(k==='G'){
  const form=bp.locator('form.studio-bp-form');const open=async()=>{if(!(await form.isVisible()))await bp.getByRole('button',{name:'Register studio booking',exact:true}).last().click();await form.waitFor()};
  await open();record('inputs',{controls:await controls(),text:await bp.innerText()});
  for(const [start,end] of [[600,660],[630,690],[780,840],[960,900],[990,990]]){
   await open();const fields=form.locator('input');await fields.nth(0).fill(String(start));await fields.nth(1).fill(String(end));
   const result=await send(()=>form.locator('[type=submit]').click());const t=await trial();record('booking',{start,end,result,last:t.history.at(-1),text:await bp.innerText()});if(start===630)await shot('conflict');
  }
  await reload();record('reload',{text:await bp.innerText()});await shot('after');s.finding=s.steps.slice(1,-1).map(x=>x.result.outcome);return;
 }
 record('inspect',{controls:await controls(),text:await bp.innerText()});await shot('inspect');
},{width:'BDP'.includes(k)?1280:1440});
