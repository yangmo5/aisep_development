import {independentStatus} from './independent-status.js';
import {firstTrialStep} from './first-trial-step.js';
import {isGeneratedRequest} from './development-request.js';
// Presentation summaries retain complete source messages for expansion.
export function messagePresentation(value, limit = 400) {
  const full = String(value ?? '');
  if (full.length <= limit + 160) return {preview: full, full, collapsed: false};
  const paragraphs = full.split(/\n\s*\n/u).map(part => part.trim()).filter(Boolean);
  const first = paragraphs.find(part => !/^#{1,6}\s/u.test(part)) || paragraphs[0] || full;
  const preview = first.length > limit ? first.slice(0, limit - 1).trimEnd() + '…' : first;
  return {preview, full, collapsed: true};
}

export function referenceDisplayLabel(reference) {
  return reference?.presentation?.label || reference?.quote || reference?.objectId || 'Selected page';
}

export function statusPresentation(value) {
  const full = String(value ?? '');
  if (/\bENOENT\b/u.test(full)) return {summary: 'Generation failed: a required file was not found.', details: full};
  if (full.length <= 180) return {summary: full, details: ''};
  return {summary: full.slice(0, 157).trimEnd() + '…', details: full};
}

export function questionKind(turn) {
  const {intake,clarification}=turn.result??{};
  if(intake?.schema==='aisep-hci-initial-intake/1')return 'intake';
  if(clarification?.schema==='aisep-recurring-feedback-clarification/2')return 'feedback';
  if(clarification?.code==='IMAGE_EVIDENCE_DESCRIPTION_REQUIRED')return 'images';
  if(clarification?.schema==='aisep-hci-feedback-clarification/1')return 'target';
  return null;
}
// Only a server receipt for this exact turn can turn a question into a read-only answer.
export function receiptFor(turn,turns) {
  const kind=questionKind(turn),{intake,clarification}=turn.result??{};
  if(kind!=='intake' && kind!=='feedback')return;
  return turns.find(reply=>reply.status!=='running' && !reply.result?.unimplemented && reply.answers?.length && (kind==='intake'
    ? intake.confirmedByRequestId && reply.requestId===intake.confirmedByRequestId && (!reply.intakeRequestId||reply.intakeRequestId===intake.requestId)
    : clarification.requestId && !reply.scopeConfirmation && reply.feedbackRequestId===clarification.requestId));
}

// Retain the user's words only for the prototype created by this answer.
// Pending choices, later edits and previous versions stay in the transcript.
export function currentIntakeChoices(turns,project,working) {
  if(!project || !working?.hash || !Number.isInteger(working.revision))return [];
  const index=turns.findLastIndex(turn=>{
    const basis=turn.result?.readiness?.working;
    return turn.status==='prototype' && basis?.hash===working.hash && basis.revision===working.revision;
  });
  const reply=turns[index];
  if(!reply?.intakeRequestId || !reply.requestId || !Array.isArray(reply.answers))return [];
  const question=turns.slice(0,index).find(turn=>turn.requestId===reply.intakeRequestId);
  const card=question?.result?.intake;
  if(card?.projectId!==project || card.requestId!==question.requestId || receiptFor(question,turns)!==reply)return [];
  const answers=new Map(reply.answers.map(a=>[a.questionId,a.text]));
  if(answers.size!==reply.answers.length || !Array.isArray(card.questions))return [];
  const ordered=card.questions.filter(q=>answers.has(q.id)).map(q=>answers.get(q.id));
  return ordered.length===answers.size && ordered.every(text=>typeof text==='string'&&text.trim()) ? ordered : [];
}

// Studio leaves specifications, proposals and receipts in the canvas. Only actual
// answers and a short next action belong in the conversation.
export function studioReply(turn,locale,narrative = text => text) {
  const zh = locale === 'zh-CN';
  const result = turn.result || {};
  if(questionKind(turn))return '';
  if (turn.status === 'prototype') {
    if(result.readiness?.status==='failed')return zh?'有流程还没跑通。右侧标出了需要核对的步骤。':'Some steps failed. Review them in the prototype.';
    if(result.readiness?.businessStatus==='failed')return zh?'试办时发现了和要求不符的地方，具体差异写在下面。':'A trial result differed from your request. See the mismatch below.';
    if (result.trialWork && independentStatus(result.verification).unresolved) return zh
      ? '原型可以试了。还有规则未对齐，项目理解里列出了预期和实际结果。'
      : 'You can try the prototype. Some rules are unresolved. Project understanding shows what differed.';
    if(result.meta?.rules&&result.readiness?.businessStatus==='unmeasured')return zh?'原型可以试了。还没核实的要求，我标在下面了。':'You can try the prototype. I’ve marked what remains unchecked below.';
    const verified = result.readiness?.status === 'passed';
    const flow=result.meta?.surface;
    if(flow?.kind==='grid'&&flow.swap)return zh?
      `先点两个空位，分别填入${flow.subject}。再依次点这两个位置看看变化。${flow.locking?'也可以先锁定一个，再试着调换。':''}`:
      `Fill two positions, then select them one after the other to swap.${flow.locking?' Try locking one before swapping again.':''}`;
    if(flow?.kind==='flow'){
      const first=flow.roles[0].people[0],other=flow.roles.at(-1).people[flow.layout==='thread'?1:0];
      if(flow.layout==='thread')return zh?
        `可以先用${first}的身份，选中${other}发一句话。再从上方切到${other}，打开和${first}的对话就能回复。${flow.groups?'也可以点「'+flow.groups.create+'」试试多人讨论。':''}`:
        `As ${first}, select ${other} and send a message. Switch to ${other} above and open the conversation with ${first} to reply.${flow.groups?' Try “'+flow.groups.create+'” for a group conversation.':''}`;
      const [from,to]=flow.roles,step=flow.steps[0];
      const who=flow.address==='person'?(zh?`选一位${to.name}，`:`pick a ${to.name}, `):'';
      const rule=flow.uniqueOn.length?(zh?`相同的${flow.uniqueOn.join('、')}只能确认一次。`:`Only one decision can claim a given ${flow.uniqueOn.join(', ')}.`):'';
      return zh?`可以先用${from.name}的身份${who}填好${flow.subject}后点「${flow.submit}」。再切到${to.name}试试「${step.action}」，回到${from.name}就能看到结果。${rule}`:
        `As ${from.name}, ${who}fill in the ${flow.subject} and choose “${flow.submit}”. Switch to ${to.name} for “${step.action}”, then return to see the result. ${rule}`.trim();
    }
    if(flow?.kind==='register'){
      const {item,elapsed,calculation,latest,share,history}=flow;
      if(flow.log)return zh?`选一条${item}，点「${flow.log.action}」就能留下日期和操作人。再换个试用身份${flow.log.oncePerDay?'，选另一天':''}补一条，列表会显示次数和最近一次的情况。`:
        `Select a ${item} and choose “${flow.log.action}” to record the date and person. Switch users to add another entry${flow.log.oncePerDay?' on another date':''} and check the count and latest update.`;
      if(elapsed&&calculation)return zh?`输入数值试算${calculation.label}。${elapsed.days} 天的判断会跟着日期变化。${elapsed.action?'选中保存的记录，点「'+elapsed.action+'」可以从今天重新计时。':''}`:
        `Enter the values to preview ${calculation.label}. The date sets the ${elapsed.days}-day check.${elapsed.action?' Use “'+elapsed.action+'” to restart from today.':''}`;
      if(elapsed)return zh?`先录两条${item}，填上不同日期。右边会算出各自过去了多少天，${elapsed.comparison==='gt'?'超过':'满'} ${elapsed.days} 天就会标出「${elapsed.label}」。`:
        `Enter two ${item} records with different dates. The list shows elapsed days and marks “${elapsed.label}” after ${elapsed.comparison==='gt'?'more than':'at least'} ${elapsed.days} days.`;
      if(calculation)return zh?`填好数值就能看到${calculation.label}，不用自己算。${latest?'给同一个对象再记一笔，看看最新结果和之前的记录。':''}`:
        `Enter the values to preview ${calculation.label}.${latest?' Add another entry for the same object and compare it with the previous one.':''}`;
      if(share&&history)return zh?`先登记两个${item}，选不同的状态。切换右上方的试用身份，再修改其中一个，看看${share.label}和修改记录怎么变。`:
        `Create two ${item} records with different choices. Switch trial users and update one to check ${share.label} and its history.`;
    }
    const workspace=result.meta?.workspace;
    if(workspace){
      const {parent,children,start,fields,capacity:c}=workspace;
      if(workspace.sumLabel)return zh?`点「${start}」逐项填${fields[0]}，我会自动算出${workspace.sumLabel}。提交后，换个身份试试能看到什么。`:
        `Use “${start}” to enter the ${fields[0]}. The ${workspace.sumLabel} updates as you type. After submitting, switch roles to see what is shared.`;
      const related=children.join(zh?'、':', ');
      const action=zh?`先点「${start}」${fields?.length?`，填好${fields.slice(0,3).join('、')}`:''}。`:`Start with “${start}”${fields?.length?` and enter ${fields.slice(0,3).join(', ')}`:''}.`;
      const detail=children.length?(zh?`选中${parent}后，只会看到对应的${related}。`:`Select a ${parent} to see its ${related}. Records with the same name stay separate.`):'';
      const limit=c&&(c.limit??(zh?'各自设置的上限':'the individual limit'));
      const rule=c?(zh?`${c.sum?`我会按${parent}分别累计${c.child}的数量，${c.limitField?`上限取自${parent}里填写的数值`:`每个${parent}最多 ${limit}`}。`:`每个${parent}的${c.child}上限是 ${limit}。`}${c.excludeFlag?'已结束的记录不再占用名额。':''}${verified?'我试了刚好达到上限和再加一次，超出的那次没有写入。':''}`:`Each ${parent} has a limit of ${limit} for ${c.child}${c.sum?' by total quantity':''}. ${verified?'I tried filling one group and adding one more. The extra entry was rejected.':''}`):'';
      const drawing=result.meta.deferredView?(zh?'原型现在就能试用。自定义视图的进度会显示在右侧。':'Try the records now. Custom view status appears on the right.'):'';
      const display=result.meta.display;
      if(workspace.removeWhenEmpty)return zh?`${action}${detail}\n\n有${related}的${parent}会保留。你可以建一个空的${parent}，试试两种情况下的删除。`:`${action}${detail}\n\nOnly empty ${parent} entries can be removed. Try one with a ${related} and one without.`;
      const tip=display?.plot?(zh?`右侧的每个点都对应一个${parent}。点进去添加${related}，再回到列表看看图上有什么变化。`:`Select a point to open its ${parent}. Add a ${related} and return to compare the chart.`):
        children.length&&!rule&&!drawing?(zh?`你可以建两个同名的${parent}，只给其中一个添加${related}，再打开另一个看看。`:`Try two ${parent} records with the same name. Add a ${related} to one and check the other.`):'';
      return [action+detail,rule,drawing,tip].filter(Boolean).join('\n\n');
    }
    const step = firstTrialStep(result.meta,zh);
    if (step) return step;
    const plan = result.meta?.collection;
    if (result.meta?.process?.kind==='waitlist')return zh?'试着设一个名额、登记两人，再让第一人退出。':'Try one place and two entries, then withdraw the first.';
    if (result.meta?.promptVersion==='timer/1')return zh?'试试暂停再继续，看看累计时长。':'Pause and resume to check the active time.';
    const hint={
      'download.csv':['添加一条记录，再打开导出的 CSV 看看。','Add a record and check the downloaded CSV.'],
      'download.srt':['试着改一句字幕，再导出 SRT。','Edit a caption and export the SRT.'],
      'navigate.url':['保存网址后，点标题试试。','Save a URL and try its title.'],
      'preview.color':['输入色号就能预览颜色。','Type a hex code to preview the color.'],
      'preview.markdown':['在左边写，右边会实时预览。','Write on the left to see the live preview.'],
      'plot.location':['录入两个坐标，试试点图上的标记。','Add two places and try the markers.'],
      'reveal.card':['添加两张卡片，试试翻面。','Add two cards and try flipping one.'],
    }[plan?.effects?.[0]?.kind];
    if(hint)return hint[zh?0:1];
    if(plan?.compareLimit&&result.meta?.trialView?.ok!==false){
      const count=plan.compareLimit;
      if(result.meta.deferredView)return zh?`添加${plan.record}后，勾选最多 ${count} 条就能对比。${plan.edit?'试着改一个数，先看变化，再决定要不要保存。':''}`:`Select up to ${count} entries to compare them.${plan.edit?' Try editing a value to preview the change before saving.':''}`;
      return zh?`先添加几条${plan.record}，再勾选想比较的记录。一次最多看 ${count} 条。${plan.edit?'试着改一个数，图会跟着变，取消就能回到原来的值。':''}`:`Add a few entries, then select up to ${count} to compare.${plan.edit?' Edit a value to preview the chart. Cancel to restore it.':''}`;
    }
    if (plan?.calculation) return zh ? '试着固定一次结果，再改一个数字看看差额。' : 'Pin a result, then change a number to compare the difference.';
    if (plan?.layout === 'board') return plan.drag === false
      ? (zh ? '可以添加一张卡片，再用状态菜单换列。' : 'Add a card and use the status menu to change columns.')
      : !verified ? (zh ? '添加一张卡片，试试拖到另一列。' : 'Add a card and try dragging it to another column.')
      : (zh ? '看板做好了。添加一张卡片，试试拖到另一列。' : 'The board is ready. Add a card and drag it to another column.');
    if(plan?.record&&plan.fields?.length&&verified){
      const labels=plan.fields.map(f=>f.label).slice(0,3).join(zh?'、':', ');
      return zh?`可以开始记${plan.record}了。先填一条${labels}，再试试搜索刚才的内容。${plan.edit?'点开记录还能继续修改。':''}`:`You can now record ${plan.record}. Try entering ${labels}, then search for the record.${plan.edit?' Open it again to edit it.':''}`;
    }
    if (plan && !verified) return zh ? '试着添加一条记录，看看结果是否符合预期。' : 'Add a record and check the result.';
    if (plan) return zh ? '原型做好了，试着添加一条记录吧。' : 'The prototype is ready. Try adding a record.';
    if (result.meta?.process) return zh ? '可以先试办一笔业务，再切换角色看看下一步。' : 'Try a request, then switch roles to see what happens next.';
    if(result.readiness?.status!=='passed')return zh?'原型可以打开了，先试一下主要流程吧。':'Open the draft and try the main workflow.';
    return zh ? '原型做好了。试试看，有哪里想改？' : 'Try the prototype on the right and tell me what you’d like to change.';
  }
  if (turn.status === 'candidate') return result.proposal?.operation === 'application-environment'
    ? (zh ? '应用方案已准备好，等你核对后再采用。' : 'The app proposal is ready for your review.')
    : (zh ? '右侧可以对比这次修改，尚未采用。' : 'Compare the proposed change on the right. Apply it to update the prototype.');
  if (turn.status === 'adopted') return zh ? '已采用这次修改。' : 'The changes have been applied.';
  const question = result.intake?.questions?.[0];
  if (question) return narrative(question.text || question.title || (zh?'还需要你确认一个选择。':'One decision is still needed.'));
  const blocker = result.blockers?.[0];
  return narrative((turn.status === 'blocked' && blocker?.message) || result.message || result.summary || blocker?.message || '');
}

export function engineeringMessage(event,locale='en',start,execution) {
  const source=start?.payload;
  const version=start?.type==='run_started'&&event.runId&&event.runId===start.runId&&/^V[1-9]\d*$/u.test(source?.businessVersion)&&
    [source.inputHash,source.developmentInputHash].every(h=>/^[a-f0-9]{64}$/u.test(h))?source.businessVersion:'';
  const prefix=version?`${version} · `:'';
  if(isGeneratedRequest(event,start,execution))return {author:'user',text:locale==='zh-CN'?'根据已确认的需求生成应用':'Build the app from the confirmed requirements'};
  if(['deepseek','local','internal'].includes(event.payload?.executor)){
    if(event.type==='run_finished'&&event.payload.executor==='local'&&event.payload.status==='completed'){
      return {author:'assistant',text:prefix+(locale==='zh-CN'?'应用已生成，工程检查通过了。':'The app was built and passed its engineering checks.')};
    }
    // The full executor transcript is rendered in the engineering panel.
    if(event.type==='assistant_message')return null;
    if(event.type==='run_finished'){
      const message={
        completed:['应用生成已完成，等待验收。','Generation completed. Delivery acceptance is pending.'],
        stopped:['已停止生成。','Generation stopped.'],
        failed:['生成未完成，可在工程里查看原因。','Generation failed. Open Engineering for details.'],
      }[event.payload.status];
      if(message)return {author:'assistant',text:prefix+message[locale==='zh-CN'?0:1]};
    }
  }
  const author = ({user_message:'user',assistant_message:'assistant'})[event.type];
  const text = event.payload?.content || event.payload?.text;
  return author && typeof text === 'string' && text.trim() ? {author,text} : null;
}

export function turnDuration(turn){
  const start=Date.parse(turn.startedAt??turn.createdAt),end=Date.parse(turn.finishedAt);
  return Number.isFinite(end-start)&&end>=start?end-start:null;
}
export function workTime(ms,locale,live=false){
  const zh=locale==='zh-CN',seconds=Math.floor(ms/1000),pad=n=>String(n).padStart(2,'0');
  if(live||seconds>=60)return `${pad(Math.floor(seconds/60))}:${pad(seconds%60)}`;
  return zh?`${(ms/1000).toFixed(ms<10000?1:0)} 秒`:`${(ms/1000).toFixed(ms<10000?1:0)}s`;
}
const phases={received:['已收到这条消息','Message received'],intake:['正在梳理需求和需要确认的细节','Reviewing the request and open questions'],
 advice:['正在核对建议的适用条件','Checking when each recommendation applies'],
 feedback:['正在核对这次修改会影响哪些记录和操作','Checking affected records and actions'],question:['正在查阅当前项目，准备回答','Reviewing this project to answer your question'],
 draft:['正在整理原型里的数据和操作','Preparing records and actions'],review:['正在核对原型和原始要求','Checking the draft against the request'],
 install:['正在准备可试用的版本','Preparing the working prototype'],check:['正在回放操作并核对结果','Replaying operations and checking results'],
 preview:['正在用现有记录试验这次变更','Trying the change on a copy'],drawing:['正在设计你要的视图','Designing your custom view'],
 independent:['正在根据原话设计独立检查','Designing independent checks from your request'],
 reviseChecks:['正在修正独立检查的格式','Correcting the independent check format'],
 reviseRules:['正在修正业务规则并重新检查','Revising the rules and checking again'],
 clarify:['正在整理需要你确认的问题','Preparing questions for you'],
 resumeView:['正在沿用已检查的规则','Reusing checked rules'],
 inspectView:['正在浏览器中检查原型','Checking the prototype in a browser'],
 reviseView:['正在修正原型界面','Correcting the prototype interface'],
 submitting:['正在发送需求','Sending your message']};
export function phaseLabel(key,locale){return (phases[key]??phases.received)[locale==='zh-CN'?0:1];}
export function turnSummary(turn,locale){
 const zh=locale==='zh-CN',lines=[],r=turn.result??{},m=r.meta??{},c=m.workspace?.capacity;
 const add=(a,b)=>lines.push(zh?a:b);
 if(m.workspace?.children?.length)add(`已关联${m.workspace.parent}和${m.workspace.children.join('、')}`,`Linked ${m.workspace.parent} to ${m.workspace.children.join(', ')}`);
 if(c&&m.workspace.corrected)add(`首份方案与原话不一致，已按原话补正为每组 ${c.limit}。`,`The first draft missed the stated limit. Corrected it to ${c.limit} per group.`);
 if(m.trialView)add(m.trialView.ok?'已生成只读视图，数据跟随试用记录变化。':'自定义视图未通过检查，已保留原生操作。',m.trialView.ok?'Prepared a read-only view of trial results.':'Custom view unavailable. Native actions remain available.');
 if(r.readiness?.count)add(`回放了 ${r.readiness.count} 个场景，${r.readiness.passed} 个通过。`,`Replayed ${r.readiness.count} scenarios. ${r.readiness.passed} passed.`);
 if(c&&r.readiness?.status==='passed')add('检查了刚好达到上限、超额拒绝和另一组独立登记。','Checked the last available place, rejection without a write, and an independent group.');
 if(!lines.length)for(const {key} of turn.workSteps??[]){if(key!=='received')lines.push(phaseLabel(key,locale).replace(/^正在/u,''));}
 if(r.trialWork){
   const {mode,calls,retries,knownTokens,unknown}=r.trialWork;
   if (r.verification) {
     const {count,unresolved,reasonsDiffer,passed}=independentStatus(r.verification);
     if (r.presentationOnly) add('只调整界面，沿用已有的业务检查结果。','Design only. Reused the existing business checks.');
     else if (unresolved) add(count ? `规则未对齐，独立检查中有 ${count} 项符合预期。` : '规则未对齐。',
       count ? `Unresolved rules. ${count} independent checks matched.` : 'Unresolved rules.');
     else if (reasonsDiffer) add('操作已拒绝，拒绝原因与预期有差异。','The operation was rejected. Rejection reasons differ from expectations.');
     else if (passed) add(`独立检查全部通过（${count}）。`,`All independent checks passed (${count}).`);
   }
   const amount=unknown ? (zh?'用量不完整':'usage incomplete') : `${knownTokens.toLocaleString(zh?'zh-CN':'en-US')} tokens`;
   add(`${mode==='simulated'?'回放或模拟 · ':''}模型调用 ${calls} 次${retries?`（含 ${retries} 次修正）`:''} · ${amount}`,`${mode==='simulated'?'Replay or simulation · ':''}${calls} model call${calls===1?'':'s'}${retries?` (${retries} correction${retries===1?'':'s'})`:''} · ${amount}`);
 }
 return lines;
}

// A short next action for adopted changes. Use the event's own parameters.
export function adjustmentReply({kind,name,size}={},locale){
  const zh=locale==='zh-CN';
  switch(kind){
    case 'reverseView':return zh?'这一版增加了「对面视角」。切换方向时，位置编号和人员安排保持不变。':'This version added “Opposite view”. Changing direction keeps each assignment and position number intact.';
    case 'perUnit':return zh?`这一版在每项结果旁增加了${name}数。换算时，1 ${name}相当于原单位的 ${size}。`:`This version added a conversion beside each result. One ${name} was set to ${size} original units.`;
    case 'group':return zh?`这一版增加了「${name}」。各场次的位置安排彼此独立。`:`This version added “${name}” as a separate session with its own assignments.`;
    case 'union':return zh?'这一版增加了不重复时长。同一份音频里重叠的部分只算一次。':'This version added unique duration. Overlapping clips from the same recording count once.';
    case 'release':return zh?'这一版可以单独取消预留。取消后可以重新安排，历史记录仍保留。':'This version added cancellation. Releasing a reservation preserves its history.';
    case 'copyList':return zh?'这一版增加了复制清单的功能。修改副本不会改变原清单。':'This version added independent copies of lists. Editing a copy leaves the original unchanged.';
    case 'compareTargets':return zh?'这一版可以并排比较两个目标数量。两列都按原始用量换算。':'This version added a side-by-side comparison of two targets based on the original amounts.';
    case 'singlePrint':return zh?'这一版可以单独补打选中的一条记录。':'This version added reprinting for a single selected record.';
    case 'sum':return zh?'这一版可以逐条选择是否计入合计。默认全部计入。':'This version added a choice of entries to include in the total. All entries started included.';
  }
}
