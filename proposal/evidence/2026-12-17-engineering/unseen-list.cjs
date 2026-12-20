const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');const {chromium}=require('playwright');
const [source='N1-initial',tag='N1-business',port='4370',mode='first']=process.argv.slice(2);const dir=path.join(__dirname,'unseen',tag);fs.mkdirSync(dir);
const project=JSON.parse(fs.readFileSync(path.join(__dirname,'unseen',source,'turn.json'))).project;
const root='http://127.0.0.1:'+port,trial=root+'/api/projects/'+project+'/requirement-space/trials';const o={project,source,mode,began:new Date().toISOString(),posts:[],errors:[],steps:[]};const save=()=>fs.writeFileSync(path.join(dir,'result.json'),JSON.stringify(o,null,2));
(async()=>{const b=await chromium.launch({channel:'chrome',headless:true});const p=await b.newPage({viewport:{width:1280,height:800},timezoneId:'Asia/Shanghai'});p.setDefaultTimeout(11000);
 const form=p.locator('.cp-form'),shot=k=>p.screenshot({path:path.join(dir,k+'.png')}),rows=p.locator('.cp-row');const state=()=>fetch(trial).then(r=>r.json());
 const records=async()=>Object.fromEntries(await rows.evaluateAll(list=>list.map(el=>[el.dataset.key,el.innerText])));p.on('request',r=>{if(r.method()==='POST')o.posts.push(new URL(r.url()).pathname)});p.on('pageerror',e=>o.errors.push(e.message.slice(0,80)));
 const fill=async(label,text)=>form.getByLabel(label,{exact:true}).fill(String(text));
 const submit=async()=>{const before=(await state()).worldHash;const [resp]=await Promise.all([p.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes('/trials')),form.locator('button[type=submit]').click()]);assert.ok(resp.ok());await p.waitForLoadState('networkidle');await p.getByText('正在读取记录…',{exact:true}).waitFor({state:'hidden'});const s=await state();assert.notEqual(s.worldHash,before);const r=await records();o.steps.push({op:s.last?.actionId,hash:s.worldHash,r});save();return r};
 try{
  await p.goto(root+'/?lang=zh-CN&project='+project);await form.waitFor();await p.waitForLoadState('networkidle');if(mode==='resume')await rows.nth(1).waitFor();o.initial=await records();o.fields=await form.locator('.cp-input').evaluateAll(ll=>ll.map(e=>e.getAttribute('aria-label')));o.initialState=(await state()).worldHash;await shot('before');
  if(mode==='first'||mode==='resume'){
   if(mode==='first'){
    assert.equal(Object.keys(o.initial).length,0);
    for(const [length,note]of [[120,'第一版'],[300,'第二版']]){await fill('书名','渡口');await fill('当前页',0);if(o.fields.includes('总页数'))await fill('总页数',length);if(o.fields.includes('备注'))await fill('备注',note);await submit();}
   }
    await rows.nth(1).waitFor();const items=Object.keys(await records());assert.equal(items.length,2);const second=rows.filter({has:p.locator('*')}).first();const key=await second.getAttribute('data-key');const other=items.find(k=>k!==key);o.editedKey=key;o.untouchedKey=other;
    const firstText=(await records())[other];await second.getByRole('button',{name:'编辑',exact:true}).click();await fill('当前页',84);await submit();await rows.filter({hasText:'84'}).first().waitFor();const saved=await records();assert.equal(saved[other],firstText);assert.match(saved[key],/84/);await p.reload();await form.waitFor();await rows.nth(1).waitFor();assert.deepEqual(await records(),saved);o.stable=true;await shot('same-name');
    if(!o.fields.includes('总页数')){o.limitation='原始短句没有说明总页数和版本，首版未提供总页数校验。';}else{
      await p.locator('.cp-row[data-key="'+key+'"]').getByRole('button',{name:'编辑',exact:true}).click();await fill('当前页',301);const prior=(await state()).worldHash;await form.locator('button[type=submit]').click();await p.waitForLoadState('networkidle');assert.equal((await state()).worldHash,prior);o.refusal=true;await shot('denied');
    }
  }
  o.final=await records();o.finalState=(await state()).worldHash;o.text=(await p.locator('body').innerText()).slice(-600);assert.equal(o.errors.length,0);o.ok=!o.limitation;
 }catch(e){o.error=e.message.slice(0,260);o.text=(await p.locator('body').innerText()).slice(-650);await shot('failure');process.exitCode=1}finally{o.end=new Date().toISOString();save();console.log(o.stable,o.fields,o.limitation,o.error);await b.close()}
})().catch(e=>{console.error(e.message.slice(0,160));process.exitCode=1});
