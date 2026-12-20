import {pulseOn,togglePulse,pulseRate,validPulseInput} from '../shared/pulse.js';
import {projectViewContract} from '../shared/project-view.js';
import {createPrototypeViewHost} from './prototype-view-host.js';
import {createPulseClock} from './pulse-clock.js';

export function createPulseView({el,tr,project,basis,submit,previewKey,isCurrent}){
 let state,owner,key,host,clock;
 const mark=(node,id)=>{node.dataset.testid='pulse-'+id;return node;};
 function stop(){clock?.stop();}
 function dispose(){host?.destroy();host=null;clock=null;}
 function preserve(){if(state&&key&&owner===key)try{sessionStorage.setItem(key,JSON.stringify(state));}catch{}}
 function reset(){dispose();state=null;try{sessionStorage.removeItem(key);}catch{}}
 function render(data,busy,error){
  dispose();
  const p=data.surface.plan;
  const {declaration}=projectViewContract({projectId:project,basis,bindings:data,roleId:data.roleId});
  const scope={version:basis,...declaration.scope};
  key='aisep.pulse:'+JSON.stringify([scope,previewKey]);
  const app=el('section','pulse-app');app.dataset.testid='pulse';app.dataset.output=p.sound?'audio':'light';
  app.setAttribute('aria-label',data.title);
  if(!declaration.effects.play){app.append(el('p','pulse-error',tr('当前身份暂时无法播放，请重新打开原型。','Playback is unavailable. Reopen the prototype.')));return app;}
  const example=()=>Array.from({length:p.steps},(_,i)=>i).reduce((mask,i)=>i%(p.steps>8?4:2)===0?togglePulse(mask,i):mask,0);
  if(owner!==key||!state){
    owner=key;state={mask:example(),bpm:p.bpm,muted:false,name:'',example:true};
    try{
      const saved=JSON.parse(sessionStorage.getItem(key));sessionStorage.removeItem(key);
      if(saved&&validPulseInput(p,saved)&&typeof saved.name==='string')Object.assign(state,saved);
    }catch{}
  }
  const draft=state;
  const act=(id,caption,action)=>{
    const b=mark(el('button','pulse-'+id,caption),id);b.type='button';b.disabled=busy;
    b.addEventListener('click',action);return b;
  };
  const settings=()=>({mask:draft.mask,bpm:draft.bpm});
  const panel=el('div','pulse-panel');const head=el('header','pulse-head');
  const title=el('div','pulse-heading');title.append(el('span','pulse-eyebrow',p.sound?tr('节奏练习','Rhythm studio'):tr('灯光序列','Light sequence')),el('h2','',data.title));
  const meter=el('div','pulse-meter');meter.setAttribute('aria-hidden','true');
  const lamp=el('i','pulse-lamp'),index=el('b','','–'),length=el('span','',`/ ${p.steps}`);meter.append(lamp,index,length);head.append(title,meter);
  const strip=el('div','pulse-strip');const status=el('span','pulse-caption');const commands=el('div','pulse-edit');
  const replace=mask=>{draft.mask=mask;draft.example=false;change();};
  commands.append(act('all',tr('全选','All'),()=>replace(2**p.steps-1)),act('clear',tr('清空','Clear'),()=>replace(0)));
  strip.append(status,commands);
  const ring=p.layout==='circle'&&p.steps>=3&&p.steps<=16;
  const pads=el('div','pulse-pads'+(ring?' pulse-ring':''));
  pads.style.setProperty('--columns',Math.min(8,p.steps<=8?p.steps:Math.ceil(p.steps/Math.ceil(p.steps/8))));
  const cells=Array.from({length:p.steps},(_,i)=>{
    const pad=act('step',String(i+1),()=>replace(togglePulse(draft.mask,i)));
    pad.dataset.step=String(i+1);pad.setAttribute('aria-label',tr(`第 ${i+1} 格`,`Step ${i+1}`));
    if(ring){const angle=2*Math.PI*i/p.steps;pad.style.left=50+42*Math.sin(angle)+'%';pad.style.top=50-42*Math.cos(angle)+'%';}
    pads.append(pad);return pad;
  });
  const bar=el('div','pulse-bar');
  const speed=el('label','pulse-speed');
  const tempo=mark(el('input','pulse-tempo'),'tempo');tempo.type='number';tempo.min=String(pulseRate.min);tempo.max=String(pulseRate.max);
  const scale=mark(el('input','pulse-slider'),'rate');scale.type='range';scale.min=String(pulseRate.min);scale.max=String(pulseRate.max);
  const label=tr('速度','Tempo');tempo.setAttribute('aria-label',label);scale.setAttribute('aria-label',label);
  tempo.disabled=scale.disabled=busy||!p.adjustable;
  const rate=el('div','pulse-rate');rate.append(tempo,el('span','',p.sound?'BPM':tr('格 / 分','steps/min')));
  speed.append(el('span','',label),rate);
  const adjust=()=>{
    const bpm=tempo.valueAsNumber;
    if(!validPulseInput(p,{...draft,bpm})){
      draft.invalidTempo=tempo.value;tempo.setAttribute('aria-invalid','true');
      message.textContent=tr(`速度请填 ${pulseRate.min} 到 ${pulseRate.max} 之间的整数。`,`Enter a whole tempo from ${pulseRate.min} to ${pulseRate.max}.`);return false;
    }
    if(tempo.hasAttribute('aria-invalid'))message.textContent='';
    delete draft.invalidTempo;tempo.removeAttribute('aria-invalid');draft.bpm=bpm;change();return true;
  };
  tempo.addEventListener('change',adjust);tempo.addEventListener('keydown',event=>{if(event.key==='Enter')adjust();});
  scale.addEventListener('input',()=>{tempo.value=scale.value;adjust();});
  const message=el('p','pulse-message',error||'');message.setAttribute('role','status');
  const warn=()=>{message.textContent=tr('声音暂不可用，请允许浏览器播放声音后重试。','Audio unavailable. Allow browser audio and try again.');};
  const play=act('play','',()=>{
    message.textContent='';
    if(!current.refresh())return;
    if(!player.active&&p.adjustable&&!adjust()){tempo.focus();return;}
    const op=player.active?'stop':'play';
    current.emit(op,op==='play'?settings():{}).catch(e=>{if(e.code!=='stale')warn();});
    sync();
  });
  const mute=act('mute','',()=>{draft.muted=!draft.muted;change();});
  const transport=el('div','pulse-transport');transport.append(play);
  if(p.sound)transport.append(mute);
  const controls=el('div','pulse-controls');
  if(p.adjustable)controls.append(speed,scale);
  else controls.append(el('span','pulse-fixed',p.sound?`${p.bpm} BPM`:tr(`每秒 ${+(p.bpm/60).toFixed(2)} 格`,`${+(p.bpm/60).toFixed(2)} steps/s`)));
  bar.append(transport,controls);panel.append(head,strip,pads,bar);app.append(panel);
  function sync(){
    play.dataset.playing=String(player.active);play.textContent=player.active?tr('停止','Stop'):p.loop?tr('循环播放','Play loop'):tr('播放','Play');
    mute.textContent=draft.muted?tr('开启声音','Unmute'):tr('静音','Mute');mute.setAttribute('aria-pressed',String(draft.muted));
    scale.value=String(draft.bpm);tempo.value=draft.invalidTempo??String(draft.bpm);
    if(draft.invalidTempo!==undefined)tempo.setAttribute('aria-invalid','true');else tempo.removeAttribute('aria-invalid');
    for(const [i,pad] of cells.entries())pad.setAttribute('aria-pressed',String(pulseOn(draft.mask,i)));
    status.textContent=draft.example?tr('示例 · 点格子修改','Example · Toggle steps'):!draft.mask?tr('点击格子点亮','Choose a step'):tr(`已选 ${cells.filter((_,i)=>pulseOn(draft.mask,i)).length} 格`,`${cells.filter((_,i)=>pulseOn(draft.mask,i)).length} selected`);
  }
  let previous=-1,light=false;
  function paint(i,lit){
    if(previous===i&&light===lit)return;
    if(previous!==i){
      const prior=cells[previous];if(prior){prior.removeAttribute('aria-current');delete prior.dataset.lit;}
      if(i>=0)cells[i].setAttribute('aria-current','step');
      index.textContent=i<0?'–':String(i+1);previous=i;
    }
    if(i>=0)cells[i].dataset.lit=String(lit);
    light=lit;lamp.classList.toggle('is-lit',lit);
  }
  function change(){player.change(draft);sync();}
  const current=host=createPrototypeViewHost({declaration,getContext:()=>isCurrent(data)?scope:null,
    emit:(id,value)=>id==='stop'?player.stop():player.start({...value,muted:draft.muted}),
    query:()=>data.surface.rows,
    command:(id,row)=>{
      if(busy||!validPulseInput(p,row)||!row.name.trim())throw Error('Invalid preset');
      const input=Object.fromEntries(Object.entries(row).map(([k,v])=>['save.'+k,v]));
      return submit({actionId:'action.interaction.save',input},()=>{draft.name='';draft.example=false;draft.saved=row.id;});
    }});
  const player=clock=createPulseClock({plan:p,valid:()=>app.isConnected&&!document.hidden&&current.refresh(),onStep:paint,
    finished:()=>{paint(-1,false);sync();},failed:warn});
  const hidden=()=>{if(document.hidden)player.stop();};
  document.addEventListener('visibilitychange',hidden);window.addEventListener('pagehide',player.stop);
  current.onDispose(()=>{document.removeEventListener('visibilitychange',hidden);window.removeEventListener('pagehide',player.stop);player.stop();});
  sync();
  if(p.save&&declaration.commands.save){
    const form=el('form','pulse-form');const name=mark(el('input','pulse-name'),'name');name.value=draft.name;name.disabled=busy;
    name.placeholder=tr('给这组'+(p.sound?'节奏':'灯光')+'取个名字','Pattern name');name.setAttribute('aria-label',tr('名称','Name'));
    name.required=true;name.addEventListener('input',()=>{draft.name=name.value;});
    const save=act('save',tr('另存为新组合','Save new pattern'),()=>{});save.type='submit';save.dataset.opId='action.interaction.save';
    form.append(name,save);app.append(form);
    form.addEventListener('submit',event=>{
      event.preventDefault();if(p.adjustable&&!adjust()){tempo.focus();return;}
      if(!name.value.trim()){name.focus();message.textContent=tr('请输入名称。','Enter a name.');return;}
      current.command('save',{...settings(),id:crypto.randomUUID(),name:name.value.trim()}).catch(e=>{if(e.code!=='stale')message.textContent=tr('请核对名称和速度。','Check the name and tempo.');});
    });
  }
  if(p.save&&declaration.queries.rows){
    const records=el('div','pulse-presets');app.append(records);
    current.query('rows',{}).then(rows=>{
      if(!current.refresh())return;
      for(const [i,row] of rows.entries()){
        const choose=act('load','',()=>{
          if(!validPulseInput(p,row))return;
          player.stop();delete draft.invalidTempo;Object.assign(draft,{mask:row.mask,bpm:row.bpm,example:false});sync();
          message.textContent=tr(`已载入第 ${i+1} 组 · ${row.name}`,`Loaded #${i+1} · ${row.name}`);
        });
        choose.dataset.preset=choose.dataset.rowKey=row.id;choose.append(el('span','',String(i+1).padStart(2,'0')),el('b','',row.name),el('span','',p.sound?`${row.bpm} BPM`:tr(`${row.bpm} 格 / 分`,`${row.bpm} steps/min`)));
        const dots=el('div','pulse-mini');for(let j=0;j<p.steps;j++)dots.append(el('i',pulseOn(row.mask,j)?'on':''));choose.append(dots);records.prepend(choose);
        if(draft.saved===row.id&&!error){message.textContent=tr(`已保存 · ${row.name}`,`Saved · ${row.name}`);delete draft.saved;}
      }
    }).catch(e=>{if(e.code!=='stale')message.textContent=tr('无法载入组合，请刷新重试。','Could not load patterns. Refresh and try again.');});
  }
  if(p.save&&!declaration.commands.save)message.textContent=tr('本版暂时无法保存，播放可用。','Saving is unavailable. Playback still works.');
  app.append(message);return app;
 }
 return {render,dispose,stop,preserve,reset};
}
