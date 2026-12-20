// Submit an unchanged, pre-registered business change in an isolated project and retain the first route and result.
const {chromium}=require('playwright'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const [tag,port='4370',key='C3',id='p_20261216_08b8b7']=process.argv.slice(2);assert.match(tag,/^[a-z0-9-]+$/);assert.match(port,/^\d+$/);assert.match(id,/^p_\d+_[a-z0-9]+$/);
const text=fs.readFileSync(path.resolve(__dirname,'../2026-12-16-paired-12/cases.md'),'utf8').split('## '+key+' ')[1].split('## ')[0].match(/预存变更为“(.+?)”/)[1];
const folder=path.join(__dirname,tag);fs.mkdirSync(folder);const base='http://127.0.0.1:'+port;
const result={id,text,started:new Date().toISOString(),simulated:true,human:false,posts:[],errors:[]};const write=(k,v)=>fs.writeFileSync(path.join(folder,k+'.json'),JSON.stringify(v,null,2));const save=()=>write('result',result);save();
(async()=>{const browser=await chromium.launch({channel:'chrome',headless:true}),p=await browser.newPage({viewport:{width:1440,height:900}});p.setDefaultTimeout(40000);
 const shot=n=>p.screenshot({path:path.join(folder,n+'.png')});const trial=async n=>{const t=await(await fetch(base+'/api/projects/'+id+'/requirement-space/trials')).json();write(n,t);return t.worldHash;};
 p.on('pageerror',e=>result.errors.push(e.message.slice(0,200)));p.on('request',r=>{if(r.method()==='POST'){const k=new URL(r.url()).pathname;result.posts.push(k);console.log(k);save()}});
 try{await p.goto(base+'/?lang=zh-CN&project='+id);await p.waitForLoadState('networkidle');result.before=await trial('before');await shot('before');
 const msg=p.locator('textarea[name=message]');await msg.fill(text);const receipt=p.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes('/requirement-space/'),{timeout:180000});await p.locator('.studio-send:visible').first().click();const r=await receipt;const d=await r.json();write('response',d);result.http=r.status();result.status=d.turn?.status;result.code=d.error||d.turn?.result?.code;save();await p.waitForLoadState('networkidle');await p.waitForTimeout(600);result.after=await trial('after');
 }catch(e){result.error=e.message.slice(0,200);process.exitCode=1;}finally{await shot('after');result.screen=(await p.locator('body').innerText()).slice(-1400);result.end=new Date().toISOString();save();console.log(result.http,result.status,result.code,result.error);await browser.close();}
})().catch(e=>{console.error(e.message.slice(0,120));process.exitCode=1});
