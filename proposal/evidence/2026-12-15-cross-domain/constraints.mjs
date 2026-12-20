import{read,put,now}from'./shared.mjs';import{preserveOperations}from'../../../code/agent-v1/server/core/declared-effects.mjs';import assert from'node:assert/strict';
const report={started:now(),checks:[]};
function check(path,expect){const row=read(path),plan=row.surface;const first=read(path.replace(/-(?:answer|0)\.json$/,'-0.json'));const text=[first.text,...(Array.isArray(row.text)?row.text:[])].join('\n');let accepted=true;try{preserveOperations(text,plan);}catch{accepted=false;}
report.checks.push({path,kind:plan?.kind,accepted,expect});console.log(path,plan?.kind,accepted);assert.equal(accepted,expect);}
for(const row of read('lockui-report.json').rows){const {arm,source}=read(row.path);const {initial}=read(`${arm}/${row.key}-${source}.json`);if(initial&&['serviceOrders','fulfillment','path','roster'].includes(read(initial)?.surface?.kind))check(initial,true);}
for(const path of ['locked/H04-answer.json','locked/H08-answer.json','postrun/Y02-answer.json','postrun/Y03-answer.json'])check(path,false);
for(const path of ['fixedgeo2/Y02-answer.json','fixedduty/Y03-answer.json','fixedgrade/Y04-answer.json','fixedsched/H08-answer.json'])check(path,true);
put('constraints.json',report);
