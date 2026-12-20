import {open,launch,pick} from './kit.mjs';import {put,read,file,sha,now} from './shared.mjs';import fs from 'node:fs';import assert from 'node:assert/strict';
const [arm,key,archive='desk1',flag]=process.argv.slice(2);assert.equal(flag,'--live-answer');
const first=read(`${archive}/${key}-0.json`),second=read(`${archive}/${key}-answer.json`),reply=fs.readFileSync(file(`${archive}/${key}-0-1.txt`),'utf8');assert.equal(first.events.length,1);assert.equal(sha(reply),first.events[0].answerHash);
const {app,model}=await open(arm,key),browser=await launch(),p=await browser.newPage();p.setDefaultTimeout(30000);let replies=0;
model.config.fetchImpl=async()=>{assert.equal(++replies,1);return Response.json({model:'deepseek-flash',choices:[{message:{role:'assistant',content:reply},finish_reason:'stop'}]});};
try{const start=now();await p.goto(app.baseUrl+'/?lang=zh-CN');const text=pick(key).firstMessage;assert.equal(text,first.text);await p.getByTestId('studio-start-input').fill(text);
 const res=p.waitForResponse(x=>x.request().method()==='POST'&&x.url().endsWith('/requirement-space/conversation'));await p.getByTestId('studio-start-submit').click();const output=await res,id=output.url().split('/projects/')[1].split('/')[0];const {turn}=await output.json();assert.deepEqual(turn.result.intake.questions,first.questions);assert.equal(replies,1);
 put(`${arm}/${key}-0.json`,{arm,key,id,text,status:turn.status,questions:first.questions,started:start,end:now(),replay:true,modelCalls:0,archive,hash:sha(reply)});
}finally{await browser.close();await app.close();}
process.argv=['node','answer.mjs','--live',arm,key,'answer',...second.text];await import('./answer.mjs');
