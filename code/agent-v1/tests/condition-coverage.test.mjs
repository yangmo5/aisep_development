import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {createTempDir,removeTempDir} from './helpers.mjs';
import {compileComposableRules} from '../server/core/composable-draft.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {createSpaceRecord,spaceDir} from '../server/requirements/space/space-store.mjs';
import {outcomeClaims,expectedOutcomes} from '../server/requirements/space/hci/outcome-claims.mjs';
import {prototypeReadiness,readPrototypeTrial} from '../server/requirements/space/hci/prototype-trials.mjs';
import {projectUnderstanding} from '../ui/studio/trial-guide.js';

const request='花圃的订单按待配→备好→交付的顺序走，交付时按实际份数收费，每份3元。份数是正整数。';
const source=(text,kind='user_stated')=>({id:'source.'+kind,kind,text});
const facts=(text,...rest)=>outcomeClaims([source(request+text),...rest]);
const gaps=cs=>cs.filter(c=>c.kind==='unverifiedClause').map(c=>c.quote);
function mount(t,policy,{min=1,max=5,repeat=false,price=3}={}){
 const text=request+policy;
 const ref=[{key:'ref',type:'text',label:'订单',ref:'jobs'}];
 const spec={title:'苗圃',summary:'配货并交付',tables:[{key:'jobs',label:'配货单',fields:[
  {key:'item',type:'text',label:'品名'},{key:'qty',type:'integer',label:'实际份数',default:0},
  {key:'fee',type:'integer',label:'金额',default:0},{key:'stage',type:'text',label:'状态',default:'待配'}]}],actions:[
  {key:'order',label:'下单',inputs:[{key:'item',type:'text',label:'品名'}],effects:[{op:'insert',table:'jobs',values:{item:'item'}}]},
  {key:'prepare',label:'备好',inputs:ref,effects:[{op:'update',table:'jobs',where:'id == ref',set:{stage:"'备好'"}}]},
  {key:'send',label:'交付',inputs:[...ref,{key:'qty',type:'integer',label:'实际份数'}],checks:[
   {when:`find(jobs, j => j.id == ref).stage ${repeat?"!= '待配'":"== '备好'"}`,message:'未备好'},
   {when:`qty >= ${min} && qty <= ${max}`,message:'份数不符'}],
   effects:[{op:'update',table:'jobs',where:'id == ref',set:{stage:"'交付'",qty:'qty',fee:`qty * ${price}`}}]}],
  examples:[{name:'一次交付',steps:[{action:'order',input:{id:'a',item:'香草'},expect:'allowed'},
   {action:'prepare',input:{ref:'a'},expect:'allowed'},{action:'send',input:{ref:'a',qty:5},expect:'allowed'}]}]};
 const {draft}=compileComposableRules(text,spec),{space,diagnostics}=compileDraft(draft);assert.deepEqual(diagnostics,[]);
 const dir=createTempDir('unit-conditions-');t.after(()=>removeTempDir(dir));createSpaceRecord(dir,space);
 const read=()=>readPrototypeTrial(dir,{},{readOnlyChecks:true});const before=read();prototypeReadiness(dir);
 const trial=read();assert.equal(trial.flowCheck.status,'passed');assert.equal(trial.worldHash,before.worldHash);assert.equal(trial.revision,0);
 const check=path=>trial.businessCheck.checks.find(c=>c.path===path);
 const ui=locale=>projectUnderstanding(trial,trial.working,{locale});
 return {read,trial,check,ui,dir};
}

test('pricing, edges and repeat are independently witnessed, not just sample success',t=>{
 const input='每单至少4份，最多5份且同一笔订单不能重复交付。';
 for(const [options,bad,where] of [[{min:4},null],[{min:4,max:6},'quantityRange','above'],[{},'quantityRange','below'],
   [{min:4,repeat:true},'singleCompletion','repeat'],[{min:4,price:4},'unitRate','first']]){
   const {trial,check,ui}=mount(t,input,options);const result=trial.businessCheck;
   assert.equal(result.status,bad?'failed':'passed',JSON.stringify(result));
   for(const key of ['unitRate','quantityRange','singleCompletion'])assert.equal(check(key)?.status,key===bad?'failed':'passed',key);
   if(bad)assert.equal(check(bad).at,where);
   if(!bad){
    assert.deepEqual(check('unitRate').condition.samples,[4,5]);assert.equal(check('unitRate').probes.second,15);
    assert.deepEqual(check('quantityRange').probes,{below:'denied',above:'denied',first:'allowed',second:'allowed'});
    assert.equal(check('singleCompletion').probes.another,'allowed');
    assert.match(JSON.stringify(ui('zh-CN')),/4 份收 12 元.*5 份收 15 元/);
    assert.match(JSON.stringify(ui('en')),/4 units: ¥12.*5 units: ¥15/);
   }else if(where==='above')assert.match(JSON.stringify(ui('zh-CN')),/6 份.*放行/);
   else if(where==='first')assert.match(JSON.stringify(ui('en')),/4 units: expected ¥12, got ¥16/);
 }
});

test('singleton domains do not invent a second allowed quantity; empty domains are not testable',t=>{
 const {trial,check,ui}=mount(t,'每单至少5份，最多5份。',{min:5});assert.equal(trial.businessCheck.status,'passed');
 assert.deepEqual(check('unitRate').condition.samples,[5]);assert.equal(check('unitRate').probes.second,undefined);
 assert.doesNotMatch(JSON.stringify(ui('zh-CN')),/undefined|7 份/);
 const empty=mount(t,'每单至少6份，最多5份。');assert.equal(empty.trial.businessCheck.status,'unmeasured');
 assert.ok(empty.trial.businessCheck.checks.every(c=>!c.probes));
});

test('remaining conditions have exact source offsets; one line in both locales, no silent approval',t=>{
 const policy='每单最多5份且交付前必须由另一人复核。🪴 退货后不能再改价。';
 const {trial,ui}=mount(t,policy);assert.equal(trial.businessCheck.status,'unmeasured');
 const cs=facts(policy);assert.deepEqual(gaps(cs),['交付前必须由另一人复核','🪴 退货后不能再改价']);
 for(const c of cs)assert.equal((request+policy).slice(c.start,c.end),c.quote);
 for(const locale of ['zh-CN','en']){const {rows,more}=ui(locale);const partial=rows.filter(r=>r.checkStatus==='unmeasured');
  assert.equal(partial.length,1);assert.match(partial[0].text,/交付前必须由另一人复核/);assert.match(more.join(' '),/退货后不能再改价/);}
 assert.ok(trial.businessCheck.checks.some(c=>c.status==='passed'));
 const broken=mount(t,policy,{max:6});assert.equal(broken.trial.businessCheck.status,'failed');assert.match(JSON.stringify(broken.ui('zh-CN')),/暂未核实/);
});

test('a later single limit replaces its own side, never intersects old and new or treats an exception as universal',()=>{
 const change=text=>facts('每单最多5份。',source(text,'feedback'));
 for(const text of ['改到8份。','上限改为8份。','每单最多8份。']){
  const c=change(text);const q=c.find(x=>x.kind==='quantityRange');assert.equal(q?.condition.max,8,text);
  assert.ok(!q.uncertain);assert.equal(q.sourceId,'source.feedback');assert.deepEqual(gaps(c),[]);
 }
 for(const text of ['VIP不限份数。','VIP最多8份。','小组每天最多8份。','取消份数限制。','超过5份每份1元。']){
   const c=change(text);assert.ok(c.some(x=>x.uncertain),text);assert.ok(!c.some(x=>x.kind==='quantityRange'&&!x.uncertain&&x.condition.max===8));
 }
 const wide=facts('每单至少4份，最多5份。',source('上限改为8份。','feedback'));
 assert.deepEqual(wide.find(c=>c.kind==='unitRate').condition.samples,[4,8]);
 assert.ok(facts('每人每天最多5份。').some(c=>c.kind==='unverifiedClause'));assert.ok(!facts('每单最多5箱。').some(c=>c.kind==='quantityRange'));
});

test('a clause the system cannot execute survives even without any recognized check; suggestions are not facts',()=>{
 const c=outcomeClaims([source('每人每周最多两次，不得连续两晚。Only leads may approve. All refunds must be logged.'),
  {...source('不得发货。'),role:'assistant'},{...source('必须拒绝。'),confirmed:false},source('建议每笔都要复核。是否需要签字？','user_answer')]);
 assert.deepEqual(gaps(c),['每人每周最多两次','不得连续两晚','Only leads may approve','All refunds must be logged']);
 assert.deepEqual(gaps(facts('店员操作，方便管理。')),[]);
 const d=outcomeClaims([source('入库当天算第1天，满7天才能出库，不能提前出库，出库后必须提醒，不能提前开票。')]);
 assert.deepEqual(gaps(d),['出库后必须提醒','不能提前开票']);
});

test('read-only loading requires all boundary evidence and cannot turn a residual clause green',t=>{
 const {dir,read,trial}=mount(t,'每单最多5份。交付后必须签收。');
 const folder=join(spaceDir(dir),'business-checks'),path=join(folder,readdirSync(folder)[0]);const json=readFileSync(path,'utf8');
 for(const change of [r=>{delete r.checks.find(c=>c.path==='quantityRange').probes.above;},
  r=>{r.checks=r.checks.filter(c=>c.path!=='unverifiedClause');r.cases=r.checks.map(c=>c.caseId);r.status='passed';},
  r=>{const c=r.checks.find(c=>c.path==='unverifiedClause');Object.assign(c,{bound:true,operationId:'pretend',status:'passed',probes:{}});r.status='passed';}]){
   const fake=JSON.parse(json);change(fake);writeFileSync(path,JSON.stringify(fake));const loaded=read();
   assert.equal(loaded.businessCheck.status,'unmeasured');assert.ok(loaded.businessCheck.checks.every(c=>c.status==='unmeasured'));
   assert.equal(readFileSync(path,'utf8'),JSON.stringify(fake));
 }
 writeFileSync(path,json);assert.deepEqual(read().businessCheck,trial.businessCheck);
 for(const c of trial.businessCheck.checks.filter(c=>c.status==='passed'))assert.deepEqual(c.probes,expectedOutcomes(c.path,c.condition));
});

test('a rejected legal boundary is one range failure, not a wrong price or a repeat-policy verdict',t=>{
 const {check,trial,ui}=mount(t,'每单最少4份，不能超过8份，同一笔订单不能重复交付。',{min:4});
 assert.equal(trial.businessCheck.status,'failed');assert.equal(check('quantityRange')?.at,'second');
 assert.equal(check('unitRate').status,'unmeasured');assert.equal(check('singleCompletion').status,'unmeasured');
 assert.equal(ui('zh-CN').rows.filter(c=>c.checkStatus==='failed').length,1);
});

test('a condition is scoped even when a comma or conjunction separates it from the number',()=>{
 for(const clause of ['如果客户是会员，每单最多8份','每人每天，最多8份','会员专享，每单最多8份','VIP每单最多8份','每单最多8份，特批除外']){
  const rows=facts(clause+'。');assert.ok(rows.some(x=>x.uncertain),clause);
  assert.ok(!rows.some(x=>x.kind==='quantityRange'&&!x.uncertain),clause);
 }
 for(const clause of ['主管同意后方可交付','交付后给客户发短信','已交付的不再修改','只对本人有效','历史记录保留30天','每单上限5份但交付前必须签名']){
  const rows=facts(clause+'。');assert.ok(gaps(rows).length,clause);
 }
 for(const clause of ['例如，每单最多5份。','建议至少4份，最多5份。','每单至少4份，最多5份吗？']){
  assert.ok(!facts(clause).some(c=>c.kind==='quantityRange'),clause);
 }
 const change=edit=>facts('每单至少4份，最多5份。',source(edit,'feedback'));
 const alt=change('超5份每份1元。');assert.ok(alt.some(x=>x.uncertain));
 assert.ok(!alt.some(x=>x.kind==='unitRate'&&!x.uncertain&&x.condition.rate===1));
 for(const edit of ['把上限改为8份。','改成最多8份。','每单上限从5份改为8份。']){
  const cs=change(edit);assert.deepEqual(cs.find(c=>c.kind==='unitRate').condition.samples,[4,8]);
  const q=cs.find(c=>c.kind==='quantityRange');assert.ok(!q.uncertain);assert.deepEqual(q.spans.map(s=>s.sourceId),['source.user_stated','source.feedback']);
 }
 assert.ok(change('之前的限制都不算了。').every(c=>c.uncertain));
});

test('a standalone quantity limit also checks the range without requiring money or lifecycle fields',t=>{
 const text='给仓库做个装箱登记，填写件数，每笔至少4件，最多5件。';
 for(const max of [5,6]){
  const spec={title:'装箱',summary:'登记件数',tables:[{key:'boxes',label:'装箱记录',fields:[{key:'count',label:'件数',type:'integer'}]}],actions:[
   {key:'pack',label:'装箱',inputs:[{key:'count',label:'件数',type:'integer'}],checks:[{when:`count >= 4 && count <= ${max}`,message:'超出范围'}],effects:[{op:'insert',table:'boxes',values:{count:'count'}}]}],
   examples:[{name:'装箱',steps:[{action:'pack',input:{id:'s1',count:5},expect:'allowed'}]}]};
  const {space}=compileDraft(compileComposableRules(text,spec).draft);const dir=createTempDir('packing-range-');t.after(()=>removeTempDir(dir));createSpaceRecord(dir,space);
  const trial=readPrototypeTrial(dir);assert.equal(trial.flowCheck.status,'passed');assert.equal(trial.businessCheck?.status,max===5?'passed':'failed',JSON.stringify(trial.businessCheck));
  assert.equal(trial.businessCheck.checks[0].path,'quantityRange');
 }
});

test('review cases: keep scoped sentences intact; do not claim an unrelated condition or use uncertain numbers',()=>{
 for(const text of ['如果是新客，先核验身份，最多5份。','如果是加急单，同一笔订单不能重复交付。','每单最多5份，VIP除外。','份数是正整数且为偶数。','每单不得少于10份且必须是3的倍数。','每份3元，最低消费10元。']){
  const cs=facts(text);assert.ok(gaps(cs).length,text);assert.ok(!cs.some(c=>['quantityRange','singleCompletion'].includes(c.kind)&&!c.uncertain&&c.condition.max===5),text);
  if(/偶数|倍数|最低消费/u.test(text))assert.ok(cs.find(c=>c.kind==='unitRate').uncertain,text);
 }
 for(const text of ['同一用户不能同时预约两个时段','退款需主管同意','未结清不能释放押金','Quantity must be positive and even','Max 5 pages per order','Refunds require manager approval','如果逾期未取，自动作废'])assert.ok(gaps(facts(text+'。')).includes(text),text);
 const locked=facts('同一笔订单不能重复交付。',source('交付后可以打印小票。','feedback'));assert.ok(locked.some(c=>c.kind==='singleCompletion'&&!c.uncertain));
 const conflict=facts('每单最多5份，每单最多10份。');assert.equal(conflict.find(x=>x.kind==='quantityRange')?.condition.conflict,true);
 const invalid=outcomeClaims([source('寄存当天算第1天，满7天才可以标为逾期，满30天才可以销毁。')]);assert.ok(gaps(invalid).some(c=>c.includes('销毁')));
 assert.ok(gaps(outcomeClaims([source('寄存当天算第1天，满7天才可以由店长标为逾期。')])).length);
});

test('all gates use asserted fragments, never questions, recommendations or aggregate guards',()=>{
 const cs=text=>outcomeClaims([source(text)]);
 for(const text of ['建议至少5件才能发货。','要不要满7天才能结算？','建议预约，按实际使用时长离场结算，每半小时20元，不足半小时按半小时算。'])assert.deepEqual(cs(text),[],text);
 const agg=cs('每人累计满5件才能兑换。');assert.ok(agg.every(c=>c.uncertain));assert.deepEqual(gaps(agg),['每人累计满5件才能兑换']);
 for(const text of ['每单最多10件，但大客户可以20件','每单最多10件，除了加急单','每件10元，但大客户8元','每单最多5件，不过有人可以多领']){
  const rows=cs(text+'。');assert.ok(rows.every(c=>c.uncertain),text);assert.deepEqual(gaps(rows),[text]);
 }
 const direct=cs('登记打包件数，至少5件才能发货。建议至少8件才能发货。');assert.equal(direct.length,1);assert.equal(direct[0].condition.limit,5);assert.ok(!direct[0].uncertain);
 const later=outcomeClaims([source('首日算第1天，满5天才能结算。'),source('要不要改成7天？','feedback')]);assert.equal(later.length,1);assert.equal(later[0].condition.days,5);assert.ok(!later[0].uncertain);
});

test('a preparatory action mentioning the final state is not itself the final action',t=>{
 const text='按待办→备好→交付的顺序办理，每件10元，每单至少2件。';
 const ref={key:'ref',label:'订单',type:'text',ref:'jobs'};
 const spec={title:'发货',summary:'备好货物再交付',tables:[{key:'jobs',label:'订单',fields:[
  {key:'qty',label:'件数',type:'integer',default:0},{key:'fee',label:'金额',type:'integer',default:0},{key:'stage',label:'状态',type:'text',default:'待办'}]}],actions:[
  {key:'newOrder',label:'开单',inputs:[],effects:[{op:'insert',table:'jobs',values:{stage:"'待办'"}}]},
  {key:'ready',label:'备好待交付',inputs:[ref,{key:'n',type:'integer',label:'件数'}],effects:[{op:'update',table:'jobs',where:'id == ref',set:{stage:"'备好'",qty:'n',fee:'n * 10'}}]},
  {key:'finish',label:'交付',inputs:[ref],effects:[{op:'update',table:'jobs',where:'id == ref',set:{stage:"'交付'"}}]}],
  examples:[{name:'正常办理',steps:[{action:'newOrder',input:{id:'a'},expect:'allowed'},{action:'ready',input:{ref:'a',n:3},expect:'allowed'},{action:'finish',input:{ref:'a'},expect:'allowed'}]}]};
 const {space,diagnostics}=compileDraft(compileComposableRules(text,spec).draft);assert.deepEqual(diagnostics,[]);
 const dir=createTempDir('stage-ambiguity-');t.after(()=>removeTempDir(dir));createSpaceRecord(dir,space);
 const trial=readPrototypeTrial(dir);assert.equal(trial.flowCheck.status,'passed');
 assert.deepEqual(trial.businessCheck.checks.map(c=>[c.path,c.reason]),[['unitRate','binding'],['quantityRange','binding']]);
 assert.equal(trial.businessCheck.status,'unmeasured');
});

test('later words do not erase a different threshold; suggested prices and policies are not decisions',()=>{
 const messages=[source('至少5件才能发货。'),source('满3件才能换货。','user_answer')];
 const both=outcomeClaims(messages);assert.ok(both.some(c=>c.uncertain));
 for(const s of messages)assert.ok(both.some(c=>c.sourceId===s.id&&s.text.slice(c.start,c.end)===c.quote));
 const revised=outcomeClaims([messages[0],source('至少8件才能发货。','feedback')]);
 assert.equal(revised.length,1);assert.equal(revised[0].condition.limit,8);assert.ok(!revised[0].uncertain);
 const booking=source('预约，间隔15分钟清扫，按实际使用时长离场结账，每半小时20元，不足半小时按半小时算。提前离开先保留到原预约结束。');
 const current=outcomeClaims([booking]);assert.equal(current.find(c=>c.kind==='releaseWindow').condition.policy,'keep');
 assert.equal(current.find(c=>c.kind==='timeCharge').condition.rate,20);
 const speculative=source('要不要改成每半小时50元？建议提前离开就释放。','feedback');
 assert.deepEqual(outcomeClaims([booking,speculative]),current);
});
