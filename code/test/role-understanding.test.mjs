import test from 'node:test';
import assert from 'node:assert/strict';
import * as guide from '../agent-v1/ui/studio/trial-guide.js';
import {createTranslator} from '../agent-v1/ui/shared/i18n.js';
const working={revision:2,hash:'working'};
const zh=createTranslator(null,'zh-CN');
const sample={working,mode:'role',roleId:null,roles:[{id:'a',name:'作者'},{id:'m',name:'管理员'}],commands:[{id:'write',name:'发布主题',allowedRoles:['a']},{id:'hide',name:'隐藏主题',allowedRoles:['m']}],queries:[{id:'read',name:'主题',allowedRoles:[]},{id:'audit',name:'操作记录',allowedRoles:['m']}],history:[{label:'旧说明'}],inputs:{secret:'不应出现'}};
function project(data,version=working,t=zh){assert.equal(typeof guide.projectUnderstanding,'function','Studio needs a projection of the current trial');return guide.projectUnderstanding(data,version,t);}
test('project understanding follows actual role visibility and never incorporates trial values or another version',()=>{
 const {rows}=project(sample);assert.deepEqual(rows.map(r=>r.label),['游客','作者','管理员']);
 assert.match(rows[0].text,/主题/);assert.doesNotMatch(rows[0].text,/发布|隐藏|操作记录/);assert.match(rows[1].text,/发布主题/);assert.doesNotMatch(rows[1].text,/隐藏|操作记录/);assert.match(rows[2].text,/隐藏主题/);
 assert.doesNotMatch(JSON.stringify(project(sample)),/不应出现|旧说明/);
 for(const w of [{revision:3,hash:'working'},{revision:2,hash:'other'},null])assert.equal(project(sample,w),null);
 const preview=structuredClone(sample);preview.commands[0].allowedRoles=['m'];assert.doesNotMatch(project(preview).rows.find(x=>x.label==='作者').text,/发布/);
});
test('hand-off follows the actual actor at each operation and preserves state order',()=>{
 const data={...sample,surface:{plan:{kind:'flow',roles:[{name:'申请人'},{name:'库管'}],layout:'queue',subject:'领用单',submit:'申请领用',start:'待核对',steps:[{by:'receiver',action:'核对',state:'备货中'},{by:'sender',action:'签收',state:'已领取'}],fields:[],uniqueOn:[]}}};
 assert.deepEqual(project(data).rows.slice(0,3).map(r=>[r.label,r.text]),[['申请人','申请领用 → 待核对'],['库管','核对 → 备货中'],['申请人','签收 → 已领取']]);
});
test('personal activity reads the active amounts, not the previous chat or default values',()=>{
 const data={...sample,activity:{measure:{label:{zh:'饮水量',en:'Water'},unit:{zh:'毫升',en:'ml'},aggregate:'daily-sum',goal:1530,quick:180,days:7},reminder:{minutes:45,trigger:'interval',effect:'in-page'}}};
 const result=JSON.stringify(project(data).rows);for(const word of ['180','1530','45','毫升'])assert.ok(result.includes(word));assert.doesNotMatch(result,/管理员/);
 data.activity.measure.goal=1960;const en=JSON.stringify(project(data,working,createTranslator(null,'en')).rows);assert.match(en,/1960/);assert.doesNotMatch(en,/1530|毫升/);
});
test('translations use the same label in the role row and action, no change to the command',()=>{
 const t=createTranslator({schema:'aisep-dsl-display-translations/1',locale:'zh-CN',entries:[{text:'Record a trip',translation:'登记行程'}]},'zh-CN');
 const copy=structuredClone(sample);copy.commands[0].name='Record a trip';assert.match(project(copy,working,t).rows[1].text,/登记行程/);assert.equal(copy.commands[0].name,'Record a trip');
});
test('project understanding contains only business content, even with explicit engineering preferences',()=>{
 for(const t of [zh,createTranslator(null,'en')]){
  const summary=project(sample,working,t);
  assert.ok(summary.rows.some(row=>row.text.includes('发布主题')));
  assert.ok(!Object.hasOwn(summary,'tech'));
  assert.deepEqual(guide.projectUnderstanding(sample,working,t,{stack:'Python · Flask · SQLite'}),summary);
  assert.doesNotMatch(JSON.stringify(summary),/技术建议|技术选型|Suggested stack|Node\.js|SQLite|Flask/);
 }
});
test('handoffs and related author restrictions are driven by the selected operation',()=>{
 const data={...sample,businessRules:[{kind:'handoff',id:'a',actionId:'hide',label:'开始处理',requirements:[{id:'verified',name:'已核对',role:'经办人'},{id:'ready',name:'资源充足'}]},{kind:'otherAuthor',id:'b',actionId:'write',label:'添加意见'}]};
 const view=JSON.stringify(project(data).rows);assert.match(view,/资源充足/);assert.match(view,/经办人/);assert.match(view,/他人/);
});
test('approval boundary, meter reading and non-additive observations use their own result rules',()=>{
 const approval={roles:['m'],unit:'cent',threshold:100000,approved:'待付款'};
 const data=structuredClone(sample);data.recordBoard={approval};assert.match(JSON.stringify(project(data).rows),/1000.*管理员.*待付款/);
 for(const [aggregate,word] of [['observations','逐笔'],['meter-delta','相邻']]){
  const activity={measure:{aggregate,label:{zh:'读数',en:'Reading'},unit:{zh:'度',en:'units'},days:7}};
  const value=JSON.stringify(project({...sample,activity}).rows);assert.match(value,new RegExp(word));assert.doesNotMatch(value,/按天累计/);
 }
});
test('long lists have an abbreviated role line and expandable full text, no synthetic guest in a personal app',()=>{
 const d={working,commands:Array.from({length:8},(_,i)=>({name:`动作${i}`,allowedRoles:[]})),queries:[],roles:[],mode:'role'};
 const {rows,more}=project(d);assert.equal(rows[0].label,'我');assert.doesNotMatch(rows[0].text,/动作7/);assert.match(more.join(' '),/动作7/);
});
