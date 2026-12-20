const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');const {chromium}=require('playwright');
const [suffix,tag,port='4367']=process.argv.slice(2),id='p_20261216_9c0f43',source=JSON.parse(fs.readFileSync(path.join(__dirname,'check-block-'+suffix+'.json')));
assert.ok(source.ok);const folder=path.join(__dirname,tag);fs.mkdirSync(folder);const url='http://127.0.0.1:'+port,project=path.resolve('code/data/studio-engineering-1217'+suffix,'projects',id);
const data={suffix,tag,start:new Date().toISOString(),input:source.input,simulation:true,humanApproval:false,requests:[],results:[],stages:[],errors:[]};const save=()=>fs.writeFileSync(path.join(folder,'result.json'),JSON.stringify(data,null,2));save();
const stage=async name=>{
 const {status,revision}=JSON.parse(fs.readFileSync(path.join(project,'deployment-application-state.json')));const old=await fetch(source.previous+'health',{signal:AbortSignal.timeout(5000)}).then(r=>r.status).catch(()=>null);
 const row={name,at:new Date().toISOString(),status,revision,old,revisions:fs.readdirSync(path.join(project,'revisions'))};data.stages.push(row);console.log(name,status,revision,old,row.revisions.join(','));save();return row;
};
(async()=>{const b=await chromium.launch({channel:'chrome',headless:true}),p=await b.newPage({viewport:{width:1280,height:800}});p.setDefaultTimeout(46000);const by=n=>p.getByTestId(n),snap=k=>p.screenshot({path:path.join(folder,k+'.png')});
 p.on('request',r=>{if(r.method()==='POST')data.requests.push(new URL(r.url()).pathname.split('/').at(-1))});
 p.on('response',async r=>{const route=new URL(r.url()).pathname.split('/').at(-1);if(!['lifecycle','messages','deployment'].includes(route))return;const j=await r.json().catch(()=>null);const d=j?.deployment??j;data.results.push({at:new Date().toISOString(),route,status:r.status(),state:d?.status,reasons:d?.reasons?.map(v=>v.code+' '+v.message),prev:d?.previous?.revision,permitted:j?.permittedActions?.openSystem,ready:j?.permittedActions?.deploy});save()});
 p.on('pageerror',e=>data.errors.push(e.message.slice(0,120)));
 try{
  await p.goto(url+'/?lang=zh-CN&project='+id+'&tab=build');await by('progress-start').waitFor();await p.waitForLoadState('networkidle');await stage('before');const detail=p.locator('.progress-problem summary');if(await detail.isVisible())await detail.click();await snap('before');
  const prev=by('progress-previous');assert.equal(await prev.getAttribute('href'),source.previous);const [old]=await Promise.all([p.context().waitForEvent('page'),prev.click()]);await old.locator('[name=username]').waitFor();await old.close();
  const [resp]=await Promise.all([p.waitForResponse(r=>r.url().endsWith('/messages')&&r.request().method()==='POST'),by('progress-start').click()]);const admitted=await resp.json();assert.equal(resp.status()>=200&&resp.status()<300,true);assert.ok(admitted.runId);data.run=admitted.runId;assert.equal(resp.request().postDataJSON().expectedDevelopmentInputHash,source.input);save();await stage('admitted');
  await p.waitForTimeout(1600);await snap('building');
  for(let i=1;i<=60;i++){
   const run=JSON.parse(fs.readFileSync(path.join(project,'runs',admitted.runId,'run.json')));if(!['running','queued'].includes(run.status)){data.runStatus=run.status;break;}
   if(i%5===0)await stage('building-'+i);await p.waitForTimeout(1800);
  }
  await stage('after-run');await by('progress-deploy').waitFor({timeout:70000});await p.waitForLoadState('networkidle');await snap('before-deployment');await stage('before-deployment');
  const ref=await fetch(url+'/api/projects/'+id+'/deployment').then(r=>r.json());data.observed={status:ref.status,rev:ref.revision,reasons:ref.reasons?.map(v=>v.code+' '+v.message),previous:ref.previous?.revision};console.log('deployable',data.observed);
  assert.equal(data.runStatus,'completed');assert.deepEqual(data.requests,['messages']);assert.equal(ref.revision,'rev_002');assert.equal(ref.status,'ready');data.recovered=true;
  assert.ok(data.stages.every(s=>s.old===200&&s.status==='running'));assert.equal(ref.previous?.revision,'rev_001');data.kept=true;
 }catch(e){data.failure=e.message.slice(0,330);data.text=(await p.locator('body').innerText()).slice(-500);await snap('failure');console.log(data.failure);process.exitCode=1;}
 finally{data.end=new Date().toISOString();save();await b.close()}
})().catch(e=>{console.error(e.message.slice(0,170));process.exitCode=1});
