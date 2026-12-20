// Observe real Web Audio signals without replacing the scheduler or output.
export function probe(){
 const a=window.soundMeter={opened:0,closed:0,starts:[],signal:[],lights:[],devices:[]};
 const Audio=window.AudioContext;const taps=new Map();
 if(!Audio)return;
 window.AudioContext=class extends Audio{
  constructor(...args){super(...args);a.opened++;a.devices.push({sampleRate:this.sampleRate,latency:this.baseLatency});}
  close(){a.closed++;clearInterval(taps.get(this));return super.close();}
 };
 const connect=AudioNode.prototype.connect;
 AudioNode.prototype.connect=function(...args){
   const result=connect.apply(this,args);
   if(args[0]===this.context.destination){
     const ctx=this.context;
     if(!ctx.tap){
       const analyser=ctx.tap=ctx.createAnalyser();analyser.fftSize=512;
       const samples=new Float32Array(analyser.fftSize);let on=false;
       taps.set(ctx,setInterval(()=>{analyser.getFloatTimeDomainData(samples);
        const max=Math.max(...samples);if(max>.025&&!on)a.signal.push({t:ctx.currentTime,amplitude:+max.toFixed(4)});on=max>.025;},5));
     }
     connect.call(this,ctx.tap);
   }
   return result;
 };
 const start=OscillatorNode.prototype.start;
 OscillatorNode.prototype.start=function(...args){a.starts.push({at:args[0],observed:this.context.currentTime});return start.apply(this,args);};
 new MutationObserver(records=>{for(const r of records)if(r.target.matches?.('[data-step]')&&r.target.dataset.lit==='true')a.lights.push({step:+r.target.dataset.step,t:performance.now()});}).observe(document,{attributes:true,subtree:true,attributeFilter:['data-lit']});
}
