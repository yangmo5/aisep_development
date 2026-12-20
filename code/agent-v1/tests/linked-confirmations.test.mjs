import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as design from '../server/harness/linked-application.mjs';
import * as display from '../server/harness/linked-browser.mjs';
const stages=[{id:'agree',role:'Buyer'},{id:'cost',role:'Buyer'},{id:'packing',role:'Dispatch'},{id:'stock'}];
const columns=['order','agree','cost','packing','stock','sent'];
const facts=[{kind:'handoff',queryId:'orders',requirements:stages,actionId:'ship'}];
test('only consecutive role-owned checks from the same handoff are condensed in a generated record list',()=>{
 const layout=design.handoffColumns('orders',columns,facts,x=>x);
 assert.deepEqual(layout,[{id:'agree',role:'Buyer'},{id:'cost',role:'Buyer'},{id:'packing',role:'Dispatch'}]);
 assert.equal(design.handoffColumns('other',columns,facts,x=>x),null);
 assert.equal(design.handoffColumns('orders',['order','agree','sent','cost','packing','stock'],facts,x=>x),null);
 assert.equal(design.handoffColumns('orders',columns.slice(0,3),facts,x=>x),null);
 assert.equal(design.handoffColumns('orders',columns,[{...facts[0],requirements:stages.slice(0,2)}],x=>x),null);
});
test('a partial signature is still pending for that role and an independent stock condition is never merged',()=>{
 const layout=design.handoffColumns('orders',columns,facts,x=>x);
 const item={order:'D',agree:true,cost:false,packing:true,stock:false,sent:false};
 assert.deepEqual(display.handoffStatus(layout,item),{count:2,done:1,waiting:['Buyer']});
 assert.deepEqual(display.handoffStatus(layout,{...item,cost:true}),{count:2,done:2,waiting:[]});
 assert.equal(display.handoffStatus(layout,{...item,cost:1}),null);
 assert.equal(display.handoffStatus(null,item),null);
});
