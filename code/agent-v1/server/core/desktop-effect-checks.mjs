// Browser observations for the deterministic single-table effects. A
// different application needs another registered checker. Never launch files
// from a candidate workspace or reuse its database or login information.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync,spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {setTimeout as delay} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
import {openBrowser,resolveBrowserPath} from '../engine2/browser.mjs';
import {buildApplicationScaffold} from '../harness/application-scaffold-seeder.mjs';
import {canonicalHash} from '../requirements/identity.mjs';
import {fileHash,sha256} from './publication-record.mjs';

const kinds=['navigate.url','download.csv','format.number','derive.rate','preview.color','preview.markdown','reveal.card','plot.location','download.srt'];
const checkerHash=fileHash(new URL(import.meta.url));
const requireValue=(ok,message)=>{if(!ok)throw Error(message);};
async function until(probe){
  for(let i=0;i<120;i++){
    const result=await probe();if(result)return result;
    await delay(50);
  }
  throw Error('The desktop observation was not available in time.');
}
const csvLine=values=>values.map(s=>/[",\r\n]/u.test(s)?'"'+s.replaceAll('"','""')+'"':s).join(',')+'\r\n';

// Keep the reference amounts, expected file and verification of raw storage
// independent of the template's formatter, export module and rate evaluator.
async function observe({scaffold,specification,profile,effects}){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'aisep-effect-host-'));
  const cwd=path.join(root,'application'),data=path.join(root,'db'),downloads=path.join(root,'downloads');
  let child,browser;
  const stop=async()=>{
    if(child?.pid && child.exitCode===null && !child.signalCode){
      const exited=once(child,'exit',{signal:AbortSignal.timeout(5000)});child.kill();await exited;
    }
  };
  try{
    for(const file of scaffold.files){
      const target=path.resolve(root,file.path);
      requireValue(target.startsWith(root+path.sep),'Invalid scaffold path.');
      fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,file.bytes,{flag:'wx'});
    }
    fs.mkdirSync(data);fs.mkdirSync(downloads);
    const add=specification.model.actions.find(a=>a.id==='action.collection.add');
    const query=specification.queryModule.queries.find(q=>q.id==='query.collection.list');
    const role=add.allowedRoles.find(id=>!query.allowedRoles.length || query.allowedRoles.includes(id));
    requireValue(role,'No common trial role.');
    const password='Desktop-'+randomUUID();
    const manage=(...args)=>execFileSync(process.execPath,['manage.mjs',...args,'--data-dir',data],{cwd,windowsHide:true,timeout:8000,stdio:'pipe'});
    manage('migrate');manage('user','add','--username','observer','--password',password,'--roles',role);
    async function launch(){
      child=spawn(process.execPath,['server.mjs','--host','127.0.0.1','--port','0','--data-dir',data],{cwd,windowsHide:true,stdio:['ignore','pipe','ignore']});
      const stream=createInterface({input:child.stdout});
      const [line]=await once(stream,'line',{signal:AbortSignal.timeout(8000)});
      return 'http://127.0.0.1:'+JSON.parse(line).port;
    }
    let origin=await launch();
    browser=await openBrowser();const page=browser.session;
    const waitFor=expression=>until(()=>page.eval(expression));
    await page.setViewport({width:1280,height:800});
    await page.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloads});
    async function login(){
      await page.open(origin);await waitFor('!!document.querySelector("#login")?.onsubmit || !!document.querySelector("[name=\\"add.f1\\"]")');
      if(!await page.eval('!!document.querySelector(\'[name="add.f1"]\')')){
        await page.fill('[name="username"]','observer');await page.fill('[name="password"]',password);await page.click('#login button');
      }
      await waitFor('!!document.querySelector(\'[name="add.f1"]\')');
    }
    await login();
    const get=kind=>effects.find(e=>e.kind===kind);
    const link=get('navigate.url'),rate=get('derive.rate')?.rate,formats=Object.fromEntries(effects.flatMap(e=>(e.formats??[]).map(f=>[f.fieldId,f.scale])));
    if(rate)formats[rate.fieldId]=2;
    const color=get('preview.color'),note=get('preview.markdown'),card=get('reveal.card'),plot=get('plot.location'),subtitle=get('download.srt');
    const order=Object.keys(query.projection.fields).filter(key=>key!=='rowId' && key!==card?.fieldIds[1]);
    const input={},url=origin+'/health?record=902&test=1';
    for(const field of add.inputFields){
      const key=field.id.slice(4),scale=formats[key];
      input[key]=key===link?.fieldIds[1]?url:scale?(rate?.fieldId===key?'37.00':'3.'+'0'.repeat(scale-1)+'7'):
        field.valueType.kind==='integer'?'38':`C,"${key}"`;
    }
    const assignFields=(effect,values)=>effect?.fieldIds.forEach((k,i)=>{input[k]=values[i];});
    assignFields(color,['#F1B640']);assignFields(note,['## 旅行笔记\n- **小记**\n- <sample>']);
    assignFields(card,['pearl','珍珠']);assignFields(plot,['31.220','121.440']);
    assignFields(subtitle,['00:00:03,050','00:00:04,100','旧字幕']);
    const submit=async row=>{
      for(const [key,value] of Object.entries(row))await page.fill(`[name="add.${key}"]`,value);
      await page.click('[data-operation="action.collection.add"] button[type="submit"]');
    };
    const rejected=async row=>{
      await submit(row);
      await waitFor(`document.getElementById('notice').classList.contains('error') && !document.querySelector('tbody tr')`);
    };
    if(color){
      await rejected({...input,[color.fieldIds[0]]:'#BADHEX'});
      await page.fill(`[name="add.${color.fieldIds[0]}"]`,'#2255CC');
      await waitFor(`getComputedStyle(document.querySelector('.cp-swatch')).backgroundColor==='rgb(34, 85, 204)'`);
    }
    if(note){
      await page.fill(`[name="add.${note.fieldIds[0]}"]`,input[note.fieldIds[0]]);
      await waitFor(`document.querySelector('.cp-render h2')?.textContent==='旅行笔记' && document.querySelector('.cp-render li strong')?.textContent==='小记'`);
    }
    if(plot)await rejected({...input,[plot.fieldIds[0]]:'91'});
    if(subtitle)await rejected({...input,[subtitle.fieldIds[1]]:'00:00:02,100'});
    if(link)await rejected({...input,[link.fieldIds[1]]:'invalid target'});
    for(const key of Object.keys(formats))await rejected({...input,[key]:input[key]+'1'});
    await submit(input);await waitFor(`document.querySelectorAll('tbody tr').length===1`);
    const reload=async(count=1)=>{await page.open(origin+'/');await waitFor(`document.querySelectorAll('tbody tr').length===${count}`);};
    await reload();
    const rows=new Map();
    const record=(effect,expected,actual)=>rows.set(effect.id,{expected,actual});
    if(color)record(color,'rgb(241, 182, 64)',await page.eval(`getComputedStyle(document.querySelector('tbody .cp-dot')).backgroundColor`));
    if(note)record(note,['旅行笔记','小记',2,'<sample>',0],await page.eval(`(()=>{const n=document.querySelector('tbody .note');return [n.querySelector('h2').textContent,n.querySelector('strong').textContent,n.querySelectorAll('li').length,n.querySelector('li:last-child').textContent,n.querySelectorAll('sample').length];})()`));
    if(card){
      const state=()=>page.eval(`(()=>{const e=document.querySelector('tbody .cp-flip');return [e.getAttribute('aria-expanded'),e.querySelector('strong').textContent,document.querySelector('tbody').innerText.includes('珍珠')];})()`);
      const before=await state();await page.click('tbody .cp-flip');const after=await state();
      await page.eval(`document.querySelector('tbody .cp-flip').focus()`);
      for(const type of ['keyDown','keyUp'])await page.send('Input.dispatchKeyEvent',{type,key:'Enter',code:'Enter',windowsVirtualKeyCode:13,...(type==='keyDown'?{text:'\r',unmodifiedText:'\r'}:{})});
      record(card,[['false','pearl',false],['true','珍珠',true],['false','pearl',false]],[before,after,await state()]);
    }
    if(link){
      const targets=[];
      for(const mouse of [true,false]){
        const pos=await page.eval(`(()=>{const a=document.querySelector('tbody a');a.focus();const r=a.getBoundingClientRect();return {x:r.x+3,y:r.y+3,title:a.textContent};})()`);
        if(mouse){
          for(const type of ['mousePressed','mouseReleased'])await page.send('Input.dispatchMouseEvent',{type,x:pos.x,y:pos.y,button:'left',clickCount:1});
        }else for(const type of ['keyDown','keyUp'])await page.send('Input.dispatchKeyEvent',{type,key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
        await waitFor(`location.href===${JSON.stringify(url)} && document.body.innerText.includes('ok')`);
        targets.push([pos.title,await page.eval('location.href')]);await reload();
      }
      record(link,Array(2).fill([input[link.fieldIds[0]],url]),targets);
    }
    const values=()=>page.eval(`[...document.querySelectorAll('tbody tr:first-child td')].map(e=>e.textContent)`);
    const cells=await values();
    const price=rate?(37*rate.percent/100).toFixed(2):null;
    const csv=get('download.csv');
    if(csv){
      const header=csv.columns.map(c=>c.label),row=csv.fieldIds.map(k=>input[k]);
      if(rate?.exported){header.push(rate.label);row.push(price);}
      await page.click('button[data-effect="download.csv"]');
      const file=await until(()=>fs.readdirSync(downloads).find(f=>f.endsWith('.csv')));
      record(csv,'\uFEFF'+csvLine(header)+csvLine(row),fs.readFileSync(path.join(downloads,file),'utf8'));
    }
    if(Object.keys(formats).length){
      const {DatabaseSync}=await import('node:sqlite');
      const {loadWorld}=await import(pathToFileURL(path.join(cwd,'lib/repository.mjs')));
      const db=new DatabaseSync(path.join(data,profile.contract.database.file),{readOnly:true});
      try{
        const stored=loadWorld(db)['field.collection.rows'];
        requireValue(stored.length===1,'A rejected input was saved.');
        for(const key of Object.keys(formats)){
          requireValue(stored[0][key]===Number(input[key].replace('.','')) && cells[order.indexOf(key)]===input[key],'Stored or displayed precision differs.');
        }
      }finally{db.close();}
      const numeric=get('format.number');
      if(numeric)record(numeric,numeric.fieldIds.map(k=>input[k]),numeric.fieldIds.map(k=>cells[order.indexOf(k)]));
    }
    if(subtitle){
      const [start,end,body]=subtitle.fieldIds;
      await page.click('tbody .actions button');await waitFor(`!!document.querySelector('dialog[open] textarea')`);
      await page.fill('dialog[open] textarea','第一行\n第二行');await page.click('dialog[open] button[type=submit]');
      await waitFor(`document.querySelector('tbody').textContent.includes('第二行')`);
      await submit({...input,[start]:'00:00:01,200',[end]:'00:00:02,000',[body]:'提前'});
      await waitFor(`document.querySelectorAll('tbody tr').length===2`);await reload(2);
      await page.click('button[data-effect="download.srt"]');
      const file=await until(()=>fs.readdirSync(downloads).find(f=>f.endsWith('.srt')));
      record(subtitle,'1\r\n00:00:01,200 --> 00:00:02,000\r\n提前\r\n\r\n2\r\n00:00:03,050 --> 00:00:04,100\r\n第一行\r\n第二行\r\n\r\n',fs.readFileSync(path.join(downloads,file),'utf8'));
    }
    if(plot){
      const [lat,lon]=plot.fieldIds;
      await submit({...input,[lat]:'31.30',[lon]:'121.80'});await waitFor(`document.querySelectorAll('.cp-pin').length===2`);
      const points=await page.eval(`[...document.querySelectorAll('.cp-pin')].map(e=>[e.getBoundingClientRect().x,e.getBoundingClientRect().y])`);
      await page.click('.cp-pin');
      const destination=await page.eval(`document.activeElement.tagName==='TR' && document.activeElement.innerText.includes('121.440')`);
      record(plot,[true,true,true],[points[0][0]<points[1][0],points[0][1]>points[1][1],destination]);
    }
    if(rate){
      // Restart on the same isolated database. The second item exercises a
      // nonintegral price even when the first item is an exact fraction.
      await stop();origin=await launch();await login();await waitFor(`document.querySelectorAll('tbody tr').length===1`);
      const reopened=await values();
      await submit({...input,[rate.fieldId]:'0.99'});await waitFor(`document.querySelectorAll('tbody tr').length===2`);
      const fraction=await page.eval(`[...document.querySelectorAll('tbody tr')].map(r=>[...r.cells].map(c=>c.textContent)).find(row=>row[${order.indexOf(rate.fieldId)}]==='0.99')[${order.length}]`);
      const expected=rate.rounding==='exact'?'pending':((rate.rounding==='nearest'?Math.round:Math.trunc)(99*rate.percent/100)/100).toFixed(2);
      record(get('derive.rate'),['37.00',price,expected],[reopened[order.indexOf(rate.fieldId)],reopened[order.length],/待确定|pending/iu.test(fraction)?'pending':fraction]);
    }
    return rows;
  }finally{
    try{await browser?.close();}finally{
      await stop();
      if(path.dirname(root)===path.resolve(os.tmpdir()) && path.basename(root).startsWith('aisep-effect-host-'))fs.rmSync(root,{recursive:true,force:true,maxRetries:3});
    }
  }
}

export function registeredDesktopChecks({packageDirectory,profile,specification,developmentInput}){
  const effects=developmentInput?.presentationEffects??[];
  if(!effects.length || !effects.every(e=>e.templateSupported && kinds.includes(e.kind)) ||
    new Set(effects.map(e=>e.kind)).size!==effects.length || !resolveBrowserPath())return [];
  const scaffold=buildApplicationScaffold({profile,specification,developmentInput});
  if(!scaffold.prefilled)return [];
  const expected=scaffold.files.filter(f=>f.path.startsWith('application/')).map(f=>({path:f.path,sha256:sha256(f.bytes)}));
  if(!expected.every(f=>fileHash(path.join(packageDirectory,f.path.slice(12)))===f.sha256))return [];
  let observed;
  return [{id:'aisep.desktop.collection',environment:'desktop-browser.foreground',sha256:checkerHash,
    kinds,exclusiveResource:'aisep.desktop.collection',async run({effect,files,binding}){
      requireValue(binding.inputHash===developmentInput.inputHash && files.length===expected.length &&
        expected.every(f=>files.some(actual=>actual.path===f.path && actual.sha256===f.sha256)) &&
        effects.some(e=>canonicalHash(e)===canonicalHash(effect)),'The observed assembly or declaration has changed.');
      observed??=observe({scaffold,specification,profile,effects});
      const pair=(await observed).get(effect.id);
      const observation={binding,effectId:effect.id,...pair};
      return {expectedHash:canonicalHash(pair.expected),observedHash:canonicalHash(pair.actual),evidenceHash:canonicalHash(observation),observation};
    }}];
}
