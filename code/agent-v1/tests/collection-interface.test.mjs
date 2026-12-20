import {test} from 'node:test';
import assert from 'node:assert/strict';
import {collectionExample,formatMoney,readCollectionValue,visibleRows,collectionMatches,totalsFor} from '../ui/studio/collection-prototype.js';

const money={id:'f1',label:'金额',kind:'money',required:true,min:1};
const title={id:'f2',label:'标题',kind:'text',required:true,max:3};
const rows=[{rowId:1,f1:10,f2:'Book',status:'已完成'},{rowId:2,f1:20,f2:'Pen',status:'未完成'}];
test('money is exact minor units and totals follow filtered rows',()=>{
  assert.equal(readCollectionValue(money,'1.20'),120);
  assert.equal(readCollectionValue(money,'0.10'),10);
  for(const value of ['1.212','1e2','-0.1','   ','0.00','5元','99999999999999999999'])assert.throws(()=>readCollectionValue(money,value));
  assert.equal(formatMoney(1000),'10.00');
  assert.equal(formatMoney(totalsFor(rows,money)),'0.30');
  assert.equal(formatMoney(totalsFor([{f1:Number.MAX_SAFE_INTEGER},{f1:2}],money)),'90071992547409.93');
  assert.deepEqual(visibleRows(rows,[money,title],' booK ','已完成'),[rows[0]]);
  assert.equal(totalsFor(visibleRows(rows,[money,title],'','未完成'),money),20n);
  assert.equal(visibleRows(rows,[title],'Book','未完成').length,0);
});
test('collection inputs follow native text, date and number semantics',()=>{
  assert.equal(readCollectionValue(title,'  测试😀 '),'  测试😀 ');
  assert.throws(()=>readCollectionValue(title,'  '));assert.throws(()=>readCollectionValue(title,'abc😀'));
  assert.equal(readCollectionValue({...title,required:false},''),'');
  assert.equal(readCollectionValue({kind:'date',required:true},'2024-02-29'),'2024-02-29');
  assert.throws(()=>readCollectionValue({kind:'date'},'2023-02-29'));
  assert.throws(()=>readCollectionValue({kind:'integer',min:1},'1.5'));
  assert.throws(()=>readCollectionValue({kind:'choice',options:['a','b']},'c'));
  assert.equal(readCollectionValue({kind:'choice',options:['a','b'],required:false},''),'');
  assert.throws(()=>readCollectionValue({kind:'choice',options:['a','b'],required:true},''));
});
test('a mismatched action or field projection uses the full trial controls',()=>{
  const plan={fields:[money],states:[],edit:false,remove:false};
  const data={commands:[{id:'action.collection.add',inputs:[{id:'add.f1',type:'integer'}]}],queries:[{id:'query.collection.list',columns:[{id:'rowId'},{id:'f1'}]}]};
  assert.ok(collectionMatches(plan,data));
  assert.ok(!collectionMatches({...plan,edit:true},data));
  assert.ok(!collectionMatches({...plan,fields:[title]},data));
  assert.ok(!collectionMatches({...plan,fields:[{...money,kind:'text'}]},data));
});
test('a live calculation renders only when its read-only query column is available',()=>{
  const plan={fields:[money],states:[],edit:false,remove:false,calculation:{id:'result',kind:'money'}};
  const data={commands:[{id:'action.collection.add',inputs:[{id:'add.f1',type:'integer'}]}],queries:[{id:'query.collection.list',columns:[{id:'rowId'},{id:'f1'}]}]};
  assert.equal(collectionMatches(plan,data),false);
  data.queries[0].columns.push({id:'result'});assert.equal(collectionMatches(plan,data),true);
});
test('live previews keep cents and expression order and reject unsafe intermediate results',async()=>{
  const view=await import('../ui/studio/collection-prototype.js');
  const expr=['*',['-','f1','f2'],'f3'];
  assert.equal(typeof view.calculatedValue,'function');
  assert.equal(view.calculatedValue(expr,{f1:100,f2:101,f3:3}),-3);
  assert.equal(view.calculatedValue(['-','f1',['-','f2','f3']],{f1:100,f2:101,f3:3}),2);
  assert.throws(()=>view.calculatedValue(['*',['*','f1','f2'],'f3'],{f1:Number.MAX_SAFE_INTEGER,f2:2,f3:0}));
});
test('a single unambiguous text limit can be previewed from a sentence without swallowing wider requests',async()=>{
  const {parseTextLimit}=await import('../ui/shared/text-limit-request.js');
  const fields=[{id:'f1',label:'标题',kind:'text'},{id:'f2',label:'Title',kind:'text'},{id:'f3',label:'份数',kind:'integer'}];
  assert.equal(typeof parseTextLimit,'function');
  for(const [request,field] of [['把标题上限改成 12 字。','f1'],['请将「标题」限制在12个字以内','f1'],['标题最多12字','f1'],['Limit title to 12 characters.','f2'],['Set the Title limit to 12 characters','f2']]){
    assert.deepEqual(parseTextLimit(request,fields),{field,max:12,request},request);
  }
  for(const message of ['把标题最多改成 12 字，再增加作者','标题至少 12 字','标题最多 0 字','标题最多 4001 字','标题 12','份数最多 12 字','不要把标题上限改为12字','标题最多 12 字吗？','title <= 12 words'])assert.equal(parseTextLimit(message,fields),null,message);
  assert.equal(parseTextLimit('Limit Title to 7 characters',[...fields,{...fields[1],id:'f4',label:'TITLE'}]),null);
});

test('pasting spreadsheet rows validates headers, entire dates, text limits and cent amounts before saving',async()=>{
  const {readCollectionRows}=await import('../ui/studio/collection-prototype.js');
  assert.equal(typeof readCollectionRows,'function');
  const fields=[{kind:'text',label:'名称',id:'f1',max:4,required:true},{kind:'money',id:'f2',label:'金额',min:1},{kind:'date',id:'f3',label:'日期'}];
  assert.deepEqual(readCollectionRows('名称\t金额\t日期\r\n🍀\t1.01\t2028-02-29\r\n小花\t0.1\t\r\n',fields),
    [{'add.f1':'🍀','add.f2':101,'add.f3':'2028-02-29'},{'add.f1':'小花','add.f2':10,'add.f3':''}]);
  assert.deepEqual(readCollectionRows('开会\n买花\n',fields.slice(0,1)),[{'add.f1':'开会'},{'add.f1':'买花'}]);
  for(const bad of ['花\t1.001\t','花\t1\t2027-02-29','超出长度了\t1\t','花\t2\t\textra','花\t2','\t2\t']){
    assert.throws(()=>readCollectionRows('花\t1.01\t\n'+bad,fields),/Row 2/);
  }
  assert.throws(()=>readCollectionRows('金额\t名称\t日期\n1\t花\t',fields));
  assert.throws(()=>readCollectionRows('花\t1.01\t\n叶\t2\t',fields,false,1));
});

test('prototype example values fit the input contract without a model or a business write',()=>{
  const today=new Date(2026,11,14,0,1);
  const fields=[
    [{kind:'text',label:'标题',max:1},'示'],
    [{kind:'text',label:'Task'},'Sample Task'],
    [{kind:'choice',options:['未分配','自取']},'未分配'],
    [{kind:'date'},'2026-12-14'],
    [{kind:'integer',min:5},5],
    [{kind:'integer',max:0},0],
    [{kind:'money',max:25},25],
    [{kind:'money',min:2501},2501]
  ];
  for(const [field,value] of fields){
    const example=collectionExample(field,today);
    assert.equal(readCollectionValue({...field,required:true},example),value);
  }
});

test('an exact selection is typed, accepts several values, and intersects text and status',()=>{
  const field={id:'zone',kind:'text',label:'Zone'},label={id:'label',kind:'text',label:'Label'};
  const rows=[{zone:'5',label:'x',status:'first'},{zone:'15',label:'5',status:'first'},{zone:'',label:'x',status:'first'},{zone:'5',label:'x',status:'last'}];
  const pick=(values,search='',status='')=>visibleRows(rows,[field,label],search,status,field,values);
  assert.deepEqual(pick(['5'],'x','first'),[rows[0]]);
  assert.deepEqual(pick(['5','']),[rows[0],rows[2],rows[3]]);assert.deepEqual(pick([]),rows);
  assert.deepEqual(visibleRows([{x:0},{x:10}],[{id:'x',kind:'integer'}],'','',{id:'x',kind:'integer'},[0]),[{x:0}]);
});
