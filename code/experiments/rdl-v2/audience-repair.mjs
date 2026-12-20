// Real Studio, disposable data only. The only optional inference is the change request.
// All decisions are synthetic and no application generation or approval is permitted.
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {cpSync,mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {join,resolve} from 'node:path';
import {startServer} from '../../agent-v1/server/index.mjs';
import {createModelClient,resolveModelConfig} from '../../agent-v1/server/model.mjs';
import {readStudioConfig} from '../../studio-config.mjs';
import {readSpaceRecord} from '../../agent-v1/server/requirements/space/space-store.mjs';
import {readReleaseReview} from '../../agent-v1/server/requirements/space/hci/release-workbench.mjs';
const root=resolve(import.meta.dirname,'../../..'),ev=join(root,'proposal/evidence/2026-12-20-audience'),tmp=join(root,'tmp/audience');
const [tag,mode='replay',answer='repairShared',width='1280',direction='narrow']=process.argv.slice(2);
for(const key of [tag,answer])assert.match(key,/^\w+$/);assert.ok(['live','replay'].includes(mode));assert.ok(['1280','1440'].includes(width));
const continuous=direction==='continuous',back=continuous||direction==='return';assert.ok(back||direction==='narrow');
const load=name=>JSON.parse(readFileSync(join(ev,name+'.json'),'utf8'));
const {pid}=load('release-team'),{selected}=load('inverse-team'),dataRoot=mkdtempSync(join(tmp,'repair-')),dir=join(dataRoot,'projects',pid);
cpSync(join(tmp,'release-team/projects',pid),dir,{recursive:true});
const {chromium}=createRequire(import.meta.url)('playwright'),config=readStudioConfig({root:join(root,'code')});
const client=mode==='live'?createModelClient({...resolveModelConfig(config.options.env),model:selected.model},{maxRetries:0}):null;
const record={mode,selected,direction,width,synthetic:true,approvals:0,simulatedAdoptions:0,calls:0,extraRequests:0,errors:[],observations:[],text:'改为结单后仅报修人和实际结单的维修员可见，已有工单也照此执行，其余规则不变。',expect:'Four people. Two different closed records, each visible only to the respective submitter and servicing person. The pending control is visible to everyone. Preserve declared actions and original references, track derived access guards. New draft has a different scope.'};
const narrow=record.text;
if(back){record.text='改为结单后仅报修人和全体维修员可见，已有工单也照此执行，其余规则不变。';record.expect='Narrow by replay first. Restore all technicians, not other employees. Same three records. No holder grant in the declaration. New criteria explicitly restore team scope.';}
if(continuous){record.expect=record.expect.replace('Narrow by replay first.', 'Two edits in one project.');record.steps=[];}
const save=(flag='w')=>writeFileSync(join(ev,tag+'.json'),JSON.stringify(record,null,2)+'\n',{flag});save('wx');
const app=await startServer({...config.options,newTrialBackend:'rdl-v2',dataRoot,port:0,enableTitleGeneration:false,modelClient:{defaultSelection:selected,async chat(messages,tools,options){
 const request=JSON.parse(messages.at(-1).content).request;
 if(!continuous&&back&&request===narrow&&!record.preparation){const cached=load('repairShared');record.preparation={replay:'repairShared',samePrompt:cached.prompt===createHash('sha256').update(JSON.stringify(messages)).digest('hex')};return {content:cached.content};}
 const expected=continuous?[narrow,record.text]:[record.text];
 if(request!==expected[record.calls]){record.extraRequests++;throw Error('Only one inference per specified change');}
 const index=record.calls++,step=continuous?{text:request}:record;
 if(continuous)record.steps.push(step);
 step.prompt=createHash('sha256').update(JSON.stringify(messages)).digest('hex');
 if(!client){const cached=continuous?load(answer).steps[index]:load(answer);step.replayOf=answer;step.samePrompt=step.prompt===cached.prompt;return {content:cached.content};}
 const start=Date.now();step.started=new Date().toISOString();const r=await client.chat(messages,tools,{...options,...selected,requestTimeoutMs:120000});step.ms=Date.now()-start;step.tokens=r.usage?.total_tokens;step.content=r.content;
 if(continuous){record.tokens=record.steps.reduce((n,x)=>n+x.tokens,0);record.ms=record.steps.reduce((n,x)=>n+x.ms,0);}
 save();return r;
}}});
const url=app.baseUrl+'/api/projects/'+pid+'/requirement-space/',browser=await chromium.launch({channel:'chrome'}),page=await browser.newPage({viewport:{width:+width,height:width==='1280'?800:900}});page.setDefaultTimeout(30000);
page.on('pageerror',e=>record.errors.push(e.message));const check=(name,v)=>{assert.ok(v,name);record.observations.push(name);};
const trial=async body=>{const r=await fetch(url+'trials',body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{});const x=await r.json();assert.equal(r.status,200,x.error?.code);return x;};
let t=await trial();const send=async body=>{t=await trial({requestId:randomUUID(),expectedRevision:t.revision,version:t.version,...body});};
const role=(n,participant)=>send({kind:'role',roleId:'role.r'+n,participant});
const act=async(args,expect='allowed')=>{const op=t.commands.find(op=>op.id===('action.rules.'+(args.workOrderId?'close':'create')));assert.ok(op);await send({kind:'command',actionId:op.id,input:Object.fromEntries(op.inputs.map(f=>[f.id,args[f.id.split('.').at(-1)]??randomUUID()]))});assert.equal(t.last.status,expect);};
const view=page.locator('.lr-app'),rows=()=>t.linkedRecords.tables[0].rows,work=()=>readSpaceRecord(dir).space;
async function draft(key){
 await page.getByTestId('studio-review-open').click();await page.getByRole('button',{name:'按原型整理验收条件',exact:true}).click();
 const items=page.locator('.process-criteria textarea');await items.first().waitFor();record[key]=await items.evaluateAll(nodes=>nodes.map(n=>n.value));
 await page.getByTestId('studio-review-close').click();await view.waitFor();
}
try{
 const names=['打印机','投影仪','门禁机'];check('empty copy',rows().length===0);
 for(const [i,equipmentName] of names.entries()){await role(1,i===1?2:1);await act({equipmentName,fault:'运行异常'});}
 for(const [i,equipmentName] of names.slice(0,2).entries()){await role(2,i+1);await act({workOrderId:rows().find(r=>r.equipmentName===equipmentName).id});}
 check('old team sees three',rows().length===3);const hash=t.worldHash;
 await page.goto(app.baseUrl+'/?project='+pid);await view.waitFor();await draft('oldDraft');let before=work();
 check('old draft says shared',record.oldDraft.join('').includes('维修员可查看全部记录'));
 async function flip(text,wide){
 const form=page.locator('#hci-conversation-form');await form.locator('textarea').fill(text);
 const [resp]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/linked-display')&&r.request().method()==='POST',{timeout:135000}),form.locator('.studio-send').click()]);
 const data=await resp.json();record.previewStatus=resp.status();record.reason=data.error?.code??data.error;record.edits=data.impact?.edits;save();assert.equal(resp.status(),200);
 const panel=page.getByTestId('rule-preview');await panel.locator('.lr-app').waitFor();record.preview=await panel.innerText();record.guide=await page.getByTestId('project-understanding').innerText();
 check('second technician scope with pending control',record.preview.includes(names[0])===wide&&record.preview.includes(names[1])&&record.preview.includes(names[2]));
 if(wide)check('replaced holder grant',!Object.hasOwn(data.rule.nextRules.tables[0].visibility,'holderField'));
 const reference=JSON.parse(load('inverse-team').content).rules;
 const {normalizeRulesSpec}=await import('../../agent-v1/server/core/composable-draft.mjs');
 assert.deepEqual(data.rule.nextRules.actions,normalizeRulesSpec(reference).actions);
 if(continuous)Object.assign(record.steps.at(-1),{guide:record.guide,preview:record.preview,edits:record.edits});
 check('no writes to original',hash===(await trial()).worldHash&&readReleaseReview(dir).suggestion!==null);
 check('guide independently checks new scope',record.guide.includes(wide?'另一位维修员也能':'另一位维修员看不到')&&(!wide||!record.guide.includes('本人经手'))&&!record.guide.includes('发现偏差'));
 const [res]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/linked-display')&&r.request().postDataJSON()?.mode==='adopt'),page.getByTestId('apply-rule').click()]);
 assert.equal(res.status(),200);record.simulatedAdoptions++;await panel.waitFor({state:'hidden'});await page.reload();await view.waitFor();const next=work();
 check('no old suggestion',!readReleaseReview(dir).suggestion);
 const [created,closed]=next.base.model.actions,[oldCreate,oldClose]=before.base.model.actions;
 assert.deepEqual(created,oldCreate);assert.deepEqual(closed.effects,oldClose.effects);assert.deepEqual(closed.allowedRoles,oldClose.allowedRoles);
 check('unchanged creation, original closing sources plus derived scope',oldClose.sourceRefs.every(id=>closed.sourceRefs.includes(id))&&closed.sourceRefs.includes(next.sources.findLast(s=>s.kind==='feedback').id));
 check('query tracks feedback',next.base.model.queries[0].sourceRefs.includes(next.sources.findLast(s=>s.kind==='feedback').id));
 before=next;
 await draft(wide?'teamDraft':'newDraft');if(wide)check('restored team criteria',record.teamDraft.join('').includes('维修员可查看全部记录')&&!record.teamDraft.join('').includes('本人经手'));
 else check('new criteria replace old',record.newDraft.join('').includes('维修员可查看本人经手')&&!record.newDraft.join('').includes('维修员可查看全部记录'));
 await page.reload();await view.waitFor();await page.screenshot({path:join(tmp,tag+(wide?'-team':'-restored')+'.png')});t=await trial();const people=record[wide?'teamPeople':'people']=[];
 for(const n of [1,2])for(const participant of [1,2]){await role(n,participant);const seen=rows().map(r=>r.equipmentName).sort();people.push({n,participant,seen});assert.deepEqual(seen,wide&&n===2?[...names].sort():[names[participant-1],names[2]].sort());assert.equal(t.worldHash,hash);}
 check('four scopes exact, stored data unchanged',people.length===4);assert.equal(t.contract.peerCheck.otherReviewer,wide);assert.equal(t.contract.peerCheck.status,'passed');
 }
 await flip(narrow,false);
 if(back){await page.reload();await view.waitFor();await flip(record.text,true);}
 assert.deepEqual(record.errors,[]);assert.equal(record.calls,continuous?2:1);assert.equal(record.extraRequests,0);record.status='passed';
}catch(e){record.status='failed';record.failure=e.message.slice(0,400);console.log(e.stack.slice(0,500));process.exitCode=1;await page.screenshot({path:join(tmp,tag+'-problem.png')});}
finally{save();console.log(record.status,record.observations,record.calls,record.tokens,record.reason);await browser.close();await app.close();}

