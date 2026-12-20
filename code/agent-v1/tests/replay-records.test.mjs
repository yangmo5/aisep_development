import test from 'node:test';
import assert from 'node:assert/strict';
import {rdlDeepEqual} from '../server/engine2/hard-checks.mjs';

const a={id:'1',at:10,actor:'r',payload:{x:3,y:4}};
const b={id:'2',at:11,actor:'m',payload:{x:7,y:6}};
test('independent replay compares nested JSON records by field, including mixed rows',()=>{
 const copy={id:'1',actor:'r',at:10,payload:{y:4,x:3}};
 assert.ok(rdlDeepEqual([a,b],[copy,b]));
 assert.ok(rdlDeepEqual({first:a,second:[b]},{second:[b],first:copy}));
});
test('record comparison still detects history order, multiplicity, field absence, type and value',()=>{
 for(const rows of [[b,a],[a,b,b],[a], [{...a,actor:'m'},b],[{...a,at:'10'},b],[{...a,other:null},b],[{...a,payload:{x:3}},b],[{...a,payload:{x:3,y:5}},b]]){
  assert.equal(rdlDeepEqual([a,b],rows),false);
 }
 assert.equal(rdlDeepEqual(null,undefined),false);assert.equal(rdlDeepEqual([],{}),false);
});
