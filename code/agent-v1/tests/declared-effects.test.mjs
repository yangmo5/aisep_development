import test from 'node:test';import assert from 'node:assert/strict';
test('explicit stock, assignment or estimated pricing cannot be projected as a user-entered service price',async()=>{
 const {preserveOperations}=await import('../server/core/declared-effects.mjs');
 const plan={kind:'serviceOrders'};
 for(const text of ['整单办理，草稿不占库存，确认派工才预占，安装师同时段冲突不能派工。','现场按整数扣库存，不够不领。','按长宽算用量，报价是基础费加每只2元再加安装费。','Reserve inventory on confirmation, release it if cancelled.','Only the assigned worker may read their own orders.'])assert.throws(()=>preserveOperations(text,plan));
 for(const text of ['整单办理，顾客到店一次收清，定金必须小于等于报价。','不需要管理库存或材料预留，只记维修价格。','Use a quoted price in whole units and record a deposit.'])assert.doesNotThrow(()=>preserveOperations(text,plan));
});
test('a shape match must keep the operational meaning of a grouping, a dated duty or a measurement',async()=>{
 const {preserveOperations}=await import('../server/core/declared-effects.mjs');
 for(const [text,plan]of [['同一志愿者同一日期和时段不能再接任务，提交后复核。',{kind:'roster'}],['毛重减皮重得净重，按批分拣入库。',{kind:'fulfillment'}],['把每条路线超过设定距离的标出来。',{kind:'path'}],['画布用半米吸附。',{kind:'path',mode:'route',scale:1}],['临时指派的人只能看自己的派工。',{kind:'schedule'}]])assert.throws(()=>preserveOperations(text,plan));
 for(const [text,plan]of [['同一时段不能兼任。',{kind:'roster',mode:'duty',conflicts:true}],['同一场次只能选一个岗位。',{kind:'roster'}],['每段超过指定长度后标红。',{kind:'path'}],['按0.5米吸附。',{kind:'path',mode:'route',scale:2}],['称毛重减皮重再分级',{kind:'fulfillment',mode:'grading'}]])assert.doesNotThrow(()=>preserveOperations(text,plan));
});
