import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { openKernel } from '../runtime/runtime.mjs';
import { example, alice } from './example.mjs';

const script = readFileSync(new URL('../client/aisep-client.js', import.meta.url),'utf8');
const inputs = { qty:'integer', key:'ref(item)', active:'boolean', code:'text', phase:'enum' };
function client(mode) {
  const calls=[],handlers=[];
  let specs = Object.entries(inputs).map(([id,type])=>({id,type}));
  function handle(method, id, input) {
    calls.push({method,id,input});
    if (method==='caps') return {commands:[{id:'save',input:structuredClone(specs)}]};
    return {status:'ok',rows:[]};
  }
  const window={addEventListener:(kind,fn)=>{if(kind==='message')handlers.push(fn);}};
  window.parent=mode==='direct' ? window : {postMessage({method,id,input,seq}) {
    // Studio relays the frame call through a JSON body.
    const value=handle(method,id,input===undefined ? undefined : JSON.parse(JSON.stringify(input)));
    for(const fn of handlers) fn({source:window.parent,data:{type:'aisep:response',seq,value}});
  }};
  async function fetch(path,init) {
    const [, , name, id] = path.split(/[/?]/);
    const input=init.body ? JSON.parse(init.body) : Object.fromEntries(new URLSearchParams(path.split('?')[1]));
    const data=handle(name==='cmd'?'command':name==='q'?'query':name,id,input);
    return {ok:true,json:async()=>data};
  }
  runInNewContext(script,{window,fetch,URLSearchParams,queueMicrotask});
  return {api:window.aisep, calls, replace:fields=>{specs=fields;}, last:()=>({...calls.at(-1).input})};
}
for (const mode of ['frame','direct']) {
  test(`${mode} uses command field types from existing caps without changing the caller's object or issuing extra calls`,async()=>{
    const {api,last,calls,replace}=client(mode);
    const raw=Object.freeze({qty:'-50',key:'203',active:'false',code:'003',phase:'true'});
    await api.command('save',raw);assert.deepEqual(last(),raw);
    const view=await api.caps();
    view.commands[0].input[0].type='text';
    await api.command('save',raw);assert.deepEqual(last(),{...raw,qty:-50,key:203,active:false});
    await api.command('other',raw);assert.deepEqual(last(),raw);
    replace([{id:'qty',type:'text'}]);await api.caps();
    await api.command('save',raw);assert.deepEqual(last(),raw);
    assert.equal(calls.length,6);
  });
  test(`${mode} does not turn an invalid detail into a list when crossing the JSON bridge`,async()=>{
    const {api,last,calls}=client(mode);
    for(const key of ['_id','id']) {
      for(const value of [undefined,null]) {
        await api.query('show',{[key]:value});
        assert.equal(String(last()[key]),String(value));assert.ok(Object.hasOwn(last(),key));
      }
    }
    await api.query('show',new URLSearchParams([['ids','007'],['ids','009'],['label','A&B']]));
    if(mode==='frame')assert.deepEqual(calls.at(-1).input,[['ids','007'],['ids','009'],['label','A&B']]);
    else assert.deepEqual(last(),{ids:'009',label:'A&B'});
    await api.query('show',{id:12,tag:'undefined',label:null});
    assert.deepEqual(last(),{id:mode==='direct'?'12':12,tag:'undefined'});
  });
  test(`${mode} keeps empty, partial, unsafe and unexpected input invalid for normal runtime validation`,async()=>{
    const {api,last}=client(mode);
    await api.caps();
    for(const qty of ['','  ','2e2','12.2','0x10','1x','9007199254740993',null,false]) {
      const input={qty,active:'yes',key:'1%',extra:'4'};
      await api.command('save',input);
      assert.deepEqual(last(),input);
    }
    await api.command('save',{qty:'0',active:'true'});assert.deepEqual(last(),{qty:0,active:true});
    await api.command('save',{qty:2,active:false});assert.deepEqual(last(),{qty:2,active:false});
    await api.query('show',{_id:null});assert.ok(Object.hasOwn(last(),'_id'));
    await api.query('show',{code:'0042',zero:0,no:false,blank:'',a:null,b:undefined});
    assert.deepEqual(last(),{code:'0042',zero:mode==='frame'?0:'0',no:mode==='frame'?false:'false',blank:''});
  });
}

test('the kernel keeps exact types for commands outside the browser form bridge',()=>{
  using kernel=openKernel(example());
  assert.equal(kernel.command('create',alice,{qty:'7'}).code,'TYPE');
  assert.equal(kernel.command('create',alice,{qty:7}).id,1);
});
