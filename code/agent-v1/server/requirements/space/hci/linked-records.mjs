import {linkedChoices,pickerViews} from './linked-choices.mjs';
import {recordColumns} from './record-columns.mjs';
import {pendingValues} from './pending-values.mjs';
import {incidentalRecordKey} from './record-key.mjs';
import {emptyParentRemoval} from './record-target.mjs';
import {checkedWorkspaceView} from '../../../core/workspace-visual.mjs';
import {projectedCapacity} from '../../../core/workspace-rules.mjs';
import {readRequirementsConversation} from './conversation.mjs';
// A compact list is a view of a declared, authorized query. Bind only a key
// proven by the projection, a mandatory lookup and the matching write.
import {readEvolutionCandidate} from './evolution-candidate-store.mjs';
import {required,lookupFor,insertion,keyInputs,matchInputs} from './record-board.mjs';
import {appendedRecord,storedColumn,scopedRelations,hierarchyPlan} from './relation-bindings.mjs';
import {trialOperation,permitsTrialRole,previewIdentity} from './trial-flow.mjs';

const one=items=>items.length===1?items[0]:null;
const secret=field=>/credential|password|secret|passcode|密码|口令/iu.test(`${field.id} ${field.name??''}`);
function updateLink(action,source,field,inputId,query){
  const update=action.effects.find(e=>e.fieldId===source)?.value;
  if(update?.op!=='map'|| update.collection.op!=='field'||update.collection.id!==source)return;
  const branch=update.value;
  if(branch.op!=='if'||branch.then.op!=='record'||branch.else.op!=='variable'||branch.else.name!==update.as||
    matchInputs(branch.condition,update.as,[field],action)?.[0]!==inputId)return;
  const keep=branch.then.fields[field];
  if(keep?.op!=='get'||keep.fieldId!==field||keep.record.op!=='variable'||keep.record.name!==update.as)return;
  const changes=Object.entries(branch.then.fields).flatMap(([id,e])=>e.op==='field'&&action.inputFields.some(f=>f.id===e.id)
    ?[{inputId:e.id,column:storedColumn(query,id)}]:[]).filter(pair=>pair.column);
  // A native single-flag update has no remaining work if that exact value
  // is already set. Do not hide actions that also write anything else.
  const conditions=[];
  if(action.effects.length===1&&action.inputFields.length===1&&/^action\.work\.(?:set|reset)\d+flag\d+$/u.test(action.id)){
    const changed=Object.entries(branch.then.fields).filter(([key,v])=>!(v.op==='get'&&v.fieldId===key&&v.record?.op==='variable'&&v.record.name===update.as));
    const [id,v]=one(changed)??[],column=id&&storedColumn(query,id);
    if(column&&v?.op==='literal'&&typeof v.value==='boolean')conditions.push({column,operator:'ne',value:v.value});
  }
  // Only mandatory comparisons against this exact key can rule out a row.
  // Unknown expressions still go to the native guard at submission.
  for(const test of required(action.guard)){
    const direct=test.op==='get'||test.op==='not';
    const get=test.op==='get'?test:test.op==='not'?test.arg:test.left;
    if(get?.op!=='get'||get.record.op!=='only'||keyInputs(get.record.collection,source,[field],action)?.[0]!==inputId)continue;
    const column=storedColumn(query,get.fieldId);
    if(!column||secret({id:get.fieldId})||secret({id:column}))continue;
    if(test.op==='compare'&&test.operator==='eq'&&test.right?.op==='actorId')conditions.push({column,operator:'owner'});
    else if(direct)conditions.push({column,operator:'eq',value:test.op==='get'});
    else if(test.op==='compare' && ['eq','ne','gt','gte','lt','lte'].includes(test.operator) && test.right?.op==='literal'
      && ['string','number','boolean'].includes(typeof test.right.value))conditions.push({column,operator:test.operator,value:test.right.value});
  }
  return {actionId:action.id,inputId,changes,...(conditions.length?{conditions}:{})};
}
export function planLinkedRecords(candidate,space){
  const plans=[];
  for(const query of candidate.queryModule?.queries??[]){
    if(!query.businessKey){
      const hierarchy=hierarchyPlan(candidate,space,query);
      if(hierarchy)plans.push(hierarchy);
      continue;
    }
    const key=one(query.businessKey.columns);
    if(!key || query.inputFields.length>1 || query.source.op!=='field' || query.projection.op!=='record' ||
      query.window?.offsetInputId || query.window?.limitInputId)continue;
    const source=query.source.id,expr=query.projection.fields[key];
    if(expr?.op!=='get'||expr.record.op!=='variable'||expr.record.name!==query.rowVariable)continue;
    const field=expr.fieldId,links=[],create=[],parents=new Set(),actors=new Set();
    for(const action of candidate.model.actions){
      const added=appendedRecord(action,source);
      const insert=added && insertion(source,[field],action);
      if(added)for(const [id,v] of Object.entries(added))if(v.op==='actorId')actors.add(storedColumn(query,id));
      if(insert){
        const unique=required(action.guard).find(n=>n.op==='not' && n.arg?.op==='some' && keyInputs(n.arg,source,[field],action)?.[0]===insert.inputId);
        const input=action.inputFields.find(f=>f.id===insert.inputId);
        const constraints=required(action.guard).filter(n=>n!==unique && JSON.stringify(n).includes(JSON.stringify(insert.inputId)));
        const eligible=Boolean(unique) && input?.valueType.kind==='text' && /(?:^id$|[_\-.]id$|Id$|ID$)/u.test(field);
        const incidental=eligible && incidentalRecordKey({model:candidate.model,action,key:field,input,added,constraints});
        create.push({...insert,auto:eligible&&(!constraints.length||incidental),...(incidental?{incidental:true}:{})});
      }
      const inputId=lookupFor(query,action)?.[0].inputId;
      if(!inputId || inputId===insert?.inputId)continue;
      if(added){
        const linked=one(Object.entries(added).filter(([,e])=>e.op==='field' && e.id===inputId));
        const column=linked && storedColumn(query,linked[0]);
        if(!column || column===key)continue;
        links.push({actionId:action.id,inputId,child:true});parents.add(column);
      }else{
        const link=updateLink(action,source,field,inputId,query);
        if(link)links.push(link);
        else if(emptyParentRemoval(action,query,candidate.queryModule.queries))links.push({actionId:action.id,inputId,emptyOnly:true});
        else if(!action.effects.some(e=>e.fieldId===source)){
          const written=action.effects.flatMap(e=>Object.entries(appendedRecord(action,e.fieldId)??{})
            .filter(([,f])=>f.op==='field'&&f.id===inputId).map(([column])=>({store:e.fieldId,column})));
          if(written.length===1)links.push({actionId:action.id,inputId,related:written[0]});
        }
      }
    }
    const filter=one(query.inputFields)?.id;
    const condition=filter && one(required(query.predicate).filter(n=>n.op==='compare'&&n.operator==='eq' &&
      n.left.op==='get' && n.left.record.op==='variable' && n.left.record.name===query.rowVariable &&
      n.right.op==='field' && n.right.id===filter));
    const parent=condition?storedColumn(query,condition.left.fieldId):one([...parents]);
    plans.push({queryId:query.id,key,create,links,parent,actorColumn:one([...actors]),ordered:Boolean(query.orderBy?.length),
      source,filter,filterField:condition?.left.fieldId});
  }
  return plans.filter(p=>!p.filter).map(plan=>{
    const related=plans.filter(child=>child.filter && child.parent && child.filterField && plan.links.some(link=>
      link.related?.store===child.source && link.related.column===child.filterField &&
      child.create.some(c=>c.actionId===link.actionId && c.inputId!==link.inputId)));
    const scoped=scopedRelations(candidate,plan);
    return {...plan,links:[...plan.links,...scoped.links],related:[...related,...scoped.related]};
  });
}

// Extract only mandatory tests on the same selected row. Optional guards,
// unrelated lookups and record values cannot create a handoff or a permission.
export function linkedConditions(candidate,queries){
  const conditions=new Map();
  for(const query of candidate.queryModule?.queries??[]){
    const key=one(query.businessKey?.columns??[]),storage=query.source.id;
    if(!key||query.projection?.op!=='record'||query.source.op!=='field')continue;
    const field=query.projection.fields[key]?.fieldId;if(!field)continue;
    const column=id=>queries.find(q=>q.id===query.id)?.columns.find(c=>c.id===storedColumn(query,id)&&!secret(c));
    const actions=candidate.model.actions;
    for(const action of actions){
      const input=lookupFor(query,action)?.[0]?.inputId;
      if(!input)continue;
      const selected=n=>n?.op==='get'&&n.record.op==='only'&&keyInputs(n.record.collection,storage,[field],action)?.[0]===input;
      const tests=required(action.guard);
      const other=tests.find(n=>n.op==='compare'&&n.operator==='ne'&&selected(n.left)&&n.right.op==='actorId');
      if(other&&actions.some(a=>appendedRecord(a,storage)?.[other.left.fieldId]?.op==='actorId')){
        const id=action.id+'.author';conditions.set(id,{kind:'otherAuthor',id,actionId:action.id,label:action.name});
      }
      const fields=tests.filter(selected).map(node=>node.fieldId);
      if(!fields.length)continue;
      const requirements=fields.flatMap(id=>{
        const col=column(id);if(col?.type!=='bool')return [];
        const writers=actions.filter(a=>{
          const target=lookupFor(query,a)?.[0]?.inputId;
          if(!target||!updateLink(a,storage,field,target,query))return false;
          const cell=a.effects.find(e=>e.fieldId===storage)?.value.value?.then?.fields?.[id];
          return cell?.op==='literal'&&cell.value===true;
        });
        const writer=one(writers),role=writer&&one(writer.allowedRoles);
        const name=role&&candidate.model.roles.find(r=>r.id===role)?.name;
        return [{id:col.id,name:col.name,...(name?{role:name,operation:writer.name}:{})}];
      });
      if(requirements.length!==fields.length)continue;
      const id=action.id+'.requires';conditions.set(id,{kind:'handoff',id,actionId:action.id,label:action.name,queryId:query.id,requirements});
    }
  }
  return [...conditions.values()];
}
function visiblePlan(resolved,queries,plan){
  const {candidate,record}=resolved;
  const roles=record.roleId?[record.roleId]:[];
  const declaration=candidate.queryModule.queries.find(q=>q.id===plan.queryId);
  if(!permitsTrialRole(declaration,roles) || plan.expansion && !permitsTrialRole(plan.expansion,roles))return null;
  const columns=queries.find(q=>q.id===plan.queryId).columns.filter(c=>!secret(c) &&
    !secret({id:declaration.projection.fields[c.id]?.fieldId})).map(c=>c.id);
  if((!plan.scoped && !columns.includes(plan.key)) || (plan.parent && !columns.includes(plan.parent)))return null;
  const allowed=entry=>candidate.model.actions.some(a=>a.id===entry.actionId && permitsTrialRole(a,roles));
  const {key,parent,actorColumn,ordered,queryId,filter}=plan;
  const review=declaration.projection?.fields?.group?.op==='if'&&['f1','f2','flag1','group'].every(c=>columns.includes(c));
  return {queryId,columns,key,parent,actorColumn,ordered,...(review?{review:true}:{}),autoKey:plan.create.some(c=>c.auto),...(plan.create.some(c=>c.incidental)?{preserveManualKeys:true}:{}),...(filter?{filter}:{}),
    ...(parent&&!plan.hierarchy&&!filter&&plan.links.some(l=>l.child)?{childActions:plan.links.filter(l=>l.child).map(l=>l.actionId)}:{}),
    ...(plan.scoped?{scoped:true}:{}),...(plan.hierarchy?{hierarchy:plan.hierarchy}:{}),
    create:plan.create.filter(allowed),links:plan.links.filter(allowed).map(({related,conditions,...link})=>{
      const visible=conditions?.filter(c=>columns.includes(c.column)).map(c=>c.operator==='owner'?
        {column:c.column,operator:'eq',value:previewIdentity(record.roleId,record.participant)}:c);
      return {...link,...(related?{related:true}:{}),...(visible?.length?{conditions:visible}:{})};
    })};
}
function loadRows(resolved,plan,input,parentValue){
  const {candidate,record,participants}=resolved;
  const declaration=candidate.queryModule.queries.find(q=>q.id===plan.queryId);
  const result=trialOperation(resolved,{query:true,declaration,state:record.world,input,roleId:record.roleId,number:record.participant});
  if(result.status!=='allowed')return null;
  const visible=plan.scoped?result.rows.filter(row=>row[plan.parent]===parentValue):result.rows;
  if(!plan.scoped){
    const ids=visible.map(r=>r[plan.key]);
    if(ids.some(v=>!(typeof v==='string'&&v.trim() || Number.isSafeInteger(v))) || new Set(ids).size!==ids.length)return null;
    if(plan.hierarchy && ids.some(v=>!Number.isSafeInteger(v) || v<=0))return null;
  }
  // An in-list child belongs to a visible root. A filtered-out parent never
  // leaves an orphan in a discussion's list, search results or grouped counts.
  let grouped=visible;
  if(plan.childActions&&declaration.predicate?.op!=='literal'){
    const roots=new Set(visible.filter(r=>r[plan.parent]==null||r[plan.parent]==='').map(r=>r[plan.key]));
    grouped=visible.filter(r=>r[plan.parent]==null||r[plan.parent]===''||roots.has(r[plan.parent]));
  }
  const rows=grouped.map(r=>Object.fromEntries(plan.columns.map(id=>[id,r[id]])));
  const owners={};
  if(plan.actorColumn && plan.columns.includes(plan.actorColumn))for(const person of participants){
    const id=previewIdentity(person.roleId,person.number);
    if(rows.some(row=>row[plan.actorColumn]===id))owners[id]=person;
  }
  // An older project may already contain manually entered IDs. Continue to
  // show those numbers without asking for another one on every new entry.
  const manual=plan.preserveManualKeys&&rows.some(r=>!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu.test(r[plan.key]));
  return {...plan,rows,owners,...(manual?{autoKey:false}:{})};
}
export function currentDisplay(directory,space,{includeView=false,projectId}={}){
  if(!space?.events?.length)return null;
  const install=space.events.findLast(e=>e.kind==='space_draft_installed');
  const turn=install&&space.id==='space.llm.workspace'&&readRequirementsConversation(directory).turns.find(t=>t.status==='prototype'&&t.result?.draftHash===install.draftHash);
  let current=turn?.result?.meta?.display??null;
  if(includeView&&current?.visualPlan){
    current={...current,trialView:checkedWorkspaceView(directory,turn,projectId),basis:install.draftHash};
  }
  const filters=new Map(),restrictions=[];
  for(const event of space.events.slice(install?space.events.indexOf(install)+1:0)){
    if(event.kind!=='space-evolution-adopted'||!event.candidateId?.startsWith('linked-display-'))continue;
    const {candidateId,expectedWorking,proposalHash}=event;
    let rule;
    try{rule=readEvolutionCandidate(directory,'structural',{candidateId,expectedWorking,proposalHash}).request.rule;}
    catch{continue;}
    if(['transaction','repeat','activity','rules'].includes(rule.kind))continue;
    if(current&&current.queryId!==rule.queryId){filters.clear();current=null;}
    if(rule.kind==='capacity')continue;
    if(rule.kind==='visual'){
      current={...current,queryId:rule.queryId,kind:rule.child?'count':'layout',child:rule.child,bars:false,plot:null,order:null,
        visualPlan:rule.visualPlan,...(includeView?{trialView:rule.trialView}:{})};continue;
    }
    if(rule.kind==='filter')filters.set(rule.roleId,rule);
    else if(rule.kind==='visibility'){filters.delete(rule.roleId);restrictions.push(rule);}
    else current={...current,...rule,...(current?.child&&['layout','design'].includes(rule.kind)?{kind:'count'}:{})};
  }
  if(restrictions.length)current={...current,restrictions};
  if(!filters.size)return current;
  if(!current&&filters.size===1)return [...filters.values()][0];
  return {...current,filters:[...filters.values()]};
}
// Use the exact detail query and role for counts. Only return counts for the
// visible parent keys. Never send all child fields just to annotate a list.
function visibleChildren(resolved,plan,value){
  const child=loadRows(resolved,plan,plan.filter?{[plan.filter]:value}:{},value);
  return child && child.rows.every(row=>row[plan.parent]===value)?child:null;
}
// A cross-table guard is useful only when both projections and the exact
// joined business keys are already visible. Never fetch more rows to infer it.
function linkPrerequisites(candidate,tables){
  const query=table=>candidate.queryModule.queries.find(q=>q.id===table.queryId);
  for(const table of tables){
    const q=query(table),source=q.source.id,field=q.projection?.fields[table.key]?.fieldId;
    if(!field)continue;
    for(const link of table.links){
      const action=candidate.model.actions.find(a=>a.id===link.actionId);
      for(const check of required(action?.guard)){
        if(check.op!=='compare'||!['gt','gte','lt','lte','eq','ne'].includes(check.operator)||check.right?.op!=='literal'||typeof check.right.value!=='number')continue;
        const cell=check.left,filter=cell?.record?.collection,test=filter?.predicate;
        if(cell?.op!=='get'||cell.record.op!=='only'||filter?.op!=='filter'||filter.collection?.op!=='field'||test?.op!=='compare'||test.operator!=='eq')continue;
        const {left,right}=test;
        if(left?.op!=='get'||left.record.op!=='variable'||left.record.name!==filter.as ||
          right?.op!=='get'||right.record.op!=='only'||keyInputs(right.record.collection,source,[field],action)?.[0]!==link.inputId)continue;
        const from=storedColumn(q,right.fieldId);
        if(!from||!table.columns.includes(from))continue;
        const related=one(tables.filter(t=>t!==table&&query(t).source.id===filter.collection.id && storedColumn(query(t),left.fieldId)===t.key));
        if(!related)continue;
        const column=storedColumn(query(related),cell.fieldId);
        if(!column||!related.columns.includes(column))continue;
        (link.dependencies??=[]).push({from,queryId:related.queryId,column,operator:check.operator,value:check.right.value});
      }
    }
  }
}
// Detect action inputs constrained by an existence lookup against a visible table's primary key.
// Used by the desktop UI to offer a stable-ID selector without duplicating data.
export function inputPickers(candidate,tables){
  const pickers={};
  // Auto-generated IDs never have an editor. A link's fixed target still
  // participates in quota and inequality checks for the other controls.
  const bound=new Set(tables.flatMap(t=>t.create.filter(c=>c.auto).map(c=>c.inputId)));
  const bySource=pickerViews(candidate,tables);
  for(const action of candidate.model.actions){
    const inputIds=new Set(action.inputFields.map(f=>f.id));
    for(const node of required(action.guard)){
      if(node?.op!=='some'||node.collection?.op!=='field')continue;
      const target=bySource.get(node.collection.id);
      if(!target)continue;
      const {table,query}=target;
      const keyField=query.projection?.fields?.[table.key]?.fieldId;
      if(!keyField)continue;
      for(const term of required(node.predicate)){
        if(term?.op!=='compare'||term.operator!=='eq')continue;
        const left=term.left,right=term.right;
        const match=(a,b)=>a?.op==='get'&&a.record?.op==='variable'&&a.record.name===node.as&&a.fieldId===keyField&&b?.op==='field'&&inputIds.has(b.id);
        const inp=match(left,right)?right.id:match(right,left)?left.id:null;
        if(inp&&!bound.has(inp)&&!Object.hasOwn(pickers,inp))pickers[inp]=table.queryId;
      }
    }
  }
  return pickers;
}
export function projectLinkedRecords(resolved,queries,directory){
  const {candidate,context,participants,space}=resolved;
  if(context||space.presentation?.recordForm||space.presentation?.activity||space.id==='space.llm.collection')return null;
  // The trial planner already selected scenarios applicable to this assignment.
  const trajectories=resolved.plans?.map(p=>p.trajectory)??space.trajectories;
  const plans=planLinkedRecords(candidate,{trajectories});
  if(!plans.some(p=>p.hierarchy||p.links.length||p.create.some(c=>c.auto)) && !(participants.length&&plans.length) && !(space.id==='space.llm.rules'&&plans.length))return null;
  const tables=[];
  const display=resolved.comparisonDisplay??(directory&&currentDisplay(directory,space));
  for(const plan of plans){
    const visible=visiblePlan(resolved,queries,plan);
    const table=visible && loadRows(resolved,visible,{});
    if(table){
      if(space.id==='space.llm.rules'&&!plan.parent&&!plan.scoped){
        const pending=pendingValues(candidate,plan,table);
        if(pending.length)table.pendingValues=pending;
      }
      table.related=plan.related.map(child=>visiblePlan(resolved,queries,child)).filter(Boolean);
      if(display?.kind==='count'&&display.queryId===table.queryId){
        const child=table.related.find(q=>q.queryId===display.child);
        if(child){
          const entries=table.rows.map(row=>({row,count:visibleChildren(resolved,child,row[table.key])?.rows.length??null}));
          if(display.order&&entries.every(e=>e.count!==null)){
            const sign=display.order==='desc'?-1:1;
            entries.sort((a,b)=>sign*(a.count-b.count));table.ordered=true;
          }
          table.counts=entries.map(e=>e.count);table.rows=entries.map(e=>e.row);
        }
      }
      if(space.id==='space.llm.workspace'&&table.queryId==='query.work.q0')for(const child of table.related){
        const index=Number(child.queryId.split('query.work.q')[1]);
        const rule=projectedCapacity(candidate.model,index);
        if(!rule||rule.limitField&&!table.columns.includes(rule.limitField)||[rule.excludeFlag,rule.sum].some(k=>k&&!child.columns.includes(k)))continue;
        const rows=table.rows.map(row=>{
          const key=row[table.key],detail=visibleChildren(resolved,child,key);
          if(!detail)return null;
          const limit=rule.limit??row[rule.limitField];
          const used=detail.rows.reduce((sum,item)=>sum+(rule.excludeFlag&&item[rule.excludeFlag]?0:rule.sum?item[rule.sum]:1),0);
          return {key,used,limit};
        });
        if(rows.every(Boolean))table.capacity={...rule,child:child.queryId,rows};
      }
      tables.push(table);
    }
  }
  if(tables.length>1)linkPrerequisites(candidate,tables);
  if(space.id==='space.llm.rules'){
    recordColumns(candidate,tables,new Map(participants.map(p=>[previewIdentity(p.roleId,p.number),p])));
  }
  const pickers=space.id==='space.llm.rules'?inputPickers(candidate,tables):{};
  const choices=space.id==='space.llm.rules'?linkedChoices(candidate,tables,pickers,resolved.record.roleId):null;
  return tables.length?{tables,...(Object.keys(pickers).length?{pickers}:{}),...(choices?{choices}:{})}:null;
}
// Resolve child queries on demand. A detail request must name one unique visible
// parent in this trial revision. No row index, client predicate or implicit join.
export function visibleParent(view,{table,key,revision,version}){
  if(String(view.revision)!==revision||view.version!==version)return null;
  const parent=view.linkedRecords?.tables.find(p=>p.queryId===table);
  const selected=parent && one(parent.rows.filter(row=>JSON.stringify(row[parent.key])===key));
  return selected?{parent,selected}:null;
}
export function projectLinkedDetail(resolved,view,selection){
  const {parent,selected}=visibleParent(view,selection)??{};
  if(!selected)
    throw Object.assign(new Error('The selected record changed. Refresh the trial.'),{status:409,code:'TRIAL_STALE'});
  const value=selected[parent.key];
  const related=parent.related.map(plan=>visibleChildren(resolved,plan,value)??{queryId:plan.queryId,unavailable:true});
  return {working:view.working,revision:view.revision,version:view.version,related};
}
