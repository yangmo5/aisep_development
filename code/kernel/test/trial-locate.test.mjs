import {test} from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {trialLocator, locateTrialAgent, relatedRules} from '../../agent-v1/ui/studio/kernel-locate.js';

const command = (id,role='owner',target) => ({id,roles:[role],target});
const kernel = {actors:[{id:'a',roles:['owner']},{id:'b',roles:['reader']}],current:{contract:{
  commands:[command('add'),command('edit','owner',{entity:'entry',by:'id'})],
  queries:[{id:'mine',entity:'entry',roles:['owner','reader']},{id:'more',entity:'other',roles:['owner']}]}}};
function host(spec=kernel){
  let actor='a'; const notices=[],sent=[];
  const locator=trialLocator({kernel:spec,actor:()=>actor,send:payload=>sent.push(payload),
    say:text=>notices.push(text),tr:zh=>zh,term:(_,id)=>id});
  return {...locator,notices,sent,as:id=>{actor=id;locator.reset();}};
}
const ref = (id='add',group='commands',role='owner')=>({group,id,role});
test('locating uses only active rules and identity, never a command, reference, role change or query',()=>{
  const l=host();
  l.locate(ref()); l.locate(ref('mine','queries'));
  assert.deepEqual(l.sent,[]);
  l.ready();
  assert.deepEqual(l.sent,[{type:'aisep:locate',seq:2,group:'queries',id:'mine',entity:'entry'}]);
  l.locate(ref('edit'));
  assert.equal(l.sent[1].type,'aisep:locate');
  assert.equal(l.sent[1].id,'edit');
  l.result({seq:2,match:'exact',count:8});
  assert.doesNotMatch(l.notices.at(-1),/8/);
  l.result({seq:3,match:'exact',count:2});
  assert.match(l.notices.at(-1),/2/);
  l.as('b');l.ready();l.locate(ref('edit'));
  assert.match(l.notices.at(-1),/身份/);
  l.locate(ref('more','queries','reader'));l.locate(ref('absent'));l.locate(ref('add','roles'));
  l.result({seq:3,match:'exact',count:9});
  assert.equal(l.sent.length,2);
  assert.doesNotMatch(l.notices.at(-1),/9/);
  const p=host({...kernel,preview:{contract:{commands:[command('new')],queries:[]}}});
  p.ready();p.locate(ref());p.locate(ref('new'));assert.deepEqual(p.sent.map(s=>s.id),['new']);
});

test('selecting a record points back only to related rules for this role and active version',()=>{
  assert.deepEqual(relatedRules(kernel,'a','entry'),['queries.mine','commands.edit']);
  assert.deepEqual(relatedRules(kernel,'b','entry'),['queries.mine']);
  assert.deepEqual(relatedRules(kernel,'b','other'),[]);
  assert.deepEqual(relatedRules({...kernel,preview:{contract:{commands:[],queries:[]}}},'a','entry'),[]);
});

function receiver(){
  const calls=[],replies=[],mock={},parent={postMessage:r=>replies.push({...r})};
  const window={parent,addEventListener:(event,fn)=>{mock[event]=fn;}};
  const field=(key,value,visible=true)=>({dataset:{[key]:value,aisepId:'1'},getClientRects:()=>visible?[1]:[],
    checkVisibility:()=>visible,scrollIntoView:()=>calls.push('scroll'),animate:()=>{calls.push('highlight');return {cancel(){}};}});
  const nodes=[field('aisepEntity','entry'),field('aisepCommand','add'),field('aisepCommand','add'),field('aisepCommand','edit',false)];
  const document={querySelectorAll:()=>nodes};
  runInNewContext(`(${locateTrialAgent})()`,{window,document});
  return {calls,replies,send:(data,source=parent)=>mock.message({source,data:{type:'aisep:locate',seq:4,...data}})};
}
test('non-activating highlights ignore other frames and hidden controls, distinguish a list of rows from a query region',()=>{
  const f=receiver();
  f.send(ref(),{}); assert.equal(f.replies.length,0);
  f.send(ref());assert.equal(f.replies.at(-1).count,2);assert.equal(f.calls.filter(x=>x==='scroll').length,1);
  f.send({...ref('edit'),entity:'entry'});assert.equal(f.replies.at(-1).match,'none');
  f.send({...ref('mine','queries'),entity:'entry'});assert.equal(f.replies.at(-1).match,'records');
  assert.equal(f.replies.at(-1).count,1);
});
