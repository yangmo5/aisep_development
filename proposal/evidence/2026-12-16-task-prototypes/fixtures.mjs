import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import {mkdtempSync,writeFileSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import assert from 'node:assert/strict';
export const file=name=>join(import.meta.dirname,name);
export const save=(name,value)=>writeFileSync(file(name+'.json'),JSON.stringify(value,null,2)+'\n');
export const archive=name=>JSON.parse(readFileSync(file(name+'.json'),'utf8'));
export const load=path=>import(pathToFileURL(resolve('code',path)).href);
export const {startServer}=await load('agent-v1/server/index.mjs');
const {httpJson}=await load('agent-v1/tests/helpers.mjs');
export const {chromium}=createRequire(import.meta.url)('playwright');
export const launch=()=>chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
export const texts={thread:'我想做一个类似于微信的即时聊天软件。',dispatch:'我想让前台派维修单，师傅接单处理。',reserve:'做个会议室预约，管理员确认，同一房间同一时段只能确认一次。'};
export const designs={
  thread:{title:'日常对话',subject:'消息',summary:'选择一位联系人发送文字，切换身份查看和回复。',layout:'thread',address:'person',roles:[{name:'成员',people:['林夏','许晨','陈舟']}],submit:'发送',fields:[{label:'消息内容',kind:'longText'}],pending:['群聊','富媒体','朋友圈','语音通话','视频通话','个人转账'],accent:'teal'},
  dispatch:{title:'维修调度',subject:'维修单',summary:'前台指定师傅，师傅接单并处理。',layout:'inbox',address:'person',roles:[{name:'前台'},{name:'师傅',people:['李师傅','李师傅']}],submit:'派单',fields:[{label:'报修位置',kind:'text'},{label:'故障描述',kind:'longText'}],start:'待接单',steps:[{action:'接单',state:'处理中'},{action:'完工',state:'已完成'}]},
  reserve:{title:'会议室预约',subject:'预约',summary:'员工发起预约，管理员确认，已确认的房间与时段不能重复。',layout:'board',address:'team',roles:[{name:'申请人'},{name:'管理员'}],submit:'申请预约',fields:[{label:'房间',kind:'choice',options:['望山','听雨']},{label:'日期',kind:'date'},{label:'时段',kind:'choice',options:['上午','下午']}],start:'待确认',steps:[{action:'确认',state:'已确认'}],uniqueOn:['房间','日期','时段'],accent:'violet'},
};
export const client=app=>async(path,body)=>{const r=await httpJson(app.baseUrl,path,body?{method:'POST',body}:{});assert.equal(r.status,200,r.text.slice(0,300));return r.json;};
export async function synthetic(overrides={}){
  const calls=[];let active;
  const modelClient={defaultSelection:{model:'fixture',reasoningEffort:'high'},async chat(messages){
    const user=messages.at(-1).content;
    const design=Object.entries(texts).find(([,v])=>v===user)?.[0];
    if(design){active=design;calls.push({type:'fixture',design});return {content:JSON.stringify({flow:overrides[design]??designs[design]})};}
    if(messages[0].content.includes('AISEP_TASK_REVIEW')){calls.push({type:'review',design:active});return {content:JSON.stringify({observations:[],gaps:[]})};}
    calls.push({type:'unexpected',design:active});throw Error('Unexpected model call');
  }};
  const app=await startServer({port:0,dataRoot:mkdtempSync(join(tmpdir(),'aisep-task-ui-')),env:{},unifiedIntake:true,loadEnv:false,modelClient,engine:'v2',enableTitleGeneration:false,canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'}});
  const send=client(app);
  async function seed(key){const text=texts[key];const id=(await send('/api/projects',{title:designs[key].title})).project.id;
    const {turn}=await send(`/api/projects/${id}/requirement-space/conversation`,{requestId:'turn.first',intent:'requirements',quickPrototype:true,text});
    assert.equal(turn.status,'prototype',key+' '+turn.status);assert.equal(turn.result.readiness.status,'passed');return id;}
  return {app,send,seed,calls};
}
