import test from 'node:test';
import assert from 'node:assert/strict';
import {withUnifiedIntake,isUnifiedQuestion} from '../server/core/unified-intake.mjs';
import {reviewReady} from '../server/knowledge/decision-guidance.mjs';
import * as library from '../server/knowledge/practices.mjs';
import {checkedDesignCard,designedQuestions,resumeDesigned} from '../server/core/question-group.mjs';
import {choicePolicy,answerBatch} from '../ui/space/clarification-card.js';
import {validateNewRecurringQuestions} from '../server/requirements/space/hci/recurring-clarification.mjs';
import {buildInitialIntake,initialIntakeSources,requireInitialIntakeConfirmation} from '../server/requirements/space/hci/initial-intake.mjs';
import {canonicalHash} from '../server/requirements/identity.mjs';
import {readStudioConfig} from '../../studio-config.mjs';
const text='明天花束涨价，还有一批已经接单、明天来取的预订。';
const question={text:'已经下的订单按哪天的价格算？',options:['按下单价，旧单仍收 80 元。','按取花价，旧单也收 90 元。'],reason:'顾客不会在取花时临时多付钱。',practice:'change-history',basis:'preserve-existing'};
const create=(...replies)=>{
 const calls=[];const api=withUnifiedIntake({modelClient:{async chat(m){calls.push(m);return {content:JSON.stringify(replies.shift())}}},prepareIntake:async()=>({fallback:true}),draft:async()=>({fallback:true})},{openDecisions:true});
 return {api,calls,prepare:(s=text,on=true)=>api.prepareIntake({text:s,knowledgeEntries:library.practiceEntries(s),useTemplateDefaults:on})};
};
test('candidate entry is selectable and distinct from the original',()=>{
 const config=readStudioConfig({env:{AISEP_STUDIO_INTAKE:'open'}});assert.ok(config.options.openDecisions&&config.options.unifiedIntake);assert.equal(config.summary.intake,'open');
});
test('a material decision can retrieve a practice outside keyword matches without changing old pins',()=>{
 const entries=library.decisionPractices();const change={action:'change',affectsExisting:true,decision:'effective-scope'};
 assert.ok(library.selectDecisionPractices(change,entries).some(e=>e.id==='knowledge.practice.change-history'));
 assert.deepEqual(library.selectDecisionPractices(change,[]),[]);
 assert.deepEqual(library.selectDecisionPractices({action:'create',affectsExisting:false},entries),[]);
});

const scoreIntake = {brief:'按原始需求提供比分工具。',decisions:[]};
for (const [scenario, request] of [
  ['a badminton score display', '做个羽毛球记分器，能在屏幕上看双方的比分。'],
  ['a basketball score display', '篮球比赛记分器，实时展示主客队比分。'],
  ['a scorekeeper with no sport specified', '做个比赛记分器，左右各有一个加分按钮。'],
  ['a generic scorekeeper described with extra modifiers', '想做个简洁的现场比赛记分器，左右都能点按加分。'],
  ['a multi-sport scorekeeper', '乒乓球和羽毛球通用记分器，现场给双方加分。'],
  ['a shared scorekeeper for table tennis and fencing', '乒乓球和击剑共用一块记分板，现场给选手加分。'],
  ['a scorekeeper covering two named sports', '给篮球和羽毛球比赛做个记分器，现场给两队加分。'],
  ['a sport with an unspecified set of other sports', '先支持篮球，也要适配多种运动，现场给双方加分的记分板。'],
  ['an archive of completed matches', '做个乒乓球记分器，补录已经结束的比赛比分，方便查询往届结果。'],
  ['backfilling results for matches already played', '做个乒乓球记分牌，用来补录打完的比赛比分。'],
  ['score entry after play', '做个篮球记分牌，散场后才点两边的按钮补加分。'],
  ['an archive whose entry controls are described separately', '篮球记分牌，只在赛后补录结果。两边各有加分按钮。'],
  ['explicitly unlimited scoring', '乒乓球记分器，只做加分，不设上限，手动清零。'],
  ['explicit free accumulation', '羽毛球记分器，现场给两边加分，比分可以自由累计。'],
  ['a referee-controlled finish', '现场给两边加分的羽毛球记分器，由裁判点结束按钮。'],
  ['a referee ending the match manually', '做个篮球记分牌，点按钮给两队加分，裁判手动结束比赛。'],
  ['a general-purpose counter', '做个通用计数器，左右点一下就加一，可以清零。'],
  ['an explicit timed finish', '篮球比赛记分器，现场给两队加分，末节计时归零就结束。'],
]) {
  test(`the scoring review skips ${scenario}`, () => {
    assert.equal(reviewReady(request), undefined);
    assert.equal(reviewReady(request, scoreIntake), undefined);
  });
}

test('live scoring in a named sport can still surface an unresolved finish', () => {
  for (const request of [
    '做个羽毛球记分器，比赛中给双方加分，赛后还能查比分。',
    '做个羽毛球记分器方便现场给双方加分并在赛后查询比分。',
    '做个羽毛球记分器，现场给两边加分。是否由裁判点结束按钮？',
    'Use a basketball scoreboard to add points to either team during play.',
    '给击剑比赛做个记分器，现场点按为选手加分。',
  ]) {
    for (const intake of [undefined, scoreIntake]) {
      const result = reviewReady(request, intake);
      assert.ok(result?.review, request);
      assert.equal(result.practices, undefined);
      assert.doesNotMatch(result.review, /逐球记分|平分例外|封顶|乒乓球|ITTF|11 分/u);
    }
  }
});

test('live table tennis with an unresolved finish keeps the applicable practice', () => {
  for (const request of [
    '做个乒乓球记分器，现场给双方加分，赛后还能查历史比分。',
    '乒乓球对局，点击为两位选手计分。',
  ]) {
    for (const intake of [undefined, scoreIntake]) {
      const result = reviewReady(request, intake);
      assert.deepEqual(result?.practices.map(({id}) => id), ['game-scoring-rules'], request);
    }
  }
});

test('open question precedes a tool, is traceable and never fills in an answer',async()=>{
 const {prepare,calls}=create({decisions:[question]});const {questions,receipt}=await prepare();
 assert.equal(questions?.length,1);const [q]=questions;assert.ok(isUnifiedQuestion(q.id));assert.equal(receipt.calls,1);
 assert.deepEqual(checkedDesignCard(questions),questions);assert.equal(q.recommendation.kind,'ai');
 assert.equal(choicePolicy(q).recommendation,q.options[0].id);assert.equal(choicePolicy(q).reason,question.reason);
 assert.deepEqual(answerBatch(questions,new Map()),{missing:0,answers:[]});assert.ok(calls[0][0].content.includes('change-history'));
});
test('a saved practice card keeps its source and exact choices when reopened',()=>{
 const {id,version,hash}=library.decisionPractices().find(p=>p.id.endsWith('.change-history'));
 const [q]=designedQuestions('decision',[question]);
 q.recommendation={kind:'practice',basis:question.basis,practice:{id,version,hash},optionId:q.options[0].id,reason:question.reason};
 assert.deepEqual(checkedDesignCard([q]),[q]);assert.equal(choicePolicy(q).source,`change-history@${version}`);
 const free='已付订金的按旧价，其余由客户确认。';
 assert.deepEqual(answerBatch([q],new Map([[q.id,free]])).answers,[{questionId:q.id,text:free}]);
 const tampered=structuredClone(q);tampered.recommendation.practice.hash='0'.repeat(64);assert.equal(checkedDesignCard([tampered]),null);
 const reordered=structuredClone(q);reordered.options.reverse();assert.equal(checkedDesignCard([reordered]),null);
});
test('off switch, irrelevant source and invented IDs cannot be credited as recommendations',async()=>{
 for(const [practice,on] of [['change-history',false],['not-a-source',true],['money-boundaries',true],['form-errors',true]]){
 const {prepare,calls}=create({decisions:[{...question,practice}]});const [q]=(await prepare(text,on)).questions;
 assert.equal(q.recommendation.kind,'ai');assert.equal(q.recommendation.practice,undefined);assert.equal(choicePolicy(q).delegate,false);
 if(!on)assert.ok(!calls[0][0].content.includes('change-history'));
 }
});
test('legacy feedback accepts exact optional advice, rejects bad references and duplicate IDs',()=>{
 const q={id:'rule',required:true,text:'Which price applies?',options:[{id:'a',label:'Previous',text:'Keep the agreed price.'},{id:'b',label:'New',text:'Use the new price.'}],recommendation:{optionId:'a',kind:'ai',reason:'Previous arrangements stand.'}};
 assert.deepEqual(validateNewRecurringQuestions([q]),[q]);
 assert.throws(()=>validateNewRecurringQuestions([{...q,recommendation:{...q.recommendation,optionId:'b'}}]));
 assert.throws(()=>validateNewRecurringQuestions([q,q]));
});
export const checkout={text:'折后不足 10 元时怎么处理？',options:['最低付 0 元。原价 10 元 → 实付 0 元。','不再减免。原价 10 元 → 实付 8 元。'],reason:'不会产生负的应付金额。'};
const originalText='做个折扣计算器，先打八折，再减 10 元。';
const sheet=formula=>({tool:{kind:'worksheet',title:'费用试算',inputs:[{key:'price',label:'原价',unit:'元',min:0}],outputs:[{key:'pay',label:'实付',formula,digits:2,unit:'元'}]}});
async function submit(answer,formula){
 const {api,calls,prepare}=create({decisions:[checkout]},sheet(formula));const {questions}=await prepare(originalText);assert.ok(questions?.length);
 const payload={text:originalText},projectId='new',requestId='request.first',initialIntake={userMaterials:[]};
 const intake=buildInitialIntake({projectId,requestId,questions,inputHash:canonicalHash(payload),frozenContext:initialIntake});
 const original={text:originalText,payload,requestId,initialIntake,status:'intake-clarification',result:{intake}};
 const saved=new Map([[questions[0].id,checkout.options[0]]]);saved.set(questions[0].id,answer);
 const {answers}=answerBatch(questions,saved);const input={intakeHash:intake.hash,answers};
 assert.throws(()=>requireInitialIntakeConfirmation({original,projectId,input:{...input,intakeHash:'old'}}));
 requireInitialIntakeConfirmation({original,projectId,input});
 const s=initialIntakeSources(original,answers);const sourceBundle={userMessages:[{id:'source.user.1',text:originalText},...s.userMessages],knowledge:s.questions};
 assert.equal(resumeDesigned('decision',sourceBundle,s.userMessages[0]).answer,answer);
 const built=await api.draft({text:originalText+'\n'+answer,sourceBundle});
 assert.equal(calls.length,2);assert.ok(!calls[1][1].content.includes(checkout.reason));assert.equal(calls[1][1].content,originalText+'\n'+answer);return built;
}
test('another option and free input survive intake without leaking recommendations',async()=>{
 for(const [answer,formula] of [[checkout.options[1],'price*0.8-10*min(1,floor(price*0.8/10))'],['最低一元。原价 10 元 → 实付 1 元。','max(1,price*0.8-10)']]){
 const built=await submit(answer,formula);assert.equal(built.validation?.ok,true);assert.equal(built.meta.answerChecks[0].status,'passed');
 }
});
test('an inconsistent worksheet cannot be silently installed',async()=>{
 const built=await submit(checkout.options[1],'max(0,price*0.8-10)');assert.ok(built.fallback||!built.validation.ok);
});
import {sheetValues,inputUnits,validateSheet} from '../server/requirements/space/worksheet.mjs';
import * as business from '../server/requirements/space/hci/business-checks.mjs';
const branchPlan={kind:'worksheet',inputs:[{key:'price',label:'原价',min:0,unit:'元'}],outputs:[{key:'pay',label:'实付',digits:2,unit:'元',formula:'if(price*0.8<10,price*0.8,price*0.8-10)'}]};
test('literal outcomes from the user challenge the executable amount separately',()=>{
 const example={input:{price:10},output:'pay',expected:'8.00'};
 assert.equal(business.checkAmountExample(branchPlan,example).status,'passed');
 assert.equal(business.checkAmountExample(branchPlan,{...example,expected:0}).status,'failed');
 for(const change of [{output:'missing'},{input:{other:10}},{input:{}},{expected:null}])assert.equal(business.checkAmountExample(branchPlan,{...example,...change}).status,'unmeasured');
});
test('conditional arithmetic validates both branches and evaluates only the selected one',()=>{
 const plan=formula=>({...branchPlan,outputs:[{...branchPlan.outputs[0],formula}]});
 for(const [p,v] of [[10,'8.00'],[12.5,'0.00'],[100,'70.00']])assert.equal(sheetValues(branchPlan,{price:inputUnits(p)}).text.pay,v);
 assert.equal(sheetValues(plan('if(price==0,0,1/price)'),{price:0}).text.pay,'0.00');
 for(const s of ['if(price,1,0)','if(price<0,unavailable,2)','if(price<0,2)','if(price<0,2,3,4)'])assert.ok(!validateSheet(plan(s)));
});
test('a practice about totals cannot recommend a sharing basis, or preserving terms recommend retroactivity',async()=>{
 for(const q of [{...question,options:question.options.toReversed()},{...question,practice:'allocation-total',basis:'exact-total',text:'按什么分摊？',options:['按面积','按重量']}]){
 const prepared=await create({decisions:[q]}).prepare();assert.equal(prepared.questions[0].recommendation.kind,'ai');
 }
});
import {exercise} from './interaction-exercise.mjs';
import {worksheetDraft} from '../server/core/worksheet-draft.mjs';
test('adopting an estimator change preserves stored inputs and applies the new rule',async t=>{
 const w=await exercise(t,{title:'估算',...branchPlan},worksheetDraft);w.role('role.owner');
 const prev=w.run('run',{id:'p',name:'试算',price:10000});assert.equal(sheetValues(prev.plan,prev.rows[0]).text.pay,'8.00');
 const next=await w.revise('折后不足 10 元时改成最低收 0 元。',{formula:{output:'pay',expression:'max(0,price*0.8-10)'}});
 assert.deepEqual(next.rows,prev.rows);assert.equal(sheetValues(next.plan,next.rows[0]).text.pay,'0.00');
});
import {readPrototypeTrial} from '../server/requirements/space/hci/prototype-trials.mjs';
import {changeSurface} from '../server/core/surface-change.mjs';
import {randomUUID} from 'node:crypto';
test('feedback opens the same frozen card, accepts the selected consequence once and leaves the live estimate intact',async t=>{
 const w=await exercise(t,{title:'估算',...branchPlan},worksheetDraft);w.role('role.owner');w.run('run',{id:'p',name:'示例',price:10000});
 const {hash,revision}=readPrototypeTrial(w.dir).working,working={hash,revision},text='把小额优惠换种处理方式。';
 const replies=[{decisions:[checkout]},{formula:{output:'pay',expression:'max(0,price*0.8-10)'}}],sent=[];
 const env={openDecisions:true,projectId:'trial',modelClient:{chat:async m=>{sent.push(m);return {content:JSON.stringify(replies.shift())}}}};
 const {clarification:card}=await changeSurface(w.dir,{mode:'preview',working,text},env);
 assert.equal(card.questions[0].recommendation.kind,'ai');assert.equal(card.status,'awaiting_answers');
 const reply={requestId:card.requestId,questionnaireHash:card.questionnaireHash,expectedRevision:0,answers:[{questionId:card.questions[0].id,text:checkout.options[0]}]};
 const respond=fields=>changeSurface(w.dir,{mode:'preview',working,text,reply:{...reply,...fields}},env);
 await assert.rejects(respond({questionnaireHash:'0'.repeat(64)}));await assert.rejects(respond({answers:[]}));
 const preview=await respond({});assert.equal(sent.length,2);assert.equal(preview.impact.amounts[0].after,'0.00');assert.equal(w.state().plan.outputs[0].formula,branchPlan.outputs[0].formula);
 assert.ok(!JSON.stringify(sent[1]).includes(checkout.options[1]));assert.ok(!JSON.stringify(sent[1]).includes(checkout.reason));
 await changeSurface(w.dir,{mode:'adopt',working,text,receipt:preview.receipt,requestId:'test.'+randomUUID()},env);
 assert.equal(sheetValues(w.state().plan,w.state().rows[0]).text.pay,'0.00');await assert.rejects(respond({}));
});
test('day of creation is an ordinary numerical key in a worksheet',async()=>{
 const design={...branchPlan,title:'历史约定',inputs:[{key:'created',label:'建立日',whole:true}],outputs:[{key:'pay',label:'价格',digits:2,formula:'if(created<2,80,90)'}]};
 const w=create({tool:design});assert.ok((await w.prepare('试算价格，第二天起改为90，原价80。')).receipt?.draftHash);
});
import {separateCopy} from '../server/requirements/space/hci/question-round.mjs';
test('workflow advice and local display copy do not enter the user reply',()=>{
 const q={id:'ask',required:true,text:'What is visible before approval?',suggestion:'Avoid disclosing an unreviewed record.',options:[{id:'private',label:'Private',text:'Only the author can see it.'},{id:'public',label:'Public',text:'All users can see it.'}],zhCN:{question:'审核前谁能看？',suggestion:'避免公开未经审核的内容。',options:[{id:'private',label:'仅自己',text:'只有作者能看。'},{id:'public',label:'所有人',text:'所有人能看。'}]}};
 const {questions,questionTranslations}=separateCopy([q]);assert.equal(validateNewRecurringQuestions(questions)[0].recommendation.optionId,'private');assert.equal(questionTranslations[0].zhCN.suggestion,q.zhCN.suggestion);assert.deepEqual(answerBatch(questions,new Map([['ask',q.options[1].text]])).answers,[{questionId:'ask',text:q.options[1].text}]);
});
import {checkStatedAmounts} from '../server/core/worksheet-execution.mjs';
test('a later card preview can be cancelled, changed and adopted without recording the abandoned answer',async t=>{
 const w=await exercise(t,{title:'估算',...branchPlan},worksheetDraft);w.role('role.owner');
 const {hash,revision}=readPrototypeTrial(w.dir).working,working={hash,revision},text='调整优惠政策。';
 const replies=[{decisions:[checkout]},{formula:{output:'pay',expression:'max(0,price*0.8-10)'}},{formula:{output:'pay',expression:'max(1,price*0.8-10)'}}];
 const env={openDecisions:true,projectId:'trial',modelClient:{chat:async()=>({content:JSON.stringify(replies.shift())})}};
 const {clarification:card}=await changeSurface(w.dir,{mode:'preview',working,text},env);
 const select=answer=>changeSurface(w.dir,{mode:'preview',working,text,reply:{requestId:card.requestId,questionnaireHash:card.questionnaireHash,expectedRevision:0,answers:[{questionId:card.questions[0].id,text:answer}]}},env);
 const discarded=await select(checkout.options[0]),accepted=await select('最低一元。原价 10 元 → 实付 1 元。');
 assert.notEqual(discarded.receipt.candidateId,accepted.receipt.candidateId);
 await changeSurface(w.dir,{mode:'adopt',working,text,receipt:accepted.receipt,requestId:'test.'+randomUUID()},env);
 assert.equal(sheetValues(w.state().plan,{price:10000}).text.pay,'1.00');
});
test('catalogue expansions resolve a second route once, without asking the user implementation questions',async()=>{
 const c=create({expand:true},{tool:{kind:'register',ask:[]}},{tool:{kind:'register',title:'记录',item:'设备',roles:['记录员'],create:['记录员'],edit:[],move:[],layout:'list',stages:['在用','停用'],fields:[{key:'device',label:'设备名',type:'text'}]}});
 const r=await c.prepare('登记设备。');assert.equal(c.calls.length,3);assert.ok(r.receipt?.draftHash);
});
test('an explicit example may use different input and output units, or describe the old rule',()=>{
 const plan={kind:'worksheet',inputs:[{key:'hours',label:'租用时长（小时）',unit:'小时',min:0}],outputs:[{key:'rent',label:'租金',unit:'元',digits:2,formula:'hours*8'}]};
 const r=checkStatedAmounts(plan,'原来是租用时长 2 小时 → 租金 10 元。改为：租用时长 2 小时 → 租金 16 元。','feedback');assert.deepEqual(r.map(c=>c.status),['passed']);
 assert.equal(checkStatedAmounts(plan,'租用时长 2 小时 → 租金 10 元。','source.user.1')[0].status,'failed');
});
async function adoptWorksheet(w,text,formula){
 const {revision,hash}=readPrototypeTrial(w.dir).working,working={revision,hash};
 const env={projectId:'trial',openDecisions:true,modelClient:{chat:async()=>({content:JSON.stringify({formula})})}};
 const before=w.state();const preview=await changeSurface(w.dir,{mode:'preview',working,text},env);assert.deepEqual(w.state().rows,before.rows);
 await changeSurface(w.dir,{mode:'adopt',working,text,receipt:preview.receipt,requestId:'test.'+randomUUID()},env);
 w.refresh();return preview.impact;
}
test('a future-only revision leaves the saved result on its original edition',async t=>{
 const w=await exercise(t,{title:'试算',...branchPlan},worksheetDraft);w.role('role.owner');
 const save=id=>w.run('run',{id,name:id,price:10000});save('A');
 const impact=await adoptWorksheet(w,'新记录才按五折算，旧结果不变。',{output:'pay',expression:'price*0.5',futureOnly:true});
 assert.equal(impact.changed,0);save('B');await adoptWorksheet(w,'新记录改为六折，旧结果不变。',{output:'pay',expression:'price*0.6',futureOnly:true});save('C');
 const {plan,rows}=w.state();assert.deepEqual(rows.map(r=>sheetValues(plan,r).text.pay),['8.00','5.00','6.00']);
});
test('a newly required condition keeps old quotes pending until the missing fact is supplied',async t=>{
 const design={kind:'worksheet',title:'订单总价',inputs:['created','effective','fulfilled','agreed','current'].map(key=>({key,label:key,min:0})),outputs:[{key:'total',label:'总价',digits:2,formula:'if(created<effective,agreed,current)'}]};
 const w=await exercise(t,design,worksheetDraft);w.role('role.owner');
 const order={id:'one',name:'旧单',created:1000,fulfilled:2000,effective:2000,agreed:80000,current:90000};w.run('run',order);
 const impact=await adoptWorksheet(w,'改成只有付定金的旧单按旧价，否则按新价。',{output:'total',expression:'if(created<effective,if(paid==1,agreed,current),current)',addFlag:{key:'paid',label:'已付定金'}});
 assert.equal(impact.pending,1);assert.equal(w.state().rows[0].paid,-1000);
 const prices=()=>w.state().rows.map(r=>sheetValues(w.state().plan,r).text.total);assert.deepEqual(prices(),['80.00']);
 w.run('edit',{...order,paid:-1000},false);w.run('edit',{...order,paid:0});w.run('run',{...order,id:'two',paid:1000});w.run('run',{...order,id:'three',created:2000,paid:1000});
 assert.deepEqual(prices(),['90.00','80.00','90.00']);
});
test('labelled amounts with a comma or a field colon still challenge the chosen result',()=>{
 for(const example of ['不足就不减：原价 8 元，实付 6.4 元','原价：8 元 → 实付：6.40 元']){
   assert.equal(checkStatedAmounts(branchPlan,example,'source.user.1')[0]?.status,'passed');
   assert.equal(checkStatedAmounts(branchPlan,example.replace('6.4','0.0'),'source.user.1')[0]?.status,'failed');
 }
 assert.deepEqual(checkStatedAmounts(branchPlan,'先打八折，再减 10 元。','source.user.1'),[]);
});
test('an explicit reservation rule must not be lost to a map or plain list, even on catalogue expansion',async()=>{
 const text='同一个会议室按半小时预约，每场必须空出10分钟。';
 const plain={collection:{title:'房间排期',record:'预约',fields:[{label:'房间',kind:'text',required:true}],states:[],edit:false,remove:false}};
 for(const messages of [[plain],[{expand:true},plain]])assert.ok((await create(...messages).prepare(text)).fallback);
});
test('explicit intent cannot be weakened to a shared draft or a guessed reopen cap',async()=>{
 const tool={kind:'sharedDraft',title:'协作',item:'稿件',writer:'作者',people:2,confirm:true,sharing:'submit',teamEdit:false};
 assert.ok((await create({tool}).prepare('我和搭档改文案，未提交前只有自己能看到。提交后由对方确认。')).receipt?.draftHash);
 for(const s of ['我们两人分段写，别人随时能看到正在写的字。','我和搭档要上传 PDF 文件，提交后由对方确认。','主办方能随时看全部，包括没交的稿件。'])assert.ok((await create({tool}).prepare(s)).fallback);
 const seq={kind:'sequenceFlow',title:'维修',item:'工单',states:['已接','已到','完成'],reopen:1,reason:false};
 for(const s of ['已接→已到→完成，完成后允许重开，不限次数。','已接→已到→完成，可重开两次。','已接→已到→完成，只能按顺序走，不能跳步。'])assert.ok((await create({tool:seq}).prepare(s)).fallback);
 assert.ok((await create({tool:seq}).prepare('已接→已到→完成，允许重开一次。')).receipt?.draftHash);
});
