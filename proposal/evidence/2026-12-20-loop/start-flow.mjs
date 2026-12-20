import {desktop} from './browser.mjs';
const [tag,...sources]=process.argv.slice(2);
await desktop(tag,sources,async({rec,width,page,open,trial,act,proto,guide,button,snap,dump})=>{
 for(const [i,k] of sources.entries()){
  await open(i);await page.getByRole('button',{name:'选择元素'}).last().waitFor();
  const t=await trial();if(t.linkedRecords){
   await button('保存草稿').click();const form=proto.locator('form.lr-form');await form.waitFor();await dump(k+'-form');
   const inputs=form.locator('input:not([type=hidden]),textarea');for(const box of await inputs.all())if(await box.isEditable())await box.fill(({id:'XZ-26',unit:'4栋302',room:'4栋302',works:'地板翻新',content:'地板翻新',name:'张伟'})[(await box.getAttribute('name')).split('.').at(-1)]??'张伟');
   await act(()=>form.locator('[type=submit]').click(),k);await proto.locator('.lr-row').first().waitFor();
  }else{
   const fields=proto.getByRole('textbox');for(const [j,box] of (await fields.all()).entries())await box.fill(['A-100',k.includes('-C')?'粤A7281R':'王芳','水洗蓝牛仔裤'][j]);
   await act(()=>button(k.includes('-C')?'添加维修单':'添加取衣单').click(),k);await proto.getByText('A-100',{exact:true}).first().waitFor();
  }
  await snap(k);await dump(k);rec.steps.push([k,await guide.innerText()]);
 }
},[1440]);
