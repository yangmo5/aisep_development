import {audit} from './audit.mjs';import {read,put,now} from './base.mjs';
export async function lenses({fill,click,snap,reload,get,root,log},extra=false){for(const [name,left_pd,right_pd,left_rim,right_rim]of (extra?[['新增',33,31,55,50]]:[['零与负',32,31,50,50],['反向',34,30,55,55]])){if(!await get('ws-save').isVisible())await root.getByText('新建试算',{exact:true}).first().click();await fill({name,left_pd,right_pd,frame_center:64,left_rim,right_rim});await snap('input'+log.views.length);await click('ws-save');await snap('saved'+log.views.length)}await reload();await snap('reopen')}
async function printer({p,root,log,trial,fill,idle,snap,reload}){
 const commands=read('trials/C3nA.json').commands;
 async function write(kind,roleId,i,key,allow){const t=await trial();const cmd=commands[i];const input=cmd?Object.fromEntries(cmd.inputs.map(x=>[x.id,x.type==='bool'?allow:key])):{};
 const payload={kind,roleId,requestId:crypto.randomUUID(),version:t.version,expectedRevision:t.revision,...(cmd?{actionId:cmd.id,input}:{})};const u=p.url().split('/?')[0]+'/api/projects/'+log.project+'/requirement-space/trials';const res=await p.request.post(u,{data:payload});const j=await res.json();const v={at:now(),payload,http:res.status(),result:j.last?.status,reason:j.last?.reason,before:t.worldHash,after:j.worldHash,rows:j.queries?.[0]?.rows,message:j.message};log.actions.push(v);console.log(i,res.status(),v.result,v.message);if(!res.ok())throw Error(j.error);}
 for(const [key,ok]of [['J12',true],['J13',false]]){
 await reload();if((await trial()).roleId!=='role.submitter'){await write('role','role.submitter');await reload()}
 await root.getByText('Create shared print task',{exact:true}).first().click();await fill({'input.action.printTask.create.taskKey':key});await root.locator('button[type=submit]').first().click();await p.waitForTimeout(550);await idle();await snap('create'+key);
 for(const [role,i] of [['submitter',1],['printer',2],['spoolManager',3],['printer',4]]){const roleId='role.'+role;if((await trial()).roleId!==roleId)await write('role',roleId);await write('command',roleId,i,key,ok)}await reload();await snap('after'+key)}
}
if(process.argv[2]==='--primary')await Promise.all([audit('P3mA',lenses),audit('C3nA',printer,'roles')]);
