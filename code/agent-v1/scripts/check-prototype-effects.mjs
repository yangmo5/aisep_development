// Replay an isolated copy of an archived, unmodified first turn. No model or generation calls.
import {pathToFileURL} from 'node:url';import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import assert from 'node:assert/strict';import {createRequire} from 'node:module';
import {readStudioConfig} from '../../studio-config.mjs';import {startServer} from '../server/index.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const code=path.resolve(import.meta.dirname,'../..'),archive=path.join(code,'../proposal/evidence/2026-12-15-effects');
const option=name=>process.argv.includes(name)?process.argv[process.argv.indexOf(name)+1]:null;
const keys=(option('--cases')??'ABPEIFKQR').replace('A-R','ABCDEFGHIJKLMNOPQR').replaceAll(',','');
assert.match(keys,/^[A-RTX]+$/);const dest=option('--output')?path.resolve(option('--output')):fs.mkdtempSync(path.join(os.tmpdir(),'aisep-results-'));
fs.mkdirSync(dest,{recursive:true});console.log(dest);
const file=n=>path.join(dest,n),json=n=>JSON.parse(fs.readFileSync(n,'utf8').replace(/^\uFEFF/,''));
const root=fs.mkdtempSync(path.join(os.tmpdir(),'aisep-replay-'));const dir=path.join(root,'projects');fs.mkdirSync(dir);
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
const app=await startServer(readStudioConfig({overrides:{port:0,dataDir:root}}).options);
let attempts=0;app.modelClient.chat=async()=>{attempts++;throw Error('Playback must remain offline');};
try{for(const key of keys){
 const label=`check-${key}`,result={key,started:new Date().toISOString(),events:[],errors:[]};
 assert.ok(!fs.existsSync(file(label+'.json')));const before=attempts;
 const page=await browser.newPage({viewport:'APREFHN'.includes(key)?{width:1280,height:800}:{width:1440,height:900},timezoneId:'Asia/Shanghai'});page.setDefaultTimeout(5000);
 try{
 page.setDefaultTimeout(10000);
 const historic='GHJL'.includes(key),batch=option('--batch')??({T:'timer',E:'fixed',M:'fast'}[key]??'trial');
 const source=historic?path.join(archive,`../2026-12-15-probes/${'GH'.includes(key)?'first':'next'}-${key}.json`):path.join(archive,`${batch}-${key}.json`);
 const r=json(source);result.historic=historic;
 assert.match(r.id,/^p_\d+_[a-f0-9]+$/);assert.equal(r.status,'prototype');assert.ok(!r.cut);
 const original=path.resolve(code,r.dataDir,'projects',r.id);assert.ok(original.startsWith(path.join(code,'data')+path.sep));
 fs.cpSync(original,path.join(dir,r.id),{recursive:true,filter:p=>!fs.lstatSync(p).isSymbolicLink()&&!path.basename(p).startsWith('.env')});
 result.origin=path.basename(source);result.id=r.id;
 const api=app.baseUrl+'/api/projects/'+r.id+'/requirement-space/trials';const trial=async()=>{const resp=await fetch(api);assert.equal(resp.status,200);return resp.json();};
 page.on('pageerror',err=>result.errors.push(err.message.slice(0,260)));
 await page.context().route('**/*',route=>{const req=route.request(),u=new URL(req.url());
   if(u.origin!==app.baseUrl||req.method()==='POST'&&req.url()!==api&&!(process.argv.includes('--copy')&&req.url()===api.replace(/trials$/,'collection-export'))&&!(process.argv.includes('--change')&&req.url()===api.replace(/trials$/,'rate-column'))){result.errors.push(u.pathname);return route.abort();}
   if(u.pathname.startsWith('/test-page-'))return route.fulfill({contentType:'text/plain',body:u.pathname});return route.continue();});
 const ready=async()=>{await page.locator('.studio-bp[aria-busy=false]').first().waitFor();await page.waitForTimeout(120);};
 const send=async fn=>{const p=page.waitForResponse(res=>res.url()===api&&res.request().method()==='POST');await fn();const res=await p;const data=await res.json();await ready();result.events.push(data.last?.status??res.status());assert.equal(res.status(),200);return data;};
 const reload=async()=>{await page.reload();await ready();};
 await page.goto(app.baseUrl+'/?lang=zh-CN&project='+r.id);await ready();const init=await trial();result.hash=init.working?.hash;result.flow=init.flowCheck?.status;
 const cp=page.getByTestId('collection'),row=cp.locator('.cp-row'),form=cp.locator('form.cp-form'),field=n=>form.locator('.cp-input').nth(n);
 const add=async vals=>{for(const [i,v] of vals.entries())await field(i).fill(v);const res=await send(()=>form.locator('button[type=submit]').click());assert.equal(res.last?.status,'allowed');};
 const checkError=async (n,v)=>{const previous=(await trial()).revision;await field(n).fill(v);await form.locator('button[type=submit]').click();await field(n).locator('xpath=..').locator('.cp-problem:not(:empty)').waitFor();assert.equal(await field(n).inputValue(),v);assert.equal((await trial()).revision,previous);result.rejected=true;};
 if(key==='X'){
    const spec=json(path.join(archive,'compound.json'));assert.equal(r.input,spec.input);assert.ok(process.argv.includes('--change'));
    const [name,target,price]=spec.sample,url=app.baseUrl+target;
    const readExport=async()=>{const pending=page.waitForEvent('download');await cp.getByRole('button',{name:/导出 CSV/}).click();const d=await pending;assert.equal(await d.failure(),null);return fs.readFileSync(await d.path(),'utf8');};
    const navigate=async()=>{const popup=page.waitForEvent('popup');await cp.getByRole('link',{name,exact:true}).press('Enter');const child=await popup;await child.waitForLoadState();assert.equal(child.url(),url);assert.equal(await child.locator('body').innerText(),target);result.events.push('title-opened');await child.close();};
    await add([name,url,price]);await reload();await navigate();
    const original=await readExport();assert.equal(original,`\uFEFF展商名称,官网网址,价格\r\n${name},${url},225.50\r\n`);
    const message=page.locator('textarea[name=message]:visible');await message.fill(spec.change);const feedback=async()=>{await message.locator('xpath=ancestor::form').locator('button[type=submit]').click();await page.getByTestId('rate-apply').waitFor();};
    await feedback();const dialog=page.locator('.studio-rule-dialog:visible');assert.match(await dialog.innerText(),/180\.40/);await dialog.getByRole('button',{name:'取消'}).click();assert.equal(await readExport(),original);
    const old=await trial();await feedback();await page.getByTestId('rate-apply').click();await page.locator('.cp-derived').waitFor();await reload();await navigate();const now=await trial();
    assert.notEqual(now.working.hash,old.working.hash);assert.equal(now.worldHash,old.worldHash);result.beforeHash=result.hash;result.hash=now.working.hash;result.testOnly=true;
    const output=await readExport();assert.equal(output,`\uFEFF展商名称,官网网址,价格,早鸟价\r\n${name},${url},225.50,180.40\r\n`);fs.writeFileSync(file('X.csv'),output);
 }else if(key==='Q'||key==='P'){
    await field(0).fill('青釉杯');await checkError(1,'36.505');assert.equal(await field(0).inputValue(),'青釉杯');await add(['青釉杯','36.50']);await reload();assert.match(await row.first().innerText(),/青釉杯[\s\S]*36\.50/);
    if(key==='Q'){
      const download=async()=>{const p=page.waitForEvent('download');await cp.getByRole('button',{name:/导出 CSV/}).click();const d=await p;assert.equal(await d.failure(),null);return fs.readFileSync(await d.path(),'utf8');};
      if(process.argv.includes('--change')){
        const message=page.locator('textarea[name=message]:visible');
        const text='再加一列会员价，按原价九折，导出也带上。';
        await message.fill(text);const sendFeedback=()=>message.locator('xpath=ancestor::form').locator('button[type=submit]').click();
        await sendFeedback();const dialog=page.locator('.studio-rule-dialog:visible');
        await page.getByTestId('rate-apply').waitFor();assert.match(await dialog.innerText(),/32\.85/);await page.screenshot({path:file('change-preview.png')});
        await dialog.getByRole('button',{name:'取消'}).click();assert.equal(await message.inputValue(),text);assert.doesNotMatch(await download(),/会员价/);
        const rounding=process.argv.includes('--rounding');
        if(rounding)await add(['杯垫','1.05']);
        const old=await trial();await sendFeedback();
        if(rounding){
          await dialog.getByText(/请选择计算方式/).waitFor();assert.ok(!await page.getByTestId('rate-apply').isVisible());
          await dialog.getByRole('button',{name:'四舍五入到分'}).click();await page.getByTestId('rate-apply').waitFor();assert.match(await dialog.innerText(),/0\.95/);
          assert.equal((await trial()).worldHash,old.worldHash);await page.screenshot({path:file('rounding.png')});
        }
        await page.getByTestId('rate-apply').click();await page.locator('.cp-derived').first().waitFor({timeout:12000});await reload();
        const now=await trial();assert.notEqual(old.working.hash,now.working.hash);assert.equal(now.worldHash,old.worldHash);result.beforeHash=result.hash;result.hash=now.working.hash;result.testOnly=true;
        assert.match(await row.filter({hasText:'青釉杯'}).innerText(),/32\.85/);const revised=await download();assert.equal(revised,'\uFEFF作品名,价格,会员价\r\n青釉杯,36.50,32.85\r\n'+(rounding?'杯垫,1.05,0.95\r\n':''));fs.writeFileSync(file('changed.csv'),revised);
      }else{
      await add(['碗,"春"','0.05']);const payload=await download();assert.equal(payload,'\uFEFF作品名,价格\r\n青釉杯,36.50\r\n"碗,""春""",0.05\r\n');fs.writeFileSync(file('Q.csv'),payload);
      await cp.getByRole('searchbox').fill('青釉');assert.equal(await download(),'\uFEFF作品名,价格\r\n青釉杯,36.50\r\n');await cp.getByRole('searchbox').clear();result.filtered=true;
      }
    }
    if(process.argv.includes('--copy')&&key==='Q'){
      await page.getByTestId('collection-export-menu').click();const pending=page.waitForEvent('download');await page.getByTestId('collection-with-records').click();const d=await pending;
      const where=path.join(root,'export.html');await d.saveAs(where);const offline=await browser.newPage({offline:true});offline.setDefaultTimeout(7500);
      offline.on('pageerror',e=>result.errors.push(e.message));await offline.goto(pathToFileURL(where).href);await offline.locator('.cp-row').first().waitFor();
      const offlineFile=offline.waitForEvent('download');await offline.getByRole('button',{name:/导出 CSV/}).click();const exported=await offlineFile;
      assert.equal(fs.readFileSync(await exported.path(),'utf8'),fs.readFileSync(file('changed.csv'),'utf8'));
      await offline.screenshot({path:file('offline.png')});await offline.context().close();result.offlineAlsoPassed=true;
    }
 }else if(key==='A'||key==='B'){
    if(key==='B'){await field(0).fill('书店');await checkError(1,'bad url');}
    for(const [title,n] of [['书店',1],['图书馆',2]])await add([title,app.baseUrl+'/test-page-'+n]);await reload();assert.equal(await row.count(),2);
    if(key==='B')for(const [title,n] of [['书店',1],['图书馆',2]]){
      const a=cp.getByRole('link',{name:title,exact:true});const popup=page.waitForEvent('popup');if(n===1)await a.click();else await a.press('Enter');const child=await popup;await child.waitForLoadState();assert.equal(child.url(),app.baseUrl+'/test-page-'+n);assert.equal(await child.locator('body').innerText(),'/test-page-'+n);result.events.push('arrived-'+n);await child.close();
    }
 }else if('CDO'.includes(key)){
    const el=k=>page.getByTestId('activity-'+k);
    const day=await page.evaluate(()=>{const now=new Date();return [0,1].map(d=>new Date(Date.UTC(now.getFullYear(),now.getMonth(),now.getDate()-d)).toISOString().slice(0,10))});
    const put=async(n,age)=>{await el('amount').fill(String(n));await el('date').fill(day[age]);const updated=await send(()=>el('add').click());assert.equal(updated.last.status,'allowed');};
    await put(key==='O'?100:key==='C'?3:21,1);await put(key==='O'?115:20,0);if(key!=='O')await put(22,0);await reload();
    const total=await el('total').innerText();result.total=total;
    if(key==='D'){assert.match(total,/20.*22/su);assert.doesNotMatch(total,/42/);const chart=page.locator('.act-column');assert.equal(await chart.count(),7);assert.doesNotMatch(await chart.first().locator('b').innerText(),/0/);assert.match(await chart.nth(5).locator('b').innerText(),/21/);}
    else assert.equal(Number(total),key==='C'?42:15);
 }else if('GH'.includes(key)){
    const panel=page.locator('.studio-bp[aria-busy=false]').first(),editor=panel.locator('form.studio-bp-form'),controls=editor.locator('input,select');
    const enter=async(values,reason)=>{
      if(!await editor.isVisible())await panel.getByRole('button',{name:init.commands[0].name,exact:true}).last().click();
      const prev=await trial();for(const [i,value] of values.entries())if(typeof value==='boolean')await controls.nth(i).selectOption(String(value));else await controls.nth(i).fill(value);
      const got=await send(()=>editor.locator('[type=submit]').click());assert.equal(got.last.status,reason?'denied':'allowed');
      if(reason){assert.ok(got.last.reasonCodes.includes(reason));assert.equal(prev.worldHash,got.worldHash);assert.deepEqual(await controls.evaluateAll(els=>els.map(e=>e.value)),values.map(String));}
    };
    if(key==='G'){await enter(['10:00','11:00']);await enter(['10:30','11:30'],'GUARD_DENIED');await enter(['16:00','15:00'],'INVALID_TIME_RANGE');await enter(['16:30','16:30'],'INVALID_TIME_RANGE');await enter(['13:00','14:00']);}
    else {await enter(['甲','2026-12-15',true]);await enter(['乙','2026-12-15',false]);await enter(['乙','2026-12-16',true]);await enter(['乙','2026/12/16',false]);await enter(['乙','2026/02/29',true],'INVALID_DATE');}
    await reload();const entries=panel.locator('table.studio-bp-table tbody tr');await entries.first().waitFor();assert.equal(await entries.count(),key==='G'?2:3);assert.match(await entries.last().innerText(),key==='G'?/13:00.*14:00/s:/乙.*2026-12-16.*否/s);
 }else if('ML'.includes(key)){
    const panel=page.getByTestId('linked-records'),editor=panel.locator('form');
    const click=name=>panel.getByRole('button',{name,exact:true}).click();
    const perform=async(name,values,parent)=>{await click(name);await editor.waitFor();for(const [i,v] of values.entries())await editor.locator('input').nth(i).fill(v);
      if(parent)await editor.locator('select').selectOption({label:parent});
      const data=await send(()=>editor.locator('[type=submit]').click());assert.equal(data.last.status,'allowed');};
    if(key==='L'){
      const tree=panel.getByTestId('record-hierarchy');for(const [child,parent] of [['甲',null],['乙','甲'],['丙','乙']]){await perform('添加成员',[child],parent);await tree.getByText(child,{exact:true}).waitFor();}
      await click('收起乙');assert.equal(await tree.getByText('丙',{exact:true}).isVisible(),false);await reload();await panel.getByRole('button',{name:'展开乙',exact:true}).press('Enter');await tree.getByText('丙',{exact:true}).waitFor();
    }else {
      await perform('新建小班',['晚班','1']);await perform('报名',['甲']);await perform('报名',['乙']);const detail=panel.locator('.lr-table tbody tr');await detail.nth(1).waitFor();assert.match(await detail.nth(1).innerText(),/乙.*候补/);await perform('退出报名',['甲']);
      for(const wait of [false,true]){if(wait)await reload();await detail.nth(1).waitFor();assert.match(await detail.nth(1).innerText(),/乙.*已录取/);}
    }
 }else if(key==='T'){
    const timer=page.getByTestId('session-timer');const act=op=>send(()=>timer.getByTestId('timer-'+op).click());
    assert.equal(init.timer.target,1800);await timer.getByRole('spinbutton').fill('6');await send(()=>timer.getByText('调整提醒',{exact:true}).click());
    await act('start');await page.waitForTimeout(1150);const paused=await act('pause');assert.ok(paused.timer.elapsed>0&&paused.timer.elapsed<6);
    await page.waitForTimeout(1700);await reload();assert.equal((await trial()).timer.elapsed,paused.timer.elapsed);result.pausedAt=paused.timer.elapsed;
    await act('resume');await timer.getByRole('alert').waitFor({timeout:11000});await reload();await page.waitForTimeout(1100);
    const history=(await trial()).history.filter(h=>h.operationId==='action.timer.notify');assert.equal(history.length,1);assert.equal(history[0].status,'allowed');result.notifications=history.length;
    await page.screenshot({path:file('T-reminded.png')});await act('end');await act('cancel');assert.equal((await trial()).timer.enabled,false);
 }else if(key==='J'){
    const library=page.getByTestId('audio-library');await library.waitFor();const drop=page.getByTestId('audio-drop');
    const wav=Buffer.alloc(16044);wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);
    wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);wav.writeUInt32LE(16000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(16000,40);
    for(let i=0;i<8000;i++)wav.writeInt16LE(Math.round(Math.sin(2*Math.PI*440*i/8000)*1800),44+2*i);
    const fire=async()=>{const dt=await page.evaluateHandle(bytes=>{const transfer=new DataTransfer();transfer.items.add(new File([new Uint8Array(bytes)],'tone.wav',{type:'audio/wav'}));return transfer;},Array.from(wav));await drop.dispatchEvent('drop',{dataTransfer:dt});await dt.dispose();};
    const choose=(name,buffer)=>library.locator('input[type=file]').setInputFiles({name,mimeType:'audio/wav',buffer});
    await choose('broken.wav',Buffer.from('invalid audio'));await library.getByText(/无法解码/).waitFor();assert.equal((await trial()).revision,init.revision);
    await send(fire);await library.getByText('tone.wav').waitFor();const play=async idx=>{await send(()=>library.getByRole('button',{name:'试听'}).nth(idx).click());await page.waitForFunction(()=>document.querySelector('.bp-audio audio')?.currentTime>0.08);const info=await library.locator('audio').evaluate(e=>[e.currentTime,e.duration,e.src]);assert.equal(info[1],1);result.events.push(['playbackSeconds',info[0]]);return info[2];};
    const first=await play(0);await library.getByText('停止').click();assert.equal(await library.locator('audio').count(),0);
    await send(()=>choose('next.wav',wav));assert.notEqual(first,await play(1));await page.screenshot({path:file('J-playing.png')});await reload();
    assert.equal(await library.getByText('重新选择文件').count(),2);assert.equal(await library.locator('audio').count(),0);result.reselect=true;
 }else if(key==='N'){
    await add(['00:00:03,050','00:00:04,100','原字幕']);await field(0).fill('00:00:01.200');await field(2).fill('不改');await checkError(1,'00:00:01,000');
    await add(['00:00:01.200','00:00:02,000','不改']);await reload();
    await row.filter({hasText:'原字幕'}).getByRole('button',{name:'编辑'}).click();await field(2).fill('第一行\n第二行');await send(()=>form.locator('button[type=submit]').click());await reload();
    const pending=page.waitForEvent('download');await cp.getByRole('button',{name:'导出 SRT'}).click();const download=await pending;
    assert.match(download.suggestedFilename(),/\.srt$/);const body=fs.readFileSync(await download.path(),'utf8');fs.writeFileSync(file('N.srt'),body);
    assert.equal(body,'1\r\n00:00:01,200 --> 00:00:02,000\r\n不改\r\n\r\n2\r\n00:00:03,050 --> 00:00:04,100\r\n第一行\r\n第二行\r\n\r\n');result.events.push('verified-file');
 }else if(key==='R'){await add(['2.75']);await reload();assert.match(await row.innerText(),/2\.75/);await checkError(0,'2.759');}
 else if(key==='E'){
    await field(0).fill('靛蓝');for(const [hex,rgb] of [['#2255CC','rgb(34, 85, 204)'],['#F1B640','rgb(241, 182, 64)']]){await field(1).fill(hex);assert.equal(await cp.locator('.cp-swatch').evaluate(e=>getComputedStyle(e).backgroundColor),rgb);result.events.push(rgb);}
    await checkError(1,'#XYZ');await field(1).fill('#2255CC');
 }else if(key==='K'){await cp.locator('textarea').fill('## 小记\n**标题**');const preview=cp.locator('.cp-render');assert.equal(await preview.locator('h2').textContent(),'小记');assert.equal(await preview.locator('strong').textContent(),'标题');await cp.locator('textarea').press('End');await cp.locator('textarea').pressSequentially(' next');assert.match(await preview.innerText(),/next/);assert.equal(await row.count(),0);}
 else if(key==='I'){await add(['one','一号答案']);await add(['two','二号答案']);const card=row.locator('xpath=self::*[@data-key="1"]');assert.doesNotMatch(await cp.innerText(),/号答案/);await card.locator('.cp-flip').press('Enter');assert.match(await card.innerText(),/一号答案/);assert.doesNotMatch(await cp.innerText(),/二号答案/);}
 else if(key==='F'){await add(['西站','31.22','121.44']);await add(['东站','31.23','121.56']);await reload();const pins=cp.locator('.cp-pin');assert.equal(await pins.count(),2);const xs=await pins.evaluateAll(els=>els.map(e=>e.getBoundingClientRect().x));assert.ok(Math.abs(xs[0]-xs[1])>35);await pins.first().click();assert.equal(await page.locator(':focus').getAttribute('data-key'),'1');result.positions=xs;}
 else throw Error('No check for '+key);
 await page.screenshot({path:file(label+'.png')});result.text=await page.locator('.studio-bp').first().innerText();assert.equal((await trial()).working.hash,result.hash);result.builds=app.store.listRuns(r.id).filter(x=>x.scope!=='requirements_candidate_only').length;assert.equal(result.builds,0);assert.equal(attempts,before);assert.deepEqual(result.errors,[]);result.ok=true;
 }catch(e){result.errors.push(e.stack?.slice(0,580));await page.screenshot({path:file(label+'-failed.png')}).catch(()=>{});process.exitCode=1;}
 finally {result.ms=Date.now()-Date.parse(result.started);result.calls=attempts-before;fs.writeFileSync(file(label+'.json'),JSON.stringify(result,null,2));console.log(key,result.ok??false,...result.errors);await page.context().close();}
}}finally{await browser.close();await app.close();}
