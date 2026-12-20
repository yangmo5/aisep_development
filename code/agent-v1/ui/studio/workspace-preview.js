import {comparisonText,previewChangeText} from './preview-impact.js';
import {isWorkingCopyChange} from '../shared/linked-display.js';
// The comparison points at an isolated trial. The accepted version only ever
// receives the reviewed rule, even after trying several commands in the copy.
const storageKey=({project,working})=>`aisep.comparison:${project}:${working.hash}`;
export function savedComparison(identity){
  try{
    const value=JSON.parse(sessionStorage.getItem(storageKey(identity)));
    const base=value?.data?.basis,trial=identity.trial;
    if(!base||base.roleId!==trial?.roleId||base.participant!==trial?.participant||base.worldHash!==trial?.worldHash)return null;
    if(value?.data?.comparison?.startsWith('preview-')&&isWorkingCopyChange(value.data.rule?.kind)&&value.text)return value;
  }catch{/* A browser can block storage. Previewing still works. */}
  return null;
}
function describe(data,tr,text,trial){
  const {impact:i,rule:{limit},checks}=data;
  if(data.rule.kind==='composable')return previewChangeText(data,tr);
  if(data.rule.kind==='activity'){
    const msg=tr(data.rule.summary?.zh||`已准备好「${data.rule.plan?.title?.zh||'活动配置'}」的修改预览。`,data.rule.summary?.en||`Preview updated for ${data.rule.plan?.title?.en||'activity tracker'}.`);
    const lines=[
      i.rows!=null?tr(`已保留现有的 ${i.rows} 条记录。`,`Preserved all ${i.rows} existing entries.`):null,
      i.minutes?tr(`提醒间隔：每 ${i.minutes} 分钟（页内倒计时，需要时可开启或调分钟数）。`,`Reminder: every ${i.minutes} min (in-page countdown, toggleable anytime).`):null,
      tr(`已在副本回放 ${checks.count} 个场景。`,`Replayed ${checks.count} scenarios in the copy.`),
    ].filter(Boolean);
    return {message:msg+'\n\n'+tr('你可以在右侧先试用，点击「采用变更」才会正式更新当前原型。','Try it in the preview on the right, then click “Apply change” to commit.'),lines};
  }
  if(data.rule.kind==='repeat'){
    const {limit,reserve,unit,verb}=data.rule;
    return {message:tr(`先试一次${verb}。每次手填可用量和需要量，剩余至少 ${reserve} ${unit}。失败后要写原因，前 ${limit} 次可直接${verb}，之后每次都要单独批准。`,
      `Try a repeat. Enter available and required quantities each time, leaving ${reserve} ${unit} in reserve. Include a reason. After ${limit} repeats each further attempt needs separate approval.`),
      lines:[tr(`已在副本核对 ${checks.count} 个场景。旧任务从 0 次开始计数。`,`Checked ${checks.count} scenarios. Prior jobs start at zero repeats.`)]};
  }
  if(data.rule.kind==='transaction'){
    const {fee,label,start,minutes}=data.rule;
    const duration=minutes%60?tr(`${minutes} 分钟`,`${minutes} minutes`):tr(`${minutes/60} 小时`,`${minutes/60} hours`);
    const facts=[fee!=null&&tr(`新单的${label}改为 ${fee} 元`,`New entries use a fixed fee of ${fee} CNY`),
      start&&tr(`从${start}起满 ${duration} 就不能再确认`,`Confirmation expires after ${duration}`)].filter(Boolean);
    return {message:tr(`我在副本里试了这次修改。${facts.join('，')}。旧单金额保留。你可以在右侧试一笔新单。`,`Try a new entry in the preview. ${facts.join('. ')}. Existing amounts stay unchanged.`),
      lines:[tr(`副本已回放 ${checks.count} 个场景。`,`Replayed ${checks.count} scenarios in the copy.`)]};
  }
  if(data.rule.kind==='flow'){
    const {search,layout,accent,submitKey}=data.rule.changes;
    const changes=[accent&&tr('调整了主题色','updated the theme'),layout&&tr('调整了记录布局','changed the layout'),
      search!=null&&(search?tr('增加了当前内容搜索','added local search'):tr('隐藏了搜索框','hid the search box')),
      submitKey&&tr(`发送快捷键改为 ${submitKey==='ctrlEnter'?'Ctrl + ':''}Enter`,`set ${submitKey==='ctrlEnter'?'Ctrl + ':''}Enter to send`)].filter(Boolean);
    return {message:tr(`我在副本里${changes.join('，')}。可以直接试，原来的内容会保留。`,`In the preview I ${changes.join(', ')}. Try it here. Your original records are preserved.`),
      lines:[tr(`当前身份能看到 ${i.count} 条记录。`,`This user can see ${i.count} records.`),tr(`回放了 ${checks.count} 个场景。`,`Replayed ${checks.count} scenarios.`)]};
  }
  if(data.rule.kind==='visual')return {message:tr(`我用当前可见的${i.parent}做了一份新视图。你可以在副本里试试搜索或添加记录，看看图上的结果会不会跟着变。` ,`I built this view from the visible ${i.parent} records. Try searching or adding a record in the copy to check the result.`),
    lines:[tr('视图只读当前结果。录入、保存和规则检查仍由原型执行。','This view reads the current results. The prototype still handles all writes and rules.'),tr(`已回放 ${checks.count} 个原有操作场景。`,`Replayed ${checks.count} existing scenarios.`)]};
  if(data.rule.removal){
    const item=data.rule.removal.item;
    return {message:tr(`只有作者能删除自己的${item}。删除后，${item}和关联内容会一起隐藏，原记录保留。可以切换身份，试试同名的两条记录。`,
      `Only the author can delete their own ${item}. The entry and its related records disappear from view. The data is retained. Try switching users with two matching entries.`),
      lines:[tr('副本里的删除不会带回原型。','Deletions in this copy stay here.')]};
  }
  if(data.rule.publication){
    const p=data.rule.publication;
    const message=p.type==='reviewedPost'?tr(`${p.reviewer}也能发布。新内容要先审核，允许本人审核。`,'Reviewers may post. Their posts require approval and they may approve their own posts.'):p.type==='immediate'?tr(`${p.author}发出${p.item}后立即可见。${p.reviewer}可以查看，具体管理操作还没有定。`,`Posts are visible immediately. ${p.reviewer} can view them. Management actions are still open.`):p.type==='direct'?tr(`${p.reviewer}新发的内容直接可见。之前的记录不会因此自动通过。`,`New posts from ${p.reviewer} are immediately visible. Earlier posts keep their status.`):
      tr(`我把原来的成员作为${p.author}，加了${p.reviewer}审核。之前发的${i.parent}先保留为待审，切换身份就能试。`,`The original members are now ${p.author}. Earlier entries are pending review by ${p.reviewer}. Switch users to try it.`);
    return {message,lines:[tr('采用后才会更新当前原型，副本里的试填和审核不会带回。','Applying changes keeps the rules, without test entries or approvals.')]};
  }
  if(data.rule.kind==='rules'){
    return {message:tr(`我在副本里更新了「${i.parent}」的协作规则。原有记录都保留，你可以直接切换身份试试操作和拦截效果。`,`I updated the collaboration rules for ${i.parent} in the copy. Existing records stay intact; switch users to test allowed and denied actions.`),
      lines:[tr(`已保留现有的 ${i.groups} 条主记录。`,`Preserved ${i.groups} existing primary records.`),tr(`回放了 ${checks.count} 个场景，核对新规则和边界拒绝。`,`Replayed ${checks.count} scenarios, including rule enforcement and rejections.`)]};
  }
  if(data.rule.kind==='design'){
    const layout=data.rule.layout==='cards'?tr('卡片','cards'):tr('列表','a list');
    const group=i.groupBy?tr(`，按「${i.groupBy}」分组`,`, grouped by ${i.groupBy}`):'';
    return {message:tr(`右侧已经用现有的 ${i.groups} 条记录排成${layout}${group}。可以点开一条，看看常用信息是否方便找。\n\n采用后只改显示方式，原来的业务规则和记录都会保留。`,`The preview shows your ${i.groups} records as ${layout}${group}. Open a record and check that the information you need is easy to find.\n\nApplying this changes only the layout. Your records and business rules stay in place.`),
      lines:[tr(`已按当前身份读取${i.parent}。`,`Loaded ${i.parent} for the current role.`),tr(`原来的 ${checks.count} 个操作场景均通过。`,`All ${checks.count} existing scenarios passed.`)]};
  }
  const unit=text.match(/(?:\d+|[一二两三四五六七八九十]+)\s*([件条张台位名份人])/u)?.[1]??'条';
  const table=trial?.linkedRecords?.tables[0],rows=table?.capacity?.rows??[];
  // Mention an identifier only when the list itself shows it for a duplicate.
  const field=table?.columns.find(k=>/^f\d+$/.test(k));
  const named=i.groups!==2?[]:rows.filter(row=>typeof row.key==='string'&&/^[A-Za-z0-9_-]{1,10}$/.test(row.key)&&field&&table.rows.filter(r=>r[field]===table.rows.find(a=>a[table.key]===row.key)?.[field]).length>1);
  const full=named.find(r=>r.used>limit),free=named.find(r=>r.used<limit);
  const lead=tr(`我把${i.child}的上限设成了每个${i.parent} ${limit} ${unit}，先在副本里试了一遍。`,`I tried a limit of ${limit} ${i.child} per ${i.parent}. `);
  if(full&&free&&i.groups===2){
    const summary=tr(`${full.key} 里原有的 ${full.used} ${unit}都保留了。它已经超过新上限，能查看，不能再加。\n\n${free.key} 还有 ${limit-free.used} 个空位。你可以在右侧把它填满，再试一次，看看拦截的时机对不对。`,`All ${full.used} existing records in ${full.key} are retained. It is over the new limit, so you can read it but cannot add more.\n\n${free.key} has ${limit-free.used} spaces left. Fill it in the copy, then try adding another.`);
    return {message:summary,lines:[tr(`已按每个${i.parent}最多 ${limit} ${unit}核对，${i.total} 条旧记录都在。`,`Checked the limit of ${limit} per ${i.parent}. All ${i.total} records remain.`),tr(`回放了 ${checks.count} 个场景，确认满额拒绝且各组独立。`,`Replayed ${checks.count} scenarios, including rejection at capacity and independent groups.`)]};
  }
  const count=tr(`现有 ${i.total} 条记录都保留。`,`All ${i.total} existing records stay. `);
  const impact=i.over?tr(`有 ${i.over} 组已超上限，可以查看，不能再加。`,`${i.over} groups are over the limit. You can still read them, but cannot add more. `):'';
  const tryIt=i.available?tr(`还有 ${i.available} 组有空位，可以在右侧试着填满，再加一次看看。`,`Try filling one of the ${i.available} groups with room, then add one more.`):tr('右侧是副本，可以放心试填。','Try it in the copy on the right.');
  return {message:lead+count+impact+'\n\n'+tryIt,lines:[tr(`复制了当前可见的 ${i.groups} 组记录。`,`Copied ${i.groups} visible groups.`),tr(`回放了 ${checks.count} 个场景，核对了满额拒绝和不同组互不影响。`,`Replayed ${checks.count} scenarios, including rejection at capacity and independent groups.`),tr('只在采用后更新规则。试填内容不会带回。','Only the rule is applied. Test entries stay in the copy.')]};
}
export async function previewWorkspace({identity,text,saved,building=()=>null,reload,kind,api,url,el,button,tr,chat,view,host,translation,current,mount,refresh,update,report,analyze}){
  if(identity.rulePreview)return;
  const {revision,hash}=identity.working,working={revision,hash},key=storageKey(identity);
  const requestId=saved?.requestId??'apply.'+crypto.randomUUID();
  const visual=kind==='visual',controller=new AbortController();
  const reply=chat.beginPreview(text,saved?.time,visual?'drawing':'preview');
  let instance,panel,done=false,busy=false,ready=false;
  const valid=()=>!done&&current();
  function close(reason){
    if(done)return;
    done=true;if(!busy)controller.abort();instance?.destroy?.();panel?.remove();identity.rulePreview=null;
    identity.prototypeHost.hidden=false;reply.clear(['discard','error'].includes(reason)||reason==='leave'&&!ready);
    if(reason!=='leave')try{sessionStorage.removeItem(key);}catch{}
    if(current()&&reason!=='leave')update(true);
  }
  identity.rulePreview={close};update();
  const send=body=>api(url+'/linked-display',{method:'POST',body:{working,text,...body},signal:controller.signal});
  if(visual&&!saved){
    panel=el('header',{class:'lr-preview-head'},el('span',{class:'lr-preview-info',text:tr('正在绘制新视图，当前原型仍可使用。','Designing the new view. The current prototype is still available.')}),button(tr('取消','Cancel'),()=>close('discard')));
    host.prepend(panel);
  }
  try{
    const data=saved?.data??await send({mode:'preview'});
    if(!valid())return;
    if(data.unchanged){
      close('unchanged');
      report(tr('当前已限制为仅作者能删除。可以切换身份试试。','Only the author can already delete this entry. Switch users to try it.'),'success');return;
    }
    panel?.remove();
    const design=['design','flow'].includes(data.rule.kind);
    const note=el('div',{class:'lr-preview-info'},el('strong',{text:data.rule.kind==='activity'?tr('试用副本 · 活动与提醒变更','Preview · Activity & reminder update'):data.rule.kind==='repeat'?tr(`试用副本 · ${data.rule.verb}规则`,'Preview · Retry policy'):data.rule.kind==='transaction'?tr('试用副本 · 结算规则','Preview · Transaction rules'):['rules','composable'].includes(data.rule.kind)?tr('试用副本 · 业务规则变更','Preview · Rule change'):visual?tr('试用副本 · 自定义视图','Preview · Custom view'):design?tr('试用副本 · 布局预览','Preview · Layout'):tr(`试用副本 · 每个${data.impact.parent}上限 ${data.rule.limit}`,`Preview · Limit ${data.rule.limit} per ${data.impact.parent}`)}),el('span',{text:tr('尚未采用。原数据保留，试填不带回。','Not applied. Existing records stay. Test entries stay here.')}));
    const discard=button(tr('放弃','Discard'),()=>{if(!busy)close('discard');},{testId:'discard-rule'});
    const apply=button(tr('采用变更','Apply change'),async()=>{
      if(!valid()||busy||!ready||building()||!viewReady||stale)return;
      busy=apply.disabled=discard.disabled=true;
      try{
        const result=await send({mode:'adopt',receipt:data.receipt,requestId});
        if(!valid())return;
        close('apply');await refresh(result,true);
      }catch(error){
        if(!valid())return;
        busy=discard.disabled=false;
        stale=['TRIAL_STALE','EVOLUTION_STALE','EVOLUTION_WORK_STALE'].includes(error.code);
        syncBuild();
        note.lastChild.textContent=stale?tr('工作版已变化，请放弃后重新预览。','Working data changed. Discard this preview and try again.'):error.message;
      }
    },{primary:true,disabled:true,testId:'apply-rule'});
    let viewReady=!visual,viewFailed=false,stale=false,lastBuild;
    const retry=button(tr('重试同步','Retry sync'),()=>reload?.(),{testId:'retry-preview-sync'});
    const originalNote=note.lastChild.textContent;
    let normal=originalNote;
    function syncBuild(){
      const active=building();
      apply.disabled=Boolean(!ready||busy||stale||!viewReady||active);
      retry.hidden=active!=='retry';
      if(active!==lastBuild&&!stale&&!viewFailed){
        const version=typeof active==='string'?active:tr('当前版本','the current version');
        note.lastChild.textContent=active==='retry'?tr('未能读取生成结果。副本已保留，请重试同步。','Could not read the result. Your preview has been saved.'):
          active==='sync'?tr('正在同步生成结果…','Syncing the build result…'):
          active==='processing'?tr('正在核对应用，结束后可以采用。','Finishing the current operation…'):
          active?tr(`正在生成 ${version}。可以先试，生成结束后再采用。`,`Building ${version}. Try changes now and apply once it finishes.`):normal;
        lastBuild=active;
      }
    }
    identity.rulePreview.syncBuild=syncBuild;syncBuild();
    const root=el('div',{class:'studio-prototype'});
    panel=el('section',{class:'lr-preview','data-testid':'rule-preview'},el('header',{class:'lr-preview-head'},note,retry,discard,apply),root);
    identity.rulePreview.working=data.working;
    identity.prototypeHost.hidden=true;host.append(panel);update(true);
    const query=new URLSearchParams({comparison:data.comparison,side:'new'});
    const trialApi=(path,opts)=>{
      if(path.split('?')[0]===url+'/conversation'&&!opts?.method)return api(path,opts);
      if(path.split('?')[0]!==url+'/trials')throw new Error('Unknown trial endpoint');
      return api(path+(path.includes('?')?'&':'?')+query,opts);
    };
    instance=mount({root,project:identity.project,view:{...view,workingDraft:data.working,linkedDisplay:visual?{...view.linkedDisplay,...data.rule,kind:data.rule.child?'count':'layout',plot:null,bars:false,order:null}:design?{...view.linkedDisplay,layout:data.rule.layout,view:data.rule.view}:view.linkedDisplay},translation,previewKey:data.comparison,api:trialApi,
      onVisualReady:visual?ok=>{
        if(!valid())return;
        viewFailed=!ok;viewReady=ok;lastBuild=undefined;syncBuild();
        if(!ok)note.lastChild.textContent=tr('视图无法显示，放弃后可以修改原话重试。','This view could not be displayed. Discard to edit your request.');
      }:null,
      onLoadError:()=>{if(valid()&&!ready){close('error');report(tr('试用副本无法打开，请重新发送。','Could not open the copy. Send the request again.'));}},
      onTrialChanged:trial=>{
        if(!valid())return;
        if(data.rule.kind==='composable'){
          normal=comparisonText(trial.last?.ruleComparison,tr)||originalNote;
          if(!stale&&!busy&&!building())note.lastChild.textContent=normal;
        }
        identity.rulePreview.trial=trial;update();
        if(ready)return;
        ready=true;syncBuild();
        const {message,lines}=describe(data,tr,text,saved?identity.trial:trial);
        const time=reply.finish(message,lines);
        try{sessionStorage.setItem(key,JSON.stringify({text,data,requestId,time}));sessionStorage.setItem('aisep.elapsed:'+data.receipt.candidateId,JSON.stringify(time));}catch{}
      }});
  }catch(error){
    if(!valid())return;
    close('error');
    if(error.code==='EVOLUTION_VIEW_FAILED')report(tr('这次没能画出可用的视图。原型和输入已保留，可以修改要求后再发。','Could not render the view. Edit the preserved request and try again.'));
    else if(kind==='repeat'&&error.code==='EVOLUTION_REQUEST_INVALID')report(tr('还没能明确重试条件。请补充谁来批准、多少次后需要批准，以及每次要预留的数量。旧任务已保留。','Please specify the approver, retry limit and reserve quantity. Existing jobs are unchanged.'));
    else if(error.code==='EVOLUTION_REQUEST_INVALID'&&analyze&&!visual)analyze();
    else if(error.code==='TRIAL_STALE'||error.code==='EVOLUTION_STALE')report(tr('原型已经变化，请刷新后重新预览。','The prototype changed. Refresh to preview the change again.'));
    else if(kind==='transaction')report(tr('本次结算规则未通过试用检查，原有规则和记录已保留。请核对费用和时限后重试。','The proposed transaction failed its checks. Existing records are unchanged. Review the fee and time limit.'));
    else report(error.message);
  }
}
