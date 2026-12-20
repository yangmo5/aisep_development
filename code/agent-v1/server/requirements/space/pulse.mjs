export const pulseRate={min:1,max:360};
export function validPulse(plan){
 return !!plan&&plan.kind==='pulse'&&Object.keys(plan).every(k=>['kind','steps','bpm','adjustable','loop','sound','save','layout'].includes(k))&&
   Number.isInteger(plan.steps)&&plan.steps>=1&&plan.steps<=48&&Number.isInteger(plan.bpm)&&plan.bpm>=pulseRate.min&&plan.bpm<=pulseRate.max&&
   ['adjustable','loop','sound','save'].every(k=>typeof plan[k]==='boolean')&&(plan.layout==='grid'||plan.layout==='circle'&&plan.steps>=3&&plan.steps<=16);
}
