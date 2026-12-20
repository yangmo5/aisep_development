// The service records each transition and the one-shot reminder. This ticker
// only extrapolates from a fresh server reading until the next transition.
export function createTimerView({el,tr,button,submit}){
  let tick,draft='',anchor,observed;
  const time=seconds=>[Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(n=>String(n).padStart(2,'0')).join(':');
  function stop(){clearInterval(tick);}
  function render(view,busy,error){
    stop();const {phase,target,notified,enabled,elapsed}=view;
    if(observed!==view){anchor=performance.now();observed=view;}
    const root=el('section','bp-timer');root.dataset.testid='session-timer';
    const clock=el('output','bp-clock'),progress=el('progress');progress.max=target;progress.setAttribute('aria-label',tr('累计进度','Active progress'));
    const controls=el('div','bp-timer-controls'),settings=el('form','bp-timer-controls');
    const send=(op,values={})=>{if(!busy){stop();void submit('action.timer.'+op,values,()=>{if(op==='change')draft='';});}};
    const action=(op,label)=>{const btn=button(label,'ghost small',()=>send(op));btn.disabled=busy;btn.dataset.testid='timer-'+op;return btn;};
    const status=el('p','bp-timer-note',error||(notified?tr('已达到提醒时长，本次已提醒。','Target reached. Reminder sent for this session.'):enabled?
      tr(`累计 ${time(target)} 时提醒一次` ,`One reminder after ${time(target)} of active time`):tr('已关闭提醒','Reminders off')));
    status.setAttribute('role',notified?'alert':'status');
    const main=phase===0?action('start',tr('开始','Start')):phase===1?action('pause',tr('暂停','Pause')):action('resume',tr('继续','Resume'));
    main.className='btn primary';controls.append(main);if(phase)controls.append(action('end',tr('结束','End')));
    const input=el('input');input.type='number';input.min='1';input.max='86400';input.step='1';input.required=true;input.value=draft||String(target);input.disabled=busy;
    input.oninput=()=>{draft=input.value;};const label=el('label','',tr('提醒时长（秒）','Target (seconds)'));label.append(input);
    const change=button(enabled?tr('调整提醒','Change target'):tr('开启提醒','Enable reminder'),'ghost small');change.type='submit';change.disabled=busy;
    settings.onsubmit=e=>{e.preventDefault();send('change',{'change.seconds':input.valueAsNumber});};settings.append(label,change);if(enabled)settings.append(action('cancel',tr('取消提醒','Cancel reminder')));
    root.append(el('h2','',tr('有效时长','Active time')),clock,progress,status,controls,settings,
      el('small','studio-muted',tr('暂停期间不计时。请保持页面打开以接收提醒。','Paused time is excluded. Keep this page open for reminders.')));
    const update=()=>{
      const value=elapsed+(phase===1?Math.max(0,Math.floor((performance.now()-anchor)/1000)):0);
      clock.textContent=time(value);progress.value=Math.min(value,target);
      if(phase&&value>=target&&enabled&&!notified&&!busy&&!error)send('notify');
    };
    if(!busy)tick=setInterval(update,250);
    clock.textContent=time(elapsed);progress.value=Math.min(elapsed,target);
    return root;
  }
  return {stop,render};
}
