// Editable acceptance drafts for composable rules. The layout knows which
// values the person supplies; the business expectation comes from their words,
// never from a calculated row, a model example or the prototype's status.
import {clockLabel,clockField} from '../../../../ui/studio/prototype-fields.js';
import {clientInputs} from '../../calendar.mjs';
import {planLinkedRecords,inputPickers} from './linked-records.mjs';
import {calendarGates} from './calendar-gates.mjs';
import {reviewHint} from '../drafting/denial-messages.mjs';
import {readerSlots} from './reader-slots.mjs';
import {outcomeClaims,expectedOutcomes} from './outcome-claims.mjs';
import {outcomeOperation} from './outcome-probes.mjs';

function expectation(claim){
  const {condition:c,kind}=claim;
  const expected=expectedOutcomes(kind,c);
  switch(kind){
    case 'timeCharge':return `按实际用时每 ${c.block} 分钟 ${c.rate} 元，不足一段按一段算。${c.block} 分钟应收 ${expected.first} 元，${c.block+1} 分钟应收 ${expected.second} 元`;
    case 'timeChargeHistory':return `已结账的金额不变。旧单未结账的按${c.pending==='original'?'原价':'新价'}计算`;
    case 'releaseWindow':return c.policy==='release'?`提前离场后留 ${c.gap} 分钟清扫，之后可重新预约`:
      `提前离场仍保留原预约时段，${c.afterEnd?'从原预约结束算起':''}留 ${c.gap} 分钟清扫`;
    case 'calendarBoundary':return `${c.includeStart?'当天':'次日'}算第 1 天。第 ${c.days} 天才可${c.action}`;
    case 'calendarHistory':return `已完成的记录不变，未完成的按${c.pending==='original'?'原':'新'}期限判断`;
    case 'unitRate':return c.samples.map((n,i)=>`${n} ${c.unit}应收 ${i?expected.second:expected.first} 元`).join('，');
    case 'quantityBoundary':return `至少 ${c.limit} ${c.unit}才能${c.action}`;
    case 'quantityRange':return [c.min!=null?`至少 ${c.min} ${c.unit}`:'',c.max!=null?`最多 ${c.max} ${c.unit}`:''].filter(Boolean).join('，');
    case 'singleCompletion':return '同一笔不能重复办理，其他记录不受影响';
    case 'stageAccess':return `${c.release}前仅${c.author}本人可看草稿。${c.release}后${c.readers.join('、')}均可看和${c.handle}，${c.author}本人可看${c.result}，其他${c.author}始终不可见`;
    case 'sameLabel':return '同名记录分别处理，操作一条不改动另一条';
  }
}

export function reviewControls(space,candidate,zh){
  if(space.id!=='space.llm.rules')return;
  const tables=planLinkedRecords(candidate,space),pickers=inputPickers(candidate,tables);
  const queries=candidate.queryModule.queries;
  const hidden=new Set(tables.flatMap(t=>[...t.create.filter(c=>c.auto),...t.links].map(c=>c.inputId)));
  const lines=new Map();
  const add=(id,text)=>{if(text&&id)lines.set(id,[...lines.get(id)??[],text]);};
  const claims=outcomeClaims(space.sources),assigned=new Map();
  if(zh)for(const claim of claims){
    if(claim.uncertain)continue;
    const c=claim.condition;
    let op;
    if(claim.kind==='stageAccess'){
      const roles=candidate.model.roles;
      if(queries.length===1&&roles.filter(r=>r.name===c.author).length===1&&readerSlots(c.readers,roles))op=queries[0];
    }else if(claim.kind==='sameLabel')op=assigned.get(c.access);
    else op=outcomeOperation({candidate,space},claim);
    if(!op||!op.sourceRefs?.includes(claim.sourceId)||claim.spans?.some(s=>!op.sourceRefs.includes(s.sourceId)))continue;
    assigned.set(claim.id,op);add(op.id,expectation(claim));
  }
  // A compiler-derived condition without a source match is a prototype
  // default, NOT a claim that the user stated it or that it has been tested.
  const fields=queries.map(q=>({id:q.id,columns:Object.entries(space.presentation?.queryLabels?.[q.id]??{}).map(([id,name])=>({id,name}))}));
  for(const g of calendarGates(candidate,fields)){
    if(claims.some(c=>c.kind==='calendarBoundary'&&assigned.get(c.id)?.id===g.actionId))continue;
    add(g.actionId,zh?`原型暂按「${g.field}」与今天相差至少 ${g.offset} 天判断，请核对`:
      `Prototype default: at least ${g.offset} days between “${g.field}” and today. Please check`);
  }
  return {lines,describe(operation,label){
    const shown=clientInputs(operation).filter(f=>!hidden.has(f.id));
    const selection=shown.filter(f=>pickers[f.id]).map(f=>label(f.name));
    const input=shown.filter(f=>!pickers[f.id]).map(f=>clockField(f)?`${label(clockLabel(f.name))} (HH:mm)`:label(f.name));
    const linked=tables.find(t=>t.links.some(l=>l.actionId===operation.id));
    const target=linked&&queries.find(q=>q.id===linked.queryId);
    if(target)selection.unshift(label(target.name));
    return [selection.length?(zh?'选择':'select ')+selection.join(zh?'、':', '):'',input.length?(zh?'填写':'enter ')+input.join(zh?'、':', '):''].filter(Boolean).join(zh?'，':'; ');
  }};
}

// Kept outside the editable contract. A reminder can neither pin a guessed
// expected value nor change the outcome or the scope of a review.
export function reviewComparison(space,candidate){
  if(space.id!=='space.llm.rules')return;
  const hints=candidate.model.actions.flatMap(action=>{
    const message=reviewHint(action,space.sources);
    return message?[{operation:action.id,message}]:[];
  });
  const quotes=[...new Set(outcomeClaims(space.sources).filter(c=>c.uncertain&&c.quote).map(c=>c.quote))];
  return hints.length||quotes.length?{hints,quotes}:undefined;
}
