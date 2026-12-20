// Carry the small, single-owner daily ledger into the standalone app. Settings
// accompany the same authorized query as the rows. No extra browser data store.
import {readFileSync} from 'node:fs';
import {validActivity} from '../requirements/space/activity.mjs';
import {amountUnits} from '../../ui/shared/activity-data.js';
import {measureIntent} from '../core/activity-constraints.mjs';
export function desktopActivity(model,queryModule){
 const a=model?.presentation?.activity,q=queryModule?.queries?.[0],m=a?.measure;
 if(!m||!model.id.startsWith('space.llm.activity.')||m.aggregate==='meter-delta'||queryModule.queries.length!==1||
    model.roles?.length!==1||model.roles[0].id!=='role.owner'||q.id!=='query.collection.list'||
    !validActivity(a,{...model,queries:queryModule.queries}))return null;
 const allowed=new Set(['action.collection.add','action.collection.edit','action.activity.quick','action.activity.goal','action.activity.interval']);
 if(!model.actions.every(c=>allowed.has(c.id))||![q,...model.actions].every(o=>o.allowedRoles?.length===1&&o.allowedRoles[0]==='role.owner'))return null;
 if(m.precision===undefined){
   const aggregate=measureIntent(model.sources?.find(s=>s.kind==='user_stated')?.text??m.quote);
   if(aggregate&&aggregate!==m.aggregate)return null;
 }
 const has=id=>model.actions.some(o=>o.id===id);
 const {title,reminder}=a;
 return {title,measure:m,reminder,edit:has('action.collection.edit'),editQuick:has('action.activity.quick')};
}
export function activityDefaults(plan){
 const values={'field.activity.quick':plan.measure.quick,'field.activity.goal':plan.measure.goal,
  'field.activity.minutes':plan.reminder?.minutes,'field.activity.enabled':false};
 return Object.fromEntries(Object.entries(values).filter(([,v])=>v!=null));
}
export function activityView(plan,rows,settings){
 const m=plan.measure,display=n=>Number.isSafeInteger(n)?n/10**(m.precision??0):null;
 return {...plan,measure:{...m,quick:display(m.quick),goal:display(m.goal)},quick:display(settings.quick??m.quick),goal:display(settings.goal),
  rows:rows.map(({amountMinor,...row})=>m.precision?{...row,amount:display(amountMinor)}:row),minutes:settings.minutes,
  enabled:settings.enabled===true,startedAt:settings.enabled&&Number.isSafeInteger(settings.startedAt)?new Date(settings.startedAt).toISOString():null};
}
export function activityInput(plan,action,input){
 const precision=plan.measure.precision,op=action.split('.').at(-1);
 if(!precision||!['add','edit'].includes(op))return input;
 const copy={...input},n=amountUnits(copy[op+'.amount'],precision);
 if(n===null)throw Error('Invalid measurement');
 delete copy[op+'.amount'];copy[op+'.amountMinor']=n;return copy;
}
export function activitySource(){
 const data=readFileSync(new URL('../../ui/shared/activity-data.js',import.meta.url),'utf8');
 const editor=readFileSync(new URL('../../ui/studio/activity-prototype.js',import.meta.url),'utf8').replace(/^import .*$/gm,'');
 return [(data+'\n'+editor).replace(/^export /gm,''),activityView,activityInput];
}
export function activityStyles(){
 return readFileSync(new URL('../../ui/studio/activity-prototype.css',import.meta.url),'utf8')+`
#lists .act-app{--se-border:#d6e2e3;--se-text:#132f38;--se-text-muted:#49616c;--se-accent:#0b7565;--se-surface:#fff;--se-surface-muted:#f2f7f6;--se-accent-soft:#dff3ec;--se-font-body:system-ui,'Microsoft YaHei',sans-serif}
#lists .act-app label,#lists .act-app input{margin:0}#lists .act-app input[type=date]{width:auto}#lists .act-app .act-head{height:auto;background:none;padding:0;border:0}
#lists .act-app .act-head h2{display:none}#lists .act-app .act-head{justify-content:flex-end;margin-bottom:10px}
#lists .act-app .act-number{flex-wrap:nowrap;white-space:nowrap}#lists .act-app .act-number strong{font-size:clamp(36px,4vw,50px)}
#lists .act-app .act-main{gap:16px}#lists .act-app .act-ring{width:118px}#lists .act-app .act-custom{flex:2 1 340px}#lists .act-app .act-primary{flex:1 1 160px}#lists .act-app .act-custom input[type=date]{width:146px}
`;
}
