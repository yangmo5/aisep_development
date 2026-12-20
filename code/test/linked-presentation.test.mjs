import test from 'node:test';
import assert from 'node:assert/strict';
import * as views from '../agent-v1/ui/studio/linked-surface.js';
const text=(id,name)=>({id,name,type:'text'});
const event=[text('name','活动名称'),text('date','活动时间'),text('place','地点')];
const classify=(columns,other={})=>views.linkedPresentation({columns,primary:columns[0],...other});
test('structural surfaces use visible fields and honor explicit appearance',()=>{
 assert.equal(classify(event).kind,'schedule');
 assert.equal(classify([text('a','Session'),text('b','Start time')]).kind,'schedule');
 assert.equal(classify([text('a','正文')]).kind,'conversation');
 assert.equal(classify([text('a','Title'),text('b','Body')]).kind,'conversation');
 assert.equal(classify([text('a','候选项')],{counted:true}).kind,'tally');
 assert.equal(classify([text('a','Title')],{capacity:true}).kind,'capacity');
 assert.equal(classify(event,{design:{accent:'indigo'}}).accent,'indigo');
 assert.equal(classify([text('a','订单编号'),text('b','活动时间备注')]).kind,'records');
 assert.equal(classify([]).kind,'records');
});
test('date labels preserve what was typed and do not infer the year, weekday or timezone',()=>{
 for(const [input,month,day] of [['12 月 23 日 14:00',12,23],['2028-02-29T08:30',2,29],['2026年1月8日',1,8]]){
  assert.deepEqual(views.dateBadge(input),{month,day});
 }
 for(const v of ['2025-02-29','2026-01-48','04/03/2026','次周一','2/3','2026-06-30 through 2026-07-02',null,'2026-04-31'])assert.equal(views.dateBadge(v),null);
});
test('first-use draft prefills only recognized blank business fields, never keys, contact or credentials',()=>{
 const fields=[text('id','编号'),text('m','活动名称'),text('t','活动时间'),text('p','活动地点'),text('mail','Email'),text('token','密码'),{...text('k','名称'),managed:true},text('z','姓名')];
 const input={m:'我自己的活动',p:'',custom:'keep'};
 const draft=views.exampleInput(fields,input,{locale:'zh-CN',today:new Date(2026,11,31,10)});
 assert.deepEqual(draft,{...input,t:'1 月 1 日 14:00',p:'北门广场'});assert.equal(input.p,'');
 const english=views.exampleInput([text('msg','Content')],{},{locale:'en'});
 assert.match(english.msg,/[a-z]{3}/i);assert.doesNotMatch(english.msg,/\p{Script=Han}/u);
});
test('first use has a natural action, with no guessed measure word or plural',()=>{
 const intro=(name,kind='records',locale='zh-CN',canAdd=true)=>views.firstHeading({kind,name,canAdd,locale});
 assert.equal(intro('课程'),'添加一门课程');
 assert.equal(intro('评选轮次','tally'),'发起一轮评选');
 assert.equal(intro('活动','schedule'),'安排一场活动');
 assert.equal(intro('预约时间','schedule'),'从这里开始');
 assert.equal(intro('留言','conversation'),'开始一段对话');
 assert.doesNotMatch(intro('Activities','schedule','en'),/first Activities/);
 assert.doesNotMatch(intro('审批','records','zh-CN',false),/开始|添加|发布|创建/);
});
test('invalid times do not create a date badge and headings alone cannot fill unrelated data',()=>{
 for(const x of ['2027-01-01T25:00','1月2日 15:60','2027-01-01 09:00:88'])assert.equal(views.dateBadge(x),null);
 const row=views.exampleInput([text('title','标题'),text('body','内容')],{},{locale:'zh-CN'});
 assert.ok(!row.title||!row.body||row.body.includes('漫步')===row.title.includes('漫步'));
});
