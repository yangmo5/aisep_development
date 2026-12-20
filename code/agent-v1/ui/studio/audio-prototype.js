// Only a random local reference and the file name go to the authorized command.
// A displayed reference never becomes a URL. Only a file chosen here can play.
export function createAudioView({binding:b,el,button,tr,canRun,submit,redraw}){
  const clips=new Map();let active=null,pending=null,warning='',epoch=0,loading=false,actor=null;
  function stop(){if(!active)return;active.pause();active.removeAttribute('src');active.load();active=null;}
  function reset(){epoch++;stop();for(const clip of clips.values())URL.revokeObjectURL(clip.url);clips.clear();pending=null;loading=false;warning='';}
  function render(data,busy,error){
    const table=data.linkedRecords?.tables.find(x=>x.queryId===b.queryId);
    const allowed=(id,ops)=>ops.some(op=>op.id===id&&canRun(data,op));
    const next=JSON.stringify([data.roleId,data.participant,data.contextHash]);
    if(next!==actor){reset();actor=next;}
    if(!table||!table.links.some(l=>l.actionId===b.play&&l.inputId===b.number)||!allowed(b.add,data.commands)||!allowed(b.play,data.commands)||!allowed(b.queryId,data.queries)){
      reset();return null;
    }
    const version=epoch;
    const root=el('section','bp-audio');root.dataset.testid='audio-library';
    const zone=el('div','bp-audio-drop');zone.dataset.testid='audio-drop';
    const pick=el('input');pick.type='file';pick.accept='audio/*';pick.hidden=true;
    const choose=button(tr('选择音频','Choose audio'),'ghost small',()=>pick.click());choose.disabled=busy||loading;
    const note=el('p','studio-muted',tr('仅记录文件名和本地标记。音频留在本页，刷新后需重新选择。','Only names and local references are saved. Re-select the audio after reloading.'));
    const status=el('p','bp-audio-status',error||warning);status.setAttribute('role','status');
    const report=text=>{if(epoch===version){warning=text;status.textContent=text;}};
    const play=async(row,clip)=>{
      if(busy||version!==epoch||!clip)return;
      stop();let ok=false;
      await submit(b.play,{[b.number]:row[table.key]},()=>{ok=true;});
      if(!ok||epoch!==version)return;
      active=el('audio');active.src=clip.url;active.controls=true;active.preload='metadata';
      const media=active;warning='';redraw();
      try{await media.play();}catch{if(media===active){warning=tr('请点播放器的播放键。','Press Play in the player.');redraw();}}
    };
    const accept=async(file,existing)=>{
      if(!file||busy||loading||version!==epoch)return;
      if(!file.size||!(file.type.startsWith('audio/')||(!file.type&&/\.(?:wav|mp3|ogg|m4a|flac)$/iu.test(file.name))))return report(tr('请选择可播放的音频文件。','Select a playable audio file.'));
      const url=URL.createObjectURL(file),probe=el('audio');loading=true;choose.disabled=true;
      const valid=await new Promise(resolve=>{
        const timer=setTimeout(()=>resolve(false),8000);
        const done=ok=>{clearTimeout(timer);resolve(ok);};
        probe.oncanplay=()=>done(Number.isFinite(probe.duration)&&probe.duration>0);probe.onerror=()=>done(false);
        probe.preload='auto';probe.src=url;
      });
      probe.onerror=probe.oncanplay=null;probe.removeAttribute('src');probe.load();
      if(version!==epoch){URL.revokeObjectURL(url);return;}
      loading=false;choose.disabled=false;
      if(!valid){URL.revokeObjectURL(url);report(tr('无法解码该音频，换一个文件再试。','Cannot decode this audio. Try another file.'));return;}
      if(existing){
        if(file.name!==existing[b.nameColumn]){URL.revokeObjectURL(url);report(tr('请选择与这条记录同名的文件。','Choose a file with the recorded name.'));return;}
        clips.set(existing[b.refColumn],{url});redraw();await play(existing,{url});return;
      }
      const ref='local-'+crypto.randomUUID();pending=file;warning='';
      let saved=false;
      await submit(b.add,{[b.name]:file.name,[b.ref]:ref},()=>{
        if(epoch!==version)return;saved=true;pending=null;clips.set(ref,{url});
      });
      if(!saved)URL.revokeObjectURL(url);
    };
    pick.onchange=()=>{const file=pick.files[0];pick.value='';void accept(file,pick.targetRow);pick.targetRow=null;};
    for(const event of ['dragenter','dragover','dragleave','drop'])zone.addEventListener(event,e=>{
      e.preventDefault();zone.classList.toggle('is-over',event==='dragover'||event==='dragenter');
      if(event==='drop'){
        if(e.dataTransfer.files.length!==1)return report(tr('请一次拖入一个音频文件。','Drop one audio file at a time.'));
        void accept(e.dataTransfer.files[0]);
      }
    });
    choose.onclick=()=>{pick.targetRow=null;};
    zone.append(el('strong','',tr('拖入音频，在这里试听','Drop audio here to preview')),choose,pick,note);
    root.append(zone,status);
    if(pending&&!busy)root.append(button(tr(`重试添加 ${pending.name}`,`Retry ${pending.name}`),'ghost small',()=>void accept(pending)));
    if(active){const player=el('div','bp-audio-row');player.append(active,button(tr('停止','Stop'),'ghost small',()=>{stop();redraw();}));root.append(player);}
    for(const row of table.rows){
      const clip=clips.get(row[b.refColumn]);const item=el('div','bp-audio-row');
      const action=button(clip?tr('试听','Play'):tr('重新选择文件','Reconnect file'),'ghost small',()=>{
        if(clip)void play(row,clip);else {pick.targetRow=row;pick.click();}
      });action.disabled=busy||loading;item.append(el('span','',row[b.nameColumn]),action);root.append(item);
    }
    return root;
  }
  return {render,reset};
}
