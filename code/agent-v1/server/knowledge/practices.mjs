import {requestedOperations} from './operation-topics.mjs';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {measureIntent} from '../core/activity-constraints.mjs';
import {amountColumn} from '../requirements/space/activity.mjs';
import {validEffects} from '../requirements/space/presentation-effects.mjs';

// The manifest selects the active edition. Retained editions resolve existing project pins.
const root=new URL('../../../software_engineering_templates/practices/',import.meta.url);
const read=name=>JSON.parse(fs.readFileSync(new URL(name,root),'utf8'));
const manifest=read('manifest.json');
const editions=new Map();
const translations=new Map();
const displayFields=['title','scope','guidance','exceptions','check','basis'];
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
for(const [version,digest] of Object.entries(manifest.editions)) {
  const rows=read(`${version}.json`);
  const expected=manifest.display?.[version]?.['zh-CN'];
  const zh=expected && read(`${version}.zh-CN.json`);
  if(expected && hash(zh)!==expected)throw new Error(`Practice translations for ${version} changed.`);
  if(hash(rows)!==digest)throw new Error(`Practice edition ${version} changed. Publish a new edition.`);
  for(const row of rows) {
    if(row.version!==version||editions.has(`${row.id}@${version}`)) throw new Error(`Invalid practice ${row.id}@${version}`);
    if(zh) {
      if(displayFields.some(k=>!row[k]?.trim()||!zh[row.id]?.[k]?.trim()))throw new Error(`Missing practice text for ${row.id}`);
      translations.set(`${row.id}@${version}`,zh[row.id]);
    }
    editions.set(`${row.id}@${version}`,{...row,hash:hash(row)});
  }
}
export const currentPractices=[...editions.values()].filter(p=>p.version===manifest.current);
// New project pins hash canonical English. The UI still accepts both languages in historical order.
export function practiceDisplay(p) {
  const zh=translations.get(`${p.id}@${p.version}`);
  if(!zh)return p;
  return {...p,...Object.fromEntries(displayFields.map(k=>[k,[zh[k],p[k]]]))};
}
const practiceId=p=>`knowledge.practice.${p.id}`;
const matches={
  'scoped-visibility':/(?:只(?:能|允许|可以|可)?(?:查看|看见|看到|看|读到|读取)|仅(?:可|能|允许)?(?:查看|看到|看|可见)|才(?:能|可以|可)(?:查看|看到|看见)|(?:本人|作者|自己|管理员|审核后|通过后)可见|无权查看|不可查看|不(?:允许|能|得)(?:看到|查看))|\b(?:only (?:see|view|read)|can(?:not|'t) (?:see|view|read)|visible only to|only visible (?:to|after)|totals?[- ]only)\b/iu,
  'guarded-transitions':/审批|审核|驳回|质检|确认借出|确认归还|不同角色|复核|评委|盲审|退回|确认预约|\b(?:approvals?|approves?|reviewers?|inspectors?|authoriz(?:e|ation))\b/iu,
  'stock-consistency':/调拨|待检|质检|借出|可用数量|扣库存|库存不足|物料.{0,8}收货|\b(?:stock|inventory|availability|goods receipt|check[ -]?out)\b/iu,
  'change-history':/审批(?:金额|数量)?(?:门槛|阈值|起点)|(?:达到|满|超过|至少).{0,16}(?:审批|审核)|旧单|(?<!批次|来源|库存|物料)追溯|\b(?:approval threshold|existing requests|retroactive)\b/iu,
  'form-errors':/表单|录入|登记|管理|清单|列表|记录|账本|记账|台账|通讯录|便签|待办|看板|计算器|报价|新增|添加|填写|表格|订单|收货|入库|调拨|报销|提交|编辑|借用|打卡|跟踪|追踪|备忘|收藏|笔记|\b(?:forms?|to[ -]?do|lists?|checklist|tracker|records?|contacts?|journal|log|notes?|kanban|board|tasks?|expenses?|register|add|manage|manager|calculator|submit|orders?|transfers?)\b/iu,
  'board-move':/(?<!数据|指标|统计)看板|拖[动拽](?:任务|卡片)|\b(?:kanban|(?<!message |discussion |notice |white )board|drag (?:a |the )?card)\b/iu,
  'stock-retry':/调拨|收货|过账|入库|出库|扣库存|\b(?:warehouse transfers?|stock (?:movements?|transfers?|posting)|goods receipt|post(?:ing)? (?:a )?transfer)\b/iu,
};
// The first turn only has a request. Use a value *and* an operation in the
// same sentence. A typed plan, draft or compiled space can refine that guess.
const price=/金额|单价|价格|售价|总价|价款|原价|应收款|\b(?:prices?|pricing|monetary amounts?)\b/iu;
const currency=/人民币|\d\s*(?:元|美元|欧元)|[¥￥$]\s*\d|\b(?:CNY|RMB|USD|EUR|currency|cents?|yuan)\b/iu;
const prose=/(?:金额|单价|价格|售价|总价|价款|原价|付款|支付)(?:的)?(?:说明|描述|备注|标签|文案|解释|简介|标题|文字|文本)|\b(?:unit )?(?:prices?|payments?) (?:descriptions?|notes?|labels?|comments?|text|explanations?)\b/giu;
const points=/积分|点数|\b(?:reward |loyalty )?points?\b/iu;
const noPoints=/(?:不要|不再|不|禁止|无需)(?:使用|用|以|按)?(?:积分|点数)(?:计价|定价|结算|支付)?|\b(?:no|without|not in) (?:reward |loyalty )?points?\b/giu;
const pricedInPoints=/(?:积分|点数)(?:兑换)?(?:计价|定价|标价|支付|结算|为单位|单价|售价|价格)|(?:\d|改成|改为|均为|单位为|单位是|只收|只要|用|以|按)\s*(?:整数)?(?:积分|点数)(?!奖励|赠送|兑换礼物)|(?:单价|价格|售价|金额)\s*(?:[（(:：]|是|为|按|单位)?\s*(?:积分|点数)|\b(?:(?:in|use|using|with) (?:reward |loyalty )?points?|(?:reward |loyalty )?points? (?:only|instead|as (?:the )?currency))\b/iu;
const priceIsText=/(?:价格|单价|售价|金额)(?:字段)?\s*(?:[（(:：]|只|仅|按|用|为|是|作为|存|记|保存|当作|设为|改为|纯|自由|普通|的|型){0,8}(?:文本|字符串|文字|非货币)|\bprices?\s+(?:(?:is|as|in|store|stored|plain|free|field|a)\s+){0,6}(?:text|string)\b/iu;
const excluded=/(?:不要|不需要|不涉及|无[需须]|排除|不用|不使用|不做|不含|不记录|不录入|不登记|不是|禁止|不允许|\b(?:without|exclude|no|do not|don't)\b)\s*(?:做|包含|支持)?[^。]{0,10}(?:调拨|收货|过账|库存|看板|表单|金额|单价|价格|售价|货币|人民币|付款|收款|支付|结算|报销|审批|审核|质检|借出|board|stock|forms?|approvals?|inventory|payments?|prices?|money|currency)/iu;
const operations={
  entry:/录入|登记|记录|维护|记账|台账|输入|新增|添加|填写|填报|保存|编辑|表单|价目表|报价表|\b(?:enter|input|record|log|track|add|register|save|edit|forms?|price list)\b/iu,
  calculation:/计算|合计|汇总|乘以|折扣|[×*=＝]|\b(?:compute|calculate|sum|total|multiply)\b/iu,
  decision:/审批|审核|门槛|阈值|达到|超过|\b(?:approvals?|thresholds?|exceeds?)\b/iu,
  payment:/(?<!不)(?:报销|付款|支付|收款|结算)|\b(?:pay|payments?|reimbursements?)\b/iu,
};
const aggregateKinds=new Map([['observations','observation'],['meter-delta','reading'],['daily-sum','increment']]);
const measureKinds=[...aggregateKinds.values(),'quantity'];
const list=value=>Array.isArray(value)?value:[];

function inputSemantic(field,form,measure,formats) {
  const kind=field.kind??field.type??field.valueType?.kind;
  const unit=field.unit??field.valueType?.unit;
  const name=String(field.label??field.name??'');
  const id=field.id?.split('.').at(-1);
  if(kind==='date'||form?.dates?.includes(id)||measure&&id==='date')return 'date';
  if(measure&&id===amountColumn(measure))return aggregateKinds.get(measure.aggregate)??'quantity';
  if(['text','choice','bool','enum'].includes(kind)||name.replace(prose,'')!==name)return null;
  if(field.semantic==='points'||points.test(unit)||points.test(name))return 'points';
  if(measureKinds.includes(field.semantic))return field.semantic;
  if(unit&&unit!=='1')return /^(?:元|人民币|cent|cents|yuan|CNY|RMB|USD|EUR)$/iu.test(unit)?'money':'quantity';
  if(kind==='integer'&&formats.has(id))return formats.get(id)==='money'?'money':'quantity';
  if(kind==='money'||field.semantic==='money'||kind==='integer'&&form?.money?.includes(id))return 'money';
  if(!['integer','decimal','number'].includes(kind)||['rowId','minute'].includes(id))return null;
  // Compiled collections lower both counts and minor units to integers. A
  // declared non-currency unit or an explicit process binding takes priority.
  return !form&&price.test(name)?'money':'quantity';
}

function requestFacts(text) {
  const active=[],uses=new Set(),hints=new Set();
  let blocked=false,formExcluded=false,description=false;
  for(const sentence of text.split(/[。；;！!\n]|\.\s+/u)) {
    const parts=sentence.replace(noPoints,'').split(/[，,]|但是|但要|\bbut\b|\s+(?=without\b)/iu);
    const positive=parts.filter(part=>{
      const denial=part.match(excluded)?.[0];
      if(!denial)return true;
      if(/表单|forms?/iu.test(denial))formExcluded=true;
      if(/金额|货币|人民币|价格|单价|售价|money|currency|prices?/iu.test(denial))blocked=true;
      return false;
    }).join(' ');
    active.push(positive);
    const subject=positive.replace(prose,'');
    if(subject!==positive)description=true;
    if(pricedInPoints.test(positive)||priceIsText.test(positive))blocked=true;
    const tasks=Object.keys(operations).filter(key=>operations[key].test(subject));
    if(!tasks.length)continue;
    for(const key of tasks)uses.add(key);
    const value=subject.replace(/\bprice list\b/giu,'');
    // A price mentioned inside a description can include an example amount.
    const amount=price.test(value)||(subject===positive&&currency.test(value));
    if(amount||(tasks.includes('payment')&&tasks.length>1))hints.add('money');
    if(points.test(subject))hints.add('points');
    if(/日期|\bdates?\b/iu.test(subject))hints.add('date');
    const measurement=aggregateKinds.get(measureIntent(subject));
    if(measurement)hints.add(measurement);
    if(/数量|件数|\bquantit(?:y|ies)\b/iu.test(subject))hints.add('quantity');
  }
  return {scope:active.join(' '),uses,hints,blocked:blocked||description&&!hints.has('money'),formExcluded};
}

// Only finite semantic categories go to the workflow. Never copy examples,
// user content, field values or unresolved project decisions into guidance.
function assessment(text,context) {
  const {scope,uses,hints,blocked,formExcluded}=requestFacts(text);
  const model=context.base?.model??context;
  const inputs=[...list(context.fields),...list(model.actions).flatMap(a=>list(a.inputFields))];
  const form=context.presentation?.recordForm,measure=context.presentation?.activity?.measure;
  const effects=context.presentation?.effects;
  const formats=new Map();
  if((context.id==='space.llm.collection'||context.domain==='collection')&&validEffects(effects,model,context.sources)) {
    for(const effect of effects){
      if(effect.queryId!=='query.collection.list'||!['download.csv','format.number'].includes(effect.kind))continue;
      for(const f of effect.formats??[])formats.set(f.fieldId,f.kind);
    }
  }
  const semantics=inputs.length?new Set(inputs.map(f=>inputSemantic(f,form,measure,formats)).filter(Boolean)):hints;
  if(inputs.length)uses.add('entry');
  const incompatible=inputs.length>0&&!semantics.has('money')&&
    (form||measure||formats.size||semantics.has('points')||inputs.some(f=>price.test(f.label??f.name??'')));
  if(blocked)semantics.delete('money');
  const hasForm=inputs.length||matches['form-errors'].test(scope)||uses.has('entry')&&semantics.size;
  return {requested:requestedOperations(text),scope,semantics:[...semantics].sort(),operations:[...uses].sort(),form:!formExcluded&&!!hasForm,
    formExcluded,blocked:blocked||!!incompatible};
}

// Rechecking can only suppress incompatible pins. Refresh semantic hints for
// the next packet without rewriting the bundle or changing advice identities.
export function applicablePracticeEntries(entries,text,context) {
  if(!entries.length)return [];
  const facts=assessment(text,context);
  return entries.flatMap(entry=>{
    const p=resolvePractice(entry);
    if(!p||facts.requested.get(p.id)===false||(p.id==='money-boundaries'&&facts.blocked)||(p.id==='form-errors'&&facts.formExcluded))return [];
    if(!entry.applicability?.semantics)return [entry];
    return [{...entry,applicability:practiceApplicability(p,facts)}];
  });
}

// Take only known categories, including when rebuilding a historical packet.
// A practice must never be interpreted as an explicitly selected clause.
export function practiceApplicability(practice,facts={}) {
  const scope={source:'engineering-practice',guidanceOnly:true};
  const kinds=practice.id==='money-boundaries'?['money']:practice.id==='form-errors'?['money','date','points',...measureKinds]:[];
  const semantics=kinds.filter(key=>list(facts.semantics).includes(key)).sort();
  if(semantics.length) {
    scope.semantics=semantics;
    scope.operations=Object.keys(operations).filter(key=>list(facts.operations).includes(key)).sort();
  }
  return scope;
}

// A removable default filter says nothing about permission to read other rows.
function explicitVisibility(text){
  return text.split(/[，,。；;！!？?\n]|但是|同时|但|\bbut\b/iu).some(part=>{
    const rule=part.replace(/(?:默认|初始|打开时|进入时)(?:筛选|显示)?(?:仅|只)(?:查看|看见|看到|看)|\b(?:by default|initially|start (?:with a filter to|by))\s+only (?:see|view|read)\b/giu,'');
    return matches['scoped-visibility'].test(rule);
  });
}
function selection(text,context) {
  if(context.useTemplateDefaults===false)return [];
  const facts=assessment(text,context);
  return currentPractices.filter(p=>{
    if(p.id==='scoped-visibility')return explicitVisibility(text)&&matches[p.id].test(facts.scope);
    if(p.id==='money-boundaries')return facts.semantics.includes('money');
    if(p.id==='form-errors')return facts.form;
    return facts.requested.get(p.id)??matches[p.id]?.test(facts.scope);
  }).map(practice=>({practice,facts}));
}
export function selectPractices(text,context={}) {
  return selection(String(text),context).map(({practice})=>practice);
}
export function practiceEntries(text,context={}) {
  const lang=/\p{Script=Han}/u.test(text)?0:1;
  return selection(String(text),context).map(({practice:p,facts})=>({id:practiceId(p),version:p.version,
    hash:p.hash,title:Array.isArray(p.title)?p.title[lang]:p.title,text:practiceAdvice(p,lang),applicability:practiceApplicability(p,facts)}));
}
// Only new, automatically guided projects use this pass. It sees the compiled
// field model locally. The first prompt and previously installed bundles stand.
export function reconcilePractices({text,initial=[],facts={},excluded=[],useTemplateDefaults=true}){
  const before=new Map(initial.filter(resolvePractice).map(entry=>[entry.id,entry]));
  const skip=new Set(excluded),selected=[],added=[],removed=[],reasons=[];
  const candidates=useTemplateDefaults?practiceEntries(text,facts):[];
  for(const entry of candidates){
    const id=entry.id;
    if(skip.has(id)||skip.has(resolvePractice(entry).id))continue;
    const prior=before.get(id);
    const chosen=prior?{...prior,applicability:entry.applicability}:entry;
    selected.push(chosen);
    if(!prior)added.push(chosen);
    reasons.push({id,reason:prior?'retained':'compiled-model'});
  }
  for(const entry of before.values())if(!selected.some(e=>e.id===entry.id)){
    removed.push(entry);
    reasons.push({id:entry.id,reason:!useTemplateDefaults?'disabled':skip.has(entry.id)||skip.has(resolvePractice(entry).id)?'excluded':'outside-scope'});
  }
  return {selected,added,removed,reasons};
}
function practiceAdvice(p,lang) {
  if(typeof p.guidance==='string')return 'Default only where the user is silent. '+p.guidance+' '+p.exceptions;
  return (lang?'Default only where the user is silent. ':'仅补全用户未指定的部分。')+p.guidance[lang];
}
export function resolvePractice(entry) {
  if(!entry?.id?.startsWith('knowledge.practice.'))return null;
  const p=editions.get(`${entry.id.slice('knowledge.practice.'.length)}@${entry.version}`);
  return p && (entry.hash===undefined||entry.hash===p.hash) && [0,1].some(lang=>entry.text===practiceAdvice(p,lang)) ? p : null;
}
export function practiceContext(knowledgeInput,context) {
  const records=new Map(context.records.map(r=>[r.id,r])),provenance=new Map(context.provenance.map(p=>[p.recordId,p]));
  // A retained edition and its successor can have byte-identical advice. Bind
  // sidecars by basis AND edition so the supplied hash never shadows a pin.
  for(const basis of ['supplied','pinned'])for(const r of knowledgeInput[`${basis}Records`]??[]) {
    const meta=knowledgeInput.recordProvenance?.find(m=>m.basis===basis&&m.recordId===r.id&&m.version===r.version&&m.excerptHash===r.sha256);
    const practice=resolvePractice({...r,hash:meta?.sourceEntryHash});
    const reference=!r.id.startsWith('knowledge.practice.')&&meta?.applicability?.knowledgeSelection;
    if(!reference&&!practice)continue;
    records.set(r.id,r);
    provenance.set(r.id,{recordId:r.id,kind:reference?'selected-reference':'engineering-practice',
      version:r.version,excerptHash:r.sha256,selected:true,adopted:false,...(reference?{applicability:meta.applicability}:
        {sourceEntryHash:practice.hash,applicability:practiceApplicability(practice,meta?.applicability)})});
  }
  return {records:[...records.values()],provenance:[...provenance.values()]};
}

// Interpret a response only when a user clause links it to the same operation.
export function retryPolicy(sources,operation) {
  const subject=operation==='receipt'?/收货|回执|入库|recei(?:pt|v)/iu:/调拨|过账|post(?:ing|ed)?|transfer/iu;
  for(const s of [...sources].reverse()) {
    if(!['user_stated','feedback'].includes(s.kind))continue;
    for(const line of s.text.split(/[。！；;\n]|\.\s/u).reverse()) {
      if(!subject.test(line)||!/重复|重试|重发|再次|duplicate|resend|retry|already .?posted|twice/iu.test(line))continue;
      if(/(?:允许重复|每次|重复.{0,8}也)(?:过账|收货|入库|计入|记一笔|增加库存)|count (?:each|every) (?:retry|duplicate)/iu.test(line))return 'separate';
      if(/返回(?:首次|第一次|原)(?:的|有)?(?:结果|响应)|return (?:the )?(?:original|previous|first) (?:result|response)/iu.test(line))return 'original';
      if(/(?:不|不得|不能|不要)拒绝|(?:do not|never|must not) reject/iu.test(line))continue;
      if(/拒绝|禁止重复|不得重复|不能重复|\breject(?:ed)?\b/iu.test(line))return 'reject';
    }
  }
  return 'unchanged';
}
export function probeStockRetry({practice,action,sources,first,input,execute}) {
  if(!practice||first.status!=='allowed')return null;
  const name=`${action.id} ${action.name}`;
  const operation=/过账|\bpost(?:ing)?\b/iu.test(name)?'posting':/入库|收货|\breceive\b|\breceipt\b/iu.test(name)?'receipt':null;
  if(!operation||!action.effects.some(e=>/stock|inventory|warehouse|receipt|库存|收货/iu.test(e.fieldId))||
    !action.inputFields.some(f=>/单号|编号|回执|(?:transfer|order|receipt|request|document|posting|transaction)[. _-]*(?:id|no|number|key)\b/iu.test(`${f.id} ${f.name}`)))return null;
  const expected=retryPolicy(sources,operation);
  const base={id:practice.id,version:practice.version,hash:practice.hash,expected};
  if(expected==='separate')return {...base,passed:null,status:'excluded'};
  try {
    const again=execute(structuredClone(first.state),structuredClone(input));
    const unchanged=isDeepStrictEqual(first.state,again.state);
    // The simulator includes a private pre-state and scope trace in each result.
    const {state:one,before:prior,recordScope:scope,...response}=first;
    const {state:two,before:previous,recordScope:trace,...repeated}=again;
    const sameResponse=isDeepStrictEqual(response,repeated);
    const passed=unchanged && (expected==='original'?sameResponse:expected==='reject'?again.status==='denied':['allowed','denied'].includes(again.status));
    const hasOutput=['result','output','response','body'].some(key=>Object.hasOwn(response,key))||Boolean(response.notices?.length);
    if(expected==='original'&&passed&&!hasOutput)return {...base,passed:null,status:'no-response',unchanged,sameResponse};
    return {...base,passed,status:again.status,unchanged,sameResponse};
  } catch {return {...base,passed:null,status:'unavailable'};}
}

// A short menu of decisions with a concrete, supportable first choice. Other
// practices can inform checks without deciding a business policy for the user.
const decisionBasis = new Map([
  ['preserve-existing', ['change-history','Keep previous agreements when changing terms going forward.']],
  ['release-hold', ['reserve-release','Release only the remaining active hold when cancelling.']],
  ['keep-draft', ['concurrent-edits','On a conflicting edit retain the draft and show the latest saved state.']],
  ['historical-roster', ['snapshot-membership','Keep the roster used for an earlier event when membership changes.']],
  ['prevent-double-use', ['stock-retry','Applying the same transaction twice should have one effect.']],
  ['preserve-input', ['form-errors','Keep valid fields when correcting a form.']],
]);
export function decisionPractices(excluded=[]){
  const skip=new Set(excluded);
  const supported=new Set([...decisionBasis.values()].map(([id])=>id));
  return currentPractices.filter(p=>supported.has(p.id)&&!skip.has(p.id)&&!skip.has(practiceId(p))).map(p=>({id:practiceId(p),version:p.version,
    hash:p.hash,title:p.title,text:practiceAdvice(p,1),applicability:practiceApplicability(p)}));
}
export function decisionIndex(entries){
  const ids=new Set(entries.map(e=>resolvePractice(e)?.id));
  return [...decisionBasis].filter(([, [id]])=>ids.has(id)).map(([basis,[id,meaning]])=>`${id} / ${basis}: ${meaning}`).join('\n');
}
export function selectDecisionPractices(decision,entries){
  const basis=decision.decision==='effective-scope'&&decision.affectsExisting&&decision.action==='change'?'preserve-existing':decision.basis;
  const [id]=decisionBasis.get(basis)??[];
  if(!id||decision.practice&&decision.practice!==id)return [];
  return entries.filter(e=>e.hash&&resolvePractice(e)?.id===id);
}
export function validDecisionReference(ref,basis){
  const [id]=decisionBasis.get(basis)??[];
  const p=id&&editions.get(`${id}@${ref?.version}`);
  return !!p&&ref?.id===practiceId(p)&&ref.hash===p.hash&&Object.keys(ref).length===3;
}
