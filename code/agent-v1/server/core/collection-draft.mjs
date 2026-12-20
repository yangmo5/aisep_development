import {visualRequest} from '../../ui/shared/collection-view.js';
import {numberBinding,numberGuard} from './business-number.mjs';
// A compact, declarative input to the existing draft compiler. No generated code
// runs here. Record identity, effects and the review scenarios are deterministic.
import {applyCollectionBounds,collectionDecimalPlaces} from './collection-bounds.mjs';
import {collectionEffects} from '../requirements/space/presentation-effects.mjs';
import {splitInputClauses} from '../requirements/space/drafting/draft-schema.mjs';
import {calculatedValue,calculationText} from '../../ui/shared/calculation.js';

const invalid=()=>{throw new Error('The request needs the detailed requirements workflow.');};
function label(value,max=32) {
  if(typeof value!=='string'||!value.trim()||value.length>max||/[\u0000-\u001f]/u.test(value)) invalid();
  return value.trim();
}
function choices(values) {
  if(!Array.isArray(values) || values.length===1 || values.length>8) invalid();
  const result=values.map(v=>label(v,24));
  if(new Set(result).size!==result.length)invalid();
  return result;
}
export const needsCalculation=text=>/报价器|试算|计算器|计算出|实时计算|自动算|自动计算|乘以|减去|[×*]|(?<![<>!＜＞])[=＝]|\b(?:calculator|compute|calculate|multiplied by|minus)\b/iu.test(text);
export const wantsBoard=text=>/看板|\b(?:kanban|board)\b/iu.test(text)||
  (controls.drag.test(text)&&requestedControls(text).values.drag!==false);
const compact=text=>text.normalize('NFKC').replace(/\s+/gu,'').replace(/[×✕]/gu,'*').replace(/−/gu,'-').toLowerCase();
function formula(spec,fields,text) {
  const output=label(spec?.label);
  if(!Array.isArray(spec.expression)||fields.some(f=>f.label===output))invalid();
  let operations=0;
  function parse(node) {
    if(typeof node==='string') {
      const field=fields.find(f=>f.label===node);
      if(!field||!['money','integer'].includes(field.kind))invalid();
      return {tree:field.id,kind:field.kind};
    }
    if(!Array.isArray(node)||node.length!==3||!['+','-','*'].includes(node[0])||++operations>6)invalid();
    const [op,a,b]=node,left=parse(a),right=parse(b);
    if(op==='*'?left.kind==='money'&&right.kind==='money':left.kind!==right.kind)invalid();
    return {tree:[op,left.tree,right.tree],kind:[left.kind,right.kind].includes('money')?'money':'integer'};
  }
  const {tree:expression,kind}=parse(spec.expression);
  const display=calculationText(expression,id=>fields.find(f=>f.id===id).label);
  // For a written equation, match labels, operators, grouping and order. If a
  // term is missing or the model changed the equation, ask the full workflow.
  const source=compact(text),parts=source.split(/(?<![<>!])=/u);
  if(parts.length>1) {
    const rhs=compact(display);
    if(parts.length!==2||!parts[0].endsWith(compact(output))||!parts[1].startsWith(rhs) ||
       !/^(?:$|[.,。;!?、]|asitype\b|inrealtime\b)/u.test(parts[1].slice(rhs.length)))invalid();
  }
  return {id:'result',label:output,kind,expression,display};
}
function calculationEffect(node,op) {
  if(typeof node==='string')return valueOf(op,node);
  const [operator,left,right]=node;
  const name={'+':'add','-':'sub','*':'mul'}[operator];
  return {[name]:[calculationEffect(left,op),calculationEffect(right,op)]};
}

// Resolve only unambiguous, whole-collection preferences. Conditional permissions
// and contradictory statements need the general workflow.
const controls={
  edit:/编辑|修改|\b(?:edit(?:ing)?|updates?)\b/iu,
  remove:/删除|移除|删掉|\b(?:delet(?:e|ion|ing)|remov(?:e|al|ing))\b/iu,
  drag:/拖动|拖拽|\bdrag(?:ging)?\b/iu,
};
const operation=`(?:${Object.values(controls).map(rule=>rule.source).join('|')})`;
const permission=/(不允许|不支持|不能|不得|不可|不准|禁用|禁止|不要|不用|无需|不需要|不提供|允许|可以|支持|需要|启用|\b(?:cannot|can['’]t|do not|don['’]t|must not|without|no|disable|disallow|forbid|enable|allow|can)\b)/iu;
const connector=/(?:和|或|以及|、|及|与|and|or|\/)/iu;
const preferencePattern=new RegExp(String.raw`${permission.source}\s*(?:用户|进行|使用|支持|提供|通过|用|allow\s+|support\s+)?(${operation}(?:\s*${connector.source}\s*${operation})*)`,'giu');
export function requestedControls(text) {
  const values={};
  const rest=text.replace(preferencePattern,(original,verb,ops)=>{
    const enabled=/^(?:允许|可以|支持|需要|启用|enable|allow|can)$/iu.test(verb);
    for(const [key,pattern] of Object.entries(controls))if(pattern.test(ops)) {
      if(key in values&&values[key]!==enabled)values.conflict=true;
      values[key]=enabled;
    }
    return ' ';
  });
  return {values,rest};
}

// Presentation hints are advisory and do not enter the compiled RDL.
// Match exact declared labels, and discard any decorative value that cannot
// be displayed as plain text. No model-created action or sample is installed.
export function collectionAppearance(plan,raw){
  if(!raw||typeof raw!=='object'||Array.isArray(raw))return;
  const appearance={},examples={},longText=[];
  if(['catalog','journal','rows'].includes(raw.layout))appearance.layout=raw.layout;
  if(typeof raw.accent==='string'&&/^#[a-f\d]{6}$/iu.test(raw.accent))appearance.accent=raw.accent;
  for(const f of plan.fields){
    if(f.kind!=='text'||plan.effects?.some(e=>e.fieldIds?.includes(f.id)))continue;
    if(Array.isArray(raw.longText)&&raw.longText.includes(f.label))longText.push(f.id);
    const sample=raw.examples?.[f.label];
    if(typeof sample==='string'&&sample.trim()&&Array.from(sample).length<=Math.min(120,f.max??120)&&!/[<>]|https?:\/\//iu.test(sample))examples[f.id]=sample.trim();
  }
  if(longText.length)appearance.longText=longText;
  if(Object.keys(examples).length)appearance.examples=examples;
  if(Object.keys(appearance).length)return appearance;
}

// A simultaneous display limit applies to the visible comparison only.
// Remove just that expression from bound parsing. Keep every surrounding
// field constraint, the original source text and all operation guards.
function comparisonBounds(text){
  if(!visualRequest(text)||!/(?:对比|比较|叠加|compare|overlay)/iu.test(text))return {text};
  const limit=/(?:最多|至多)(?:可|允许)?(?:同时(?:勾选|选中|选择|显示|叠加|对比|比较)|叠加|对比|比较)\s*([1-9]\d?|[一二两三四五六七八九十])\s*(?:条记录|套方案|条数据|个对象|份数据|[条项套份个种组名款家辆台只座支人])(?=[，。；、,;.!！\s]|$)|\b(?:show|compare|overlay|select)\s+(?:at most|up to)\s+([1-9]\d?)\s+(?:items|rows|entries|options|series|records)(?: at once| simultaneously)?\b/giu;
  const limits=new Set();
  const rest=text.replace(limit,(_,zh,en,offset)=>{
    const clause=text.slice(0,offset).split(/[，。；、,;.!！\n]/u).at(-1);
    if(zh&&clause&&!/(?:图|上|对比|叠加|比较|勾选|同时|但|时|一次|每次|最多|可|下|中|里|且|器)$/u.test(clause.trim()))invalid();
    const n=zh??en;limits.add(Number(n)||'零一二三四五六七八九十'.indexOf(n.replace('两','二')));return '';});
  if(!limits.size)return {text};
  const [count]=limits;if(limits.size>1||count<1)invalid();
  if(/(?:最多|至多)(?:允许|可)?(?:同时)?(?:选择|勾选|显示)/u.test(rest))invalid();
  return {text:rest,count};
}

export function normalizeCollection(plan,text) {
  if(!plan || plan.unsupported || Object.keys(plan).some(key=>!['title','record','fields','states','edit','remove','calculation','effects','unsupported'].includes(key)) || !Array.isArray(plan.fields)||!plan.fields.length||plan.fields.length>8 ||
    typeof plan.edit!=='boolean'||typeof plan.remove!=='boolean')invalid();
  const states=choices(plan.states),units=new Map(),places=collectionDecimalPlaces(text,plan.fields);
  const fields=plan.fields.map((field,index)=>{
    const {required=true}=field;
    let kind=field.kind;
    const quantity=/(?:距离|里程|公里|千米|身高|重量|长度|高度|宽度|深度|质量|体重|英里|时长|海拔|油耗|速度|温度|温差|水温|气温|temperature|distance|mileage|length|height|weight|kilomet|miles?|speed|\bkm\b)/iu.test(field.label);
    const example=quantity?places.get(index):undefined;
    if(quantity && example && ['text','integer'].includes(kind))kind='decimal';
    if(kind==='decimal' && !quantity && !/小数|decimal|\d+\.\d+/iu.test(text))invalid();
    // A qualifier on a different field (e.g. 件数（正整数）) must not change the price scale.
    const priceLabel=/^(价格|单价|售价|金额|price|unitprice|amount)(?:\((元|美?分|积分|点数|文本|整数|cents?|points?|text)\))?$/u;
    const price=priceLabel.exec(compact(label(field.label)));
    if(price) {
      const [,name,unit='']=price;
      const notes=[unit];
      const source=compact(text.replace(/\bor\b/giu,'或').replace(/\.(?=\s|$)/gu,'。'))
        .replace(/(?:不要|无需|不再|不)(?:使用|用|以|按)?(?:整数)?(?:积分|点数)(?:计价|定价|结算)?/gu,'');
      const standalone=/^(?:用|以|按|只|仅|单位|使用|允许|积分计价|整数积分|人民币|use|in|as)|^(?:纯文本|文本|整数|金额|元|分|money|text|cents?|points?)$/u;
      for(const part of source.split(/[,。;、!?]|或者?|还是|同时|又/u)) {
        const at=part.lastIndexOf(name);
        if(at>=0)notes.push(part.slice(at+name.length));
        if(part!==name&&standalone.test(part))notes.push(part);
      }
      const values=notes.map(s=>s.replace(/^(?:字段|列|[(:]|是|为|单位|只|仅|按|用|以|填(?:写)?|录入|保存|存为|作为?|当作|设为|记为|采用|使用|允许|改为|需|纯|普通|自由|is|as|in(?!teger)|use|plain|stored|field)+/u,''));
      const prose=values.some(s=>/^(?:文本|文字|字符串|text|string)/u.test(s));
      const whole=values.some(s=>/^(?:正?整数|integer)/u.test(s));
      const points=values.some(s=>/^(?:(?:正?整数)?(?:积分|点数)|(?:integer|reward|loyalty)?points?)/u.test(s));
      const cents=values.some(s=>/^(?:(?:整数)?美?分(?:$|\)|为单位|计价|记录|录入|存储)|(?:integer)?cents?)/u.test(s));
      const major=values.some(s=>/^(?:元|人民币|货币|金额|美元|yuan|money|currency|rmb|cny)/u.test(s));
      const fractional=values.some(s=>/^(?:小数|decimal|fractional)|^\d+\.\d+(?:积分|美?分)/u.test(s));
      if([prose,points,cents,major].filter(Boolean).length>1 || whole&&prose ||
         fractional&&(points||cents||whole||prose) || /小数积分|小数点数|fractionalpoints/u.test(source))invalid();
      if(points||cents||major)units.set(index,points?'points':cents?'cents':'money');
      if(['text','integer','money'].includes(kind))kind=prose?'text':whole||points||cents?'integer':'money';
      else if(prose||whole||points||cents||major)invalid();
    }
    if(!['text','integer','money','decimal','date','choice'].includes(kind)||typeof required!=='boolean')invalid();
    const numeric=kind==='integer'||kind==='money'||kind==='decimal';
    if(!required && numeric)invalid();
    const result={id:'f'+(index+1),label:label(field.label),kind,required};
    if(kind==='decimal'){
      result.scale=Math.max(example??0,field.scale??2);
      if(!Number.isInteger(result.scale)||result.scale<1||result.scale>6)invalid();
    }
    if(kind==='choice') {result.options=choices(field.options);if(!result.options.length)invalid();}
    return result;
  });
  if(new Set(fields.map(f=>f.label)).size!==fields.length)invalid();
  const {values}=requestedControls(text);
  if(values.conflict)invalid();
  const result={title:label(plan.title,50),record:label(plan.record,18),fields,states,edit:values.edit??plan.edit,remove:values.remove??plan.remove};
  const bounds=comparisonBounds(text);
  if(bounds.count){
    if(plan.calculation||states.length||!fields.some(f=>['integer','money','decimal'].includes(f.kind)))invalid();
    result.compareLimit=bounds.count;
  }
  const discardedBounds=applyCollectionBounds(bounds.text,fields,plan,units);
  if(discardedBounds.length)result.discardedBounds=discardedBounds;
  if(wantsBoard(text)) {
    const count=text.match(/([二两三四五六七八2-8])\s*列/u)?.[1];
    const expected=({'两':2,'二':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8})[count]??Number(count);
    if(states.length<2||(expected&&states.length!==expected))invalid();
    result.layout='board';
    if(values.drag===false)result.drag=false;
  }
  if(plan.calculation || needsCalculation(text)) {
    if(!needsCalculation(text))invalid();
    result.calculation=formula(plan.calculation,fields,text);
  }
  const effects=collectionEffects(text,result,plan.effects);
  if(effects.length)result.effects=effects;
  return result;
}

const rows='field.collection.rows', counter='field.collection.lastId',entityId='entity.collection';
const allowedRoles=['role.owner'];
const integer=value=>({literal:{type:'integer',unit:'1',value}});
const literal=value=>({literal:{type:'text',value}});
const from={field:rows};
const entry=(id,name,type)=>({id,name,type,...(type==='integer'?{unit:'1'}:{})});
const typeOf=field=>['integer','money','decimal'].includes(field.kind)?'integer':'text';
const terms=conditions=>conditions.length?{and:conditions}:{literal:{type:'bool',value:true}};
const oneOf=(input,values)=>({or:values.map(value=>({compare:['eq',input,literal(value)]}))});
const valueOf=(op,id)=>({input:`${op}.${id}`});
const byId=op=>({from,key:{rowId:valueOf(op,'rowId')}});
function fieldsGuard(fields,op) {
  return fields.flatMap(field=>{
    const value=valueOf(op,field.id), checks=[];
    if(field.kind==='choice')return [oneOf(value,field.required?field.options:['',...field.options])];
    if(field.required&&typeOf(field)==='text') checks.push({nonBlank:value});
    if(field.min!==undefined)checks.push({compare:['gte',value,integer(field.min)]});
    if(field.max!==undefined)checks.push({compare:['lte',field.kind==='text'?{textLength:value}:value,integer(field.max)]});
    return checks.length?[terms(checks)]:[];
  });
}
function example(field) {
  if(field.kind==='choice')return field.options[0];
  if(field.kind==='date')return '2026-01-15';
  if(typeOf(field)==='integer')return field.min??Math.min(1,field.max??1);
  return 'A';
}
export function compileCollection(text,plan,{legacyNumber=false}={}) {
  const {title,fields,record,states,calculation,clarification}=plan;
  const number=legacyNumber?null:numberBinding(text,fields);
  if(clarification&&text!==clarification.original+'\n'+clarification.answer)invalid();
  const columns=[entry('rowId','ID','integer'),...fields.map(f=>entry(f.id,f.label,typeOf(f)))];
  if(calculation)columns.push(entry('result',calculation.label,'integer'));
  if(states.length)columns.push(entry('status','Status','text'));
  const values=op=>({...Object.fromEntries(fields.map(f=>[f.id,valueOf(op,f.id)])),
    ...(calculation?{result:calculationEffect(calculation.expression,op)}:{})});
  const next={add:[{field:counter},integer(1)]};
  const actions=[],steps=[];
  const sample=Object.fromEntries(fields.map(f=>[f.id,example(f)]));
  const row={rowId:1,...sample,...(states.length?{status:states[0]}:{})};
  if(calculation)row.result=calculatedValue(calculation.expression,sample);
  function action(op,name,inputs,checks,effect,exampleInput,expectedRows) {
    const id=`action.collection.${op}`;
    const inputFields=inputs.map(col=>({...col,id:`${op}.${col.id}`}));
    const effects=[{fieldId:rows,expr:effect}];
    if(op==='add')effects.push({fieldId:counter,expr:next});
    if(number&&['add','edit'].includes(op))checks.push(numberGuard(rows,op,number,op==='edit'?'rowId':null));
    actions.push({id,name,entityId,inputFields,allowedRoles,guard:terms(checks),effects});
    const input=Object.fromEntries(Object.entries(exampleInput).map(([k,v])=>[`${op}.${k}`,v]));
    steps.push({id:`step.collection.${op}`,actionId:id,input,
      expect:{status:'allowed',state:{[rows]:structuredClone(expectedRows),[counter]:1}}});
  }
  const data=columns.slice(1,1+fields.length);
  const zh=/\p{Script=Han}/u.test(text);
  action('add',zh?`新增${record}`:`Add ${record}`,data,fieldsGuard(fields,'add'),
    {appendRecord:{rowId:next,...values('add'),...(states.length?{status:literal(states[0])}:{})}},sample,[row]);
  if(states.length) {
    row.status=states[1];
    action('stage',zh?'更改状态':'Set status',[columns[0],columns.at(-1)],
      [{hasKey:byId('stage')},oneOf(valueOf('stage','status'),states)],
      {updateByKey:{...byId('stage'),fields:{status:valueOf('stage','status')}}},{rowId:1,status:row.status},[row]);
  }
  if(plan.edit) {
    const change=fields.find(f=>f.kind==='text');
    if(change)sample[change.id]='B';
    if(calculation) {
      const number=fields.find(f=>typeOf(f)==='integer'&&sample[f.id]<(f.max??Number.MAX_SAFE_INTEGER));
      if(number)sample[number.id]++;
      row.result=calculatedValue(calculation.expression,sample);
    }
    Object.assign(row,sample);
    action('edit',zh?`编辑${record}`:`Edit ${record}`,[columns[0],...data],
      [{hasKey:byId('edit')},...fieldsGuard(fields,'edit')],{updateByKey:{...byId('edit'),fields:values('edit')}},{rowId:1,...sample},[row]);
  }
  if(plan.remove)action('remove',zh?`删除${record}`:`Delete ${record}`,[columns[0]],[{hasKey:byId('remove')}],
    {filter:{from,as:'row',where:{not:{compare:['eq',{get:{record:{var:'row'},fieldId:'rowId'}},valueOf('remove','rowId')]}}}}, {rowId:1},[]);
  const scenarios=[{id:'scenario.collection.use',name:zh?`${record}的日常操作`:`Manage ${record}`,steps}];
  const required=fields.find(f=>f.required&&f.kind==='text');
  if(required)scenarios.push({id:'scenario.collection.blank',name:zh?'必填内容为空时拒绝写入':'Reject a blank value',steps:[{
    id:'step.collection.blank',actionId:actions[0].id,input:{...steps[0].input,[`add.${required.id}`]:'   '},
    expect:{status:'denied',worldUnchanged:true,state:{[rows]:[],[counter]:0}}}]});
  return {schema:'aisep-rdl-space-draft/1',title,domain:'collection',inputText:text,
    ...(plan.effects?.length?{presentation:{effects:structuredClone(plan.effects)}}:{}),
    summary:[...fields.map(f=>f.label),...states,...(calculation?[`${calculation.label} = ${calculation.display}`]:[])].join(' · '),
    sources:[{id:'source.user.1',kind:'user_stated',text:clarification?.original??text},
      ...(clarification?[{id:'source.user.intakeAnswers',kind:'user_stated',text:clarification.answer}]:[])],
    clauses:[...splitInputClauses(clarification?.original??text).map(({text})=>({text,kind:'behavior',targetStage:'behavior'})),
      ...(clarification?[{text:clarification.answer,kind:'behavior',targetStage:'behavior'}]:[])],
    entities:[{id:entityId,name:record,fields:[{id:rows,name:title,type:'list',element:{fields:columns},default:[]},
      {...entry(counter,'Last ID','integer'),default:0}]}],roles:[{id:allowedRoles[0],name:zh?'使用者':'Owner'}],
    actions,scenarios,holes:[],queries:[{id:'query.collection.list',name:title,sourceFieldId:rows,allowedRoles,orderByFieldId:'rowId',
      businessKey:{scope:entityId,columns:['rowId']}}]};
}

// A new intake revision that still produces this collection contract must be
// readable immediately as well as after the project is reopened.
const collectionRevisions = Object.freeze({
  'collection/': 5, 'unified/': 30, 'unified/decisions-': 13, 'unified/expanded-': 11, 'unified/intent-': 4,
});
export const unifiedPromptVersion = `unified/${collectionRevisions['unified/']}`;
export const intentPromptVersion = `unified/intent-${collectionRevisions['unified/intent-']}`;
export const decisionsPromptVersion = `unified/decisions-${collectionRevisions['unified/decisions-']}`;
export const expandedPromptVersion = `unified/expanded-${collectionRevisions['unified/expanded-']}`;

// Recompilation against the installed hash still decides compatibility. Only
// the known prompt families and their previous revisions may attempt it.
export function readableCollectionVersion(version) {
  const match = typeof version === 'string' && /^([^0-9]+)([1-9][0-9]*)$/u.exec(version);
  return Boolean(match && Object.hasOwn(collectionRevisions, match[1]) && Number(match[2]) <= collectionRevisions[match[1]]);
}
