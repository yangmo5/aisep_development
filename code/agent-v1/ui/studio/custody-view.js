// This editor consumes role-scoped query results in both Studio and the released
// application. The selected record is an order ID, never a row index or name.
export function custodyAlert(plan,row,now){
  if(row.status==='arrived'&&row.arrived&&now-row.arrived>120)return 'delay';
  if(row.status!=='ready')return '';
  const age=now-row.finished;
  return plan.escalate&&age>plan.escalate*1440?'escalated':plan.days&&age>plan.days*1440?'late':'';
}
export function custodyConflict(ranges,asset,start,end,ignore){
  return ranges.find(r=>!r.void&&(!ignore||r.id!==ignore)&&asset===r.asset&&r.start<end&&start<r.end);
}
export function custodyOrder(plan,rows,day){
  return plan.prefix+'-'+day+'-'+String(rows.filter(r=>r.day===day).length+1).padStart(3,'0');
}
export function createCustodyView({tr,el,button,submit,redraw,storageKey}){
  const mark=(node,key)=>{node.dataset.testid='sv-'+key;return node;};
  const box=(cls,...nodes)=>{const node=el('div','sv-'+cls);node.append(...nodes.filter(n=>n!=null));return node;};
  const note=text=>el('p','sv-note',text),head=text=>el('h3','sv-heading',text);
  const act=(k,text,fn,main=false)=>{const b=mark(button(text,main?'primary small':'ghost small',fn),k);b.type='button';return b;};
  const details=(k,text,open=false)=>{const d=mark(el('details','sv-detail'),k);d.open=open;d.append(el('summary','',text));return d;};
  const local=d=>new Date(+d-d.getTimezoneOffset()*60000).toISOString().slice(0,16);
  const stamp=minute=>local(new Date(minute*60000)),show=m=>m?stamp(m).replace('T',' '):'—';
  const parse=iso=>Math.floor(Date.parse(iso)/60000),money=cents=>(cents/100).toFixed(2);
  const cents=s=>/^\d{1,10}(\.\d{1,2})?$/.test(s)?Math.round(Number(s)*100):NaN;
  const kg=s=>/^\d{1,8}(\.\d{1,3})?$/.test(s)?Math.round(Number(s)*1000):NaN;
  const stores=new Map();let notice=null,openPanel='',lastRecord='';
  function reset(){for(const key of stores.keys())try{sessionStorage.removeItem(key);}catch{}stores.clear();notice=null;openPanel=lastRecord='';}
  function render({surface,roleId,participant,actorId},busy,issue){
    const {plan,rows,contacts=[],storage=[],stations=[],accounts=[],payments=[],receipts=[],trail=[]}=surface;
    const desk=roleId==='role.owner',driver=roleId==='role.carrier',worker=roleId==='role.operator',manager=roleId==='role.manager';
    const self=actorId??((participant??1)===1?'trial.actor.'+roleId:`trial.person.${participant}.${roleId}`);
    const key=storageKey+'/'+self,now=Math.floor(Date.now()/60000),today=stamp(now).slice(0,10);
    const root=mark(el('section','sv-root'),'view');root.inert=busy;
    let saved=stores.get(key)??{};
    if(!stores.has(key))try{saved=JSON.parse(sessionStorage.getItem(key))??{};}catch{}
    function keep(patch){Object.assign(saved,patch);stores.set(key,saved);try{sessionStorage.setItem(key,JSON.stringify(saved));}catch{}}
    function go(patch){notice=null;openPanel='';keep(patch);redraw();}
    const status={booked:tr('已预约','Booked'),assigned:tr('已指派','Assigned'),travelling:tr('接运中','En route'),onsite:tr('已到达','On site'),collected:tr('已接到','Collected'),failed:tr('接运失败','Pickup failed'),arrived:tr('待入位','At desk'),stored:tr('已入位','Stored'),planned:tr('已排期','Scheduled'),processing:tr('处理中','Processing'),ready:tr('待交接','Awaiting pickup'),done:tr('已完成','Complete'),cancelled:tr('已取消','Cancelled'),held:tr('异常挂起','On hold')};
    const label=r=>status[r.held?'held':r.status],stage=r=>[['booked','failed','assigned','travelling','onsite','collected'],['arrived','stored'],['planned'],['processing'],['ready'],['done','cancelled']].findIndex(a=>a.includes(r.status));
    const alertText=r=>({late:tr('逾期未领取','Overdue'),escalated:tr('请主管跟进','Supervisor needed'),delay:tr('已等待超 2 小时','Waiting over 2 hours')})[custodyAlert(plan,r,now)];
    const account=r=>accounts.find(a=>a.id===r.id),needs=r=>r.held||alertText(r)||account(r)?.pending||r.status==='failed';
    const task=r=>!r.held&&(driver?['assigned','travelling','onsite','collected'].includes(r.status):worker?r.status==='planned'&&(!r.primary||r.second&&r.primary===self||!r.second&&plan.verifier==='peer'&&r.primary!==self)||r.status==='processing'&&r.primary===self:manager?needs(r)||r.primary&&!r.second&&r.status==='planned'&&plan.verifier==='supervisor':['booked','arrived','stored','ready','failed'].includes(r.status));
    const owned=rows.filter(r=>task(r)||(manager&&needs(r))),ready=rows.filter(r=>r.status==='ready');
    const groups=[['work',tr('待我处理','My tasks'),owned],...(desk||manager?[['ready',status.ready,ready]]:[]),['all',tr('全部','All'),rows]];
    const group=groups.find(g=>g[0]===saved.group)??groups[owned.length?0:groups.length-1];
    const search=group[0]==='ready'&&plan.suffixSearch&&desk;
    const displayed=group[2].filter(r=>!search||!saved.suffix||r.tail===saved.suffix).slice().reverse();
    const isNew=desk&&(!rows.length||saved.creating),selected=!isNew&&(displayed.find(r=>r.id===saved.selected)??displayed[0]);
    const currentId=selected?.id??'',scope=key+'/'+currentId;
    if(lastRecord!==scope){openPanel='';lastRecord=scope;}
    const cacheKey='form/'+(currentId||(isNew?'new':'none')),draft=saved[cacheKey]??{};
    const save=patch=>{Object.assign(draft,patch);keep({[cacheKey]:draft});};
    const val=(k,d='')=>String(draft[k]??d).trim();
    const field=(k,title,type='text',d='',placeholder='')=>{
      const wrap=el('label','sv-field',title),input=el(Array.isArray(type)?'select':'input','sv-input');input.name=k;input.autocomplete='off';input.placeholder=placeholder;
      if(Array.isArray(type)){for(const [id,label] of type)input.add(new Option(label,id));}else input.type=type;
      input.value=val(k,d);input.oninput=()=>save({[k]:input.value});input.onchange=()=>{save({[k]:input.value});if(Array.isArray(type)){openPanel=input.closest('details[open]')?.dataset.panel??openPanel;redraw();}};wrap.append(input);return wrap;
    };
    const warn=(text,kind='bad')=>{notice={key,text,kind};redraw();};
    const required=()=>warn(tr('请填好必填项并检查时间、编号与数值。输入已保留。','Check the required fields, dates, identifiers and amounts. Your input is saved.'));
    function write(op,values,text,clear=[],id=currentId,after={}){
      const input=Object.fromEntries(Object.entries({id,event:crypto.randomUUID(),at:now,...values}).map(([k,v])=>[op+'.'+k,v]));
      notice=null;
      return submit({actionId:'action.interaction.'+op,input},next=>{
        const updated=next?.surface?.rows?.find(r=>r.id===id);
        for(const k of clear)delete draft[k];
        save({});keep({...(op.startsWith('block')?{}:{group:'all',selected:id,creating:false}),...after});
        const held=updated?.held??false;
        notice={key,kind:held?'bad':'ok',text:held?tr(`${id} 已挂起，请${plan.roles[3]}查看差异和原因。`,`${id} on hold. ${plan.roles[3]} must review it.`):text};
      });
    }
    const top=box('bar',el('h2','sv-title',tr('服务单','Service orders')));
    if(desk&&rows.length)top.append(act('new',isNew?tr('返回列表','Back to orders'):tr('新建服务单','New order'),()=>go({creating:!isNew}),!isNew));
    root.append(top);
    if(!isNew){
      const filters=box('tabs');for(const [id,title,list] of groups){const btn=act('tab-'+id,`${title}  ${list.length}`,()=>go({group:id,suffix:'',selected:''}));btn.setAttribute('aria-pressed',String(id===group[0]));filters.append(btn);}root.append(filters);
      if(search){
        const form=el('form','sv-find'),term=mark(el('input','sv-input'),'suffix');term.type='search';term.maxLength=4;term.inputMode='numeric';term.value=saved.suffix??'';term.placeholder=tr('电话后四位','Last four digits');term.setAttribute('aria-label',term.placeholder);
        const lookup=()=>!term.value||/^\d{4}$/u.test(term.value)?go({suffix:term.value,selected:''}):warn(tr('请输入四位数字。','Enter four digits.'));
        form.onsubmit=e=>{e.preventDefault();lookup();};form.append(term,act('search',tr('搜索','Search'),lookup),act('clear',tr('清空','Clear'),()=>go({suffix:''})));root.append(form);
      }
      const list=mark(box('list'),'list');
      for(const r of displayed){const btn=act('select-'+r.id,'',()=>go({selected:r.id,group:group[0]}));btn.classList.add('sv-tile');btn.setAttribute('aria-pressed',String(currentId===r.id));
        btn.append(box('bar',el('strong','',r.item),el('span',needs(r)?'sv-alert':'sv-state',label(r))),el('small','',r.id),el('small','',alertText(r)||[r.customer,'•••• '+r.tail].join(' · ')));list.append(btn);}
      if(displayed.length)root.append(list);else root.append(note(search&&saved.suffix?tr('没有匹配的待交接单。','No matching pending handovers.'):tr('这里暂无单据。','No orders in this view.')));
    }
    const noticeText=issue||(notice?.key===key&&notice.text);
    if(noticeText){const msg=mark(el('div',issue||notice?.kind==='bad'?'sv-bad':'sv-ok',noticeText),'notice');msg.setAttribute('role','status');root.append(msg);}
    if(isNew){booking();return root;}
    if(selected){
      const r=selected,idx=stage(r),contact=contacts.find(c=>c.id===r.id),slot=storage.find(s=>s.id===r.slot),work=stations.find(s=>s.id===r.station);
      const card=box('card',box('bar',head(`${r.item} · ${r.type}`),el('span',needs(r)?'sv-alert':'sv-state',label(r))),el('div','sv-code',r.id));
      const line=box('steps');[tr('接运','Collect'),plan.storage,tr('核对','Check'),plan.process,tr('交接','Return'),tr('完成','Done')].forEach((text,i)=>line.append(el('span',i===idx?'current':i<idx?'past':'',text)));
      if(r.status!=='cancelled')card.append(line);
      const meta=box('facts');for(const [k,v] of [[plan.customer,[r.customer,contact?.phone??'•••• '+r.tail].join(' · ')],[tr('接运时段','Appointment'),show(r.start)+' – '+show(r.end).slice(11)],[tr('接运地址','Address'),!worker&&r.address],[tr('接运人','Collector'),r.person],[tr('服务','Service'),r.service],[tr('随附物品','Items'),r.extras],[tr('备注','Notes'),r.memo],[plan.storage,slot&&`${slot.asset} · ${r.tag}`],[plan.equipment,work&&`${work.asset} · ${show(work.start)} – ${show(work.end).slice(11)}`],[plan.result,r.label&&`${r.label} · ${r.grams/1000} kg`],[tr('存放位置','Location'),r.position],[tr('物品处理','Handling'),r.treatment]])if(v)meta.append(box('fact',el('small','',k),el('span','',v)));
      card.append(meta);if(alertText(r))card.append(mark(el('div','sv-bad',alertText(r)),'alert'));root.append(card);
      workflow(r,slot,work);
      if((manager||desk)&&plan.finance)ledger(r);
      if(manager&&!r.started&&!['cancelled','done','ready'].includes(r.status))cancel(r);
      if(manager)history(r);
      if((desk||manager)&&!isNew)printOptions(r,slot,work,contact);
    }
    if(manager)downtime();
    return root;
    function booking(){
      const keys=['customer','phone','item','type','date','from','until','address','service','extras','memo'];
      const card=box('section',head(tr('预约资料','Booking details')),box('grid',field('customer',plan.customer),field('phone',tr('联系电话','Phone'),'tel'),field('item',plan.item+tr('名',' name')),field('type',tr('种类','Type')),field('date',tr('预约日期','Booking date'),'date',today),field('from',tr('接运开始','Pickup from'),'time','10:00'),field('until',tr('接运结束','Pickup until'),'time','11:00'),field('address',tr('接运地址','Address')),field('service',tr('服务','Service'),'text',plan.service),field('extras',tr('随附物品（选填）','Accompanying items (optional)')),field('memo',tr('备注（选填）','Notes (optional)'))));
      const current=()=>{
        const date=val('date',today),phone=val('phone').replace(/[+ ()-]/gu,''),day=date.replaceAll('-','');
        return {customer:val('customer'),item:val('item'),type:val('type'),address:val('address'),phone,tail:phone.slice(-4),service:val('service',plan.service),day,
          start:parse(date+'T'+val('from','10:00')),end:parse(date+'T'+val('until','11:00')),memo:val('memo'),extras:val('extras')};
      };
      function register(confirmed=false){
        const data=current();if(!/^\d{4,}$/.test(data.phone)||!data.customer||!data.item||!data.type||!data.address||!data.service||!(data.start<data.end))return required();
        const id=custodyOrder(plan,rows,data.day),possible=contacts.filter(r=>r.phone===data.phone&&r.item===data.item&&r.day===data.day);
        if(possible.length&&(!confirmed||saved.duplicate!==JSON.stringify(data)||plan.duplicate==='reject')){
          keep({duplicate:JSON.stringify(data)});return warn(tr('可能重复，请先核对 ','Check possible duplicates ')+possible.map(p=>p.id).join(' · '));
        }
        return write('book',{...data,confirmed},tr(`${id} 已预约，请指派接运人。`,`${id} booked. Assign a collector.`),keys,id,{duplicate:''});
      }
      const controls=box('bar',note(tr('单号按预约日自动生成。','Numbered by appointment date.')));
      if(saved.duplicate&&saved.duplicate===JSON.stringify(current())){
        controls.append(act('dismiss',tr('取消另建','Keep existing'),()=>go({duplicate:''})));
        if(plan.duplicate==='warn')controls.append(act('confirm',tr('确认另建','Create separately'),()=>register(true),true));
        card.addEventListener('input',()=>{if(saved.duplicate){keep({duplicate:''});controls.replaceChildren(act('book',tr('保存预约','Book'),()=>register(),true));}});
      }else controls.append(act('book',tr('保存预约','Book'),()=>register(),true));
      card.append(controls);root.append(card);
    }
    function interval(op,store,r,slot,work){
      const block=op.startsWith('block'),resume=op==='resume',table=store?storage:stations;
      const begin=block?now:resume?work.end:store?r.end:slot.end;
      const a=op+'Asset',s=op+'Start',e=op+'End',why=op+'Reason',tag='tag';
      const name=store?plan.storage:plan.equipment,first=stamp(begin),last=stamp(begin+(store&&!block?240:60));
      const title=block?tr('登记停用或维护','Schedule downtime'):resume?tr('重排后重新核对','Reschedule and repeat checks'):store?tr('分配','Assign ')+name:tr('预约','Book ')+name;
      const form=box('grid',field(a,name),field(s,tr('开始','Start'),'datetime-local',first),field(e,tr('结束','End'),'datetime-local',last));
      if(store&&!block)form.append(field(tag,tr('标识卡号','Tag')));
      if(block||resume)form.append(field(why,tr('原因','Reason')));
      const conflict=(table,asset,start,end,ignore)=>{
        const clash=custodyConflict(table,asset,start,end,ignore);if(!clash)return false;
        const other=[...new Set(table.map(v=>v.asset))].filter(code=>code!==asset&&!custodyConflict(table,code,start,end));
        const suffix=other.length?tr('。空闲 ',' · Available ')+other.join(' / '):tr('。请换编号或改期。',' · Change the resource or time.');
        warn(`${asset} ${clash.disabled?tr('维护或停用','Unavailable'):tr('冲突','Conflict')+' '+clash.order} · ${show(clash.start)} – ${show(clash.end)}${suffix}`);return true;
      };
      const saveWindow=()=>{
        const asset=val(a),start=parse(val(s,first)),end=parse(val(e,last));
        if(!asset||!(start<end)||(block||resume)&&!val(why)||store&&!block&&!val(tag))return required();
        if(conflict(table,asset,start,end))return;
        if(!block&&!store){
          if(start<slot.start||resume&&start<r.started)return warn(tr('新时段早于上一环节，请调整。','Choose a later time.'));
          if((!resume||plan.release==='completion')&&conflict(storage,slot.asset,slot.start,plan.release==='completion'?end:start,slot.id))return;
        }
        return write(op,{asset,start,end,...(block||resume?{reason:val(why)}:{}),...(store&&!block?{tag:val(tag)}:{})},tr('已保存时段。','Time saved.'),[a,s,e,why,tag],block?'maintenance-'+crypto.randomUUID():r.id);
      };
      const card=box('section',head(title),form);
      if(!block)card.append(note(plan.release==='completion'?tr(`${plan.storage} 保留到${plan.process}结束。`,`Keep ${plan.storage} until completion.`):tr(`${plan.storage} 在${plan.process}开始时释放。`,`Release ${plan.storage} at processing start.`)));
      const slots=table.filter(r=>!r.void);if(slots.length){const d=details(op+'Times',tr(`已占时段 · ${slots.length}`,`Reserved · ${slots.length}`));for(const w of slots)d.append(note([w.asset,show(w.start)+' – '+show(w.end),w.order||w.reason].join(' · ')));card.append(d);}
      card.append(act(op,title,saveWindow,true));return card;
    }
    function workflow(r,slot,work){
      const st=r.status;
      if(r.held){
        if(!manager){root.append(note(tr(`等待${plan.roles[3]}处理。`,`Awaiting ${plan.roles[3]}.`)));return;}
        if(r.exception==='interrupted'){root.append(interval('resume',false,r,slot,work));return;}
        const mismatch=trail.findLast(e=>e.order===r.id&&e.after==='held');
        root.append(box('section',head(tr('核对差异','Identity mismatch')),mismatch&&note(eventText(mismatch)),field('resolveWhy',tr('核实情况及处理原因','Resolution and reason')),
          act('resolve',tr('解除挂起并重新核对','Release hold and recheck'),()=>val('resolveWhy')?write('resolve',{reason:val('resolveWhy')},tr('已解除挂起，两人需重新核对。','Repeat both checks.'),['resolveWhy']):required(),true)));return;
      }
      if(desk&&['booked','assigned','failed'].includes(st)){
        const reassign=st!=='booked';root.append(box('section',head(reassign?tr('改派接运','Reassign'):tr('指派接运','Assign collection')),box('grid',field('person',plan.roles[1]),reassign?field('why',tr('改派原因','Reason')):null),
          act('assign',reassign?tr('保存改派','Reassign'):tr('指派','Assign'),()=>val('person')&&(!reassign||val('why'))?write('assign',{person:val('person'),reason:val('why')},tr(`已指派给 ${val('person')}，下一步由${plan.roles[1]}办理。`,`Assigned to ${val('person')}.`),['person','why']):required(),true)));
      }
      if(driver&&task(r)){
        const next={assigned:['depart','出发','Depart'],travelling:['arrive','到达现场','Arrive'],onsite:['collect','确认接到','Collect'],collected:['deliver','送达','Deliver']}[st];
        const wrap=box('section',act('travel-'+next[0],tr(next[1],next[2]),()=>write('travel',{step:next[0],reason:''},tr('接运进度已更新。','Progress updated.')),true));
        if(st!=='collected'){const d=panel('failure',tr('接运失败','Collection failed'));d.append(field('failReason',tr('失败原因','Reason')),act('fail',tr('登记失败','Record failure'),()=>val('failReason')?write('travel',{step:'fail',reason:val('failReason')},tr('已登记，请前台改派。','Recorded. The desk can reassign.'),['failReason']):required()));wrap.append(d);}root.append(wrap);
      }
      if(desk&&st==='arrived')root.append(interval('store',true,r));
      if(desk&&st==='stored')root.append(interval('plan',false,r,slot));
      if(st==='planned'&&(worker||manager))verify(r,work);
      if(st==='processing'&&worker&&r.primary===self)finish(r,work);
      if(st==='ready'&&(desk||manager)){
        if(desk)handover(r);
        const contact=panel('outreach',tr('人工联系记录','Contact log'));contact.append(field('outcome',tr('本次联系结果','Outcome')),act('contact',tr('登记联系','Log contact'),()=>val('outcome')?write('contact',{reason:val('outcome')},tr('已登记联系结果。','Contact logged.'),['outcome']):required()));root.append(contact);
      }
      if(st==='done'&&(desk||manager)){const proof=receipts.find(e=>e.id===r.id);if(proof)root.append(box('ok',tr('已交接','Handed over'),note([proof.signature||proof.recipient,proof.tracking,show(proof.at),proof.actor].filter(Boolean).join(' · '))));}
    }
    function verify(r,work){
      const second=!!r.primary,peer=plan.verifier==='peer';
      if(r.second){
        if(r.primary!==self){root.append(note(tr('两人已核对，请首位经办人开始。','Both checks complete. The original operator can begin.')));return;}
        root.append(box('section',head(tr('双人核对通过','Both checks passed')),field('actualStart',tr('实际开始','Actual start'),'datetime-local',stamp(work.start)),
          act('begin',tr('开始','Start ')+plan.process,()=>{const start=parse(val('actualStart',stamp(work.start)));return start>=work.start&&start<work.end?write('begin',{start},tr('已开始','Started ')+plan.process,['actualStart']):warn(tr('请选择排期内的开始时间。','Choose a start inside the reserved interval.'));},true)));return;
      }
      if(!second&&!worker||second&&((peer?!worker:!manager)||self===r.primary)){
        root.append(note(second?tr(`首核已完成。请另一位${plan.roles[peer?2:3]}独立复核。`,`A different ${plan.roles[peer?2:3]} must verify.`):tr(`等待${plan.roles[2]}首核。`,`Waiting for ${plan.roles[2]}.`)));return;
      }
      const keys=['checkOrder','checkItem','checkTail','checkTag'];
      root.append(box('section',head(second?tr('独立复核','Independent verification'):tr('首次身份核对','First identity check')),
        note(tr('请按实物标识填写，任一项不符会挂起本单并记录差异。','Read from the physical tag. A mismatch places only this order on hold.')),
        box('grid',field(keys[0],tr('单号','Order number')),field(keys[1],plan.item+tr('名',' name')),field(keys[2],tr('电话后四位','Last four digits')),field(keys[3],tr('标识卡号','Storage tag'))),
        act('check',second?tr('提交复核','Verify'):tr('提交核对','Check'),()=>keys.every(k=>val(k))?write(second&&!peer?'verify':'check',{order:val(keys[0]),item:val(keys[1]),tail:val(keys[2]),tag:val(keys[3])},second?tr('核对通过，请首核人员开始处理。','Verified. First operator may start.'):tr('首核通过，等待独立复核。','Waiting for independent verification.'),keys):required(),true)));
    }
    function finish(r,work){
      const keys=['actualEnd','label','weight','position','treatment'];
      const form=box('grid',field(keys[0],tr('实际结束','Actual end'),'datetime-local',stamp(work.end)),field('label',plan.result+tr('编号',' ID')),field('weight',tr('重量（kg）','Weight (kg)'),'text','','0.000'),field('position',tr('存放位置','Location')));
      if(r.extras)form.append(field('treatment',tr('随附物品处理','How items were handled')));
      const failure=panel('interruption',tr('处理中断','Processing interrupted'));failure.append(field('interruptWhy',tr('中断原因','Reason')),act('interrupt',tr('挂起并等待重排','Hold for rescheduling'),()=>val('interruptWhy')?write('interrupt',{reason:val('interruptWhy')},tr('已记录中断。','Interruption logged.'),['interruptWhy']):required()));
      root.append(box('section',head(tr('登记结果','Record result')),form,act('finish',tr('完成并转待交接','Finish for pickup'),()=>{
        const end=parse(val('actualEnd',stamp(work.end))),label=val('label'),grams=kg(val('weight')),position=val('position'),treatment=val('treatment');
        if(!(end>r.started)||!label||!(grams>0)||!position||r.extras&&!treatment)return required();
        if(rows.some(x=>x.label===label))return warn(tr('结果编号已使用，请核对实物。','Output ID already in use. Check the physical label.'));
        return write('finish',{end,label,grams,position,treatment},tr('已登记结果，等待交接。','Ready for handover.'),keys);
      },true),failure));
    }
    function handover(r){
      const keys=['returnOrder','returnName','returnTail','returnLabel','returnWeight','mode','signature','recipient','tracking'];
      const mode=plan.shipping?val('mode','pickup'):'pickup',ship=mode==='ship';
      const form=box('grid',field('returnOrder',tr('核对单号','Order')),field('returnName',plan.customer),field('returnTail',tr('电话后四位','Last four digits')),field('returnLabel',plan.result+tr('编号',' ID')),field('returnWeight',tr('核对重量（kg）','Weight (kg)')));
      if(plan.shipping)form.append(field('mode',tr('交接方式','Handover'),[['pickup',tr('到店领取','Pickup')],['ship',tr('寄送','Shipping')]],'pickup'));
      if(ship)form.append(field('recipient',tr('收件人','Recipient')),field('tracking',tr('运单号','Tracking number')));else form.append(field('signature',tr('领取人签字','Signed by')));
      root.append(box('section',head(tr('交接核对','Handover check')),form,act('handover',tr('确认交接','Complete handover'),()=>{
        const [order,customer,tail,label,weight]=keys.map(k=>val(k)),grams=kg(weight),signature=ship?'':val('signature'),recipient=ship?val('recipient'):'',tracking=ship?val('tracking'):'';
        if(!order||!customer||!tail||!label||!(grams>0)||(ship?!recipient||!tracking:!signature))return required();
        if(order!==r.id||customer!==r.customer||tail!==r.tail||label!==r.label||grams!==r.grams)return warn(tr('交接信息不一致，未办理。请核对原单和结果标识。','Handover information differs. Recheck the original and the output label.'));
        return write('handover',{order,customer,tail,label,grams,signature,recipient,tracking,mode},tr(`${order} 已完成交接。`,`${order} handed over.`),keys);
      },true)));
    }
    function panel(id,title,initial=false){
      const d=details(id,title,openPanel?openPanel===id:initial);
      d.dataset.panel=id;
      d.ontoggle=()=>{if(d.isConnected){if(d.open)openPanel=id;else if(openPanel===id)openPanel='';}};return d;
    }
    function ledger(r){
      const a=account(r);if(!a)return;
      const history=payments.filter(p=>p.order===r.id),labels={charge:tr('费用','Fee'),receive:tr('收款','Received'),reverse:tr('冲正','Reverse'),settled:tr('取消结算','Cancellation'),request:tr('申请退款','Request refund'),refund:tr('已批准退款','Refunded')};
      const balance=tr(`应收 ${money(a.due)} · 实收 ${money(a.paid)}`,`Due ${money(a.due)} · Paid ${money(a.paid)}`);
      const pane=panel('ledger',tr('结算','Payments')+'　'+balance,!!a.pending);
      if(a.pending)pane.append(box('bad',tr('待审批退款 ','Refund pending ')+money(a.pending)));
      if(manager&&a.pending)pane.append(field('refundWhy',tr('审批原因','Approval reason')),act('refund',tr('批准退款','Approve refund'),()=>val('refundWhy')?write('refund',{reason:val('refundWhy')},tr('退款已批准。','Refund approved.'),['refundWhy']):required(),true));
      if(desk&&!a.pending){
        const available=history.filter(p=>p.kind==='receive'&&!history.some(q=>q.kind==='reverse'&&q.reference===p.id));
        const options=['receive',...(r.status==='cancelled'?[]:['charge']),...(available.length?['reverse']:[]),...(a.paid>a.due?['request']:[])].map(k=>[k,labels[k]]);
        const kind=options.some(o=>o[0]===draft.kind)?draft.kind:'receive',reference=available.find(p=>p.id===draft.reference);
        const form=box('grid',field('kind',tr('类型','Type'),options,kind),kind==='reverse'?field('reference',tr('选择原收款','Original receipt'),[['',tr('请选择一笔收款','Choose a receipt')],...available.slice().reverse().map(p=>[p.id,`${money(p.amount)} · ${p.reason} · ${show(p.at)} · ${p.id.slice(0,8)}`])],reference?.id??''):field('amount',tr('金额','Amount')),field('moneyWhy',tr('事由','Reason')));
        pane.append(form,act('money',tr('登记','Record ')+labels[kind],()=>{
          if(kind==='reverse'&&!reference)return warn(tr('请明确选择要冲正的原收款。','Choose the exact receipt to reverse.'));
          const amount=kind==='reverse'?reference.amount:cents(val('amount')),reason=val('moneyWhy');if(!(amount>0)||!reason)return required();
          return write('money',{kind,amount,reason,reference:kind==='reverse'?reference.id:''},tr('已登记','Recorded ')+labels[kind],['amount','moneyWhy','kind','reference']);
        },true));
      }
      for(const p of history.slice().reverse())pane.append(note([show(p.at),labels[p.kind],money(p.amount),p.reason,p.id.slice(0,6)].join(' · ')));root.append(pane);
    }
    function cancel(r){
      const pane=panel('cancellation',tr('取消服务','Cancel order'));
      if(plan.finance)pane.append(note(tr(`已发生接运费 ${r.received?plan.pickupFee:0}，加上实际存放费。多收部分另行申请退款。`,`Collection incurred ${r.received?plan.pickupFee:0}, plus storage. Request refunds separately.`)));
      if(r.slot&&plan.finance)pane.append(field('storageCost',tr('实际存放费','Storage incurred'),'text','0'));
      pane.append(field('cancelWhy',tr('取消原因','Cancellation reason')),act('cancel',tr('确认取消并释放预约','Cancel and release reservations'),()=>{
        const storageCost=r.slot&&plan.finance?cents(val('storageCost','0')):0,reason=val('cancelWhy');return reason&&storageCost>=0?write('cancel',{reason,storageCost},tr('已取消。','Cancelled.'),['cancelWhy','storageCost']):required();
      }));root.append(pane);
    }
    function eventText(e){
      const labels={book:'预约',assign:'接运指派',travel:'接运进度',store:'入位',plan:'排期',check:'身份核对',verify:'复核',begin:'开始处理',finish:'结果登记',resolve:'处理差异',handover:'交接',interrupt:'中断',resume:'重排',contact:'人工联系',money:'账款',refund:'批准退款',cancel:'取消'};
      const info=[show(e.at),tr(labels[e.operation]??e.operation,e.operation),e.actor,e.before!==e.after?[status[e.before],status[e.after]].filter(Boolean).join(' → '):'',e.reason,e.amount?money(e.amount):''];
      if(e.operation==='assign')info.push([e.suppliedItem,e.suppliedTag].filter(Boolean).join(' → '));
      if(e.operation==='money')info.push(e.suppliedTag);
      for(const [k,title] of [['order',tr('单号','Order')],['item',plan.item],['tag',tr('标识','Tag')],['tail',tr('尾号','Suffix')]])if(e[k+'Mismatch'])info.push(title+tr('不符 ',' differs ')+e['supplied'+k[0].toUpperCase()+k.slice(1)]);
      return info.filter(Boolean).join(' · ');
    }
    function history(r){
      const log=trail.filter(e=>e.order===r.id).reverse(),d=panel('history',tr(`操作记录 · ${log.length}`,`History · ${log.length}`));
      for(const event of log)d.append(note(eventText(event)));root.append(d);
    }
    function downtime(){
      const d=panel('downtime',tr('停用与维护','Resource availability'));d.append(interval('blockStorage',true),interval('blockStation',false));root.append(d);
    }
    function printOptions(r,slot,work,contact){
      const d=panel('print',tr('打印单据与标签','Print documents and labels')),actions=box('actions');
      function print(key,title,details,small=false){
        actions.append(act('print-'+key,title,()=>{
          const page=el('article','sv-print');page.dataset.label=String(small);
          page.append(el('h2','',title),el('strong','',r.id),el('p','',r.item+' · '+r.type));
          for(const row of details.filter(Boolean))page.append(el('p','',row));
          document.body.append(page);document.body.classList.add('sv-printing');
          try{window.print();}finally{document.body.classList.remove('sv-printing');page.remove();}
        }));
      }
      const proof=receipts.find(e=>e.id===r.id),result=r.label&&`${r.label} · ${r.grams/1000} kg`;
      print('order',tr('接运单','Collection slip'),[r.customer,contact?.phone,show(r.start)+' – '+show(r.end),r.address,r.person,r.service,r.extras,r.memo]);
      if(slot)print('tag',plan.storage+tr('标识卡',' tag'),[r.tag,slot.asset,'•••• '+r.tail,show(slot.start)],true);
      if(result)print('result',plan.result+tr('标签',' label'),[result,'•••• '+r.tail,r.position,show(r.finished)],true);
      if(result)print('handover',tr('交接单','Handover receipt'),[r.customer,'•••• '+r.tail,result,r.treatment,proof?.recipient,proof?.tracking,proof?.signature||(!proof?tr('签字 __________','Sign __________'):''),proof&&proof.actor,proof&&show(proof.at)]);
      d.append(actions);root.append(d);
    }
  }
  return {render,reset};
}
