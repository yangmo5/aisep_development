import assert from 'node:assert/strict';
import {mkdtempSync,readdirSync,readFileSync,unlinkSync,rmdirSync} from 'node:fs';
import {join} from 'node:path';import {tmpdir} from 'node:os';import {setTimeout as delay} from 'node:timers/promises';
import {load,save} from './fixtures.mjs';
const {openBrowser}=await load('agent-v1/server/engine2/browser.mjs');
const host=mkdtempSync(join(tmpdir(),'aisep-csv-observation-')),iterations=Number(process.argv[2]??100),out=process.argv[3]??'csv-observation';
const report={source:'Standalone, disposable browser download of a generated constant. No application or model access. Compare first visible filename with final bytes 80 ms later.',iterations,observations:[],errors:[]};
const browser=await openBrowser(),page=browser.session;
try{
 await page.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:host});
 await page.eval(`document.body.innerHTML='<button type="button">Save</button>';document.querySelector('button').onclick=()=>{const a=document.createElement('a');const url=URL.createObjectURL(new Blob([window.sample],{type:'text/csv;charset=utf-8'}));a.href=url;a.download='table.csv';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);};'ok'`);
 for(let i=0;i<iterations;i++){
  const expected='\ufeff编号,颜色,坐标\r\n'+i+',#F1B640,31.220\r\n';await page.eval(`window.sample=${JSON.stringify(expected)}`);const time=Date.now();await page.click('button');
  let name;for(let j=0;j<100;j++){name=readdirSync(host).find(f=>f.endsWith('.csv'));if(name)break;await delay(i%2?50:2)}
  if(!name){report.errors.push({i,error:'No CSV'});break;}
  const path=join(host,name),ms=Date.now()-time;
  let observed;try{observed=readFileSync(path,'utf8')}catch(e){report.errors.push({i,error:e.code})}
  await delay(80);const settled=readFileSync(path,'utf8');
  report.observations.push({i,pollMs:i%2?50:2,ms,first:observed?.length,final:settled.length,earlyMatch:observed===expected,finishedMatch:settled===expected});
  unlinkSync(path);
 }
}finally{await browser.close();if(!readdirSync(host).length)rmdirSync(host);report.earlyMisses=report.observations.filter(r=>!r.earlyMatch).length;report.finalMisses=report.observations.filter(r=>!r.finishedMatch).length;save(out,report);console.log(report.observations.length,report.earlyMisses,report.finalMisses,report.errors);}
