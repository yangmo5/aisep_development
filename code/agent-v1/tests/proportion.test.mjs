import {test} from 'node:test';import assert from 'node:assert/strict';
import {allocate,scaled,parseQuantity,allocationImpact} from '../ui/shared/proportion.js';
const parts=(q,target=1000,group='x')=>q.map((quantity,n)=>({quantity,label:'item'+n,id:group+n,batchId:group,target,ordinal:n+1}));
test('distribute minor units by the exact largest remainder, conserving all totals independent of display order',()=>{
  const amounts=(rows,last)=>allocate(rows,last).map(r=>r.amount);
  assert.deepEqual(amounts(parts([1,2,3])),[167,333,500]);assert.deepEqual(amounts(parts([1,1,1]).reverse()),[334,333,333]);
  assert.deepEqual(amounts(parts([1,1,1]),true),[333,333,334]);assert.throws(()=>allocate(parts([0,1,2])));
  for(let i=1;i<=720;i++){
    const list=parts([i,233,916,i+1,10**10,251,1],i*50000001);const r=allocate(list,Boolean(i%2));
    assert.equal(r.reduce((n,t)=>n+t.amount,0),list[0].target);
    const sum=list.reduce((a,r)=>a+BigInt(r.quantity),0n);
    for(const row of r)assert.ok([0,1].includes(row.amount-Number(BigInt(row.quantity)*BigInt(row.target)/sum)));
  }
});
test('preview names each affected row without modifying settled or original records',()=>{
 const source={plan:{lastFirst:false},rows:[...parts([1,1,1]),...parts([1,1,1],1000,'y')],locks:[{id:'y',last:false}]};
 const copy=structuredClone(source);assert.deepEqual(allocationImpact(source,true).map(x=>[x.id,x.before,x.after]),[['x0',334,333],['x2',333,334]]);assert.deepEqual(source,copy);
});
test('scale measurements from their original values and expose fractional display precision',()=>{
 assert.equal(parseQuantity('7.5'),7500000);assert.equal(parseQuantity('0.000001'),1);assert.equal(parseQuantity('0.0000009'),null);
 assert.equal(scaled(parseQuantity('6'),8,6),'4.5');assert.equal(scaled(parseQuantity('400'),8,12),'600');assert.equal(scaled(1000000,3,1),'≈0.333333');assert.throws(()=>scaled(3000000,8,0));
});

import {weightedResults} from '../ui/shared/proportion.js';
import {proportionDraft} from '../server/core/proportion-draft.mjs';
import {validSurface} from '../server/requirements/space/surface.mjs';
const ratio={kind:'scale',title:'Blend',item:'Component',basis:'Parts',unit:'kg',splitTotal:true,digits:1};
const cups={name:'tub',size:'0.5'};
test('fractional weights allocate a physical total with optional second units from exact shares',()=>{
 const result=(parts,total,digits=1,unit=cups)=>weightedResults(parts.map(v=>({quantity:parseQuantity(v)})),parseQuantity(total),digits,unit);
 assert.deepEqual(result([5,2,3],20).map(r=>[r.amount,r.extra]),[['10.0','20'],['4.0','8'],['6.0','12']]);
 assert.deepEqual(result(['0.2','0.3'],'0.75').map(r=>r.amount),['0.3','0.5']);
 assert.deepEqual(result([1,1,1],1,1,{name:'x',size:'0.1'}).map(r=>r.extra),['3.3','3.3','3.3']);
 assert.equal(result([1,1],1,0)[0].amount,'1');
 assert.throws(()=>result([0,1],1));assert.throws(()=>result([1,1],0));assert.throws(()=>result([],1));
 assert.equal(result(['9000000000','9000000000'],'9000000000',6)[1].amount,'4500000000.000000');
});
test('weighted measurement is distinct from batch scaling and exact monetary apportionment',()=>{
 const {draft,meta}=proportionDraft('按份数分配所有配料，每 tub 装 0.5kg',{...ratio,perUnit:cups});
 assert.ok(validSurface(meta.surface,draft,'interaction'));assert.ok(draft.summary.includes('份数')||draft.summary.includes('Parts'));
 for(const patch of [{perUnit:{name:'x',size:'0'}},{digits:9},{compareTargets:true},{splitTotal:false},{kind:'apportion',tie:'first'}]){
   assert.throws(()=>proportionDraft('mix',{...ratio,...patch}));
 }
});
import {confirmedUnit} from '../server/core/proportion-draft.mjs';
test('secondary unit needs a stated quantity with the right direction and dimension',()=>{
 const accepts=(source,unit,size,name='袋')=>confirmedUnit(source,unit,{name,size});
 assert.equal(accepts('每袋装500g','kg','0.50').size,'0.5');
 assert.equal(accepts('1kg装2袋','kg','0.5').size,'0.5');
 assert.equal(accepts('每平勺半升','升','0.5','勺').size,'0.5');
 assert.throws(()=>accepts('1kg装2袋','kg','2'));
 assert.throws(()=>accepts('每袋500ml','kg','500'));
 assert.throws(()=>accepts('再算袋数，保留2位小数','kg','2'));
 assert.throws(()=>proportionDraft('按份数分金额',{...ratio,unit:'元'}));
});
test('small portions stay visible in a large secondary unit',()=>{
 const results=weightedResults([1,1,1].map(quantity=>({quantity})),parseQuantity('100'),1,{name:'kg',size:'1000'});
 assert.equal(results[0].extra,'0.033');
});

