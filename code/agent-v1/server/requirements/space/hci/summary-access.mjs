// A grant must name the restricted field and actually allow reading it.
// Keep “cannot edit” separate from “cannot see”. Only complete card
// answers are recognized outside the explicit after-approval clause.
export function summaryDecision(text,summary,detail){
  const clean=s=>s.trim().toLowerCase();
  const main=clean(summary),extra=clean(detail),source=clean(text);
  const choices=new Map([[`仍然只能看${main}`,'private'],[`可以看${main}和${extra}`,'shared'],
    [`still only the ${main}`,'private'],[`both the ${main} and ${extra}`,'shared']]);
  const selected=source.split('\n').map(s=>choices.get(s.trim())).filter(Boolean);
  if(selected.length===1)return selected[0];
  const clauses=[...source.matchAll(/(?:审批|审核|批准|核准|稽核)(?:通过)?(?:之|以)?后|after approval/giu)];
  if(clauses.length!==1)return null;
  const {index,0:word}=clauses[0];
  const clause=source.slice(index+word.length).split(/[。！？;；.?!\n]/u)[0].replace(/^[，,\s]+/u,'');
  if(/(?:待定|再定|另外|视情况|待确认|maybe|undecided|depends)/iu.test(clause))return null;
  const limited=/(?:只|仅)(?:能|可|允许)?(?:看|查看|看到)|保密|不对.{0,15}公开|不公开|不(?:能|得|可|允许)(?:再|去)?(?:看|读|查)|看不到|不显示|不共享|不开放|隐藏|仅(?:限)?本|\b(?:only|hidden|private|confidential|cannot see|not visible|no access|do not share|never show)\b/iu.test(clause);
  if(limited)return clause.includes(main)||clause.includes(extra)||/仅(?:限)?本/iu.test(clause)?'private':null;
  if(!clause.includes(extra)||/(?:不(?!能修改)|无权|禁止|不得|拒绝|仅|除|never|not |without|denied|can't)/iu.test(clause))return null;
  const before=clause.slice(0,clause.indexOf(extra)),after=clause.slice(clause.indexOf(extra)+extra.length);
  const allow=/(?:可(?:以)?|能|允许)(?:同时|再|一起)?(?:查看|看|见|读)|开放|公开|共享|\b(?:can|may) (?:also )?(?:view|see|read)|\bshare\b/iu.test(before)||
    /^(?:也|对.{1,10})?(?:公开|开放|可见|共享)|^ (?:is|are) (?:shared|visible|public)/iu.test(after);
  return allow?'shared':null;
}

// The answered card and an explicit own-group rule name the responsible
// role. Recover this independently of the query or the command permissions.
export function requestedLead(text){
  const chinese=/(?:各|每个|每)[\p{Script=Han}]{1,8}?(?:的)?(负责人|主管|经理|店长|组长|主任)(?:分别|各自|只|仅|只能|仅能|只可|仅可)?(?:审批|审核|稽核|审)(?:各自|自己|本|所在)/u.exec(text);
  if(chinese)return chinese[1];
  const english=/\beach (?:team |group |department )?(lead|manager|supervisor) (?:only (?:approves|reviews)|(?:approves|reviews) only) (?:their|its) own (?:group|team|department)\b/iu.exec(text);
  return english?.[1]?.toLowerCase()??null;
}
// Never infer a common reviewer from an unrecognized restricted assignment.
export function restrictedAssignment(text){
  return /(?:审批|审核|稽核|审)(?:自己|各自|本|所属|所在)|(?:各自|分别)(?:审批|审核|稽核)|(?:只|仅)(?:能|可)?(?:审批|审核|稽核)|\b(?:their own|its own|each (?:team |group |department )?(?:lead|manager|supervisor)|per[- ](?:team|group|department))\b/iu.test(text);
}
export function leadName(group,lead){return group+(/\p{Script=Han}/u.test(lead)?'':' ')+lead;}
export function expectedReviewers(model,access){
  const approvers=model.actions.find(a=>a.id==='action.work.set0flag1')?.allowedRoles??[];
  const submitters=model.actions.find(a=>a.id==='action.work.add0')?.allowedRoles??[];
  if(submitters.length<2||!approvers.length||approvers.some(id=>submitters.includes(id)))return null;
  if(access.reviewScope==='unknown')return null;
  if(access.reviewScope!=='group')return approvers.length===1?new Map(submitters.map(id=>[id,approvers[0]])):null;
  if(approvers.length!==submitters.length||!access.lead)return null;
  const result=new Map();
  for(const group of model.roles.filter(r=>submitters.includes(r.id))){
    const name=leadName(group.name,access.lead);
    const matches=model.roles.filter(r=>r.name.toLowerCase()===name.toLowerCase()&&approvers.includes(r.id));
    if(matches.length!==1)return null;
    result.set(group.id,matches[0].id);
  }
  return result.size===submitters.length&&new Set(result.values()).size===result.size?result:null;
}

// Recover the requested outcome from the source, independently of which
// visibility expression was installed. A projection cannot verify itself.
export function summaryAccessClaim(space){
  const model=space?.base?.model;
  if(space?.id!=='space.llm.workspace')return null;
  const add=model?.actions?.find(a=>a.id==='action.work.add0');
  const columns=add?.effects?.[0]?.value?.right?.items?.[0]?.fields;
  if(!columns?.group||!columns.f1||!columns.f2)return null;
  const field=id=>add.inputFields.find(f=>f.id==='add0.'+id)?.name;
  const summary=field('f1')??model.presentation?.queryLabels?.['query.work.q0']?.f1??space.presentation?.queryLabels?.['query.work.q0']?.f1,detail=field('f2');
  if(!summary||!detail)return null;
  const sources=space.sources.filter(s=>['user_stated','user_answer','user_confirmed'].includes(s.kind));
  const source=sources.find(s=>s.text?.trim());
  if(!source)return null;
  const requested=sources.map(s=>s.text).join('\n').toLowerCase();
  const after=summaryDecision(requested,summary,detail)??'unknown';
  const lead=requestedLead(requested);
  const reviewScope=lead?'group':restrictedAssignment(requested)?'unknown':null;
  const sum=/自动(?:加总|求和|汇总|计算)|sum of|add up|automatically/iu.test(requested);
  return {...(reviewScope?{reviewScope,lead}:{}),...(sum?{entry:'sum'}:{}),kind:'summaryAccess',id:'summaryAccess',origin:'user_stated',sourceId:source.id,start:0,end:source.text.length,
    decision:'specified',summary,detail,after};
}
