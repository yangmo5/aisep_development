import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {compileCollection,normalizeCollection} from '../server/core/collection-draft.mjs';
import {canStartCollection,withCollectionIntake} from '../server/core/collection-intake.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {materializeCandidate} from '../server/requirements/space/materialize.mjs';
import {executeRequirementAction} from '../server/requirements/simulator.mjs';

const plan=(...fields)=>({title:'登记表',record:'条目',fields,states:[],edit:true,remove:false});
const price={label:'价格',kind:'money'};
const count={label:'件数',kind:'integer'};
const normalize=(text,...fields)=>normalizeCollection(plan(...fields),text);

// Replay just the recorded extraction. A fallback must never contact a second model.
async function replay(text,content) {
  const packet={text,sourceBundle:{userMessages:[text]}};
  const workflow=withCollectionIntake({modelClient:{chat:async()=>({content})},
    prepareIntake:({text,shortcut})=>({fallback:true,text,shortcut})});
  const intake=await workflow.prepareIntake(packet);
  if(intake.fallback)return intake;
  assert.deepEqual(intake.questions,[]);
  assert.equal(intake.receipt.kind,'collection');
  return workflow.draft(packet);
}

function actions(draft) {
  const {space}=compileDraft(draft);
  const {specification:{model}}=materializeCandidate(space,{});
  return (op,input,state=space.base.defaults)=>executeRequirementAction(model,{
    entityId:'entity.collection',actionId:`action.collection.${op}`,actorRoles:['role.owner'],state,input,
  });
}

for(const sample of ['studio/default-Q','q3/control-Q'])test(`offline ${sample} opens the CSV prototype without a made-up price floor`,async()=>{
  const read=suffix=>readFileSync(new URL(`../../../proposal/evidence/2026-12-15-model-length/${sample}-${suffix}`,import.meta.url),'utf8');
  const text=JSON.parse(read('request.json')).messages.find(m=>m.role==='user').content;
  const content=read('response.txt');
  assert.equal(canStartCollection({text,quickPrototype:true}),true);
  const result=await replay(text,content);
  assert.ok(result.ok,JSON.stringify(result.shortcut));
  const {draft,meta:{collection}}=result;
  const clean=JSON.parse(content);
  delete clean.fields[1].min;
  assert.deepEqual(collection.discardedBounds,[{fieldId:'f2',label:clean.fields[1].label,key:'min',value:0.01,reason:'not_requested'}]);
  assert.equal(Object.hasOwn(collection.fields[1],'min'),false);
  assert.deepEqual(draft,compileCollection(text,normalizeCollection(clean,text)));
  assert.deepEqual(compileCollection(text,JSON.parse(JSON.stringify(collection))),draft);
  assert.equal(draft.presentation.effects[0].kind,'download.csv');
  assert.deepEqual(draft.presentation.effects[0].formats,[{fieldId:'f2',kind:'money',scale:2}]);
  const act=actions(draft);
  const added=act('add',{'add.f1':'杯','add.f2':0});
  assert.equal(added.status,'allowed');
  const edited=act('edit',{'edit.rowId':1,'edit.f1':'杯','edit.f2':-1},added.state);
  assert.equal(edited.status,'allowed');
  assert.equal(edited.state['field.collection.rows'][0].f2,-1);
});

test('unrequested model bounds remain auditable without changing the response or compiled guards',()=>{
  const text='登记工单编号、余量和费用。';
  const response=plan({label:'工单编号',kind:'text',max:80},{label:'余量',kind:'integer',min:0,max:600},{label:'费用',kind:'money',min:1});
  const original=structuredClone(response);
  const result=normalizeCollection(response,text);
  assert.deepEqual(response,original);
  assert.deepEqual(result.discardedBounds.map(b=>[b.fieldId,b.key,b.value]),[['f1','max',80],['f2','min',0],['f2','max',600],['f3','min',1]]);
  const clean=normalize(text,{label:'工单编号',kind:'text'},{label:'余量',kind:'integer'},{label:'费用',kind:'money'});
  assert.deepEqual(compileCollection(text,result),compileCollection(text,clean));
});

for(const [text,field] of [
  ['记录海拔，例如 -2.75 米。',{label:'海拔（米）',kind:'decimal',scale:2,min:2.75}],
  ['记录入场费，例如 0.01 元。',{label:'入场费',kind:'money',min:0.01}],
  ['Log distance, e.g. 2.375 km.',{label:'Distance (km)',kind:'decimal',scale:3,max:2.375}],
  ['2026 年记录件数。',{...count,max:2026}],
])test(`neither example data nor unrelated numbers authorize a bound for ${text}`,()=>{
  const result=normalize(text,field);
  assert.equal(result.fields[0].min,undefined);
  assert.equal(result.fields[0].max,undefined);
  assert.equal(result.discardedBounds?.length,1);
});

test('field-specific bounds survive missing model values, units and overlapping names',()=>{
  const text='登记原价、价、件数。原价至少 12.30 元，价低于 10 元，件数（正整数）。';
  const result=normalize(text,{label:'原价（元）',kind:'money'},{label:'价',kind:'money'},count);
  assert.deepEqual(result.fields.map(f=>[f.min,f.max]),[[1230,undefined],[undefined,999],[1,undefined]]);
  const other=normalize('记录件数（正整数）和价格。',count,{...price,min:0.01});
  assert.deepEqual(other.fields.map(f=>f.min),[1,undefined]);
  assert.equal(other.discardedBounds[0].fieldId,'f2');
});

test('an explicit cent floor is enforced on both create and update without a write on rejection',async()=>{
  const text='登记价格，价格最低 0.01 元，最多 5 元。';
  const result=await replay(text,JSON.stringify(plan({...price,min:0.01})));
  assert.ok(result.ok);
  assert.deepEqual(result.meta.collection.fields.map(f=>[f.min,f.max]),[[1,500]]);
  const act=actions(result.draft);
  assert.equal(act('add',{'add.f1':0}).status,'denied');
  const added=act('add',{'add.f1':1});
  assert.equal(added.status,'allowed');
  const changed=act('edit',{'edit.rowId':1,'edit.f1':500},added.state);
  assert.equal(changed.status,'allowed');
  for(const value of [0,501]) {
    const rejected=act('edit',{'edit.rowId':1,'edit.f1':value},changed.state);
    assert.equal(rejected.status,'denied');
    assert.deepEqual(rejected.state,changed.state);
  }
});

for(const [text,field,min,max] of [
  ['登记金额，金额必须为正数。',{label:'金额（元）',kind:'money'},1,undefined],
  ['记录件数，件数非负。',count,0,undefined],
  ['记录温差，温差至少 -2.5 度，最多 0 度。',{label:'温差（度）',kind:'decimal',scale:1,min:-2.5,max:0},-25,0],
  ['记录件数，件数 >= 0，件数 < 12。',count,0,11],
  ['Record price. Price must be greater than 0.01 yuan.',{label:'Price',kind:'money'},2,undefined],
  ['登记价格，允许负数和零。',{...price,min:0.01},undefined,undefined],
  ['记录价格（允许为零）。',{...price,min:0.01},undefined,undefined],
  ['登记价格，价格按文本保存。',{...price,min:0.01},undefined,undefined],
])test(`preserve exact sign, scale and inclusivity for ${text}`,()=>{
  const {fields:[value]}=normalize(text,field);
  assert.deepEqual([value.min,value.max],[min,max]);
  if(text.includes('文本'))assert.equal(value.kind,'text');
});

for(const [text,...fields] of [
  ['登记价格，价格不得为零。',price],
  ['登记价格，价格最低 0.001 元。',price],
  ['登记价格，价格最低 10 元，最高 5 元。',price],
  ['登记价格，价格必须是正数，也允许为零。',{...price,min:0.01}],
  ['登记价格，价格最低 10 元或 20 元。',{...price,min:10}],
  ['登记价格，价格为文本，价格至少 1 元。',price],
  ['登记价格（元），价格最低 1 分。',{...price,min:1}],
  ['登记价格（积分），价格最低 1 元。',{...price,min:1}],
  ['登记价格和运费，最低 5 元。',{...price,min:5},{label:'运费',kind:'money'}],
  ['登记价格和运费，运费不能超过价格。',price,{label:'运费',kind:'money'}],
  ['登记价格和件数，件数大于 2 时价格至少 10 元。',{...price,min:10},count],
  ['登记价格，价格至少 -5 元。',{...price,min:5}],
])test(`send the original unresolved condition to full intake for ${text}`,async()=>{
  const result=await replay(text,JSON.stringify(plan(...fields)));
  assert.equal(result.fallback,true);
  assert.equal(result.text,text);
});

test('a sample does not cancel an independent rule or lend its value to another input',()=>{
  const text='登记售价、成本。售价最多 100 元，例如 28.50 元，成本至少 0 元。';
  const result=normalize(text,{label:'售价',kind:'money',min:28.5,max:100},{label:'成本',kind:'money',max:100});
  assert.deepEqual(result.fields.map(f=>[f.min,f.max]),[[undefined,10000],[0,undefined]]);
  assert.deepEqual(result.discardedBounds.map(b=>[b.fieldId,b.key,b.value]),[['f1','min',28.5],['f2','max',100]]);
});

for(const [text,field,kind,min,max] of [
  ['记录单价（元）不得低于 0.01 元。',{label:'单价',kind:'money'},'money',1,undefined],
  ['登记价格，最低价为 1.25 元。',price,'money',125,undefined],
  ['记录水温，允许负数和零。',{label:'水温（℃）',kind:'decimal',scale:2,min:0},'decimal',undefined,undefined],
  ['Log temperature. Temperature may be negative or zero.',{label:'Temperature',kind:'decimal',scale:1,min:0},'decimal',undefined,undefined],
  ['登记价格，价格不设下限。',{...price,min:0.01},'money',undefined,undefined],
  ['登记价格，价格不能为负值。',price,'money',0,undefined],
  ['登记价格（分），最低为 2 分。',{...price,min:2},'integer',2,undefined],
  ['登记价格，按整数积分计价，价格不得低于 1 积分。',price,'integer',1,undefined],
  ['登记日期和件数，日期如 2026-12-15。',{...count,max:12},'integer',undefined,undefined],
  ['记录重量（千克），重量须大于 0，最多 2.75 千克。',{label:'重量（千克）',kind:'decimal',scale:2},'decimal',1,275],
])test(`resolve units and signed input independently of a price default for ${text}`,()=>{
  const {fields:[value]}=normalize(text,field);
  assert.deepEqual([value.kind,value.min,value.max],[kind,min,max]);
});

for(const [text,...fields] of [
  ['记录价格，不能填 0。',price],
  ['登记价格，只收 5 到 10 元。',price],
  ['登记价格，价格限 20 元以内。',{...price,max:20}],
  ['登记价格，要求是 0.05 元的倍数。',{...price,min:0.05}],
  ['记录价格，价格不接受负值。',price],
  ['登记价格和运费，运费要比价格低。',price,{label:'运费',kind:'money'}],
  ['记录单价，会员单价不得低于 20 元。',{label:'单价',kind:'money',min:20}],
  ['登记价格，统一固定为 10 元。',price],
  ['登记价格，价格 1 元到 8 元之间。',price],
  ['登记件数，件数不为 0。',count],
  ['登记件数，件数不能是小数，至少 0.5。',count],
  ['记录价格，价格最多 0 元。',{...price,max:5}],
  ['登记价格，价格最低 5 元。',{...price,min:0.01}],
  ['登记价格（分），价格至少 0.5 分。',price],
  ['登记数量和运费，数量至少 1 元。',{label:'数量',kind:'integer'},{label:'运费',kind:'money'}],
  ['记录售价（正数），售价不设下限。',{label:'售价',kind:'money'}],
])test(`do not weaken unresolved or inconsistent input for ${text}`,()=>{
  assert.throws(()=>normalize(text,...fields),/detailed requirements workflow/u);
});

for(const [text,label] of [
  ['记录样本名称和摄氏温度，温度允许负数和小数。','温度（℃）'],
  ['记录样本名称和摄氏温度，温度允许负数和小数。','摄氏温度（℃）'],
  ['记录样本名称和摄氏温度，摄氏温度允许负数和小数。','温度（℃）'],
  ['记录样本名称和读数，允许负数和小数。','传感器读数（伏）'],
  ['记录样本名称和实测海拔，海拔支持负数、小数和零。','实测海拔（米）'],
  ['记录样本名称和重量变化，重量变化可填小数和负数。','重量变化（千克）'],
  ['记录样本名称和偏差，允许负数和小数。','测量偏差（毫米）'],
])test(`a signed decimal request accepts zero and signed fractions for ${label} in ${text}`,async()=>{
  const fields=[{label:'样本名称',kind:'text'},{label,kind:'decimal',scale:2,min:0}];
  const result=await replay(text,JSON.stringify(plan(...fields)));
  assert.ok(result.ok,JSON.stringify(result.shortcut));
  const {collection}=result.meta;
  assert.deepEqual(collection.fields[1],{id:'f2',label,kind:'decimal',scale:2,required:true});
  assert.equal(collection.discardedBounds[0].fieldId,'f2');
  assert.deepEqual(result.draft.presentation.effects[0].formats,[{fieldId:'f2',kind:'decimal',scale:2}]);
  const act=actions(result.draft);
  for(const value of [-125,0,25]) {
    const added=act('add',{'add.f1':'A','add.f2':value});
    assert.equal(added.status,'allowed');
    assert.equal(added.state['field.collection.rows'][0].f2,value);
  }
});

test('abbreviated measurements may identify one of several quantities but cannot pick an ambiguous or incompatible field',()=>{
  const inside={label:'室内温度（℃）',kind:'decimal',scale:2};
  const outside={...inside,label:'室外温度（℃）'};
  const altitude={...inside,label:'海拔（米）'};
  const text='记录室内温度和海拔，温度允许负数和小数，海拔至少 1 米。';
  assert.deepEqual(normalize(text,{...inside,min:0},altitude).fields.map(f=>f.min),[undefined,100]);
  for(const [message,...fields] of [
    ['记录室内温度和室外温度，温度允许负数和小数。',inside,outside],
    ['记录室内温度和海拔，允许负数和小数。',inside,altitude],
    ['记录海拔，温度允许负数和小数。',altitude],
    ['记录海拔，海拔允许负数和小数，海拔必须非负。',altitude],
    ['记录件数，件数允许负数和小数。',count],
  ])assert.throws(()=>normalize(message,...fields),/detailed requirements workflow/u,message);
});

for(const [intent,label] of [['比较重量','重量（克）'],['比较大小','大小'],['比较高度','高度（米）'],['比较价格高低','价格'],['比较不同样本的高度差','高度（米）']])test(`a visualization can ${intent} without imposing an inequality`,()=>{
  const text=`记录每个样本的名称和${label}，用柱状图${intent}。`;
  const result=normalize(text,{label:'名称',kind:'text'},{label,kind:label==='价格'?'money':'integer',min:1});
  assert.equal(result.fields[1].min,undefined);
  assert.equal(result.discardedBounds.length,1);
});
test('a display comparison does not hide a separate cross-field requirement',()=>{
  const fields=[{label:'高度',kind:'integer'},{label:'宽度',kind:'integer'}];
  for(const text of ['记录高度和宽度，比较高度，高度必须比宽度高。','记录高度和宽度，宽度比高度小。'])
    assert.throws(()=>normalize(text,...fields),/detailed requirements workflow/u);
});

test('comparison charts, example markers and measurement names are not relational constraints',()=>{
  const fields=[{label:'名称',kind:'text'},{label:'高度（米）',kind:'decimal',scale:2}];
  for(const request of ['做一张横向条形图对比高度。','用图对比不同样本的高低。','比如小树 2.35 米。','用柱状图比较高度。']) {
    const result=normalize('登记样本名称和高度，'+request,...fields);
    assert.equal(result.fields[1].kind,'decimal');
    assert.equal(result.fields[1].max,undefined);
  }
});

test('affordances are compatible with an explicit zero currency value and a unique numeric reading',()=>{
  const result=normalize('登记价格，价格允许为 0 元。',{...price,min:0.01});
  assert.equal(result.fields[0].min,undefined);
  const text='记录样本名称和风速变化，数值允许负数和小数。';
  const wind={label:'风速变化（米/秒）',kind:'decimal',scale:2};
  assert.equal(normalize(text,{label:'样本名称',kind:'text'},wind).fields[1].kind,'decimal');
  assert.throws(()=>normalize(text,wind,{label:'气压',kind:'decimal'}),/detailed requirements workflow/u);
});

test('strict numeric intent cannot disappear at a punctuation or quantity boundary',()=>{
  for(const condition of ['价格 != 0','价格不等于 0','价格必须为 0','价格必须等于零','价格必须是 10 元的倍数',
    '价格取值为 0 或 1','价格至少 1,000 元','价格必须保留三位小数','价格比成本高','价格至少 1 元，或者 2 元']) {
    assert.throws(()=>normalize(`登记价格，${condition}。`,price),/detailed requirements workflow/u,condition);
  }
});

test('a decimal example belongs to the named quantity, not all other measurements',()=>{
  const fields=normalize('登记高度、重量和价格。高度是整数，重量例如 2.375 千克，价格例如 0.01 元。',
    {label:'高度（米）',kind:'integer'},{label:'重量（千克）',kind:'decimal',scale:2},price).fields;
  assert.deepEqual(fields.map(f=>[f.kind,f.scale]),[['integer',undefined],['decimal',3],['money',undefined]]);
  const other=normalize('登记价格和距离，价格例如 16.50 元。',price,{label:'距离（米）',kind:'integer'});
  assert.equal(other.fields[1].kind,'integer');
});

test('negative permissions cannot reverse prohibitions or erase nonzero constraints',()=>{
  for(const clause of ['不允许负数','不允许填负数','不能为负数','不能是负值','非负数'])
    assert.equal(normalize(`登记件数，件数${clause}。`,count).fields[0].min,0,clause);
  for(const clause of ['不能为零','不能为0','禁止零值','不得为 0','非零','不能为负数或零'])
    assert.throws(()=>normalize(`登记件数，件数${clause}。`,count),/detailed requirements workflow/u,clause);
});

test('minimum and maximum values are directional and currency remains in major units',()=>{
  const text='登记价格，价格最小值为 0.01 元，最大值 25 元。';
  const {fields:[field]}=normalize(text,{...price,min:0.01,max:25});
  assert.deepEqual([field.min,field.max],[1,2500]);
});

test('an unqualified measurement cannot contradict a stated unit or attach to one of two possible owners',()=>{
  const temperature={label:'温度（℉）',kind:'decimal',scale:2};
  assert.throws(()=>normalize('记录摄氏温度，温度允许负数和小数。',temperature),/detailed requirements workflow/u);
  assert.throws(()=>normalize('记录摄氏温度和华氏温度，温度允许负数和小数。',temperature,{...temperature,label:'温度（℃）'}),/detailed requirements workflow/u);
});
test('precision in a signed-value allowance must match the actual measurement scale',()=>{
  const field={label:'摄氏温度（℃）',kind:'decimal',scale:2};
  for(const words of ['负数和两位小数','2位小数和零','负数、零及二位小数'])
    assert.equal(normalize(`记录摄氏温度，温度允许${words}。`,field).fields[0].scale,2);
  for(const words of ['负数和三位小数','一位小数','负数和0位小数'])
    assert.throws(()=>normalize(`记录摄氏温度，温度允许${words}。`,field),/detailed requirements workflow/u);
});
