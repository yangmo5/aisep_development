// A timed sequence has one boolean per step. No rows or audio resources are held here.
export const pulseRate={min:1,max:360};
export const pulseOn=(mask,i)=>Math.floor(mask/(2**i))%2===1;
export const togglePulse=(mask,i)=>mask+(pulseOn(mask,i)?-1:1)*(2**i);
export const validPulseInput=(p,{mask,bpm})=>Number.isSafeInteger(mask)&&mask>=0&&mask<2**p.steps&&Number.isInteger(bpm)&&
  (p.adjustable?bpm>=pulseRate.min&&bpm<=pulseRate.max:bpm===p.bpm);
