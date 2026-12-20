import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {startServer} from '../../../tmp/loop19/heldout-product/code/agent-v1/server/index.mjs';
import {data,studio,launch,put,line,now,file,sha} from './base.mjs';
export async function open(r,offline=false){const dir=path.join(data,'studio',r.run);if(r.from&&!offline)fs.cpSync(path.join(data,'studio',r.from),dir,{recursive:true,filter:p=>!fs.lstatSync(p).isSymbolicLink()});
 const {options}=studio(dir);const app=await startServer({...options,enableTitleGeneration:false});const m=app.modelClient;
 assert.equal(m.defaultSelection.model,'deepseek-flash');assert.equal(m.defaultSelection.reasoningEffort,'high');m.config.maxRetries=0;r.model=m.defaultSelection.model;r.effort=m.defaultSelection.reasoningEffort;
 const limit=r.limit;const start=Date.now();let pending=0;
 m.config.fetchImpl=async(url,init)=>{if(offline){r.offlineCall=true;throw Error('Readback cannot request model')}
 assert.match(url,/^https:\/\/api\.deepseek\.com\/(v1\/)?chat\/completions$/);const body=JSON.parse(init.body),s=body.messages[0]?.content??'';assert.equal(body.model,r.model);assert.equal(body.reasoning_effort,r.effort);
 const left=limit.ms-(Date.now()-start-r.wait);if(r.requests.length>=limit.calls||r.requests.reduce((n,q)=>n+(q.total??30000),0)>=limit.tokens||left<=0){r.cut=true;throw Error('Experiment cap')}
 const q={at:now(),model:body.model,effort:body.reasoning_effort,stage:s.includes('AISEP_TASK_REVIEW')?'review':s.includes('"flow"')?'design':'other',promptSha:sha(init.body)};r.requests.push(q);const t=Date.now();pending++;
 try{const signal=AbortSignal.timeout(Math.max(1,left)),res=await fetch(url,{...init,signal:init.signal?AbortSignal.any([signal,init.signal]):signal,redirect:'error'});q.http=res.status;
 if(res.ok&&!body.stream){const j=await res.clone().json();q.usage=j.usage;q.input=j.usage?.prompt_tokens;q.output=j.usage?.completion_tokens;q.total=j.usage?.total_tokens;q.returned=j.model;q.answer=j.choices?.[0].message?.content}return res
 }catch(e){q.error=e.code??e.name;throw e}finally{q.ms=Date.now()-t;pending--;line('live/'+r.run+'.jsonl',{...q,answer:undefined});}};
 const browser=await launch(),page=await browser.newPage({viewport:{width:1440,height:900},locale:'zh-CN'});page.setDefaultTimeout(9000);await page.route('**/*',route=>route.request().url().startsWith(app.baseUrl+'/')?route.continue():route.abort());
 page.on('pageerror',e=>(r.pageErrors??=[]).push(e.message));const base=()=>'/api/projects/'+r.project+'/requirement-space';
 const trial=async()=>{const res=await fetch(app.baseUrl+base()+'/trials');return res.ok?res.json():null};
 async function settle(){await page.waitForTimeout(800);while(pending&&Date.now()-start-r.wait<limit.ms)await page.waitForTimeout(500);await page.waitForTimeout(400)}
 return {app,page,browser,trial,settle,async close(){await browser.close();await app.close()}}}
export async function runStudio(r,ask,amend){const {page,app,trial,settle,close}=await open(r);const snap=async label=>{fs.mkdirSync(file('shots'),{recursive:true});await page.screenshot({path:file('shots',r.run+'-'+label+'.png')})};
 const conversation=async button=>{const resp=page.waitForResponse(v=>v.request().method()==='POST'&&v.url().endsWith('/conversation'),{timeout:r.limit.ms});await button.click();const res=await resp;r.project=res.url().split('/api/projects/')[1].split('/')[0];const t=(await res.json()).turn;const x=t?.result;if(t?.status==='prototype')r.firstReadyMs=Date.now()-Date.parse(r.at)-r.wait;const round={at:now(),http:res.status(),status:t?.status,code:x?.code,readiness:x?.readiness,questions:x?.intake?.questions??x?.questions,keys:Object.keys(x??{})};(r.turns??=[]).push(round);return round};
 try{if(!r.from){await page.goto(app.baseUrl+'/?lang=zh-CN');await page.getByTestId('studio-start-input').fill(r.prompt);const t=await conversation({click:()=>page.getByTestId('studio-start-input').press('Control+Enter')});
 if(t.questions?.length&&t.status!=='prototype'){
 await snap('card');const card=page.getByTestId('studio-intake-card');await card.waitFor();const answers=await ask(t.questions);
 for(const [i,q] of t.questions.entries()){const option=q.options?.find(o=>(o.text??o.label)===answers[i]);const custom=card.getByText('自己填写',{exact:true}).filter({visible:true});if(option)await card.locator('[data-option-id="'+option.id+'"]:visible').check();else{if(await custom.count())await custom.first().click();await card.locator('textarea:visible').fill(answers[i]);}if(i+1<answers.length)await card.getByRole('button',{name:'下一题'}).click()}
 await conversation(page.getByTestId('studio-intake-submit'));}
 }else{await page.goto(app.baseUrl+'/?lang=zh-CN&project='+r.project);await amend({page,app,r,trial,settle,snap,ask})}
 await settle();if(r.turns?.at(-1)?.status==='prototype')await page.locator('.studio-bp[aria-busy=false]').waitFor({timeout:12000}).catch(()=>{});
 }catch(e){r.error=e.message.slice(0,320)}finally{try{await settle();r.visible=await page.locator('body').innerText();await snap('end');if(r.project){const t=await trial();if(t&&t.working){put('trials/'+r.run+'.json',t);r.title=t.title;r.surface=t.surface?.plan?.kind;r.commands=t.commands?.map(c=>[c.name,c.inputs?.map(i=>i.name)])}}}finally{await close()}}}
