import {withUnifiedIntake} from '../../../code/agent-v1/server/core/unified-intake.mjs';
import {decisionQuestions} from '../../../code/agent-v1/server/core/question-group.mjs';
import {initialIntakeSources} from '../../../code/agent-v1/server/requirements/space/hci/initial-intake.mjs';
import {compileComposableRules} from '../../../code/agent-v1/server/core/composable-draft.mjs';
import {compileDraft} from '../../../code/agent-v1/server/requirements/space/drafting/draft-compiler.mjs';
import {validateCompiledSpace} from '../../../code/agent-v1/server/requirements/space/drafting/draft-gate.mjs';
import {load,save} from './common.mjs';import {verify} from './verify.mjs';
const [tag,version]=process.argv.slice(2);const data={revision:verify(version),kind:'synthetic routing checks, no model calls',rows:[]};
const text='器材员登记器材并手工发放领取码，队员凭码领取，有时两个人带着同一个码来。';
const decision={text:'同一个领取码能用几次？',source:'有时两个人带着同一个码来',options:['每个领取码只能领一次','每个领取码允许两个人各领一次'],reason:'不重复发放器材。'};
const plan={tool:{kind:'handoff',title:'器材领取',roles:['器材员','队员'],item:'器材',code:'领取码',issue:'发放',redeem:'领取',pending:'待领取',done:'已领取',fields:['器材名称','存放位置']}};
const questions=decisionQuestions([decision]);
async function tryRoute(label,mode,body,replies,answer=null){
 const result={label,mode,body,answer,calls:[]};data.rows.push(result);
 const route=withUnifiedIntake({modelClient:{async chat(m){result.calls.push({system:m[0].content.slice(0,56),text:m[1].content.slice(0,80)});let reply=replies.shift()??{unsupported:true};return {content:JSON.stringify(reply)}}},prepareIntake:async q=>({fallback:true,reason:q.shortcut?.reason}),draft:async q=>({fallback:true,reason:q.shortcut?.reason})},{intentFirst:mode==='intent',openDecisions:mode==='open'});
 let t;
 if(answer){const packet=initialIntakeSources({result:{intake:{requestId:'first',questions}}},[{questionId:questions[0].id,text:answer}]);t=await route.draft({text:body+'\n'+answer,sourceBundle:{knowledge:packet.questions,userMessages:[{id:'source.user.1',text:body},...packet.userMessages]}})}
 else t=await route.prepareIntake({text:body});
 result.outcome=t.fallback?'fallback '+t.reason:t.questions?.length?'question':t.ok||t.receipt?.draftHash?'compiled':'other';
 result.question=t.questions?.map(q=>q.text);console.log(label,mode,result.outcome,result.calls.length);
}
for(const mode of ['unified','open','intent']){
 await tryRoute('ask',mode,text,[{decisions:[decision]}]);
 await tryRoute('after expansion',mode,text,[{expand:true},plan],decision.options[0]);
 await tryRoute('direct',mode,text,[plan],decision.options[0]);
 await tryRoute('two claims with single plan',mode,text,[plan],decision.options[1]);
 await tryRoute('not a valid partial implementation',mode,text,[{expand:true},plan],decision.options[1]);
}
const b=load('second-B');
for(const verb of ['处理','审核','批准','审查']){
 const replace=s=>s.replaceAll('处理',verb);const input=replace(b.turns[0].body.text),d=JSON.parse(replace(b.calls[0].content));
 const {draft}=compileComposableRules(input,d.rules);const {space}=compileDraft(draft);console.log(verb,'directly compiled',validateCompiledSpace(space).ok);
 await tryRoute(verb,'unified',input,[d,d]);
 await tryRoute(verb,'intent',input,[{ready:true},d,d]);
}
const booking='录音房预约按实际时长结账，留5分钟打扫，提前离场，价格改动时已经预约的订单要区分。';
await tryRoute('early exit','intent',booking,[{ready:true}]);
save(tag,data);
