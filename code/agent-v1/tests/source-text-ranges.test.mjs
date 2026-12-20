import test from 'node:test';
import assert from 'node:assert/strict';
import {compareSourceTextRanges} from '../server/core/source-text-ranges.mjs';

const bound=(id,n)=>({op:'compare',operator:'lte',left:{op:'textLength',arg:{op:'field',id}},right:{op:'literal',valueType:{kind:'integer',unit:'1'},value:n}});
function input(text='收货备注 note（1 到 12 字符）') {
  const source={id:'source.one',kind:'user_stated',text};
  const clause={id:'clause.1',text,sourceIds:[source.id],obligationIds:['obl']};
  const obligation={id:'obl',clauseId:clause.id,objectRefs:['submit']};
  const field={id:'shipping.note',name:'Note',valueType:{kind:'text'},nullable:false};
  const action={id:'submit',name:'Submit',inputFields:[field],guard:{op:'all',args:[{op:'nonBlank',arg:{op:'field',id:field.id}},bound(field.id,12)]}};
  return {space:{sources:[source],sourceLedger:{clauses:[clause],obligations:[obligation]}},model:{actions:[action]}};
}

test('source range comparison preserves exact clauses, explicit field identity and disagreements',()=>{
  const {space,model}=input();
  const [row]=compareSourceTextRanges(space,model);
  assert.equal(row.status,'matched');
  assert.equal(row.field,'shipping.note');
  assert.equal(row.sourceText,space.sources[0].text);
  assert.deepEqual(row.requested,{min:1,max:12});
  assert.deepEqual(row.actual,row.requested);
  model.actions[0].guard.args[1]=bound('shipping.note',8);
  assert.equal(compareSourceTextRanges(space,model)[0].status,'different');
  model.actions[0].guard.op='any';
  assert.equal(compareSourceTextRanges(space,model)[0].status,'missing');
  model.actions.push({...model.actions[0],id:'update'});
  space.sourceLedger.obligations[0].objectRefs.push('update');
  const [ambiguous]=compareSourceTextRanges(space,model);
  assert.equal(ambiguous.status,'unresolved');
  assert.equal(ambiguous.actionId,null);
  space.sources[0].text='unrelated';
  assert.deepEqual(compareSourceTextRanges(space,model),[]);
});

test('a range on an unknown input or with no binding stays unresolved. Other quantities are ignored',()=>{
  for (const line of ['note (1–12 kg)','note（1 到 12 条）','1–100 chars','note (text, 1–12 chars)?']) {
    const {space,model}=input(line);
    assert.deepEqual(compareSourceTextRanges(space,model),[]);
  }
  for (const line of ['comments (text, 1–12 chars)','`shipping.note` (1 to 12 characters)']) {
    const {space,model}=input(line);
    space.sourceLedger.obligations=[];
    assert.equal(compareSourceTextRanges(space,model)[0].status,'unresolved');
  }
});
