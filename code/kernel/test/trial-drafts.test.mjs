import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trialDrafts } from '../../agent-v1/ui/studio/kernel-drafts.js';

const memory = () => {
  const data=new Map();
  return {getItem:id=>data.get(id),setItem:(id,v)=>data.set(id,v),removeItem:id=>data.delete(id),
    key:i=>[...data.keys()][i],get length(){return data.size;}};
};
const kernel={session:'s1',working:{hash:'r'},current:{number:1,contract:{commands:[
  {id:'add'}, {id:'edit',target:{by:'id',entity:'item'}},
]}}};
const put = (state,key,value,group='add',row=null) => state.edit('a',key,{key,field:'title',group,row,type:'text',value});
test('a successful edit clears only its specific record, keeping other edits made before or during the request',()=>{
  const storage=memory(),state=trialDrafts('project',kernel,storage);
  put(state,'new','same');put(state,'one','same','edit',['item','1']);put(state,'two','same','edit',['item','2']);
  const save=state.submit('a','edit',{id:1,title:'same'});
  assert.equal(state.entries('a').length,3);
  assert.deepEqual(save(),['one']);
  assert.deepEqual(state.entries('a').map(v=>v.key),['new','two']);
  const late=state.submit('a','edit',{id:2,title:'same'});
  put(state,'two','a new draft','edit',['item','2']);
  assert.deepEqual(late(),[]);
  assert.equal(state.entries('a')[1].value,'a new draft');
  assert.deepEqual(state.entries('b'),[]);
  assert.equal(trialDrafts('project',{...kernel,session:'restarted'},storage).entries('a').length,2);
});

test('preview, discard, reopening a preview, and reset never mix unrelated drafts',()=>{
  const storage=memory(),current=trialDrafts('a',kernel,storage),other=trialDrafts('a.b',kernel,storage);
  const preview=session=>trialDrafts('a',{...kernel,preview:kernel.current,session},storage);
  put(current,'field','working');put(other,'field','elsewhere');
  assert.deepEqual(preview('s').entries('a'),[]);
  put(preview('s'),'field','draft');
  assert.equal(preview('s').entries('a')[0].value,'draft');
  assert.deepEqual(preview('t').entries('a'),[]);
  preview('s').clear(false);
  assert.equal(current.entries('a')[0].value,'working');
  assert.deepEqual(preview('s').entries('a'),[]);
  assert.deepEqual(trialDrafts('a',{...kernel,current:{...kernel.current,number:2}},storage).entries('a'),[]);
  put(preview('t'),'field','draft');
  current.clear(true);
  assert.deepEqual(current.entries('a'),[]);
  assert.deepEqual(preview('t').entries('a'),[]);
  assert.equal(other.entries('a')[0].value,'elsewhere');
});
