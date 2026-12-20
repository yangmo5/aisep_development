import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseSheet,reconcileRows,combineRows,printSheets} from '../ui/studio/sheet-model.js';

test('UTF-8 quoted CSV with exact keys, significant zeros, embedded line breaks and an invalid row',()=>{
 const original=parseSheet('\ufeff编号,译文\r\n"01","开,始"\r\n1,"a""b\r\nc"\r\n',{key:'编号',header:true});
 assert.deepEqual(original.map(x=>[x.token,x.value]),[['01','开,始'],['1','a"b\nc']]);
 assert.throws(()=>parseSheet('姓名,单位\n甲,一\n,二\n乙,三',{header:true,kind:'cards'}),e=>e.row===3);
 for(const bad of ['a,2.345','a,1\na,2','a,1,2','a,"incomplete'])assert.throws(()=>parseSheet(bad,{kind:'reconcile'}));
});
test('two-sided reconciliation is order independent, exact down to the cent, and retains both source rows',()=>{
 const list=(value,side)=>parseSheet(value,{kind:'reconcile'}).map(r=>({...r,side}));
 const rows=[...list('01,10\n02,20.03\n03,30','left'),...list('01,10.00\n02,18.05\n1,30','right')];
 const summarized=r=>reconcileRows(r).map(x=>[x.token,x.status,x.difference]);
 assert.deepEqual(summarized(rows),[['01','same',0],['02','different',-198],['03','left',null],['1','right',null]]);
 assert.deepEqual(summarized([...rows].reverse()),summarized(rows));assert.equal(reconcileRows(rows)[1].right.value,'18.05');
});
test('merging can prefer one conflict or only additions without mutating either source',()=>{
 const a=parseSheet('blue,蓝\nred,红'),b=parseSheet('blue,青\nred,红\nwhite,白');
 const c=combineRows(a,b);assert.deepEqual(c.conflicts.map(x=>x.token),['blue']);assert.equal(c.newCount,1);
 assert.deepEqual(combineRows(a,b,{choices:new Map([['blue','right']])}).rows.map(x=>x.value),['青','红','白']);
 assert.deepEqual(combineRows(a,b,{addOnly:true}).rows.map(x=>x.value),['蓝','红','白']);assert.equal(a[0].value,'蓝');
});
test('one stable selected identity is printed, never all people sharing a name',()=>{
 const people=Array.from({length:5},(_,i)=>({id:'row'+i,token:'林',value:'职员'+i}));
 assert.deepEqual(printSheets(people,4).map(g=>g.length),[4,1]);assert.deepEqual(printSheets(people,4,'row3'),[[people[3]]]);assert.deepEqual(printSheets(people,4,'missing'),[]);
});
