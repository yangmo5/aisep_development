import assert from 'node:assert/strict';
import { test } from 'node:test';
import { trialDrafts } from '../../agent-v1/ui/studio/kernel-drafts.js';

function tabStorage() {
  const data=new Map();
  return {
    getItem:key=>data.get(key), setItem:(key,value)=>data.set(key,value), removeItem:key=>data.delete(key),
    get length() { return data.size; }, key:index=>[...data.keys()][index],
  };
}

const contract={commands:[
  {id:'reserve',input:[{id:'resource',type:'ref(resource)',required:true},{id:'memo',type:'text'}]},
  {id:'edit',target:{by:'item',entity:'item'},input:[{id:'item',type:'ref(item)',required:true},{id:'memo',type:'text'}]},
]};
const trial=(session,formDraftScope)=>({session,formDraftScope,current:{number:1,contract},preview:{request:'one-preview',contract}});
const put=(store,actor,key,group,record,value='text')=>store.edit(actor,key,{key,group,field:'memo',type:'text',value,...record});
const selected=id=>({records:[['resource',String(id)]]});
const row=id=>({row:['item',String(id)]});
const keys=(store,actor='a')=>store.entries(actor).map(entry=>entry.key);

test('drafts follow the exact copy across new sessions and stay isolated by project and actor',()=>{
  const storage=tabStorage(), base=trial('old-session','copy-one');
  const open=(view=base,project='project')=>trialDrafts(project,view,storage);
  put(open(),'a','first','reserve',selected(1));
  put(open(),'b','second','reserve',selected(2));
  const refreshed=open(trial('new-session','copy-one'));
  assert.deepEqual(keys(refreshed),['first']);
  assert.deepEqual(keys(refreshed,'b'),['second']);
  assert.deepEqual(keys(open(base,'other-project')),[]);
  assert.deepEqual(keys(open(trial('new-session','reopened-copy'))),[]);
});

test('reconcile an uncertain write only for its identity, copied version, record and exact edit',()=>{
  const storage=tabStorage();
  const view=(session,copy='copy')=>trialDrafts('project',trial(session,copy),storage);
  const before=view('first');
  put(before,'a','one','reserve',selected(1));
  put(before,'a','two','reserve',selected(2));
  put(before,'a','row','edit',row(3));
  put(before,'b','peer','reserve',selected(1));
  put(before,'a','unbound','edit',{});
  put(before,'a','missing-resource','reserve',{});
  before.submit('a','reserve',{resource:1,memo:'text'},'saved');
  before.submit('a','edit',{item:3,memo:'text'},'not-received');
  const after=view('restarted');
  assert.deepEqual(keys(after),['two']);
  assert.deepEqual(keys(after,'b'),['peer']);
  assert.deepEqual(after.pending('a'),['saved','not-received']);
  assert.deepEqual(after.pending('b'),[]);
  assert.deepEqual(view('restarted','other-copy').pending('a'),[]);
  after.reconcile('a',['saved','not-received'],['saved']);
  assert.deepEqual(keys(after),['two','row']);
  const finish=after.submit('a','reserve',{resource:2,memo:'text'},'sent-again');
  put(after,'a','two','reserve',selected(2));
  assert.deepEqual(finish(),[]);
  assert.deepEqual(keys(view('again')),['two','row']);
});
