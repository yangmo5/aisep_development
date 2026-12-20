// Shared mechanics only. Operation bindings and assertions for a case live in
// independent scripts. Do not use business checks or examples as the oracle.
import {isolated} from './isolated.mjs';import {verify} from './verify.mjs';import {load} from './common.mjs';import assert from 'node:assert/strict';
import {projectUnderstanding} from '../../../code/agent-v1/ui/studio/trial-guide.js';
export async function testTrial(run){
 const [tag,source,version='candidate10']=process.argv.slice(2),row=load(source),revision=verify(version);assert.equal(row.revision,load(process.argv[5]??version).revision);assert.equal(row.turns.at(-1).status,'prototype');
 await isolated(tag,source,async({report,read,current,update,req,restart,flush})=>{
  report.productRevision=revision;report.subject=row.key;
  const t=current(),working=t.working.hash,name=t.title;
  const view=trial=>({version:trial.version,revision:trial.revision,as:[trial.roleId,trial.participant??1],world:trial.worldHash,working:trial.working.hash,
   commands:trial.commands?.map(c=>c.id),tables:trial.linkedRecords?.tables?.map(({queryId,rows})=>({queryId,rows})),
   queries:trial.queries?.map(q=>({id:q.id,rows:q.rows})),records:trial.surface?.rows});
  const record=(op,extra={})=>{const data={op,...view(current()),...extra};report.steps.push(data);flush();return data};
  const inspect=()=>projectUnderstanding(current(),current().working,{locale:'zh-CN'});
  const tables=()=>current().linkedRecords?.tables??[];
  const rows=(q=0)=>{const table=typeof q==='number'?tables()[q]:tables().find(t=>t.queryId===q||t.queryId.endsWith('.'+q));assert(table,'Missing table '+q);return table.rows};
  const get=(id,q)=>{const found=rows(q).filter(r=>r.id===id);assert.equal(found.length,1,'Expected one row with '+id);return found[0]};
  const seen=(...ids)=>assert.deepEqual(rows().map(r=>r.id).sort(),ids.sort());
  const restore=async()=>{const before=view(current()),same=await restart();record('restart');assert.deepEqual(view(same),before);return same};
  const as=async(roleId,participant=1)=>{
   if(typeof roleId==='number')roleId='role.r'+roleId;
   const before=current().worldHash;await update({kind:'role',roleId,...(current().participants?.length?{participant}:{})});await read();record('read',{guide:inspect()});
   const now=current();assert.equal(now.roleId,roleId);assert.equal(now.participant??1,participant);assert.equal(now.working.hash,working);assert.equal(now.worldHash,before);return now;
  };
  const act=async(name,values,status='allowed',change=true)=>{
   const before=current();const actionId=name.startsWith('action.')?name:'action.rules.'+name;
   const prefix=actionId.replace(/^action\./u,'');const input=Object.fromEntries(Object.entries(values).map(([k,v])=>[k.includes('.')?k:prefix+'.'+k,v]));
   const response=await update({kind:'command',actionId,input});record(name,{actionId,input,expected:status,actual:response.last});
   const observed=response.last?.status;
   if(observed==='denied')assert.equal(response.worldHash,before.worldHash,'Denied but wrote state: '+name);
   await read();assert.equal(current().worldHash,response.worldHash);assert.equal(current().working.hash,working);assert.deepEqual(view(current()).tables,view(response).tables);
   if(status!==null)assert.equal(observed,status,`${name}: ${JSON.stringify(response.last).slice(0,210)}`);
   if(observed==='allowed'&&change===true)assert.notEqual(response.worldHash,before.worldHash,'Allowed but unchanged: '+name);
   if(change===false)assert.equal(response.worldHash,before.worldHash,'Unexpected state change: '+name);
   return response;
  };
  report.before={name,working,guide:inspect(),internal:t.businessCheck,examples:t.flowCheck,roles:t.roles,participants:t.participants};record('before');
  await run({key:row.key,source,report,act,as,rows,get,seen,tables,restore,record,inspect,current,update,read,req});
  await restore();report.after={guide:inspect(),working:current().working.hash};assert.equal(report.after.working,working);
 });
}
