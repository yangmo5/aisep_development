// Fixed model replies deliberately omit one action, or put two tools side by side.
// A handoff is a recorded route, not successful execution of a requirement.
import {readFileSync,writeFileSync} from 'node:fs';import {join,resolve} from 'node:path';import {pathToFileURL} from 'node:url';import assert from 'node:assert/strict';
const [version,label]=process.argv.slice(2),d=import.meta.dirname;
assert.ok(['before','current','frozen'].includes(version)&&/^[a-z0-9-]+$/.test(label));
const root=version==='current'?resolve('code'):resolve('tmp/orchestrated-1219',version,'code');
const {withUnifiedIntake}=await import(pathToFileURL(join(root,'agent-v1/server/core/unified-intake.mjs')).href);
const read=file=>JSON.parse(readFileSync(join(d,file),'utf8').replace(/^\uFEFF/,''));
const raw=read('../2026-12-19-intake-review/live.json'),full=raw.text+'\n'+raw.answer;
const {allocation,tool}=JSON.parse(raw.calls[1].content),list={tool:{kind:'sequenceFlow',title:'订单',item:'订单',states:['待印','印好','取走'],reason:false,reopen:0}};
const lines=[['two-declarations',full,{allocation,tool}],['missing-settlement',full,{allocation}],['missing-schedule',full,{tool}],['gap-reword',full.replace('留 5','留出 5'),{allocation}],['missing-amount',read('cases.json').print.text,list],['single-reserve','我要预约琴房，两次预约间隔 5 分钟。',{allocation}],['single-formula','我想做个计费计算器，按实际使用时长，每半小时 20 元，不足半小时算半小时。',{tool}],['single-sequence','打印店的订单按待印→印好→取走的顺序走。',list],['two-objects','先登记要寄的包裹，发出时把实际重量和运费记回这件包裹，每千克6元。',{tool:{kind:'sequenceFlow',title:'包裹',item:'包裹',states:['登记','发出'],reason:false,reopen:0}}]];
const rows=[];
for (const openDecisions of [false,true]) for(const [id,text,response] of lines){
 const out={id,text,openDecisions,calls:0};rows.push(out);
 const handoff=p=>({route:'full',source:p.text===text,shortcut:p.shortcut,keys:Object.keys(p)});
 const w=withUnifiedIntake({modelClient:{chat:async()=>{out.calls++;if(out.calls>1){out.attemptedRepair=true;throw Error('offline reply exhausted');}return {content:JSON.stringify(response)};}},prepareIntake:handoff,draft:handoff},{openDecisions});
 try{const initial=await w.prepareIntake({text});if(initial.route==='full'){Object.assign(out,initial);continue;}
 if(initial.questions?.length){out.route='question';out.questions=initial.questions.map(q=>q.text);continue;}
 const built=await w.draft({text,sourceBundle:{userMessages:[{id:'source.user.1',text}]}});if(built.route==='full'){Object.assign(out,built);continue;}
 out.route='trial';out.actions=built.draft.actions.map(a=>a.id);out.holes=built.draft.holes;out.meta=Object.keys(built.meta);out.pending=built.meta.surface?.pending??built.meta.pending;out.review=await w.reviewCandidate({draft:built.draft});
 }catch(e){out.route='error';out.error=String(e.message).slice(0,190);}
}
writeFileSync(join(d,label+'-replay.json'),JSON.stringify(rows,null,2),{flag:'wx'});console.table(rows.map(r=>[r.openDecisions?'open':'default',r.id,r.route,r.actions?.join(','),r.shortcut?.reason,r.calls]));
