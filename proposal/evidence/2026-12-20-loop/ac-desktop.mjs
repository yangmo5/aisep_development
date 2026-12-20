import assert from 'node:assert/strict';import {desktop} from './browser.mjs';
const [tag,a='first-A',c='first-C',mode='observe']=process.argv.slice(2);
await desktop(tag,[a,c],async({rec,width,page,open,trial,act,proto,guide,button,snap,dump})=>{
 for(const i of [0,1]){
  await open(i);const key=i?'repair':'clothes',status=i?'已完工':'已取走',initial=i?'待维修':'待取';const action=i?'添加维修单':'添加取衣单';await button(action).waitFor();
  const rows=proto.getByRole('listitem'),search=proto.getByRole('searchbox'),target=i?'X-77':'A-100';
  const list=i?[[target,'粤A7281R'],['X-778','粤A7281R'],['X-671','粤T0777H']]:[[target,'王芳','羊毛套装'],['A-1002','王芳','袖长改短'],['T-20','叶宁','参考 A-100 颜色']];
  const add=async vals=>{const boxes=proto.getByRole('textbox');for(const [j,v] of vals.entries())await boxes.nth(j).fill(v);const t=await act(()=>button(action).click(),'create');assert.equal(t.last.status,'allowed');await rows.getByText(vals[0],{exact:true}).first().waitFor()};
  for(const vals of list)await add(vals);await snap(key+'-list');const check=async q=>{await search.fill(q);return rows.locator('strong').allTextContents()};
  const texts=await check(target);rec[key]={texts,guide:await guide.innerText()};await snap(key+'-exact');await dump(key+'-exact');
  const single=proto.getByRole('checkbox',{name:`${target} · 标记为${status}`,exact:true});await single.focus();
  await act(()=>page.keyboard.press('Space'),'set');await proto.getByRole('checkbox',{name:`${target} · 标记为${initial}`,exact:true}).waitFor();
  rec[key].after=await check(i?'粤A7281R':'王芳');assert.deepEqual([...rec[key].after].sort(),list.slice(0,2).map(v=>v[0]).sort());
  await snap(key+'-nearby');const pin=proto.getByRole('button',{name:'选择元素'});await pin.click();const box=proto.getByRole('checkbox',{name:`${target} · 标记为${initial}`,exact:true});const before=await trial();
  await box.click();const ref=page.getByRole('button',{name:'定位引用对象'}).locator('..');await ref.waitFor();rec[key].ref=await ref.innerText();assert.equal((await trial()).worldHash,before.worldHash);await snap(key+'-picked');
  if(mode==='expect'){
    assert.equal(texts[0],target);assert.ok(rec[key].ref.includes(target),rec[key].ref);
    if(i)assert.ok(rec[key].ref.includes('粤A7281R'));
    await ref.getByRole('button',{name:'定位引用对象'}).click();
    const located=proto.locator('[data-feedback-located=true]');await located.waitFor();assert.ok((await located.getAttribute('aria-label')).includes(target));
    assert.equal((await trial()).worldHash,before.worldHash);await snap(key+'-located');
    await ref.getByRole('button',{name:'移除引用'}).click();await search.fill(target);
    await button('看板').click();const lane=proto.locator('.cp-lane').filter({hasText:status});await lane.first().waitFor();
    await snap(key+'-board');const card=proto.getByRole('combobox',{name:`${target} · 状态`,exact:true});await card.waitFor();await pin.click();await card.focus();await page.keyboard.press('Enter');
    await ref.waitFor();rec[key].boardRef=await ref.innerText();assert.ok(rec[key].boardRef.includes(target));assert.equal((await trial()).worldHash,before.worldHash);
    await ref.getByRole('button',{name:'移除引用'}).click();await button('列表').click();
  }
  await page.reload();await rows.getByText(target,{exact:true}).waitFor();if(await search.count())await search.fill('');
  for(const [j,values] of list.entries()){
   const item=rows.filter({has:page.getByText(values[0],{exact:true})});assert.equal(await item.count(),1);const text=await item.innerText();for(const item of [...values,j===0?status:initial])assert.ok(text.includes(item),text);
  }
  rec[key].afterReload=await rows.allInnerTexts();assert.equal((await trial()).worldHash,before.worldHash);
  if(mode==='expect'){assert.equal(texts[0],target);assert.ok(rec[key].ref.includes(target));}
 }
},mode==='observe'?[1440]:[1440,1280]);
