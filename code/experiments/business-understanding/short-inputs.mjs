// Public, deliberately terse development requests. Measures first intake and native trial only.
// No fallback model, title, follow-up, engineering action or approval is simulated.
import fs from 'node:fs';
import path from 'node:path';
import {practiceEntries} from '../../agent-v1/server/knowledge/practices.mjs';
import {readStudioConfig} from '../../studio-config.mjs';
import {resolveModelConfig} from '../../agent-v1/server/model.mjs';
import {createModelRouter,loadModelProviders} from '../../agent-v1/server/model-providers.mjs';
import {withUnifiedIntake} from '../../agent-v1/server/core/unified-intake.mjs';
import {compileDraft} from '../../agent-v1/server/requirements/space/drafting/draft-compiler.mjs';
import {createSpaceRecord} from '../../agent-v1/server/requirements/space/space-store.mjs';
import {readPrototypeTrial} from '../../agent-v1/server/requirements/space/hci/prototype-trials.mjs';
import {createTempDir,removeTempDir} from '../../agent-v1/tests/helpers.mjs';
const corpus={
 events:'想做个社团活动报名板。每位社员对每次活动只能报名一次，可以参加不同活动。',
 round:'做一个志愿者评选投票板。每个志愿者在每轮评选中有一票，下一轮可以继续投。',
 split:'各部门提交的采购单，其他部门在审批前只看得到总额，看不到明细。',
 course:'选课小工具，每个学生每门课程最多报名一次。',
 contest:'每轮有好几个参赛作品，每人每轮只能投一票，换个作品也不能再投。',
 checkin:'想给读书会做个签到工具，每人每场活动只能签到一次。',
 wrong:'给展馆做个观众投票墙，每人每天最多投一票。',
 board:'我想做一个轻量的留言板软件。',
 blessings:'婚礼现场用个不用注册的留言板，只留祝福，不要回复。',
 cost:'我想给社团做个随手记每笔开销的小工具。',
 points:'想登记作品名称和价格，用积分标价，不用钱。',
 sharedNotes:'我想做个地方，大家都能写几句话，别人能跟在那条下面接着聊。',
 costNoDefaults:'我想给社团做个随手记每笔开销的小工具。',
 beat:'想做个能点亮格子、循环播放的小节拍器，16 格，每格一拍，速度可以调。',
 savedBeat:'做个四拍练习器，点格子开关每一拍，速度能调，按播放就循环敲响。喜欢的节奏可以起名字保存，允许重名。',
 signal:'我想做个循环闪灯的小工具，可以自己点出哪几格亮，每秒走两格。不需要声音。',
 orbit:'把 12 盏小灯绕成一圈。我来选哪几盏亮，每秒走 2 格，走完一圈就停，不要声音，也不保存。',
 coach:'想做个练习工具，16 格，前四拍 120 BPM，后面每一拍加速 15%，点错后停三秒，记录错在哪一拍。',
 pace:'A tiny cue pad for dance rehearsals. I want to pick any of 6 steps and loop the active beats at 120 BPM. A click on each active step, no saved patterns.',
 area:'舞台布景刷油漆，墙面宽乘高减掉门洞面积，门洞不能比墙大。每公斤刷 6 平方米，只能整公斤买，告诉我要买几公斤。',
 limit:'我想做个冲印费用计算器，每张 0.8 元，每次最多收 45 元。输入正整数张数，滑块可选 1 到 120 张。',
 palette:'I want a little paint mixer calculator. Enter a target in grams and a percentage of blue, 0 to 100. Show the grams of blue and yellow to one decimal. I want to slide the percentage.',
 offer:'帮我做个小报价器。单价乘数量再打折，折后总价最低收 30 元。',
 bookshelf:'做个私人藏书目录，能记书名、作者和放在哪儿，同名的书能分开修改。',
 boards:'想把工作分成待做、在做和完成三列，用鼠标拖动卡片。',
 recipes:'我想做个自己的菜谱小本子，记个菜名、食材和步骤就行。',

};
const guided=process.argv.includes('--guided');
const [out,source,...ids]=process.argv.slice(2).filter(x=>x!=='--guided');
if(!out||!source||ids.some(k=>!corpus[k]))throw Error('supply new output, --live or replay folder, then optional case keys');
fs.mkdirSync(out,{recursive:false});
const live=source==='--live';
let router;
if(live){const {env}=readStudioConfig().options;router=createModelRouter(loadModelProviders(env),{...resolveModelConfig(env),maxRetries:0});}
const write=(key,val)=>fs.writeFileSync(path.join(out,key+'.json'),JSON.stringify(val,null,2)+'\n');
const rows=[];
for(const key of ids.length?ids:Object.keys(corpus)){
 const input=corpus[key],row={key,input,mode:live?'live':'replay',calls:[],started:new Date().toISOString()},start=Date.now();
 const replay=live?null:JSON.parse(fs.readFileSync(path.join(source,key+'.json'),'utf8'));
 if(replay&&replay.input!==input)throw Error('Replay input mismatch');
 const enabled=guided&&key!=='costNoDefaults';
 const initial=enabled?practiceEntries(input):[];
 const modelClient={defaultSelection:router?.defaultSelection??{},async chat(...args){
   const index=row.calls.length,call={at:Date.now()-start};row.calls.push(call);
   if(guided){
     const messages=args[0];call.userTextMatches=messages.at(-1).content===input;
     call.injected=initial.filter(p=>messages[0].content.includes(p.text)).map(p=>p.id);
   }
   if(index>=2)throw Error('No extra calls in this experiment');
   if(!live){if(!replay.calls[index]?.answer)throw Error('Missing replay');call.answer=replay.calls[index].answer;return {content:call.answer};}
   call.model=router.defaultSelection.model;call.effort=args[2]?.reasoningEffort??'default';
   const response=await router.chat(...args);call.usage=response.usage;call.answer=response.content;call.elapsed=Date.now()-start-call.at;
   return response;
 }};
 const workflow=withUnifiedIntake({modelClient,prepareIntake:async p=>({fallback:p.shortcut?.reason??'full'})},{});
 try{
   const packet=await workflow.prepareIntake({text:input,...(guided?{useTemplateDefaults:enabled,knowledgeEntries:initial}:{})});
   if(guided)row.practices={enabled,initial:initial.map(p=>p.id),after:packet.practiceSelection?.selected.map(p=>p.id),reasons:packet.practiceSelection?.reasons};
   row.route=packet.fallback??(packet.questions?.length?'question':'trial');
   if(packet.questions?.length)row.questions=packet.questions.map(q=>q.text);
   if(row.route==='trial'){
     const {draft,meta}=await workflow.draft({text:input,sourceBundle:{userMessages:[input]}});
     row.prompt=meta.promptVersion;
     const {space}=compileDraft(draft),dir=createTempDir('short-input-');
     try{createSpaceRecord(dir,space);const trial=readPrototypeTrial(dir);
       row.space=space.id;row.flow=trial.flowCheck?.status;row.check=trial.businessCheck??null;
       row.actions=space.base.model.actions.map(a=>a.name);
     }finally{removeTempDir(dir);}
   }
 }catch(e){row.error=e.code??e.name;row.route='error';}
 row.elapsed=Date.now()-start;write(key,row);
 const slim={key,route:row.route,flow:row.flow,check:row.check?.status,actions:row.actions,calls:live?row.calls.length:0,tokens:live?row.calls.reduce((s,c)=>s===null||!c.usage?null:s+c.usage.total_tokens,0):0,ms:row.elapsed};rows.push(slim);write('summary',rows);console.log(slim);
}
