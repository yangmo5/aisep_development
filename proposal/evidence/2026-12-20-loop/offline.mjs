import {desktop} from './browser.mjs';import {temp} from './common.mjs';import {join} from 'node:path';import {pathToFileURL} from 'node:url';import assert from 'node:assert/strict';
const [tag,src='first-C']=process.argv.slice(2);
await desktop(tag,[src],async({page,open,proto,act,button,trial,width,rec})=>{
 await open(0);const ids=['XY-31','XY-310'],plate='沪D00198';for(const id of ids){await proto.getByRole('textbox',{name:'维修单号'}).fill(id);await proto.getByRole('textbox',{name:'车牌号'}).fill(plate);await act(()=>button('添加维修单').click(),'add');await proto.getByText(id,{exact:true}).waitFor()}
 const before=await trial();await proto.getByTestId('collection-export-menu').click();const [download]=await Promise.all([page.waitForEvent('download'),proto.getByTestId('collection-with-records').click()]);const file=join(temp,'checks',`${tag}-${width}.html`);await download.saveAs(file);
 const local=await page.context().browser().newPage({viewport:{width,height:800},offline:true});local.setDefaultTimeout(4500);local.on('pageerror',e=>rec.errors.push(e.message));rec.external=[];local.on('request',r=>{if(r.url().startsWith('http'))rec.external.push(new URL(r.url()).origin)});
 try{await local.goto(pathToFileURL(file).href);const search=local.getByRole('searchbox');await search.fill('xy-31');const rows=local.getByRole('listitem');rec.order=await rows.locator('.cp-row-title').allInnerTexts();assert.deepEqual(rec.order,ids);
  await rows.first().getByRole('checkbox').check();await search.fill(plate);assert.equal(await rows.count(),2);assert.equal(await local.getByRole('checkbox',{checked:true}).count(),1);
  await local.locator('#offline-language').selectOption('en');await local.reload();await search.waitFor();assert.equal(await rows.count(),2);const active=rows.filter({has:local.getByText(ids[0],{exact:true})});assert.equal(await active.getByRole('checkbox').isChecked(),true);assert.ok((await active.innerText()).includes(plate));assert.deepEqual(rec.external,[]);rec.offline=await rows.allInnerTexts();
  assert.equal(before.worldHash,(await trial()).worldHash);
 }finally{await local.close()}
},[1280]);

