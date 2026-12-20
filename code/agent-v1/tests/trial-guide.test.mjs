import test from 'node:test';
import assert from 'node:assert/strict';
import {trialGuide} from '../ui/studio/trial-guide.js';
const working={hash:'a'.repeat(64),revision:4};
const layout={kind:'flow',layout:'thread',roles:[{name:'同事',people:['甲','乙','丙','丁']}],fields:[{label:'留言'}],groups:{label:'讨论组',create:'新建小组'},pending:['文件','语音'],excluded:['公开讨论']};
const trial=(plan,status='passed')=>({working,flowCheck:{status,scenarios:[{status,independent:true,steps:[]}]},surface:{plan,rows:[{title:'private business entry'}]}});
test('current prototype scope is separated from observed behavior, pending items and excluded work',()=>{
 const guide=trialGuide(trial(layout),working,'zh-CN');
 assert.deepEqual(guide.pending,['文件','语音']);assert.deepEqual(guide.excluded,['公开讨论']);assert.match(guide.steps.join(' '),/回复/);assert.match(guide.rules.join(' '),/群成员/);
 assert.doesNotMatch(JSON.stringify(guide),/private business entry|通过验收|真人确认/);assert.match(guide.check,/隔离回放/);
 assert.match(trialGuide(trial(layout,'failed'),working,'zh-CN').check,/未通过/);
 assert.equal(trialGuide(trial(layout),{...working,revision:5},'zh-CN'),null);assert.equal(trialGuide(trial(layout),{...working,hash:'x'},'en'),null);
 assert.equal(trialGuide(trial({kind:'roster'}),working,'zh-CN'),null);assert.equal(trialGuide(null,null,'zh-CN'),null);
});
test('handoff rules show the actual composite decision key and distinguish a shared queue from a named recipient',()=>{
 const p={kind:'flow',layout:'board',roles:[{name:'申请人'},{name:'主管'}],address:'team',submit:'提交',subject:'任务',start:'待处理',steps:[{action:'确认',by:'receiver',state:'通过'}],uniqueOn:['日期','场次'],pending:[]};
 const team=trialGuide(trial(p),working,'zh-CN');assert.match(team.rules.join(' '),/日期、场次/);assert.match(team.steps.join(' '),/主管.*确认/);assert.match(team.rules.join(' '),/共同/);
 const named=trialGuide(trial({...p,address:'person'}),working,'en');assert.match(named.rules.join(' '),/assigned/i);
});
test('a computed fields guide shows exact boundaries, current trial settings, latest conditions and no false replay',()=>{
 const fields=[{key:'key',label:'名称'},{key:'day',label:'上次日期'},{key:'n',label:'人数'},{key:'w',label:'单价'}];
 const p={kind:'register',item:'登记',fields,elapsed:{date:'day',days:90,comparison:'gt',label:'很久以前'},calculation:{label:'合计',left:'n',right:'w',op:'multiply'},signals:[{field:'n',comparison:'gte',value:3,label:'满额',adjustable:true}],latest:{date:'day',by:'key'},move:[],stages:['等待','关闭']};
 const state=trial(p);state.surface.limits=[5];state.flowCheck.scenarios=[];
 const guide=trialGuide(state,working,'zh-CN');assert.equal(guide.check,null);const text=guide.rules.join(' ');
 assert.match(text,/人数 × 单价/);assert.match(text,/超过 90 天/);assert.match(text,/人数 ≥ 5/);assert.match(text,/最新/);
});

test('the trial guide names the actual roles for changing a shared record and keeps an unchecked probe distinct',()=>{
 const p={kind:'register',item:'物件',fields:[{key:'name',label:'名称'}],roles:['经办人','记录员'],move:['经办人'],stages:['待办','已完成'],log:{action:'登记',item:'记录',roles:['经办人','记录员'],oncePerDay:true}};
 const data=trial(p);data.flowCheck.scenarios[0].status='unchecked';
 const guide=trialGuide(data,working,'zh-CN');assert.match(guide.check,/未核实/);assert.match(guide.rules.join(' '),/经办人.*状态/);assert.match(guide.rules.join(' '),/记录员/);
 assert.match(guide.rules.join(' '),/每天只能登记一次/);assert.match(trialGuide(data,working,'en').check,/unverified/i);
});

test('a reviewer sees actual form fields, the current role split, calculated output and a separate replay status',()=>{
 const p={kind:'register',item:'设备',roles:['组长','成员'],create:['组长','成员'],edit:['组长','成员'],move:['组长'],stages:['正常','停用'],
  fields:[{key:'name',label:'编号',type:'text'},{key:'started',label:'启用日',type:'date',optional:true,pastOnly:true},{key:'state',label:'使用情况',type:'choice',options:['可用','待查']},{key:'hours',label:'工时',type:'decimal',digits:2,min:0.01}],
  calculation:{label:'总分钟',formula:'hours * 60'},history:true};
 const state=trial(p);state.flowCheck.status='failed';state.flowCheck.scenarios.unshift({status:'failed',steps:[]});
 const guide=trialGuide(state,working,'zh-CN');assert.match(guide.check,/未通过/);assert.equal(guide.fields.length,5);
 assert.match(guide.summary,/设备/);assert.match(guide.fields.find(f=>f.label==='启用日').description,/选填.*今天/);
 assert.match(guide.fields.find(f=>f.label==='使用情况').description,/必填.*可用.*待查/);assert.match(guide.fields.at(-1).description,/自动计算/);
 assert.match(guide.rules.join(' '),/组长、成员.*新增/);assert.match(guide.rules.join(' '),/组长.*调整状态/);
 assert.doesNotMatch(JSON.stringify(guide),/private business entry|真人确认|已批准/);assert.match(trialGuide(state,working,'en').fields[1].description,/Optional/);
});

test('the guide distinguishes a manually supplied number from a journal date and a calculated result',()=>{
 const p={kind:'worksheet',journal:{item:'批次',date:'登记日期',remove:false},inputs:[{key:'w',label:'宽度',unit:'米',min:0.1},{key:'d',label:'已过天数',whole:true,initial:0}],outputs:[{key:'v',label:'剩余时间',formula:'max(7-d,0)',digits:0,unit:'天'}]};
 const data=trial(p);data.flowCheck.scenarios=[{status:'passed',steps:[]}];
 const g=trialGuide(data,working,'zh-CN');assert.ok(g);assert.match(g.fields.find(f=>f.label==='已过天数').description,/手动.*整数.*0/);
 assert.match(g.fields.find(f=>f.label==='剩余时间').description,/自动计算.*天/);
 const plain=trialGuide(trial({...p,journal:undefined,notes:['备注']}),working,'zh-CN');assert.match(plain.fields.find(f=>f.label==='备注').description,/选填/);assert.match(g.rules.join(' '),/登记日期.*不参与.*计算/);
 assert.match(g.rules.join(' '),/剩余时间.*7-已过天数/);assert.match(g.check,/示例.*未独立/);
 assert.doesNotMatch(JSON.stringify(g),/private business entry|undefined/);
 const en=trialGuide(data,working,'en');assert.match(en.rules.join(' '),/登记日期.*not used/);assert.match(en.check,/sample.*independent/i);
 assert.equal(trialGuide(data,{...working,revision:3},'en'),null);
});

test('the guide shows when the design treats an event as a deadline and does not infer an elapsed-time rule',()=>{
 const p={kind:'register',item:'客户',fields:[{key:'name',label:'名称'},{key:'day',label:'上次联系日期',type:'date'}],deadline:{date:'day',days:90},move:[],stages:['待处理','完成']};
 const state=trial(p);state.flowCheck.scenarios=[{status:'passed',steps:[]}];
 const guide=trialGuide(state,working,'zh-CN');assert.ok(guide);assert.match(guide.rules.join(' '),/上次联系日期.*到期日.*提前 90 天/);assert.doesNotMatch(guide.rules.join(' '),/超过 90/);
 assert.match(guide.check,/未独立/);assert.match(trialGuide(state,working,'en').rules.join(' '),/due date/);
 state.flowCheck.status='failed';assert.match(trialGuide(state,working,'zh-CN').check,/未通过/);
});
