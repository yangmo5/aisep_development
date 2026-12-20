// Long desktop session with genuine idle gaps. Only a disposable local data
// directory is used. All model responses are archived or fixture values.
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import assert from 'node:assert/strict';
import {archive,client,launch,save,startServer,file} from './fixtures.mjs';
const live=archive('talk-scope'),dataRoot=mkdtempSync(join(tmpdir(),'aisep-dwell-'));
const duration=Number(process.argv[2]??170),rounds=Number(process.argv[3]??12);
const report={source:'archived design and review on a fresh server, no remote calls',durationMinutes:duration,rounds,started:new Date().toISOString(),checks:[],errors:[],requests:[],builds:0};
const name=process.argv[4]??(duration>1?'dwell':'dwell-smoke');const saveNow=()=>save(name,report);
async function open(){return startServer({port:0,dataRoot,env:{},unifiedIntake:true,loadEnv:false,engine:'v2',enableTitleGeneration:false,canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'},modelClient:{defaultSelection:{model:'archived'},async chat(m){
 const stage=m[0].content.includes('AISEP_TASK_REVIEW')?'review':'design';report.requests.push(stage);
 assert.ok(report.requests.length<=2);return {content:live.requests.find(r=>r.stage===stage).answer};
}}});}
let app=await open(),send=client(app),browser=await launch();const page=await browser.newPage({viewport:{width:1280,height:800},locale:'zh-CN'});
page.setDefaultTimeout(24000);page.on('response',r=>{if(r.status()>=400)report.errors.push([r.status(),new URL(r.url()).pathname])});page.on('pageerror',e=>{report.errors.push(e.message)});page.on('request',r=>{if(r.method()==='POST'&&/\/(?:build|generate|execute|run)(?:\?|$)/.test(r.url()))report.builds++});
const loc=s=>page.locator(s),idle=()=>loc('.studio-bp[aria-busy=false] .tf-app').waitFor();
const user=loc('.studio-bp-host select'),draft=loc('.tf-compose textarea'),log=loc('.tf-messages');
const choose=async n=>{const v=n===1?'role.owner':'role.owner#'+n;await user.selectOption(v);await idle();assert.equal(await user.inputValue(),v)};
const write=async text=>{await draft.fill(text);await draft.press('Enter');await log.getByText(text,{exact:true}).waitFor();};
const start=Date.now();
try{
 const id=(await send('/api/projects',{title:'Isolated rolling session'})).project.id;const api=`/api/projects/${id}/requirement-space`;
 const {turn}=await send(api+'/conversation',{requestId:'turn.first',intent:'requirements',quickPrototype:true,text:live.text});assert.equal(turn.status,'prototype');
 const read=()=>send(api+'/trials'),url=lang=>app.baseUrl+'/?lang='+lang+'&project='+id;
 await page.goto(url('zh-CN'));await idle();const first=await read();const [a,b,c]=first.surface.people;
 await draft.fill('起始草稿');let previousHash=first.worldHash;
 for(let n=0;n<=rounds;n++){
   const until=start+n*duration*60_000/rounds;
   if(until>Date.now())await delay(until-Date.now());
   const tick=Date.now(),restart=n>0&&n%4===0,lang=n%2?'en':'zh-CN';
   assert.equal(await draft.inputValue(),n?`留到下次 ${n}`:'起始草稿');
   if(restart){await app.close();app=await open();send=client(app);}
   const before=await read();assert.equal(before.worldHash,previousHash);assert.equal(before.surface.rows.length,2*n);
   // A restart uses a different random port, so only project state can carry
   // across it. Same-origin language changes must preserve the unsent draft.
   await page.goto(url(lang));await idle();if(!restart)assert.equal(await draft.inputValue(),n?`留到下次 ${n}`:'起始草稿');
   assert.equal((await read()).working.hash,first.working.hash);
   const message=`第 ${n+1} 轮 · 从这里继续`,answer=`已接到第 ${n+1} 轮`;
   await write(message);await choose(2);await log.getByText(message,{exact:true}).waitFor();await write(answer);
   await choose(3);assert.equal(await log.locator('.tf-message').count(),0);assert.equal((await read()).surface.rows.length,0);
   await choose(1);await log.getByText(answer,{exact:true}).waitFor();await draft.fill(`留到下次 ${n+1}`);
   const current=await read();assert.equal(current.surface.rows.length,2*(n+1));assert.equal(current.surface.rows.at(-1).target,a.id);assert.equal(current.surface.rows.at(-1).author,b.id);
   assert.ok(!current.surface.rows.some(r=>r.target===c.id));assert.equal(current.flowCheck.status,'passed');previousHash=current.worldHash;
   assert.deepEqual(report.requests,['design','review']);assert.equal(report.builds,0);assert.deepEqual(report.errors,[]);
   const item={n,lang,restart,rows:current.surface.rows.length,at:new Date().toISOString(),durationMs:Date.now()-tick};report.checks.push(item);saveNow();console.log(item);
 }
 report.passed=true;
}catch(e){report.error=e.message.slice(0,400);console.error(report.error);await page.screenshot({path:file(name+'-error.png')}).catch(()=>{});process.exitCode=1;}
finally{report.ended=new Date().toISOString();saveNow();await browser.close();await app.close();}
