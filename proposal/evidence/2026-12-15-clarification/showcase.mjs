import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import {startServer} from '../../../code/agent-v1/server/index.mjs';
const root=path.resolve(import.meta.dirname,'../../../code/data'),target=path.join(root,'studio-clarification-showcase');
const file=name=>path.join(import.meta.dirname,name),read=name=>JSON.parse(fs.readFileSync(file(name),'utf8'));
if(process.argv[2]!=='--create'||fs.existsSync(target)||fs.existsSync(file('showcase.json')))throw Error('Only initialize a fresh showcase directory.');
const items=[];
const add=(source,id,key)=>{
 assert.match(id,/^p_\d{8}_[a-z0-9]+$/);const src=path.join(source,'projects',id),dest=path.join(target,'projects',id);
 const {title}=JSON.parse(fs.readFileSync(path.join(src,'project.json'),'utf8'));
 fs.cpSync(src,dest,{recursive:true,force:false,errorOnExist:true,filter:name=>!fs.lstatSync(name).isSymbolicLink()&&!path.basename(name).startsWith('.env')});items.push({id,title,key});
};
const [one,two]=process.argv.slice(3);for(const n of [one,two])assert.match(n,/^aisep-questions-live-[A-Za-z0-9]+$/);
for(const row of read('../2026-12-15-activities/showcase.json'))add(path.join(root,'studio-activities-showcase'),row.id,'activity-'+row.key);
for(const key of ['library','water'])add(path.join(os.tmpdir(),one),read('live.json').steps.find(s=>s.key===key).id,key);
add(path.join(os.tmpdir(),two),read('retest.json').steps.find(s=>s.key==='feedback').id,'feedback');
const app=await startServer({host:'127.0.0.1',port:0,dataRoot:target,modelClient:{defaultSelection:{},async chat(){throw Error('No model calls while preparing a showcase.')}},enableTitleGeneration:false,engine:'v2',env:{},loadEnv:false,canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'}});
async function post(uri,body){const r=await fetch(app.baseUrl+uri,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});assert.ok(r.ok);return r.json();}
try{
 const {project:{id,title}}=await post('/api/projects',{title:'报销 · 1,000 元如何处理'});
 const {turn}=await post(`/api/projects/${id}/requirement-space/conversation`,{requestId:'demo.boundary',...read('live.json').steps[0].input});
 assert.equal(turn.result.intake.questions[0].id,'approval-equality');items.push({id,title,key:'boundary'});
 for(const row of items)row.url=`http://127.0.0.1:4339/?lang=zh-CN&project=${row.id}`;
 fs.writeFileSync(file('showcase.json'),JSON.stringify(items,null,2)+'\n');console.log(items.slice(-4));
}finally{await app.close();}
