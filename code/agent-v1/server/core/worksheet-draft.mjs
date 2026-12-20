import {interaction,at,flag,pathOf,between} from './interaction-kit.mjs';
import {requireShape,compare,col,read,when,update,input,int,str,insert} from './process-kit.mjs';
import {checkCalculation,boundedInputs} from './worksheet-execution.mjs';
import {inputUnits,validateSheet} from '../requirements/space/worksheet.mjs';

// Store only user inputs in thousandths. Calculations are a pure projection
// of the authorized rows, including any inventory counts in recorded order.
export function worksheetDraft(text,{title,examples,display,...design}){
  const plan={...design,checks:design.checks??[],outputs:design.outputs?.map(f=>({digits:2,...f}))};
  // A request to show the date can omit its caption. Only the positive
  // boolean has an unambiguous equivalent in a dated journal.
  if(plan.journal?.date===true)plan.journal={...plan.journal,date:/\p{Script=Han}/u.test(text)?'日期':'Date'};
  if(Array.isArray(plan.ask)&&!plan.ask.length)delete plan.ask;
  requireShape(validateSheet(plan));
  const sample={id:'first',name:'A',...(plan.journal?{day:20200}:{}),...Object.fromEntries((plan.notes??[]).map((_,i)=>['memo'+i,'']))};
  const calculationCheck=checkCalculation(plan,sample,examples);
  plan.inputs=boundedInputs(plan);
  requireShape(validateSheet(plan));
  if(display){
    const look={};
    if(plan.outputs.some(f=>f.key===display.primary))look.primary=display.primary;
    if(typeof display.accent==='string'&&/^#[a-f\d]{6}$/iu.test(display.accent))look.accent=display.accent;
    const sliders=plan.inputs.filter(f=>Number(f.min)<Number(f.max)&&Array.isArray(display.sliders)&&display.sliders.includes(f.key));
    if(sliders.length)look.sliders=sliders.map(f=>f.key);
    if(Object.keys(look).length)plan.display=look;
  }
  // Canonical RDL documents store decimal literals as text, never floats.
  plan.inputs=plan.inputs.map(f=>Object.fromEntries(Object.entries(f).map(([k,v])=>[k,typeof v==='number'&&!Number.isInteger(v)?String(v):v])));
  if(plan.band)plan.band={...plan.band,min:String(plan.band.min),max:String(plan.band.max)};
  const zh=/\p{Script=Han}/u.test(text),names=plan.outputs.map(f=>f.label).join(zh?'、':', ');
  const {tr,id,list,command,test,finish,add}=interaction(text,{title,...plan},zh?`输入参数后试算${names}，确认后保存原值和方案。`:`Estimate ${names}. Save the original values with each confirmed plan.`);
  const num=(id,label)=>col(id,label,'integer'),columns=plan.inputs.map(f=>num(f.key,f.label)),name=col('name',tr('方案名称','Plan name'));
  const notes=(plan.notes??[]).map((label,i)=>col('memo'+i,label));
  const dates=plan.journal?[num('day',plan.journal.date)]:[];
  const edition=plan.formulaHistory?.length??plan.rateSchedule?.length,versions=edition?[num('rateEdition',tr('计价版本','Rate edition'))]:[];
  const extra=plan.pendingFlag?[columns.pop()]:[];
  list('rows',plan.journal?.item??tr('方案','Estimates'),[name,...dates,...columns,...notes,col('switched',tr('切换','Switched'),'bool'),col('credit',tr('盘点','Stock count'),'bool'),...versions,...extra]);
  columns.push(...extra);
  if(plan.journal)list('additions',tr('追加明细','Additions'),[col('parent',tr('归属编号','Parent ID')),...dates,...columns]);
  function bounds(op){
    const terms=plan.journal?[between(input(op,'day'),-719162,2932896)]:[];
    for(const f of plan.inputs)for(const [key,cond] of [['min','gte'],['max','lte']])if(f[key]!==undefined)terms.push(compare(cond,input(op,f.key),int(inputUnits(f[key]))));
    const parts=[];while(terms.length)parts.push({and:terms.splice(0,12)});return parts;
  }
  const defaults={switched:flag(false),credit:flag(false),...(edition?{rateEdition:int(edition)}:{})};
  add('run',tr('保存试算','Save estimate'),'rows',{defaults,checks:bounds('run'),optional:notes.map(f=>f.id)});
  const target=op=>at('rows',input(op,'id')),ref=target('edit');
  const mutable=r=>when({hasKey:r},{not:read(r,'credit')});
  command('edit',tr('修改方案','Edit estimate'),[id,name,...dates,...columns,...notes],[mutable(ref),{nonBlank:input('edit','name')},...bounds('edit')],
    [update(ref,Object.fromEntries([name,...dates,...columns,...notes].map(f=>[f.id,input('edit',f.id)])))]);
  test('run',sample,s=>s.rows.push({...sample,switched:false,credit:false,...(edition?{rateEdition:edition}:{})}));test('run',sample);
  const revision={...sample,name:'B'};
  test('edit',revision,s=>Object.assign(s.rows[0],revision));
  test('edit',{...revision,id:'absent'});
  if(plan.compare||plan.journal?.remove){
    const key=input('remove','id');
    const without=(table,fieldId)=>({fieldId:pathOf(table),expr:{filter:{from:{field:pathOf(table)},as:'row',where:compare('ne',{get:{record:{var:'row'},fieldId}},key)}}});
    command('remove',tr('删除记录','Delete record'),[id],[{hasKey:target('remove')}],
      [without('rows','id'),...(plan.journal?[without('additions','parent')]:[])]);
  }
  if(plan.increment){
    const value=key=>input('increment',key),parent=at('rows',value('parent'));
    const day=value('day'),amounts=columns.map(c=>value(c.id));
    add('increment',plan.increment,'additions',{checks:[when({hasKey:parent},compare('gte',day,read(parent,'day'))),between(day,-719162,2932896),
      {and:amounts.map(v=>compare('gte',v,int(0)))},{or:amounts.map(v=>compare('gt',v,int(0)))}]});
    const event={id:'second',parent:'first',day:20201,...Object.fromEntries(columns.map(f=>[f.id,0]))};
    test('increment',event);
  }
  if(plan.sum||plan.roundUp){
    const r=target('switch');command('switch',plan.sum?tr('切换汇总','Toggle summary'):tr('切换建议值','Toggle suggestion'),[id,col('value',tr('切换','Toggle'),'bool')],[mutable(r)],[update(r,{switched:input('switch','value')})]);
    test('switch',{id:'first',value:true},s=>s.rows[0].switched=true);
  }
  if(plan.deduct){
    const items=plan.deduct.map((d,i)=>num('balance'+(i+1),plan.outputs.find(f=>f.key===d.value).label)),params=items.map(f=>input('credit',f.id));
    const entry={name:str('Stock'),id:input('credit','id'),credit:flag(true),switched:flag(false)};
    notes.forEach(f=>entry[f.id]=str(''));
    columns.forEach((f,i)=>entry[f.id]=params[i]??int(0));
    const checks=params.map(x=>compare('gte',x,int(0))),positive=[];while(checks.length)positive.push({and:checks.splice(0,12)});
    command('credit',tr('盘点余量','Set balances'),[id,...items],[{not:{hasKey:target('credit')}},{nonBlank:input('credit','id')},...positive],[insert(pathOf('rows'),entry)]);
    test('credit',{id:'s',...Object.fromEntries(items.map(f=>[f.id,0]))},s=>s.rows.push({id:'s',name:'Stock',credit:true,switched:false,...Object.fromEntries(columns.map(f=>[f.id,0])),...Object.fromEntries(notes.map(f=>[f.id,'']))}));
  }
  if(plan.compare||plan.journal?.remove){test('remove',{id:'first'},s=>s.rows.splice(0));test('remove',{id:'first'});}
  const result=finish(tr('试算只保存一次','Save each estimate once'));
  result.meta.calculationCheck=calculationCheck;return result;
}
export const sheetGuide=`Design a saved numerical estimator. Return {"tool":{"kind":"worksheet","title":"...","inputs":[{"key":"w","label":"...","unit":"cm","min":0.001}],"outputs":[{"key":"result","label":"...","unit":"m","formula":"w/100","digits":2}],"checks":[{"condition":"w>0","message":"..."}]}}. One plan name is provided. Use up to 14 numerical inputs per saved plan (native command limit after name and ID). Model a single configuration with a quantity rather than numbered groups, because the user can save any number of separate plans. Use as few inputs and results as possible. Include only the necessary measures and requested costs, no unrequested adjustments or existing inventory. For geometry use consistent small metric units, measure each dimension of included and excluded areas, check containment per axis, and convert only at output. Ratios can have zero components with positive sum. For priced quantities use a price per actual purchase unit. Use factors of at least one where material covers a base dimension. Set common allowance inputs to editable defaults. Do not invent arbitrary limits. Keys are unique short ASCII identifiers, no name or id. Use the customer's own language for labels, units and messages. Use clear units on all dimensions. Inputs may have min, max, whole:true for integers, initial for editable common defaults. Up to three decimal places. For physical dimensions and packaging use positive minima. Allow zero for optional allowances, cuts and loss. Include individually measurable components, counts, adjustments, intermediate results and final outputs implied by the task. Preserve explicit variables. Express all calculations yourself as infix strings with + - * / ( ) and ceil, floor, abs, round, min, max, positive integer or decimal constants. Formula may use input keys and earlier output keys only. digits:0 for whole units, 2 for money or measures. No rounding of intermediates unless explicitly in a formula. Each condition must be TRUE for a valid row. Its message appears when FALSE. Do not repeat input bounds in checks. Give one or two sample cases in examples:[{inputs:{w:100},outputs:{result:1}}], using all real input keys, displayed units and actual expected output values. Include any explicit numerical example from the user. Do not add examples as saved data. You may design a display:{primary:"key of featured result",sliders:["bounded input key"],accent:"#336a89"}. Never invent bounds just to show sliders. Use checks on inputs only (one <, <=, >, >=, ==, != per condition, no boolean operators) for physical constraints and positive denominators such as sums. No JS. If the user keeps DATED named records such as successive measured batches, include journal:{"item":"record noun","date":"date label","remove":boolean}. That provides name, day, editing, newest dates first and confirmed deletion if requested. A request for the total of all saved entries, such as total receipts, needs journal.total set to the key of the output to add up. Sum of the rounded per-entry amounts is always shown. Use top-level sum only for optional, selectable estimates. Never add a separate input or a formula to represent the total across entries. Do not add dates or names to numerical inputs. If a metric must be classified using a closed target range, add band:{"value":"outputKey","min":"lower bound","max":"upper bound","labels":["low","in range","high"]} in the user's exact language. The two boundaries are inside, classified on the unrounded value. Use numerical formulas for other outputs. Do not add features mentioned only as future changes.`;
export const sheetChanges=`For a saved numerical worksheet, use the current keys. To change a single estimator formula without changing inputs, return {"formula":{"output":"outputKey","expression":"new formula"}}. Use existing input or earlier output keys, + - * / round min max abs floor ceil and if(x<5,x,x-5) with a single comparison. For trial calculations a formula normally recalculates saved estimates. If changes are for new records only or previous results must stay frozen, add "futureOnly":true inside formula. If the user adds one new yes/no condition to an estimate, return {"formula":{"output":"outputKey","expression":"if(flagKey==1,amount,otherAmount)","addFlag":{"key":"flagKey","label":"short yes/no label"}}}. Include ALL previous conditions in the new expression, including dates. Old estimates lacking that fact keep their prior values pending user input. Never combine with futureOnly, never use for settled prices or journals. When a journal entry's unit price changes from a stated date or next month, keep settled amounts. Return only {"rate":{"output":"outputKey","factor":"key multiplied by the unit price in that formula","was":"current unit price as written","now":"new price","from":"next-month"}}. Use from:"YYYY-MM-DD" for an explicit effective date. Use next-month literally for next month. The factor may be a computed duration, interval count or other input. Follow rateSchedule for prices already changed. Do not change a fixed fee, interval, input, rounding, threshold or intermediate formula. Preserving old bills is automatic, including future dated paid bills. If the factor is unclear or another change is also requested, report unsupported. For display or reuse features, combine any requested keys in one object, including both copy and sort when requested. Duplicate an existing row into an editable new estimate using {"copy":true}. Copy current inputs to the system clipboard using {"clipboard":true}, never create a new estimate for that. Sort saved estimates by a computed output using {"sort":{"value":"outputKey","order":"desc"}} (asc for low to high). If journal exists and the user wants to add measured amounts cumulatively to a chosen record with itemized history, return {"increment":"short action label copied from the user"}. This preserves the original values and recalculates all results using the summed inputs. If the user asks to enter a new base quantity and scale other original input quantities proportionally in a fresh copy while leaving other settings unchanged, return {"scale":{"basis":"inputKeyForBase","targets":["inputKeyToScale"]}}. Use one or more other adjustable input keys, never output keys. To opt individual estimates in or out of a total with count, return {"sum":"outputKey"}. Existing estimates are editable and included by default. To add an opt-in suggestion rounded up to a purchase multiple without changing the original return {"roundUp":{"value":"outputKey","step":number}}. To allow inventory balances to offset future purchases, retain original amounts, and deduct only on confirmation return {"deduct":[{"value":"unrounded requirement output key","pack":"pack size input key","count":"rounded package count output key"}]} for EACH material. Do not reference labels. If unsupported return {"unsupported":true}. JSON only.`;
