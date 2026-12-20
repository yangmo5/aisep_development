import {readFileSync, writeFileSync, existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {readStudioConfig} from '../../../code/studio-config.mjs';
import {createModelClient, resolveModelConfig} from '../../../code/agent-v1/server/model.mjs';
const file = name => new URL(name, import.meta.url);
const save = (name,text) => writeFileSync(file(name),text,{flag:'wx'});
const hash = text => createHash('sha256').update(text).digest('hex');
const prompt=readFileSync(file('prompt.txt'),'utf8').replace(/^\uFEFF/,'');
for(const name of ['requirement.md','receipt.json']) assert.ok(!existsSync(file(name)),`Existing result: ${name}`);
const config=resolveModelConfig(readStudioConfig().options.env);
const receipt={source:'DeepSeek API',purpose:'Generate one independent software requirement only',startedAt:new Date().toISOString(),requests:0,promptSha256:hash(prompt)};
const client=createModelClient(config,{maxRetries:0,fetchImpl:async (url,init)=>{
  assert.match(url,/^https:\/\/api\.deepseek\.com(\/v1)?\/chat\/completions$/);
  const body=JSON.parse(init.body);
  assert.deepEqual(body.messages,[{role:'user',content:prompt}]);
  assert.equal(body.model,'deepseek-flash'); assert.equal(body.reasoning_effort,'high');
  assert.equal(++receipt.requests,1);
  Object.assign(receipt,{requestedModel:body.model,reasoningEffort:body.reasoning_effort,temperature:body.temperature,maxTokens:body.max_tokens??null});
  const res=await fetch(url,{...init,redirect:'error'});
  receipt.http=res.status;
  if(res.ok){const raw=await res.clone().json();receipt.responseModel=raw.model;receipt.answerSha256=hash(raw.choices[0].message.content);}
  return res;
}});
assert.ok(client);
const start=performance.now();
try {
  const answer=await client.chat([{role:'user', content:prompt}],[],{reasoningEffort:'high',temperature:1,requestTimeoutMs:240000});
  assert.equal(hash(answer.content),receipt.answerSha256);
  save('requirement.md',answer.content);
  Object.assign(receipt,{finishReason:answer.finishReason,usage:answer.usage,answerCharacters:answer.content.length});
} catch(err) {
  receipt.error={name:err.name,code:err.code??null,status:err.status??null};process.exitCode=1;
} finally {
  Object.assign(receipt,{elapsedMs:Math.round(performance.now()-start),endedAt:new Date().toISOString()});
  save('receipt.json',JSON.stringify(receipt,null,2)+'\n');console.log(receipt);
}
