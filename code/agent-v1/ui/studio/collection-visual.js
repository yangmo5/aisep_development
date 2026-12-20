import {worksheetFormula} from './trial-guide.js';
import {mountPrototypeView} from './prototype-view-host.js';
import {displayColumns,displayRows} from '../shared/collection-view.js';

// No write capability is available to generated list views. Each filtered result,
// identity change or remount revokes the preceding worker, including pending reads.
// Plain comparison values are useful while a custom chart is being designed.
// They use exactly the current projection, including the unsaved preview.
function comparisonValues(container,plan,visible,tr,status){
  const node=(tag,text)=>{const el=document.createElement(tag);if(text!=null)el.textContent=text;return el;};
  container.replaceChildren();
  if(status){
    const note=node('p',status);note.setAttribute('role','status');note.className='cp-chart-status';container.append(note);
  }
  if(!plan.compareLimit||!visible.length)return;
  const columns=displayColumns(plan),rows=displayRows(columns,visible),name=columns.find(c=>c.kind==='text');
  const fields=columns.filter(c=>['integer','money','decimal'].includes(c.kind));
  const wrap=node('div'),table=node('table'),header=table.createTHead().insertRow(),body=table.createTBody();
  wrap.className='cp-comparison-table';wrap.tabIndex=0;table.setAttribute('aria-label',tr('已选数据对比','Selected values'));
  header.append(node('th',tr('指标','Measure')));
  for(const [i,row] of rows.entries())header.append(node('th',name&&row[name.id]||`#${i+1}`));
  for(const f of fields){
    const line=body.insertRow(),h=node('th',f.label);h.scope='row';line.append(h);
    for(const row of rows){
      const value=row[f.id];line.append(node('td',Number.isFinite(value)?f.kind==='money'?value.toFixed(2):value:'—'));
    }
  }
  wrap.append(table);container.append(wrap);
}
export function listVisual({project,plan,trialView,isCurrent,tr,readPending}) {
  let active,resize,poll,sequence=0;
  // Progress belongs to the project and version, not the current keystroke.
  // All redraws share a deadline and at most one pending local status read.
  let nextRead=Date.now()+1500,reading,readFailures=0;
  async function refresh(basis){
    try{
      const next=await readPending(basis);readFailures=0;
      trialView=next.pending?{...next,basis}:next;
    }catch{
      if(++readFailures>=3)trialView={ok:false,disconnected:true};
    }finally{nextRead=Date.now()+1500;}
  }
  function clear(){++sequence;clearTimeout(poll);resize?.disconnect();resize=null;active?.destroy();active=null;}
  async function show(container,visible,options={}){
    clear();const epoch=sequence;
    const current=()=>epoch===sequence && isCurrent() && container.isConnected;
    const unavailable=()=>{
      options.onReady?.(false);
      comparisonValues(container,plan,visible,tr,trialView?.disconnected
      ?tr('暂时无法读取绘制进度。请检查连接后刷新。','Could not read chart progress. Check your connection and refresh.')
      :tr('图表暂时无法显示。记录可以继续使用，也可以在对话里重新描述图表。','Chart unavailable. You can keep using the records or describe the chart again in chat.'));
    };
    await Promise.resolve(); // The native collection attaches synchronously after render.
    if(!current())return false;
    if(plan.compareLimit&&options.numbers&&visible.length){
      comparisonValues(container,plan,visible,tr);options.onReady?.(true);return true;
    }
    if(trialView?.pending&&readPending){
      const {basis,elapsedMs}=trialView;
      const seconds=Math.max(0,Math.floor((elapsedMs||0)/1000));
      const status=tr(`正在绘制图表 · ${seconds} 秒。可以继续录入和修改。`,`Drawing the chart · ${seconds}s. You can continue editing.`);
      comparisonValues(container,plan,visible,tr,status);
      poll=setTimeout(async()=>{
        if(!current())return;
        reading??=refresh(basis).finally(()=>{reading=null;});
        await reading;
        if(current())void show(container,visible,options);
      },Math.max(0,nextRead-Date.now()));
      return false;
    }
    if(!trialView?.ok||trialView.declaration?.scope?.projectId!==project){unavailable();return false;}
    container.replaceChildren();
    if(plan.compareLimit&&!visible.length)return false;
    const {declaration,fragment}=trialView;
    const getContext=()=>current()?{version:declaration.version,projectId:project,actorId:'personal',roleId:plan.roleId??'role.owner'}:null;
    const handle=mountPrototypeView({container,declaration,fragment,getContext,title:tr('记录视图','Record visualization'),
      query(id){
        if(id!=='rows'||!current())throw Error('Inactive view');
        return displayRows(displayColumns(plan),visible);
      },onFallback(){if(current())unavailable();}});
    active=handle;
    const ready=await handle.ready;
    if(!current()||!ready.ok)return false;
    const frame=container.querySelector('iframe');
    if(!frame)return false;
    if(plan.roleId){
      // Keep the workspace frame at its rendered width. Transformed frames can
      // misalign hit testing on a narrow desktop, especially near the edges.
      Object.assign(frame.style,{width:'100%',maxWidth:'100%',display:'block'});
      return true;
    }
    // Generated layouts may use the full design width even in the smaller
    // desktop window. Keep their coordinate system and scale the frame as a unit.
    const fit=()=>{
      const width=container.clientWidth-2*parseFloat(getComputedStyle(container).paddingLeft);
      if(width<=0)return;
      const scale=Math.min(1,width/660);
      Object.assign(frame.style,{width:'660px',maxWidth:'none',margin:'0 auto',transformOrigin:'left top',
        transform:`scale(${scale})`,marginBottom:`${(scale-1)*Number(frame.height)}px`});
    };
    resize=new ResizeObserver(fit);resize.observe(container);fit();options.onReady?.(true);
    return true;
  }
  return {show,clear};
}

import {describeCollectionRules} from '../shared/collection-rules.js';
export function openCollectionReview({el,button,tr,api,url,project,plan,working,text,rows,isCurrent,onApplied,onUnrepresented,kind,onQuestions,reply}){
  const formChange=kind==='collection-rules',chart=kind==='collection-view',linked=kind==='linked-display',surface=kind==='surface-change';
  const dialog=el('dialog',{class:'studio-rule-dialog studio-list-review','aria-labelledby':'list-review-title'});
  const preview=el('div',{class:'cp-visual'}),status=el('p',{role:'status',text:chart?tr('正在按你的要求绘制预览…','Drawing a preview…'):tr('正在检查已有记录…','Checking existing records…')});
  const controller=new AbortController();let visual,receipt,rateBasis,saving=false;
  const close=button(tr('取消','Cancel'),()=>dialog.close());
  const requestId='apply.'+crypto.randomUUID();
  const submit=(mode,extra={})=>api(url,{method:'POST',body:{mode,working,text,...extra},signal:controller.signal});
  const live=()=>dialog.open && isCurrent();
  const apply=button(tr('采用','Apply'),async()=>{
    if(!receipt||saving||!live())return;
    saving=true;apply.disabled=close.disabled=true;
    try{
      if(rateBasis&&rateBasis.input.value.trim()!==rateBasis.original){
        const dayLabel=rateBasis.input.value.trim();
        if(!dayLabel)throw Error(tr('请填写判断价格所用的日期名称。','Name the date used to select the price.'));
        const updated=await submit('change-basis',{dayLabel,receipt});
        if(!live())return;
        receipt=updated.receipt;rateBasis.original=dayLabel;
      }
      const result=await submit('adopt',{requestId,receipt});dialog.close();await onApplied(result,true);
    }catch(e){status.textContent=e.message;saving=false;apply.disabled=close.disabled=false;}
  },{primary:true,testId:surface?'surface-apply':'collection-change-apply'});
  apply.hidden=true;
  dialog.append(el('h2',{id:'list-review-title',text:surface||formChange?tr('这次会改变什么','Review the change'):linked?tr('预览列表变化','Preview list changes'):chart?tr('预览图表','Preview chart'):tr('预览新列','Preview column')}),el('p',{text}),preview,status,el('div',{class:'rule-actions'},close,apply));
  dialog.addEventListener('cancel',e=>{if(saving)e.preventDefault();});
  dialog.addEventListener('close',()=>{controller.abort();visual?.clear();dialog.remove();},{once:true});
  document.body.append(dialog);dialog.showModal();
  void (async()=>{
    try{
      const data=await submit('preview',reply?{reply}:{});if(!live())return;
      if(data.clarification&&onQuestions){dialog.close();onQuestions(data.clarification);return;}
      if(data.reframe){
        const {plan:next,before,roles}=data.reframe;
        preview.dataset.testid='workflow-change';
        preview.append(el('p',{text:tr(`目前可做　${before.join('、')}`,`Current actions · ${before.join(', ')}`)}));
        if(next.kind==='transfer'){
          preview.append(el('strong',{text:tr(`${next.locations.join('、')}分别记入库和调拨`,`Stock and transfers at ${next.locations.join(', ')}`)}),
            el('p',{text:tr(`按${next.keys.join('、')}区分${next.item}。只接收正整数，单位为${next.unit}。各地点负责本地操作，能查看所有库存和流水。`,
              `Track ${next.item} by ${next.keys.join(', ')} in whole ${next.unit}. Each site operates on its own stock and sees all balances and movements.`)}),
            el('p',{text:next.inTransit?tr('调出即扣减，收货后再入账。','Debit on dispatch, credit on receipt.'):tr('调出、入库同时记账。库存不足或同地调拨不写入。','Debit and credit together. Block shortages and same-site moves.')}));
        }else if(next.kind==='reviewForm'){
          preview.append(el('strong',{text:tr(`${next.editor}提交 → ${next.reviewer}通过或退回`,`${next.editor} submits → ${next.reviewer} approves or returns`)}),
            el('p',{text:tr(`按${next.key}区分${next.item}，填写${next.fields.map(f=>f.name).join('、')}。退回须写原因，原提交人可以修改重提。保留每次提交和意见。`,
              `Identify each ${next.item} by ${next.key}. Enter ${next.fields.map(f=>f.name).join(', ')}. A return requires a reason. The author can revise and resubmit. Keep all versions and comments.`)}),
            el('p',{text:tr(`${roles.join('和')}都能看到全部记录和历史，不再按指定个人分发。`,
              `${roles.join(' and ')} can see all records and history. Entries will no longer be routed to an individual.`)}));
        }
        status.textContent=tr('当前没有试用记录。采用后将按新流程试用，原始需求和历史版本保留。',
          'This prototype has no saved records. Apply the new workflow and retain your original request and version history.');
      }else if(formChange){
        const {form,count}=data;
        const labels=Object.fromEntries([...plan.fields,...form.extra].map(f=>[f.id,f.label]));
        const notes=describeCollectionRules(form,labels,tr('zh','en')==='zh');
        for(const text of notes)preview.append(el('p',{text}));
        status.textContent=tr(`保留已有的 ${count} 条记录。新规则在新增或编辑时生效。`,`Keep all ${count} existing records. Apply the new rules on add and edit.`);
      }else if(surface){
        const {rule,count}=data;
        if(data.differences){
          preview.dataset.testid='allocation-differences';
          for(const row of data.differences){const money=cents=>(cents/100).toFixed(2);
            preview.append(el('p',{text:`${tr('试算','Draft')} ${row.batch} · ${row.label}    ${money(row.before)} → ${money(row.after)}`}));}
          if(!data.differences.length)preview.append(el('p',{text:tr('本次未结算金额没有变化。','No unsettled amount changes.')}));
        }
        if(data.impact&&rule.required){
          const {count,blank}=data.impact;
          preview.dataset.testid='register-impact';
          preview.append(el('p',{text:tr(`现有 ${count} 条记录，其中 ${blank} 条未填。已有值和历史记录保持不变。`,`${blank} of ${count} existing records are blank. Saved values and history stay intact.`)}));
        }
        if(data.impact&&rule.elapsed){
          const {day,evaluated,before,after,undated}=data.impact;
          preview.dataset.testid='register-impact';
          preview.append(el('p',{text:tr(`按 ${day} 试算 · ${evaluated} 条有日期的记录`,`As of ${day} · ${evaluated} dated records`)}),
            el('strong',{text:tr(`需要提醒的记录 ${before} → ${after} 条`,`Flagged records ${before} → ${after}`)}));
          if(undated)preview.append(el('p',{text:tr(`另有 ${undated} 条未填日期，暂不判断。`,`${undated} undated records remain unassessed.`)}));
        }
        const fieldLabel=key=>key==='stage'?tr('状态','Status'):plan?.fields?.find(f=>f.key===key)?.label;
        const reuse=plan?.kind==='worksheet'&&[
          rule.copy&&tr('可从记录创建副本，修改参数后另存。','Reuse a saved row as an editable copy.'),
          rule.clipboard&&tr('复制当前输入到剪贴板，不新增记录。','Copy current inputs to the clipboard without saving a row.'),
          rule.sort&&tr(`可按${plan.outputs.find(f=>f.key===rule.sort.value)?.label}${rule.sort.order==='desc'?'从高到低':'从低到高'}排序，已有记录不变。`,`Sort by ${plan.outputs.find(f=>f.key===rule.sort.value)?.label} ${rule.sort.order==='desc'?'descending':'ascending'} without changing saved rows.`)
        ].filter(Boolean).join(' ');
        if(rule.formula){
          const output=plan.outputs.find(o=>o.key===rule.formula.output);
          preview.append(el('strong',{text:`${output.label} = ${worksheetFormula(plan,rule.formula.expression,tr)}`}));
          for(const {name,before,after} of data.impact?.amounts??[])preview.append(el('p',{text:`${name} · ${before} → ${after} ${output.unit??''}`}));
        }
        if(rule.rate){
          const r=rule.rate,field=[...plan.inputs,...plan.outputs].find(f=>f.key===r.factor),out=plan.outputs.find(f=>f.key===r.output);
          const input=el('input',{type:'text',value:r.dayLabel,maxlength:'40','data-testid':'rate-basis'});
          preview.append(el('strong',{text:`${field.label} · ${r.was} → ${r.now} ${out.unit??''}`}),
            el('p',{text:tr(`新单从 ${r.from} 当天起按新单价计算，此前按原价。`,`Apply the new rate to new entries dated ${r.from} or later.`)}),
            el('label',{text:tr('按哪一天判断新旧价格？','Which date determines the rate?')},input),
            el('small',{text:tr('可直接改为实际业务日期的名称。跨日时也按这一天计算。','Choose the date to use, including when work spans midnight.')}));
          rateBasis={input,original:r.dayLabel};
        }
        const detail=rule.inTransit?tr('已有调拨维持已完成。今后调出时先扣库存、记在途，只有对方收货才增加库存，每笔只收一次。',
          'Past movements remain settled. Future transfers deduct on dispatch. Only the receiving location can take delivery once, in full.'):rule.recheck?tr(`已通过的${plan.item}允许原提交人修改。只有${rule.recheck.join('、')}实际改变时才需重新提交复核，其他修改和原样保存不会撤销通过。`,
          `The author can edit approved ${plan.item} entries. Only a change to ${rule.recheck.join(', ')} requires a new review. Other edits or unchanged values keep approval.`):Object.hasOwn(rule,'hold')?(rule.hold?tr('新单接单时预占，已有订单不变。','Reserve stock for new orders. Previous orders stay unchanged.'):tr('新单只在取货时扣库存，已有订单不变。','Only deduct on pickup for new orders.')):
          Object.hasOwn(rule,'single')?(rule.single?tr('允许新增单件借出，原借单不变。','Also allow single items. Preserve past loans.'):tr('以后只允许整套借出。','Only new sets may be lent.')):
          Object.hasOwn(rule,'confirm')?(rule.confirm?tr('新提交的版本须由其他成员确认。','New submissions require a peer to confirm.'):tr('新提交的立即生效，现有待确认版本不变。','New submissions take effect immediately. Older pending versions stay pending.')):
          Object.hasOwn(rule,'teamEdit')?(rule.teamEdit?tr('所有成员都可修改已保存的草稿。','All members can edit saved drafts.'):tr('只有作者可修改自己的草稿。','Only authors can edit their own drafts.')):
          rule.states?tr(`新流程为 ${rule.states.join(' → ')}。旧记录保留当前阶段。`,`New stages: ${rule.states.join(' → ')}. Existing stages stay intact.`):
          Object.hasOwn(rule,'reopen')?tr(`保留已有次数，${rule.reopen<0?'不限重开次数':'每单最多重开 '+rule.reopen+' 次'}。`,`Preserve previous counts. ${rule.reopen<0?'Unlimited returns':'Limit of '+rule.reopen+' returns'}.`):
          Object.hasOwn(rule,'reason')?(rule.reason?tr('下次重开须填原因，旧单无需补填。','Require a reason on future returns only.'):tr('重开原因改为选填。','Return reasons are optional.')):
          Object.hasOwn(rule,'early')?(rule.early?tr('主编立即可见所有已交批注。','The supervisor can read all submitted comments immediately.'):tr('主编只能看双方交齐的批注。','The supervisor can only see completed pairs.')):rule.formula?.futureOnly?tr(`只对新记录生效，${data.count} 条原结果保留。`,`Only new entries change. Keep ${data.count} existing results.`):
          rule.formula?.addFlag?tr(`新增「${rule.formula.addFlag.label}」。已有 ${data.impact?.pending??0} 条记录待补充，补充前保留原结果。`,`Add “${rule.formula.addFlag.label}”. Preserve ${data.impact?.pending??0} old results until that value is entered.`):rule.formula?tr(`保留输入，按新公式重新试算。${data.impact?.changed??0} 条结果会变化。`,`Preserve inputs and recalculate. ${data.impact?.changed??0} results will change.`):rule.gapMinutes!==undefined?tr(`同一资源的预约至少间隔 ${rule.gapMinutes} 分钟，旧预约不变。`,`Leave ${rule.gapMinutes} minutes between bookings. Existing bookings stay intact.`):rule.stepMinutes?tr(`新预约时长须为 ${rule.stepMinutes} 分钟的倍数，旧预约不变。`,`New durations must be multiples of ${rule.stepMinutes} minutes. Existing bookings stay intact.`):rule.rate?tr('已结算的记录仍按原有计价版本计算。','Settled entries keep their pricing version.'):reuse?reuse:rule.increment?tr(`在原记录中使用「${rule.increment}」累计各项输入，保留首笔和每次追加明细。已有数值不变。`,`Use “${rule.increment}” to add amounts to a saved record. Keep the initial values and the history of every addition.`):rule.thresholds?tr('可为每种原料设下限。在库量低于下限才标红，不改订单、库存和已收款。','Set a minimum per material. Mark only stock below the limit. Orders, stock and payments stay intact.'):
          plan?.kind==='reviewForm'?tr('退回时可选定字段。批注放在对应输入旁，重新提交后保留在历史中。','Attach a comment to one field on return. After resubmission, keep the comment in history.'):
          plan?.kind==='meter'?tr(`累计${plan.event}金额包含首条实付，累计${plan.unit}从第一条读数算起。已有记录和周期不变。`,`Sum all ${plan.event} costs and measure ${plan.unit} since the first reading. Keep the existing log and interval.`):
          plan?.kind==='workOrder'?tr('新单须先确认报价。确认前只记检测工时，不能领料或开工。历史工单和库存不变。','Require customer confirmation on new orders before issue or work. Allow inspection labor only until then. Preserve existing orders and stock.'):
          plan?.kind==='strip'?tr(`松开后，拖动的间隙按 ${rule.snap} ${plan.unit} 吸附。已有尺寸和精确输入不变。`,`Snap the gap to ${rule.snap} ${plan.unit} on drop. Existing dimensions and manual input stay intact.`):
          plan?.kind==='sharing'?tr('改用作废，必须填写原因。记录和原始金额保留，作废后不再计入分摊与转账建议。','Require a reason to void an entry. Preserve the original amounts but exclude voided entries from balances and suggested transfers.'):
          plan?.kind==='schedule'?rule.stamp?tr('今后确认时记录并显示本机时间。之前已确认的场次不补填。','Record and display local confirmation times going forward. Earlier confirmations remain undated.'):rule.partial?tr('未收清的单可分次收款并备注。原定金和收款保留，余额归零才结清。','Accept installments with notes. Preserve deposits and previous receipts. Settle only at zero balance.'):tr('日报按服务日期统计已完工单的实收、材料成本和毛利。未完工不计，旧单金额不变。','Show receipts, materials and gross profit for completed jobs by service day. Prior amounts stay unchanged.'):
          plan?.kind==='roster'&&plan.mode==='duty'?tr('管理员填原因后，待执行任务重新开放。保留原认领历史，待复核和已完成的任务不变。','Reopen assigned tasks with a mandatory reason. Keep their previous history. Pending reviews and completed tasks stay intact.'):
          plan?.kind==='roster'?tr('双方先同意，由组织者批准才调换岗位。名额、其他成员和检查项不变。','Exchange positions only after consent and organizer approval. Counts, checks and other members stay intact.'):
          plan?.kind==='matrix'?tr('按住左键拖过空白格可连续填色，已填的格子保留。松开后整笔撤销。','Drag across blank cells to fill them. Existing colors stay put. Undo the entire stroke at once.'):
          plan?.kind==='path'&&plan.mode==='profile'?tr('用竖直游标读取插值高程和起点至此的平均坡度。保存游标位置，原节点不变。','Save a cursor to inspect interpolated elevation and average grade. Existing points stay unchanged.'):
          plan?.kind==='path'&&plan.mode==='route'?tr('可隐藏单条路线或只看超限路线。全图的长度和超限数不变。','Hide individual paths or show only those over the limit. All paths still count toward totals.'):
          plan?.kind==='path'?tr(`仅标出长度超过 ${rule.above} ${plan.unit} 的线段。坐标、颜色和总长不变。`,`Highlight only segments longer than ${rule.above} ${plan.unit}. Keep all points, colors and totals.`):
          plan?.kind==='fulfillment'&&plan.mode==='grading'?tr('出库单可分次收款，每笔扣减待收余额。已收金额不变，不再扣库存。','Post multiple receipts against a shipment. Prior receipts stay intact. Stock is deducted only at dispatch.'):
          plan?.kind==='fulfillment'?[rule.sortDue&&tr('先列欠款较多的订单。','Show the highest balances first.'),rule.receipts&&tr('点开订单可以逐笔核对收款。','Review each receipt on its own order.'),tr('已有库存、订单和收款金额保持不变。','Balances, orders and payments stay intact.')].filter(Boolean).join(' '):
          plan?.kind==='register'?[
          rule.restore&&tr(`当前为 ${rule.restore.before}。采用后按 ${rule.restore.after} 重新计算。`,`Current rule is ${rule.restore.before}. Recalculate using ${rule.restore.after} after applying.`),
          rule.scope&&(rule.scope==='all'?tr('按全部有权查看的记录计算比例。筛选只改变列表。','Calculate across all authorized entries regardless of list filters.'):
            tr('比例和分类计数跟随筛选结果。','Both the proportion and counts follow the current filter.')),
          rule.progression&&tr(`每级至少 ${rule.progression.min} 次且${plan.calculation.label}达到 ${rule.progression.percent}% 才能达标。逐次登记，依次解锁。未解锁档位的已有记录保留，只能查看。`,`Log each attempt. Only ${rule.progression.min} or more attempts and a rate of at least ${rule.progression.percent}% qualify for the next level. Existing records remain read-only until unlocked.`),
          rule.move&&tr(`可以改状态的角色由「${plan.move.join('、')}」变为「${rule.move.join('、')}」。已有状态、其他操作和查看范围保持不变。`,`Roles allowed to change status will change from “${plan.move.join(', ')}” to “${rule.move.join(', ')}”. Saved statuses, other actions and visibility stay the same.`),
          rule.required&&(rule.required.value?
            tr(`「${fieldLabel(rule.required.field)}」改为必填。今后新增或修改时需要填写。`,`“${fieldLabel(rule.required.field)}” will be required on new entries and edits.`):
            tr(`「${fieldLabel(rule.required.field)}」改为选填。今后新增或修改时可以留空。`,`“${fieldLabel(rule.required.field)}” can be left blank on new entries and edits.`)),
          rule.optional&&tr(`增加选填文本「${rule.optional}」，${count} 条已有记录${plan.history?'和之前的修改记录':''}保持留空。`,`Add optional text “${rule.optional}”. Leave it blank on ${count} existing records${plan.history?' and earlier revisions':''}.`),
          rule.elapsed&&tr(`距${fieldLabel(plan.elapsed.date)}${rule.elapsed.comparison==='gt'?'超过':'满'} ${rule.elapsed.days} 天时显示「${plan.elapsed.label}」。已有日期保持不变。`,`Show “${plan.elapsed.label}” ${rule.elapsed.comparison==='gt'?'more than':'at least'} ${rule.elapsed.days} days after ${fieldLabel(plan.elapsed.date)}. Saved dates will not change.`),
          rule.group&&tr(`增加选填项「${rule.group}」，按组统计在用数量。原记录显示为未分组。`,`Add optional ${rule.group} and count active items per group. Existing items start ungrouped.`),
          rule.flag&&tr(`增加选填标记「${rule.flag.label}」。勾选后，标签末尾显示「${rule.flag.suffix}」。已有记录默认不勾选。`,`Add an optional ${rule.flag.label} checkbox. Append “${rule.flag.suffix}” only to checked labels. Existing items start unchecked.`),
          rule.filterBy&&tr(`可按${fieldLabel(rule.filterBy)}筛选。`,`Filter by ${fieldLabel(rule.filterBy)}.`),
          rule.totals&&tr('查看每组数量。','Show group counts.'),
          rule.days!==undefined&&tr(`到期前 ${rule.days} 天开始提醒。`,`Start warnings ${rule.days} days before the due date.`),
          rule.sort&&tr(`按${fieldLabel(rule.sort.field)}${rule.sort.order==='desc'?'降序':'升序'}排。`,`Sort by ${fieldLabel(rule.sort.field)} (${rule.sort.order}).`),
          !rule.restore&&!rule.group&&!rule.flag&&!rule.optional&&!rule.elapsed&&!rule.required&&!rule.progression&&!rule.move&&tr('仅改变显示，原记录与状态保留。','Only the view changes. Records and statuses remain intact.')].filter(Boolean).join(' '):
          rule.scale?tr(`用新的${plan.inputs.find(f=>f.key===rule.scale.basis).label}按比例换算${rule.scale.targets.map(k=>plan.inputs.find(f=>f.key===k).label).join('、')}。另存为新方案，保留原值。`,'Scale selected inputs in proportion to a new base quantity. Save a separate plan and leave the original untouched.'):
          rule.freeze?tr(`至少放入一件后，${plan.roles[1]}可以封存或撤回。封存后不能移动或退回，两次操作都保留记录。`,`Once a batch has items, ${plan.roles[1]} can seal or reopen it. Sealing stops moves and returns. Both actions are logged.`):
          rule.maintenance?tr(`${plan.roles[2]}或${plan.roles[1]}可将空闲或待清扫的${plan.resource}登记维修，需填备注。维修结束前不能新订，已有账单不变。`,`${plan.roles[2]} or ${plan.roles[1]} can mark a vacant or unclean unit for repair with a note. New bookings are blocked until completion. Existing bills remain unchanged.`):
          rule.express?tr(`新单可勾选加急，加收 ${rule.express} 元并计入当日加急费。原有单据不补收。`,`Charge ${rule.express} extra for new priority orders and report it daily. No retroactive charge.`):
          rule.discount?tr('一次结清时可填整单减免金额和原因。日汇总拆分原价、减免和实收，旧结算保持不变。','Allow a discount with a reason at collection. Daily totals separate original price, discounts and net collection. Prior settlements stay fixed.'):
          rule.suffixSearch?tr('前台可在待交接中查电话后四位。同尾号的单据会一起显示，其他岗位的查看范围不变。','The desk can find all pending handovers with the same last four digits. Access stays the same.'):
          rule.days?tr(`完工超过 ${rule.days} 天仍未交接才提醒。已有待交接单同步生效，已完成的单据不受影响。`,`Notify after more than ${rule.days} days. Includes existing pending handovers. Completed orders stay unchanged.`):
          rule.weights?tr('按级别统计所有未关闭事项，关闭后自动从总分扣除。','Sum the assigned weights of open entries. Closed entries contribute nothing.'):
          rule.closeIntake?tr('截止后禁止新增，已提交的记录仍可复核和退回。','Closing intake blocks new entries while pending reviews continue.'):
          rule.sum?tr('可逐条选择是否参与汇总。默认计入全部，修改后同步更新。','Include estimates individually. The total initially includes all saved entries.'):
          rule.roundUp?tr(`另加按 ${rule.roundUp.step} 向上取整的采购建议，默认关闭。保留原始估算。`,`Offer optional purchase recommendations rounded up to ${rule.roundUp.step}. Original estimates stay intact.`):
          rule.deduct?tr('可先盘点余量，预览缺口与采购数量。确认新方案才扣减余量，历史试算保持不变。','Record balances and preview shortages. Only confirmed new estimates consume stock. Earlier estimates stay unchanged.'):
          rule.locking?tr('可以单独锁定已排好的位置和方向。锁定后仍计入占用率。','Lock individual pieces in place. Locked pieces still count toward utilization.'):
          rule.snap?tr(`可开启自动贴边，距离不超过 ${rule.snap} 时对齐，原位置不变。`,`Enable edge snapping within ${rule.snap}. Saved positions stay unchanged.`):
          rule.restoreDraft?tr('旧版本可以另存为新草稿，已发布内容不变。','Copy any published edition into a fresh draft. Published versions remain intact.'):
          rule.reviewAbove!=null?tr(`两人都提交后，分差超过 ${rule.reviewAbove} 分才提醒主办方。两位评委互不可见。`,`Flag the completed pair for the host only if the gap is over ${rule.reviewAbove}. Scores stay private.`):
          rule.returnPack?tr('退回时只增加来源批次的余量，保留原包的追溯记录。同一包只能退一次。','Return a package to its source once and keep its history.'):
          rule.disassemble?tr('拆解会扣减成品并按原配比退回全部材料。成品不足时库存不变。','Disassembly returns the original inputs. Insufficient finished stock leaves every balance unchanged.'):
          rule.breaks?tr('可以给原时段添加休息，按实际日期扣减分钟数。','Add breaks and deduct each minute on its actual date.'):
          rule.corrections?tr('可以修改原比分，积分榜随之重算，比赛总场次保持不变。','Correct an existing score and rerank without duplicating the game.'):
          rule.copyList?tr('可以复制当前清单，副本和原清单之后分别修改。','Copy this list and edit each version independently.'):
          rule.lastFirst?tr(`仅重算未结算明细，并列时后登记的优先。已结算的 ${data.settled} 笔不动。`,`Later entries win ties on drafts only. ${data.settled} settled batches keep their amounts.`):
          rule.sortAmounts?tr('可按分摊额升序查看。计算仍按原登记顺序。','View by amount. The original order still determines ties.'):
          rule.perUnit?tr(`每项同时显示${rule.perUnit.name}数，每${rule.perUnit.name}按 ${rule.perUnit.size} 个原单位换算。`,`Show each result in ${rule.perUnit.name} too, at ${rule.perUnit.size} original units each.`):
          rule.compareTargets?tr('并排比较两个目标数量，两列都从原始用量换算。','Compare two targets side by side, both using the original quantities.'):
          rule.exportDifferences?tr('下载差异明细，排除完全一致的行，保留原编号和双方金额。','Export differing and unmatched rows with exact IDs and both amounts.'):
          rule.addOnly?tr('可选择只导入新条目，已有内容保持原样。','Add new keys only without changing existing values.'):
          rule.singlePrint?tr('按名单中的一行单独重印，重名也能准确选中。','Reprint an individual row, even when names repeat.'):
          rule.swap?tr('可交换左右两图，分界位置不变。','Swap the two images without moving the divider.'):
          rule.hideResolved||rule.colorFilter||rule.groupResolved?[
            rule.hideResolved&&tr('默认隐藏已处理的批注，可随时显示。','Hide resolved notes by default and reveal them on demand.'),
            rule.colorFilter&&tr('可以按标记颜色筛选。','Filter by mark color.'),
            rule.groupResolved&&tr('导出时单列已解决的批注。','Group resolved notes separately in exports.'),
          ].filter(Boolean).join(' '):rule.group?tr(`增加「${rule.group}」，沿用原布局。各场次单独预留。`,`Add “${rule.group}” with the same layout. Reservations stay separate.`):
          rule.reverseView?tr('增加对面视角。切换时只把网格转 180°，原来的位置和锁定状态不变。','Add an opposite view. Rotate the display by 180° without moving assignments or changing locks.'):
          rule.release?tr('可单独取消一条预留。释放后即可再用，取消记录仍留在历史中。','Cancel an individual booking, keep its history and free the resources.'):
          tr('按音源显示总时长，重叠区间只算一次。每段仍可单独试听。','Show unique duration per recording. Each clip stays playable.');
        status.textContent=detail+' '+tr(`保留已有的 ${count} 条记录。`, `Keep all ${count} records.`);
      }else if(linked){
        const {roleName,fieldName,value}=data.rule;
        const {kind:change,layout,order}=data.rule;
        const yes=value?tr('是','Yes'):tr('否','No');
        const notes=[];
        if(change==='count')notes.push(tr('按当前身份可见的关联记录计数。','Count related records visible to this role.'));
        if(order)notes.push(order==='desc'?tr('数量从多到少排列。','Sort by count, highest first.'):tr('数量从少到多排列。','Sort by count, lowest first.'));
        if(layout)notes.push(layout==='cards'?tr('使用卡片。','Use cards.'):tr('使用列表。','Use a list.'));
        if(change==='visibility')notes.push(tr(`将限制「${roleName}」的查看权限。只能查询「${fieldName}」为「${yes}」的记录，无法切回全部。其他角色不变。`,
          `Restrict ${roleName} to rows where ${fieldName} is ${yes}. Show all will be unavailable. Other roles stay unchanged.`));
        if(change==='filter')notes.push(tr(`「${roleName}」默认筛选「${fieldName}」为「${yes}」。可切回全部，其他身份和查看权限不变。`,
          `${roleName} starts with ${fieldName} set to ${yes}. Showing all remains available. Other roles and permissions stay unchanged.`));
        status.textContent=notes.join(' ');
      }else if(chart){
        visual=listVisual({project,plan,trialView:data.trialView,isCurrent:live,tr});
        if(!await visual.show(preview,rows)){status.textContent=tr('已保留原视图和你的输入。','The original view and your input are unchanged.');return;}
        status.textContent=tr('仅更新试用图表，记录和操作不变。','Only the trial chart changes. Records and actions stay the same.');
      }else{
        status.textContent=tr(`新增可选文本列「${data.label}」，${data.count} 条已有记录的该列留空。`,`Add optional text column “${data.label}”. It will be blank for ${data.count} existing records.`);
      }
      receipt=data.receipt;apply.hidden=!receipt;
    }catch(e){
      if(!live())return;
      if(formChange&&e.code==='EVOLUTION_MODEL_UNAVAILABLE'){
        status.textContent=tr('这次未能解析改动，清单和记录没有变化。请返回后重试。','Could not interpret this change. Your list and records are unchanged. Go back and try again.');
        close.textContent=tr('返回修改','Edit message');return;
      }
      if((surface||linked||formChange)&&onUnrepresented&&e.code==='EVOLUTION_REQUEST_INVALID'){
        // A local preview could not represent the entire request. Keep the actual words
        // and working copy until the user chooses to run the more expensive analysis.
        dialog.querySelector('h2').textContent=tr('这次改动需要进一步分析','This change needs further analysis');
        status.textContent=tr('当前原型还不能完整预览这项改动。原型和试用数据不变。你可以继续分析，或返回修改刚才的原话。',
          'The current prototype cannot preview the whole change. Your prototype and trial data are unchanged. Continue with analysis or edit your original message.');
        close.textContent=tr('返回修改','Edit message');
        const expand=button(tr('继续分析','Continue analysis'),()=>{
          if(!live()||saving)return;
          saving=true;dialog.close();onUnrepresented();
        },{primary:true,testId:'surface-expand'});
        apply.replaceWith(expand);return;
      }
      status.textContent=e.message;
    }
  })();
}
