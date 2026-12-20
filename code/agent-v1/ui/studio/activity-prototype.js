import {amountUnits,dailyReport,dayKey,dueAt,measureSeries} from '../shared/activity-data.js';

const localized=(v,tr)=>tr(v.zh,v.en);
const two=n=>String(n).padStart(2,'0');
const timeOf=minute=>`${two(Math.floor(minute/60))}:${two(minute%60)}`;
const duration=seconds=>[...(seconds>=3600?[Math.floor(seconds/3600)]:[]),Math.floor(seconds/60)%60,seconds%60].map(two).join(':');

// Each render projects committed trial data. The tab keeps unsubmitted form
// values and dismissed notices separately from the project's business state.
export function createActivityView({el,tr,locale,formKey,submit,readCurrent,redraw,standalone=false}) {
  const key=formKey+':activity';
  let draft={},timer,epoch=0,feedback='',focus='',preview=false;
  try {draft=JSON.parse(sessionStorage.getItem(key))||{};}catch { /* session storage can be disabled */ }
  function save(){try{sessionStorage.setItem(key,JSON.stringify(draft));}catch { /* in-memory draft */ }}
  function stop(){clearInterval(timer);epoch++;}
  function reset(){stop();draft={};feedback='';preview=false;save();}
  function render({activity:a,busy,error}){
    stop();
    const token=epoch;
    const m=a.measure,r=a.reminder,unit=m&&localized(m.unit,tr);
    const day=dayKey();
    const root=el('section','act-app'+(!m?' act-only-clock':'')+(!r?' act-only-log':''));
    root.dataset.testid='activity-app';root.setAttribute('aria-label',localized(a.title,tr));
    const mark=(node,id)=>{node.dataset.testid='activity-'+id;return node;};
    const click=(id,text,handler,cls='')=>{
      const b=mark(el('button',cls,text),id);b.type='button';b.disabled=busy;
      if(handler)b.addEventListener('click',handler);return b;
    };
    const input=(id,caption,initial,min,max,type='number')=>{
      const box=mark(el('input',''),id);box.type=type;box.value=draft[id]??initial;
      box.disabled=busy;box.required=true;box.setAttribute('aria-label',caption);
      if(min!==null)box.min=min;
      if(max!==null)box.max=max;
      box.addEventListener('input',()=>{draft[id]=box.value;save();box.setCustomValidity('');});
      return box;
    };
    const form=(id,caption,handler,cls='')=>{
      const row=el('form','act-row '+cls);
      const button=click(id,caption,null);button.type='submit';row.append(button);
      row.addEventListener('submit',ev=>{ev.preventDefault();if(!busy)handler();});return row;
    };
    const commit=(action,input,clear,msg,next,accepted)=>{
      feedback='';focus=next;
      void submit(action,input,()=>{
        for(const k of clear)delete draft[k];
        accepted?.();feedback=msg;save();
      });
    };
    const head=el('header','act-head');
    head.append(el('h2','',localized(a.title,tr)),el('span','',new Date().toLocaleDateString(locale,{weekday:'short',month:'long',day:'numeric'})));
    const notice=mark(el('div','act-notice'),'notice');notice.setAttribute('role','alert');notice.hidden=true;
    const message=mark(el('div','act-message'),'feedback');message.setAttribute('role',error?'alert':'status');
    message.textContent=error||(busy?tr('正在保存…','Saving…'):feedback);message.classList.toggle('is-error',!!error);
    const grid=el('div','act-grid');root.append(head,notice,grid);
    if(m){
      const measure=a.suggestedAggregate?{...m,aggregate:'observations'}:m;
      const meter=measure.aggregate==='meter-delta',observed=measure.aggregate==='observations';
      const sum=!meter&&!observed,goalValue=sum?a.goal:null,precision=m.precision??0,step=1/10**precision;
      const series=a.series??measureSeries(a.rows,measure);
      const report=dailyReport(a.rows,goalValue,m.days,new Date(),measure,series);
      const status={missing:tr('缺测','No reading'),unknown:tr('未知','Unknown'),baseline:tr('基线','Baseline'),
        rollback:tr('回拨待核对','Rollback · review'),pending:tr('待核对','Pending review'),
        interval:tr('区间','Interval'),multiple:tr('多笔读数','Multiple readings')};
      const points=d=>d.points.map(p=>p.amount??'—').join(' · ');
      const valueOf=d=>observed&&d.points.length?points(d):String(d.total??'—');
      const usage=p=>{
        if(p.delta==null)return status[p.status];
        const when=p.status==='daily'?tr('日用量','Daily usage'):`${p.from} ${timeOf(p.fromMinute)} → ${p.date} ${timeOf(p.minute)}`;
        return `${when} · ${p.delta} ${unit}`;
      };
      const primary=el('section','act-card act-log');
      const number=el('div','act-number');number.append(mark(el('strong','',valueOf(report.today)),'total'),mark(el('span','',unit),'unit'));
      const heading=meter?tr('今日用量','Daily usage'):observed?tr('今日观测','Today’s readings'):tr('今日','Today');
      const reading=el('div','act-reading');reading.append(el('h3','',`${heading} · ${localized(m.label,tr)}`),number);
      const main=el('div','act-main');main.append(reading);
      if(!sum){
        const note=observed?tr('保留每次观测，缺测留空。','Each observation is shown. Gaps are left blank.'):
          tr('同一表号相邻两天同一时刻算日用量。换表请用新表号，回拨待核对。',
            'Daily usage compares the same meter and time on consecutive dates. Use a new ID after replacement. Check rollbacks.');
        reading.append(el('p','act-method',note));
        if(meter)for(const p of report.today.points)reading.append(el('p','act-reading-info',`${p.device} · ${timeOf(p.minute)} · ${p.amount} ${unit} · ${usage(p)}`));
        if(a.suggestedAggregate)reading.append(el('p','act-warning',tr('旧版按日累加，建议改为逐笔观测。这里只预览原值，可在对话中提出修改。',
          'This version adds daily totals. Review the raw readings here and request a change in chat.')));
      }
      function quantity(id,caption,initial,min,max){
        const box=input(id,caption,initial,min,max);box.step=String(step);return box;
      }
      function withUnits(box,fn){
        const units=amountUnits(box.value,precision);
        if(units!==null){fn(units);return;}
        box.setCustomValidity(tr(`请输入有效数值，最多 ${precision} 位小数。`,`Enter a valid number with at most ${precision} decimal places.`));
        box.reportValidity();
      }
      if(goalValue){
        const ring=el('div','act-ring');ring.style.setProperty('--value',`${Math.max(0,Math.min(100,report.percent))}%`);
        const percent=report.percent===null?'—':report.percent+'%';
        ring.append(mark(el('strong','',percent),'percent'));
        ring.setAttribute('aria-label',tr(`已完成 ${percent}`,`${percent} complete`));
        const remaining=mark(el('b','',`${report.remaining??'—'} ${unit}`),'remaining');
        const rest=el('span','act-rest',tr('还差 ','Remaining '));rest.append(remaining);
        if(report.remaining===0)rest.append(el('span','act-done',tr('已达标','Goal reached')));
        reading.append(rest);main.prepend(ring);
        const goal=quantity('goal',tr('每日目标','Daily goal'),goalValue,step,1000000000*step);
        const row=form('save-goal',tr('保存','Save'),()=>withUnits(goal,n=>commit('action.activity.goal',{'goal.value':n},['goal'],tr('已更新每日目标','Daily goal updated'),'goal')),'act-goal');
        const label=el('label','',tr('每日目标','Daily goal'));label.append(goal,el('span','',unit));row.prepend(label);main.append(row);
      }
      primary.append(main);
      const editing=a.edit&&draft.rowId,entry=el('div','act-entry');
      const caption=m.caption??tr('记录','Log');
      const restore=()=>{draft=draft.beforeEdit??{};};
      if(sum&&!editing){
        entry.append(click('quick',`＋ ${caption} ${a.quick} ${unit}`,()=>{
          const date=dayKey();commit('action.collection.add',{'add.amount':a.quick,'add.date':date},[],
            tr(`已记录 ${a.quick} ${unit} · ${date}`,`Logged ${a.quick} ${unit} · ${date}`),'quick');
        },'act-primary'));
      }
      if(m.kind!=='count'){
        const amount=quantity('amount',sum?tr('自定义数量','Custom amount'):localized(m.label,tr),'',
          m.kind==='positive'?step:m.kind==='nonnegative'?0:null,Number.MAX_SAFE_INTEGER*step);
        amount.placeholder=sum?tr('自定义','Amount'):meter?tr('表上读数','Reading'):tr('观测值','Value');
        const date=input('date',tr('记录日期','Entry date'),day,'0001-01-01','9999-12-31','date');
        const device=meter&&input('device',tr('表号','Meter ID'),'1',null,null,'text');
        const time=meter&&input('time',tr('抄表时间','Reading time'),'08:00',null,null,'time');
        const custom=form('add',editing?tr('保存修正','Save correction'):tr('记录','Log'),()=>withUnits(amount,n=>{
          const op=editing?'edit':'add';
          const values={[`${op}.amount`]:n/10**precision,[`${op}.date`]:date.value};
          if(editing)values['edit.rowId']=editing;
          if(meter){
            const [h,min]=time.value.split(':').map(Number),minute=h*60+min,id=device.value.trim();
            if(!id||a.rows.some(p=>p.rowId!==editing&&p.device===id&&p.minute===minute&&p.date===date.value)){
              message.textContent=id?tr('该表此时已有读数，请在明细中修正。','This meter already has a reading at this time. Correct it in History.'):
                tr('请填写表号。','Enter a meter ID.');message.setAttribute('role','alert');message.classList.toggle('is-error',true);return;
            }
            values[`${op}.device`]=id;values[`${op}.minute`]=minute;
          }
          const info=`${amount.value} ${unit} · ${date.value}`;
          commit('action.collection.'+op,values,['amount','date'],editing?tr(`已修正 ${info}`,`Corrected ${info}`):tr(`已记录 ${info}`,`Logged ${info}`),
            'amount',editing?restore:null);
        }),'act-custom'+(sum?'':' act-measure-form'));
        custom.prepend(amount,el('span','',unit),date);
        if(meter){
          device.maxLength=64;const label=el('label','act-device',tr('表号','Meter'));label.append(device);
          custom.prepend(label,time);
        }
        if(editing){
          custom.prepend(el('span','',tr(`修正第 ${editing} 笔`,`Correct entry ${editing}`)));
          custom.append(click('cancel-edit',tr('取消','Cancel'),()=>{restore();save();focus='amount';redraw();}));
        }
        entry.append(custom);
      }
      primary.append(entry);
      if(sum&&a.editQuick){
        const change=el('details','act-quick-edit');
        change.open=!!draft.editQuick;
        change.addEventListener('toggle',()=>{if(change.isConnected){draft.editQuick=change.open;save();}});
        const value=quantity('quick-value',tr('快捷记录量','Quick amount'),a.quick,step,1000000000*step);
        const row=form('save-quick',tr('保存','Save'),()=>withUnits(value,n=>commit('action.activity.quick',{'quick.value':n},
          ['quick-value','editQuick'],tr('已更新快捷记录量。','Quick amount updated.'),'quick')),'act-goal');
        row.prepend(value,el('span','',unit));
        change.append(el('summary','',tr('调整快捷记录量','Adjust quick amount')),row);primary.append(change);
      }
      grid.append(primary);
      if(m.days){
        const trend=el('section','act-card act-trend');
        const title=el('div','act-title');title.append(el('h3','',tr(`最近 ${m.days} 天`,`Last ${m.days} ${m.days===1?'day':'days'}`)),el('span','',unit));
        if(goalValue)title.append(el('span','act-met',tr(`${report.days.filter(d=>d.complete).length} 天达标`,`${report.days.filter(d=>d.complete).length} days on target`)));
        const chart=mark(el('div','act-chart'),'history');chart.setAttribute('role','list');
        const high=Math.max(1,...report.days.map(d=>Math.abs(d.total)));
        let low=Infinity,top=-Infinity;
        if(observed)for(const d of report.days)for(const {amount} of d.points){
          if(amount!==null){low=Math.min(low,amount);top=Math.max(top,amount);}
        }
        for(const d of report.days){
          const column=el('div','act-column');column.dataset.date=d.date;column.dataset.status=d.status;column.setAttribute('role','listitem');
          if(d.complete!==null)column.dataset.complete=String(d.complete);
          column.classList.toggle('is-today',d.date===day);
          const caption=el('span','',d.date===day?tr('今天','Today'):d.date.slice(5).replace('-','/'));
          const value=meter&&d.total===null&&d.points.length?status[d.status]:valueOf(d);
          const description=sum&&d.status==='missing'?tr('无记录','No entries'):
            d.total===null&&status[d.status]?status[d.status]:`${value} ${unit}`;
          const desc=d.date+' · '+description+
            (meter?d.points.map(p=>` · ${p.device} ${timeOf(p.minute)} ${p.amount} ${unit} · ${usage(p)}`).join(''):'')+
            (goalValue?(d.complete?tr(' · 达标',' · Goal reached'):tr(' · 未达标',' · Below goal')):'');
          column.title=desc;column.setAttribute('aria-label',desc);
          const bar=el('span',observed?'act-points':'act-bar');
          if(observed){
            for(const [index,p] of d.points.entries()){
              if(p.amount===null)continue;
              const dot=el('i','act-point');dot.style.bottom=`${top===low?50:5+(p.amount-low)/(top-low)*90}%`;
              dot.style.left=`${(index+1)*100/(d.points.length+1)}%`;dot.title=`${d.date} · ${p.amount} ${unit}`;
              bar.append(dot);
            }
          }else{
            bar.style.height=(d.total?Math.max(4,Math.round(Math.abs(d.total)/high*60)):3)+'px';
            bar.classList.toggle('empty',!d.total);bar.classList.toggle('negative',d.total<0);
          }
          column.append(el('b','',sum&&m.kind==='signed'&&d.status==='missing'?'—':value),bar,caption);chart.append(column);
        }
        trend.append(title,chart);root.append(trend);
        if(m.days>12)queueMicrotask(()=>{chart.scrollLeft=chart.scrollWidth;});
      }
      const details=el('details','act-detail');details.append(el('summary','',tr(`记录明细（${a.rows.length}）`,`History (${a.rows.length})`)));
      if(!a.rows.length)details.append(el('p','',tr('第一次记录后，这里会显示每一笔。','Your entries will appear here.')));
      if(meter)details.open=true;
      for(const row of series.flatMap(d=>d.points).reverse()){
        const line=el('div','');line.append(el('time','',row.date+(meter?` ${timeOf(row.minute)} · ${row.device}`:'')),el('b','',`${row.amount??'—'} ${unit}`));
        if(meter)line.append(el('span',row.status==='rollback'||row.status==='pending'?'act-warning':'',usage(row)));
        if(a.edit&&!editing)line.append(click('edit-'+row.rowId,tr('修正','Correct'),()=>{
          draft={beforeEdit:draft,rowId:row.rowId,date:row.date,amount:String(row.amount),...(meter?{device:row.device,time:timeOf(row.minute)}:{})};
          save();feedback='';focus='amount';redraw();
        },'act-correct'));
        details.append(line);
      }
      root.append(details);
    }
    let tick=()=>{};
    if(r){
      const panel=el('section','act-card act-clock');
      const label=el('div','act-clock-head');
      const enabled=a.enabled,period=a.minutes*60000,anchor=Date.parse(a.startedAt);
      if(draft.anchor!==a.startedAt){
        // A newly opened tab must not deliver an old interval as a fresh one.
        draft.anchor=a.startedAt;draft.seen=dueAt(a,Date.now())??0;draft.pending=null;preview=false;save();
      }
      const status=el('span','act-state',enabled?tr('已开启','On'):tr('已关闭','Off'));
      status.classList.toggle('is-on',enabled);label.append(el('h3','',tr('定时提醒','Interval reminder')),status);
      const face=el('div','act-face'),display=mark(el('strong',''),'countdown');
      const sub=el('span','',enabled?tr('距离下次提醒','Until next reminder'):tr('提醒间隔','Interval'));
      face.append(sub,display);panel.append(label,face,el('p','act-prompt',localized(r.message,tr)));
      const minutes=input('minutes',tr('间隔分钟数','Interval in minutes'),a.minutes,1,1440);
      const configure=(newMinutes,on)=>commit('action.activity.interval',{'interval.minutes':newMinutes,'interval.enabled':on},['minutes'],
        on?tr(`已开始计时，每 ${newMinutes} 分钟提醒一次。`,`Started. A reminder will appear every ${newMinutes} min.`):tr('已关闭提醒。','Reminders are off.'),'minutes');
      const row=form('start',enabled?tr('重新计时','Restart'):tr('开启提醒','Start'),()=>configure(minutes.valueAsNumber,true),'act-schedule');
      row.prepend(minutes,el('span','',tr('分钟','min')));
      if(enabled)row.append(click('stop',tr('关闭','Stop'),()=>configure(a.minutes,false),'act-stop'));
      const note=el('div','act-note');
      const showNotice=()=>{
        const actual=enabled&&draft.pending;
        notice.hidden=!actual&&!preview;notice.replaceChildren();if(notice.hidden)return;
        notice.dataset.kind=actual?'automatic':'preview';
        const copy=el('div','');copy.append(el('strong','',actual?tr('时间到了','Time’s up'):tr('预演 · 不改变计时','Preview · Timer unchanged')),el('span','',localized(r.message,tr)));
        notice.append(copy,click('dismiss',tr('知道了','Dismiss'),()=>{draft.pending=null;preview=false;save();showNotice();minutes.focus();}));
      };
      note.append(el('span','',standalone?tr('仅在应用页面打开时提醒','In-page alerts while this app is open'):tr('仅在原型打开时页内提示','In-page alerts while this prototype is open')),click('preview',tr('预演','Preview'),()=>{preview=true;showNotice();}));
      panel.append(row,note);grid.append(panel);showNotice();
      let checking=false,retryAt=0,clockText;
      tick=async()=>{
        const now=Date.now(),left=enabled?period-Math.max(0,now-anchor)%period:period;
        const next=duration(Math.ceil(left/1000));
        if(next!==clockText){
          display.textContent=clockText=next;
          face.style.setProperty('--elapsed',`${100*(1-left/period)}%`);
        }
        const due=dueAt(a,now,draft.seen);
        if(!due||checking||busy||now<retryAt)return;
        checking=true;
        try {
          // Another tab may have stopped, reset or changed the schedule. A read
          // cannot log anything and never asks the model to deliver a notice.
          const current=await readCurrent();
          if(token!==epoch||!root.isConnected)return;
          if(!current?.enabled||current.startedAt!==a.startedAt||current.minutes!==a.minutes){redraw();return;}
          if(retryAt)message.textContent=feedback;
          retryAt=0;draft.seen=due;draft.pending=due;preview=false;save();showNotice();
          notice.scrollIntoView({block:'nearest'});
        }catch {
          if(token!==epoch)return;
          retryAt=Date.now()+5000;message.textContent=tr('未能核对提醒设置，5 秒后重试。','Could not check reminder settings. Retrying in 5 seconds.');
        }finally{checking=false;}
      };
    }
    grid.after(message);
    const update=()=>{if(day!==dayKey()&&!busy){redraw();return;}void tick();};
    timer=setInterval(update,r&&a.enabled?500:1000);queueMicrotask(()=>{if(token===epoch)update();});
    if(!busy&&focus){const id=focus;focus='';queueMicrotask(()=>root.querySelector(`[data-testid="activity-${id}"]`)?.focus({preventScroll:true}));}
    return root;
  }
  return {render,stop,reset,save};
}
