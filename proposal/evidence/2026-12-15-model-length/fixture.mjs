// Unchanged helpers from code/agent-v1/scripts/check-prototype-view-host.mjs. No synthetic candidate.
// Two independently synthesized mono PCM tones. Only the adapter ever sees these samples.
function wav(hz) {
  const rate=16000, length=2*rate;
  const bytes=Buffer.alloc(44+2*length);
  bytes.write('RIFF'); bytes.writeUInt32LE(bytes.length-8,4); bytes.write('WAVEfmt ',8);
  bytes.writeUInt32LE(16,16); bytes.writeUInt16LE(1,20); bytes.writeUInt16LE(1,22);
  bytes.writeUInt32LE(rate,24); bytes.writeUInt32LE(rate*2,28); bytes.writeUInt16LE(2,32);
  bytes.writeUInt16LE(16,34); bytes.write('data',36); bytes.writeUInt32LE(2*length,40);
  for(let i=0;i<length;i++) bytes.writeInt16LE(Math.round(5500*Math.sin(2*Math.PI*hz*i/rate)),44+i*2);
  return bytes;
}

async function install({declaration,context,fragment,samples}) {
  const {mountPrototypeView}=await import('/ui/studio/prototype-view-host.js');
  const rows=[{id:'m1',track:'a',at:0.5,label:'甲 0.50 秒',duration:2,privateNote:'internal'},
    {id:'m2',track:'b',at:1.25,label:'乙 1.25 秒',duration:2,privateNote:'internal'}];
  const state=window.demo={context,fragment,declaration,rows,writes:[],plays:[],queries:0,errors:[],active:0,revoked:0};
  const media={};
  let current;
  const options={container:document.querySelector('#slot'),fragment,declaration,title:'双录音时间轴',
    getContext:()=>state.context,
    query(id){if (id!=='markers') throw Error();state.queries++;return state.rows;},
    command(id,{id:marker},{signal}){
      if(signal.aborted||id!=='pin'||!state.rows.some(row=>row.id===marker))throw Error();
      state.writes.push(marker);return {saved:true};
    },
    async emit(id,{id:marker},{signal,onDispose}){
      const row=state.rows.find(item=>item.id===marker);
      if(signal.aborted||id!=='play'||!row)throw Error();
      current?.pause();
      if (!media[row.track]) {
        const bytes=Uint8Array.from(atob(samples[row.track]),ch=>ch.charCodeAt(0));
        const url=URL.createObjectURL(new Blob([bytes],{type:'audio/wav'}));
        const player=new Audio(url);
        state.active++; media[row.track]=player;
        onDispose(()=>{
          player.pause();player.removeAttribute('src');player.load();URL.revokeObjectURL(url);
          delete media[row.track];state.active--;state.revoked++;
        });
      }
      const audio=current=media[row.track];
      audio.currentTime=row.at;
      const event={track:row.track,start:audio.currentTime,ended:false};
      audio.addEventListener('ended',()=>{event.ended=true;event.endTime=audio.currentTime;},{once:true});
      await audio.play();
      if(signal.aborted)throw Error();
      state.plays.push(event);
      return {label:row.label};
    },
    onFallback:err=>state.errors.push(err.code)};
  state.player=()=>current;
  state.progress=()=>({time:current?.currentTime,playing:current && !current.paused,cleared:!current?.hasAttribute('src')});
  state.mount=async overrides=>{
    await state.handle?.destroy();
    state.handle=mountPrototypeView({...options,...overrides});
    return await state.handle.ready;
  };
}

const pageText=`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>局部视图独立试验</title>
<link rel="icon" href="data:,"><style>body{font:15px system-ui;color:#233645;margin:40px auto;max-width:660px}
h1{font-size:22px}#slot{margin-top:26px}input,button{font:inherit;padding:7px}input{margin:0 8px;width:265px}</style>
<h1>录音标记 · 原生记录</h1><form><label>草稿<input></label><button>保存原生记录</button><output></output></form>
<div id="slot"></div><script>document.querySelector('form').onsubmit=e=>{e.preventDefault();document.querySelector('output').textContent=document.querySelector('input').value}</script></html>`;

// Read the actual selected audio resource in the native test page. The worker never
// receives this URL. Compare against the source buffers independently of the marker id.
async function observePlayer(page) {
  return page.evaluate(async()=>{
    const audio=demo.player();
    const bytes=await (await fetch(audio.currentSrc)).arrayBuffer();
    const digest=await crypto.subtle.digest('SHA-256',bytes);
    return {sourceHash:Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join(''),
      time:audio.currentTime,duration:audio.duration,ended:audio.ended};
  });
}

export {wav,install,pageText,observePlayer};
