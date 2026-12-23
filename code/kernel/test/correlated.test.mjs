import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { exportApplication } from '../export/index.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openKernel } from '../runtime/runtime.mjs';
import { compileExpression } from '../runtime/expression.mjs';
import { compileDraft } from '../gen/thin.mjs';
import { lowerFormula } from '../gen/formula.mjs';
import { ruleRows } from '../../agent-v1/ui/studio/kernel-understanding.js';
import { tempFile, rowHashes } from './database.mjs';
import { alice, bob } from './example.mjs';

const reviewer={id:'c',roles:['reviewer']};
const active = 'rows.entry.filter(r=>r.approved && r._createdBy === row._createdBy).reduce((n,r)=>n+r.fee,0)';
const create = () => ({
  roles:['member','reviewer'],
  entities:{entry:{fields:{fee:{type:'integer',min:1,required:true},approved:{type:'boolean',default:false}}}},
  commands:{
    add:{roles:['member'],input:{fee:{type:'integer',min:1,required:true}},guard:true,
      effects:[{op:'insert',entity:'entry',set:{fee:'input.fee'}}],modifies:['entry.fee','entry.approved'],ensures:['!row.approved']},
    approve:{roles:['reviewer'],input:{id:{type:'ref(entry)',required:true}},target:{by:'id',entity:'entry'},
      guard:`!row.approved && ${active} + row.fee <= 30`,effects:[{op:'update',entity:'entry',set:{approved:true}}],
      modifies:['entry.approved'],ensures:[`${active} <= 30`]},
  },
  queries:{list:{roles:['member','reviewer'],entity:'entry',where:"actor.hasRole('reviewer') || row._createdBy === actor.id",fields:['_id','fee','approved']}},
  invariants:{bound:{check:'rows.entry.every(e=>rows.entry.filter(r=>r._createdBy === e._createdBy && r.approved).reduce((n,r)=>n+r.fee,0)<=30)'}},
});
const compile=raw=>compileDraft(raw,{text:'Each owner gets an independent cap.'}).contract;

test('aggregate guards use the selected record owner, including caps, independent identities, postconditions and unchanged rejection',t=>{
  const contract=compile(create()),filename=tempFile(t);
  using k=openKernel(contract,{filename});
  const approve=id=>k.command('approve',reviewer,{id});
  const choices=()=>k.caps(reviewer).commands[0].ids;
  for (const [who,fee] of [[alice,22],[bob,22],[alice,9],[alice,8]]) assert.equal(k.command('add',who,{fee}).status,'ok');
  assert.deepEqual(choices(),[1,2,3,4]);
  assert.equal(approve(1).status,'ok');
  assert.deepEqual(choices(),[2,4]);
  const before=rowHashes(filename);
  assert.equal(approve(3).code,'GUARD');
  assert.equal(k.command('approve',reviewer,{id:3,owner:'b'}).code,'TYPE');
  assert.deepEqual(rowHashes(filename),before);
  assert.equal(approve(2).status,'ok');
  assert.equal(approve(4).status,'ok');
  assert.deepEqual(choices(),[]);
  assert.deepEqual(k.query('list',bob).rows,[{_id:2,fee:22,approved:true}]);
  const condition=ruleRows({contract,labels:{entities:{entry:'申请'}}}).find(row=>row.id==='approve').condition;
  assert.match(condition,/本条申请.*创建人/);
  assert.doesNotMatch(condition,/本人/);
});

test('record detail and overlapping intervals compare against the enclosing record without mixing types or capturing another level',()=>{
  const entities=[{id:'slot',fields:[{id:'room',type:'text'},{id:'start',type:'integer'},{id:'end',type:'integer'}]},
    {id:'line',fields:[{id:'parent',type:'ref(slot)'},{id:'qty',type:'integer'}]}];
  const scope={entities,row:'slot',roles:[]};
  const row={_id:1,room:'A',start:2,end:5};
  const state={slot:[row,{...row,_id:2,start:5,end:8},{...row,_id:3,room:'B'}],line:[{parent:1,qty:4},{parent:2,qty:7}]};
  const calc=s=>compileExpression(lowerFormula(s),scope).read({row,state});
  const conflict='rows.slot.some(x=>x._id!==row._id && x.room===row.room && x.start<row.end && row.start<x.end)';
  assert.equal(calc(conflict),false);
  state.slot[1].start=4;
  assert.equal(calc(conflict),true);
  assert.equal(calc('rows.line.filter(x=>x.parent===row._id).reduce((n,x)=>n+x.qty,0)'),4);
  assert.equal(calc('rows.line.filter(row=>row.parent===2).length'),1);
  assert.throws(()=>calc('rows.line.some(x=>x.parent===row.qty)'),{code:'EXPRESSION'});
  assert.throws(()=>calc('rows.line.some(x=>x.qty===row.room)'),{code:'EXPRESSION'});
  for (const bad of [['row','room',1],['count','slot',['eq',['row','room',2],'A']],['count','slot',['eq',['row','room',0],'A']]]) {
    assert.throws(()=>compileExpression(bad,scope),{code:'EXPRESSION'});
  }
  assert.throws(()=>compileExpression(['count','slot',['eq',['row','room',1],'A']],{entities}),{code:'EXPRESSION'});
});


test('standalone HTTP acceptance enforces the same per-owner total in a fresh process without a compiler',t=>{
  const contract=compile(create()),dir=join(dirname(tempFile(t)),'published');
  const add=(actor,fee,id)=>({actor,command:'add',input:{fee},expect:{status:'ok',id}});
  const allow=id=>({actor:reviewer,command:'approve',input:{id},expect:{status:'ok',id}});
  contract.scenarios=[{id:'separate',sources:['s1'],steps:[
    add(alice,20,1),add(bob,20,2),add(alice,11,3),allow(1),allow(2),
    {actor:reviewer,command:'approve',input:{id:3},expect:{status:'denied',code:'GUARD',ruleId:'approve'}},
    {actor:alice,query:'list',id:3,expect:{status:'ok',rows:[{_id:3,fee:11,approved:false}]}},
  ]}];
  exportApplication({number:1,contract,html:'<html><head></head><body></body></html>'},dir);
  const child=spawnSync(process.execPath,['tests/acceptance.mjs'],{cwd:dir,encoding:'utf8',env:{...process.env,NODE_PATH:''}});
  assert.equal(child.status,0,child.stderr);
  const result=JSON.parse(child.stdout);
  assert.equal(result.steps,7);
  assert.equal(result.passed,true);
});
