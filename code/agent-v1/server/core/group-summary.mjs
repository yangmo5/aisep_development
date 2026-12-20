import {leadName,requestedLead,restrictedAssignment,summaryDecision} from '../requirements/space/hci/summary-access.mjs';
import {designedQuestions} from './question-group.mjs';
import {compileWorkspace} from './workspace-draft.mjs';
import {col,compare,ground,int,input,label,match,read,str,when,requireShape as check} from './process-kit.mjs';

// An organization is relative to the current row. It cannot be represented
// by one fixed submitter and one fixed outsider role.
export const summaryGuide=`For a shared list submitted by groups where other groups may see a summary field but NOT the detail before approval, return {"sharedSummary":{"record":"record noun","group":"singular group noun","summary":"always visible field","detail":"restricted field","kind":"amount"}}. Use only when this accounts for the entire request. Thresholds, exceptions, additional reviewers, attachments and extra steps require full analysis. Never drop them. Use exact short nouns from the input, kind text for prose, amount for currency or decimal amounts with up to two decimal places, integer only for whole counts or when explicitly whole. Include optional keys only if EXPLICIT: groups (array of 2-6 specific names, at most 4 with group reviewers, not generic roles), reviewer (a common approving role, or the exact short title like 负责人 or lead when EACH group’s lead only approves their own records), reviewScope ("group" only for that explicit own-group rule, omit for a common reviewer), after ("private" if other groups still see only summary after approval or "shared" if they then see detail), entry (for numeric summary only, "manual" for a typed value, "sum" for adding lines). Omit all unresolved keys even when the user only describes before approval. The app asks about these. Never guess a decision. Extra rules require full analysis.`;

function checkSummary(text,s){
  // This projection expresses one approval and one audience change only.
  check(!/(?:超过|大于|小于|至少|最多|不满|不低于|不超过|例外|除外|除了|始终|复审|二审|会签|多级|附件|上传|备份|自动通知|审批链|撤销|驳回|[<>≤≥]|\b(?:unless|except|additional|second approval|re-?review|threshold|exceeds?|at least|attachments?|uploads?|backups?|multi-?level|always|rejection)\b)/iu.test(text));
  check(s&&typeof s==='object'&&Object.keys(s).every(k=>['record','group','summary','detail','kind','groups','reviewer','reviewScope','after','entry'].includes(k)));
  check([s.record,s.group,s.summary,s.detail].every(value=>value===label(value)&&ground(text,value)));
  check(s.summary!==s.detail&&['amount','integer','text'].includes(s.kind));
  if(s.groups!==undefined)check(Array.isArray(s.groups)&&s.groups.length>=2&&s.groups.length<=6&&
    new Set(s.groups).size===s.groups.length&&s.groups.every(value=>value===label(value)&&ground(text,value)));
  if(s.reviewer!==undefined)check(s.reviewer===label(s.reviewer)&&ground(text,s.reviewer)&&!s.groups?.includes(s.reviewer));
  if(s.reviewScope!==undefined)check(s.reviewScope==='group'&&s.reviewer&&(!s.groups||s.groups.length<=4));
  if(s.after!==undefined)check(['private','shared'].includes(s.after));
  if(s.entry!==undefined)check(s.kind!=='text'&&['manual','sum'].includes(s.entry));
}

export function summaryQuestions(text,s){
  checkSummary(text,s);
  const {group,record,detail,summary}=s,zh=/\p{Script=Han}/u.test(text),questions=[];
  const ask=(text,...options)=>questions.push({text,options});
  if(!s.after||s.after!==summaryDecision(text,summary,detail))zh?ask(`${record}审批通过后，其他${group}能看到什么？`,`仍然只能看${summary}`,`可以看${summary}和${detail}`)
    :ask(`What can other groups see on a ${record} after approval?`,`Still only the ${summary}`,`Both the ${summary} and ${detail}`);
  if(!s.reviewer)zh?ask(`谁负责审批${record}，并查看相应${detail}？`,'由统一审批人负责',`各${group}负责人只审批本${group}的${record}`)
    :ask(`Who approves each ${record} and can see its ${detail}?`,'One common approver','Each lead approves only their own group’s records');
  if(!s.groups)zh?ask(`先用哪些${group}来试？也可以直接填实际名称。`,`甲${group}、乙${group}`,`甲${group}、乙${group}、丙${group}`)
    :ask(`Which groups should we start with? You can also enter actual names.`,`${group} A, ${group} B`,`${group} A, ${group} B, ${group} C`);
  if(s.kind!=='text'&&!s.entry)zh?ask(`${summary}怎么记录？`,s.kind==='amount'?`手填${summary}，可带两位小数，另附${detail}说明`:`手填整数${summary}，另附一段${detail}说明`,`逐项填写${detail}，自动加总`)
    :ask(`How should the ${summary} be recorded?`,s.kind==='amount'?`Enter the ${summary} to two decimals and write the ${detail}`:`Enter a whole number and write the ${detail} separately`,'Add up the line items automatically');
  return questions.length?designedQuestions('summary',questions):null;
}

// Compare the actual answers to their original questions. In particular an
// approval transition must never grant more readers than the selected option.
function confirmChoices(text,s,reply){
  checkSummary(text,s);
  const lead=requestedLead(text);
  check(!/(?:分管|双人|复核|two approvers|separate approver)/iu.test(text));
  if(lead)check(s.reviewScope==='group'&&s.reviewer.toLowerCase()===lead&&!/(?:统一审批人|统一审核人|common approver)/iu.test(text));
  else check(!s.reviewScope&&!restrictedAssignment(text)&&!/(?:各.{1,8}负责人|分别审批|各自审批|各自审核|本.{1,8}负责人|each lead)/iu.test(text));
  if(s.kind!=='text'){
    // This shortcut can only represent nonnegative whole numbers or hundredths.
    // Keep finer units, signed adjustments and explicit rounding for full analysis.
    check(!/(?:负数|负值|冲减|抵扣|扣减|四舍五入|\d+\.\d{3,}|\b(?:signed|negative|rounding|round to)\b)/iu.test(text));
    for(const match of text.matchAll(/([\d一二两三四五六七八九十]+)\s*位小数|([\d]+|one|two|three|four|five|six)\s+decimal places?/giu))
      check(['2','二','两','two'].includes((match[1]??match[2]).toLowerCase()));
    if(s.kind==='integer')check(!/小数|decimal|\d+\.\d+/iu.test(text));
    else check(!/整数|whole number|\binteger\b/iu.test(text));
  }
  if(s.entry!=='sum')check(!/(?:自动(?:加总|求和|汇总|计算)|按明细|逐项|automatically|sum of)/iu.test(text));
  check(s.after&&s.reviewer&&s.groups&&(s.kind==='text'||s.entry));
  const source=reply?.original??text;
  const {record,group,summary,detail,kind}=s;
  check([record,group,summary,detail].every(v=>ground(source,v)));
  const asked=reply?.asked?.split('\n')??[],answers=reply?.answer?.split('\n')??[];
  check(asked.length===answers.length&&(!reply||reply.kind==='summary'));
  const all=summaryQuestions(source,{record,group,summary,detail,kind});
  const keys=['after','reviewer','groups','entry'];
  const seen=new Set();
  for(const [i,q] of asked.entries()){
    const index=all.findIndex(item=>item.text===q);check(index>=0&&!seen.has(index));seen.add(index);
    const response=answers[i],option=all[index].options.findIndex(o=>o.text===response);
    switch(keys[index]){
      case 'after':check(option>=0&&s.after===['private','shared'][option]);break;
      case 'reviewer':
        if(lead)check(option===1||requestedLead(response)===lead);
        else check(option===0?['统一审批人','common approver','one common approver'].includes(s.reviewer.toLowerCase()):response.trim()===s.reviewer);
        break;
      case 'groups':check(response.split(/[、,，]/u).map(v=>v.trim()).join('\n')===s.groups.join('\n'));break;
      case 'entry':check(option>=0&&s.entry===['manual','sum'][option]);break;
    }
  }
  if(!seen.has(0))check(s.after===summaryDecision(source,summary,detail));
  if(!seen.has(1))check(ground(source,s.reviewer));
  if(!seen.has(2))check(s.groups.every(g=>ground(source,g)));
  if(!seen.has(3)&&s.entry==='sum')check(/自动(?:加总|求和|汇总|计算)|sum of|add up|automatically/iu.test(source));
  if(!seen.has(3)&&s.entry==='manual')check(source.split(/[，,。.!?！？;；\n]/u).some(part=>
    /手填|手动|手工|manually|manual entry/iu.test(part)&&ground(part,s.summary)));
}

export function compileSummary(text,s,reply){
  confirmChoices(text,s,reply);
  const zh=/\p{Script=Han}/u.test(text),local=s.reviewScope==='group';
  const reviewers=local?s.groups.map(g=>leadName(g,s.reviewer)):[s.reviewer];
  const roles=[...s.groups,...reviewers];
  check(new Set(roles.map(r=>r.toLowerCase())).size===roles.length);
  const plan={title:s.record,summary:local?(zh?`提交${s.record}，由本${s.group}${s.reviewer}审批。`:`Submit a ${s.record} to your own group's ${s.reviewer}.`):zh?`提交${s.record}，由${s.reviewer}审批。`:`Submit a ${s.record} for approval by ${s.reviewer}.`,roles,
    records:[{name:s.record,fields:[{label:s.summary,kind:s.kind==='amount'?'integer':s.kind,required:true},{label:s.detail,kind:'text',required:true}],read:roles,
      add:{label:zh?'提交'+s.record:'Submit '+s.record,roles:s.groups},
      flags:[{label:zh?'已通过':'Approved',set:zh?'审批通过':'Approve',roles:reviewers}]}]};
  const built=compileWorkspace(text,plan),{draft}=built;
  const [add,approve]=draft.actions,[query]=draft.queries;
  const store=draft.entities[0].fields[0];
  store.element.fields.push(col('group',s.group));
  if(s.kind!=='text')amountColumns(draft,add,store,s,zh);
  if(s.entry==='sum')Object.assign(built.meta.workspace,{fields:[s.detail],sumLabel:s.summary});
  const groups=add.allowedRoles;
  // Trusted role membership supplies the stored identity. There is no
  // client control for a department and no identity lookup by visible name.
  const identity=groups.reduceRight((other,role)=>({if:[{hasRole:role},str(role),other]}),str(''));
  add.effects[0].expr.appendRecord.group=identity;
  add.guard.and.push(...approve.allowedRoles.map(hasRole=>({not:{hasRole}})),...groups.slice(1).map((role,i)=>({not:{and:[{hasRole:role},
    i?{or:groups.slice(0,i+1).map(hasRole=>({hasRole}))}:{hasRole:groups[0]}]}})));
  const ref=match(store.id,{id:input('set0flag1','id')});
  approve.guard.and.push(when({and:[...approve.guard.and]},{not:read(ref,'flag1')}));
  const reviewerGroups=groups.map((group,i)=>({group,reviewer:approve.allowedRoles[i]}));
  if(local){
    const members=reviewerGroups.map(({group,reviewer})=>({and:[{hasRole:reviewer},compare('eq',read(ref,'group'),str(group))]}));
    // The native guard also protects direct service commands. Hidden button
    // state is never used to establish who may approve the selected record.
    approve.guard.and.push(when({and:[...approve.guard.and]}, {or:members}));
  }
  query.summaryAccess={groupField:'group',summaryField:'f1',...(local?{reviewerGroups}:{reviewerRole:approve.allowedRoles[0]}),...(s.after==='shared'?{releaseOn:'flag1'}:{})};
  for(const scenario of draft.scenarios){
    for(const step of scenario.steps)if(step.id==='step.work.add0Other')step.actorRoles=[groups[1]];
    for(const state of [scenario.initial,...scenario.steps.map(step=>step.expect.state)]){
      for(const row of state?.[store.id]??[])row.group=row.id==='other0'?groups[1]:groups[0];
    }
  }
  return built;
}

// The total has the same unit as each line. Use native list, map and sum
// expressions so every executor derives it from one atomic submission.
function amountColumns(draft,add,store,s,zh){
  const summary=store.element.fields.find(f=>f.id==='f1'),unit=s.kind==='amount'?'hundredths':'1';
  summary.unit=unit;
  const zero={literal:{type:'integer',unit,value:0}};
  if(s.entry==='manual'){
    add.inputFields.find(f=>f.id==='add0.f1').unit=unit;
    add.guard.and.push(compare('gte',input('add0','f1'),zero));return;
  }
  const element={fields:[col('name',zh?'项目':'Item'),{...col('amount',s.summary,'integer'),unit}]};
  const lines={type:'list',element};
  Object.assign(store.element.fields.find(f=>f.id==='f2'),lines);
  add.inputFields=add.inputFields.filter(f=>f.id!=='add0.f1');
  Object.assign(add.inputFields.find(f=>f.id==='add0.f2'),structuredClone(lines));
  const from=input('add0','f2'),get=fieldId=>({get:{record:{var:'line'},fieldId}});
  add.effects[0].expr.appendRecord.f1={sum:{map:{from,as:'line',value:get('amount')}}};
  add.guard.and=add.guard.and.filter(g=>g.nonBlank?.input!=='add0.f2');
  add.guard.and.push(compare('gt',{count:from},int(0)),{every:{from,as:'line',where:{and:[{nonBlank:get('name')},compare('gte',get('amount'),zero)]}}});
  const sample=[{name:zh?'项目一':'Item A',amount:10},{name:zh?'项目二':'Item B',amount:20}];
  for(const scenario of draft.scenarios){
    for(const step of scenario.steps.filter(step=>step.actionId===add.id)){
      delete step.input['add0.f1'];step.input['add0.f2']=structuredClone(sample);
    }
    for(const state of [scenario.initial,...scenario.steps.map(step=>step.expect.state)]){
      for(const row of state?.[store.id]??[]){row.f1=30;row.f2=structuredClone(sample);}
    }
  }
}
