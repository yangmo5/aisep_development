import {pulseOn,validPulseInput} from '../shared/pulse.js';

function beat(ctx,when,first){
 const oscillator=ctx.createOscillator(),gain=ctx.createGain();
 oscillator.type='sine';oscillator.frequency.setValueAtTime(first?1160:850,when);
 oscillator.frequency.exponentialRampToValueAtTime(first?760:560,when+.035);
 gain.gain.setValueAtTime(0,when);gain.gain.linearRampToValueAtTime(.22,when+.002);
 gain.gain.exponentialRampToValueAtTime(.0001,when+.05);
 oscillator.connect(gain);gain.connect(ctx.destination);
 const detach=()=>{oscillator.disconnect();gain.disconnect();};oscillator.onended=detach;
 oscillator.start(when);oscillator.stop(when+.052);
 return ()=>{detach();oscillator.stop();};
}
function interval(run){const handle=setInterval(run,18);return ()=>clearInterval(handle);}

// Only the audio clock decides when a note starts. The screen follows it; a
// slow repaint or a delayed timer never causes a burst of missed beats.
export function createPulseClock({plan,valid,onStep=()=>{},finished=()=>{},failed=()=>{},open=()=>new AudioContext(),
  ticker=interval,note=beat,now=()=>performance.now()/1000}){
 let current=null;
 function stop(){
   const s=current;if(!s)return;current=null;s.clear?.();
   for(const {cancel} of s.notes.values())cancel();s.notes.clear();
   if(s.ctx&&s.ctx.state!=='closed')s.ctx.close()?.catch(()=>{});
   finished();
 }
 const time=s=>s.ctx?s.ctx.currentTime:now();
 function tick(s){
   if(s!==current)return;
   if(!valid()||s.ctx&&s.ctx.state!=='running')return stop();
   const at=time(s),position=(at-s.origin)/s.period,step=Math.floor(position);
   if(!plan.loop&&step>=plan.steps)return stop();
   for(const [index,entry] of s.notes)if(entry.time+.06<at)s.notes.delete(index);
   if(s.ctx&&!s.muted){
     const last=Math.floor((at+.09-s.origin)/s.period);
     for(let i=Math.max(0,step);i<=last&&(plan.loop||i<plan.steps);i++){
       const when=s.origin+i*s.period;
       if(when<at||s.notes.has(i)||!pulseOn(s.mask,i%plan.steps))continue;
       s.notes.set(i,{time:when,cancel:note(s.ctx,when,i%plan.steps===0)});
     }
   }
   if(step>=0){const index=step%plan.steps;onStep(index,pulseOn(s.mask,index)&&position-step<Math.min(.6,.16/s.period));}
 }
 function change({mask,bpm,muted=false}){
   const s=current;if(!s)return;
   if(!validPulseInput(plan,{mask,bpm}))throw Error('Invalid sequence');
   const at=time(s),tempo=bpm!==s.bpm;
   for(const [index,entry] of s.notes){
     if(muted||entry.time>at&&(tempo||!pulseOn(mask,index%plan.steps))){entry.cancel();s.notes.delete(index);}
   }
   if(tempo&&s.clear){const progress=(at-s.origin)/s.period;s.period=60/bpm;s.origin=at-progress*s.period;}
   Object.assign(s,{bpm,mask,muted});if(s.clear)tick(s);
 }
 async function start({mask,bpm,muted=false}){
   stop();if(!valid()||!validPulseInput(plan,{mask,bpm}))throw Error('Invalid sequence');
   const s=current={mask,bpm,muted,notes:new Map()};
   try{
     if(plan.sound){s.ctx=open();if(s.ctx.state==='suspended')await s.ctx.resume();}
     if(s!==current)return;
     if(!valid())return stop();
     if(s.ctx&&s.ctx.state!=='running')throw Error('Audio unavailable');
     s.period=60/s.bpm;s.origin=time(s)+.035;
     s.clear=ticker(()=>{try{tick(s);}catch(error){stop();failed(error);}});tick(s);
   }catch(error){if(s===current){stop();throw error;}}
 }
 return {start,stop,change,get active(){return !!current;}};
}
