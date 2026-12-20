import test from 'node:test';import assert from 'node:assert/strict';
const data={mode:'role',roleId:'reader',roles:[{id:'reader',name:'Reader'},{id:'staff',name:'Staff'}],queries:[{id:'q',name:'List',allowedRoles:['staff','reader'],columns:[{id:'closed',type:'bool',name:'Closed'},{id:'id',type:'text',name:'ID'}]}],linkedRecords:{tables:[{queryId:'q',key:'id',columns:['id','closed'],rows:[{id:1,closed:true},{id:2,closed:false}],related:[]}]}};
test('default filters use authorized columns and apply only to the reviewed role, without changing the source',async()=>{
 const {displayRequest,displayTable}=await import('../agent-v1/ui/shared/linked-display.js');
 assert.equal(displayRequest('读者默认只看还未关闭的条目，其他人仍看全部。',data),'filter');
 for(const t of ['禁止看到已关闭的内容','员工默认只看到自己的报告','默认只看未关闭的通知，并删除其它项','Only admins can edit records'])assert.equal(displayRequest(t,data),null);
 const table=data.linkedRecords.tables[0],rule={kind:'filter',roleId:'reader',queryId:'q',column:'closed',value:false};
 assert.deepEqual(displayTable(table,data,rule).rows,[{id:2,closed:false}]);
 assert.equal(displayTable(table,{...data,roleId:'staff'},rule),table);assert.equal(table.rows.length,2);
 assert.equal(displayTable(table,data,{...rule,column:'hidden'}),table);assert.equal(displayTable(table,data,{...rule,queryId:'old'}),table);
});
test('model receives the public shape only and cannot grant a permission or pick a missing role or column',async()=>{
 const {inferFilter}=await import('../agent-v1/server/core/linked-display-change.mjs');const text='读者默认只看未关闭的条目。';
 const valid={roleId:'reader',column:'closed',value:false};
 for(const answer of [valid,{...valid,column:'id'},{...valid,roleId:'other'},{...valid,write:true},{...valid,value:'false'}]){
  const modelClient={async chat(messages){const packet=JSON.parse(messages[1].content);assert.equal(packet.rows,undefined);assert.ok(!JSON.stringify(packet).includes('"id":1'));return {content:JSON.stringify(answer)};}};
  const call=inferFilter({modelClient,data,text});if(answer===valid)assert.equal((await call).rule.value,false);else await assert.rejects(call);
 }
});
test('a count must refer to the visible parent and its one related list',async()=>{
 const {displayRequest}=await import('../agent-v1/ui/shared/linked-display.js');
 const d=structuredClone(data);d.queries[0].name='展位';d.queries.push({id:'child',name:'参展作品'});
 d.linkedRecords.tables[0].related=[{queryId:'child'}];
 for(const text of ['在展位列表显示各自的作品数量。','请在展位列表显示参展作品总数。'])assert.equal(displayRequest(text,d),'count');
 for(const text of ['在展位列表显示各自的员工数量。','在展位列表显示获奖作品数量。','在店铺列表显示各自的作品数量。','在展位列表显示作品数量，同时按名称排序。',null,{}])assert.equal(displayRequest(text,d),null);
});
