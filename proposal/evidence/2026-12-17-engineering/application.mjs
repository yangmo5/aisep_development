// Independent from Studio and the generated client. Uses real browser forms,
// and reopens SQLite after each step to compare the complete business state.
import {revisionBuildHash} from '../../../code/agent-v1/server/engine2/workspace.mjs';
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';
import {createRequire} from 'node:module';import {pathToFileURL} from 'node:url';import {randomUUID,createHash} from 'node:crypto';
const {chromium}=createRequire(import.meta.url)('playwright');
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function locate(suffix,id){
 assert.match(suffix,/^[a-z][a-z0-9-]*$/);assert.match(id,/^p_\d+_[a-f0-9]+$/);
 const root=path.resolve('code/data/studio-engineering-1217'+suffix),project=path.join(root,'projects',id);
 const read=f=>JSON.parse(fs.readFileSync(path.join(project,f)));
 const state=read('deployment-application-state.json');assert.equal(state.projectId,id);
 const dir='deployment-application-initializations';
 const rows=fs.readdirSync(path.join(project,dir)).filter(p=>p.endsWith('.json')).map(p=>read(dir+'/'+p)).filter(r=>r.packageKey===state.packageKey&&r.identity?.revision===state.revision);
 assert.equal(rows.length,1);const init=rows[0];assert.equal(init.identity.buildHash,state.buildHash);
 const data=fs.realpathSync(init.dataDirectory);assert.ok(data.startsWith(project+path.sep));
 const revision=state.revision,app=path.join(project,'revisions',revision,'application');
 assert.equal(revisionBuildHash(project,revision),state.buildHash);
 const credentials=path.join(root,'local-test-users-'+id+'.json');
 return {state,init,root,project,app,data,revision,url:state.url,credentials};
}
export async function setup(suffix,id,custom){
 const env=custom??locate(suffix,id),{app,data,credentials}=env;
 const from=rel=>import(pathToFileURL(path.join(app,rel)).href);
 const {openDatabase}=await from('lib/db.mjs'),{createUserAccount,DECLARED_ROLES}=await from('lib/auth.mjs');
 const {loadWorld}=await from('lib/repository.mjs');
 const dbRead=fn=>{const db=openDatabase(data);try{return fn(db)}finally{db.close()}};
 const world=()=>dbRead(db=>loadWorld(db));
 const users=dbRead(db=>db.prepare('SELECT count(*) AS n FROM aisep_auth_users').get().n);
 if(!users&&!fs.existsSync(credentials)){
  const accounts=(id==='p_20261216_c94444'?Array(4).fill('role.owner'):DECLARED_ROLES).map((r,i)=>({roles:[r],username:'operator'+(i+1),password:randomUUID().replaceAll('-','').slice(0,18)}));
  const db=openDatabase(data);try{db.exec('BEGIN IMMEDIATE');for(const args of accounts)await createUserAccount(db,args);db.exec('COMMIT');}finally{db.close()}
  fs.writeFileSync(credentials,JSON.stringify(accounts,null,2),{flag:'wx',mode:0o600});
 }
 const accounts=JSON.parse(fs.readFileSync(credentials));
 return {...env,world,accounts};
}
export async function verify({id,suffix,tag,custom,check,empty=false,width=1440}){
 assert.match(tag,/^[a-z0-9-]+$/);const dir=path.join(import.meta.dirname,tag);fs.mkdirSync(dir);
 const out={project:id,suffix,tag,begin:new Date().toISOString(),testAccounts:true,humanAcceptance:false,events:[],steps:[],errors:[]};
 const save=()=>fs.writeFileSync(path.join(dir,'result.json'),JSON.stringify(out,null,2)+'\n');save();
 let browser,last;
 try{
 if(process.env.UNPACKED_APP){
  const ref=process.env.UNPACKED_APP;assert.match(ref,/^[a-z0-9-]+$/);
  const meta=JSON.parse(fs.readFileSync(path.join(import.meta.dirname,ref+'-unpack.json')));assert.equal(meta.id,id);
  const folder=path.resolve('code/data/studio-engineering-1217'+suffix,'downloads',meta.source),root=path.join(folder,meta.directory);
  custom={app:path.join(root,'application'),data:path.join(root,'data'),credentials:path.join(folder,'test-accounts-'+ref+'.json'),url:process.env.UNPACKED_URL,revision:meta.sha256,project:root};
  out.independent=true;out.archive=meta.sha256;out.studioOffline=await fetch('http://127.0.0.1:'+(process.env.STUDY_PORT||4367)+'/').then(()=>false).catch(()=>true);
 }
 if(process.env.RESTORED_APP){
  const ref=process.env.RESTORED_APP;assert.match(ref,/^[a-z0-9-]+$/);
  const list=JSON.parse(fs.readFileSync(path.join(import.meta.dirname,'backup-'+ref+'.json'))),idx=list.findIndex(row=>row.id===id);assert.ok(idx>=0);
  const entry=list[idx],root=path.resolve('code/data/studio-engineering-1217'+suffix),data=path.dirname(path.join(root,entry.recovered));
  custom={app:path.join(path.dirname(data),'application'),data,credentials:path.join(root,'local-test-users-'+id+'.json'),url:'http://127.0.0.1:'+(entry.port??4368+idx),revision:entry.revision,project:root};
  out.studioOffline=await fetch('http://127.0.0.1:'+(entry.studioPort??4367)+'/').then(()=>false).catch(()=>true);
  out.independent=true;
 }
 const {app,data,world,url,accounts,revision,project}=await setup(suffix,id,custom);
 assert.match(url,/^http:\/\/127\.0\.0\.1:\d+\/?$/);out.url=url;out.revision=revision;out.database=path.relative(project,data);out.initial=world();
 if(empty)assert.ok(Object.values(out.initial).every(v=>Array.isArray(v)?!v.length:v===0),'fresh business database');
 const step=(title,props={})=>{out.steps.push({title,...props,at:new Date().toISOString(),state:hash(world())});save();console.log(title)};
 browser=await chromium.launch({channel:'chrome',headless:true});
 const shot=(p,n)=>p.screenshot({path:path.join(dir,n+'.png')});
 const login=async (role,index=0)=>{
  const a=accounts.filter(a=>a.roles.includes(role))[index];assert.ok(a,'Missing role '+role);
  const p=await browser.newPage({viewport:{width,height:width===1440?900:800},timezoneId:'Asia/Shanghai'});last=p;p.setDefaultTimeout(9500);
  p.on('pageerror',e=>out.errors.push(e.message.slice(0,120)));
  p.on('response',r=>{const path=new URL(r.url()).pathname;if(/^\/api\/(commands|queries)\//.test(path))out.events.push([role,r.request().method(),path,r.status()]);});
  await p.goto(url);await p.locator('[name=username]').fill(a.username);await p.locator('[name=password]').fill(a.password);
  await p.locator('#login button').click();await p.locator('#lists table, #lists [data-query], #lists .panel').first().waitFor();step('登录 '+role);return p;
 };
 const row=(p,key)=>p.locator('tbody tr').filter({has:p.getByRole('cell',{name:key,exact:true})});
 const tab=async(p,name)=>{last=p;await p.locator('#forms nav button').filter({hasText:name}).click()};
 const refresh=async p=>{last=p;await p.locator('#refresh').click();await p.locator('#refresh:enabled').waitFor()};
 const send=async(p,name,values=[],key=null,expected=200)=>{
  last=p;const before=world(),root=key?row(p,key):p.locator('#forms');
  await root.getByRole('button',{name,exact:true}).click();const dialog=p.locator('dialog[open]');await dialog.waitFor();
  const fields=dialog.locator('input,select');assert.equal(await fields.count(),values.length,name+' fields');
  for(const [i,v]of values.entries()){if(typeof v==='boolean')await fields.nth(i).selectOption(String(v));else await fields.nth(i).fill(String(v))}
  const response=p.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname.startsWith('/api/commands/'));
  await dialog.getByRole('button',{name,exact:true}).click();const r=await response,body=await r.json();const status=r.status();
  step(name+' '+(key||values[0])+' '+status,{status,code:body?.error?.code,unchanged:hash(before)===hash(world())});
  if(expected===200)assert.ok(r.ok(),body?.error?.code);else assert.ok([409,422].includes(status),'Expected a business refusal, received '+status);
  if(!r.ok()){
   await dialog.locator('[role=alert]:visible').waitFor();assert.deepEqual(world(),before,'Refusal must not mutate records');
   for(const [i,v]of values.entries())assert.equal(await fields.nth(i).inputValue(),String(v));
   await shot(p,'denied-'+out.steps.length);await dialog.getByRole('button',{name:'返回'}).click();
  }else{await dialog.waitFor({state:'hidden'});await p.locator('#notice:visible').waitFor();await p.waitForLoadState('networkidle');}
  return status;
 };
 await check({step,login,row,tab,send,refresh,shot,world,out});out.final=world();assert.equal(out.errors.length,0);out.ok=true;
 }catch(e){out.error=e.message.slice(0,540);out.trace=e.stack?.split('\n').filter(l=>l.includes('file:///')).slice(0,3);console.log(out.error,out.trace??[]);if(last)await last.screenshot({path:path.join(dir,'error.png')}).catch(()=>{});out.ok=false;process.exitCode=1;}
 finally{out.end=new Date().toISOString();save();await browser?.close()}
}
