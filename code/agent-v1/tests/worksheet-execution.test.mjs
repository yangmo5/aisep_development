import test from 'node:test';
import assert from 'node:assert/strict';
import {worksheetDraft} from '../server/core/worksheet-draft.mjs';
import {sheetValues,inputUnits} from '../server/requirements/space/worksheet.mjs';
const request='单价乘数量打折后保底30元。折扣0到100，数量正整数，单价非负。';
const quote={kind:'worksheet',title:'小报价器',inputs:[{key:'price',label:'单价',min:0},{key:'qty',label:'数量',whole:true,min:1},{key:'disc',label:'折扣率',min:0,max:100}],
 outputs:[{key:'discounted',label:'折后金额',formula:'round(price*qty*disc/100,2)',digits:2},{key:'final',label:'应收',formula:'max(discounted,30)',digits:2}],
 checks:['price < 0','qty < 1','disc < 0','disc > 100'].map((condition,i)=>({condition,message:['单价不能为负','数量正整数','折扣不能为负','折扣不可超过100'][i]}))};
const units=row=>Object.fromEntries(Object.entries(row).map(([k,v])=>[k,inputUnits(v)]));
test('a redundant rejectWhen that is exactly the complement of a declared bound cannot disable every calculation',()=>{
 const before=structuredClone(quote);const result=worksheetDraft(request,quote);const plan=result.meta.surface;
 const amount=(price,qty,disc)=>sheetValues(plan,units({price,qty,disc})).text.final;
 assert.equal(amount(8,2,90),'30.00');assert.equal(amount(10,3,100),'30.00');assert.equal(amount(37.65,1,90),'33.89');
 for(const row of [[-1,1,25],[1,0,25],[5,1.5,100],[4,2,-1],[4,2,101]])assert.throws(()=>amount(...row));
 assert.deepEqual(quote,before);assert.equal(result.meta.calculationCheck.normalized.length,4);
 assert.equal(result.meta.calculationCheck.verified,true);
});
test('per-field bounds have no authority to remove cross-field comparisons or alter strict boundaries',()=>{
 const paired={kind:'worksheet',title:'剩余长度',inputs:[{key:'length',label:'长度',min:0},{key:'cut',label:'截取量',min:0}],outputs:[{key:'left',label:'余量',formula:'length-cut'}],checks:[
  {condition:'0 > cut',message:'不能为负'}, {condition:'length > 0',message:'必须大于零'}, {condition:'cut <= length',message:'不能切太长'}]};
 const {meta}=worksheetDraft('从板材中截下指定长度。',paired);
 const amount=(length,cut)=>sheetValues(meta.surface,units({length,cut})).text.left;
 assert.equal(amount(5,2),'3.00');assert.equal(amount(5,5),'0.00');assert.throws(()=>amount(0,0),/必须大于零/);assert.throws(()=>amount(3,4),/不能切太长/);
 assert.equal(meta.calculationCheck.normalized.length,1);
});
test('a stored-row scenario alone cannot accept an impossible calculation or a conflicting example',()=>{
 for(const condition of ['qty < 0','qty > qty','price+disc < -1'])assert.throws(()=>worksheetDraft(request,{...quote,checks:[{condition,message:'无法使用'}]}));
 assert.throws(()=>worksheetDraft(request,{...quote,checks:[],examples:[{inputs:{price:8,qty:2,disc:90},outputs:{final:'14.40'}}]}));
 const {meta}=worksheetDraft(request,{...quote,checks:[],examples:[{inputs:{price:8,qty:2,disc:90},outputs:{final:30}}]});
 assert.equal(meta.calculationCheck.examples,1);assert.equal(meta.surface.examples,undefined);
});
test('a valid but non-default trial value works even when all initial samples miss a narrow interval',()=>{
 const design={kind:'worksheet',title:'相位偏移',inputs:[{key:'angle',label:'角度',min:0,max:90}],outputs:[{key:'offset',label:'偏移',formula:'angle-37.5'}],checks:[{condition:'angle==37.5',message:'请设为基准角'}]};
 const {draft}=worksheetDraft('按基准角 37.5 度校正。',design);
 assert.equal(draft.scenarios[0].steps[0].input['run.angle'],37500);
});
import {worksheet} from '../server/requirements/space/worksheet.mjs';
test('limits show only when the actual calculation used a constant floor or ceiling, independent of syntax and rounding',()=>{
 const plan={kind:'worksheet',inputs:[{key:'a',label:'原值'},{key:'b',label:'比较值'}],outputs:[
  {key:'bottom',label:'最低',formula:'max(a,30)',digits:2},{key:'top',label:'最高',formula:'min(40, a)',digits:2},
  {key:'pair',label:'较高值',formula:'max(a,b)',digits:2},{key:'nested',label:'非最终值',formula:'max(30,a)+7',digits:2}]};
 const levels=a=>worksheet(plan,[units({a,b:100})]).entries[0].limits??[];
 assert.deepEqual(levels(29.999),[{key:'bottom',type:'min',value:'30'}]);assert.deepEqual(levels(30),[]);
 assert.deepEqual(levels(39.999),[]);assert.deepEqual(levels(41),[{key:'top',type:'max',value:'40'}]);
});
test('optional display hints bind only actual results or bounded inputs and leave trial amounts unchanged',()=>{
 const {meta}=worksheetDraft(request,{...quote,display:{primary:'discounted',sliders:['disc','price','notes'],accent:'#563cca',actions:['approve']}});
 assert.deepEqual(meta.surface.display,{primary:'discounted',sliders:['disc'],accent:'#563cca'});
 assert.equal(sheetValues(meta.surface,units({price:50,qty:3,disc:60})).text.final,'90.00');
 const other=worksheetDraft(request,{...quote,display:{primary:'discounts',sliders:'download',accent:'red'}});
 assert.equal(other.meta.surface.display,undefined);
});
test('a proven inclusive assertion can supply a slider endpoint without dropping the assertion or nonempty questions',()=>{
 const design={kind:'worksheet',title:'Ratio',ask:[],inputs:[{key:'pct',label:'Fraction',min:0}],outputs:[{key:'left',label:'Left',formula:'100-pct'}],
   checks:[{condition:'100 >= pct',message:'Above limit'}],display:{sliders:['pct']}};
 const {meta}=worksheetDraft('Percentage slider, 0 to 100.',design);
 assert.equal(meta.surface.inputs[0].max,100);assert.equal(meta.surface.checks.length,1);assert.deepEqual(meta.surface.display.sliders,['pct']);
 assert.throws(()=>sheetValues(meta.surface,units({pct:100.01})));
 assert.equal(design.inputs[0].max,undefined);assert.throws(()=>worksheetDraft('Percentage slider',{...design,ask:['Which unit?']}));
 const strict=worksheetDraft('below 100',{...design,checks:[{condition:'100 > pct',message:'Too high'}]});
 assert.equal(strict.meta.surface.display,undefined);assert.throws(()=>sheetValues(strict.meta.surface,units({pct:100})));
});
test('only a rounded intermediate actually used downstream has a calculation precision explanation',()=>{
 const cfg={kind:'worksheet',inputs:[{key:'surface',label:'Base'}],outputs:[{key:'area',label:'Area',formula:'surface-1',digits:2},
  {key:'units',label:'Units',formula:'ceil(area/6)',digits:0},{key:'share',label:'Share',formula:'area/7',digits:1}]};
 const trial=x=>worksheet(cfg,[units({surface:x})]).entries[0];
 assert.deepEqual(trial(19.001).precision,{area:'18.001'});assert.deepEqual(trial(19).precision??{},{});
 assert.equal(trial(19.001).text.units,'4');assert.equal(trial(19).text.units,'3');
});
import {worksheetFormula} from '../ui/studio/trial-guide.js';
test('current understanding gives the same business explanation for explicit rounding and caps as the calculator',()=>{
 const zh=cn=>cn,en=(_,text)=>text;
 assert.match(worksheetFormula(quote,'max(discounted,30)',zh),/折后金额.*最低 30/);
 assert.match(worksheetFormula(quote,'min(45, price*qty)',en),/单价.*数量.*maximum 45/);
 assert.match(worksheetFormula(quote,'round(price*qty*disc/100,2)',zh),/单价.*数量.*四舍五入.*2 位小数/);
 assert.doesNotMatch(worksheetFormula(quote,'min(price,qty)',zh),/最高|最低/);
 assert.doesNotMatch(worksheetFormula(quote,'max(price,30)*qty',zh),/最低/);
});
test('a reversed inclusive comparison cannot reduce an editable range to the single boundary',()=>{
 for(const condition of ['price <= 0','0 >= price','disc >= 100'])assert.throws(()=>worksheetDraft(request,{...quote,checks:[{condition,message:'价格不合规'}]}));
 const item={...quote,inputs:quote.inputs.map(f=>f.key==='price'?{...f,initial:80}:f),checks:[{condition:'price <= 40',message:'最多 40'}]};
 assert.throws(()=>worksheetDraft(request,item));
});
test('a cap and rounding preserve the binding limit through the outer calculation but arithmetic consumes it',()=>{
 const plan={kind:'worksheet',inputs:quote.inputs,checks:[],outputs:[{key:'final',label:'应收',formula:'round(min(max(price*qty*0.9,30),500),0)',digits:0}]};
 const attempt=price=>sheetValues(plan,units({price,qty:2,disc:90}));
 assert.deepEqual(attempt(8).limits,[{key:'final',type:'min',value:'30'}]);assert.deepEqual(attempt(400).limits,[{key:'final',type:'max',value:'500'}]);
 assert.deepEqual(attempt(20).limits,[]);assert.equal(attempt(20.42).text.final,'37');
 assert.match(worksheetFormula(plan,plan.outputs[0].formula,zh=>zh),/单价.*最低 30.*最高 500.*四舍五入.*整数/);
 assert.doesNotMatch(worksheetFormula(plan,'max(price,30)+min(qty,2)',zh=>zh),/最低|最高/);
});
test('journal examples bind an explicit service day across a price change',()=>{
 const design={kind:'worksheet',title:'时长收费',inputs:[{key:'hours',label:'小时',min:0}],outputs:[{key:'cost',label:'费用',formula:'hours*2'}],journal:{item:'工单',date:'使用日',remove:true},
   rateSchedule:[{factor:'hours',output:'cost',from:'2026-12-01',was:'2',now:'3',dayLabel:'使用日'}]};
 const example=(day,cost)=>({day,inputs:{hours:2},outputs:{cost}});
 assert.equal(worksheetDraft('按天计价',{...design,examples:[example('2026-11-30',4),example('2026-12-01',6)]}).meta.calculationCheck.examples,2);
 assert.throws(()=>worksheetDraft('按天计价',{...design,examples:[example('2026-11-31',4)]}));
});
