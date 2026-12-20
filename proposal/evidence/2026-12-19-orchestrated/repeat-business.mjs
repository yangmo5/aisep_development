// The response is replayed verbatim, including the model's one fixture correction.
// Assertions use new records and the original business amounts, not model examples.
import {save,replay} from './replay.mjs';
import assert from 'node:assert/strict';
const tag=process.argv[2],out=[];
for(const id of ['piano','print','swap']){
  const {app,row,run}=await replay(`rerun-unified-${id}`,tag);out.push(row);
  try {
    assert.ok(app,row.error);
    const get=(rows,id)=>rows.find(r=>r.id===id);
    const ok='allowed',no='denied';
    if(id==='piano'){
      const book=(id,startMin,endMin,status=ok,date='2026-12-25')=>run('reserve',{id,date,startMin,endMin},status);
      const start=(bookingId,actualStartMin)=>run('start',{bookingId,actualStartMin},ok);
      const leave=(bookingId,leaveMin,status=ok)=>run('leave',{bookingId,leaveMin},status);
      await book('a',840,930); await book('b',840,930,ok,'2026-12-26');
      await leave('a',871,no); await start('a',840); const charged=await leave('a',871);
      assert.equal(get(charged,'a').fee,40);assert.equal(get(charged,'a').cleanUntilMin,876);assert.equal(get(charged,'b').fee,0);
      await leave('a',880,no);await book('c',875,915,no);await book('d',876,920);await start('d',876);
      const next=await leave('d',906);assert.equal(get(next,'d').fee,20);assert.equal(get(next,'a').fee,40);
      row.scope='Single room, different days; no second-room binding.';
    } else if(id==='print'){
      const create=(id,status=ok)=>run('create',{id,customer:'同一个人',content:'同一份资料'},status);
      const pick=(orderId,pages,status=ok)=>run('pickup',{orderId,pages},status);
      await create('o1');await create('o2');await create('o2',no);await pick('o1',7,no);
      await run('markPrinted',{orderId:'o1'},ok);await pick('o1',0,no);
      const charged=await pick('o1',7);assert.equal(get(charged,'o1').amount,14);assert.equal(get(charged,'o2').status,'待印');
      await pick('o1',7,no);await pick('missing',7,no);
    } else {
      const add=(day,dutyPerson,status=ok,week=1)=>run('create',{id:`n${week}${day}`,nightDate:`第${week}周周${day}`,nightWeek:week,nightDay:day,dutyPerson},status);
      const swap=(a,b,status)=>run('swap',{firstId:`n1${a}`,secondId:`n1${b}`},status);
      await add(1,'甲');await add(3,'乙');await add(2,'丙');await add(4,'甲');await add(6,'甲',no);
      await swap(1,3,no);await swap(3,1,no);await swap(1,1,no);
      const rows=await swap(1,2,ok);assert.deepEqual([1,2,3,4].map(i=>get(rows,'n1'+i).person),['丙','甲','乙','甲']);
      await run('setLocked',{nightId:'n11',locked:true},ok);await swap(1,2,no);await add(7,'丁');await add(1,'丁',no,2);
      row.scope='Admin role only; week and weekday supplied, not derived from date.';
    }
    assert.equal(row.calls.length,row.beforeTrial);row.ok=true;
  }catch(e){row.error=e.message.slice(0,370);row.line=e.stack.split('\n').find(l=>l.includes('repeat-business'));process.exitCode=1;}
  finally {await app?.close();console.log(id,row.ok,row.operations.length,row.error??'');save(tag+'-business',out);}
}
