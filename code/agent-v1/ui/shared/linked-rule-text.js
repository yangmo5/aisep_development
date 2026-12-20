// Shared wording for the current prototype and the editable review. The input
// describes a rule, never a row, a previous trial result or an authorization.
import {clockLabel} from '../studio/prototype-fields.js';

export function linkedScopeText(access,label,tr){
 if(access.all)return tr('可查看全部记录','Can see all records');
 const scopes=[access.own&&tr('本人提交','submitted by the viewer'),access.holder&&tr('本人经手','currently handled by the viewer')];
 for(const c of access.conditions)scopes.push(typeof c.value==='boolean'?
  (c.value?label(c.field):tr(`未标记「${label(c.field)}」`,`not marked “${label(c.field)}”`)):
  `${label(c.field)}${tr('为',' is ')}「${c.value}」`);
 const scope=[...new Set(scopes.filter(Boolean))].join(tr('或',' or '));
 if(scope)return tr(`可查看${scope}的记录`,`Can see records ${scope}`);
}

export function linkedFormulaText(fact,label,tr){
 const render=node=>{
  if(typeof node==='string')return label(clockLabel(node));
  const a=render(node.a),b=render(node.b);
  const op={add:'+',subtract:'−',multiply:'×',mod:'mod'}[node.op];
  if(op)return `(${a} ${op} ${b})`;
  if(node.op==='divCeil'||node.op==='divFloor')return `${node.op==='divCeil'?tr('向上取整','Round up'):tr('向下取整','Round down')}(${a} ÷ ${b})`;
  return `${node.op==='max'?tr('较大值','Max'):tr('较小值','Min')}(${a}, ${b})`;
 };
 const value=render(fact.formula);
 return `${label(clockLabel(fact.output))} = ${value.startsWith('(')?value.slice(1,-1):value}`;
}
