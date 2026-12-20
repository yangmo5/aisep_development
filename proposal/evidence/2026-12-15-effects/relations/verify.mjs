// Run with the workspace runtime's node_modules on NODE_PATH. Only copies are writable.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {readStudioConfig} from '../../../../code/studio-config.mjs';
import {startServer} from '../../../../code/agent-v1/server/index.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const here=import.meta.dirname,read=file=>JSON.parse(fs.readFileSync(path.resolve(here,file),'utf8'));
const run=process.argv[2]||'replay';assert.match(run,/^[a-z0-9-]+$/);
const out=path.join(here,run);fs.mkdirSync(out);
const digest=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const outputs={started:new Date().toISOString(),node:process.version,playwright:createRequire(import.meta.url)('playwright/package.json').version,modelAttempts:0,cases:[]};
const save=()=>fs.writeFileSync(path.join(out,'checks.json'),JSON.stringify(outputs,null,2)+'\n');
const copyRoot=fs.mkdtempSync(path.join(os.tmpdir(),'aisep-relation-browser-'));
const options=readStudioConfig({root:copyRoot,env:{},overrides:{port:0,dataDir:copyRoot}}).options;
const app=await startServer({...options,modelClient:{chat:async()=>{outputs.modelAttempts++;throw Error('Offline trial');}}});
let browser;
try{
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  outputs.chrome=browser.version();
  const width=Number(process.argv[3]||1440);assert.ok([1440,1280].includes(width));
  const viewport={width,height:width===1440?900:800};
  for(const code of ['M','L','forum']){
    const source=code==='forum'?{...read('../../2026-12-15-interaction/showcase.json')[0],dataDir:'data/studio-interaction-showcase'}:read('../../2026-12-15-probes/next-'+code+'.json');
    const {id,dataDir}=source;assert.match(id,/^p_\d+_[a-z0-9]+$/);assert.match(dataDir,/^data\/studio-[\w-]+$/);
    const src=path.resolve(here,'../../../../code',dataDir,'projects',id),dest=path.join(copyRoot,'projects',id);
    fs.cpSync(src,dest,{recursive:true,force:false,errorOnExist:true,filter:n=>!fs.lstatSync(n).isSymbolicLink()&&!path.basename(n).startsWith('.env')});
    const api=app.baseUrl+`/api/projects/${id}/requirement-space/trials`,url=app.baseUrl+'/?lang=zh-CN&project='+id;
    const s={code,id,viewport,started:new Date().toISOString(),sourceSpace:digest(path.join(src,'dsl/requirement-space/space.json')),posts:[],detailReads:0,blocked:[],errors:[],steps:[]};outputs.cases.push(s);
    const page=await browser.newPage({viewport,timezoneId:'Asia/Shanghai',serviceWorkers:'block'});page.setDefaultTimeout(4500);
    page.on('pageerror',err=>s.errors.push(err.message));
    await page.route('**/*',route=>{
      const req=route.request(),u=new URL(req.url());
      if(u.origin===app.baseUrl){
        if(req.method()==='GET'){if(u.searchParams.has('table'))s.detailReads++;return route.continue();}
        if(req.method()==='POST'&&req.url()===api){const {kind,actionId,participant}=req.postDataJSON();
          if(['command','role','query'].includes(kind)){s.posts.push({kind,actionId,participant});return route.continue();}}
      }
      s.blocked.push([req.method(),u.pathname]);return route.abort();
    });
    const detailResults=[];
    page.on('response',response=>{
      const u=new URL(response.url());if(!u.searchParams.has('table') || response.status()!==200)return;
      detailResults.push(response.json().then(value=>{
        const key=JSON.parse(u.searchParams.get('key'));
        return {revision:value.revision,key,rows:value.related.flatMap(q=>q.rows??[])};
      }));
    });
    const readTrial=async()=>{const r=await fetch(api);assert.equal(r.status,200);return r.json();};
    const bp=page.locator('.studio-bp').first(),panel=bp.getByTestId('linked-records'),form=panel.locator('form');
    const ready=async()=>{await page.locator('.studio-bp[aria-busy="false"]').first().waitFor();await panel.waitFor()};
    const click=name=>panel.getByRole('button',{name,exact:true}).click();
    const fill=async values=>{const fields=form.locator('input,textarea');assert.equal(await fields.count(),values.length);for(const [i,val] of values.entries())await fields.nth(i).fill(String(val));};
    const send=async (action=()=>form.locator('[type=submit]').click(),status='allowed')=>{
      const [r]=await Promise.all([page.waitForResponse(r=>r.request().method()==='POST'&&r.url()===api),action()]);
      assert.equal(r.status(),200);const v=await r.json();if(v.linkedRecords)await ready();else await page.locator('.studio-bp[aria-busy="false"]').first().waitFor();if(status)assert.equal(v.last?.status,status);return v;
    };
    const capture=async name=>{
      const v=await readTrial(),text=await panel.innerText();
      const overflow=await panel.evaluate(n=>n.scrollWidth-n.clientWidth);assert.ok(overflow<=1);
      s.steps.push({name,revision:v.revision,world:v.worldHash,text,overflow});save();
      await page.screenshot({path:path.join(out,code+'-'+name+'.png')});
    };
    try{
      const init=await readTrial();s.working=init.working.hash;s.initialRevision=init.revision;
      const runs=()=>app.store.listRuns(id).filter(r=>r.scope!=='requirements_candidate_only').length;
      const beforeRuns=runs();await page.goto(url);await ready();
      if(code==='M'){
        const row=name=>panel.locator('.lr-child').filter({hasText:name});
        async function verify(pairs){
          for(const [name,status] of pairs){const r=row(name);await r.getByText(status,{exact:true}).waitFor();assert.equal(await r.count(),1);}
          assert.equal(await panel.locator('.lr-child').count(),pairs.length);
          assert.doesNotMatch(await panel.innerText(),/enrolled|withdrawn|waitlisted|Read |Create |Register |Withdraw /i);
        }
        async function create(name,capacity=1){await click('新建班级');await fill([name,capacity]);await send();await panel.getByText(name,{exact:true}).waitFor();}
        async function register(name){await click('报名');await fill([name]);await send();await row(name).waitFor();}
        async function open(name){await click('← 返回列表');await panel.locator('.lr-row').filter({hasText:name}).press('Enter');}
        const first=[['丁','已录取'],['甲','已录取'],['戊','候补']];
        await create('早班',2);await register('丁');await register('甲');await register('戊');await verify(first);await capture('other-before');
        await create('晚班');await register('甲');await register('乙');await register('丙');
        await verify([['甲','已录取'],['乙','候补'],['丙','候补']]);await capture('before');
        const prev=await readTrial();await click('退出报名');await fill(['丁']);const denied=await send(undefined,'denied');
        assert.equal(denied.worldHash,prev.worldHash);assert.equal(await form.locator('input').inputValue(),'丁');await capture('denied');
        await fill(['甲']);await send();const promoted=[['甲','已退出'],['乙','已录取'],['丙','候补']];await verify(promoted);assert.equal(await row('丙').getByRole('cell').last().innerText(),'1');await capture('promoted');
        await page.reload();await ready();await verify(promoted);await capture('reload');
        await open('早班');await verify(first);await capture('other-after');
        await open('晚班');await verify(promoted);await click('退出报名');await fill(['乙']);await send();
        await verify([['甲','已退出'],['乙','已退出'],['丙','已录取']]);await capture('next');
        const details=await Promise.all(detailResults);assert.ok(details.length>=8);
        for(const result of details)assert.ok(result.rows.every(row=>row.classId===result.key));
        s.scopeChecks=details.map(({revision,key,rows})=>({revision,key,count:rows.length}));
        const guest=await send(()=>bp.getByRole('combobox',{name:'试用角色'}).selectOption(''),null);
        assert.equal(guest.linkedRecords,undefined);assert.equal(await panel.count(),0);assert.equal(await bp.locator('.lr-table').count(),0);
        s.guestHasNoLinkedRows=true;
      }else if(code==='L'){
        const tree=panel.getByTestId('record-hierarchy');
        for(const [name,parent] of [['甲',null],['乙','甲'],['丙','乙']]){
          await click('添加成员');await fill([name]);const picker=form.locator('select');
          if(parent)await picker.selectOption({label:parent});else assert.equal(await picker.inputValue(),'0');
          if(name==='丙'){
            assert.equal(await panel.getByRole('button',{name:'添加成员',exact:true}).count(),1);
            s.picker=await picker.locator('option').allTextContents();await capture('parent');
            await page.reload();await ready();assert.equal(await picker.locator('option:checked').innerText(),'乙');
            assert.equal(await form.locator('input').inputValue(),'丙');
          }
          await send();await tree.getByText(name,{exact:true}).waitFor();
        }
        const all=async()=>{for(const name of ['甲','乙','丙'])await tree.getByText(name,{exact:true}).waitFor();};
        await all();await capture('expanded');const reads=s.detailReads,posts=s.posts.length;
        await click('收起乙');assert.equal(await tree.getByText('丙',{exact:true}).isVisible(),false);await capture('collapsed');
        await page.reload();await ready();await panel.getByRole('button',{name:'展开乙',exact:true}).press('Enter');await all();await capture('restored');
        await click('收起甲');assert.equal(await tree.getByText('乙',{exact:true}).isVisible(),false);
        await panel.locator('input[type=search]').fill('丙');await all();await capture('search');
        assert.equal(s.posts.length,posts);assert.equal(s.detailReads,reads);
        await panel.locator('input[type=search]').fill('');
        await click('添加成员');await fill(['丁']);await form.locator('select').selectOption({label:'无上级（顶层）'});await send();
        assert.equal(await tree.getByText('乙',{exact:true}).isVisible(),false,'Adding another root must not unfold the first branch');
        await click('添加成员');await fill(['戊']);await form.locator('select').selectOption({label:'乙'});await send();
        await all();await tree.getByText('戊',{exact:true}).waitFor();await capture('branches');
      }else{
        const people=bp.getByRole('combobox',{name:'试用身份'});if(await people.inputValue()!=='role.member#2')await send(()=>people.selectOption('role.member#2'),null);
        const topic=panel.locator('.lr-row').filter({hasText:'周五读书会'});await topic.press('Enter');await panel.locator('.lr-child').first().waitFor();
        await click('回复');const body=form.locator('textarea');await body.fill('仅乙的临时回复');
        const second=await people.inputValue();await send(()=>people.selectOption(second.split('#')[0]),null);
        assert.doesNotMatch(await panel.innerText(),/仅乙的临时回复/);await topic.click();await click('回复');assert.equal(await body.inputValue(),'');
        await body.fill('仅甲的临时回复');await send(()=>people.selectOption(second),null);assert.equal(await body.inputValue(),'仅乙的临时回复');
        await page.reload();await ready();assert.equal(await body.inputValue(),'仅乙的临时回复');await send();
        await panel.locator('.lr-child').filter({hasText:'仅乙的临时回复'}).waitFor();await capture('reply');
      }
      const done=await readTrial();s.finalRevision=done.revision;s.workingUnchanged=done.working.hash===s.working;
      s.newBuilds=runs()-beforeRuns;assert.equal(s.newBuilds,0);assert.ok(s.workingUnchanged);assert.equal(outputs.modelAttempts,0);
      assert.deepEqual(s.errors,[]);assert.deepEqual(s.blocked,[]);s.passed=true;
    }catch(err){s.passed=false;s.failure=err.message.slice(0,750);console.error(code,s.failure);process.exitCode=1;
      await page.screenshot({path:path.join(out,code+'-interrupted.png')}).catch(()=>{});
    }finally{s.finished=new Date().toISOString();await page.close();save();console.log(code,s.passed,s.steps.map(r=>r.name),s.errors,s.blocked);}
  }
}finally{await browser?.close();await app.close();outputs.finished=new Date().toISOString();save();}
