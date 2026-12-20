import {launch} from './kit.mjs';import {trial} from './browser.mjs';import assert from 'node:assert/strict';
const [tag,release='uniform1']=process.argv.slice(2);const browser=await launch();
try{for(const key of ['G05','X02'])await trial({tag,key,browser,arm:key==='G05'?'est7':'trialsoneb',sourceRoot:release==='dev'?'code':'tmp/cross-'+release+'/code',source:'sample',width:1280,height:800},async({p,find,step,state,shot})=>{
 const hash=(await state()).worldHash,field=key==='G05'?'loss_pct':(await state()).surface.plan.inputs[1].key;
 for(const op of key==='G05'?['edit0']:['edit0','copy0','scale0']){
   const before=await p.evaluate(async({op,field})=>{const button=document.querySelector(`[data-testid=ws-${op}]`);button.click();const input=document.querySelector(`[data-testid=ws-view] [name="${field}"]`);const name=document.querySelector('[data-testid=ws-view] input[name=name]').value;input.focus();input.select();await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));return {name,active:document.activeElement.name};},{op,field});
   await p.keyboard.type('0');const name=await find('ws-view').locator('[name=name]').inputValue();const value=await find('ws-view').locator(`[name="${field}"]`).inputValue();step(op,{before,name,value});assert.equal(name,before.name);assert.equal(before.active,field);assert.equal(value,'0');assert.equal((await state()).worldHash,hash);await find('ws-cancel').click();
 }await shot('after');
});}finally{await browser.close()}
