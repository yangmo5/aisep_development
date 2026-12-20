import {read,f} from './inputs.mjs';
for(const k of process.argv.slice(2)){
 const j=read('next-'+k+'.json');console.log(k,j.status,j.cut,j.error,j.events.length);if(j.status!=='prototype'){console.log(j.screen?.slice(-390));continue;}
 const w=read('../../../code/'+j.dataDir+'/projects/'+j.id+'/dsl/requirement-space/space.json');console.log(j.screen.slice(-550));console.log(JSON.stringify(w.base.model.actions.map(a=>[a.name,a.inputFields.map(i=>[i.name,i.valueType.kind,i.valueType.unit])])));console.log(JSON.stringify(w.base.model.queries.map(a=>[a.name,a.inputFields.map(i=>i.name)])));console.log(JSON.stringify(w.presentation).slice(0,500));
}
