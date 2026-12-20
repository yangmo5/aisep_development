import {desktop} from './browser.mjs';import assert from 'node:assert/strict';
const [tag,src='first-C']=process.argv.slice(2);
await desktop(tag,[src],async({page,open,proto,act,button,trial,width,rec,snap})=>{
 await open(0);const picker=proto.getByRole('button',{name:'选择元素'}),ref=page.getByRole('button',{name:'定位引用对象'}),where=proto.locator('[data-feedback-located=true]');
 const add=async()=>{await proto.getByRole('textbox',{name:'维修单号'}).fill('HX-314');await proto.getByRole('textbox',{name:'车牌号'}).fill('粤A36Z91');await act(()=>button('添加维修单').click(),'add');await proto.getByText('HX-314',{exact:true}).waitFor()};
 await add();const initial=await trial();const line=proto.getByRole('listitem').first();const row=()=>line.locator('.cp-info');const locator=()=>row().getAttribute('data-prototype-element');const mark=await locator();rec.mark=mark;
 await picker.click();await row().focus();await page.keyboard.press('Enter');await ref.waitFor();await snap('selected');assert.equal((await trial()).worldHash,initial.worldHash);
 await act(()=>line.getByRole('checkbox').click(),'state');await line.getByRole('checkbox',{checked:true}).waitFor();const changed=await trial();assert.equal(await locator(),mark);
 await ref.click();await where.waitFor();assert.equal(await where.getAttribute('data-prototype-element'),mark);
 await proto.getByTestId('trial-options').click();await proto.getByTestId('record-inspect').click();await button('返回原型').waitFor();await ref.click();await where.waitFor();assert.equal(await where.getAttribute('data-prototype-element'),mark);assert.equal((await trial()).worldHash,changed.worldHash);await snap('located');
 await proto.getByTestId('trial-options').click();page.once('dialog',d=>d.accept());await act(()=>button('重置试用数据').click(),'reset');await line.waitFor({state:'detached'});await add();
 const replacement=await trial();rec.epochs=[initial.collectionEpoch,changed.collectionEpoch,replacement.collectionEpoch];rec.newMark=await locator();assert.equal(replacement.worldHash,initial.worldHash);assert.notEqual(rec.newMark,mark);
 if(await ref.count()){await ref.click();assert.equal(await where.count(),0);rec.invalid='location unavailable'}else rec.invalid='removed';
 await snap('replacement');await page.reload();await row().waitFor();assert.equal(await locator(),rec.newMark);assert.equal((await trial()).collectionEpoch,replacement.collectionEpoch);
},[1280]);
