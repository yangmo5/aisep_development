import { independentStatus } from '../independent-status.js';

import { label, legacyActions, term, validCaption } from '../kernel-vocabulary.js';
export { label };

export function recordLabel(reference, zh, labels) {
  const { entity, id, command, query } = reference ?? {};
  const quote=typeof reference?.quote==='string' ? reference.quote : '';
  if (entity) {
    const name=term(labels,'entities',entity,zh,zh ? label(entity,true) : entity);
    if (!quote) return name+(id==null ? '' : ` #${id}`);
    return zh && quote.startsWith(`${entity} #`) ? name+quote.slice(entity.length) : quote;
  }
  for (const [group,key] of [['commands',command],['queries',query]]) {
    if (typeof key!=='string' || !key.trim()) continue;
    const fallback=zh && Object.hasOwn(legacyActions,key) ? legacyActions[key] : key;
    const name=term(labels,group,key,zh,fallback);
    return quote.startsWith(`${key} · `) ? name+quote.slice(key.length) : name;
  }
  return quote;
}

function versionForRequest(kernel, requestId) {
  if (!kernel || typeof requestId !== 'string' || !requestId) return null;
  return [kernel.current, ...(kernel.history || [])].find((version) =>
    typeof version?.request === 'string' && version.request === requestId) ??
    [kernel.current, ...(kernel.history || [])].find((version) =>
      Array.isArray(version?.appearances) && version.appearances.includes(requestId));
}

function previewRequestIds(preview, turns) {
  const request = preview?.request;
  if (typeof request !== 'string' || !request) return [];
  const active = Array.isArray(turns)
    ? turns.findLast((turn) => turn?.requestId === request)
    : null;
  const recorded = Array.isArray(active?.result?.preview?.steps)
    ? active.result.preview.steps
    : [];
  return [request, ...recorded].filter((id) => typeof id === 'string' && id);
}

function previewContainsRequest(preview, requestId, turns) {
  if (typeof requestId !== 'string' || !requestId) return false;
  return previewRequestIds(preview, turns).includes(requestId);
}

export function kernelReply(turn, kernel, tr, turns = []) {
  const gap=turn.result?.unimplemented;
  if (gap && turn.status==='blocked') {
    const phrase=gap.quotes.length===1 && gap.quotes[0].length<=96 ? gap.quotes[0] : '';
    const summary=phrase ? tr(`我还没能实现「${phrase}」`, `I couldn’t implement “${phrase}”`) :
      tr('这次没能生成完整的原型', 'I couldn’t complete this prototype');
    const detail=gap.unlocated ? tr('有些要求未能定位到具体原话。','I couldn’t match every issue to your exact words. ') : '';
    const kept=gap.revision ? tr(`V${gap.revision} 和试用记录保持原样。`,`V${gap.revision} and the trial data are unchanged. `) : '';
    const edit=turn.answers?.length ? tr('可以修改回答后再提交。','Edit your answers and submit again.') :
      tr('可以修改原话后再发送。','Edit your request and send it again.');
    return summary+tr('。','. ')+detail+kept+edit;
  }
  if (!kernel || turn.status !== 'note') return;
  const requestId = turn.requestId;
  const mixedPreview = kernel.preview && kernel.preview.presentationOnly !== true &&
    (kernel.preview.changes?.length > 0 || previewRequestIds(kernel.preview, turns).length > 1);
  if (turn.result?.presentationOnly) {
    const version = versionForRequest(kernel, requestId);
    if (version?.request === requestId)
      return tr(`界面调整已纳入工作版 V${version.number}。`,`Design change included in working version V${version.number}.`);
    if (version)
      return tr(`界面已更新，业务仍为 V${version.number}。`,`Design updated. Business rules remain at V${version.number}.`);
    return kernel.preview?.request === requestId
      ? mixedPreview
        ? tr('当前预览还包含前面未采用的业务改动，可在右侧试用后选择采用或放弃。',
          'The current preview also includes earlier unadopted business changes. Try it on the right, then adopt or discard it.')
        : tr('右侧可以试用新界面，业务规则保持不变。','Try the new design on the right. The business rules are unchanged.')
      : previewContainsRequest(kernel.preview, requestId, turns)
        ? tr('这一步已被后续预览替代。','This preview step was replaced by a later preview.')
        : tr('这次界面调整未采用。','The design change was not applied.');
  }
  const accepted = versionForRequest(kernel, requestId);
  if (accepted) return tr(`已采用改动，保存为 V${accepted.number}。`, `Changes adopted as V${accepted.number}.`);
  return kernel.preview?.request === requestId
    ? tr('请在右侧预览改动，试用后选择采用或放弃。','Try the preview on the right, then adopt or discard it.')
    : previewContainsRequest(kernel.preview, requestId, turns)
      ? tr('这一步已被后续预览替代。','This preview step was replaced by a later preview.')
      : tr('这次改动未采用。','These changes were not adopted.');
}
function flag(name, value, zh) {
  if (zh && /^已[\p{Script=Han}]{2,5}$/u.test(name)) return value ? name : `未${name.slice(1)}`;
  return `${name} ${zh ? value ? '是' : '否' : value ? 'yes' : 'no'}`.trim();
}

const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const is = (value, op) => Array.isArray(value) && value[0] === op;
const verbs = {
  eq:['为','is'], ne:['不是','is not'], gt:['大于','is greater than'], gte:['至少为','is at least'],
  lt:['小于','is less than'], lte:['不超过','is at most'], add:['加上','plus'], sub:['减去','minus'],
  mul:['乘以','times'], div:['除以','divided by'],
};

// Only collapse the complete lowering, including the correction for negative fractions.
function rounded(ast) {
  if (!is(ast,'sub') || !is(ast[1],'sub') || !is(ast[1][2],'mod')) return;
  const x = ast[1][1], fraction = ['mod',x,1];
  if (same(ast[1][2],fraction) && same(ast[2],['if',['lt',fraction,0],1,0])) return {x};
}

function vocabulary(spec, zh) {
  const word = (cn,en) => zh ? cn : en;
  const name = (group, key, fallback) => {
    // A legacy noun may have a different meaning as a verb. Keep ambiguous action ids intact.
    if (group==='commands' && !Object.hasOwn(legacyActions,key)) fallback ??= label(key,false);
    return term(spec.labels,group,key,zh,fallback ?? label(key,zh));
  };
  const entity = id => name('entities',id);
  const field = (id,key) => name('fields',`${id}.${key}`,label(key,zh));
  const input = (id,key,ref,read) => {
    const fallback=ref ? term(spec.labels,'fields',`${ref.entity}.${ref.key}`,zh,label(key,zh)) : label(key,zh);
    // Input labels are keyed by operation id. A query must not borrow a homonymous command input.
    if (read && spec.contract.commands.some(c=>c.id===id && c.input.some(f=>f.id===key))) return fallback;
    return name('inputs',`${id}.${key}`,fallback);
  };
  const value = (v, ref) => {
    if (v === null) return word('未填写','empty');
    if (v === '') return word('空文本','empty text');
    if (typeof v !== 'string') return v;
    const column = ref && spec.contract.entities.find(e => e.id===ref.entity)?.fields.find(f => f.id===ref.key);
    return column?.values?.includes(v) ? name('values',`${ref.entity}.${ref.key}.${v}`,label(v,zh)) : v;
  };
  return {contract:spec.contract,zh,word,name,entity,field,input,value,join:word('、',', '),space:word('',' ')};
}

// Plain boolean fields in predicates need an explicit value. As operands they remain field names.
function predicate(ast,ctx) {
  const text=expression(ast,ctx);
  return is(ast,'row') || is(ast,'input') || is(ast,'actor.attr') ? flag(text,true,ctx.zh) : text;
}

function expression(ast, ctx, ref) {
  const {zh,word,role,field,input,entity,space,table,rule} = ctx;
  if (!Array.isArray(ast)) return ctx.value(ast,ref);
  const [op,x,y,z] = ast;
  const show = (v,column) => expression(v,ctx,column);
  const column = v => is(v,'row') ? {entity:v[2]===1 ? ctx.outer : table,key:v[1]} : is(v,'input') ? ctx.destinations?.get(v[1]) : undefined;
  const bracket = v => word(`（${v}）`,`(${v})`);
  const nested = v => {
    const part = show(v);
    return Array.isArray(v) && ['add','sub','mul','div','mod','if'].includes(v[0]) ? bracket(part) : part;
  };
  switch (op) {
    case 'row': return y===1 ? word(`本条${entity(ctx.outer)}的`,`this ${entity(ctx.outer)}’s `) + field(ctx.outer,x) : field(table,x);
    case 'input': return input(rule,x,ctx.destinations.get(x),ctx.read);
    case 'actor.id': return word('本人','me');
    case 'actor.hasRole': return role == null ? word(`身份为${ctx.name('roles',x)}`,`role is ${ctx.name('roles',x)}`) : role === x;
    case 'actor.attr': return word('本人的','my ') + label(x,zh);
    case 'now': return word('当前时间','current time');
    case 'not': {
      const a = show(x);
      if (typeof a === 'boolean') return !a;
      if (is(x,'row') || is(x,'input')) return flag(a,false,zh);
      if (is(x,'exists')) return word('不','not ') + a;
      return word('不满足','not ') + bracket(a);
    }
    case 'if': {
      const a = predicate(x,ctx);
      if (typeof a === 'boolean') return show(a ? y : z,ref);
      const branch = v => {
        const part = show(v,ref);
        if (typeof part === 'boolean') return part ? word('是','yes') : word('否','no');
        return is(v,'if') ? bracket(part) : part;
      };
      const yes = branch(y), no = branch(z);
      return word(`若${a}则为${yes}，否则为${no}`,`if ${a} then ${yes}, otherwise ${no}`);
    }
    case 'and': case 'or': {
      const any = op === 'or', parts=[];
      for (const v of ast.slice(1)) {
        const part = predicate(v,ctx);
        if (part === any) return any;
        if (part !== !any) parts.push(is(v, any ? 'and':'or') ? bracket(part) : part);
      }
      return parts.length ? parts.join(any ? word(' 或 ',' or ') : word(' 且 ',' and ')) : !any;
    }
    case 'count': case 'exists': case 'sum': {
      const inner = {...ctx,outer:table,table:x};
      const filter = predicate(y,inner);
      if (filter === false) return op === 'exists' ? false : 0;
      const subject = filter === true ? entity(x) : ctx.compact
        ? word('符合条件的','matching ') + entity(x) : entity(x) + bracket(filter);
      if (op === 'count') return word(`${subject}的条数`,`number of ${subject}`);
      if (op === 'exists') return word(`存在${subject}`,`there are ${subject}`);
      const amount = expression(z,inner);
      return word(`${subject}的${amount}合计`,`total ${amount} for ${subject}`);
    }
    case 'len': {
      const text=show(x);
      return word(`${text}的长度`,`length of ${text}`);
    }
    case 'trim': {
      const text=show(x);
      return word(`${text}去除首尾空白后`,`trimmed ${text}`);
    }
    case 'in': {
      const value=show(x), options=ast.slice(2).map(v=>show(v,column(x)));
      if (typeof value==='boolean' && options.every(o=>typeof o==='boolean')) return options.includes(value);
      const display=v=>typeof v==='boolean' ? flag('',v,zh) : v;
      return display(value)+word('是以下之一',' is one of ')+options.map(display).join(ctx.join);
    }
    case 'min': case 'max': {
      const a=nested(x), b=nested(y);
      return op==='min' ? word(`${a}与${b}中的较小值`,`the lesser of ${a} and ${b}`)
        : word(`${a}与${b}中的较大值`,`the greater of ${a} and ${b}`);
    }
    case 'mod': {
      const a=nested(x), b=nested(y);
      return word(`${a}除以${b}的余数`,`remainder of ${a} divided by ${b}`);
    }
    case 'sub': {
      const floor = rounded(ast);
      if (floor) {
        const value=nested(floor.x);
        return word(`${value}向下取整`,`round ${value} down`);
      }
      break;
    }
    case 'div':
      if (is(x,'sub') && same(x[2],['mod',x[1],y])) {
        const a=nested(x[1]), b=nested(y);
        return word(`${a}除以${b}后取整数部分`,`whole part of ${a} divided by ${b}`);
      }
      break;
    case 'eq': case 'ne': {
      if ((same(x,['row','_createdBy']) && is(y,'actor.id')) || (same(y,['row','_createdBy']) && is(x,'actor.id'))) {
        return op === 'eq' ? word('本人创建','Created by me') : word('他人创建','Created by someone else');
      }
      if (typeof y === 'boolean' || typeof x === 'boolean') {
        const [value, expected] = typeof y === 'boolean' ? [show(x),y] : [show(y),x];
        const wanted = op==='eq' ? expected : !expected;
        return typeof value === 'boolean' ? value===wanted : flag(value,wanted,zh);
      }
      break;
    }
    case 'gt': case 'gte':
      if (is(x,'len') && y === (op==='gt' ? 0 : 1)) return show(x[1])+word('不能为空',' cannot be empty');
      break;
  }
  const pair = verbs[op];
  if (!pair) return word('按其他业务条件判断','Additional rule applies');
  const side = (v,other) => {
    if (is(v,'input') && is(other,'row')) return word('本次填写的','entered ') + show(v);
    const result=Array.isArray(v) ? nested(v) : show(v,column(other));
    return typeof result==='boolean' ? flag('',result,zh) : result;
  };
  return [side(x,y),word(...pair),side(y,x)].join(space);
}

// Only a unique assignment or direct comparison identifies an input's field and enum vocabulary.
function destinations(rule) {
  const mapped = new Map();
  function link(id,entity,key) {
    const ref={entity,key};
    mapped.set(id,mapped.has(id) && !same(mapped.get(id),ref) ? null : ref);
  }
  for (const effect of rule.effects ?? []) for (const [key,ast] of Object.entries(effect.set ?? {})) {
    if (is(ast,'input')) link(ast[1],effect.entity,key);
  }
  function scan(ast,table,outer) {
    if (!Array.isArray(ast)) return;
    const [op,x,y]=ast;
    if (['eq','ne','gt','gte','lt','lte'].includes(op)) {
      const [input,row]=is(x,'input') ? [x,y] : [y,x];
      if (is(input,'input') && is(row,'row')) link(input[1],row[2]===1 ? outer : table,row[1]);
    }
    if (['exists','count','sum'].includes(op)) {
      scan(y,x,table);
      scan(ast[3],x,table);
    } else for (const part of ast.slice(1)) scan(part,table,outer);
  }
  scan(rule.where ?? rule.guard,rule.entity ?? rule.target?.entity);
  return mapped;
}

function describeField(f,ctx,table) {
  const {word,join} = ctx;
  const ref = table ? {entity:table,key:f.id} : ctx.destinations.get(f.id);
  const name = table ? ctx.field(table,f.id) : ctx.input(ctx.rule,f.id,ref,ctx.read);
  const parts=[];
  if (f.required) parts.push(word('必填','required'));
  if (f.type === 'integer') parts.push(word('整数','integer'));
  if (f.type === 'time') parts.push(word('日期和时间','date and time'));
  if (f.type?.startsWith('ref(')) parts.push(ctx.entity(f.type.slice(4,-1))+word('编号',' number'));
  if (f.min != null && f.max != null) parts.push(word(`${f.min} 至 ${f.max}（含）`,`${f.min} to ${f.max} inclusive`));
  else if (f.min != null) parts.push(word(`至少 ${f.min}`,`at least ${f.min}`));
  else if (f.max != null) parts.push(word(`最多 ${f.max}`,`at most ${f.max}`));
  if (f.maxLength != null) parts.push(word(`最多 ${f.maxLength} 个字符`,`up to ${f.maxLength} characters`));
  if (f.values) parts.push(f.values.map(v => ctx.value(v,ref)).join(' / '));
  if (Object.hasOwn(f,'default')) {
    const v = typeof f.default === 'boolean' ? flag('',f.default,ctx.zh) : ctx.value(f.default,ref);
    parts.push(word(`默认${v}`,`default ${v}`));
  }
  return parts.length ? word(`${name}（${parts.join(join)}）`,`${name} (${parts.join(join)})`) : name;
}

function outcome(rule, ctx, details) {
  const {word,entity,field,join,zh} = ctx;
  if (rule.entity) {
    const columns = rule.fields.map(key => field(rule.entity,key));
    if (!rule.impl && rule.order?.length) details.push(word('排序依据','Sort by ') + rule.order.map(o => field(rule.entity,o.field) +
      (o.direction==='desc' ? word('降序',' descending') : word('升序',' ascending'))).join(join));
    const brief=rule.limit != null ? word(`最多 ${rule.limit} 条`,`up to ${rule.limit} records`) : '';
    return {result:[word('显示','Show ') + columns.join(join),brief].filter(Boolean).join(word('，',', ')),brief};
  }
  const actions=[];
  const effects = (rule.effects ?? []).map(effect => {
    const verb = {insert:word('新增','Create '),update:word('更新','Update '),delete:word('删除','Delete ')}[effect.op];
    const values=[];
    const assignments=new Map(Object.entries(effect.set ?? {}));
    if (effect.op==='insert') {
      const fields=ctx.contract.entities.find(e=>e.id===effect.entity).fields;
      for (const f of fields) if (!assignments.has(f.id) && Object.hasOwn(f,'default')) assignments.set(f.id,f.default);
    }
    for (const [key,ast] of assignments) {
      const result=expression(ast,ctx,{entity:effect.entity,key}), title=field(effect.entity,key);
      if (is(ast,'input')) {
        if (effect.op==='update') values.push(result===title ? word(`修改${title}`,`change ${title}`)
          : word(`将${title}改为本次填写的${result}`,`set ${title} to the entered ${result}`));
        else if (result !== title) details.push(word(`将${result}记为${title}`,`Save ${result} as ${title}`));
      } else values.push(typeof result === 'boolean' ? flag(title,result,zh) : title + word('为',' is ') + result);
    }
    const action=verb+entity(effect.entity);
    actions.push(action);
    return [action,...values].join(word('，',', '));
  });
  const result=effects.join(join) || word('按自定义业务规则处理','Custom business rule applies');
  return {result,brief:actions.join(join) || result};
}

// A synopsis may summarize a filter, but never replace the complete condition in the disclosure.
function compactCheck(ast,ctx) {
  const {word,zh}=ctx, limit=zh ? 48 : 96;
  const short=v=>predicate(v,{...ctx,compact:true});
  const result=short(ast);
  if (typeof result!=='string' || result.length<=limit) return result;
  // Keep a top-level numeric bound readable even when its filter is long. The
  // omitted filter remains available in the expanded evidence below.
  if (['eq','ne','gt','gte','lt','lte'].includes(ast?.[0]) && is(ast?.[1],'sum')) {
    const [, source, filter, amount] = ast[1];
    const inner={...ctx,outer:ctx.table,table:source};
    const subject=word(`${ctx.entity(source)}的${expression(amount,inner)}合计`,`total ${expression(amount,inner)} for ${ctx.entity(source)}`);
    return `${subject}${word(...verbs[ast[0]])}${expression(ast[2],ctx)}`;
  }
  if (['eq','ne','gt','gte','lt','lte'].includes(ast?.[0]) && is(ast?.[1],'count')) {
    const subject=word(`${ctx.entity(ast[1][1])}的条数`,`number of ${ctx.entity(ast[1][1])}`);
    return `${subject}${word(...verbs[ast[0]])}${expression(ast[2],ctx)}`;
  }
  if (is(ast,'and') || is(ast,'or')) {
    const alternatives=ast.slice(1).map(short).filter(t=>typeof t==='string' && t.length<=limit);
    const example=alternatives.at(-1);
    if (example) return is(ast,'and') ? word(`${example}，还需满足其他条件`,`${example} and other requirements`)
      : word(`满足任一条件，如${example}`,`One condition is enough, e.g. ${example}`);
  }
  return word('展开查看完整条件','Expand for full conditions');
}

// Specialize only role decisions. Keep field ids, input sources and target entities for comparison,
// even when their display labels happen to be identical.
function forRole({roles,sources,...rule},role) {
  function resolve(ast) {
    if (!Array.isArray(ast)) return ast;
    const [op,...terms]=ast;
    if (op==='actor.hasRole') return role===terms[0];
    const args=terms.map(resolve), [a,b,c]=args;
    if (op==='if' && typeof a==='boolean') return a ? b : c;
    if (op==='not' && typeof a==='boolean') return !a;
    if (op==='and' || op==='or') {
      const any=op==='or';
      if (args.includes(any)) return any;
      const keep=args.filter(x=>x!==!any);
      return keep.length>1 ? [op,...keep] : keep.length ? keep[0] : !any;
    }
    if (typeof a==='boolean' && typeof b==='boolean') {
      if (op==='eq' || op==='ne') return (a===b)===(op==='eq');
      if (op==='in' && args.every(x=>typeof x==='boolean')) return args.slice(1).includes(a);
    }
    return [op,...args];
  }
  if (rule.where!=null) rule.where=resolve(rule.where);
  if (rule.guard!=null) rule.guard=resolve(rule.guard);
  if (rule.effects) rule.effects=rule.effects.map(e=>e.set ? {...e,set:Object.fromEntries(
    Object.entries(e.set).map(([key,ast])=>[key,resolve(ast)]))} : e);
  if (rule.ensures) rule.ensures=rule.ensures.map(resolve);
  return rule;
}

// An equality under OR is not a required starting state. Condense only a single enum write with
// an explicit precondition and keep all other conjuncts beside it.
function transition(rule,ctx) {
  const effect=rule.effects?.[0];
  if (rule.effects?.length!==1 || effect.op!=='update' || effect.entity!==rule.target?.entity) return;
  const writes=Object.entries(effect.set);
  if (writes.length!==1) return;
  const [[key,to]]=writes, entity=effect.entity;
  const field=ctx.contract.entities.find(e=>e.id===entity).fields.find(f=>f.id===key);
  if (!field?.values?.includes(to)) return;
  const terms=is(rule.guard,'and') ? rule.guard.slice(1) : [rule.guard];
  const match=terms.find(t=>is(t,'eq') && same(t[1],['row',key]) && field.values.includes(t[2]));
  if (!match || match[2]===to) return;
  const rest=terms.filter(term=>term!==match);
  const from=ctx.value(match[2],{entity,key}), next=ctx.value(to,{entity,key});
  if (from===next) return;
  const prefix=ctx.contract.entities.length>1 ? ctx.entity(entity)+ctx.word('的',' ') : '';
  return {text:prefix+ctx.field(entity,key)+ctx.word(`从${from}变为${next}`,` changes from ${from} to ${next}`),
    remaining:rest.length>1 ? ['and',...rest] : rest[0]};
}

function project(spec,zh) {
  const v=vocabulary(spec,zh), {contract,changes=[]}=spec;
  const {word,join,name}=v;
  const rows=[];
  for (const role of contract.roles) for (const group of ['commands','queries']) for (const source of contract[group]) {
    if (!source.roles.includes(role)) continue;
    const rule=forRole(source,role);
    const read=group==='queries', table=read ? rule.entity : rule.target?.entity;
    const ctx={...v,role,read,rule:rule.id,table,destinations:destinations(rule)}, details=[];
    const ast=(read ? rule.where : rule.guard) ?? true, test=predicate(ast,ctx);
    const conditions=[], controls=[];
    if (rule.target) conditions.push(word('目标记录可见','The record is visible'));
    for (const f of rule.input ?? []) {
      if (f.id===rule.target?.by && f.min==null && f.max==null && !Object.hasOwn(f,'default')) continue;
      controls.push(describeField(f,ctx));
    }
    const checks=[];
    if (test !== true) checks.push(test===false ? word('不可用','Unavailable') : test);
    if (rule.impl) checks.push(word('还需按自定义规则判断','Additional business checks apply'));
    const separator=word('，',', ');
    const condition=[...conditions,...controls,...checks].join(separator) ||
      (read ? word('全部记录','All records') : word('无额外条件','No other condition'));
    const change=transition(rule,ctx);
    if (change) {
      if (change.remaining) checks[0]=compactCheck(change.remaining,ctx);
      else checks.shift();
    } else if (typeof test==='string' && test.length>(zh?48:96)) checks[0]=compactCheck(ast,ctx);
    const briefCondition=checks.join(separator) || (read ? word('全部记录','All records') : '');
    const sameEntity=read && contract.queries.some(q=>q!==source && q.entity===table);
    const action=read ? name('queries',rule.id,word('查看','View ')+v.entity(table)+(sameEntity?' · '+label(rule.id,false):'')) : name('commands',rule.id);
    const {result,brief:briefResult}=outcome(rule,ctx,details);
    const affected = new Set((rule.modifies ?? []).map(x=>x.split('.')[0]));
    for (const e of rule.effects ?? []) affected.add(e.entity);
    const after = table ?? rule.effects?.at(-1)?.entity ?? (affected.size===1 ? [...affected][0] : undefined);
    for (const ensure of rule.ensures ?? []) {
      const check=predicate(ensure,{...ctx,table:after});
      if (check!==true) details.push(check===false ? word('操作无法完成','Cannot complete this action') : word('完成后须满足','Afterwards, require ') + check);
    }
    for (const id of affected) {
      if (rule.effects && !rule.effects.some(e=>e.entity===id && e.op!=='delete')) continue;
      const columns=contract.entities.find(e=>e.id===id)?.fields ?? [];
      if (columns.length) details.push(v.entity(id)+word('的字段要求为',' fields are ')+columns.map(f=>describeField(f,ctx,id)).join(join));
    }
    const changed=changes.some(c => (c.group===group && c.id===rule.id) || (c.group==='extern' && c.id===rule.impl?.extern) ||
      (c.group==='entities' && (affected.has(c.id) || c.id===table)));
    rows.push({rule,controls,ctx,ast,row:{id:rule.id,role,roleName:name('roles',role),group,action,condition,result,
      briefCondition,briefResult,transition:change?.text,declaredWrite:!rule.impl && !!rule.effects?.length,
      unavailable:test===false,details,changed,sources:source.sources}});
  }
  return rows;
}

// Stable ids resolve collisions only inside the expanded evidence, never in the headline.
function inputLinks(rule,zh) {
  return (rule.effects ?? []).flatMap(({entity,set})=>Object.entries(set ?? {}).filter(([,v])=>is(v,'input'))
    .map(([field,[,input]])=>zh ? `输入项 ${input} 写入 ${entity} 的 ${field}` : `Save ${input} as ${field} on ${entity}`));
}

// Split only along the same connective. A nested alternative, negation or aggregate is never
// a required condition of its parent. Use expression identities even when labels coincide.
function splitTerms(ast,op) {
  return is(ast,op) ? ast.slice(1).flatMap(term=>splitTerms(term,op)) : [ast];
}
function termDiff(before,after,op,nextOp=op) {
  const index=(ast,kind)=>new Map(splitTerms(ast,kind).map(v=>[JSON.stringify(v),v]));
  const prior=index(before,op), next=index(after,nextOp);
  const removed=[], added=[], kept=[];
  for (const [key,v] of prior) if (!next.has(key)) removed.push(v);
  for (const [key,v] of next) (prior.has(key) ? kept : added).push(v);
  return {removed,added,kept};
}

function boundChange(name,op,from,to,ctx) {
  const lower=op==='gte' || op==='gt', inclusive=op==='gte' || op==='lte';
  return ctx.word(`${name}${lower?'下限':'上限'}从 ${from} 改为 ${to}（${inclusive?'含':'不含'}）`,
    `${lower?'Lower':'Upper'} limit for ${name} changed from ${from} to ${to} (${inclusive?'inclusive':'exclusive'})`);
}

// Removing an owner check does not prove that another actor can see or act on the record.
function creatorChange(old,current) {
  const {ctx,rule,ast}=current, {word,contract,role}=ctx;
  if (!rule.target || !same(rule.target,old.rule.target)) return;
  const {removed,added}=termDiff(old.ast,ast,'and');
  const creator=v=>is(v,'eq') && ((same(v[1],['row','_createdBy']) && is(v[2],'actor.id')) ||
    (same(v[2],['row','_createdBy']) && is(v[1],'actor.id')));
  if (removed.length!==1 || !creator(removed[0]) || !added.every(v=>v===true)) return;
  const depends=v=>Array.isArray(v) && (is(v,'actor.id') || is(v,'actor.attr') || is(v,'row') && v[1]==='_createdBy' || v.some(depends));
  const visible=contract.queries.some(q=>q.entity===rule.target.entity && q.roles.includes(role) && !q.impl &&
    !q.input?.length && forRole(q,role).where===true);
  const scoped=rule.impl || depends(ast) || rule.ensures?.some(depends) || contract.invariants?.some(i=>depends(i.check));
  return visible && !scoped
    ? word('原来仅创建人可操作，现在同一角色的其他人也可以','Previously only the creator could act. Others with this role can now act too')
    : word('取消「本人创建」这项操作条件，仍须对本人可见','Removed the creator check. The record must still be visible to you');
}

function conditionChange(old,current) {
  const {ctx,ast}=current, {word}=ctx;
  if (same(old.ast,ast)) return;
  const show=(v,c=ctx)=>{
    const text=predicate(v,c);
    return typeof text==='boolean' ? flag('',text,c.zh) : text;
  };
  const still=text=>word(` · 仍需${text}`,` · The condition “${text}” still applies`);
  if (ast===false) return ctx.read ? word('现在没有匹配的记录','No records now match') : word('此身份现在不可用','Now unavailable to this role');
  if (old.ast===false) {
    const scope=current.rule.target ? word('仅可对可见的记录发起操作','Only visible records can be targeted')
      : word('已移除原有阻止条件','The previous block was removed');
    return word('原来不可用，现在','Previously unavailable. ')+scope+(ast===true ? '' : still(show(ast)));
  }
  const owner=creatorChange(old,current);
  if (owner) return ast===true ? owner : owner+still(show(ast));
  const group=(op,parts)=>parts.length===1 ? parts[0] : [op,...parts];
  function describe(a,b,nested=false) {
    if (a===true) return word(`新增条件「${show(b)}」`,`Added requirement “${show(b)}”`);
    if (b===true) return word(`取消条件「${show(a,old.ctx)}」`,`Removed requirement “${show(a,old.ctx)}”`);
    if (is(a,'and') && is(b,'or') || is(a,'or') && is(b,'and')) {
      const {removed,added}=termDiff(a,b,a[0],b[0]);
      if (!removed.length && !added.length) return is(a,'and')
        ? word(`从同时满足改为至少满足一项「${show(b)}」`,`Changed from all to at least one of “${show(b)}”`)
        : word(`从至少满足一项改为同时满足「${show(b)}」`,`Changed from at least one to all of “${show(b)}”`);
    }
    for (const op of ['and','or']) {
      if (!is(a,op) && !is(b,op)) continue;
      const {removed,added,kept}=termDiff(a,b,op);
      if (!kept.length) continue;
      if (!removed.length && !added.length) return;
      const common=show(group(op,kept));
      const prior=group(op,removed), next=group(op,added);
      if (op==='or') {
        if (!added.length) return word(`不再把「${show(prior,old.ctx)}」作为备选条件，现需「${common}」`,
          `Removed alternative “${show(prior,old.ctx)}”. Now requires “${common}”`);
        if (!removed.length) return word(`新增备选条件「${show(next)}」，也可满足「${common}」`,
          `New alternative “${show(next)}” or the existing “${common}”`);
        const branch=describe(prior,next,true);
        return branch && word(`满足「${common}」或另一项（${branch}）`,`Either “${common}” or the other alternative (${branch})`);
      }
      const delta=describe(removed.length ? prior : true,added.length ? next : true,true);
      if (!delta) return;
      return nested ? word(`仍需「${common}」，${delta}`,`Still requires “${common}”. ${delta}`)
        : delta+still(common);
    }
    if (Array.isArray(a) && is(b,a[0]) && same(a[1],b[1])) {
      const [op,field,from]=a, to=b[2];
      if (['lte','lt','gte','gt'].includes(op) && Number.isInteger(from) && Number.isInteger(to)) {
        return boundChange(expression(field,ctx),op,from,to,ctx);
      }
      if (op==='eq' && (is(field,'row') || is(field,'input')) && typeof from==='string' && typeof to==='string') {
        const title=expression(field,ctx);
        const value=(c,v)=>c.value(v,is(field,'row') ? {entity:c.table,key:field[1]} : c.destinations.get(field[1]));
        const was=value(old.ctx,from), now=value(ctx,to);
        return word(`所需${title}从「${was}」改为「${now}」`,`Required ${title} changed from “${was}” to “${now}”`);
      }
    }
    const was=show(a,old.ctx), now=show(b);
    return word(`条件从「${was}」改为「${now}」`,`Condition changed from “${was}” to “${now}”`);
  }
  return describe(old.ast,ast);
}

// Compare the resulting value across versions separately from the state needed to act.
function outcomeChange(old,{rule,ctx}) {
  const {word}=ctx;
  if (ctx.read) {
    const from=old.rule.limit, to=rule.limit;
    if (from!=null && to!=null && from!==to) return word(`每次显示上限从 ${from} 条改为 ${to} 条`,
      `The limit changed from ${from} to ${to} records per query`);
    return;
  }
  if (old.rule.effects?.length!==1 || rule.effects?.length!==1) return;
  const [a]=old.rule.effects, [b]=rule.effects;
  if (!a.set || !b.set || a.op!==b.op || a.entity!==b.entity) return;
  const keys=[...new Set([...Object.keys(a.set),...Object.keys(b.set)])].filter(k=>!same(a.set[k],b.set[k]));
  if (keys.length!==1) return;
  const [key]=keys, entity=b.entity;
  const field=ctx.contract.entities.find(e=>e.id===entity).fields.find(f=>f.id===key);
  if (!field?.values?.includes(a.set[key]) || !field.values.includes(b.set[key])) return;
  const from=old.ctx.value(a.set[key],{entity,key}), to=ctx.value(b.set[key],{entity,key}), title=ctx.field(entity,key);
  if (from!==to) return word(`操作后的${title}从「${from}」改为「${to}」`,`The resulting ${title} changed from “${from}” to “${to}”`);
}

function comparison(spec,zh,previous) {
  const current=project(spec,zh);
  const rows=current.map(item=>item.row);
  if (!previous) return {rows,prior:[]};
  // Compare like for like, but retain names for removed objects. Standalone history keeps its own labels.
  const labels={...previous.labels};
  for (const [group,names] of Object.entries(spec.labels ?? {})) labels[group]={...labels[group],...names};
  const priorSpec={...previous,labels}, prior=project(priorSpec,zh);
  for (const item of current) {
    const {row,rule,controls,ctx}=item;
    if (!row.changed) continue;
    const old=prior.find(({row:r})=>r.role===row.role && r.group===row.group && r.id===row.id);
    if (!old) continue;
    row.changed = !same(old.rule,rule) || !same(old.row.details,row.details) || !same(old.row.result,row.result) ||
      spec.changes.some(c=>c.group==='extern' && rule.impl?.extern===c.id);
    if (row.result===old.row.result && !same(old.rule.effects,rule.effects)) {
      const before=inputLinks(old.rule,zh), after=inputLinks(rule,zh);
      old.row.details.push(...before.filter(text=>!after.includes(text)));
      row.details.push(...after.filter(text=>!before.includes(text)));
    }
    if (!row.changed) continue;
    const differences=new Set();
    const conditions=conditionChange(old,item);
    if (conditions) differences.add(conditions);
    for (const f of rule.input ?? []) {
      const prior=old.rule.input?.find(input=>input.id===f.id);
      if (!prior || same(prior,f)) continue;
      const title=ctx.input(rule.id,f.id,ctx.destinations.get(f.id),ctx.read);
      for (const [key,op] of [['min','gte'],['max','lte'],['maxLength','lte']]) {
        if (prior[key]===f[key] || prior[key]==null || f[key]==null) continue;
        // A bound expressed twice (in the form and a required conjunct) is one change.
        const required=(item,value)=>splitTerms(item.ast,'and').some(v=>same(v,[op,['input',f.id],value]));
        if (key!=='maxLength' && required(old,prior[key]) && required(item,f[key])) continue;
        const name=key==='maxLength' ? title+ctx.word('的长度',' length') : title;
        differences.add(boundChange(name,op,prior[key],f[key],ctx));
      }
    }
    const revised=controls.filter(text=>!old.controls.includes(text));
    const outcome=outcomeChange(old,item);
    if (outcome) {
      differences.add(outcome);
      if (!conditions && item.ast!==true) {
        const scope=compactCheck(item.ast,ctx);
        differences.add(typeof scope==='string' ? ctx.word(`仍需${scope}`,`The condition “${scope}” still applies`) : row.briefCondition);
      }
    }
    if (differences.size) {
      if (!outcome && ctx.read && row.briefResult) differences.add(row.briefResult);
      if (!outcome && !ctx.read && row.result!==old.row.result) differences.add(row.result);
      row.changeSummary=[...differences].join(' · ');
    } else if (revised.length) row.briefCondition=[...revised,row.briefCondition].filter(Boolean).join(zh ? '，' : ', ');
  }
  return {rows,prior:prior.map(item=>item.row),priorSpec};
}

export function ruleRows(spec, zh=true, previous) {
  return comparison(spec,zh,previous).rows;
}

const node = (tag, text, cls) => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  return el;
};
function rejection(code,tr) {
  return {
    ROLE:tr('该身份无权限','Role is not allowed'), TARGET:tr('记录不可见或不存在','Record hidden or missing'),
    TYPE:tr('输入不符合要求','Invalid input'), GUARD:tr('操作条件不满足','Action conditions not met'),
    ENSURES:tr('操作结果不符合要求','Result conditions not met'), INVARIANT:tr('不符合整体限制','Shared constraint not met'),
  }[code] ?? tr('操作失败','Operation failed');
}
function disagreementPanel(check, view, count) {
  const {word:tr,name}=view;
  const warning = node('section', null, 'kernel-changes');
  warning.dataset.kernelDisagreements = '';
  const detail=count ? tr(` · 规则检查 ${count} 项符合预期`, ` · ${count} rule checks matched`) : '';
  warning.append(node('strong',tr('规则未对齐','Unresolved rules') + detail));
  const issues=check.disagreements ?? [];
  if (check.revisionError==='REQUIRED_TEXT_RELAXED') warning.append(node('p',tr(
    '验收样例把必填内容留空，仍预期提交成功。已保留原规则。',
    'A check expected a blank required field to be accepted. The original rule was kept.')));
  if (check.revisionError==='INDEPENDENT_REGRESSION') warning.append(node('p',tr(
    '自动修改会让已通过的验收失败。已保留原规则。',
    'The proposed change broke a previously passing check. The original rule was kept.')));
  const quotes = new Set(issues.flatMap(d => d.sources ?? []));
  const ordering=issues.filter(item=>item.kind==='order');
  if (ordering.length) warning.append(node('p',ordering.length===issues.length
    ? tr('记录和字段值一致，列表顺序与预期不同。','The records and field values match, but the list order differs.')
    : tr(`其中 ${ordering.length} 处只涉及列表顺序。`,`${ordering.length} mismatches concern only the list order.`)));
  if (!issues.length) return warning;
  const details = node('details');
  details.append(node('summary', tr('核对预期与实测','Compare expected and observed results')));
  const sourceHost=ordering.length===issues.length || [...quotes].join('').length>200 ? details : warning;
  for (const quote of quotes) sourceHost.append(node('p',quote));
  function observation(value,entity) {
    if (value?.rows) return value.rows.length ? value.rows.map(row => Object.entries(row)
      .map(([key,v]) => {
        const field=view.field(entity,key);
        return typeof v==='boolean' ? flag(field,v,view.zh) : `${field} ${view.value(v,{entity,key})}`;
      }).join(' · ')).join(' / ') : tr('无可见记录','No visible records');
    if (value?.code) return rejection(value.code,tr);
    if (value?.status === 'ok') return tr('成功','Succeeded') + (value.id!=null ? ` #${value.id}` : '');
    return tr('载入初始记录','Load initial records');
  }
  for (const item of issues) {
    const actor = item.actor ? `${item.actor.roles.map(r => name('roles',r)).join('/')} ${item.actor.id}` : '';
    const entity = view.contract.queries.find(q=>q.id===item.query)?.entity;
    const action = item.query ? name('queries',item.query) : name('commands',item.command ?? '');
    const step = item.step ? tr(`第 ${item.step} 步`, `Step ${item.step}`) : tr('初始状态','Initial state');
    details.append(node('strong',`${item.scenario} · ${step} · ${actor} ${action}`));
    if (item.command && item.actual?.code==='GUARD' && item.expected?.status==='ok') {
      const operation=view.contract.commands.find(op=>op.id===item.command);
      const blank=operation?.input.filter(f=>f.type==='text' && item.input?.[f.id]==='').map(f=>view.input(item.command,f.id));
      if (blank?.length) details.append(node('p',blank.join(view.join)+tr('留空',' left blank')));
    }
    details.append(node('p',tr('预期','Expected') + ' · ' + observation(item.expected,entity)),
      node('p',tr('实测','Observed') + ' · ' + observation(item.actual,entity)));
  }
  warning.append(details);
  return warning;
}

function actionEvidence(row,actions,word) {
  if (!Array.isArray(actions) || !['queries','commands'].includes(row.group)) return;
  const match=actions.find(a=>a.group===row.group && a.id===row.id && a.role===row.role);
  if (!match) return word('已通过的用例中没有对应检查。','No matching check in the passing cases.');
  const parts=[];
  const {success,visible,empty,denied,unchanged,separateReaders,transition,control}=match;
  if (success) parts.push(word(`成功 ${success} 次`,`${success} successful`));
  if (visible) parts.push(word(`读到记录 ${visible} 次`,`${visible} reads with results`));
  if (empty) parts.push(word(`结果为空 ${empty} 次`,`${empty} empty results`));
  if (denied) parts.push(word(`拒绝 ${denied} 次`,`${denied} rejected`));
  if (denied && unchanged===denied) parts.push(word('拒绝后数据未变','Data unchanged after each rejection'));
  if (separateReaders) parts.push(word('不同身份查看同一条记录，结果有别','Different readers saw different results for one record'));
  if (transition) parts.push(word('操作前后，同一人对同一条记录的可见性有变化','Visibility changed for the same reader across a write'));
  if (control) parts.push(word('另有可见对照，前后内容一致','A second visible record stayed the same'));
  return parts.length ? [word('规则检查','Rule checks'),...parts].join(' · ') : undefined;
}

function ruleItem(row, before, contract, view, chat, actions, legacy) {
  const {word,zh} = view;
  const item=node('div',null,'kernel-rule'+(row.changed?' changed':''));
  const toggle=node('button');
  toggle.type='button';
  const evidence=node('div',null,'kernel-proof');
  evidence.hidden=true;
  function expand(open) {
    evidence.hidden=!open;
    toggle.setAttribute('aria-expanded',String(open));
  }
  expand(false);
  toggle.addEventListener('click',()=>expand(evidence.hidden));
  if (row.changed) toggle.append(node('span',word('本次改变','Changed'),'kernel-delta'));
  toggle.append(node('span',row.roleName ? row.roleName+' · '+row.action : row.action,'kernel-action'));
  const read=row.group==='queries', shared=row.group==='invariants';
  const shortCondition=shared && row.condition.length<=(zh?56:112) ? row.condition : row.briefCondition;
  const shortResult=row.transition ?? (read || row.result.length>(zh?52:104) ? row.briefResult : row.result);
  const noCondition=word('无额外条件','No other condition');
  let visibleCondition=shortCondition;
  if (legacy && row.declaredWrite && !row.unavailable && !row.transition && !row.changeSummary) {
    // Keep the rule's actual guard in its own phase. An opaque implementation or
    // a condition too long for the card is never replaced with a guessed state.
    visibleCondition=shortCondition;
    const phases=node('span',null,'kernel-outcome kernel-rule-phases');
    function phase(kind, caption, text) {
      const line=node('span',null,'kernel-rule-phase');
      line.dataset.kernelPhase=kind;
      line.append(node('span',caption+' · ','kernel-phase-label'),node('span',text));
      phases.append(line);
    }
    if (visibleCondition!==noCondition) phase('before',word('须满足','Requires'),visibleCondition);
    phase('after',word('操作结果','Outcome'),shortResult);
    toggle.append(phases);
  } else {
    // Keep scope and changed limits on the card. Projection columns and form mechanics are evidence.
    const line=read ? [shortCondition,shortResult] : [shortResult,shortCondition];
    const summary=row.changeSummary ?? (row.unavailable || shared ? shortCondition : line.filter(Boolean).join(' · '));
    if (summary) toggle.append(node('span',summary,'kernel-outcome'));
  }
  if (row.changed && before) {
    const old=[];
    if (row.condition!==before.condition) old.push(before.condition);
    if (row.result!==before.result) old.push(before.result);
    for (const part of before.details) if (!row.details.includes(part)) old.push(part);
    if (old.length) evidence.append(node('p',word('上版','Previously')+' · '+old.join(' · '),'kernel-before'));
  }
  if (row.changeSummary || row.condition!==visibleCondition && row.condition!==noCondition) {
    evidence.append(node('p',word('条件','When')+' · '+row.condition));
  }
  if (row.result && (row.changeSummary || row.result!==shortResult || row.unavailable)) evidence.append(node('p',word('结果','Outcome')+' · '+row.result));
  for (const detail of row.details) evidence.append(node('p',detail));
  const observed=actionEvidence(row,actions,word);
  if (observed) evidence.append(node('p',observed,'kernel-source'));
  const quotes=new Set((contract.sources ?? []).filter(s=>row.sources?.includes(s.id)).map(s=>s.text));
  for (const text of quotes) evidence.append(node('p',word('依据','Source')+' · '+text,'kernel-source'));
  if (!evidence.children.length) evidence.append(node('p',word('暂无其他依据','No additional sources')));
  item.append(toggle);
  if (chat?.onLocate && (row.group==='commands' || row.group==='queries')) {
    const {group,id,role}=row;
    const locate=node('button','⌖','kernel-locate');
    locate.type='button';
    locate.dataset.kernelLocate=`${group}.${id}`;
    locate.dataset.kernelLocateRole=role;
    const title=word(`在原型中定位「${row.roleName} · ${row.action}」`,`Locate ${row.roleName} · ${row.action} in the prototype`);
    locate.setAttribute('aria-label',title);
    locate.setAttribute('title',title);
    const follow=()=>chat.onLocate?.({group,id,role});
    locate.addEventListener('click',follow);
    chat.disconnect.push(()=>locate.removeEventListener('click',follow));
    item.className+=' locatable';
    item.append(locate);
  }
  item.append(evidence);
  return {item, toggle, expand};
}

// Resolve the display brief against the projected rows for this version. The same
// operation can have different conditions and evidence for each role.
function designBrief({design,labels}, entries, view, originalDesign) {
  const {zh,word}=view;
  if (!design?.goal || !Array.isArray(design.tasks) || !design.tasks.length || !Array.isArray(design.flow) || !design.flow.length) return;
  const resolve=(role,group,id)=>entries.find(({row})=>!row.unavailable && row.role===role && row.group===group && row.id===id);
  const brief=node('div',null,'kernel-design');
  const readable=text=>typeof text==='string' && text.trim() && (originalDesign || zh || !/\p{Script=Han}/u.test(text));
  function roleCaption(row) {
    const saved=labels?.roles?.[row.role];
    return originalDesign && validCaption(saved) ? term(labels,'roles',row.role,zh,saved.trim()) : row.roleName;
  }
  if (readable(design.goal)) brief.append(node('p',design.goal,'kernel-purpose'));
  // Opening a task reveals only explanation. Prototype location stays an explicit action.
  function link(text, related, className) {
    const button=node('button',null,className);
    button.type='button';
    const role=roleCaption(related[0].row);
    const title=word('查看规则与依据','View rules and evidence')+' · '+
      (text.startsWith(originalDesign ? role : role+' · ') ? text : role+' · '+text);
    button.setAttribute('aria-label',title);
    if (!originalDesign) button.setAttribute('title',title);
    if (className==='kernel-task') {
      button.dataset.kernelTask=related[0].row.role;
      button.append(node('strong',role));
    }
    button.append(node('span',text));
    button.addEventListener('click',()=>{
      for (const entry of related) {
        if (entry.fold) entry.fold.open=true;
        entry.expand(true);
      }
      related[0].toggle.focus?.({preventScroll:true});
      related[0].item.scrollIntoView?.({block:'nearest'});
    });
    return button;
  }
  const covered=new Set();
  const actions=related=>related.map(r=>r.row.action).join(view.join);
  for (const task of design.tasks) {
    if (!task || !Array.isArray(task.commands) || !Array.isArray(task.queries)) return;
    const related=[...task.commands.map(id=>resolve(task.role,'commands',id)),...task.queries.map(id=>resolve(task.role,'queries',id))];
    if (!related.length || related.some(r=>!r)) return;
    // A single-purpose tool already has a goal above this line. Its one role can
    // point straight at the available actions without a second inferred promise.
    const single=!originalDesign && view.contract.roles.length===1 && design.tasks.length===1 && readable(design.goal);
    const text=single ? actions(related) : readable(task.task) ? task.task : actions(related);
    brief.append(link(text,related,'kernel-task'));
    covered.add(task.role);
  }
  // A brief may mention only the main participants. Keep the other active roles reachable.
  for (const role of view.contract.roles) {
    if (covered.has(role)) continue;
    const related=entries.filter(({row})=>row.role===role && !row.unavailable);
    if (related.length) brief.append(link(actions(related),related,'kernel-task'));
  }
  const flow=node('div',null,'kernel-flow');
  flow.append(node('span',word('主要流程','Key steps'),'kernel-flow-title'));
  let lastRole;
  const multi=new Set(design.flow.map(step=>step?.role)).size>1;
  for (const step of design.flow) {
    if (!step || (step.command!=null)===(step.query!=null)) return;
    const target=resolve(step.role,step.command!=null?'commands':'queries',step.command ?? step.query);
    if (!target) return;
    if (lastRole) flow.append(node('span','→','kernel-flow-arrow'));
    const text=readable(step.step) ? step.step : target.row.action;
    const role=roleCaption(target.row);
    const prefix=multi && lastRole!==step.role && !text.startsWith(role) ? role+' · ' : '';
    flow.append(link(prefix+text,[target],'kernel-step'));
    lastRole=step.role;
  }
  brief.append(flow);
  const prose=[design.goal,...design.tasks.map(({task})=>task),...design.flow.map(({step})=>step)];
  if (originalDesign && !zh && prose.some(text=>/\p{Script=Han}/u.test(text ?? ''))) {
    brief.prepend(node('small','Original wording','kernel-original'));
  }
  return brief;
}

function roleTable(contract, rows, view, expanded) {
  const {word,join,name} = view;
  const wrapper=node('div',null,'kernel-roles'), details=node('details'), table=node('table');
  details.open=expanded;
  details.append(node('summary',word('角色权限速览','Access by role')));
  const head=table.createTHead().insertRow();
  for (const title of [word('角色','Role'),word('可见范围','Visibility'),word('可用操作','Actions')]) head.append(node('th',title));
  const body=table.createTBody();
  for (const role of contract.roles) {
    const rules=rows.filter(r=>r.role===role);
    const line=body.insertRow();
    line.dataset.kernelRole=role;
    if (rules.some(row=>row.changed)) line.className='changed';
    const title=node('th',name('roles',role));
    title.setAttribute('scope','row');
    line.append(title);
    const reads=rules.filter(r=>r.group==='queries' && !r.unavailable);
    const scopes=reads.map(r=>r.condition.length>(view.zh?28:58) ? r.action+word('（见上方条件）',' (see conditions)')
      : reads.length>1 ? r.action+' · '+r.condition : r.condition);
    const writes=rules.filter(r=>r.group==='commands' && !r.unavailable).map(r=>r.action);
    line.insertCell().textContent=scopes.join(join) || word('无可读记录','No access');
    line.insertCell().textContent=writes.join(join) || word('无','None');
  }
  details.append(table);
  wrapper.append(details);
  return wrapper;
}

function changesPanel(panel, spec, previous, rows, view, priorView) {
  const {word,name}=view;
  for (const before of previous) {
    if (!rows.some(r=>r.id===before.id && r.group===before.group && r.role===before.role)) {
      panel.append(node('p',word('本次移除','Removed')+' · '+before.roleName+' · '+before.action,'kernel-changes'));
    }
  }
  for (const c of spec.changes ?? []) {
    if (c.group==='invariants' && c.kind!=='removed') continue;
    if (['commands','queries'].includes(c.group) && (rows.some(r=>r.changed && r.group===c.group && r.id===c.id)
      || previous.some(r=>r.group===c.group && r.id===c.id && !rows.some(n=>n.group===r.group && n.id===r.id && n.role===r.role)))) continue;
    const verb={added:word('本次新增','Added'),removed:word('本次移除','Removed'),changed:word('本次改变','Changed')}[c.kind];
    const what=c.group==='extern' ? word('自定义业务规则','Custom business rule') : c.group==='invariants'
      ? word('整体限制','Shared constraints') : (c.kind==='removed' ? priorView.name : name)(c.group,c.id);
    panel.append(node('p',verb+' · '+what,'kernel-changes'));
  }
}

export function constraintCondition(rule, spec, zh) {
  return sharedConstraint(rule,vocabulary(spec,zh),false).condition;
}

function sharedConstraint(rule,view,changed) {
  const text=predicate(rule.check,view);
  const condition=typeof text==='boolean' ? flag('',text,view.zh) : text;
  return {group:'invariants',action:view.word('整体限制','Shared constraint'),condition,result:'',details:[],
    briefCondition:is(rule.check,'not') && is(rule.check[1],'exists') ? '' : compactCheck(rule.check,view),sources:rule.sources,changed};
}

// History, export review and standalone rule panels never hold a live prototype callback.
export function understanding(spec, tr, old, preview = false, {history=false, review=false, originalDesign=false} = {}) {
  return buildCard(spec,tr,old,preview,history || review,undefined,originalDesign);
}

function buildCard(spec,tr,old,preview,expandRoles,chat,originalDesign) {
  const zh=tr(true,false), view=vocabulary(spec,zh), {contract,verification:check}=spec;
  const panel=node('section',null,'kernel-summary');
  const heading=tr('项目理解','Project understanding')+' · '+(preview ? tr('预览','Preview') : `V${spec.number}`);
  panel.setAttribute('aria-label',heading);
  const header=node('div',null,'kernel-heading');
  header.append(node('h3',heading));
  const {count,unresolved,reasonsDiffer,passed,differences}=independentStatus(check);
  const noStart = !!spec.startEvidence?.unreachable?.length;
  if (passed && !noStart) header.append(node('span',tr(`规则检查 ${count}`,`Rule checks ${count}`)));
  panel.append(header);
  if (noStart) panel.append(node('p',tr('首次使用时，部分操作缺少创建首条记录的入口。','Some actions have no way to create the first record in a new project.'),'kernel-changes'));
  if (unresolved) panel.append(disagreementPanel(check,view,count));
  if (differences.length) panel.append(node('p',tr(`有 ${differences.length} 处拒绝原因存在差异，详见规则依据。`,
    `${differences.length} rejection reasons differed. See sources.`),'kernel-changes'));
  else if (reasonsDiffer) panel.append(node('p',tr('拒绝原因与预期有差异。','Rejection reasons differ from expectations.'),'kernel-changes'));
  if (preview && (spec.preservedRows != null || spec.clearedRows>0)) {
    const count=spec.preservedRows ?? spec.clearedRows;
    const text=spec.preservedRows != null ? tr(`采用后保留 ${count} 条试用记录。`,`Adoption keeps ${count} trial records.`)
      : tr(`采用后将清空 ${count} 条试用记录。`,`Adoption clears ${count} trial records.`);
    panel.append(node('p',text,'kernel-changes'));
  }
  const {rows,prior:previous,priorSpec}=comparison(spec,zh,old);
  const priorView=priorSpec ? vocabulary(priorSpec,zh) : view;
  const multi=contract.roles.length>=2;
  const entries=rows.map(row=>({row,before:previous.find(r=>r.role===row.role && r.group===row.group && r.id===row.id)}));
  const brief=designBrief(spec,entries,view,originalDesign);
  if (brief) panel.append(brief);
  changesPanel(panel,spec,previous,rows,view,priorView);
  for (const invariant of contract.invariants ?? []) {
    const changed=spec.changes?.some(c=>c.group==='invariants' && c.id===invariant.id);
    const prior=old?.contract.invariants?.find(r=>r.id===invariant.id);
    const row=sharedConstraint(invariant,view,changed);
    if (changed && prior && Array.isArray(prior.check) && Array.isArray(invariant.check)) {
      row.changeSummary=conditionChange({rule:prior,ast:prior.check,ctx:priorView},{rule:invariant,ast:invariant.check,ctx:view});
    }
    entries.push({row,before:prior && sharedConstraint(prior,priorView)});
  }
  // Keep the single-role list tabular for the read-only export review. Never reorder the access matrix.
  const list=node(multi?'div':'table',null,'kernel-rules');
  const body=multi ? list : list.createTBody();
  const host=()=>multi ? body : body.insertRow().insertCell();
  const hasChanges=entries.some(e=>e.row.changed);
  const rest=[];
  for (const entry of entries) {
    Object.assign(entry,ruleItem(entry.row,entry.before,contract,view,chat,check?.actions,!brief));
    if ((brief || hasChanges) && !entry.row.changed) rest.push(entry);
    else host().append(entry.item);
  }
  if (rest.length) {
    const other=node('details',null,'kernel-other');
    const title=hasChanges ? tr(`其他规则（${rest.length}）`,`Other rules (${rest.length})`)
      : tr(`全部规则（${rest.length}）`,`All rules (${rest.length})`);
    other.append(node('summary',title));
    for (const entry of rest) {
      entry.fold=other;
      other.append(entry.item);
    }
    host().append(other);
  }
  panel.append(list);
  // With the task summary, group the role matrix and source text under the same
  // disclosure as the rules. Keep unresolved evidence and review views directly reachable.
  const evidenceHost=brief && !hasChanges && !expandRoles && !unresolved && !differences.length && !reasonsDiffer && rest.length
    ? rest[0].fold : panel;
  if (multi) evidenceHost.append(roleTable(contract,rows,view,expandRoles));
  const details=node('details',null,'kernel-sources');
  details.append(node('summary',tr('查看规则依据','View sources')));
  for (const {scenario,step,expected,actual,unchanged} of differences) {
    const outcome=tr(`预期${rejection(expected.code,tr)}，实测${rejection(actual.code,tr)}`,
      `Expected ${rejection(expected.code,tr)}, observed ${rejection(actual.code,tr)}`);
    details.append(node('p',[scenario,tr(`第 ${step} 步`,`Step ${step}`),outcome,
      unchanged && tr('业务记录未写入','No records written')].filter(Boolean).join(' · ')));
  }
  for (const item of contract.sources ?? []) details.append(node('p',item.text));
  evidenceHost.append(details);
  return panel;
}

// A role switch only changes row emphasis. The prototype owns the selected identity and its lifecycle.
function reflectIdentity(chat, panel, actors) {
  const select=document.querySelector('[data-testid="kernel-actor"]');
  if (!select || !actors) return;
  const reflect=()=>{
    const actor=actors.find(a=>a.id===select.value);
    for (const line of panel.querySelectorAll('[data-kernel-role],[data-kernel-task]')) {
      const role=line.dataset.kernelRole ?? line.dataset.kernelTask;
      if (actor?.roles.includes(role)) line.setAttribute('aria-current','true');
      else line.removeAttribute('aria-current');
    }
  };
  reflect();
  select.addEventListener('change',reflect);
  chat.disconnect.push(()=>select.removeEventListener('change',reflect));
}

const summaries=new WeakMap();
export function releaseKernelSummary(log) {
  const chat=summaries.get(log);
  if (!chat) return;
  summaries.delete(log);
  chat.onLocate=undefined;
  for (const disconnect of chat.disconnect) disconnect();
  chat.panel.remove();
  for (const detail of chat.history.values()) detail.remove();
}

export function renderKernelSummary(log, kernel, tr, onLocate, {originalDesign=false} = {}) {
  const comparing=!!kernel.preview && !kernel.preview.presentationOnly;
  const active = comparing ? kernel.preview : kernel.current;
  const existing = log.querySelector('[data-kernel-current]');
  const previous=summaries.get(log);
  const locate=typeof onLocate==='function' ? onLocate : undefined;
  const revision=active && JSON.stringify([!!kernel.preview,active.number,active.request,active.labels,active.design,originalDesign]);
  if (active && existing && previous?.panel===existing && previous.revision===revision && existing.dataset.kernelCurrent===kernel.session &&
    existing.lang===tr('zh','en') && existing===log.lastElementChild && !!previous.onLocate===!!locate &&
    [...previous.history.values()].every(detail=>log.contains(detail))) {
    previous.onLocate=locate;
    return;
  }
  // Conversation rendering may have already detached the turns. Preserve their final open state
  // when this same revision is re-rendered, and forget it when the project is released.
  const prior=previous?.history;
  releaseKernelSummary(log);
  if (!active) return;
  const history = [...kernel.history, ...(comparing ? [kernel.current] : [])];
  const chat={revision,history:new Map(),onLocate:locate,disconnect:[]};
  for (const [i, spec] of history.entries()) {
    const detail = node('details', null, 'kernel-history');
    detail.dataset.kernelHistory = String(spec.number);
    const key=JSON.stringify([spec.request ?? kernel.session,spec.number]);
    detail.open = prior?.get(key)?.open ?? false;
    chat.history.set(key,detail);
    detail.append(node('summary', tr(`项目理解 V${spec.number} · 只读对比`, `Project understanding V${spec.number} · Read only`)),
      understanding(spec,tr,history[i-1],false,{history:true,originalDesign}));
    const owner = document.getElementById(`turn-${spec.request}`);
    (owner && log.contains(owner) ? owner : log).append(detail);
  }
  const panel=buildCard(active,tr,history.at(-1),comparing,false,chat,originalDesign);
  chat.panel=panel;
  summaries.set(log,chat);
  panel.dataset.kernelCurrent = kernel.session;
  panel.lang = tr('zh','en');
  log.append(panel);
  queueMicrotask(()=>{
    if (summaries.get(log)===chat && log.contains(panel)) reflectIdentity(chat,panel,kernel.actors);
  });
}
