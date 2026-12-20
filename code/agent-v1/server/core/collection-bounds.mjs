// Parse the request independently of the proposed min/max. A value elsewhere
// in the message (including a sample row) is never evidence for a guard.
const invalid=()=>{throw new Error('The request needs the detailed requirements workflow.');};
const numeric=field=>['integer','money','decimal'].includes(field.kind);
const scale=field=>field.kind==='money'?2:field.scale??0;
const compact=value=>value.normalize('NFKC').toLowerCase().replace(/−/gu,'-').replace(/\s+/gu,'');
const unitsOf=label=>label.match(/\(([^()]+)\)$/u)?.[1];
const bareName=label=>compact(label).replace(/\([^()]+\)$/u,'');
const unitPrefixes=new Map([
  ['°c','摄氏'],['摄氏度','摄氏'],['°f','华氏'],['华氏度','华氏'],
  ['kg','千克'],['km','千米'],['m','米'],['mm','毫米'],
]);
const operators=[
  ['min',0,/(?:不得|不能|不可|不)(?:低于|小于|少于)|大于或?等于|至少|最少|最低价?|最小值|下限|>=|≥|atleast|minimum|min:|(?:not|no)lessthan|greaterthanorequalto/u],
  ['max',0,/(?:不得|不能|不可|不)(?:高于|大于|多于|超过)|小于或?等于|至多|最多|最高价?|最大值|上限|<=|≤|atmost|maximum|max:|nomorethan|notexceed|lessthanorequalto/u],
  ['min',1,/大于|高于|超过|>|greaterthan|morethan|above/u],
  ['max',-1,/小于|低于|少于|<|lessthan|below/u],
];
const signs=/非负整数|非负[数值]?|(?:不能|不得|不可|不允许)(?:为|是|填)?负[数值]?|正整数|正数|non-?negative(?:integer)?|positive(?:integer|number)?/u;
const allowance=/(?:允许|可以|可|支持)(?:输入|填写|填|为|是|有)?(?:负[数值]?|零|0|(?:[一二两三四五六1-6]位)?小数)(?:(?:和|或|及|与|、)(?:零|0|负[数值]?|(?:[一二两三四五六1-6]位)?小数))*|(?:canbe|maybe|allows?)(?:negative(?:numbers?)?|zero)(?:(?:and|or)(?:zero|negative))?|(?:不设|没有|无)[上下]限/u;
// Keep the matched group. Searching a second time for 允许 in 不允许 would
// turn a prohibition into permission.
const indicator=new RegExp(`(?<permit>${allowance.source})|${signs.source}|${operators.map(op=>op[2].source).join('|')}`,'u');
// If a phrase signals a rule outside the simple grammar, leave it for the
// full workflow even if the extraction omitted both bounds.
const unsupported=[
  /非零|(?:不能|不可|不得|不允许|禁止|不)(?:为|填|填写|输入|是)?[零0]|负数|负值|负整数|≠|!=|[<>≤≥]|等于/u,
  /介于|范围|倍数|固定为|(?:必须[为是]|取值为|^或者?)[+-]?[零\d]|\d(?:元)?(?:起|以[上下内]|到|至|[-~])/u,
  /(?:必须|要求)保留(?:[三四五六七八九]|[3-9]|\d{2,})位小数/u,
  // 比较、对比 and 比如 introduce displays and examples, not comparisons between inputs.
  /(?<![对相同环占])比(?![较如例值率]).+[高低大小贵]/u,
  /between|non-?zero|negative|limit|mustnot|cannotbe|(?:higher|lower)than/u,
];
const bridge=/^(?:[:(]|的|值|字段|列|也|只|仅|允许|需|必须|须|要求|应|为|是|要|均|填|输入|is|mustbe|shouldbe|must|only|allow)*$/u;
const qualifierStart=/(?:^|[、:(]|登记|记录|输入|填写|录入|记下|添加|包含|包括|的|及|和|与|record|log|enter|track|and|with)$/u;

function checkUnit(field,unit,suffix) {
  const stated=unitsOf(compact(field.label));
  if(/^(?:元|人民币|yuan|rmb|cny)$/u.test(suffix)) {
    if(field.kind!=='money'&&unit!=='money')invalid();
  } else if(/^(?:美?分|cents?)$/u.test(suffix)) {
    if(field.kind!=='integer'||unit!=='cents')invalid();
  } else if(/^(?:积分|点数|points?)$/u.test(suffix)) {
    if(field.kind!=='integer'||unit!=='points')invalid();
  } else if(suffix!==stated && !(field.kind==='integer'&&!unit&&!stated&&/^(?:件|个|条|人|份|次|本|台)$/u.test(suffix)))invalid();
}

// Work in integer ticks throughout, including strict inequalities. No rounding
// or implicit conversion between yuan, cents, points and physical units.
function literal(field,unit,tail,offset) {
  const match=tail.match(/^(?:为|是|值为|:|is|of)?([+-]?)(\d+|零)(?:\.(\d+))?(.*)$/u);
  if(!match)invalid();
  const [,sign,whole,fraction='',suffix]=match;
  if(field.kind==='text') {
    if(!/^(?:个?字(?:符)?|characters?|chars?)$/u.test(suffix))invalid();
  } else if(suffix)checkUnit(field,unit,suffix);
  const places=scale(field);
  if(/[1-9]/u.test(fraction.slice(places)))invalid();
  const amount=Number(sign+(whole==='零'?'0':whole)+fraction.slice(0,places).padEnd(places,'0'));
  if(!Number.isSafeInteger(amount)||!Number.isSafeInteger(amount+offset))invalid();
  return amount+offset;
}

function fieldMatcher(fields) {
  const aliases=new Map();
  fields.forEach((field,index)=>{
    const label=compact(field.label);
    const base=bareName(label),unit=unitsOf(label);
    const prefix=unitPrefixes.get(unit);
    const names=new Set([label,base]);
    if(prefix&&!base.startsWith(prefix))names.add(prefix+base);
    for(const name of names) {
      if(name)aliases.set(name,aliases.has(name)?null:index);
    }
  });
  const names=[...aliases.keys()].sort((a,b)=>b.length-a.length);
  const matcher=new RegExp(names.map(RegExp.escape).join('|'),'gu');
  return part=>[...part.matchAll(matcher)].map(m=>({index:aliases.get(m[0]),start:m.index,end:m.index+m[0].length}));
}

function normalizeText(text) {
  return compact(text.replace(/\.(?=\s|$)/gu,'。').replace(/\n/gu,'。').replace(/(\d)\s+(?=\d)/gu,'$1~'))
    .replace(/(?<=\d),(?=\d)/gu,'_').replace(/\b\d{4}-\d{2}-\d{2}\b/gu,'#').replace(/\)(?=和|与|及|、|and)/gu,'),').replace(/并且|且|同时/gu,',');
}

// A decimal in a different column is not evidence for changing an integer
// measurement or its scale. Prefer a local name, then a unit or a sole owner.
export function collectionDecimalPlaces(text,fields) {
  const places=new Map();
  const source=normalizeText(text);
  if(!/\d\.\d/u.test(source))return places;
  const mentions=fieldMatcher(fields);
  const units=fields.map(f=>unitsOf(compact(f.label)));
  let previous=[];
  for(const part of source.split(/[,;。!]/u)) {
    for(const match of part.matchAll(/\d+\.(\d+)/gu)) {
      const tail=part.slice(match.index+match[0].length);
      const local=mentions(part.slice(0,match.index)).at(-1);
      const matching=units.flatMap((unit,i)=>unit&&tail.startsWith(unit)?[i]:[]);
      const index=local?local.index:matching.length===1?matching[0]:previous.length===1?previous[0]:null;
      if(index!==null)places.set(index,Math.max(places.get(index)??0,match[1].length));
    }
    previous=mentions(part).map(m=>m.index);
  }
  return places;
}

function resolveField({fields,units,mentions,measures},context,prefix,suffix,permit) {
  if(permit&&/^(?:数值|读数|测量值)$/u.test(prefix)&&measures.length===1)return measures[0].index;
  const refs=mentions(prefix);
  // A short reference such as 温度 may refer to 摄氏温度, but not to both
  // 室内温度 and 室外温度. Never guess a missing subject for a numeric bound.
  if(permit&&!refs.length&&prefix.length>=2&&!bridge.test(prefix)) {
    const matches=measures.filter(m=>m.name.endsWith(prefix));
    if(matches.length!==1)invalid();
    return matches[0].index;
  }
  const last=refs.at(-1);
  // An omitted longer field (e.g. 会员单价) cannot donate its rule to 单价.
  if(last&&(last.index===null||!qualifierStart.test(prefix.slice(0,last.start))))invalid();
  const gap=prefix.slice(last?.end??0).replace(/^\(([^()]+)\)/u,(_,unit)=>{
    if(!last)invalid();
    checkUnit(fields[last.index],units.get(last.index),unit);
    return '';
  });
  if(!bridge.test(gap))invalid();
  // A parenthesized qualifier attaches to its immediate field. A detached
  // phrase must have one plausible owner, never just the last numeric column.
  const characters=/(?:字(?:符)?|characters?|chars?)$/u.test(suffix);
  const owners=new Set(last?refs.map(m=>m.index):context);
  if(owners.has(null))invalid();
  const candidates=[...owners].filter(i=>characters?fields[i].kind==='text':numeric(fields[i]));
  if(!last&&!candidates.length&&permit&&measures.length===1)return measures[0].index;
  if(!(last&&gap.endsWith('('))&&candidates.length!==1)invalid();
  const index=last?last.index:candidates[0];
  if(!candidates.includes(index))invalid();
  return index;
}

function requests(text,fields,units) {
  const mentions=fieldMatcher(fields);
  const measures=fields.flatMap((field,index)=>numeric(field)?[{index,name:bareName(field.label)}]:[]);
  const scope={fields,units,mentions,measures};
  const permitted=new Map();
  let context=[];
  const source=normalizeText(text);
  for(const {name,index} of measures) {
    const prefix=unitPrefixes.get(unitsOf(compact(fields[index].label)));
    if(prefix==='华氏'&&source.includes('摄氏'+name)||prefix==='摄氏'&&source.includes('华氏'+name))invalid();
  }
  for(const raw of source.split(/[,;。]|!(?!=)/u)) {
    const part=raw.replace(/\)$/u,'');
    const hit=part.match(indicator);
    if(!hit) {
      if(unsupported.some(rule=>rule.test(part)))invalid();
      context=mentions(raw).map(m=>m.index);
      continue;
    }
    if(/如果|当.+时|才|否则|除非|(?:^|[,(])若|\?|吗|是否|建议|when|unless/u.test(source) ||
       /例如|比如|示例|example/u.test(part))invalid();
    const prefix=part.slice(0,hit.index),suffix=part.slice(hit.index+hit[0].length);
    const index=resolveField(scope,context,prefix,suffix,hit.groups.permit);
    context=[index];
    const field=fields[index];
    if(hit.groups.permit) {
      if(!numeric(field)||(/小数/u.test(hit[0])&&field.kind==='integer'))invalid();
      for(const [,places] of hit[0].matchAll(/([一二两三四五六1-6])位小数/gu)) {
        const count=Number(places)||'零一二三四五六'.indexOf(places.replace('两','二'));
        if(count!==scale(field))invalid();
      }
      if(suffix) {
        if(!/[零0]$/u.test(hit[0]))invalid();
        checkUnit(field,units.get(index),suffix);
      }
      permitted.set(index,(permitted.get(index)??'')+hit[0]);
      continue;
    }
    const op=operators.find(([, ,rule])=>rule.test(hit[0]));
    let key='min',bound;
    if(op) {
      key=op[0];
      bound=literal(field,units.get(index),suffix,op[1]);
    } else {
      if(suffix||!numeric(field))invalid();
      if(/整数|integer/u.test(hit[0])&&field.kind!=='integer')invalid();
      bound=/正|^positive/u.test(hit[0])?1:0;
    }
    if(field.kind==='text'&&(key!=='max'||bound<1||bound>4000))invalid();
    if(field[key]!==undefined&&field[key]!==bound)invalid();
    field[key]=bound;
    if(field.min>field.max)invalid();
  }
  for(const [i,words] of permitted) {
    const {min,max}=fields[i];
    if((/负|negative/u.test(words)&&min>=0)||(/[零0]|zero/u.test(words)&&(min>0||max<0))||
       (/下限/u.test(words)&&min!==undefined)||(/上限/u.test(words)&&max!==undefined))invalid();
  }
}

export function applyCollectionBounds(text,fields,plan,units) {
  requests(text,fields,units);
  const discarded=[];
  fields.forEach((field,i)=>{
    for(const key of ['min','max']) {
      const value=plan.fields[i][key];
      if(value==null)continue;
      if(!Number.isFinite(value))invalid();
      if(field[key]!==undefined) {
        if(field[key]/10**scale(field)!==value)invalid();
      } else {
        // Preserve the stricter calculator contract for operand validation.
        if(plan.calculation)invalid();
        discarded.push({fieldId:field.id,label:field.label,key,value,reason:'not_requested'});
      }
    }
  });
  return discarded;
}
