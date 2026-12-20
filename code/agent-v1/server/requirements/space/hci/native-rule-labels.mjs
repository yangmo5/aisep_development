// Read only the adopted model. No project state or trial values go into the package.
import {withRepeatFacts} from '../../../core/record-extensions.mjs';
import {transactionFacts} from '../../../core/transaction-change.mjs';
import {linkedConditions} from './linked-records.mjs';
import {trialCaption} from '../../../../ui/studio/trial-caption.js';
import {appendedRecord} from './relation-bindings.mjs';
import {keyInputs,matchInputs} from './record-target.mjs';
import {visibilityFacts} from '../../../core/rdl-v2/visibility.mjs';
import {linkedScopeText,linkedFormulaText} from '../../../../ui/shared/linked-rule-text.js';

// Project a compact formula only for a direct, unambiguous write on the
// selected row. No database values or model-written summary are consulted.
export function calculationFacts(candidate,queries){
  const result=[];
  for(const action of candidate.model.actions)for(const effect of action.effects){
    const map=effect.value, branch=map?.value;
    const inserted=appendedRecord(action,effect.fieldId);
    if(!inserted&&(map?.op!=='map'||branch?.op!=='if'||branch.then?.op!=='record'||branch.else?.op!=='variable'))continue;
    const query=candidate.queryModule.queries.find(q=>q.source?.id===effect.fieldId);
    const columns=queries.find(q=>q.id===query?.id)?.columns??[];
    const label=id=>columns.find(c=>c.id===id)?.name;
    const target=inserted?null:matchInputs(branch.condition,map.as,['id'],action)?.[0];
    function term(e){
      if(e.op==='literal'&&Number.isSafeInteger(e.value))return String(e.value);
      if(e.op==='field')return action.inputFields.find(f=>f.id===e.id)?.name;
      if(e.op==='get'){
        const row=e.record;
        if(row?.op==='variable'&&row.name===map.as)return label(e.fieldId);
        if(row?.op==='only'&&target&&keyInputs(row.collection,effect.fieldId,['id'],action)?.[0]===target)return label(e.fieldId);
        return;
      }
      if(e.op!=='arithmetic')return;
      const a=term(e.left),b=term(e.right);
      return a&&b?{op:e.operator,a,b}:null;
    }
    for(const [id,expr] of Object.entries(inserted??branch.then.fields)){
      if(expr.op!=='arithmetic'||!label(id))continue;
      const formula=term(expr);
      if(formula)result.push({kind:'calculation',id:`${action.id}.${id}`,actionId:action.id,label:action.name,output:label(id),formula});
    }
  }
  return result;
}

// Keep the role binding on each sentence. A query allowlist by itself only
// identifies who may open the list, not which records a person may see.
export function queryScopeCriterion(candidate,query,zh){
  if(!query.visibility||query.visibility.op==='literal'&&query.visibility.value===true)return;
  const tr=(a,b)=>zh?a:b,label=value=>trialCaption(value,{locale:zh?'zh-CN':'en'});
  const name=label(query.name),labels=candidate.model.presentation?.queryLabels?.[query.id]??{};
  const columns=query.resultType.elementType.fields.map(f=>({id:f.id,type:f.valueType.kind,name:labels[f.id]??f.name??f.id}));
  const facts=visibilityFacts(candidate,query,columns);
  const lines=facts?.map(access=>{
    const role=label(candidate.model.roles.find(r=>r.id===access.roleId)?.name);
    const scope=linkedScopeText(access,label,tr);
    return role&&scope?tr(`${role}${scope}。`,`${role} — ${scope}.`):null;
  });
  if(!lines?.length||lines.some(x=>!x))return tr(`「${name}」按工作版的查看条件逐条过滤，具体可见范围仍需核对。`,
    `Filter “${name}” by the working version’s access rules. Check which records each role may see.`);
  const each=facts.some(a=>a.own)?tr('请分别用提交人和其他人核对。','Check as both the submitter and another person. '):'';
  return tr(`「${name}」只显示当前身份有权查看的记录。${each}${lines.join('')}`,
    `Filter “${name}” by identity. ${each}${lines.join(' ')} Hide other records.`);
}

export function nativeRuleLabels(candidate,zh){
  const {model,queryModule}=candidate;
  const label=value=>trialCaption(value,{locale:zh?'zh-CN':'en'});
  const join=items=>[...new Set(items.filter(Boolean))].join(zh?'、':', ');
  const queries=(queryModule?.queries??[]).map(q=>({id:q.id,columns:(q.resultType?.elementType?.fields??[]).map(f=>({
    id:f.id,type:f.valueType.kind,name:model.presentation?.queryLabels?.[q.id]?.[f.id]??f.name??f.id
  }))}));
  const facts=withRepeatFacts(model,[...transactionFacts(model,queries),...linkedConditions(candidate,queries)]);
  const lines=new Map();
  for(const fact of facts){
    if(fact.kind==='repeat'){
      const margin=zh?`可用量减去需要量，须至少剩 ${fact.reserve} ${fact.unit}`:`Leave at least ${fact.reserve} ${fact.unit} after use.`;
      const who=label(fact.approver);
      const policy=zh?`请填写失败原因。前 ${fact.limit} 次无需额外批准，以后每次都需${who}批准。`:`Give a reason. After ${fact.limit} repeats, each new attempt requires approval from ${who}.`;
      lines.set(fact.initial,[...lines.get(fact.initial)??[],margin]);lines.set(fact.actionId,[policy,margin]);
      lines.set(fact.approval,[zh?`满 ${fact.limit} 次后可批准。每次只批准下一次。`:`After ${fact.limit} repeats, approve one more attempt at a time.`]);continue;
    }
    let line;
    if(fact.kind==='charge'||fact.kind==='deduct'){
      const value=fact.tokens.map(t=>typeof t==='string'?t:label(t.name)).join('');
      line=label(fact.label)+(fact.kind==='charge'?' = ':' · ')+value;
    }else if(fact.kind==='handoff'){
      const people=join(fact.requirements.map(f=>label(f.role)));
      const operations=join(fact.requirements.map(f=>label(f.operation)));
      const direct=join(fact.requirements.filter(f=>!f.role).map(f=>label(f.name)));
      const required=people&&(zh?`${people}均须${operations||'完成前一步'}`:`${people} must complete ${operations||'their step'}`);
      line=[required,direct].filter(Boolean).join(zh?'，且':', and ');
    }else if(fact.kind==='otherAuthor')line=zh?'仅限他人发布的内容':'Only for another author’s entry';
    else if(fact.kind==='window'){
      const amount=fact.minutes%60?(zh?`${fact.minutes} 分钟`:`${fact.minutes} minutes`):(zh?`${fact.minutes/60} 小时`:`${fact.minutes/60} hours`);
      line=zh?`从${fact.start}起满 ${amount} 失效`:`Expires ${amount} after ${fact.start}`;
    }
    if(!line)continue;
    if(!lines.has(fact.actionId))lines.set(fact.actionId,[]);
    lines.get(fact.actionId).push(line);
  }
  for(const action of model.actions??[]){
    const text=JSON.stringify(action.guard??{});
    const extra=[];
    if(text.includes('"op":"actorId"')&&text.includes('"fieldId":"author"')){
      if(text.includes('"operator":"ne"')||text.includes('"op":"not"'))extra.push(zh?'不能对本人创建的主记录执行此操作':'Cannot act on a parent record you created');
      if(text.includes('"op":"some"'))extra.push(zh?'每位用户对同一主记录仅允许一条有效记录':'At most one active entry per user per parent');
      if(text.includes('"operator":"eq"')&&!text.includes('"op":"some"')&&!text.includes('"op":"not"'))extra.push(zh?'仅创建人本人可操作':'Only the original author can perform this action');
    }
    if(extra.length)lines.set(action.id,[...(lines.get(action.id)??[]),...extra]);
  }
  if(model.id?.startsWith('space.llm.rules.')){
    for(const fact of calculationFacts(candidate,queries)){
      const text=linkedFormulaText(fact,label,(a,b)=>zh?a:b);
      lines.set(fact.actionId,[...(lines.get(fact.actionId)??[]),text]);
    }
  }
  const form=model.presentation?.collectionForm;
  if(form){
    const labels=model.presentation.queryLabels?.['query.collection.list']??{};
    const field=id=>label(labels[id]??id);
    const inputs=model.actions.find(a=>a.id==='action.collection.add')?.inputFields??[];
    const optional=inputs.filter(f=>form.added.includes(f.id.slice(4))&&f.valueType.kind==='text').map(f=>field(f.id.slice(4)));
    for(const op of ['add','edit']){
      const notes=[];
      for(const [key,rule] of Object.entries(form.rules)){
        const limits=[];
        if(op==='add'&&rule.initial!==undefined)limits.push(zh?`预填 ${rule.initial}`:`defaults to ${rule.initial}`);
        if(rule.min!==undefined)limits.push(zh?`最小为 ${rule.min}`:`minimum ${rule.min}`);
        if(rule.max!==undefined)limits.push(zh?`最大为 ${rule.max}`:`maximum ${rule.max}`);
        if(rule.atMost)limits.push(zh?`不能超过${field(rule.atMost)}`:`cannot exceed ${field(rule.atMost)}`);
        if(limits.length)notes.push(field(key)+(zh?'':' ')+limits.join(zh?'，':', '));
      }
      if(optional.length)notes.push(zh?`${join(optional)}可留空`:`Optional fields include ${join(optional)}`);
      lines.set(`action.collection.${op}`,notes);
    }
    if(form.hideWhen)lines.set('query.collection.list',[zh?`默认隐藏已${field(form.hideWhen)}的记录，切换筛选可重新查看，原记录保留`:
      `Hide records marked “${field(form.hideWhen)}” by default. Include them again with the filter without changing the records`]);
  }
  return lines;
}
