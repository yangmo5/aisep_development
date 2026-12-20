import test from 'node:test';import assert from 'node:assert/strict';import {exercise} from './interaction-exercise.mjs';
import {rosterDraft} from '../server/core/roster-draft.mjs';
const p={kind:'roster',mode:'duty',title:'展览值班',owner:'馆长',member:'馆员',item:'值班事项',periods:['早场','午场','晚场'],transfer:true,conflicts:true,limit:20};
test('exclusive work can be offered to an occupied colleague. Acceptance preserves ownership and logs why it failed',async t=>{
 const {role,run,state,revise}=await exercise(t,p,rosterDraft);const create=id=>run('create',{id,day:20204,period:'早场',name:'展馆'+id});create('A');create('B');
 const action=(op,id,extra={},allow=true)=>run(op,{id,event:crypto.randomUUID(),...extra},allow);
 role('role.member',1);run('enroll',{name:'夏'});action('take','A');action('take','B',{},false);
 role('role.member',2);run('enroll',{name:'雨'});action('take','A',{},false);action('take','B');
 const [a,b]=state().members;role('role.member',1);action('offer','A',{target:a.id},false);action('offer','A',{target:b.id});
 role('role.member',2);action('accept','A',{},false);action('conflict','A');assert.equal(state().rows[0].holder,a.id);assert.equal(state().history.at(-1).op,'conflict');
 await revise('管理员可以登记缺席，要求原因并重新开放。',{absence:true});action('absent','A',{note:'缺席'},false);
 role('role.owner');action('absent','A',{note:' '},false);action('absent','A',{note:'临时调班'});assert.equal(state().rows[0].holder,'');
 role('role.member',3);run('enroll',{name:'云'});action('take','A');action('submit','A',{note:'完成检查'});role('role.owner');action('approve','A');action('absent','A',{note:'关闭后'},false);
 assert.equal(state().rows[0].status,'done');assert.equal(state().rows[1].holder,b.id);assert.equal(state().history.filter(h=>h.op==='take').length,3);
});
test('different policy permits multiple assignments. Transfers require the recipient, not another user with the same name',async t=>{
 const {role,run,state}=await exercise(t,{...p,conflicts:false},rosterDraft);for(const id of ['A','B'])run('create',{id,day:21100,period:'晚场',name:'清场'});
 const act=(op,id,more={},ok=true)=>run(op,{id,event:crypto.randomUUID(),...more},ok);
 role('role.member',2);run('enroll',{name:'周'});role('role.member',1);run('enroll',{name:'周'});act('take','A');act('take','B');
 act('offer','B',{target:state().members[0].id});act('accept','B',{},false);role('role.member',2);act('accept','B');act('submit','B',{note:'X'.repeat(21)},false);act('submit','B',{note:'X'});role('role.owner');act('return','B',{note:'补充'});assert.equal(state().rows[1].status,'taken');
});
