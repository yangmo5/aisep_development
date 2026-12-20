// A missing example is not permission to copy the observed output into an
// expected result. For a reversible one-record flag, freeze the state BEFORE
// the known action and check that the inverse restores it exactly. No saved
// trial data or user approval is read or written by this compiler.
import {canonicalHash} from '../../identity.mjs';
import {planLinkedRecords} from './linked-records.mjs';
import {storedColumn} from './relation-bindings.mjs';
import {runTrajectory} from '../projectors.mjs';
import {requireMatchingReplay} from './expectation-evidence.mjs';

const one=items=>items.length===1?items[0]:undefined;
const same=(a,b)=>canonicalHash(a)===canonicalHash(b);
function flagOf(candidate,action,tables){
  const input=one(action.inputFields),effect=one(action.effects);
  if(!input||!effect||input.valueType.kind!=='text')return;
  const table=one(tables.filter(t=>t.source===effect.fieldId&&t.links.some(l=>
    l.actionId===action.id&&l.inputId===input.id&&!l.child&&!l.related&&!l.emptyOnly)));
  const update=effect.value;
  if(!table||table.filter||update.op!=='map'||update.value.then?.op!=='record')return;
  const changed=Object.entries(update.value.then.fields).filter(([id,v])=>!(v.op==='get'&&
    v.record.op==='variable'&&v.record.name===update.as&&v.fieldId===id));
  const [field,written]=one(changed)??[];
  const query=candidate.queryModule.queries.find(q=>q.id===table.queryId);
  if(written?.op!=='literal'||typeof written.value!=='boolean'||!storedColumn(query,field))return;
  const key=query.projection.fields[table.key]?.fieldId,column=storedColumn(query,field);
  if(!key||!column||!query.allowedRoles.length||query.inputFields?.length||
    update.value.else?.op!=='variable'||update.value.else.name!==update.as)return;
  return {store:table.source,key,column,viewKey:table.key,field,value:written.value,input:input.id,action,query};
}
// Opposite literal writes alone (e.g. approve and reject) are not evidence
// of an inverse. Accept only explicitly named undo operations on a flag the
// requester actually mentioned. This remains a review proposal, not consent.
function namedInverse(space,first,back){
  const norm=t=>String(t??'').normalize('NFKC').replace(/\s/gu,'').toLowerCase();
  const label=norm(space.presentation?.queryLabels?.[back.query.id]?.[back.column]).replace(/^已/u,'');
  const a=norm(first.action.name),b=norm(back.action.name);
  if(label.length<2||!a.includes(label)||!first.value||back.value)return false;
  const statements=space.sources.filter(s=>['user_stated','user_answer','feedback'].includes(s.kind)&&
    s.confirmed!==false&&s.role!=='assistant').flatMap(s=>norm(s.text).split(/[。；;！!\n]/u));
  if(!statements.some(text=>text.includes(label)))return false;
  // A round trip is a possible example, not a way to settle a contested
  // policy. Do not propose one over a prohibition, qualification or edit.
  const inverse=/撤销|取消|解除|解锁|撤回|undo|unpin|unlock/iu;
  const caveat=/不|没有|无权|只[能有许]|仅|拒绝|禁|不能|删|去掉|移除|例外|改成|改为|除非|如果|必须|需要|是否|[?？]|not|cannot|never|only|unless|remove|disable/iu;
  if(statements.some(line=>((line.includes(b)||inverse.test(line))&&caveat.test(line))||
    line.includes(label)&&/不可逆|永久|不再|禁止|无需|disable|permanent|irreversible/iu.test(line)))return false;
  return ['撤销','取消','解除','撤回','undo','un'].some(verb=>b===verb+a||b===verb+label)||
    label==='锁定'&&a.startsWith(label)&&b==='解锁'+a.slice(label.length);
}
function prefix(trajectory,i,run,first,back){
  const steps=trajectory.steps.slice(0,i+1),anchor=steps.at(-1),op=back.action;
  const actor=one(anchor.actorRoles??[]),id=anchor.input?.[first.input];
  if(!actor||!anchor.actorId||typeof id!=='string'||!id.trim()||!op.allowedRoles.includes(actor)||
    !back.query.allowedRoles.includes(actor)||steps.some(s=>s.kind!=='action'||!s.input||s.expect?.status!=='allowed'))return;
  const {before,after}=run.steps[i],{store,field,value}=back;
  if(!Array.isArray(before[store])||before[store].length<2)return;
  const expected=structuredClone(before),selected=one(expected[store].filter(row=>row[back.key]===id));
  if(!selected||selected[field]!==value)return;
  selected[field]=first.value;
  if(!same(expected,after))return;
  const key=canonicalHash([trajectory.id,anchor.id,op.id]).slice(0,16);
  const label=/\p{Script=Han}/u.test(first.action.name+op.name)?`系统补例 · ${first.action.name}后${op.name}，恢复原记录`:
    `System example · ${first.action.name}, then ${op.name}: restore the original record`;
  const inverse={id:`step.return.${key}.undo`,label:op.name,kind:'action',entityId:op.entityId,actionId:op.id,
    input:{[back.input]:id},actorRoles:[actor],actorId:anchor.actorId,expect:{status:'allowed',state:structuredClone(before)}};
  const redo={...structuredClone(anchor),id:`step.return.${key}.redo`,expect:{status:'allowed',state:expected}};
  const read=suffix=>({kind:'query',queryId:back.query.id,id:`step.return.${key}.${suffix}`,actorId:anchor.actorId,actorRoles:[actor],input:{},expect:{status:'allowed',worldUnchanged:true}});
  return {...structuredClone(trajectory),id:'scenario.return.'+key,name:label,
    steps:[...steps.map((s,n)=>({...structuredClone(s),id:`step.return.${key}.p${n}`})),read('after'),inverse,read('restored'),redo,read('repeated')]};
}
export function reversibleExamples(space,candidate,scenarios){
  if(space.id!=='space.llm.rules')return [];
  const covered=new Set(scenarios.flatMap(s=>s.steps.filter(step=>step.kind==='command'&&step.expect?.status==='allowed').map(s=>s.actionId)));
  if(candidate.model.actions.every(a=>covered.has(a.id)))return [];
  const tables=planLinkedRecords(candidate,space),result=[],runs=new Map();
  const flags=candidate.model.actions.map(a=>flagOf(candidate,a,tables)).filter(Boolean);
  let attempts=0;
  next:for(const back of flags.filter(f=>!covered.has(f.action.id))){
    const first=one(flags.filter(f=>f.store===back.store&&f.field===back.field&&f.value!==back.value&&covered.has(f.action.id)));
    if(!first||first.query.id!==back.query.id||first.key!==back.key||!namedInverse(space,first,back))continue;
    for(const trajectory of space.trajectories){
      for(const [index,step] of trajectory.steps.entries()){
        if(step.actionId!==first.action.id||step.expect?.status!=='allowed')continue;
        if(++attempts>12)return result;
        try{
          if(!runs.has(trajectory.id))runs.set(trajectory.id,runTrajectory(space,candidate,trajectory.id,{includeConstraintFailures:true}));
          const run=runs.get(trajectory.id);
          requireMatchingReplay(trajectory,run);
          if(run.steps?.[index]?.status!=='allowed')continue;
          const sample=prefix(trajectory,index,run,first,back);
          if(!sample)continue;
          const replay=runTrajectory({...space,trajectories:[...space.trajectories,sample]},candidate,sample.id,{includeConstraintFailures:true});
          requireMatchingReplay(sample,replay);
          const views=replay.steps.filter(s=>s.kind==='query');
          if(views.length!==3||!views.every((s,i)=>{
            if(s.status!=='allowed'||!Array.isArray(s.rows)||s.rows.length<2)return false;
            const selected=one(s.rows.filter(r=>r[back.viewKey]===step.input[first.input]));
            return selected?.[back.column]===(i===1?back.value:first.value);
          }))continue;
          result.push({sample,action:back.action});continue next;
        }catch{
          // A proposed chain may be unavailable under this guard. No fallback
          // if none work: the unmodified coverage check still refuses the draft.
        }
      }
    }
  }
  return result;
}
