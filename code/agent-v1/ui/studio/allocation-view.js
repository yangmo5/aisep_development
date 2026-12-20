// Only selection and unfinished input live in the tab. All completed records are read from the trial query.
export function minutes(text){const [h,m]=text.split(':').map(Number);return h*60+m;}
export function clock(n){return [Math.floor(n/60),n%60].map(x=>String(x).padStart(2,'0')).join(':');}
export function cell(row,column){return String.fromCharCode(64+row)+column;}
export function dateToday(){const d=new Date();return new Date(+d-d.getTimezoneOffset()*60000).toISOString().slice(0,10);}
// Suggestions are local to the visible day. The trial service checks the write again.
export function bookingConflict(rows,request,gap=0){
  const {group,resource,secondary,start,end}=request;
  const related=rows.filter(r=>!r.cancelled&&r.group===group&&
    (r.resource===resource||(secondary&&r.secondary===secondary))).sort((a,b)=>a.start-b.start);
  let first,cursor=start;
  for(const row of related){
    if(row.start>=cursor+(end-start)+gap)break;
    if(row.end+gap<=cursor)continue;
    first??=row;
    cursor=row.end+gap;
  }
  // A time input cannot express 24:00. Never roll an end into the following day.
  return first?{row:first,next:cursor+(end-start)<1440?cursor:null}:null;
}
// Older reservations can be closer together than a later rule permits. Only
// draw the actual free part of the buffer, up to the next use or midnight.
export function bookingBuffers(active,gap){
  const edges=new Map(),primary=new Map(),secondary=new Map();
  if(!gap)return edges;
  for(const row of [...active].sort((a,b)=>b.start-a.start)){
    const end=Math.min(1440,row.end+gap,primary.get(row.resource)??1440,secondary.get(row.secondary)??1440);
    edges.set(row.id,Math.max(row.end,end));
    primary.set(row.resource,row.start);
    if(row.secondary)secondary.set(row.secondary,row.start);
  }
  return edges;
}
function weekDays(day){
  const selected=new Date(day+'T00:00:00Z');
  if(!Number.isFinite(+selected))return [];
  const monday=+selected-((selected.getUTCDay()+6)%7)*86400000;
  return Array.from({length:7},(_,i)=>new Date(monday+i*86400000).toISOString().slice(0,10));
}
export function coveredDuration(rows){
  let end=0,total=0;
  for(const r of [...rows].sort((a,b)=>a.start-b.start)){
    total+=Math.max(0,r.end-Math.max(end,r.start));end=Math.max(end,r.end);
  }
  return total;
}
export function createAllocationView({tr,el,button,redraw,submit,storageKey}){
  let opposite=false;
  let draft={},notice='',player=null,media=null,epoch=0,timer,playing=null;
  if(storageKey)try{draft=JSON.parse(sessionStorage.getItem(storageKey)||'{}')??{};}catch{}
  const persist=()=>{if(storageKey)try{sessionStorage.setItem(storageKey,JSON.stringify(draft));}catch{}};
  function stop(){clearInterval(timer);player?.pause();playing=null;}
  function unload(){stop();epoch++;if(media)URL.revokeObjectURL(media.url);media=null;player=null;}
  function reset(){unload();opposite=false;draft={};notice='';persist();}
  function render(data,busy,error){
    const {plan,rows}=data.surface,grid=plan.kind==='grid',clip=plan.kind==='clip';
    const root=el('section','ax-app ax-'+plan.kind);root.dataset.testid='allocation';root.inert=busy;
    const head=el('header','ax-head'),main=el('div','ax-main'),form=el('form','ax-form');
    const hint=el('div','ax-hint',error||notice);hint.setAttribute('role','status');
    const status=(message,failed=false)=>{hint.textContent=message;hint.classList.toggle('ax-error',failed);hint.dataset.testid=failed?'allocation-error':'allocation-notice';};
    status(error||notice,Boolean(error));
    let group=grid?(plan.groups.includes(draft.group)?draft.group:plan.groups[0]):clip?media?.hash:draft.group||rows.at(-1)?.group||dateToday();
    const history=rows.filter(r=>r.group===group),active=history.filter(r=>!r.cancelled);
    const title=el('div','ax-title');title.append(el('h2','',data.title));head.append(title);
    if(grid)title.append(el('span','ax-meta',tr(`剩余 ${plan.rows*plan.columns-active.length} 个位置 · 共 ${plan.rows*plan.columns} 个`,`Available ${plan.rows*plan.columns-active.length} of ${plan.rows*plan.columns}`)));
    if(clip)title.append(el('span','ax-meta',tr('选取本机音频，在时间线上试听片段','Select a local file and audition a range')));
    root.append(head,main);
    function field(key,label,type='text',initial=''){
      const box=el('label','ax-field'),input=el('input');input.name=key;input.type=type;input.required=true;input.autocomplete='off';input.value=draft[key]??initial;
      if(type==='number'){input.step='0.001';input.min='0';}
      if(type!=='date')input.addEventListener('input',()=>{draft[key]=input.value;persist();status('');});
      box.append(el('span','',label),input);form.append(box);return input;
    }
    function save(values,message){
      const row={...values,id:crypto.randomUUID()};const input=Object.fromEntries(Object.entries(row).map(([k,v])=>['reserve.'+k,typeof v==='string'?v.trim():v]));
      stop();void submit('reserve',input,()=>{notice=message;draft={group};persist();});
    }
    function release(row,label){
      const b=button(tr('取消预留','Release'),'ghost small ax-release',()=>{
        if(busy)return;
        void submit('release',{'release.id':row.id,...(grid&&plan.swap?{'release.row':row.row,'release.column':row.column}:{})},()=>{notice=tr(`${label} 已释放，历史记录已保留。`,`${label} released. History was preserved.`);draft={group};persist();});
      });b.dataset.testid='release';return b;
    }
    function action(label,fn){const b=button(label,'primary ax-primary');b.dataset.testid='reserve';b.type='submit';form.append(b);form.onsubmit=e=>{e.preventDefault();if(!busy)fn();};}
    if(grid){
      const reverse=plan.reverseView&&opposite;
      if(plan.groups.length>1){
        const sessions=el('div','ax-sessions');for(const name of plan.groups){
          const b=button(name,'ghost small',()=>{if(name===group)return;if(draft.subject?.trim())return status(tr('请先保存或取消正在填写的内容。','Save or cancel the current entry first.'),true);draft={group:name};notice='';persist();redraw();});
          b.setAttribute('aria-pressed',String(name===group));sessions.append(b);
        }head.append(sessions);
      }
      if(plan.reverseView){
        const change=button(tr('对面视角','Opposite view'),'ghost small ax-reverse',()=>{
          opposite=!opposite;redraw();queueMicrotask(()=>document.querySelector('.ax-grid .ax-reverse')?.focus());
        });
        change.dataset.testid='reverse-grid';change.setAttribute('aria-pressed',String(reverse));head.append(change);
      }
      const map=el('div','ax-map'),front=el('div','ax-front',tr('前 方','FRONT')),aisle=el('div','ax-aisle');
      const seats=el('div','ax-seats');seats.style.setProperty('--count',plan.columns);
      let chosen=draft.group===group&&draft.row&&draft.column?cell(draft.row,draft.column):null;
      const byPosition=new Map(active.map(r=>[cell(r.row,r.column),r])),source=byPosition.get(chosen);
      if(plan.swap&&chosen&&source?.id!==draft.id){
        chosen=null;draft={group,subject:draft.subject??''};persist();
        notice=tr('刚才选的位置已变化，请重新选择。','Selection changed. Select again.');status(notice,true);
      }
      const choose=(selection,focus,edit=false)=>{
        draft={group,...selection};persist();redraw();
        queueMicrotask(()=>root.isConnected||document.querySelector(edit?'.ax-grid input[name=subject]':`.ax-grid [data-cell="${focus}"]`)?.focus());
      };
      const confirm=message=>{notice=message;draft={group};persist();};
      const lockedMessage=tr('已锁定的位置不能调换，请先解锁。','Unlock the position before exchanging it.');
      if(plan.swap){
        const guide=el('div','ax-summary');
        guide.append(el('span','',tr(`已安排 ${active.length} 个位置`,`${active.length} placed`)));
        if(plan.locking)guide.append(el('span','ax-lock-count',tr(`已锁定 ${active.filter(r=>r.locked).length}`,`${active.filter(r=>r.locked).length} locked`)));
        main.append(guide);
      }
      for(let i=0;i<plan.rows*plan.columns;i++){
        const index=reverse?plan.rows*plan.columns-1-i:i,row=Math.floor(index/plan.columns)+1,column=index%plan.columns+1;
        const code=cell(row,column),record=byPosition.get(code);
        const place=el('button','ax-place'+(record?' taken':'')+(record?.locked?' ax-locked':''));place.type='button';place.dataset.cell=code;
        place.setAttribute('aria-pressed',String(code===chosen));
        const occupant=record?.subject??tr('空闲','Available');
        place.title=code+' '+occupant+(record?.locked?tr(' 已锁定',' Locked'):'');place.setAttribute('aria-label',place.title);
        place.append(el('strong','',code),el('small','',record?.subject??tr('空闲','Free')));
        if(record?.locked)place.append(el('span','ax-lock-icon',tr('锁','L')));
        place.onclick=()=>{
          if(busy)return;
          notice='';
          if(plan.swap&&chosen===code){if(draft.subject?.trim()){form.querySelector('input')?.focus();return;}choose({},code);return;}
          if(plan.swap&&draft.id&&chosen){
            if(!source||source.id!==draft.id){notice=tr('刚才选的位置已变化，请重新选择。','Selection changed. Select again.');choose({},code);return;}
            if(source.locked||record?.locked){notice=lockedMessage;choose({},code);return;}
            const op=record?'swap':'move';
            const pair={id:source.id,row:source.row,column:source.column,toRow:row,toColumn:column,...(record?{other:record.id}:{})};
            const input=Object.fromEntries(Object.entries(pair).map(([k,v])=>[op+'.'+k,v]));
            const message=record?tr(`${chosen} 和 ${code} 已互换。`,`${chosen} and ${code} exchanged.`):tr(`${source.subject} 已移到 ${code}。`,`${source.subject} moved to ${code}.`);
            void submit(op,input,()=>confirm(message));return;
          }
          if(plan.swap&&draft.subject?.trim()&&record){status(tr('请先保存或取消正在填写的内容。','Save or cancel the current entry first.'),true);return;}
          if(record?.locked)notice=lockedMessage;
          choose({row,column,subject:draft.subject??'',...(record&&plan.swap?{id:record.id}:{})},code,!record);
        };seats.append(place);
      }
      aisle.append(seats);if(reverse){front.classList.add('ax-back');map.append(aisle,front);}else map.append(front,aisle);
      main.append(map);
      if(chosen){const row=byPosition.get(chosen);form.append(el('strong','ax-code',chosen));
        if(row){
          form.append(el('span','ax-person',row.subject));
          if(plan.locking){
            const op=row.locked?'unlock':'lock';
            const toggle=button(row.locked?tr('解锁','Unlock'):tr('锁定','Lock'),'ghost small ax-lock',()=>{
              if(busy)return;
              const input=Object.fromEntries(['id','row','column'].map(k=>[op+'.'+k,row[k]]));
              void submit(op,input,()=>confirm(row.locked?tr(`${chosen} 已解锁。`,`${chosen} unlocked.`):tr(`${chosen} 已锁定。`,`${chosen} locked.`)));
            });toggle.dataset.testid='position-'+op;form.append(toggle);
          }
          if(plan.release&&!row.locked)form.append(release(row,chosen));
          if(plan.swap&&!row.locked)form.append(el('span','ax-instruction',tr('再点一个位置互换，或点空位移过去。','Choose another position to exchange, or a vacancy to move.')));
        }
        else{const owner=field('subject',plan.subject);action(plan.swap?tr('放到这里','Assign'):tr('确认预留','Reserve'),()=>{
          if(!owner.value.trim())return status(tr(`请填写${plan.subject}。`,`Enter ${plan.subject}.`),true);
          save({row:draft.row,column:draft.column,group,subject:owner.value},plan.swap?tr(`${owner.value.trim()} 已安排在 ${chosen}。`,`${owner.value.trim()} assigned to ${chosen}.`):tr(`${chosen} 已留给 ${owner.value.trim()}`,`${chosen} reserved for ${owner.value.trim()}`));});}
        if(plan.swap){
          const cancel=button(tr('取消','Cancel'),'ghost small',()=>{notice='';choose({},chosen);});cancel.type='button';form.append(cancel);
          root.onkeydown=e=>{if(e.key==='Escape'){e.preventDefault();cancel.click();}};
        }
        main.append(form);
      }else if(!notice)main.append(el('p','ax-guide',plan.swap?tr(`点空位填写${plan.subject}，依次点两个已安排的位置就能互换。`,'Fill an empty position, then select two occupants to swap.'):tr('选择一个位置，登记或查看预留信息。','Select a position to reserve it or see its occupant.')));
    }else if(!clip){
      const date=field('group',tr('日期','Date'),'date',group);head.append(date.parentElement);
      const week=el('div','ax-week');
      head.append(week);date.value=group;
      const weekdays=tr(['一','二','三','四','五','六','日'],['Mon','Tue','Wed','Thu','Fri','Sat','Sun']);
      function paintWeek(){
        week.replaceChildren();
        weekDays(group).forEach((day,i)=>{
          const key=button('','ax-day',()=>{date.value=day;changeDay(true);});
          key.dataset.day=day;key.dataset.referenceKey='day.'+day;
          key.append(el('span','',weekdays[i]),el('b','',String(Number(day.slice(-2)))));
          key.setAttribute('aria-label',day);key.setAttribute('aria-pressed',String(day===group));
          if(rows.some(r=>!r.cancelled&&r.group===day))key.classList.add('has-bookings');
          week.append(key);
        });
      }
      // Chromium emits changes while a single date segment is being edited.
      // Keep the original input, its selected segment, and the last complete day.
      function changeDay(viaWeek){
        status('');notice='';
        if(date.value){
          group=draft.group=date.value;persist();paintWeek();
          if(viaWeek)week.querySelector('[aria-pressed=true]')?.focus({preventScroll:true});
        }
        paintAgenda();
      }
      date.oninput=()=>changeDay(false);
      const resourceName=value=>plan.capacity?`${plan.resource} ${value}`:value;
      let resource=field('resource',plan.resource);
      if(plan.capacity){
        const select=el('select');select.name='resource';
        for(let i=1;i<=plan.capacity;i++)select.append(new Option(resourceName(i),String(i)));
        select.value=draft.resource||'1';select.onchange=()=>{draft.resource=select.value;persist();status('');};
        resource.replaceWith(select);resource=select;
      }
      const other=plan.secondary?field('secondary',plan.secondary):null;
      const step=plan.stepMinutes,initial=step&&step>=900?0:540;
      const start=field('start',tr('开始','Start'),'time',clock(initial)),end=field('end',tr('结束','End'),'time',clock(initial+(step||60)));
      form.dataset.trialRule='interval.times';
      if(step)end.parentElement.firstChild.append(el('small','ax-step',tr(`${step} 分钟/段`,`${step} min blocks`)));
      const gap=plan.gapMinutes||0;
      action(tr('加入排期','Schedule'),()=>{
        const a=minutes(start.value),b=minutes(end.value),x=resource.value.trim(),y=other?.value.trim();
        if(!date.value)return status(tr('请选择日期。','Choose a date.'),true);
        if(!x||(other&&!y)||!(a<b))return status(tr('请补全资源，结束时间须晚于开始。','Complete the resources and choose a later end time.'),true);
        if(plan.stepMinutes&&(b-a)%plan.stepMinutes)return status(tr(`请选择 ${plan.stepMinutes} 分钟的整数倍。`,`Use a multiple of ${plan.stepMinutes} minutes.`),true);
        const conflict=bookingConflict(rows,{group:date.value,start:a,end:b,resource:x,secondary:y},gap);
        if(conflict){
          const {row,next}=conflict,who=x===row.resource?resourceName(x):y,when=clock(row.start)+'–'+clock(row.end);
          status(gap?tr(`${who} 在 ${when} 已有安排，需间隔 ${gap} 分钟。`,`${who} is booked ${when}. Allow ${gap} minutes between bookings.`):tr(`${who} 在 ${when} 已有安排。`,`${who} is booked ${when}.`),true);
          if(next===null)hint.append(tr('请换资源或时段。','Choose another resource or time.'));
          else hint.append(button(tr(`填入 ${clock(next)}–${clock(next+b-a)}`,`Use ${clock(next)}–${clock(next+b-a)}`),'ax-fill',()=>{
            draft.start=start.value=clock(next);draft.end=end.value=clock(next+b-a);persist();status('');start.focus();
          }));
          return;
        }
        save({group:date.value,resource:x,...(other?{secondary:y}:{}),start:a,end:b},tr('已加入排期。','Scheduled.'));
      });
      const list=el('div','ax-agenda');list.dataset.trialRule='interval.agenda';
      function paintAgenda(){
        list.replaceChildren();list.scrollTop=0;
        main.querySelector('.ax-past')?.remove();
        const history=rows.filter(r=>r.group===date.value),active=history.filter(r=>!r.cancelled);
        list.append(el('h3','',tr(`当日安排 · ${active.length}`,`Schedule · ${active.length}`)));
        const buffers=bookingBuffers(active,gap);
        for(const r of [...active].sort((a,b)=>a.start-b.start)){
          const line=el('div','ax-line'),period=clock(r.start)+'–'+clock(r.end),info=el('div','ax-slot');
          const name=[resourceName(r.resource),r.secondary].filter(Boolean).join(' · ');
          line.dataset.id=r.id;info.dataset.referenceKey='interval';info.setAttribute('aria-label',`${group} · ${period} · ${name}`);
          info.append(el('strong','',period),el('span','ax-person',name));line.append(info);
          if(plan.release)line.append(release(r,period));list.append(line);
          if(gap&&r.end<1440){
            const until=buffers.get(r.id),range=clock(r.end)+'–'+clock(until);
            const short=until<Math.min(1440,r.end+gap);
            const note=short?el('div','ax-gap ax-gap-short',tr(`已有安排 · 间隔 ${until-r.end} 分钟，现需 ${gap} 分钟`,`Existing booking · ${until-r.end} min apart, now requires ${gap} min`)):
              el('div','ax-gap',tr(`${range} · 预留 ${until-r.end} 分钟`,`${range} · ${until-r.end} min buffer`));
            note.dataset.id=r.id;note.dataset.referenceKey='interval.buffer';
            note.setAttribute('aria-label',`${group} · ${note.textContent} · ${name}`);list.append(note);
          }
        }
        if(!active.length)list.append(el('p','ax-guide',date.value?tr('当天暂无安排。','No bookings today.'):tr('请选择日期。','Choose a date.')));
        showCancelled(history);
      }
      main.append(list,form,hint);paintWeek();paintAgenda();
    }else{
      const pick=el('input');pick.name='file';pick.type='file';pick.accept='audio/*';pick.hidden=true;
      const select=button(tr(media?'更换音频':'选择音频',media?'Change file':'Choose audio'),'ghost small',()=>pick.click());head.append(pick,select);
      pick.onchange=async()=>{
        const file=pick.files?.[0];if(!file)return;unload();const current=epoch;status(tr('正在读取音频…','Loading audio…'));select.disabled=true;
        const url=URL.createObjectURL(file),audio=new Audio();
        try{
          const ready=new Promise((resolve,reject)=>{audio.onloadedmetadata=resolve;audio.onerror=reject;});audio.src=url;audio.preload='metadata';
          const [bytes]=await Promise.all([file.arrayBuffer().then(b=>crypto.subtle.digest('SHA-256',b)),ready]);
          if(current!==epoch){URL.revokeObjectURL(url);return;}
          const hash=Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('');
          if(!(audio.duration>0&&Number.isFinite(audio.duration)))throw Error();
          media={url,hash,name:file.name,limit:Math.round(audio.duration*1000)};player=audio;notice='';redraw();
        }catch{URL.revokeObjectURL(url);if(current===epoch){notice=tr('这个文件无法试听，请重新选择音频。','Could not play this file. Choose another audio file.');redraw();}}
      };
      if(media){
        const seconds=media.limit/1000;player.controls=true;main.append(el('strong','ax-source',media.name+' · '+seconds+' s'),player);
        const name=field('subject',plan.subject),start=field('start',tr('起点（秒）','From (s)'),'number',0),end=field('end',tr('终点（秒）','To (s)'),'number',Math.min(5,seconds));
        action(tr('保存片段','Save clip'),()=>{
          const a=Math.round(Number(start.value)*1000),b=Math.round(Number(end.value)*1000);
          if(!name.value.trim()||!(a>=0&&b>a&&b<=media.limit))return status(tr(`请填写名称，起止时间应在 0 至 ${seconds} 秒内，终点须晚于起点。`,`Name the clip and select a valid range within 0–${seconds} seconds.`),true);
          save({group,subject:name.value,start:a,end:b,limit:media.limit},tr('片段已保存。','Clip saved.'));
        });main.append(form,hint);
        const play=async r=>{
          stop();const audio=player;playing=r;audio.currentTime=r.start/1000;
          try{await audio.play();if(audio!==player||playing!==r)return;
            timer=setInterval(()=>{if(audio.currentTime>=r.end/1000||audio.ended){stop();audio.currentTime=r.end/1000;}},25);
          }catch{status(tr('请重新选择音频后再试。','Reselect the audio and try again.'),true);}
        };
        const tracks=el('div','ax-tracks');tracks.append(el('h3','',tr(`已标记 ${active.length} 段`,`Clips · ${active.length}`)+(plan.union?' · '+tr('不重复时长 ','Unique time ')+coveredDuration(active)/1000+' s':'')));
        for(const r of active){const b=button('▶  '+r.subject,'ghost small',()=>void play(r));b.dataset.play=r.id;
          const track=el('div','ax-track'),fill=el('span');fill.style.left=r.start/media.limit*100+'%';fill.style.width=(r.end-r.start)/media.limit*100+'%';track.append(fill);
          const line=el('div','ax-line');line.append(b,track,el('span','',`${r.start/1000}–${r.end/1000} s`));tracks.append(line);
        }main.append(tracks);
      }
      main.append(el('p','ax-guide',tr(`文件只在本页读取。已保存 ${rows.length} 个标记，刷新后重选原音频即可恢复。`,`Files stay on this page. Re-select the same audio after reloading to restore its marks. ${rows.length} saved.`)));
    }
    if(!hint.parentElement)main.append(hint);
    if(grid)showCancelled(history);
    function showCancelled(history){
      if(!history.some(r=>r.cancelled))return;
      const past=el('details','ax-past');past.append(el('summary','',tr('已取消的记录','Cancelled reservations')));
      for(const r of history.filter(x=>x.cancelled))past.append(el('p','',grid?`${cell(r.row,r.column)} · ${r.subject}`:`${clock(r.start)}–${clock(r.end)} · ${[r.resource,r.secondary].filter(Boolean).join(' · ')}`));main.append(past);
    }
    return root;
  }
  return {render,reset,stop,unload};
}
