import {peerObservation} from '../../../core/rdl-v2/peer-observation.mjs';
import {trialAudience,probedClause} from '../../../core/rdl-v2/audience-expectation.mjs';
import {exampleChange,validExampleChange} from './trial-rule-delta.mjs';
import {outcomeClaims,expectedOutcomes} from './outcome-claims.mjs';
import {runOutcome} from './outcome-probes.mjs';
import fs from 'node:fs';
import {expectedReviewers,summaryAccessClaim} from './summary-access.mjs';
import path from 'node:path';
import {writeJsonAtomic} from '../../../store.mjs';
import {spaceDir} from '../space-store.mjs';
import {canonicalHash} from '../../identity.mjs';
import {withReplayValidationScope} from '../../replay-validation.mjs';
import {trialOperation,previewIdentity,permitsTrialRole} from './trial-flow.mjs';
import {projectLinkedRecords,projectLinkedDetail,visibleParent} from './linked-records.mjs';
import {deriveClaims,claimBasis,bindClaims,interactionTarget,minimumInput,matchesOwnerAction} from './business-claims.mjs';

const one=items=>items.length===1?items[0]:null;
const cache=new Map();
const same=(a,b)=>canonicalHash(a)===canonicalHash(b);
export function summarizeChecks(ids,checks,subjectKey){
  const rows=ids.map(id=>one(checks.filter(c=>c.caseId===id&&c.subjectKey===subjectKey)));
  if(rows.some(c=>c?.status==='failed'))return 'failed';
  if(checks.length&&checks.every(c=>c.subjectKey!==subjectKey))return 'stale';
  return rows.length&&rows.every(c=>c?.status==='passed')?'passed':'unmeasured';
}
const receiptPath=(dir,key)=>path.join(spaceDir(dir),'business-checks',`${key}.json`);
export function readBusinessChecks(directory,subjectKey,expected){
  if(!directory||!(/^[a-f0-9]{64}$/u.test(subjectKey)))return null;
  try{
    const receipt=JSON.parse(fs.readFileSync(receiptPath(directory,subjectKey),'utf8'));
    if(receipt.subjectKey!==subjectKey||!Array.isArray(receipt.checks)||!receipt.checks.length)return null;
    if(receipt.checks.some(c=>c.subjectKey!==subjectKey||!['passed','failed','unmeasured'].includes(c.status)))return null;
    for(const c of receipt.checks)if(c.status==='passed'&&c.path==='duplicate'){
      if(!c.operationId||!['parent','workspace'].includes(c.scope)||!c.probes||!same(c.probes,
        {first:'allowed',same:'denied',another:c.scope==='workspace'?'denied':'allowed',otherPerson:'allowed'}))return null;
    }
    for(const c of receipt.checks)if(c.status==='passed'&&c.path==='summaryAccess'){
      const requested=expected?.checks.find(e=>e.caseId===c.caseId);
      if(!requested||c.reviewScope!==requested.reviewScope||c.lead!==requested.lead||c.entry!==requested.entry||c.after!==requested.after||c.detail!==requested.detail||c.summary!==requested.summary||c.probes?.groups<2||
        !Number.isInteger(c.probes?.groups)||c.probes?.approval!=='selected-only')return null;
    }
    for(const c of receipt.checks)if(c.status==='passed'&&c.path==='owner'){
      const need=expected?.checks.find(row=>row.caseId===c.caseId)?.removalChildren;
      if(need!==undefined&&(!c.operationId||!c.removal||!same(c.removal,
        {other:'denied',self:'allowed',otherRow:'retained',children:need})))return null;
    }
    for(const row of expected?.checks??[])if(row.condition){
      const result=one(receipt.checks.filter(c=>c.caseId===row.caseId));
      if(!result?.condition||!same(result.condition,row.condition))return null;
      if(result.status==='passed'&&row.path==='sameLabel'){
        const access=one(receipt.checks.filter(c=>c.caseId===row.condition.access&&c.path==='stageAccess'));
        if(access?.status!=='passed'||access.matchingLabel!==true||access.operationId!==result.operationId)return null;
      }
      if(result.status==='passed'&&(!result.bound||!result.operationId||row.uncertain||!result.probes||
        !same(result.probes,expectedOutcomes(row.path,row.condition))))return null;
    }
    if(receipt.exampleChange!==undefined&&!validExampleChange(receipt.exampleChange,receipt.checks))return null;
    if(!Array.isArray(receipt.basis)||!receipt.basis.length)return null;
    if(!Array.isArray(receipt.cases)||receipt.cases.length!==receipt.checks.length||new Set(receipt.cases).size!==receipt.cases.length)return null;
    if(expected&&(!same(expected.publication??null,receipt.publication??null)||!same(expected.cases,receipt.cases)||
        expected.checks.some(row=>!receipt.checks.some(c=>c.caseId===row.caseId&&c.path===row.path&&c.stage===row.stage))))return null;
    if(summarizeChecks(receipt.cases,receipt.checks,subjectKey)!==receipt.status)return null;
    return receipt;
  }catch{return null;}
}
function acting(r,p){
  if(!r.context)return p;
  const choices=r.context.personas.filter(person=>person.roleIds?.length===1&&person.roleIds[0]===p.roleId&&person.actor?.id);
  const chosen=choices[p.number-1];
  if(!chosen||choices.some(other=>other!==chosen&&other.actor.id===chosen.actor.id))return null;
  return {...p,actor:chosen.actor,actorRoles:chosen.roleIds};
}
const at=(roleId,number=1)=>({roleId,number});
const hasPerson=(r,p)=>p.roleId&&r.roles.some(x=>x.id===p.roleId)&&
  (r.context?Boolean(acting(r,p)):p.number===1&&!r.participants.length||r.participants.some(x=>x.roleId===p.roleId&&x.number===p.number));
const issue=(reason,status='unmeasured')=>{throw Object.assign(Error(reason),{reason,status});};
const verify=(ok,reason,status='failed')=>{if(!ok)issue(reason,status);};
const fields=(action,values)=>Object.fromEntries(action.inputFields.map(f=>{
  const key=f.id.split('.').at(-1);
  return [f.id,values[key]??(f.valueType.kind==='integer'?1:'Sample')];
}));

// Execute only server-resolved declarations against a private world. A denial
// that changes the world fails even if the nominal status was expected.
function isolated(resolved,execute){
  let state=structuredClone(resolved.initial);
  function perform(person,declaration,input,query,expected='allowed',calendar){
    if(!hasPerson(resolved,person))issue('participant');
    if(!declaration)issue('operation');
    const before=canonicalHash(state);
    const result=execute(resolved,{query,declaration,state,input,...(calendar?{calendar}:{}),...acting(resolved,person)});
    state=result.state??state;
    if(query||result.status==='denied')verify(canonicalHash(state)===before,'unexpected-write');
    if(!['allowed','denied'].includes(result.status))issue('execution');
    if(expected===null)return result.status;
    verify(result.status===expected,expected==='denied'?'unexpected-permission':'unexpected-denial');
    if(query&&!Array.isArray(result.rows))issue('read');
    if(!query&&expected==='allowed')verify(canonicalHash(state)!==before,'no-change');
    return result.rows;
  }
  return {get state(){return state;},read:(p,q,input={})=>perform(p,q,input,true),
    command:(p,a,input,calendar)=>perform(p,a,input,false,null,calendar),
    write:(p,a,values,status)=>perform(p,a,fields(a,values),false,status)};
}
function routes(r,c){
  const {model,queryModule}=r.candidate;
  const add=model.actions.find(a=>a.id==='action.work.add0');
  const reviewer=one(r.roles.filter(role=>role.name===c.reviewer))?.id;
  const author=one(r.roles.filter(role=>role.name===c.author))?.id;
  const review=one(model.actions.filter(a=>/^action\.work\.set0flag\d+$/u.test(a.id)&&a.allowedRoles.includes(reviewer)&&/通过|批准|审|approve/i.test(a.name)));
  const source=add?.effects[0]?.fieldId;
  const queries=(queryModule?.queries??[]).filter(q=>q.source.id===source);
  const accessible=queries.filter(q=>permitsTrialRole(q,[author]));
  const children=model.actions.filter(a=>/^action\.work\.add[1-9]\d*$/u.test(a.id)&&a.inputFields.some(f=>f.id.endsWith('.parentId')))
    .map(write=>({write,canWrite:permitsTrialRole(write,[author]),reads:(queryModule?.queries??[]).filter(q=>
      q.source.id===write.effects[0]?.fieldId&&permitsTrialRole(q,[author]))}));
  return {add,review,source,children,flag:review?.id.split('set0')[1],author:at(author),peer:at(author,2),reviewer:at(reviewer),
    inbox:queries.find(q=>!q.inputFields.length&&permitsTrialRole(q,[reviewer])),
    lists:accessible.filter(q=>!q.inputFields.length),details:accessible.filter(q=>q.inputFields.length)};
}
// Fix the required routes before executing. Observations cannot shrink this list.
function expectedChecks(r,cases,subjectKey){
  const policy=cases.findLast(c=>['immediate','hiddenBefore'].includes(c.claim.kind))?.claim;
  const exception=cases.findLast(c=>['direct','reviewedPost'].includes(c.claim.kind))?.claim.kind;
  const checks=[];
  const add=(caseId,path,extra={})=>checks.push({caseId,path,subjectKey,...extra,status:'unmeasured',reason:'no-receipt'});
  let publication;
  if(policy){
    const immediate=policy.kind==='immediate',direct=exception==='direct';
    publication={immediate,author:policy.author,reviewer:policy.reviewer,item:policy.item??'',direct,reviewedPost:exception==='reviewedPost'};
    const {lists,details,children}=routes(r,policy);
    add('review','review');
    const stages=immediate?['immediate']:['before','after',...(direct?['direct']:exception?['pending','approved']:[])];
    for(const stage of stages){
      const read=(q,path)=>add(`${stage}.${path}.${q.id}`,path,{stage,queryId:q.id});
      for(const q of lists)read(q,'list');
      for(const q of details)read(q,'detail');
      for(const {reads,write,canWrite} of children){
        for(const q of reads)read(q,'childRead');
        if(canWrite)read(write,'childWrite');
      }
      if(!r.context)for(const q of lists)read(q,details.length?'linkedDetail':'detail');
    }
  }
  for(const {claim:c,bound} of cases)if(!['hiddenBefore','visibleAfter','direct','reviewedPost','immediate'].includes(c.kind))add(c.id,c.kind,{bound,origin:c.origin,
    ...(c.condition?{condition:c.condition,...(c.uncertain?{uncertain:true}:{})}:{}),
    ...(c.kind==='summaryAccess'?{summary:c.summary,detail:c.detail,after:c.after,...(c.reviewScope?{reviewScope:c.reviewScope,lead:c.lead}:{}),...(c.entry?{entry:c.entry}:{})}:{}),
    ...(c.removal?{removalChildren:(r.candidate.queryModule?.queries??[]).filter(q=>q.source.id!=='field.work.rows0').length}:{})});
  return {subjectKey,status:'unmeasured',cases:checks.map(c=>c.caseId),checks,...(publication?{publication}:{})};
}
function rehearsal(r,policy,publication,execute,record){
  const {source,add,review,flag,author,peer,reviewer,inbox,lists,details,children}=routes(r,policy);
  const immediate=policy.kind==='immediate';
  if(!add||!immediate&&!review||!inbox||!lists.length||!author.roleId||!reviewer.roleId||author.roleId===reviewer.roleId)issue('binding');
  if(![author,peer,reviewer].every(p=>hasPerson(r,p)))issue('participant');
  if(!Array.isArray(r.initial[source])||r.initial[source].length)issue('initial');
  const sim=isolated(r,execute),key=id=>({id}),table=()=>sim.state[source];
  const ids=rows=>rows.map(row=>row.id).sort();
  const personId=p=>acting(r,p)?.actor?.id??previewIdentity(p.roleId,p.number);
  const writer=personId(author),teacher=personId(reviewer);
  if(new Set([writer,teacher,personId(peer)]).size!==3)issue('participant');
  if(r.context&&!details.length)issue('detail-binding');
  for(const id of ['C','T','U']){
    const before=structuredClone(table());sim.write(author,add,key(id));
    const row=one(table().filter(row=>row.id===id));
    verify(row&&row.author===writer&&(immediate||row[flag]===false)&&same(table().filter(x=>x.id!==id),before),'create-target');
  }
  if(!immediate)sim.write(peer,review,key('T'),'denied');
  function approve(id){
    const rows=sim.read(reviewer,inbox);
    verify(rows.length===table().length&&same(ids(rows),ids(table()))&&rows.every(row=>row[flag]===table().find(x=>x.id===row.id)?.[flag]),'review-queue');
    const expected=structuredClone(sim.state);expected[source].find(row=>row.id===id)[flag]=true;
    sim.write(reviewer,review,key(id));verify(same(expected,sim.state),'wrong-target');
  }
  function inspect(stage,allowed){
    const check=(q,path,fn)=>{
      const row={caseId:`${stage}.${path}.${q.id}`,path,stage,roleId:peer.roleId,participant:peer.number,queryId:q.id};
      try{fn();record({...row,status:'passed'});}
      catch(e){record({...row,status:e.status==='failed'?'failed':'unmeasured',reason:e.reason??'execution'});}
    };
    for(const q of [...lists,...details]){
      const detail=details.includes(q),path=detail?'detail':'list';
      check(q,path,()=>{
        if(q.businessKey?.columns?.join()!=='id'||q.projection.fields.id?.fieldId!=='id'||q.window?.offsetInputId||q.window?.limitInputId)issue('key');
        if(detail){
          if(q.inputFields.length!==1)issue('input');
          for(const row of table()){
            const result=sim.read(peer,q,{[q.inputFields[0].id]:row.id});
            if(row.id==='C'&&!result.length)issue('control');
            verify(same(ids(result),allowed.includes(row.id)?[row.id]:[]),'detail-visibility');
          }
        }else{
          const result=sim.read(peer,q);
          if(!result.some(row=>row.id==='C'))issue('control');
          verify(same(ids(result),[...allowed].sort()),'list-visibility');
        }
      });
    }
    // Keep child writes in their own fork. One accessible record is needed
    // so that a permanently empty child query cannot pass a denial check.
    for(const {write,reads,canWrite} of children){
      const fork=()=>isolated({...r,initial:sim.state},execute);
      const make=parentId=>({id:'reply-'+parentId,parentId});
      if(canWrite)check(write,'childWrite',()=>{
        const probe=fork();probe.write(peer,write,make('C'));
        const added=probe.state[write.effects[0].fieldId].find(row=>row.id===make('C').id);
        verify(added?.parentId==='C','wrong-parent');
        for(const row of table())if(!allowed.includes(row.id))probe.write(peer,write,make(row.id),'denied');
      });
      for(const q of reads)check(q,'childRead',()=>{
        if(!canWrite||q.inputFields.length!==1||!q.inputFields[0].id.endsWith('.parentId'))issue('child-binding');
        const probe=fork();
        for(const row of table()){
          // For a pending reviewer post, the reviewer may have no response
          // action. U and T are the populated controls, D must remain empty.
          const participant=allowed.includes(row.id)?peer:row.author===teacher?reviewer:author;
          if(permitsTrialRole(write,[participant.roleId])){
            try{probe.write(participant,write,make(row.id));}
            catch(e){if(e.reason==='unexpected-denial')issue('child-sample');throw e;}
          }else if(row.id!=='D'||allowed.includes(row.id))issue('child-sample');
          const result=probe.read(peer,q,{[q.inputFields[0].id]:row.id});
          if(row.id==='C'&&!result.length)issue('control');
          verify(same(ids(result),allowed.includes(row.id)?[make(row.id).id]:[]),'child-visibility');
        }
      });
    }
    // Check the real linked parent projection even with a separate keyed query.
    if(!r.context)for(const q of lists)check(q,details.length?'linkedDetail':'detail',()=>{
      const copy={...r,record:{...r.record,roleId:peer.roleId,participant:peer.number,world:structuredClone(sim.state)}};
      const queries=r.candidate.queryModule.queries.map(x=>({id:x.id,columns:x.resultType.elementType.fields}));
      const view={revision:copy.record.revision,version:copy.record.version,linkedRecords:projectLinkedRecords(copy,queries)};
      const parent=view.linkedRecords?.tables.find(t=>t.queryId===q.id);
      if(!parent||!parent.rows.some(row=>row[parent.key]==='C'))issue('control');
      for(const row of table()){
        const selection={table:q.id,key:JSON.stringify(row.id),revision:String(view.revision),version:view.version};
        const visible=visibleParent(view,selection);
        verify(!!visible===allowed.includes(row.id),'detail-visibility');
        if(!visible)continue;
        const detail=projectLinkedDetail(copy,view,selection);
        if(detail.related.some(item=>item.unavailable))issue('related');
      }
    });
  }
  if(immediate){
    // An approved control distinguishes an inaccessible query from an
    // implementation which incorrectly hides only the pending entries.
    if(policy.reviewAction){if(!review)issue('binding');sim.write(peer,review,key('T'),'denied');approve('C');}
    inspect('immediate',['C','T','U']);return;
  }
  approve('C');inspect('before',['C']);approve('T');inspect('after',['C','T']);
  if(publication.direct||publication.reviewedPost){
    const before=structuredClone(table());sim.write(reviewer,add,key('D'));
    const row=one(table().filter(row=>row.id==='D'));
    verify(row?.author===teacher&&row[flag]===publication.direct&&same(before,table().filter(x=>x.id!=='D')),'direct');
    sim.write(author,add,key('N'));verify(table().find(x=>x.id==='N')?.[flag]===false,'author-exception');
    if(publication.direct)inspect('direct',['C','T','D']);
    else{inspect('pending',['C','T']);approve('D');inspect('approved',['C','T','D']);}
  }
}
// Give each assertion its own clean state. A successful ordinary action is a
// positive control for every negative case, including duplicate submissions.
// Use equal public values in different groups, including two separate rows
// from the same group. Verify the ordinary query, never the backing state.
function rehearseSummary(r,c,sim,evidence){
  const {model,queryModule}=r.candidate;
  const submit=one(model.actions.filter(a=>a.id==='action.work.add0'));
  const approve=one(model.actions.filter(a=>a.id==='action.work.set0flag1'));
  const list=one(queryModule?.queries??[]),reviewers=expectedReviewers(model,c),groups=submit?.allowedRoles??[];
  if(!list||!reviewers||groups.length<2||c.after==='unknown')issue('binding');
  const field=submit.inputFields.find(f=>f.id==='add0.f1');
  const lines=submit.inputFields.some(f=>f.id==='add0.f2'&&f.valueType.kind==='list');
  verify(c.reviewScope!=='unknown'&&(c.entry==='sum')===lines&&(!lines||!field),'summary-binding');
  const value=lines||field?.valueType.kind==='integer'?947:'Summary';
  const examples=[...groups,groups[0]].map((role,i)=>{
    const amount=i===groups.length?21:17;
    return {role,id:'probe'+i,f1:lines?930+amount:value,f2:lines?[{name:'A'+i,amount:930},{name:'B'+i,amount}]:'Line '+i};
  });
  for(const {role,...row} of examples)sim.write(at(role),submit,row);
  const first={id:examples[0].id};
  const approved=new Set();
  function inspect(){
    for(const viewer of [...groups,...new Set(reviewers.values())]){
      const rows=sim.read(at(viewer),list);
      verify(rows.length===examples.length,'summary-count');
      for(const example of examples){
        const row=one(rows.filter(x=>x.id===example.id));
        const selected=approved.has(example.id);
        const complete=viewer===reviewers.get(example.role)||viewer===example.role||selected&&c.after==='shared';
        const group=r.roles.find(role=>role.id===example.role)?.name;
        verify(row?.f1===example.f1&&same(row.f2,complete?example.f2:lines?[]:'')&&row.group===(complete?group:'')&&row.flag1===(complete&&selected),'summary-visibility');
      }
    }
  }
  inspect();
  for(const role of groups)sim.write(at(role),approve,first,'denied');
  const {role,...sample}=examples[0];
  for(const reviewer of new Set(reviewers.values()))sim.write(at(reviewer),submit,{...sample,id:'not-a-submitter'},'denied');
  for(const [i,group] of groups.entries()){
    const owner=reviewers.get(group),key={id:examples[i].id};
    if(c.reviewScope==='group')for(const other of reviewers.values())if(other!==owner)sim.write(at(other),approve,key,'denied');
    sim.write(at(owner),approve,key);approved.add(key.id);inspect();
    if(c.reviewScope!=='group')break;
  }
  evidence.probes={groups:groups.length,approval:'selected-only'};
}
function rehearseGuard(r,claim,execute,rowEvidence){
  if(r.context)issue('persona');
  const {model}=r.candidate,sim=isolated(r,execute);
  if(claim.kind==='summaryAccess')return rehearseSummary(r,claim,sim,rowEvidence);
  if(claim.kind==='minimum'){
    const target=minimumInput(model);
    if(!target||!target.action.allowedRoles.length)issue('binding');
    const {action,field}=target,person=at(action.allowedRoles[0]);
    const key=field.id.split('.').at(-1);
    sim.write(person,action,{[key]:claim.limit-1},'denied');
    for(const amount of [claim.limit,claim.limit+1])sim.write(person,action,{[key]:amount});
    verify(same(sim.state[action.effects[0].fieldId].map(row=>row[key]),[claim.limit,claim.limit+1]),'amount');return;
  }
  if(claim.kind==='uniqueNumber'){
    const add=one(model.actions.filter(a=>['action.collection.add','action.work.add0'].includes(a.id)));
    const edit=model.actions.find(a=>a.id==='action.collection.edit');
    const number=one(add?.inputFields.filter(f=>/(?:编号|单号|编码|\b(?:number|code))$/iu.test(f.name))??[]);
    if(!number||!add.allowedRoles.length)issue('binding');
    const person=at(add.allowedRoles[0]),key=number.id.split('.').at(-1);
    const code=n=>number.valueType.kind==='integer'?n:`00${n}`;
    sim.write(person,add,{id:'A',[key]:code(1)});
    sim.write(person,add,{id:'B',[key]:code(1)},'denied');
    sim.write(person,add,{id:'B',[key]:code(2)});
    if(edit){
      const field=edit.inputFields.find(f=>f.id!==`edit.${key}`&&f.id!=='edit.rowId');
      if(field)sim.write(person,edit,{rowId:1,[key]:code(1),[field.id.slice(5)]:field.valueType.kind==='integer'?2:'Changed'});
      sim.write(person,edit,{rowId:1,[key]:code(2)},'denied');
    }
    verify(same(sim.state[add.effects[0].fieldId].map(row=>row[key]),[code(1),code(2)]),'number');return;
  }
  if(!['self','duplicate','owner'].includes(claim.kind))issue('binding');
  const add=model.actions.find(a=>a.id==='action.work.add0');
  const act=claim.kind==='owner'?one(model.actions.filter(a=>/^action\.work\.set0flag\d+$/u.test(a.id)&&matchesOwnerAction(claim,a))):interactionTarget(model,claim);
  if(!act)issue('missing-action');
  if(!add||claim.kind==='owner'&&!matchesOwnerAction(claim,act))issue('binding');
  rowEvidence.operationId=act.id;
  const common=add.allowedRoles.filter(id=>act.allowedRoles.includes(id));
  const sameRole=claim.removal?common[0]:one(common);
  const writer=sameRole??one(add.allowedRoles),role=sameRole??one(act.allowedRoles);
  if(!writer||!role||(!sameRole&&claim.kind!=='duplicate'))issue('binding');
  const author=at(writer),other=at(role,sameRole?2:1);
  sim.write(author,add,{id:'A'});
  if(claim.kind==='owner'&&claim.removal){
    const {queries}=r.candidate.queryModule,source='field.work.rows0';
    const list=one(queries.filter(q=>q.source?.id===source&&!q.inputFields.length));if(!list)issue('binding');
    const ids=(person)=>sim.read(person,list).map(row=>row.id).sort();
    // Use two equal labels. Approve both when necessary, so a pending-only
    // filter cannot pass an assertion about removing a published record.
    sim.write(author,add,{id:'B'});
    const allWriters=add.allowedRoles;
    verify(same([...act.allowedRoles].sort(),[...allWriters].sort()),'writer-coverage');
    const removeKey=act.id.split('set0')[1];
    // Another role may also publish directly. Prove both directions, even
    // when that role could otherwise review the original author's posts.
    for(const roleId of allWriters.filter(id=>id!==writer)){
      const second=at(roleId),side=isolated({...r,initial:sim.state},execute);
      side.write(second,add,{id:'C'});side.write(second,act,{id:'A'},'denied');side.write(author,act,{id:'C'},'denied');
      side.write(second,act,{id:'C'});verify(!side.read(second,list).some(row=>row.id==='C')&&side.state[source].find(row=>row.id==='C')?.[removeKey]===true,'other-writer');
    }
    if(!ids(other).includes('A')){
      const review=one(model.actions.filter(a=>/^action\.work\.set0flag\d+$/u.test(a.id)&&/审核|批准|approve/i.test(a.name)));
      if(!review)issue('binding');
      const pending=isolated({...r,initial:sim.state},execute),reviewer=at(review.allowedRoles[0]);
      pending.write(reviewer,act,{id:'A'},'denied');pending.write(author,act,{id:'A'});
      verify(same(pending.read(reviewer,list).map(row=>row.id),['B']),'pending-visible');
      pending.write(reviewer,review,{id:'A'},'denied');
      for(const id of ['A','B'])sim.write(at(review.allowedRoles[0]),review,{id});
    }
    verify(same(ids(other),['A','B'])&&same(ids(author),['A','B']),'control');
    const related=[];
    for(const child of queries.filter(q=>q.source.id!==source)){
      const write=one(model.actions.filter(a=>a.effects[0]?.fieldId===child.source.id&&a.inputFields.some(f=>f.id.endsWith('.parentId'))));
      if(!write||child.inputFields.length!==1)issue('child-binding');
      const who=permitsTrialRole(write,[other.roleId])?other:at(write.allowedRoles[0]);
      const read=()=>sim.read(who,child,{[child.inputFields[0].id]:'A'});
      // A per-user limit could also reject the second response. Branch
      // before the first response and change only the parent deletion.
      const blank=isolated({...r,initial:sim.state},execute);
      blank.write(author,act,{id:'A'});blank.write(who,write,{id:'detail',parentId:'A'},'denied');
      sim.write(who,write,{id:'detail',parentId:'A'});verify(read().length===1,'control');
      related.push({who,write,read,rows:structuredClone(sim.state[child.source.id]),store:child.source.id});
    }
    const prior=structuredClone(sim.state[source]);
    sim.write(other,act,{id:'A'},'denied');sim.write(author,act,{id:'A'});
    const key=act.id.split('set0')[1];prior.find(row=>row.id==='A')[key]=true;
    verify(same(sim.state[source],prior),'wrong-target');
    verify([author,other].every(person=>same(ids(person),['B'])),'removed-visible');
    sim.write(author,act,{id:'A'},'denied');
    for(const {who,write,read,rows,store} of related){
      verify(same(sim.state[store],rows)&&read().length===0,'child-visibility');
      sim.write(who,write,{id:'late',parentId:'A'},'denied');
    }
    rowEvidence.removal={other:'denied',self:'allowed',otherRow:'retained',children:related.length};return;
  }
  if(claim.kind==='owner'){
    sim.write(other,act,{id:'A'},'denied');sim.write(author,act,{id:'A'});
    verify(sim.state['field.work.rows0'].find(row=>row.id==='A')?.[act.id.split('set0')[1]]===true,'wrong-target');return;
  }
  const store=act.effects[0].fieldId;
  if(claim.kind==='self')sim.write(author,act,{id:'B',parentId:'A'},'denied');
  if(claim.kind==='duplicate')sim.write(author,add,{id:'B'});
  sim.write(other,act,{id:'C',parentId:'A'});
  const first=one(sim.state[store]);
  verify(first?.id==='C'&&first.parentId==='A'&&first.author===previewIdentity(role,other.number),'wrong-target');
  if(claim.kind!=='duplicate')return;
  const third=at(role,other.number+1);
  const probes=rowEvidence.probes={first:'allowed'};
  rowEvidence.scope=claim.scope;
  // Branch from the same successful insertion. One variable changes on each
  // branch. Check the exact new row, first vote and denial without mutation.
  for(const [key,person,parentId,expected] of [
    ['same',other,'A','denied'],['another',other,'B',claim.scope==='workspace'?'denied':'allowed'],['otherPerson',third,'A','allowed']]){
    const fork=isolated({...r,initial:sim.state},execute);
    try{fork.write(person,act,{id:'D',parentId},expected);probes[key]=expected;}
    catch(e){
      if(!['unexpected-permission','unexpected-denial'].includes(e.reason))throw e;
      probes[key]=e.reason==='unexpected-denial'?'denied':'allowed';
      issue(key==='another'?'scope':key==='otherPerson'?'other-person':'repeat','failed');
    }
    if(expected==='allowed'){
      const rows=fork.state[store],second=one(rows.filter(r=>r.id==='D'));
      verify(rows.length===2&&same(rows.find(r=>r.id==='C'),first)&&second?.parentId===parentId&&
        second.author===previewIdentity(role,person.number),'wrong-target');
    }
  }
}
export function planBusinessChecks({claims,bindings}){
  return claims.filter(c=>c.decision==='specified').map(c=>({claim:c,bound:bindings.find(b=>b.id===c.id)?.bound??false}));
}
export function runBusinessChecks({resolved:r,cases,subjectKey,execute=trialOperation}){
  const expected=expectedChecks(r,cases,subjectKey);
  const checks=[],record=row=>checks.push({...row,subjectKey});
  const policy=cases.findLast(c=>['immediate','hiddenBefore'].includes(c.claim.kind))?.claim;
  if(policy){
    try{
      rehearsal(r,policy,expected.publication,execute,record);
      record({caseId:'review',path:'review',status:'passed'});
    }catch(e){record({caseId:'review',path:'review',status:e.status==='failed'?'failed':'unmeasured',reason:e.reason??'execution'});}
  }
  for(const {claim:c,bound} of cases){
    if(['hiddenBefore','visibleAfter','direct','reviewedPost','immediate'].includes(c.kind))continue;
    const row={caseId:c.id,path:c.kind,bound,origin:c.origin,...(c.kind==='summaryAccess'?{summary:c.summary,detail:c.detail,after:c.after,...(c.reviewScope?{reviewScope:c.reviewScope,lead:c.lead}:{}),...(c.entry?{entry:c.entry}:{})}:{}),...(c.description?{description:c.description}:{})};
    try{
      if(c.kind==='sameLabel'){
        // Reuse actual observations, not a second rehearsal or an assumed title.
        row.condition=c.condition;
        const access=one(checks.filter(x=>x.caseId===c.condition.access&&x.path==='stageAccess'));
        if(c.uncertain||access?.status!=='passed')issue('handoff-unchecked');
        if(!access.matchingLabel)issue('no-label');
        record({...row,bound:true,operationId:access.operationId,probes:{label:'same',control:'unchanged'},status:'passed'});
        continue;
      }
      if(c.condition){
        runOutcome(r,c,resolved=>isolated(resolved,execute),row);
        record({...row,status:'passed'});continue;
      }
      rehearseGuard(r,c,execute,row);
      record({...row,status:bound?'passed':'unmeasured',...(!bound?{reason:'binding'}:{})});
    }catch(e){record({...row,status:e.status==='failed'?'failed':'unmeasured',reason:e.reason??'execution'});}
  }
  const observed=expected.checks.map(row=>one(checks.filter(c=>c.caseId===row.caseId))??{...row,reason:'not-completed'});
  const change=exampleChange(r,cases,execute);
  return {...expected,status:summarizeChecks(expected.cases,observed,subjectKey),checks:observed,
    ...(change&&validExampleChange(change,observed)?{exampleChange:change}:{})};
}
// Only the installation / preview / adoption paths persist evidence. The HTTP
// read path never creates a new trial, runs a model or writes a receipt.
export function checkBusinessRules(r,execute=trialOperation,{directory,save=false,readOnly=false}={}){
  const claims=deriveClaims({messages:r.space.sources}).filter(c=>!c.removal||r.space.id==='space.llm.workspace');
  let outcomes=r.space.id==='space.llm.rules'?outcomeClaims(r.space.sources,claims):[];
  const audience=r.ir&&trialAudience(r.space);
  if(audience&&outcomes.some(c=>c.kind==='unverifiedClause')){
    const receipt=peerObservation(r,r.candidate.queryModule?.queries??[]);
    const operation=receipt?.status==='passed'&&r.candidate.model.actions.find(a=>a.id===receipt.operation);
    if(operation)outcomes=outcomes.filter(c=>c.kind!=='unverifiedClause'||!probedClause(c.quote,audience,operation.name));
  }
  const access=summaryAccessClaim(r.space);if(access)claims.push(access);
  claims.push(...outcomes);
  if(!claims.some(c=>c.decision==='specified'))return null;
  const subjectKey=canonicalHash([claims.some(c=>c.removal)?'business-checks/removal-2':'business-checks/4',r.space.revision,r.record.version,r.specIdentity?.implementationHash??null,
    r.candidate.model,r.candidate.queryModule??null,r.participants,r.context?.hash??r.context??null,claims,r.initial,...(outcomes.length?[r.space.presentation?.queryLabels??null,r.outcomeBaseline?.key??null]:[])]);
  const local=canonicalHash([directory??null,subjectKey]);
  const bindings=bindClaims({claims,candidate:r.candidate});
  if(access)bindings.find(b=>b.id===access.id).bound=access.after!=='unknown';
  const cases=planBusinessChecks({claims,bindings});
  const expected=expectedChecks(r,cases,subjectKey);
  if(execute===trialOperation&&directory){
    const prior=readBusinessChecks(directory,subjectKey,expected);
    if(prior&&same(prior.basis,claimBasis(claims)))return prior;
  }
  if(readOnly)return expected;
  let result=execute===trialOperation?structuredClone(cache.get(local)):null;
  if(!result){
    const clock=performance.now();
    result=withReplayValidationScope(()=>runBusinessChecks({resolved:r,cases,subjectKey,execute}));
    result.elapsedMs=Math.round(performance.now()-clock);
    result.basis=claimBasis(claims);
    if(execute===trialOperation){if(cache.size>=64)cache.delete(cache.keys().next().value);cache.set(local,structuredClone(result));}
  }
  if(save&&directory&&execute===trialOperation)writeJsonAtomic(receiptPath(directory,subjectKey),result);
  return result;
}
import {checkStatedAmounts} from '../../../core/worksheet-execution.mjs';
export {checkAmountExample} from '../../../core/worksheet-execution.mjs';
// Re-evaluate with the current definition. A change supersedes prior examples
// unless the latest user message explicitly repeats their expected outcome.
export function currentAmountChecks(space){
  const plan=space?.presentation?.surface;
  if(plan?.kind!=='worksheet')return [];
  const latest=space.sources?.findLast(s=>['user_stated','user_answer','feedback'].includes(s.kind));
  return latest?checkStatedAmounts(plan,latest.text,latest.id):[];
}
