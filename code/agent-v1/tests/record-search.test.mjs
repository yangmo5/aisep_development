import test from 'node:test';
import assert from 'node:assert/strict';
import * as collection from '../ui/studio/collection-prototype.js';
import {linkedGroups} from '../ui/studio/linked-records.js';
const fields=['名称','凭证号','资产编号','备注'].map((label,i)=>({label,id:['title','code','other','note'][i],kind:'text'}));
const rows=[{rowId:1,title:'同名',code:'K-010',other:'B-22',note:'另查'},
 {rowId:2,title:'同名',code:'K-0102',other:'B-22',note:''},
 {rowId:3,title:'另一单',code:'Z-16',other:'A-17',note:'参考 K-010 工序'},
 {rowId:4,title:'再一单',code:'Z-18',other:'M-1',note:'K-010'}];

test('one search keeps all hits, pins whole numbers, then full values, prefixes and mentions; never mutates source or export order',()=>{
 const source=structuredClone(rows);const filter=raw=>collection.visibleRows(rows,fields,raw,'');
 const shown=raw=>collection.collectionSearchResults(filter(raw),fields,raw).map(hit=>[hit.row.rowId,hit.exact?.id]);
 assert.deepEqual(shown('  ｋ-０１０ '),[[1,'code'],[4,'note'],[2,undefined],[3,undefined]]);
 assert.deepEqual(shown('B-22'),[[2,'other'],[1,'other']]);
 assert.deepEqual(shown('').map(([id])=>id),[4,3,2,1]);assert.deepEqual(filter('K-010'),source);assert.deepEqual(rows,source);
});

test('record quotes show two actual numbers; identical captions get distinct visible names before filtering, never secret or hidden values',()=>{
 const extra=[{id:'password',label:'密码',kind:'text'},{id:'demo',label:'卡片答案编号',kind:'text'}];
 const first={...rows[0],password:'do-not-copy',demo:'do-not-reveal'},last={...first,rowId:789};
 const labels=collection.collectionCaptions([first,rows[1],last],[...fields,...extra],['demo'],'记录');
 assert.match(labels.get(1),/K-010 · B-22/);assert.match(labels.get(2),/K-0102 · B-22/);
 assert.notEqual(labels.get(1),labels.get(789));assert.doesNotMatch(labels.get(789),/do-not|789|rowId/);
 assert.equal(collection.collectionCaptions([{rowId:14,password:'no',demo:'hide'}],extra,['demo'],'记录').get(14),'记录');
});

test('linked search ranks before pagination but preserves user ordering and skips system and actor keys',()=>{
 const source=Array.from({length:26},(_,i)=>({id:'auto.'+i,owner:'trial.actor.test',name:i===0?'M-4':'M-4-'+i}));
 const table={key:'id',rows:source,columns:['id','owner','name'],autoKey:true,actorColumn:'owner'};
 const first=linkedGroups(table,'M-4');assert.equal(first.rows[0].id,'auto.0');assert.equal(first.total,26);assert.equal(first.pages,2);
 assert.equal(linkedGroups(table,'trial.actor').total,0);assert.equal(linkedGroups(table,'auto.').total,0);
 assert.deepEqual(linkedGroups({...table,ordered:true,rows:[...source].reverse()},'M-4').rows,[...source].reverse().slice(0,20));
});

test('a historical key remains searchable without indexing generated IDs; exact numbers beat notes in linked views',()=>{
 const table={key:'id',autoKey:false,preserveManualKeys:true,rows:[{id:'MAN-17',number:'H80',note:'first'},{id:'76456fa4-7fa2-4a3f-9b53-773a096f206a',number:'J23',note:'H80'}],columns:['id','number','note'],searchFields:[{id:'number',name:'票号'},{id:'note',name:'备注'}]};
 assert.equal(linkedGroups(table,'MAN-17').total,1);assert.equal(linkedGroups(table,'76456fa4').total,0);
 assert.equal(linkedGroups(table,'H80').rows[0].id,'MAN-17');
});
