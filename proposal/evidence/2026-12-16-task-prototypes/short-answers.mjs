import {startServer,launch,archive,save,file} from './fixtures.mjs';
import {join} from 'node:path';import {mkdtempSync} from 'node:fs';import {tmpdir} from 'node:os';import assert from 'node:assert/strict';
const first=archive('targeted-volume'),choices=archive('targeted-responses').volume;
const role='个人',f=(key,label)=>({key,label,type:'decimal',digits:2,min:0.01});
const tool={kind:'register',title:'用量记录',roles:[role],create:[role],edit:[role],move:[],layout:'list',stages:['在用','已完成'],item:'记录',fields:[f('len','长'),f('width','宽'),f('depth','高'),{key:'day',label:'上次日期',type:'date',pastOnly:true}],calculation:{label:'用量',formula:'len * width * depth / 1000',digits:2,unit:'升'},elapsed:{date:'day',comparison:'gte',days:7,label:'已到期',action:'已更新'}};
const replies=[first.requests[0].answer,JSON.stringify({tool}),JSON.stringify({registerQuestions:[{text:'结果单位？',options:['升','克']}]}),JSON.stringify({tool})];
const report={source:'Archived four questions then a synthetic single question. Synthetic designs, each uses only the clicked options, unaltered.',calls:[],errors:[],checks:[]};
const app=await startServer({port:0,dataRoot:mkdtempSync(join(tmpdir(),'aisep-unit-')),env:{},unifiedIntake:true,loadEnv:false,modelClient:{async chat(m){report.calls.push(m.at(-1).content.slice(0,160));assert.ok(replies.length);return {content:replies.shift()}}},engine:'v2',enableTitleGeneration:false,canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'}});
const browser=await launch(),page=await browser.newPage({viewport:{width:1280,height:800},locale:'zh-CN'});page.on('pageerror',e=>report.errors.push(e.message));page.setDefaultTimeout(6000);
const next=()=>page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/conversation'));
try{
 for(const [text,answers] of [[first.text,choices],['记录包装体积，七天后标记。',['升']]]){
  if(report.calls.length)await page.locator('.project-sidebar-new').click();else await page.goto(app.baseUrl+'/?lang=zh-CN');
  await page.getByTestId('studio-start-input').fill(text);const wait=next();await page.getByTestId('studio-start-submit').click();await wait;const card=page.getByTestId('studio-intake-card');await card.waitFor();
  for(const [i,label] of answers.entries()){
   await card.getByText(label,{exact:true}).filter({visible:true}).first().click();if(i+1<answers.length)await card.getByRole('button',{name:'下一题'}).click();
  }
  const res=next();await page.getByTestId('studio-intake-submit').click();const r=await res,body=await r.json();assert.equal(r.status(),200,JSON.stringify(body).slice(0,250));assert.equal(body.turn.status,'prototype',JSON.stringify(body.turn.result).slice(0,300));
  assert.equal(report.calls.at(-1),[text,...answers].join('\n'));await page.getByTestId('reg-view').waitFor();await page.reload();await page.getByTestId('reg-view').waitFor();report.checks.push({original:text,answers,status:body.turn.status});
 }
 assert.equal(report.calls.length,4);assert.deepEqual(report.errors,[]);save('short-answers',report);console.log(report);
}catch(e){await page.screenshot({path:file('short-answers-debug.png')});console.log(report);throw e}finally{await browser.close();await app.close()}
