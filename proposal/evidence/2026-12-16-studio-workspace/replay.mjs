import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
import {readFileSync,writeFileSync,existsSync} from 'node:fs';
import assert from 'node:assert/strict';
export const file=name=>join(import.meta.dirname,name);
const load=p=>import(pathToFileURL(resolve('code/agent-v1',p)).href);
const {startServer}=await load('server/index.mjs');
const {httpJson}=await load('tests/helpers.mjs');
export const archive=id=>JSON.parse(readFileSync(file(id+'.json'),'utf8'));
const samples={
 focus:[['L1',['流光小组'],['春雨','枝头','早风']],['L2',['星野小组'],['轨迹']],['L3',['山岚小组'],['苔石','松影']]],
 plain:[['A01',['陶瓷展柜'],['青瓷莲瓣碗','白釉梅瓶','青花折枝盘','黄釉小盏']],['B01',['陶瓷展柜'],['青瓷双耳瓶']]],
 'classes-retest':[['C01',['周二晚班','胶片摄影'],['林溪','周宁','于澈']],['C02',['周六午班','胶片摄影'],['罗桐','陆新']],['C03',['零基础班','暗房手作'],['易琳']]],
 'bubble-retest':[['N',['北坡梨园',19,7],[6,8,12,9]],['E',['东溪果园',32,12],[14,10,9]],['S',['南山柑园',11,3],[8]],['W',['河西桃园',27,4],[5,12]],['K',['青石园',7,11],[7,12,14]]],
 loans:[['M1',['陈晨'],['相机 03','镜头 02']],['M2',['林澈'],['三脚架 01']]],
 orders:[['O1',['青釉茶杯',100],[45,30]],['O2',['梅花瓷碟',60],[60]],['O3',['手作咖啡杯',80],[15]]],
 fresh:[['R1',['A · 砾岩'],['R01','R02']],['R2',['B · 玄武岩'],['B01']],['R3',['C · 矿石'],['C01','C02','C03']]],
 chart:[['P1',['南岸园'],['香樟','桂花','银杏','水杉']],['P2',['北门园'],['乌桕']],['P3',['东湖园'],['桂花','银杏']]],
 'english-retest':[['F1',['Etching','Alex'],['Sam','Noah']],['F2',['Screen print','Sally'],['Chris']],['F3',['Woodcut','Alex'],['Kai']]]
};
export async function replay(dataRoot){
 const calls=[];let current;
 function use(id,ms=0,n=0){current={id,ms,n,record:archive(id)};return current.record.text;}
 const modelClient={defaultSelection:{},chat:async(messages)=>{
   const m=current;calls.push(m.id);const q=m.record.requests[m.n++];assert.ok(q?.answer,`No recorded response for ${m.id} call ${m.n}`);
   if(m.n===2&&m.id==='focus'){
     const generated=JSON.parse(q.answer),packet=JSON.parse(messages.at(-1).content);
     assert.ok(packet.declaration.queries.rows.output[0].relatedCount==='number');assert.deepEqual(packet.declaration.commands,{});
     if(process.argv[2]!=='--seed')await new Promise(r=>setTimeout(r,2900));
     return {content:JSON.stringify({...generated,version:packet.declaration.version})};
   }
   if(m.ms)await new Promise(r=>setTimeout(r,m.ms));return {content:q.answer};
 }};
 const app=await startServer({port:0,dataRoot,env:{},unifiedIntake:true,loadEnv:false,modelClient,engine:'v2',enableTitleGeneration:false,canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'}});
 const send=async(path,body)=>{const r=await httpJson(app.baseUrl,path,body?{method:'POST',body}:{});assert.equal(r.status,200,r.text.slice(0,300));return r.json;};
 async function seed(id,project){
   if(!project){const text=use(id),{workspace}=JSON.parse(current.record.requests[0].answer);project=(await send('/api/projects',{title:workspace.title})).project.id;
    const {turn}=await send(`/api/projects/${project}/requirement-space/conversation`,{requestId:'turn.first',intent:'requirements',quickPrototype:true,text});assert.equal(turn.status,'prototype',id);assert.equal(turn.result.readiness.status,'passed');}
   const path=`/api/projects/${project}/requirement-space/trials`;
   let t=await send(path);assert.equal(t.linkedRecords.tables[0].rows.length,0);
   const op=async(action,values)=>{t=await send(path,{kind:'command',version:t.version,expectedRevision:t.revision,requestId:'seed.'+randomUUID(),roleId:t.roleId,actionId:'action.work.'+action,input:Object.fromEntries(Object.entries(values).map(([k,v])=>[action+'.'+k,v]))});assert.equal(t.last.status,'allowed',id+JSON.stringify(values))};
   for(const [key,fields,values] of samples[id]){
    await op('add0',{id:key,...Object.fromEntries(fields.map((v,i)=>['f'+(i+1),v]))});
    for(const [i,f1] of values.entries())await op('add1',{id:key+'-'+(i+1),parentId:key,f1});
   }
   return project;
 }
 return {app,calls,send,seed,use};
}
if(process.argv[2]==='--seed'){
 const dataRoot=resolve('code/data/studio-workspace-1216');
 if(existsSync(dataRoot))throw Error('Choose an empty new data directory.');
 const {app,seed,calls}=await replay(dataRoot);const projects={};
 try{for(const id of ['english-retest','chart','fresh','loans','orders','classes-retest','focus','bubble-retest','plain']){projects[id]=await seed(id);console.log(id,projects[id]);}
 writeFileSync(file('showcase.json'),JSON.stringify({projects,calls},null,2)+'\n',{flag:'wx'});}finally{await app.close();}
}
