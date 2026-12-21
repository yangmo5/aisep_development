import { validateBinding } from '../ladder/l5/binding.mjs';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareRows, privateReads } from '../ladder/l5/checks.mjs';

test('same count does not conceal a change in author, timestamp, revision, id, body or status',()=>{
  const before = Array.from({length:200},(_,i)=>({_id:i+1,_rev:1,_createdBy:'a',_createdAt:'2020-01-01T00:00:00Z',content:String(i),approved:i<180?1:0}));
  const after = before.map(r=>({...r,pendingContent:null}));
  assert.equal(compareRows(before,after).length,200);
  for (const key of Object.keys(before[0])) {
    const bad = structuredClone(after);
    bad[155][key] = null;
    assert.throws(()=>compareRows(before,bad));
  }
});

for(const leak of ['nested','detail','extra','none']) test(`inspect all allowed endpoints, including an additional query and raw nested values: ${leak}`,async()=>{
  const contract = {queries:['messages','pendingEdits','extra'].map(id=>({id,roles:['student']}))};
  const calls=[];
  const get=async (who,path)=>{
    assert.equal(who,'b');
    if(path==='caps') return {status:200,value:{queries:contract.queries}};
    calls.push(path);
    const rows=path.startsWith('q/messages')?[{_id:1,content:'图书馆一楼'}]:[];
    const value={status:'ok',rows};
    if ((path==='q/pendingEdits' && leak==='nested') || (path==='q/pendingEdits?_id=1' && leak==='detail') || (path==='q/extra' && leak==='extra')) value.debug=[{text:'图书馆三楼'}];
    return {status:200,value};
  };
  if(leak==='none') {
    await privateReads(get,contract);
    assert.equal(new Set(calls).size,6);
  } else await assert.rejects(privateReads(get,contract),/PRIVACY/);
});

const v5=JSON.parse(readFileSync(new URL('../../../proposal/evidence/2026-12-21-K8/live/contract.json',import.meta.url)));
const buttons=['发布','提交修改','通过修改','删除'];
const map={edit:{id:'editMessage',input:'newContent',button:'提交修改'},approve:{id:'approveEdit',button:'通过修改'},pending:{id:'pendingEdits',field:'pendingContent'},ambiguous:[]};

test('L5 binds only actual target inputs, private projections and unambiguous rendered controls',()=>{
  const altered=JSON.parse(JSON.stringify(v5).replaceAll('editMessage','revise').replaceAll('pendingEdits','reviewQueue'));
  const binding=JSON.parse(JSON.stringify(map).replaceAll('editMessage','revise').replaceAll('pendingEdits','reviewQueue'));
  const valid=validateBinding(binding,altered,buttons);
  assert.equal(valid.edit.id,'revise');
  assert.equal(valid.edit.by,'messageId');
  assert.equal(valid.pending.id,'reviewQueue');
  for (const change of [m=>m.edit.input='messageId',m=>m.approve.id='approveMessage',m=>m.pending.field='content',m=>m.ambiguous=['pending'],m=>m.edit.button='missing']) {
    const invalid=structuredClone(map);
    change(invalid);
    assert.throws(()=>validateBinding(invalid,v5,buttons),/BINDING/);
  }
  assert.throws(()=>validateBinding(map,v5,[...buttons,'通过修改']),/BINDING/);
});

test('K9 replays only independent cases captured for the exact V5 release and includes the V4 confirmed history', async t=>{
  const { previousSources, archivedVerification } = await import('../ladder/l5/generate.mjs');
  const integrated=JSON.parse(readFileSync(new URL('../../../proposal/evidence/2026-12-21-K8/integrated/generation/contract.json',import.meta.url)));
  const sources=previousSources();
  assert.equal(sources.length,7);
  assert.match(sources[5].text,/作者自己能看到待审的/);
  assert.match(sources[6].text,/老师以后发的/);
  const checked=archivedVerification(integrated);
  assert.equal(checked.passedIds.length,11);
  assert.equal(checked.aligned,true);
  assert.equal(archivedVerification({...integrated,roles:[...integrated.roles,'another']}),undefined);
});
