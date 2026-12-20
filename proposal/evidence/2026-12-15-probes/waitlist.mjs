import {visit} from './harness.mjs';
await visit('next-M',process.argv[2],async({page,bp,s,trial,reload,shot,send,record,controls,ready})=>{
 const app=page.getByTestId('linked-records'),form=app.locator('form'),items=app.locator('.lr-row');await app.waitFor();
 const capture=async name=>{await page.waitForTimeout(250);const t=await trial();record(name,{controls:await controls(),text:await bp.innerText(),history:t.history.slice(-2).map(h=>[h.kind,h.operationId,h.status]),rows:t.linkedRecords?.tables?.[0]?.rows})};
 let classId='晚班';const detail=async()=>{if(await items.first().isVisible()){await items.first().click();await page.waitForTimeout(350)}};
 const command=async (action,student)=>{
  const selector='button[data-op-id="action.'+action+'"]';await app.locator(selector).first().click();await form.waitFor();await capture(action+' form');const inputs=form.locator('input');
  for(let i=0;i<await inputs.count();i++){const field=inputs.nth(i);const name=await field.getAttribute('name');await field.fill(/capacity/i.test(name)?'1':/classId/i.test(name)?classId:student);}
  const result=await send(()=>form.locator('[type=submit]').click());const t=await trial();classId=t.linkedRecords?.tables?.[0]?.rows?.[0]?.classId??classId;
  record(action,{student,classId,result,last:t.history.at(-1)});await detail();await capture('after-'+action);
 };
 const enrollments=async name=>{
  await page.getByTestId('trial-options').click();await page.getByTestId('record-inspect').click();await ready();await bp.getByText('Read enrollments',{exact:true}).first().click();await ready();await page.waitForTimeout(400);
  await capture(name);await shot(name);await page.getByTestId('record-inspect').click();await ready();await detail();
 };
 await command('small_class.create','晚班');await command('enrollment.register','甲');await command('enrollment.register','乙');await shot('wait');await enrollments('wait-state');
 await command('enrollment.withdraw','甲');await shot('promote');await enrollments('promoted-state');await reload();await detail();await capture('reload');await shot('after');await enrollments('restored');s.finding=s.steps.at(-1).text.slice(-400);
},{width:1440});
