// Store local wall-clock minutes, independent of a browser's current time zone.
// The UTC conversion here is only a calendar index, not a change of timezone.
const dayMinutes=1440;
const minuteText=n=>new Date(n*60000).toISOString().slice(0,16);
export function localMinute(s){
  if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s))return null;
  const index=Date.parse(s+':00Z')/60000;
  return Number.isInteger(index)&&minuteText(index)===s?index:null;
}
export function dailyMinutes(rows){
  const days=new Map();
  for(const row of rows){
    let t=row.start;
    while(t<row.end){
      const day=Math.floor(t/dayMinutes),stop=Math.min((day+1)*dayMinutes,row.end);
      days.set(day,(days.get(day)||0)+(row.parent?-1:1)*(stop-t));t=stop;
    }
  }
  return [...days].sort(([a],[b])=>a-b).map(([day,minutes])=>({day:minuteText(day*dayMinutes).slice(0,10),minutes}));
}
export function standings(games,[won,drawn,lost]){
  const teams=new Map();
  function add(name,score,conceded){
    const team=teams.get(name)??{name,played:0,won:0,drawn:0,lost:0,difference:0,points:0};
    team.played++;team.difference+=score-conceded;
    if(score>conceded){team.won++;team.points+=won;}
    else if(score===conceded){team.drawn++;team.points+=drawn;}
    else{team.lost++;team.points+=lost;}
    teams.set(name,team);
  }
  for(const {home,away,left,right} of games){add(home,left,right);add(away,right,left);}
  return [...teams.values()].sort((a,b)=>b.points-a.points||b.difference-a.difference);
}
export function createLedgerView({el,tr,button,redraw,storageKey,submit}){
  let draft={},error='',notice='';
  try{draft=JSON.parse(sessionStorage.getItem(storageKey))||{};}catch{}
  const keep=(data,paint=false)=>{Object.assign(draft,data);try{sessionStorage.setItem(storageKey,JSON.stringify(draft));}catch{}if(paint)redraw();};
  function reset(){draft={};keep({});error=notice='';}
  const tag=(node,id)=>{node.dataset.testid='ledger-'+id;return node;};
  const box=(cls,...children)=>{const node=el('div','lg-'+cls);node.append(...children);return node;};
  const act=(id,label,fn,primary=false)=>tag(button(label,primary?'primary small':'ghost small',fn),id);
  function input(name,title,type='text',fallback=''){
    const field=el('label','lg-label',title),control=el('input','lg-input');control.type=type;control.name=name;control.value=draft[name]??fallback;
    if(type==='number'){control.min='0';control.step='1';field.classList.add('lg-number');}
    control.oninput=()=>keep({[name]:control.value});control.autocomplete='off';field.append(control);return field;
  }
  const uuid=()=>crypto.randomUUID();
  function fail(text){error=text;notice='';redraw();}
  function execute(op,data,clear,success){
    error=notice='';const fields=row=>Object.fromEntries(Object.entries(row).map(([key,value])=>[op+'.'+key,value]));
    return submit({actionId:'action.interaction.'+op,...(Array.isArray(data)?{batch:data.map(fields)}:{input:fields(data)})},()=>{keep(clear);notice=success;});
  }
  function elapsed(root,rows,plan){
    function record(parent){
      const start=localMinute(draft[parent?'pauseStart':'start']),end=localMinute(draft[parent?'pauseEnd':'end']);
      if(start===null||end===null||start>=end)return fail(tr('结束时间必须晚于开始时间，请检查日期。','End time must follow start. Check the dates.'));
      if(parent&&(start<parent.start||end>parent.end||rows.some(r=>r.parent===parent.id&&r.start<end&&r.end>start)))return fail(tr('休息必须在该时段内，且不能重复扣减。','The break must be inside this interval and not overlap another break.'));
      return execute(parent?'pause':'period',{id:uuid(),start,end,...(parent?{parent:parent.id}:{})},parent?{pauseStart:'',pauseEnd:'',parent:null}:{start:'',end:''},tr('已按自然日更新。','Daily totals updated.'));
    }
    root.append(el('h2','lg-title',tr('每日时长','Daily time')),box('form',input('start',tr('开始','Start'),'datetime-local'),input('end',tr('结束','End'),'datetime-local'),act('save',tr('记录时段','Log time'),()=>record(),true)));
    const days=dailyMinutes(rows),peak=Math.max(1,...days.map(x=>x.minutes));
    for(const {day,minutes} of days){
      const bar=el('div','lg-bar');bar.style.setProperty('--fill',100*minutes/peak+'%');
      const item=box('day',el('span','',day),bar,el('strong','',tr(`${minutes} 分钟`,`${minutes} min`)));
      item.dataset.day=day;item.dataset.minutes=minutes;root.append(item);
    }
    if(!rows.length)root.append(el('p','lg-quiet',tr('跨过零点的时段会分到不同日期。','Time across midnight is split between calendar days.')));
    const range=row=>minuteText(row.start).replace('T',' ')+'  →  '+minuteText(row.end).replace('T',' ');
    for(const period of rows.filter(r=>!r.parent)){
      const card=box('item',el('span','',range(period)));
      if(plan.breaks)card.append(act('add-break',tr('＋ 休息','＋ Break'),()=>keep({parent:period.id,pauseStart:'',pauseEnd:''},true)));
      root.append(card);
      for(const pause of rows.filter(r=>r.parent===period.id))root.append(el('div','lg-quiet',tr('休息  ','Break  ')+range(pause)));
      if(plan.breaks&&draft.parent===period.id)root.append(box('form',input('pauseStart',tr('休息开始','Break starts'),'datetime-local'),input('pauseEnd',tr('休息结束','Break ends'),'datetime-local'),act('pause',tr('扣减休息','Deduct'),()=>record(period),true),act('cancel',tr('取消','Cancel'),()=>keep({parent:null},true))));
    }
  }
  function games(root,rows,plan){
    const edit=rows.find(r=>r.id===draft.edit),clear={edit:null,home:'',away:'',left:'',right:''};
    const save=()=>{
      const home=edit?.home??draft.home?.trim(),away=edit?.away??draft.away?.trim();
      if(!home||!away||home===away)return fail(tr('请输入两支不同的队伍。','Enter two different teams.'));
      if(![draft.left,draft.right].every(n=>/^\d+$/.test(n)&&Number.isSafeInteger(Number(n))))return fail(tr('比分需要两个非负整数。','Both scores must be non-negative whole numbers.'));
      return execute(edit?'correct':'game',{...(edit?{id:edit.id}:{id:uuid(),home,away}),left:Number(draft.left),right:Number(draft.right)},clear,edit?tr('已更正，积分已重算。','Corrected and reranked.'):tr('比赛已记录。','Result saved.'));
    };
    root.append(el('h2','lg-title',tr('积分榜','Standings')));
    const form=box('form',edit?el('strong','',edit.home):input('home',tr('主队','Home')),input('left',tr('进球','Scored'),'number'),
      input('right',tr('进球','Scored'),'number'),edit?el('strong','',edit.away):input('away',tr('客队','Away')),act('save',edit?tr('保存更正','Correct'):tr('记录比赛','Add result'),save,true));
    if(edit)form.append(act('cancel',tr('取消','Cancel'),()=>keep(clear,true)));
    const table=el('table','lg-table'),head=table.createTHead().insertRow(),body=table.createTBody();
    for(const label of tr(['排名','队伍','场次','胜','平','负','净胜分','积分'],['Rank','Team','P','W','D','L','Diff','Pts']))head.append(el('th','',label));
    for(const [i,team] of standings(rows,plan.points).entries()){
      const row=body.insertRow();row.dataset.team=team.name;row.dataset.points=team.points;
      for(const value of [i+1,team.name,team.played,team.won,team.drawn,team.lost,team.difference,team.points])row.insertCell().textContent=value;
    }
    root.append(form,el('div','lg-quiet',tr(`胜 / 平 / 负   ${plan.points.join(' / ')} · 同分看净胜分`,`W / D / L   ${plan.points.join(' / ')} · Score difference breaks ties`)),box('scroll',table));
    for(const game of rows){
      const result=box('item',el('span','',game.home),el('strong','lg-score',`${game.left} : ${game.right}`),el('span','',game.away));result.dataset.game=game.id;
      if(plan.corrections)result.append(act('edit-'+game.id,tr('更正','Correct'),()=>{error=notice='';keep({edit:game.id,left:game.left,right:game.right},true);}));
      root.append(result);
    }
  }
  function sequence(root,rows,plan){
    const groups=Map.groupBy(rows,row=>row.series),series=groups.has(draft.active)?draft.active:[...groups.keys()].at(-1);
    const history=groups.get(series)??[],revision=history.reduce((last,item)=>Math.max(last,item.sequence),0);
    const items=history.filter(row=>row.sequence===revision).sort((a,b)=>a.ordinal-b.ordinal);
    const heading=box('heading',el('h2','lg-title',plan.group));
    if(series){const pick=tag(el('select','lg-select'),'series');pick.setAttribute('aria-label',plan.group);
      for(const name of groups.keys())pick.append(new Option(name,name,false,name===series));
      pick.onchange=()=>{notice=error='';keep({active:pick.value,copy:false},true);};heading.append(pick);
      if(!draft.copy)heading.append(act('new',tr('新建','New'),()=>keep({copy:'empty',copyName:''},true)));
      if(plan.copyList&&!draft.copy)heading.append(act('copy',tr('复制一份','Duplicate'),()=>keep({copy:'duplicate',copyName:''},true)));
    }
    root.append(heading);
    function store(list,target=series,clear={},copy=false){
      if(!target)return fail(tr(`请填写${plan.group}。`,`Enter ${plan.group}.`));
      if(target!==series&&groups.has(target))return fail(tr('这个名称已存在，换一个再保存。','That name is already taken. Choose another.'));
      if(list.length>256)return fail(tr('一次最多保存 256 项。','Save up to 256 entries at a time.'));
      const batchId=uuid(),sequence=target===series?revision+1:1;
      const data=list.map(({ref,label,note},i)=>({id:uuid(),series:target,batchId,sequence,ref:copy?uuid():ref,ordinal:i+1,label,note}));
      return execute('entry',data,{active:target,copy:false,copyName:'',...clear},tr('当前顺序已保存。','Order saved.'));
    }
    const duplicate=draft.copy==='duplicate'&&plan.copyList;
    if(draft.copy&&series){const section=box('form',input('copyName',tr('新'+plan.group,'New '+plan.group)));
      if(duplicate)section.append(act('copy-save',tr('保存副本','Save copy'),()=>{
        if(groups.has(draft.copyName.trim()))return fail(tr('请使用新名称。','Choose a new name.'));
        return store(items,draft.copyName.trim(),{},true);},true));
      section.append(act('cancel',tr('取消','Cancel'),()=>keep({copy:false},true)));root.append(section);
    }
    if(!duplicate){
      const form=box('form');if(!series)form.append(input('series',plan.group));
      form.append(input('label',plan.item),input('note',tr('备注（可选）','Note (optional)')),act('save',tr('添加','Add'),()=>{
        const label=draft.label?.trim();if(!label)return fail(tr(`请填写${plan.item}。`,`Enter ${plan.item}.`));
        const empty=draft.copy==='empty',name=empty?draft.copyName?.trim():series||draft.series?.trim();
        if(empty&&groups.has(name))return fail(tr('请使用新名称。','Choose a new name.'));
        return store([...(empty?[]:items),{ref:uuid(),label,note:draft.note?.trim()||''}],name,{label:'',note:''});},true));root.append(form);
    }
    if(draft.copy==='empty')return;
    for(const [i,item] of items.entries()){
      const line=box('item',el('span','lg-index',String(i+1).padStart(2,'0')),box('name',el('strong','',item.label),el('span','lg-quiet',item.note)));
      line.dataset.appearance=item.ref;line.dataset.title=item.label;line.dataset.note=item.note;
      for(const [key,name,delta] of [['up',tr('上移','Up'),-1],['down',tr('下移','Down'),1],['remove',tr('移除','Remove'),0]]){
        const move=act(key+'-'+item.ref,name,()=>{
          const copy=[...items];if(!delta)copy.splice(i,1);else [copy[i],copy[i+delta]]=[copy[i+delta],copy[i]];
          return store(copy);
        });
        move.dataset.move=key;move.disabled=delta?i+delta<0||i+delta>=items.length:items.length===1;line.append(move);
      }
      root.append(line);
    }
  }
  function render({surface:{plan,rows}},busy,issue){
    const root=tag(el('section','lg-view'),'view');root.inert=busy;
    if(error||issue||notice){const status=tag(el('span',error||issue?'lg-error':'lg-success',issue||error||notice),issue||error?'error':'ok');status.setAttribute('role','status');root.append(status);}
    if(plan.kind==='elapsed')elapsed(root,rows,plan);else if(plan.kind==='standings')games(root,rows,plan);else sequence(root,rows,plan);
    return root;
  }
  return {render,reset};
}
