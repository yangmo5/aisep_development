import {desktop} from './browser.mjs';import assert from 'node:assert/strict';import {load} from './common.mjs';
export async function tasks(flow){const [tag,mode,...sources]=process.argv.slice(2);
 await desktop(tag,sources,async ctx=>{
  const {page,open,act,trial,dump,button,proto,snap,rec,write}=ctx;page.setDefaultTimeout(3800);
  for(const [i,src]of sources.entries()){
   const {key}=load(src);const step={key,src};(rec.reports??=[]).push(step);write();const form=proto.locator('form.lr-form'),rows=proto.locator('button.lr-row'),row=text=>rows.filter({hasText:text}),f=k=>form.locator(`[name$=".${k}"]`);
   const shot=async label=>{const text=await dump(key+'-'+label);await snap(key+'-'+label);return text};
   const fill=async values=>{await form.waitFor();for(const [k,v] of Object.entries(values)){const x=f(k);await x.waitFor();const tag=await x.evaluate(el=>el.tagName);if(tag==='SELECT')await x.selectOption(String(v));else await x.fill(String(v))}};
   const start=async(label,values={})=>{await button(label).click();await fill(values)};
   const send=async(label,status='allowed')=>{const before=await trial();await form.locator('[type=submit]').focus();const next=await act(()=>page.keyboard.press('Enter'),key+':'+label);assert.equal(next.last?.status,status,JSON.stringify(next.last)?.slice(0,250));
    if(status==='denied'){assert.equal(before.worldHash,next.worldHash);await form.waitFor()}
    else{assert.notEqual(before.worldHash,next.worldHash);await form.waitFor({state:'hidden'})}return next};
   const add=async(name,values,status)=>{await start(name,values);return send(name,status)};
   const shortcut=async(text,values={})=>{const r=row(text);assert.equal(await r.count(),1,text);const quick=r.locator('..').locator('.lr-shortcut');await quick.click();await fill(values)};
   const restart=async()=>{const b=await trial();await page.reload();await proto.waitFor();await ctx.guide.waitFor();const a=await trial();assert.equal(a.worldHash,b.worldHash);assert.equal(a.working.hash,b.working.hash);assert.deepEqual(a.linkedRecords?.tables,b.linkedRecords?.tables);step.persisted=true};
   try{await open(i);await flow[key]({...ctx,step,shot,f,row,form,rows,start,send,add,fill,shortcut,restart});await restart();await shot('restored');step.ok=true}
   catch(e){step.error=e.message.slice(0,600);step.ok=false;console.log(key,step.error);await shot('failure').catch(()=>{})}write();
  }assert(rec.reports.every(s=>s.ok));
 },mode==='all'?[1440,1280]:[1440]);}
