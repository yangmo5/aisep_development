import test from 'node:test';
import assert from 'node:assert/strict';
import * as view from '../ui/studio/allocation-view.js';

const first={group:'2026-12-19',id:'A',resource:'301',secondary:'Lin',start:840,end:870};
const second={...first,id:'B',start:875,end:905};
const attempt={group:first.group,resource:'301',secondary:'Lin',start:870,end:900};
test('a suggested retry keeps the requested duration and clears every reservation for either resource',()=>{
 const busy=[{...second,resource:'302'},{...first,secondary:'Jo'},{...second,start:910,end:940,cancelled:true},
   {...second,group:'2026-12-20',start:910,end:940},{...second,resource:'302',secondary:'Jo',start:910,end:940}];
 assert.equal(typeof view.bookingConflict,'function');
 const conflict=view.bookingConflict(busy,attempt,5);
 assert.equal(conflict.row.id,'A');assert.equal(conflict.next,910);
 assert.equal(view.bookingConflict(busy,{...attempt,start:910,end:940},5),null);
 assert.equal(view.bookingConflict([first],attempt,0),null);
 assert.equal(view.bookingConflict([first],{...attempt,start:806,end:836},5).next,875);
 assert.equal(view.bookingConflict([first],{...attempt,start:805,end:835},5),null);
});
test('no same-day suggestion when the end would fall outside a time input, including midnight',()=>{
 assert.equal(typeof view.bookingConflict,'function');
 const evening={...first,start:1375,end:1405};
 const hit=view.bookingConflict([evening],{...attempt,start:1400,end:1430},5);
 assert.equal(hit.next,null);
 assert.equal(view.bookingConflict([{...evening,end:1404}],{...attempt,start:1400,end:1430},5).next,1409);
 assert.equal(view.bookingConflict([{...evening,end:1440}],{...attempt,start:1400,end:1430},5).next,null);
});
test('unrelated rooms without a secondary resource never conflict',()=>{
 assert.equal(typeof view.bookingConflict,'function');
 const visit={...attempt,secondary:undefined};
 assert.equal(view.bookingConflict([{...first,secondary:undefined,resource:'302'}],visit,10),null);
 assert.equal(view.bookingConflict([{...first,secondary:undefined}],visit,10).next,880);
});
test('a longer buffer cannot be painted over an existing booking for either resource',()=>{
 assert.equal(typeof view.bookingBuffers,'function');
 const other={...second,id:'C',resource:'303',secondary:'Jo',start:871,end:901};
 const rows=[{...second,resource:'302'},first,other];
 const edges=view.bookingBuffers(rows,10);
 assert.equal(edges.get('A'),875);assert.equal(edges.get('B'),915);assert.equal(edges.get('C'),911);
 assert.equal(view.bookingBuffers([first,{...second,secondary:'Jo'}],10).get('A'),875);
 assert.equal(view.bookingBuffers([{...first,end:1438}],5).get('A'),1440);
 assert.equal(view.bookingBuffers([first],0).size,0);
});
