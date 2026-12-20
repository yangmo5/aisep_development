import fs from 'node:fs';import path from 'node:path';import {createHash} from 'node:crypto';import assert from 'node:assert/strict';
import {readStudioConfig} from '../../../code/studio-config.mjs';import {createModelClient,resolveModelConfig} from '../../../code/agent-v1/server/model.mjs';
const file=x=>path.join(import.meta.dirname,x), read=x=>fs.readFileSync(file(x),'utf8'), json=x=>JSON.parse(read(x)), save=(x,data)=>fs.writeFileSync(file(x),JSON.stringify(data,null,2)+'\n',{flag:'wx'}), hash=x=>createHash('sha256').update(x).digest('hex');
const refs=json('references.json'),cases=json('cases.json'),system=json('raw/first-01B.json').request.messages[0].content+`\n处理顺序：先按原话确定目标和已知事实，参考材料只能转化成适用的试用建议与检查，不能把它写成用户事实或直接拿来提问。若缺失的信息会让第一笔业务的主要结果出现实质分歧、决定谁能看见或该向谁付多少，且原话无法判断，才问最关键的业务问题。只给一个产品名时先了解对方要办的事。界面、表示方式或可逆的细节允许先试，另加 defaults 字符串数组标明暂定做法，没必要可留空。不能用默认值替用户决定有争议的权限或利益。已明确的规则和范围外的可选分支不必追问。不问平台和实现。`;
let seed=19123026;function shuffle(arr){for(let i=arr.length-1;i>0;i--){seed=seed*16807%2147483647;const j=seed%(i+1);[arr[i],arr[j]]=[arr[j],arr[i]]}return arr;}
function plan(wave){return shuffle(cases.filter(c=>wave==='first'||c.change).flatMap(({id})=>[...(refs[id+(wave==='update'?'u':'')].length?'EF':'E')].map(arm=>({id,arm,wave}))));}
const jobs=[...plan('first'),...plan('update')];assert.equal(jobs.length,26);
const lock=Object.fromEntries(['followup.mjs','followup.md','cases.json','references.json','raw/first-01B.json','masked-scores.json','carbon.md'].map(x=>[x,hash(read(x))]));
if(process.argv[2]==='seal'){save('second.json',{at:new Date().toISOString(),jobs,lock,system});process.exit()}
assert.deepEqual(json('second.json').lock,lock);assert.deepEqual(json('second.json').jobs,jobs);assert.equal(json('second.json').system,system);
const cfg=readStudioConfig();const config=resolveModelConfig(cfg.options.env);assert.equal(config.model,'deepseek-flash');const client=createModelClient(config,{maxRetries:0});
const name=({wave,id,arm})=>'follow/'+wave+'-'+id+arm+'.json';fs.mkdirSync(file('follow'),{recursive:true});
async function run(job){const {id,arm,wave}=job;const c=cases.find(c=>c.id===id),update=wave==='update',source=arm==='F'?refs[id+(update?'u':'')]:[];
 const input=update?JSON.stringify({最初原话:c.text,上次草案:JSON.parse(json(name({...job,wave:'first'})).answer),用户本次补充:c.change}):c.text;
 const materials=source.length?'\n本次参考资料（编号仅在本轮有效）\n'+JSON.stringify(source.map(({id,key,text})=>({id,key,text}))):'';
 const messages=[{role:'system',content:system+materials},{role:'user',content:input}],request={messages,temperature:0,reasoningEffort:'high',responseFormat:'json_object'};
 const rec={...job,request,model:config.model,requestHash:hash(JSON.stringify(request)),at:new Date().toISOString(),count:1,refs:source.map(it=>it.key)};const begin=Date.now();
 try{const res=await client.chat(messages,[],{temperature:0,reasoningEffort:'high',responseFormat:'json_object',requestTimeoutMs:120000});rec.usage=res.usage;rec.responseId=res.requestId;rec.finish=res.finishReason;rec.answer=res.content;const v=JSON.parse(res.content);rec.outcome=['suggestions','questions','facts','defaults','checks'].every(k=>Array.isArray(v[k]))?'ok':'format';}catch(e){rec.outcome='error';rec.error=e.code??e.name;}
 rec.ms=Date.now()-begin;save(name(job),rec);console.log(wave,id+arm,rec.outcome,rec.ms,rec.usage?.total_tokens);}
for(const w of ['first','update']){const queue=jobs.filter(j=>j.wave===w&&!fs.existsSync(file(name(j))));await Promise.all(Array.from({length:4},async()=>{while(queue.length)await run(queue.shift())}))}
