import {linkedFormulaText,linkedScopeText} from '../shared/linked-rule-text.js';
import {effectiveRoles,guestRole} from '../shared/trial-roles.js';
import {businessNumberField,captionAllowed} from '../shared/record-search.js';
import {showLinkedAction} from './linked-surface.js';
import {relationCaption} from './relation-presentation.js';
import {sameStudioWorking} from './workspace-state.js';
import {approvalAmount} from '../shared/approval-request.js';
import {calculationText} from '../shared/calculation.js';
import {collectionMatches} from './collection-prototype.js';

// Use the same user-facing labels for formulas in the prototype and its guide.
export function worksheetFormula(plan,expr,tr){
 const labels=new Map([...plan.inputs,...plan.outputs].map(f=>[f.key,f.label]));
 const names=new Map([['if',tr('如果','if')],['ceil',tr('向上取整','ceil')],['floor',tr('向下取整','floor')],['round',tr('四舍五入','round')],['max',tr('取较大值','max')],['min',tr('取较小值','min')],['abs',tr('绝对值','abs')]]);
 const render=part=>part.trim().replace(/[A-Za-z][A-Za-z0-9_]*|[*/]/g,(key,i,source)=>key==='*'?' × ':key==='/'?' ÷ ':
  /^\s*\(/.test(source.slice(i+key.length))?names.get(key)??key:labels.get(key)??key).replace(/\s+/gu,' ');
 const condition=s=>{
   const pair=/^(.+?)\s*(<=|>=|==|!=|<|>)\s*(.+)$/u.exec(s.trim());
   if(!pair)return render(s);
   const [,a,op,b]=pair,left=render(a),right=render(b);
   const spec=plan.inputs.find(f=>f.key===a.trim());
   if(spec?.whole&&spec.min===0&&spec.max===1&&op==='=='&&b==='1'&&/^(已|是否)/u.test(left))return left.replace(/^是否/u,'');
   const time=/(?:日|日期|时间)$/u.test(right)&&/(?:日|日期|时间)$/u.test(left);
   const word=time?{'<':'早于','>':'晚于','>=':'不早于','<=':'不晚于','==':'等于','!=':'不等于'}:{'<':'低于','>':'高于','>=':'不低于','<=':'不高于','==':'等于','!=':'不等于'};
   return tr(left+word[op]+right,`${left} ${op} ${right}`);
 };
 function describe(source){
   const value=source.trim(),call=/^(if|round|max|min)\s*\((.*)\)$/u.exec(value);
   if(!call)return render(value);
   const [,kind,body]=call;
   let depth=0,comma=-1,first=-1;
   for(let i=0;i<body.length;i++){
     if(body[i]==='(')depth++;
     else if(body[i]===')'&&--depth<0)return render(value);
     else if(body[i]===','&&!depth){first=comma;comma=i;}
   }
   if(depth||comma<0&&kind!=='round')return render(value);
   if(kind==='if'&&first>0){
     const when=condition(body.slice(0,first)),yes=describe(body.slice(first+1,comma)),no=describe(body.slice(comma+1));
     // Collapse two identical fallback outcomes without omitting a condition.
     const nested=/^若(.+?)，用([^，]+)，否则用([^，]+)$/u.exec(yes);
     if(nested&&nested[3]===no)return `若${when}且${nested[1]}，用${nested[2]}，否则用${no}`;
     if(yes.startsWith('若')||no.startsWith('若')||yes.startsWith('If ')||no.startsWith('If '))return tr(`若${when}，则（${yes}），否则（${no}）`,`If ${when}, use (${yes}), otherwise (${no})`);
     if(yes===render(body.slice(0,first).split(/<=|>=|==|!=|<|>/u)[0]))return tr(`若${when}，保留${yes}，否则按 ${no} 计算`,`If ${when}, keep ${yes}, otherwise use ${no}`);
     return tr(`若${when}，用${yes}，否则用${no}`,`If ${when}, use ${yes}, otherwise ${no}`);
   }
   const a=comma<0?body:body.slice(0,comma).trim(),b=comma<0?'0':body.slice(comma+1).trim();
   if(kind==='round'&&/^[0-6]$/u.test(b))return describe(a)+(b==='0'?tr('，四舍五入到整数',', rounded to a whole number'):tr(`，四舍五入到 ${b} 位小数`,`, rounded to ${b} decimal ${b==='1'?'place':'places'}`));
   const number=x=>/^\d+(?:\.\d+)?$/u.test(x);
   if(kind==='round'||number(a)===number(b))return render(value);
   const [variable,limit]=number(a)?[b,a]:[a,b];
   return describe(variable)+(kind==='max'?tr(`，最低 ${limit}`,`, minimum ${limit}`):tr(`，最高 ${limit}`,`, maximum ${limit}`));
 }
 return describe(expr);
}
export function worksheetRates(plan,tr){
 const fields=[...plan.inputs,...plan.outputs];
 return (plan.rateSchedule??[]).map(rate=>{
  const f=fields.find(f=>f.key===rate.factor),output=plan.outputs.find(f=>f.key===rate.output);
  const unit=output.unit??'';
  return tr(`${rate.dayLabel}从 ${rate.from} 起，${f.label}的单价由 ${rate.was} 调为 ${rate.now} ${unit}`,
   `From ${rate.from} (${rate.dayLabel}), the rate for ${f.label} changes from ${rate.was} to ${rate.now} ${unit}`).trim();
 });
}
function sheetGuide(p,tr,join,fields,steps,rules){
 const j=p.journal;
 fields.push({label:j?tr(j.item+'名称',j.item+' name'):tr('方案名称','Plan name'),description:j?tr('必填','Required'):tr('选填','Optional'),optional:!j});
 if(j){
  if(j.total){
   const amount=p.outputs.find(f=>f.key===j.total).label;
   rules.push(tr(`按每笔显示的「${amount}」合计全部记录。`,`Total the displayed ${amount} across all records.`));
  }
  fields.push({label:p.rateSchedule?.at(-1)?.dayLabel??j.date,description:tr('必填 · 日期 · 默认今天','Required · Date · Today by default')});
  if(p.rateSchedule)rules.push(...worksheetRates(p,tr),tr('已有结算保持原金额，修改时沿用原有计价版本。','Existing charges are preserved. Edits retain the original pricing version.'));
  else rules.push(tr(`「${j.date}」用于记录日期，不参与数值计算。`,`The date “${j.date}” is recorded and is not used in the formulas.`));
 }
 for(const f of p.inputs){
  const specs=[tr('手动输入','Manual input'),tr('必填','Required'),f.whole?tr('整数','Whole number'):tr('最多 3 位小数','Up to 3 decimal places'),f.unit,
    f.initial!==undefined&&tr(`默认 ${f.initial}`,`Default ${f.initial}`),f.min!==undefined&&`≥ ${f.min}`,f.max!==undefined&&`≤ ${f.max}`];
  fields.push({label:f.label,description:specs.filter(Boolean).join(' · ')});
 }
 for(const label of p.notes??[])fields.push({label,description:tr('选填','Optional'),optional:true});
 for(const f of p.outputs){
  fields.push({label:f.label,description:[tr('自动计算','Calculated'),f.unit,f.digits===0?tr('显示整数','Whole number'):tr(`显示 ${f.digits} 位小数`,`Display ${f.digits} decimal places`)].filter(Boolean).join(' · ')});
  rules.push(`${f.label} = ${worksheetFormula(p,f.formula,tr)}`);
 }
 for(const c of p.checks??[]){
  const condition=worksheetFormula(p,c.condition,tr);
  rules.push(tr(`须满足 ${condition}，否则提示「${c.message}」。`,`Requires ${condition}. Otherwise the form shows “${c.message}”.`));
 }
 if(p.band){
  const b=p.band,label=p.outputs.find(f=>f.key===b.value)?.label;
  rules.push(tr(`按未舍入的${label}判断。低于 ${b.min} 显示「${b.labels[0]}」，${b.min} 至 ${b.max}（含）显示「${b.labels[1]}」，更高时显示「${b.labels[2]}」。`,
   `Use the unrounded ${label}. Below ${b.min} shows “${b.labels[0]}”, ${b.min} to ${b.max} inclusive shows “${b.labels[1]}”, and higher values show “${b.labels[2]}”.`));
 }
 const inputs=join(p.inputs.map(f=>f.label)),outputs=join(p.outputs.map(f=>f.label));
 steps.push(tr(`填写或调整${inputs}，核对${outputs}后保存。`,`Enter or adjust ${inputs}, check ${outputs} and save.`));
 return tr(`输入${inputs}，自动计算${outputs}。`,`Enter ${inputs} to calculate ${outputs}.`);
}

// Display the declared trial behavior separately from the original scope and
// from the independent replay. Never copy business rows or submitted content.
export function trialGuide(trial,working,locale){
 if(!working?.hash||working.hash!==trial?.working?.hash||working.revision!==trial.working.revision)return null;
 const p=trial.surface?.plan;
 const worksheet=p?.kind==='worksheet'&&p.inputs?.length&&p.outputs?.length;
 if(!worksheet&&p?.kind!=='flow'&&!(p?.kind==='register'&&p.fields?.length))return null;
 const zh=locale==='zh-CN',tr=(cn,en)=>zh?cn:en,join=list=>list.join(tr('、',', '));
 const steps=[],rules=[];
 const fields=(p.fields??[]).map(f=>{
  const type=f.type??f.kind??'text';
  const description=[f.optional?tr('选填','Optional'):tr('必填','Required'),
   ({text:tr('文本','Text'),longText:tr('多行文本','Long text'),date:tr('日期','Date'),time:tr('时间','Time'),integer:tr('整数','Integer'),decimal:tr(`最多 ${f.digits} 位小数`,`Up to ${f.digits} decimal places`),choice:join(f.options??[])})[type],
   f.limit&&tr(`最多 ${f.limit} 个字`,`Up to ${f.limit} characters`),f.pastOnly&&tr('不能晚于今天','Through today'),
   f.format==='code'&&tr('英文字母、数字或连字符','Letters A–Z, digits or hyphens'),
   f.min!==undefined&&`≥ ${f.min}`,f.max!==undefined&&`≤ ${f.max}`].filter(Boolean).join(' · ');
  return {label:f.label,description,optional:!!f.optional};
 });
 let summary;
 if(worksheet)summary=sheetGuide(p,tr,join,fields,steps,rules);
 else if(p.kind==='flow'){
  if(p.layout==='thread'){
   summary=p.groups?tr('在联系人之间私聊，或创建小组一起收发文字。','Exchange direct messages or start a group text conversation.'):tr('选择联系人，用不同的试用身份互相收发文字。','Choose a contact and exchange text messages as different trial users.');
   steps.push(tr('选一位联系人，给对方发一条文字消息。','Pick a contact and send a text message.'),
    tr('切换到收信人，在对应的会话中阅读并回复。','Switch to the recipient, open that conversation and reply.'),
    tr('切回发信人，核对回复和之前的消息。','Return to the sender and check the conversation.'));
   rules.push(tr('两人的对话仅对双方可见。试用身份在同一个项目里模拟，不会向外发送消息。','Direct text is visible to the two participants. Identities are simulated in one project and no messages are sent externally.'));
   if(p.groups){
    steps.push(tr(`也可以点「${p.groups.create}」，选好成员后在群里互相回复。`,`Use “${p.groups.create}” to select members, then exchange messages in the group.`));
    rules.push(tr('只有群成员可以查看和发送群消息。成员在建群时确定。','Only members can read and post in the group. Membership is fixed when it is created.'));
   }
  }else{
   const [from,to]=p.roles.map(r=>r.name),direct=p.address==='person';
   summary=tr(`${from}发起${p.subject}，${to}处理。双方都能查看最新进度。`,`${from} submits a ${p.subject} for ${to}. Both can see its status.`);
   if(direct)fields.unshift({label:to,description:tr('必选 · 指定一人','Required · Choose one person')});
   const select=direct?tr(`，指定${to}`,` and choose a ${to}`):'';
   steps.push(tr(`${from}填写${p.subject}${select}，点「${p.submit}」后进入「${p.start}」。`,`${from} · Enter the ${p.subject}${select}. “${p.submit}” sets the status to “${p.start}”.`));
   for(const s of p.steps){const who=s.by==='sender'?from:to;steps.push(tr(`${who}点「${s.action}」，同一条记录更新为「${s.state}」。`,`${who} · “${s.action}” updates that record to “${s.state}”.`));}
   rules.push(direct?tr(`发起人只能查看自己的提交，${to}只能处理指定给自己的记录。`,`Senders see their own submissions. Each ${to} handles only assigned records.`):
    tr(`发起人只能查看自己的提交。${to}共同处理同一份队列。`,`Senders see only their own submissions. ${to} share one queue.`));
   if(p.uniqueOn?.length){const keys=join(p.uniqueOn);rules.push(tr(`待处理时允许重复申请。「${p.steps[0].action}」后，相同的${keys}不能再次确认。`,`Pending requests can coexist. After “${p.steps[0].action}”, a second decision with the same ${keys} is refused.`));}
  }
 }else{
  const results=[p.log?.item,p.share?.label,p.calculation?.label,p.elapsed?.label,p.latest&&tr('最新记录','latest entries')].filter(Boolean);
  summary=tr(`记录${p.item}${results.length?'，查看'+join(results):''}。`,`Track ${p.item}${results.length?' and check '+join(results):''}.`);
  if(p.roles?.length>1){
   const writers=[p.create?.length&&tr(`${join(p.create)}可新增`,`${join(p.create)} can add`),p.edit?.length&&tr(`${join(p.edit)}可修改`,`${join(p.edit)} can edit`)].filter(Boolean);
   rules.push(tr('当前试用中，各角色都能查看全部记录。','All trial roles can see every entry.')+(writers.length?writers.join(tr('，','. '))+tr('。','.') :''));
  }
  if(p.calculation)fields.push({label:p.calculation.label,description:tr('自动计算','Calculated')+(p.calculation.unit?' · '+p.calculation.unit:'')});
  const label=k=>k==='$result'?p.calculation?.label:k==='stage'?tr('状态','Status'):p.fields.find(f=>f.key===k)?.label;
  steps.push(tr(`新增${p.item}，填好${join(p.fields.filter(f=>!f.optional).map(f=>f.label))}后保存。`,`Add ${p.item}. Enter ${join(p.fields.filter(f=>!f.optional).map(f=>f.label))} and save.`));
  if(p.unique?.length)rules.push(tr(`${join(p.unique.map(label))}相同的记录只保留一条。`,`A second record with the same ${join(p.unique.map(label))} cannot be added.`));
  if(p.deadline){
   const d=p.deadline,start=label(d.date);
   const due=d.duration?tr(`从「${start}」起按「${label(d.duration)}」计算到期日，${d.includeStart?'计入':'不计入'}首日`,`The due date uses ${start} and ${label(d.duration)}, ${d.includeStart?'including':'excluding'} the first day`):tr(`将「${start}」作为到期日`,`The due date is “${start}”`);
   rules.push(due+tr(`。未完成时提前 ${d.days} 天提醒，过期后另作标记。`,`. Flag open entries ${d.days} days in advance and mark them overdue afterwards.`));
  }
  if(p.elapsed){
   const {date,days,comparison,label:message,action}=p.elapsed;
   rules.push(tr(`距${label(date)}${comparison==='gt'?'超过':'满'} ${days} 天时标记「${message}」。`,`Mark “${message}” when ${comparison==='gt'?'more than':'at least'} ${days} days have passed since ${label(date)}.`));
   if(p.fields.find(f=>f.key===date)?.optional)rules.push(tr(`未填写${label(date)}时不判断是否达到天数。`,`Time-based status stays unknown until ${label(date)} is filled.`));
   if(action)steps.push(tr(`选择一条记录，点「${action}」可把${label(date)}更新为今天。`,`Select a record and use “${action}” to set ${label(date)} to today.`));
  }
  if(p.progression){
   const g=p.progression;
   rules.push(tr(`每级至少 ${g.min} 次且${p.calculation.label}达到 ${g.percent}% 后才能达标。上一档达标才可开启下一档。`,`Each level requires at least ${g.min} attempts and ${g.percent}% to qualify before starting the next.`));
   steps.push(tr('选中当前记录，逐次登记成功或失败。','Select the entry and record each pass or failure.'));
   if(g.excluded)rules.push(tr(`「${label(g.excluded)}」单独累计，不计入总次数。`,`${label(g.excluded)} is tracked separately and excluded from attempts.`));
  }
  if(p.calculation){
   const c=p.calculation,sign={add:'+',subtract:'−',multiply:'×',divide:'÷'}[c.op];
   const expression=c.formula?c.formula.replace(/[A-Za-z][A-Za-z0-9_]*|[*/]/g,k=>k==='*'?'×':k==='/'?'÷':label(k)??k):`${label(c.left)} ${sign} ${label(c.right)}`;
   rules.push(`${c.label} = ${expression}${c.unit?' ('+c.unit+')':''}`);
  }
  for(const b of p.bounds??[])rules.push(`${label(b.field)} ≤ ${label(b.maxField)}`);
  if(p.latest){const group=label(p.latest.by);steps.push(tr(`为同一个${group}再录一条，查看最新结果和历史记录。`,`Record another entry for the same ${group} and compare the latest result with its history.`));
   rules.push(tr(`各${group}按${label(p.latest.date)}取最新一条，同日以最后录入的为准。`,`Show the latest ${label(p.latest.date)} per ${group}. For ties use the most recently added entry.`));}
  for(const [i,s] of (p.progression?[]:p.signals??[]).entries()){
   const v=s.adjustable?(trial.surface.limits?.[i]??s.value):s.value;
   rules.push(`${s.label} · ${label(s.field)} ${{gt:'>',gte:'≥',lt:'<',lte:'≤',eq:'='}[s.comparison]} ${v}${s.adjustable?tr('（试用阈值，可调整）',' (adjustable trial threshold)'):''}`);
  }
  if(p.share)rules.push(p.share.scope==='all'?
   tr(`${p.share.label}用「${p.share.value}」的记录数除以全部有权查看的记录数，筛选不改变比例。`,`${p.share.label} divides the count of “${p.share.value}” by all authorized records, regardless of filters.`):tr(`${p.share.label}按当前筛选计算，用「${p.share.value}」的记录数除以筛选后的总数。`,`${p.share.label} divides the count of “${p.share.value}” by the number of records in the current filter.`));
  if(p.log){
   if(p.log.performer)rules.push(tr(`代录时填写「${p.log.performer}」，录入人由当前身份自动记录。`,`Enter “${p.log.performer}” separately. The current participant is recorded automatically.`));
   rules.push(tr(`当前允许${join(p.log.roles)}登记${p.log.item}。`,`${join(p.log.roles)} can log ${p.log.item}.`));
   steps.push(tr(`选择${p.item}，切换到对应的试用身份，选好日期，点「${p.log.action}」。`,`Select a ${p.item}, switch trial users, pick a date and choose “${p.log.action}”.`));
   rules.push(tr(`每条${p.item}分别累计${p.log.item}次数，按日期显示最近操作人。`,`Count ${p.log.item} entries per ${p.item} and show the latest person by date.`));
   if(p.log.oncePerDay)rules.push(tr(`同一条${p.item}每天只能登记一次。`,`Only one entry is allowed per day for each ${p.item}.`));
  }
  if(p.move?.length)rules.push(tr(`当前由${join(p.move)}调整状态，可选${join(p.stages)}。`,`${join(p.move)} may change status among ${join(p.stages)}.`));
  if(p.history){if(p.edit?.length||p.move?.length)steps.push(tr('切换试用身份，修改同一条记录，再查看修改记录。','Switch trial users, update the same record and check its history.'));rules.push(tr('更新时保留修改人、时间和原值。历史版本不重复计数。','Each update keeps the actor, time and previous values. Older versions are excluded from counts.'));}
 }
 for(const b of trial.flowCheck?.business??[]){
  if(b.status==='conflict')rules.unshift(tr(`请更正「${b.label}」。按需求应为 ${b.expected}，原型当前为 ${b.actual}。`,`Review “${b.label}”. The request says ${b.expected}, the prototype uses ${b.actual}.`));
  else if(b.status==='unverified')rules.push(tr(`「${b.label}」尚未找到明确的原话依据，请核对。`,`Please check “${b.label}”. No unambiguous source statement was found.`));
 }
 const probe=trial.flowCheck?.scenarios?.find(s=>s.independent);
 const check=trial.flowCheck?.status==='failed'?tr('有回放步骤未通过，请查看原型下方的详细结果。','A replay step failed. See the details below the prototype.'):
  !probe&&!trial.businessCheck?(trial.flowCheck?.scenarios?.length&&trial.flowCheck.status==='passed'?tr('仅回放了示例，未独立核对业务结果。请用自己的例子试一次。','Only sample scenarios were replayed. There is no independent result check. Try your own example.'):null):
  !probe?null:trial.flowCheck.status==='passed'&&probe.status==='passed'?tr(`隔离回放已完成「${probe.name||'主要流程'}」。请在原型中核对实际效果。`,`Isolated replay completed · ${probe.name||'Main workflow'}. Check the result in the prototype.`):
  trial.flowCheck.status==='unchecked'||probe.status==='unchecked'?tr('隔离回放暂未核实，请在原型中试用。','Replay is unverified. Try the steps in the prototype.'):
  tr('隔离回放未通过，原型下方有失败步骤。','Isolated replay did not pass. Check the failed step below the prototype.');
 return {summary,fields,steps,rules,check,pending:p.pending??[],excluded:p.excluded??[]};
}

// Display schema, rules and active trial preferences only. Record values,
// form drafts and other participants’ messages stay inside the prototype.
export function summaryAccessText({summary,detail,after},t){
 const main=relationCaption(summary,t),extra=relationCaption(detail,t);
 const zh=t.locale==='zh-CN';
 if(after==='shared')return zh?`其他组审批前只看${main}，通过后也能看${extra}。`:
   `Other groups see only the ${main} before approval and can also see the ${extra} after approval.`;
 if(after==='private')return zh?`其他组审批前后都只能看${main}，看不到${extra}。`:
   `Other groups see only the ${main}. The ${extra} stays private even after approval.`;
 return zh?`其他组审批前只看${main}。通过后的范围待确认。`:`Other groups see only the ${main} before approval. Access after approval is undecided.`;
}
// The first table is the default list. A creator also bound to a source
// record is a row operation. The visible control is checked again on locate.
export function firstLinkedAction(trial) {
 const tables=trial?.linkedRecords?.tables;
 if(!trial?.composableRules || !tables?.length)return null;
 const acting=effectiveRoles(trial);
 const candidates=(tables[0].create??[]).filter(c=>!tables.some(t=>t.links?.some(l=>l.actionId===c.actionId)))
  .map(c=>trial.commands?.find(op=>op.id===c.actionId))
  .filter(op=>op&&showLinkedAction(trial,op)&&(!op.allowedRoles?.length||op.allowedRoles.some(id=>acting.includes(id))));
 return candidates.length===1 ? candidates[0] : null;
}

export function projectUnderstanding(trial,working,t,options={}) {
 if(!sameStudioWorking(trial?.working,working))return null;
 if(trial.definition)trial={...trial,...trial.definition};
 const zh=t.locale==='zh-CN', tr=(cn,en)=>zh?cn:en;
 const label=x=>relationCaption(typeof x==='object'?(zh?x?.zh:x?.en):x,t);
 const unique=items=>[...new Set(items.filter(Boolean))];
 const join=items=>unique(items).join(tr('、',', '));
 const rows=[],more=[];
 const add=(who,what,key,target,checkStatus)=>{if(who&&what)rows.push({label:who,text:what,key:key??String(rows.length),...(target?{target}:{}),...(checkStatus?{checkStatus}:{})});};
 const p=trial.surface?.plan, guide=trialGuide(trial,working,t.locale);
 const me=tr('我','I'), rules=tr('规则','Rule');
 if(trial.activity) {
  const {measure,reminder,quick,goal,minutes}=trial.activity;
  const m=measure&&{...measure,quick:quick??measure.quick,goal:goal??measure.goal};
  const r=reminder&&{...reminder,minutes:minutes??reminder.minutes};
  if(m){
   const unit=label(m.unit),value=label(m.label);
   add(me,[tr(`记录${value}`,`Log ${value}`),m.quick&&tr(`快捷记录 ${m.quick} ${unit}`,`Quick entry ${m.quick} ${unit}`)].filter(Boolean).join(' · '),'quick');
   if(trial.activity.suggestedAggregate||m.aggregate==='observations')add(tr('观测','Readings'),tr('逐笔保留，缺测留空','Keep each reading and leave gaps blank'),'aggregate');
   else if(m.aggregate==='meter-delta')add(tr('用量','Usage'),tr('按相邻读数之差计算，首笔作为基线','Difference between consecutive readings, starting from the first reading'),'aggregate');
   else if(m.goal)add(tr('每日目标','Daily goal'),`${m.goal} ${unit}`+(m.aggregate==='daily-sum'?tr(' · 按天累计',' · Daily total'):''),'goal');
   if(m.days)add(tr('历史','History'),tr(`查看最近 ${m.days} 天的记录`,`Review the last ${m.days} days`),'days');
  }
  if(r?.minutes)add(tr('提醒','Reminder'),tr(`开启后每 ${r.minutes} 分钟在页面内提醒`,`When enabled, in-page every ${r.minutes} minutes`),'minutes');
 }else if(collectionMatches(options.collection,trial)){
  const c=options.collection;
  const actions=trial.commands.map(op=>label(op.name));
  add(me,join(actions),'manage');
  if(c.compareLimit)add(tr('勾选对比','Compare'),tr(`最多同时显示 ${c.compareLimit} 条，编辑时可以预览，保存后才更改记录。`,`Show up to ${c.compareLimit} entries at once. Preview edits before saving.`),'comparison');
  const inputs=c.fields.filter(f=>f.required).map(f=>f.label);
  if(inputs.length)add(tr('必填','Required'),join(inputs),'required');
  for(const field of c.fields){
   if(field.atMost||field.initial!==undefined){
    const upper=c.fields.find(f=>f.id===field.atMost)?.label;
    const parts=[field.initial!==undefined&&tr(`新增时预填 ${field.initial}`,`Starts at ${field.initial}`),upper&&tr(`不能超过${upper}`,`Cannot exceed ${upper}`)].filter(Boolean);
    add(field.label,join(parts),'limit.'+field.id);
   }
   if(field.id===c.hideWhen)add(field.label,tr('默认隐藏，可切回全部','Hidden by default, all records remain available'),'filter.'+field.id);
  }
  if(c.calculation)add(c.calculation.label,calculationText(c.calculation.expression,id=>c.fields.find(f=>f.id===id)?.label??id),'result');
  const numbers=c.fields.filter(f=>businessNumberField(f)&&captionAllowed(f)&&!c.effects?.some(e=>e.kind==='reveal.card'&&e.fieldIds?.includes(f.id)));
  if(numbers.length&&c.states.length){
    const keys=join(numbers.map(f=>label(f.label)));
    add(tr('查找','Find'),tr(`可以搜${keys}。改状态只影响选中的一条。`,`Search by ${keys}. Status changes affect only the selected record.`),'search');
  }
  if(c.states.length)add(tr('状态','Status'),tr(`初始为「${c.states[0]}」，可切换至${join(c.states.slice(1))}`,`Starts at ${c.states[0]}. Switch to ${join(c.states.slice(1))}`),'states');
  for(const effect of c.effects??[]){
   const name={'navigate.url':tr('打开网址','Open link'),'download.csv':tr('导出 CSV','Export CSV'),'download.srt':tr('导出字幕','Export subtitles'),
    'preview.color':tr('查看颜色','Show color'),'preview.markdown':tr('预览 Markdown','Preview Markdown'),'reveal.card':tr('翻面查看','Flip the card'),'plot.location':tr('按坐标标记','Plot by coordinates')}[effect.kind];
   if(name)add(name,join(effect.fieldIds?.map(id=>c.fields.find(f=>f.id===id)?.label)??[])||c.record,effect.kind);
  }
  more.push(...c.fields.filter(f=>!f.required).map(f=>`${f.label} · ${tr('选填','Optional')}`));
 }else if(p?.kind==='sharedDraft'){
  add(p.writer,p.sharing==='save'?tr('保存后所有成员可见。','Visible to everyone after saving.'):tr('提交前仅自己可见，提交后共享并锁定内容。','Private until submission. Then shared and locked.'),'write','draft.editor');
  if(p.sharing==='submit')add(p.item,p.confirm?tr('另一位成员确认后生效。','Effective after another member confirms.'):tr('新提交的立即生效，旧版待确认状态保留。','New submissions take effect immediately. Existing pending versions keep their status.'),'confirm');
  else add(p.item,p.teamEdit?tr('所有成员都能修改。','All members can edit.'):tr('只有作者能修改。','Only authors can edit.'),'teamEdit');
 }else if(p?.kind==='sequenceFlow'){
  add(p.item,p.states.join(' → ')+tr('，不能跳步。','. Stages cannot be skipped.'),'advance');
  if(p.reopen)add(me,tr(`完成后可退回${p.states.at(-2)}${p.reopen>0?'，每单最多 '+p.reopen+' 次':''}${p.reason?'，须填写原因':''}。`,`Return a completed record to ${p.states.at(-2)}${p.reopen>0?' up to '+p.reopen+' times':''}${p.reason?', giving a reason':''}.`),'reopen');
 }else if(p?.kind==='stockFlow'){
  add(p.order,p.hold?tr('接单预占库存，取货不再扣减。','Reserve stock on order and deduct nothing more on collection.'):tr('接单不预占，取货扣一次库存。','Only deduct stock on collection.'),'book');
  add(me,tr('取消未取订单只释放该单已预占的库存。旧订单沿用下单时规则。','Cancellation returns only reserved stock. Prior orders keep their terms.'),'cancel');
 }else if(p?.kind==='partsLoan'){
  add(me,p.single?tr('可以整套或单件借出。','Lend a set or individual items.'):tr('整套借出，至少两件。','Lend sets of two or more.'),'lend');
  add(p.item,tr('按件号归还，最后一件归还才结清。','Return each piece once. The final return closes the loan.'),'back');
 }else if(p?.kind==='pairedNotes'){
  add(p.writer,tr('先看自己的批注，同一份材料双方都提交后才能互看。','Read your own comments until both submit on the same record.'),'submit');
  add(p.editor,p.early?tr('可以随时查看已交的批注。','Read each comment as soon as it arrives.'):tr('交齐后可以查看双方的批注。','Read comments only when both submit.'),'review');
 }else if(p?.kind==='interval'){
  if(p.capacity)add(tr('数量','Resources'),String(p.capacity),'capacity');
  const subject=p.secondary?tr(`${p.resource}或${p.secondary}`,`${p.resource} or ${p.secondary}`):p.resource;
  const when=p.secondary?tr('同一天任一项相同，','If either matches on the same day, '):tr('同一天使用同一资源，','For the same resource on the same day, ');
  add(subject,when+(p.gapMinutes?tr(`两次预约至少间隔 ${p.gapMinutes} 分钟。`,`leave at least ${p.gapMinutes} minutes between bookings.`):tr('预约不能重叠，可首尾相接。','bookings may touch but cannot overlap.')),'reserve','interval.agenda');
  if(p.stepMinutes)add(tr('时长','Duration'),tr(`${p.stepMinutes} 分钟的倍数`,`Multiples of ${p.stepMinutes} minutes`),'step','interval.times');
  if(p.release)add(me,tr('可以取消预约，释放资源。','Cancel a booking to release its resources.'),'release');
 }else if(p?.kind==='grid'){
  add(p.resource,tr(`${p.rows} 行 × ${p.columns} 列`,`${p.rows} rows × ${p.columns} columns`),'grid');
  add(me,tr(`选择空位填写${p.subject}。${p.swap?'点两个位置互换，也可移到空位。':''}${p.release?'可以取消登记。':''}`,`Select a vacancy and enter ${p.subject}.${p.swap?' Select two positions to exchange or move to a vacancy.':''}${p.release?' Entries can be released.':''}`),'arrange');
  if(p.locking)add(tr('锁定','Lock'),tr('锁定的位置不能调换，解锁后才能移动。','A locked position must be unlocked before it can move.'),'locking');
  if(p.groups.length>1)add(tr('分组','Groups'),join(p.groups),'groups');
  if(p.reverseView)add(tr('视角','View'),tr('可以从对面查看，位置编号和锁定状态不变。','View from the other side while keeping position IDs and locks.'),'reverseView');
 }else if(p?.kind==='pulse'){
  add(me,tr(`点选 ${p.steps} 格，${p.loop?'循环播放':'播放一轮'}，${p.sound?'选中的格子发声':'只亮灯，不发声'}。`,
   `Choose among ${p.steps} steps and ${p.loop?'play in a loop':'play once'}. ${p.sound?'Active steps sound.':'Lights only, no sound.'}`),'pulse');
  add(tr('速度','Tempo'),p.adjustable?tr(`可以调速，初始每分钟 ${p.bpm} 格。`,`Adjustable, initially ${p.bpm} steps per minute.`):
   tr(`每分钟 ${p.bpm} 格。`,`${p.bpm} steps per minute.`),'tempo');
  add(tr('组合','Patterns'),p.save?tr('命名后单独保存，可以从同名组合中选一组载入。','Save by name and load each pattern separately, including namesakes.'):
   tr('在当前页面试用，无需保存。','Play directly on this page without saving.'),'presets');
 }else if(p?.kind==='transfer'){
  add(join(p.locations),tr('各自入库、调出，共同查看库存和流水。','Each location receives and sends stock. All share balances and history.'),'operators');
  add(p.item,tr(`按${join(p.keys)}区分，数量用正整数，单位为${p.unit}。`,`Track by ${join(p.keys)} in positive whole ${p.unit}.`),'identity');
  add(tr('调拨','Transfer'),p.inTransit?tr('调出后记在途，只有对方收货才入库，每笔只能收一次。','Deduct on dispatch. Only the destination can receive, exactly once.'):
   tr('调出、入库同时记账，库存不足或同地调拨会被拒绝。','Debit and credit together. Reject insufficient stock and same-site moves.'),'move');
  more.push(tr('每笔保留时间和地点。库存不足不能调出。','Keep the time and locations on every entry. Insufficient stock blocks a transfer.'));
 }else if(p?.kind==='reviewForm'){
  add(p.editor, tr(`按${p.key}填写${join(p.fields.map(f=>f.name))}。提交后等待复核，退回后可修改重提。`,
   `Enter ${join(p.fields.map(f=>f.name))} by ${p.key}. Submit, edit after return and resubmit.`),'author');
  add(p.reviewer,tr(p.approved&&!/^(已)?通过$/.test(p.approved)?`通过后标为「${p.approved}」，退回必须说明原因。`:'可通过或写明原因退回。',
   `Approve as ${p.approved??'approved'} or return with a reason.`),'reviewer');
  add(rules,p.recheck?tr(`修改${join(p.recheck)}后须重新送审，其他修改保留原审核结果。`,
   `Changes to ${join(p.recheck)} need a new review. Other changes retain approval.`):tr('保留每次提交和退回意见。','Keep all submissions and return notes.'),'approval');
  more.push(tr(`两个角色均可查看记录和历史。只有${p.direct?'原提交人':'认领人'}能修改。`,
    `Both roles can view records and history. Only the ${p.direct?'original author':'claimant'} may edit.`));
 }else if(p?.kind==='flow'){
  const [sender,recipient]=p.roles;
  if(p.layout==='thread'){
   add(sender.name,tr('选择联系人 → 发送消息 → 对方查看并回复','Choose a contact → send → receive a reply'),'direct');
   if(p.groups)add(p.groups.label,tr(`${p.groups.create} → 选成员 → 群内收发消息`,`${p.groups.create} → select members → exchange messages`),'group');
  }else{
   add(sender.name,`${p.submit} → ${p.start}`,'submit');
   p.steps.forEach((step,i)=>add((step.by==='sender'?sender:recipient).name,`${step.action} → ${step.state}`,'step'+i));
  }
  for(const rule of guide.rules)add(rules,rule);
 }else if(p?.kind==='handoff'){
  add(p.roles[0],tr(`登记${join(p.fields)}和唯一${p.code}，查看全部办理状态`,`Enter ${join(p.fields)} and a unique ${p.code}. Track all statuses`),'issue');
  add(p.roles[1],tr(`凭${p.code}${p.redeem}，只看自己的办理记录`,`Use ${p.code} to ${p.redeem}. See only your own receipts`),'redeem');
  add(rules,tr(`错误或已用的${p.code}不能再用`,`Incorrect and previously used ${p.code} values are refused`),'reject');
 }else if(p?.kind==='scale'&&p.splitTotal){
  add(me,tr(`输入总量（${p.unit}），增删${p.item}并填写各自的${p.basis}`,`Enter the total (${p.unit}), add or remove ${p.item} rows and specify ${p.basis} per row`),'inputs');
  add(tr('用量','Amount'),tr(`按${p.basis}占比分配，保留 ${p.digits} 位小数`,`Divide by share of ${p.basis}, to ${p.digits} decimal places`),'ratio');
  if(p.perUnit)add(tr('换算','Conversion'),`1 ${p.perUnit.name} = ${p.perUnit.size} ${p.unit}`,'secondary');
  add(rules,tr(`总量和每一项的${p.basis}都要大于零`,`Total and each ${p.basis} must be positive`),'positive');
 }else if(p?.kind==='worksheet'&&guide){
  for(const [i,c] of (trial.surface.amountChecks??[]).entries()){
    const status=c.status==='passed'?tr('已试算','Checked'):c.status==='failed'?tr('结果不符','Mismatch'):tr('未核实','Unchecked');
    add(status,c.quote,'amount-example-'+i);
  }
  add(me,tr(`填写${join(p.inputs.map(x=>x.label))}`,`Enter ${join(p.inputs.map(x=>x.label))}`),'inputs','worksheet.inputs');
  const field=k=>[...p.inputs,...p.outputs].find(f=>f.key===k)?.label;
  if(p.copy||p.compare)add(tr('复制','Copy'),tr('用一份已保存的方案继续试算，原方案不变。','Use a saved estimate as a starting point without changing the original.'),'copy');
  if(p.clipboard)add(tr('复制参数','Copy inputs'),tr('把当前参数复制到剪贴板，不新增方案。','Copy current inputs to the clipboard without saving.'),'clipboard');
  if(p.compare)add(tr('对比','Compare'),tr(`可同时对比 ${p.compare} 份方案。`,`Compare up to ${p.compare} estimates.`),'compare');
  if(p.increment)add(p.increment,tr('逐笔保留追加量，按累计值重算。','Keep individual additions and recalculate the combined amounts.'),'increment');
  if(p.scale)add(tr('换算','Scale'),tr(`按新的${field(p.scale.basis)}等比例调整${join(p.scale.targets.map(field))}。`,`Scale ${join(p.scale.targets.map(field))} in proportion to ${field(p.scale.basis)}.`),'scale');
  if(p.sum)add(tr('合计','Total'),tr(`合计选中方案的${field(p.sum)}。`,`Total ${field(p.sum)} for the selected estimates.`),'sum');
  if(p.sort)add(tr('排序','Order'),tr(`按${field(p.sort.value)}${p.sort.order==='asc'?'从小到大':'从大到小'}排列。`,`Sort by ${field(p.sort.value)}, ${p.sort.order==='asc'?'lowest':'highest'} first.`),'sort');
  if(p.roundUp)add(tr('采购建议','Purchase suggestion'),tr(`将${field(p.roundUp.value)}向上取到 ${p.roundUp.step} 的倍数，保留原值。`,`Round ${field(p.roundUp.value)} up to a multiple of ${p.roundUp.step} without changing the original.`),'roundUp');
  if(p.deduct)add(tr('库存','Stock'),tr('先用现有余量，确认方案后扣减。','Use existing stock first. Deduct on confirmation.'),'deduct');
  const short=name=>name.replace(/[（(][^（）()]{8,}[）)]$/u,'');
  const compact={...p,outputs:p.outputs.map(o=>({...o,label:short(o.label)}))};
  const plan=new Set(compact.outputs.map(o=>o.label)).size===p.outputs.length?compact:p;
  for(const o of plan.outputs)add(o.label,(p.rateSchedule?.some(r=>r.output===o.key)?tr('原价 · ','Base · '):'')+worksheetFormula(plan,o.formula,tr)+(o.unit?' · '+o.unit:''),o.key,'worksheet.output.'+o.key);
  if(p.formulaHistory)add(tr('保存的记录','Saved records'),tr('沿用各自保存时的算法，新记录按当前方式计算。','Saved entries retain their calculation. New entries use the current rule.'),'versions');
  if(p.pendingFlag)add(tr('已有记录','Existing entries'),tr(`补充「${p.inputs.at(-1).label}」后重新计算，补充前保留原结果。`,`Previous results stay until ${p.inputs.at(-1).label} is supplied.`),'pending');
  if(p.rateSchedule){
   const line=worksheetRates(p,tr).at(-1);
   add(tr('新单计价','New rates'),line+tr('，旧账不变。','. Previous charges stay unchanged.'),'pricing');
  }
  more.push(...guide.rules.filter(line=>!p.outputs.some(o=>line.startsWith(o.label+' = '))));
 }else if(p?.kind==='register'&&guide){
  for(const name of p.roles??[]){
   const actions=[p.create?.includes(name)&&tr('新增','Add'),p.edit?.includes(name)&&tr('修改','Edit'),p.move?.includes(name)&&tr('变更状态','Change status')];
   add(name,p.item+' · '+(join(actions)||tr('查看','Read')),name);
  }
  if(p.share)add(p.share.label,tr(`「${p.share.value}」记录数`+(p.share.scope==='all'?' ÷ 全部可见记录数':' ÷ 筛选后记录数'),`“${p.share.value}” / ${p.share.scope==='all'?'all visible':'filtered'} records`),'share');
  if(p.log)add(p.log.action,tr(`按${p.item}累计${p.log.item}次数`,`Count ${p.log.item} per ${p.item}`),'log');
  for(const rule of guide.rules){if(rule.includes(' = ')||rule.includes('≤')||rule.includes('相同的记录')||rule.includes('same '))add(rules,rule);else more.push(rule);}
 }else{
  const commands=trial.commands??[],queries=trial.queries??[];
  const publicAccess=op=>!op.allowedRoles?.length;
  const roles=trial.mode==='persona'?(trial.personas??[]).map(person=>({id:person.personaId,name:person.label,ids:person.roleIds})):
   (trial.roles??[]).map(role=>({...role,ids:[role.id]}));
  const everyone=[...commands,...queries].some(publicAccess);
  if(trial.mode!=='persona'&&!roles.some(guestRole)&&(everyone||!roles.length))roles.unshift({id:'$guest',name:roles.length?tr('游客','Guest'):me,ids:[]});
  const access=trial.businessCheck?.checks?.find(c=>c.path==='summaryAccess'&&c.status==='passed'&&c.subjectKey&&c.subjectKey===trial.businessCheck.subjectKey);
  const grouped=access&&commands.length===2&&['action.work.add0','action.work.set0flag1'].every(id=>commands.some(c=>c.id===id&&c.allowedRoles?.length))&&trial.mode!=='persona'&&roles.every(role=>commands.filter(c=>c.allowedRoles.includes(role.id)).length===1);
  if(grouped){
    const create=commands.find(c=>c.id==='action.work.add0');
    const approve=commands.find(c=>c.id==='action.work.set0flag1');
    const names=op=>join(roles.filter(role=>op.allowedRoles.includes(role.id)).map(role=>label(role.name)));
    const submit=label(create.name)+(access.entry==='sum'?tr(`，逐项填写${label(access.detail)}，自动计算${label(access.summary)}`,`. Add line items to calculate the ${label(access.summary)}.`):'');
    add(names(create),submit,'summary.submit');
    if(access.reviewScope==='group'){
      const name=label(queries[0]?.name)??'';
      add(tr('各组'+label(access.lead||'负责人'),'Group '+label(access.lead||'lead')+'s'),tr('只审批本组提交的'+name,'Approve only their own group’s entries'),'summary.approve');
      more.push(names(approve));
    }else add(names(approve),tr('审批所有组提交的'+label(queries[0]?.name),'Approve entries from all groups'),'summary.approve');
  }
  for(const role of roles){
   const permits=op=>publicAccess(op)||op.allowedRoles.some(id=>role.ids.includes(id));
   // A public business command belongs to every eligible role. Use the
   // same account-form filter as the prototype for each role in the guide.
   const allowed=commands.filter(op=>permits(op)&&(!trial.linkedRecords||showLinkedAction(trial,op,role.ids)));
   const actions=allowed.filter(op=>trial.linkedRecords||!role.ids.length||!publicAccess(op)).map(c=>label(c.name));
   const views=queries.filter(permits).filter(q=>!actions.length||!role.ids.length||!publicAccess(q)).map(q=>label(q.name));
   const name=label(role.name);
   const verbs=unique(actions);
   const compact=verbs.length>4;
   const listing=join(views);
   const read=/^(?:查看|浏览|阅读|列出|读取|list |read |view |browse )/iu.test(listing)?listing:tr('查看'+listing,'View '+listing);
   const steps=[views.length&&(!actions.length||!role.ids.length)&&read,compact?join(verbs.slice(0,3))+tr(`等 ${verbs.length} 项`,` and ${verbs.length-3} more`):join(actions)].filter(Boolean);
   if(queries.length===1&&role.ids.length===1){
    const access=queries[0].access?.find(a=>a.roleId===role.id);
    if(access){
     const scope=linkedScopeText(access,label,tr);
     if(scope){
      if(!actions.length)steps[0]=false;
      steps.push(scope);
     }
    }
   }
   if(compact)more.push(`${name} · ${join(verbs)}`);
   if(!grouped)add(name,steps.join(' · '),role.id);
   if(views.length&&actions.length&&role.ids.length)more.push(`${name} · ${tr('可查看','Can view ')}${join(views)}`);
   for(const op of allowed){
    const requirements=op.inputs?.filter(f=>!f.nullable&&!f.binding&&!f.managed&&f.name).map(f=>label(f.name));
    if(requirements?.length)more.push(`${label(op.name)} · ${join(requirements)}`);
   }
  }
  const peer=trial.contract?.peerCheck;
  if(peer?.status==='passed'){
   const person=label(roles.find(r=>r.id===peer.peerRole)?.name),action=label(commands.find(c=>c.id===peer.operation)?.name);
   if(person&&peer.readerRole){
    const reader=label(roles.find(r=>r.id===peer.readerRole)?.name);
    if(reader)add(tr('试用核对','Trial check'),tr(`${person}发布后，${reader}能看到。切换到${reader}提交时，系统拒绝了这次操作。`,
      `A ${reader} can read entries published by a ${person}. The ${reader} could not publish.`),'contract.peer');
   }else if(person&&peer.immediate)add(tr('试用核对','Trial check'),tr(`提交后，另一位${person}立即可见。`,`Another ${person} can see the entry immediately.`),'contract.peer');
   else if(person&&action&&peer.before&&!peer.after){
    const handler=label(roles.find(r=>r.id===peer.handlerRole)?.name);
    const others=handler&&peer.otherReviewer!==undefined?(peer.otherReviewer?
      tr(`另一位${handler}也能查看。`,`Another ${handler} retained access.`):tr(`另一位${handler}看不到这条。`,`Another ${handler} lost access to this entry.`)):'';
    add(tr('试用核对','Trial check'),tr(`「${action}」后，提交人仍能查看，其他${person}不再可见。`,
      `After “${action}”, the author retained access and another ${person} lost access. `)+others,'contract.peer');
   }else if(person&&action)add(tr('试用核对','Trial check'),tr(`另一位${person}看到了「${action}」处理的记录，未处理的那条仍不可见。`,
    `Another ${person} gained access only to the record selected for “${action}”.`),'contract.peer');
  }else if(peer?.status==='mismatch')add(tr('发现偏差','Mismatch'),tr('更换身份后，可见范围与预期不一致。','The records visible to another person differed from the expected result.'),'rule.peerMismatch',null,'failed');
  const approval=trial.recordBoard?.approval;
  if(approval){
   const amount=approvalAmount(approval,approval.threshold,tr),who=join(approval.roles.map(id=>label(trial.roles.find(r=>r.id===id)?.name)));
   add(tr('审批','Approval'),tr(`满 ${amount} 由${who}审批，未满直接进入「${approval.approved}」`,`From ${amount}, ${who} approval is required. Below that, go directly to ${approval.approved}.`),'approval');
  }
  const displayedGates=new Set(),hints=new Set();
  for(const fact of trial.businessRules??[]){
   if(fact.kind==='repeat'){
    const who=label(fact.approver);
    add(tr('预留量','Reserve'),tr(`可用量 − 需要量 ≥ ${fact.reserve} ${fact.unit}`,`Available − required ≥ ${fact.reserve} ${fact.unit}`),fact.id+'.reserve');
    add(label(fact.label),tr(`须写原因。前 ${fact.limit} 次可直接操作，此后每次由${who}批准`,`Give a reason. Each repeat after ${fact.limit} needs approval from ${who}.`),fact.id);
   }else if(fact.kind==='otherAuthor'){
    add(label(fact.label),tr('仅限他人发布的内容','Only on another author’s entry'),fact.id);
   }else if(fact.kind==='handoff'){
    const people=join(fact.requirements.map(f=>label(f.role))),conditions=join(fact.requirements.filter(f=>!f.role).map(f=>label(f.name)));
    const operations=join(fact.requirements.map(f=>label(f.operation)));
    const required=people&&tr(`${people}均须${operations||'完成前一步'}`,`${people} must complete ${operations||'their step'}`);
    add(label(fact.label),[required,conditions].filter(Boolean).join(tr('，且',', and ')),fact.id);
    more.push(`${label(fact.label)} · ${join(fact.requirements.map(f=>label(f.name)))}`);
   }else if(fact.kind==='window'){
    const amount=fact.minutes%60?tr(`${fact.minutes} 分钟`,`${fact.minutes} minutes`):tr(`${fact.minutes/60} 小时`,`${fact.minutes/60} hours`);
    add(tr(fact.label,'Time limit'),tr(`满 ${amount}失效`,`Expires after ${amount}`),fact.id);
   }else if(fact.kind==='calendarGate'){
    if(displayedGates.has(fact.id))continue;
    displayedGates.add(fact.id);
    const date=label(fact.field),days=fact.offset;
    const timing=fact.includeStart
     ?tr(`${date}算第 1 天，最早第 ${days+1} 天。`,`Counting ${date} as day 1, no earlier than day ${days+1}.`)
     :days===0?tr(`最早在${date}当天。`,`No earlier than ${date}.`)
     :tr(`最早在${date}的 ${days} 天后。`,`No earlier than ${days} ${days===1?'day':'days'} after ${date}.`);
    add(label(fact.label),timing,fact.id);
   }else if(fact.kind==='calculation'){
    add(label(fact.label),linkedFormulaText(fact,label,tr),fact.id);
   }else if(fact.kind==='invariant'){
    if(trial.businessCheck?.checks?.some(c=>c.path==='quantityRange'&&c.subjectKey===trial.businessCheck.subjectKey))more.push(fact.label);
    else add(tr('规则','Rule'),fact.label,fact.id);
   }else if(fact.kind==='guard'){
    if(fact.hint&&hints.size<2&&!hints.has(fact.actionId)){
      add(tr('原型提示','Prototype hint'),`${label(fact.label)} · ${fact.message}`,fact.id);
      hints.add(fact.actionId);
    }else more.push(`${label(fact.label)} · ${fact.message}`);
   }else if(fact.tokens) add(label(fact.label),fact.tokens.map(token=>typeof token==='string'?token:label(token.name)).join(''),fact.id);
  }
  for(const table of trial.linkedRecords?.tables??[]){
   if(table.links.some(link=>link.emptyOnly)){
    const root=queries.find(q=>q.id===table.queryId),children=table.related.map(item=>label(queries.find(q=>q.id===item.queryId)?.name)).filter(Boolean);
    if(root&&children.length)add(label(root.name),tr(`还有${children.join('、')}时不能删除。`,`Cannot delete while it contains ${children.join(', ')}.`),'empty.'+table.queryId);
   }
   const cap=table.capacity;
   if(!cap)continue;
   const parent=queries.find(q=>q.id===table.queryId),child=queries.find(q=>q.id===cap.child);
   const caption=(q,id)=>label(q?.columns?.find(c=>c.id===id)?.name);
   const limit=cap.limit??caption(parent,cap.limitField);
   const quantity=cap.sum?caption(child,cap.sum):tr('记录数','entries');
   if(!limit||!quantity||!parent||!child)continue;
   const except=cap.excludeFlag&&caption(child,cap.excludeFlag);
   add(label(parent.name),`${label(child.name)} · ${quantity} ≤ ${limit}`+(except?tr(`，不计「${except}」`,` excluding ${except}`):''),'capacity.'+table.queryId);
  }
 }
 const report=trial.businessCheck;
 if(report){
  const policy=report.publication;
  const expected=new Set(report.cases??[]);
  const observed=(report.checks??[]).filter(c=>report.subjectKey&&c.subjectKey===report.subjectKey&&expected.has(c.caseId));
  const verified=[];
  for(const id of expected){
    const results=observed.filter(c=>c.caseId===id);
    if(results.length===1)verified.push(results[0]);
  }
  const incomplete=!expected.size||verified.length!==expected.size||expected.size!==report.cases.length;
  if(policy){
   const author=label(policy.author),reviewer=label(policy.reviewer),item=label(policy.item)||tr('内容','entry');
   const checks=verified.filter(c=>['list','detail','linkedDetail','childWrite','childRead','review'].includes(c.path));
   const failures=checks.filter(c=>c.status==='failed');
   const stages=policy.immediate?['immediate']:['before','after',...(policy.direct?['direct']:policy.reviewedPost?['pending','approved']:[])];
   const untested=incomplete||!checks.some(c=>c.path==='review')||checks.some(c=>!['passed','failed'].includes(c.status))||
     stages.some(stage=>['list','detail'].some(path=>!checks.some(c=>c.stage===stage&&c.path===path)));
   const issue=failures.length||untested;
   if(policy.immediate)add(issue?tr('你的要求','Requested'):tr('可见范围','Visibility'),tr(`${author}发出${item}后，其他人立即可见。`,`${author} submissions are visible to peers immediately.`),'publication');
   else add(issue?tr('你的要求','Requested'):tr('可见范围','Visibility'),tr(`${author}提交的${item}经${reviewer}审核通过后，其他人才能看到。`,`${author} submissions are visible to peers only after ${reviewer} approval.`),'publication');
   if(policy.direct)add(reviewer,tr(`新发的${item}直接可见，原有记录保留原状态。`,'New posts are immediately visible. Existing records keep their status.'),'publication.direct');
   if(policy.reviewedPost)add(reviewer,tr(`新发的${item}也要审核，允许本人审核。`,'New posts require approval. Reviewers can approve their own posts.'),'publication.reviewed');
   const path=x=>x==='list'?tr('列表','list'):x==='detail'?tr('详情','detail'):x==='linkedDetail'?tr('列表内详情','linked detail'):x==='childRead'?tr('关联内容读取','related reads'):x==='childWrite'?tr('关联内容提交','related submissions'):tr('审核操作','review');
   if(failures.length)add(tr('发现偏差','Mismatch'),join(failures.map(c=>tr(`${c.stage==='before'?'审核前':c.stage==='after'?'审核后':c.stage==='direct'?'直发后':''}${path(c.path)}不符合要求`,`${path(c.path)} ${c.stage==='before'?'before approval':c.stage==='after'?'after approval':c.stage==='direct'?'after direct publishing':''}`))),'publication.result');
   else if(untested)add(tr('暂未核实','Unchecked'),checks.some(c=>c.reason==='binding')?tr('还缺少审核或读取规则。','The review or read rule is missing.'):tr('还无法用另一位用户核对可见范围。','The second user’s view could not be checked.'),'publication.result');
   else if(policy.immediate&&checks.length)add(tr('已核对','Verified'),tr('换另一位用户试过了，发出后可立即查看列表和详情。','A second user could open the new entries immediately.'),'publication.result');
   else if(checks.length){
     const result=policy.direct?tr(`另一位${author}只能看到已通过的${item}和${reviewer}新发的${item}。`,`A second ${author} saw approved entries and new posts from ${reviewer} only.`):
       policy.reviewedPost?tr(`另一位${author}只能看到已审核的${item}，${reviewer}的也一样。`,`A second ${author} saw approved entries only, including those by ${reviewer}.`):
       tr(`换另一位${author}试过了，审核前列表和详情都看不到，通过后都能看到。`,`A second ${author} could see the entry in both the list and detail only after approval.`);
     add(tr('已核对','Verified'),result,'publication.result');
   }
   if(untested&&failures.length)more.push(tr('还有部分操作暂未核实。','Some operations remain unchecked.'));
   if(!issue&&!policy.immediate)more.push(tr('在副本中只通过了选中的记录。另一条待审记录仍不可见。','Only the selected entry was approved in the copy. Another pending entry stayed hidden.'));
  }
  for(const c of verified)if(c.path==='summaryAccess'){
    const state=c.status==='passed'?tr('已核对','Verified'):c.status==='failed'?tr('发现偏差','Mismatch'):tr('暂未核实','Unchecked');
    add(state,summaryAccessText(c,t),'rule.summaryAccess');
    if(c.status==='passed'&&c.reviewScope==='group')more.push(tr(`已核对 ${c.probes.groups} 组。同组负责人能审批，其他组负责人尝试审批时被拒绝。`,
      `Checked ${c.probes.groups} groups. Each lead could approve their own records and was refused for other groups.`));
    else if(c.status==='passed')more.push(tr(`已用 ${c.probes.groups} 组相同摘要的记录交叉查看，只通过了选中的一条。`,
      `Checked ${c.probes.groups} groups with identical summaries. Only the selected entry was approved.`));
  }
  // Show the user's request alongside what actually changed, never as a
  // successful independent check. Keep both quotes available in the details.
  const change=report.exampleChange,grouped=new Set();
  if(!incomplete&&change?.independent===false&&change.before==='denied'&&change.after==='allowed'){
    const quote=id=>verified.find(c=>c.caseId===id&&c.path==='unverifiedClause'&&c.status==='unmeasured')?.condition?.quote;
    const old=quote(change.originalCase),asked=quote(change.requestCase);
    if(old&&asked&&change.removed?.includes(old)){
      grouped.add(change.originalCase);grouped.add(change.requestCase);
      add(tr('旧例对照','Earlier example'),tr(`要求：${asked}。旧例中，「${change.action}」原来因「${old}」被拒绝，现在允许。`,
        `Requested: ${asked}. In a prior example “${change.action}” was refused under “${old}” and is now allowed.`),'rule.exampleChange',null,'unmeasured');
      more.push(tr(`旧规则：${change.removed}。仅对照了一组示例，尚未独立核实。`,
        `Earlier rule: ${change.removed}. One example compared, not independently checked.`));
    }
  }
  const unchecked=unique(verified.filter(c=>!grouped.has(c.caseId)&&c.path==='unverifiedClause'&&c.condition?.quote).map(c=>c.condition.quote));
  if(unchecked.length){
    const [first,...rest]=unchecked,short=[...first].length>48;
    const excerpt=short?[...first].slice(0,47).join('')+'…':first;
    const count=rest.length?tr(`，另有 ${rest.length} 条`,` and ${rest.length} more`):'';
    add(tr('暂未核实','Unchecked'),tr(`「${excerpt}」${count}`,`“${excerpt}”${count}`),'rule.unverifiedClause',null,'unmeasured');
    for(const quote of short?unchecked:rest)more.push(tr(`暂未核实：${quote}`,`Unchecked: ${quote}`));
  }
  for(const c of verified)if(c.condition&&c.path!=='unverifiedClause'){
    if(c.path==='sameLabel'){
      if(c.status==='passed')more.push(tr('同名的另一份草稿未改变。','The other draft with the same name was unchanged.'));
      else if(c.reason==='no-label')add(tr('暂未核实','Unchecked'),tr('同名记录是否互不影响，当前没有可比对的名称。','No name field was available to check matching names.'),'rule.sameLabel',null,'unmeasured');
      continue;
    }
    if(c.path==='stageAccess'){
      const policy=c.condition, readers=join(policy.readers.map(label)), author=label(policy.author);
      const reader=policy.readers[c.reader]?label(policy.readers[c.reader]):readers;
      if(c.status==='passed'){
        add(tr('实测','Tested'),tr(`草稿仅本人可见。${policy.release}后${readers}都能${policy.handle}，本人能看到结果。`,
          `Only the author saw the draft. After submission, ${readers} could act and the author saw the result.`),'rule.stageAccess',null,'passed');
        more.push(tr(`另一位${author}始终只看到自己的记录。`,`Another ${author} saw only their own record.`));
        if(policy.readers.length>1)more.push(tr('各自在同一份记录的副本上试办，未测试重复办理。','Each person tried a separate copy. Repeat handling was not tested.'));
      }else if(c.status==='failed'){
        const mismatch={
          'missing-permission':tr(`${reader}没有${policy.handle}权限。`,`${reader} could not perform this action.`),
          'extra-reader':tr('另一个角色也看到了草稿。','An additional role saw the draft.'),
          'no-change':tr(`执行${c.at==='release'?policy.release:policy.handle}后记录没有变化。`,'The action did not change the record.'),
          'unexpected-write':tr('操作被拒绝，记录却发生了变化。','A rejected action changed records.'),
          'unexpected-denial':tr(`执行${c.at==='release'?policy.release:policy.handle}时被拒绝。`,'An expected action was refused.'),
          'readback':tr('界面读到的内容与保存的不一致。','The result differed from the saved record.'),
          'draft-read':tr(`${reader}提前看到了草稿。`,`${reader} saw a draft before submission.`),
          'early-action':tr(`${reader}可以提前${policy.handle}草稿。`,`${reader} could act on an unsubmitted draft.`),
          'peer-read':tr(`另一位${author}看到的记录不符合要求。`,`Another ${author} saw the wrong records.`),
          'author-read':tr('本人看到的记录不符合要求。','The author saw the wrong records.'),
          'release-read':tr(`${policy.release}后${reader}看到的记录不对。`,`${reader} saw the wrong records after submission.`),
          'owner-result':tr(`本人没有看到${reader}填写的结果。`,`The author did not see the result entered by ${reader}.`),
          'wrong-target':tr('同时改动了另一份记录。','Another record changed too.'),
        }[c.reason];
        add(tr('发现偏差','Mismatch'),mismatch||tr('提交、办理或查看结果时与预期不符。','The handoff or readback did not work as expected.'),'rule.stageAccess',null,'failed');
      }else add(tr('暂未核实','Unchecked'),tr(`草稿和${policy.release}后的可见范围`,`Who can see drafts and submissions`),'rule.stageAccess',null,'unmeasured');
      continue;
    }
    if(c.reason==='quantity-blocked'&&verified.some(r=>r.path==='quantityRange'&&r.status==='failed')){
      const title=outcomeText(c,tr);
      more.push(tr(`数量被拒，${title}暂未核实。`,`${title} remains unchecked because a valid quantity was blocked.`));continue;
    }
    const text=outcomeText(c,tr);
    if(text)add(c.status==='failed'?tr('发现偏差','Mismatch'):c.status==='passed'?tr('已核对','Verified'):tr('暂未核实','Unchecked'),text,'rule.'+c.path,null,c.status);
  }
  const captions={self:tr('不能对自己提交的内容操作','Cannot act on own entries'),duplicate:tr('每人对每条内容限一次','Once per person per entry'),owner:tr('仅作者可更改状态','Only the author can change the status'),uniqueNumber:tr('业务编号不能重复','Record numbers must be unique'),minimum:tr('起送金额','Minimum order'),waiver:tr('雨天免运费','Free delivery on rainy days')};
  for(const c of verified)if(captions[c.path]){
    const state=c.status==='failed'?tr('发现偏差','Mismatch'):c.status==='passed'?tr('已核对','Verified'):
      c.bound||c.reason==='no-receipt'||['minimum','waiver'].includes(c.path)?tr('暂未核实','Unchecked'):tr('未落实','Missing');
    const caption=c.scope==='workspace'?tr('每人总共限一次','Once per person across all entries'):captions[c.path];
    const mismatch=c.reason==='scope'?c.scope==='workspace'?tr('换一条记录仍能再次提交','A second entry was also accepted'):tr('换一条记录也被拒绝了','A different entry was also blocked'):
      c.reason==='other-person'?tr('另一位用户也被拒绝了','A different user was also blocked'):
      c.reason==='repeat'?tr('同一条记录可以重复提交','The same entry was accepted twice'):
      c.reason==='missing-action'?tr('没有找到对应操作','No matching action'):'';
    const title=c.removal?tr('仅作者能删除，原记录保留。','Only the author can delete an entry. The data is retained.'):zh&&c.description?c.description:caption;
    if(c.removal&&c.status==='passed')more.push(c.removal.children?tr('同名记录不受影响，关联内容不再可见，也不能继续添加。','Matching entries remain intact. Related records are hidden and cannot be added to.'):
      tr('同名的另一条记录不受影响。','The other matching entry remains intact.'));
    add(state,mismatch?`${title} · ${mismatch}`:title,`rule.${c.path}`);
    if(c.probes?.otherPerson&&c.status==='passed')more.push(tr(`试过同一人重复提交、换一条记录和换一位用户。换记录后${c.scope==='workspace'?'仍被拒绝':'可以提交'}，另一位用户可以提交。`,
      `Repeated submission was blocked. A different entry was ${c.scope==='workspace'?'blocked':'accepted'} and a different user could submit.`));
  }
  if(!policy&&incomplete)add(tr('暂未核实','Unchecked'),tr('本版的核对记录不完整。','Verification is incomplete for this revision.'),'rule.incomplete');
 }
 if(!p&&!trial.businessCheck&&trial.flowCheck?.scenarios?.length&&!trial.flowCheck.scenarios.some(s=>s.independent)){
  more.push(tr('当前仅回放了示例，尚未独立核对业务结果，请在右侧按实际情形试用。','Only declared examples were replayed. Independent verification is pending — test your own cases on the right.'));
 }
 if(trial.contract?.version==='rdl/2'){
  const pending=rows.filter(r=>r.checkStatus==='unmeasured');
  if(pending.length>1){
   const index=rows.indexOf(pending[0]);
   for(const r of pending){more.push(`${r.label} · ${r.text}`);rows.splice(rows.indexOf(r),1);}
   rows.splice(index,0,{key:'rule.pending',label:tr('暂未核实','Unchecked'),text:tr('部分要求仍待试用验证','Some requirements still need verification'),checkStatus:'unmeasured'});
  }
 }
 if(!rows.length)return null;
 if(guide?.fields?.length)more.push(...guide.fields.map(f=>`${f.label} · ${f.description}`));
 return {rows,more:unique(more)};
}

// Read-only handoff. Use the same role, rule and trial-check wording as the
// conversation. Do not pass the trial, selected records or a sign-off flag.
export function linkedReviewSummary(trial,working,t){
 if(trial?.contract?.version!=='rdl/2'||!trial.linkedRecords||!sameStudioWorking(trial.working,working))return null;
 const summary=projectUnderstanding(trial,working,t);
 if(!summary)return null;
 const queries=trial.definition?.queries??trial.queries??[];
 const objects=[...new Set(queries.map(q=>relationCaption(q.name,t)).filter(Boolean))];
 return {objects,rows:summary.rows.map(({label,text})=>({label,text}))};
}

// Project only readable business statements from a frozen specification.
// There is no trial data, participant context or current project involved.
export function historicalUnderstanding(plan,working){
 if(!['interval','sequenceFlow','sharedDraft','stockFlow','partsLoan','pairedNotes','grid','pulse','worksheet','flow','register','reviewForm','transfer','handoff'].includes(plan?.kind)&&!plan?.splitTotal)return;
 if(!working?.hash)return;
 const trial={surface:{plan},working},lines={};
 for(const locale of ['zh-CN','en']){
   const summary=projectUnderstanding(trial,working,{locale});
   if(!summary?.rows?.length)return;
   lines[locale]=summary.rows.map(({label,text})=>({label,text}));
   for(const text of summary.more)lines[locale].push({detail:true,text});
 }
 return lines;
}

// Only summarize the observed condition. Success here is not approval of the project.
function outcomeText(row,tr){
 const c=row.condition, {path,reason,at}=row;
 const title={calendarBoundary:tr('日期限制','Date restriction'),calendarHistory:tr('旧记录','Earlier entries'),
  quantityBoundary:tr('数量限制','Quantity restriction'),quantityRange:tr('单笔数量限制','Quantity per entry'),
  singleCompletion:tr('重复办理','Repeat action'),unitRate:tr('按量收费','Unit price'),
  timeChargeHistory:tr('旧账和未结单','Existing bills'),timeCharge:tr('按实际时长计费','Usage charge'),releaseWindow:tr('提前离场后的预约','Early checkout')}[path];
 if(!title||!c)return;
 if(path==='quantityRange'&&c.conflict)return tr('单笔数量限制互相冲突或没有可试的正整数。','The limits conflict or leave no positive quantity to try.');
 if(row.status==='unmeasured')return reason==='undetermined'&&path==='releaseWindow'&&c.policy==='unknown'
   ?tr('提前离场后是否释放时段尚未决定。','Early release has not been decided.') : title;
 const units=n=>tr(`${n} ${c.unit}`,`${n} ${n===1?'unit':'units'}`);
 const day=n=>c.includeStart?tr(`第 ${n} 天`,`day ${n}`):tr(`${n} 天后`,`after ${n} days`);
 const boundary=n=>path==='quantityBoundary'?tr(`${n} ${c.unit}`,`${n} units`):day(n);
 const clock=m=>`${Math.floor(m/60)}:${String(m%60).padStart(2,'0')}`;
 const edge=871+c.gap,limit=c.days??c.limit;
 if(row.status==='passed'){
   switch(path){
    case 'calendarBoundary':case 'quantityBoundary':return tr(`${boundary(limit-1)}被拦下，${boundary(limit)}可以${c.action}。`,`${title}: blocked ${boundary(limit-1)}, allowed ${boundary(limit)}.`);
    case 'calendarHistory':return c.pending==='original'?tr(`旧待办仍按 ${c.previous.days} 天，已办记录没变。`,`Earlier pending entries kept the ${c.previous.days}-day rule. Completed entries stayed unchanged.`):tr(`旧待办按 ${c.days} 天重判，已办记录没变。`,`Earlier pending entries use ${c.days} days. Completed entries stayed unchanged.`);
    case 'unitRate':return c.samples.map((n,i)=>{
      const amount=i?row.probes.second:row.probes.first;
      return tr(`${units(n)}收 ${amount} 元`,`${units(n)}: ¥${amount}`);
    }).join(tr('，','. '))+tr('。','.');
    case 'quantityRange':{
      const blocked=[...(c.min!==undefined?[c.min-1]:[]),...(c.max!==undefined?[c.max+1]:[])].map(units).join(tr('、',' and '));
      const allowed=[c.min,c.max].filter((n,i,a)=>n!==undefined&&a.indexOf(n)===i).map(units).join(tr('、',' and '));
      return tr(`${allowed}可办理，${blocked}被拦下。`,`Allowed ${allowed}, blocked ${blocked}.`);
    }
    case 'singleCompletion':return tr(`同一笔不能重复${c.stages[2]}，另一笔可以。`,'A repeat was blocked. A separate entry succeeded.');
    case 'timeChargeHistory':return tr(`同样用 ${c.block+1} 分钟，已结的仍是 ${row.probes.completed} 元，旧的未结单收 ${row.probes.pending} 元。`,
      `For ${c.block+1} min, a settled bill stayed at ¥${row.probes.completed}; an earlier open entry cost ¥${row.probes.pending}.`);
    case 'timeCharge':return tr(`${c.block} 分钟收 ${row.probes.first} 元，${c.block+1} 分钟收 ${row.probes.second} 元。`,`${c.block} min: ¥${row.probes.first}. ${c.block+1} min: ¥${row.probes.second}.`);
    case 'releaseWindow':return c.policy==='keep'?tr(`14:31 提前离场，${clock(edge)} 仍不可约。`,`Checked out early at 14:31. Still reserved at ${clock(edge)}.`):
      tr(`14:31 离场，${clock(edge-1)} 不可约，${clock(edge)} 可约。`,`Left at 14:31. Blocked at ${clock(edge-1)}, available at ${clock(edge)}.`);
   }
 }
 if(reason==='manual-duration')return tr('只能填用时，没有按要求记录实际时刻。','Only elapsed minutes can be entered, not the requested clock times.');
 if(reason==='manual-clock')return tr('未按实际日期判断，到期限制不可靠。','The cutoff does not use the system date.');
 if(reason==='unexpected-write')return tr(`${title}：拒绝后记录仍变了。`,`${title}: a rejected action changed the records.`);
 if(reason==='wrong-target')return tr(`${title}：另一条记录也被改了。`,`${title}: another entry changed.`);
 if(reason==='amount'){
   if(path==='timeChargeHistory'){
     const n=c.block+Number(at==='pending'),price=(c.pending==='original'?c.previous.rate:c.rate)*(at==='pending'?2:1);
     return tr(`旧未结单用 ${n} 分钟应收 ${price} 元，实际为 ${row.probes[at]} 元。`,`Open entry, ${n} min: expected ¥${price}, got ¥${row.probes[at]}.`);
   }
   const n=path==='unitRate'?c.samples[Number(at==='second')]:c.block+Number(at==='second');
   const expected=path==='unitRate'?n*c.rate:c.rate*(at==='first'?1:2);
   return tr(`${n} ${c.unit??'分钟'}应收 ${expected} 元，实际为 ${row.probes[at]} 元。`,`${c.unit?units(n):n+' min'}: expected ¥${expected}, got ¥${row.probes[at]}.`);
 }
 if(reason==='unexpected-permission'||reason==='unexpected-denial'){
   if(path==='calendarHistory')return c.pending==='original'?tr('旧待办没有沿用原规则。','Earlier pending entries did not keep the original rule.'):tr('旧待办未按新规则办理。','Earlier pending entries did not follow the new rule.');
   if(at==='repeat'||at==='changed')return tr(`同一笔可以重复${c.stages[2]}。`,'The same entry was accepted twice.');
   if(at==='another')return tr('换一笔也被拦下了。','A separate entry was also blocked.');
   if(at==='prepare')return tr('无法进入下一步。','The intermediate step was blocked.');
   if(c.samples&&['above','below','first','second'].includes(at)){
     const n=at==='above'?c.max+1:at==='below'?c.min-1:c.samples[Number(at==='second')];
     return reason==='unexpected-permission'?tr(`${units(n)}本应拦下，实际放行了。`,`${units(n)} should have been blocked but were accepted.`):
       tr(`${units(n)}本应放行，实际被拦下。`,`${units(n)} should have been accepted but were blocked.`);
   }
   if(at==='skip')return tr('可以跳过中间步骤直接办理。','The intermediate step can be skipped.');
   if(at==='zero')return tr('数量为 0 也可以结算。','A zero quantity was accepted.');
   const when=path==='releaseWindow'?clock(({before:edge-1,after:edge,beforeEnd:929,cleaning:929+c.gap,available:(c.policy==='keep'?930:990)+c.gap})[at]):
      at==='tomorrow'?tr('同一笔到期后','The same entry on its due date'):limit?boundary(limit+({early:-1,later:1}[at]??0)):title;
   return reason==='unexpected-permission'?tr(`${when} 本应拦下，实际放行了。`,`${when}: allowed too early.`):tr(`${when} 本应放行，实际被拦下。`,`${when}: unexpectedly blocked.`);
 }
 return tr(`${title}：${reason==='no-change'?'操作成功后记录没有变化。':reason==='automatic'?'尚未操作，状态已改变。':'重新查看时，结果与要求不符。'}`,
   `${title}: the resulting records did not match the request.`);
}
