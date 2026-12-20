import {startServer} from '../../../code/agent-v1/server/index.mjs';
import {cpSync,existsSync,mkdirSync,writeFileSync} from 'node:fs';import {join} from 'node:path';import assert from 'node:assert/strict';import {createRequire} from 'node:module';
import {load,temp,dir} from './common.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
export async function desktop(tag,sources,run,widths=[1440,1280],replays=[],surface='studio-prototype'){
 for(const item of [tag,...sources])assert.match(item,/^[\w-]+$/);
 const folder=join(dir,tag);mkdirSync(folder);const receipts=[];
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});const write=()=>writeFileSync(join(folder,'receipt.json'),JSON.stringify(receipts,null,2)+'\n');
 try{for(const width of widths){
 const storage=join(temp,'checks',`${tag}-${width}`);assert(!existsSync(storage));mkdirSync(storage,{recursive:true});const ids=[];
 for(const source of sources){const {pid}=load(source);assert.match(pid,/^p_\w+$/);ids.push(pid);cpSync(join(temp,'trials',source,'projects',pid),join(storage,'projects',pid),{recursive:true})}
 const rec={sources,ids,width,errors:[],steps:[],posts:[],models:[],screens:[]};receipts.push(rec);write();
 const queue=[...replays];rec.replays=[];
 const modelClient={defaultSelection:{},async chat(messages){
  if(queue.length&&messages[0].content.startsWith('Revise an existing composable')){
   const tag=queue.shift(),archive=load(tag);assert.equal(JSON.parse(messages[1].content).request,archive.text);rec.replays.push(tag);return {content:archive.calls[0].content};
  }
  rec.models.push(messages[0].content.slice(0,32));assert.fail('unexpected model call')}};
 const app=await startServer({port:0,dataRoot:storage,env:{},loadEnv:false,modelClient,engine:'v2',enableTitleGeneration:false,canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'},unifiedIntake:true});const base=app.baseUrl;
 const page=await browser.newPage({viewport:{width,height:width===1440?900:800}});page.setDefaultTimeout(5500);page.on('pageerror',e=>rec.errors.push(e.message));page.on('request',r=>{if(r.method()==='POST')rec.posts.push(new URL(r.url()).pathname.split('/').at(-1))});
 const proto=page.getByTestId('studio-prototype'),guide=page.getByTestId('project-understanding');let current=0;
 const url=(i,lang='zh-CN')=>base+'/?lang='+lang+'&project='+ids[i],api=(i=current)=>base+'/api/projects/'+ids[i]+'/requirement-space/trials';
 const open=async(i,lang)=>{current=i;await page.goto(url(i,lang));await proto.waitFor();await guide.waitFor();await proto.locator('button').first().waitFor()};
 const trial=async(i=current)=>{const r=await page.request.get(api(i));assert(r.ok());return r.json()};
 const button=label=>proto.getByRole('button',{name:label,exact:true}).last();const snap=async x=>{const file=`${width}-${x}.png`;await page.screenshot({path:join(folder,file),animations:'disabled'});rec.screens.push(file);write()};
 const act=async(go,op)=>{const [r]=await Promise.all([page.waitForResponse(r=>r.url().includes('/trials')&&r.request().method()==='POST'),go()]);const t=await r.json();assert(r.ok(),JSON.stringify(t).slice(0,205));rec.steps.push([op,t.roleId,t.participant,t.revision,t.last?.status,t.worldHash]);write();return t};
 const dump=async label=>{const text=await proto.ariaSnapshot();writeFileSync(join(folder,`${width}-${label}.txt`),text+'\n');return text};
 try{await run({page,proto,guide,rec,width,open,trial,act,button,snap,dump,write,ids,url,api});assert.equal(queue.length,0);assert.deepEqual(rec.errors,[]);assert.deepEqual(rec.models,[]);assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));assert(await page.getByTestId(surface).evaluate(n=>n.scrollWidth<=n.clientWidth+1));rec.ok=true;}
 catch(e){rec.ok=false;rec.error=e.message.slice(0,800);await snap('error').catch(()=>{});await dump('error').catch(()=>{});throw e}
 finally{write();await page.close();await app.close();console.log(tag,width,rec.ok,rec.posts.length,rec.models.length);}
 }}finally{await browser.close()}
}
