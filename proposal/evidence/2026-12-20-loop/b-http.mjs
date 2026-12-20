import {isolated} from './isolated.mjs';import assert from 'node:assert/strict';
const [tag,source,template='live2']=process.argv.slice(2),fixture=template==='fixture';
await isolated(tag,source,async({report,flush,read,current,update,restart})=>{
 const table=()=>current().linkedRecords.tables[0],rows=()=>table().rows,ids=()=>rows().map(r=>r.id).sort();
 const detail=(op,extra={})=>{const t=current();report.steps.push({op,as:[t.roleId,t.participant],world:t.worldHash,revision:t.revision,rows:rows().map(({id,name,content,status,result})=>[id,name,content,status,result]),commands:t.commands.map(c=>c.id),links:table().links.map(l=>l.actionId),...extra});flush()};
 const see=(...expected)=>assert.deepEqual(ids(),expected.sort());
 async function as(role,n=1){await update({kind:'role',roleId:'role.r'+role,participant:n});await read();detail('read');assert.equal(current().roleId,'role.r'+role);assert.equal(current().participant,n);}
 const act=async(name,values,status='allowed')=>{const {worldHash}=current();const t=await update({kind:'command',actionId:'action.rules.'+name,input:Object.fromEntries(Object.entries(values).map(([k,v])=>[`rules.${name}.${k}`,v]))});detail(name,{status:t.last?.status});assert.equal(t.last?.status,status,JSON.stringify(t.last)?.slice(0,180));if(status==='denied')assert.equal(t.worldHash,worldHash);else assert.notEqual(t.worldHash,worldHash);await read();assert.equal(current().worldHash,t.worldHash)};
 const create=(id,content,room)=>act(fixture?'saveDraft':'create',{id,name:'张伟',content,...(fixture?{}:{room})});
 const submit=(filingId,status)=>act('submit',{filingId},status);
 const processOne=(filingId,value,status)=>act('process',{filingId,[fixture?'result':'outcome']:value},status);
 const x='F-720',y='F-721',z='F-722';const owner=()=>as(1),other=()=>as(1,2),reviewerA=()=>as(2),reviewerB=()=>as(3);
 report.initial={participants:current().participants,business:current().businessCheck?.status,revision:current().revision};
 see();await owner();await create(x,'防水','1-302');await create(y,'地板','1-304');see(x,y);const draft=structuredClone(rows().find(r=>r.id===y));
 await other();see();await create(z,'门窗','2-503');see(z);await submit(x,'denied');see(z);
 await reviewerA();see();await processOne(x,'提前办理','denied');see();await reviewerB();see();
 await owner();see(x,y);await submit(x);see(x,y);assert.deepEqual(rows().find(r=>r.id===y),draft);
 await other();see(z);await reviewerA();see(x);assert.equal(rows()[0].status,'已提交');await reviewerB();see(x);
 await processOne(x,'通过');see(x);await reviewerA();see(x);assert.equal(rows()[0].result,'通过');
 await other();see(z);await owner();see(x,y);const check=()=>{const target=rows().find(r=>r.id===x);assert.equal(target.result,'通过');assert.equal(target.content,'防水');assert.equal(target.status,'已处理');assert.deepEqual(rows().find(r=>r.id===y),draft)};
 check();const world=current().worldHash;await restart();detail('restart');assert.equal(current().worldHash,world);see(x,y);check();
 await other();see(z);await reviewerA();see(x);await reviewerB();see(x);await owner();await submit(y);await reviewerA();see(x,y);await processOne(y,'退回修改');await owner();see(x,y);assert.equal(rows().find(r=>r.id===y).result,'退回修改');assert.equal(rows().find(r=>r.id===x).result,'通过');
 report.conclusion='Verified own read, control row, two reviewers before/after, both handle separate rows, denied writes unchanged, restart; no expectation for repeat processing before clarification.';
});
