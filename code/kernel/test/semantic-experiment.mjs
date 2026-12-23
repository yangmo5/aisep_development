// Offline only. The first mapping incorrectly admits zero. Keep the same business
// draft and acceptance steps on the correction, including the other person's read.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createMeter } from '../gen/usage.mjs';
import { runSemanticExperiment } from '../gen/semantic-draft.mjs';

export const request = {
  text: '登记人可以记录一个正整数，每个人只能查看自己登记的数据。',
  answer: '复核人只能看，不能登记。',
};
export const draft = [
  { who:['登记人'], action:'登记', object:'读数', when:['数值大于零'], result:'保存这次读数，记下登记人。' },
  { who:['登记人','复核人'], action:'查看', object:'读数', when:['由本人登记'], result:'显示编号和数值。' },
];
const a = {id:'a',roles:['writer']}, b = {id:'b',roles:['viewer']};
export function mapping() {
  return {
    roles:{登记人:'writer',复核人:'viewer'},
    objects:{读数:{id:'reading',fields:{value:{type:'integer',required:true}}}},
    rules:{
      r1:{id:'add',kind:'create',input:{value:{type:'integer',required:true}},when:['input.value > 0'],set:{value:'input.value'}},
      r2:{id:'mine',kind:'read',when:['row._createdBy === actor.id'],fields:['_id','value']},
    },
    scenarios:{start:{steps:[
      {actor:a,command:'add',input:{value:4},expect:{status:'ok',id:1}},
      {actor:a,command:'add',input:{value:0},expect:{status:'denied',code:'GUARD',ruleId:'add'}},
      {actor:b,command:'add',input:{value:2},expect:{status:'denied',code:'ROLE',ruleId:'add'}},
      {actor:b,query:'mine',id:1,expect:{status:'ok',rows:[]}},
      {actor:a,query:'mine',expect:{status:'ok',rows:[{_id:1,value:4}]}},
    ]}},
  };
}

export async function simulate(dir) {
  const first = mapping();
  first.rules.r1.when = ['input.value >= 0'];
  const replies = [{rules:draft}, first, mapping()];
  const meter = createMeter(dir, {model:'fixed-simulation', chat() {
    return {content:JSON.stringify(replies.shift()),finishReason:'stop',
      usage:{prompt_tokens:0,completion_tokens:0,total_tokens:0}};
  }});
  const result = await runSemanticExperiment({...request,ask:meter.forLevel('experiment')});
  const artifact = {...result, usage:meter.summary()};
  writeFileSync(join(dir,'semantic.json'),JSON.stringify(artifact,null,2)+'\n',{flag:'wx'});
  return artifact;
}

if (import.meta.main) {
  const dir = process.argv[2];
  if (!dir) throw new Error('Pass a new output directory.');
  mkdirSync(dir);
  const result = await simulate(dir);
  console.log(JSON.stringify({ok:result.ok, attempts:result.attempts.length, file:join(dir,'semantic.json')}));
  if (!result.ok) process.exitCode = 1;
}
