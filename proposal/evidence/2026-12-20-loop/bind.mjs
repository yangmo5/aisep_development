import {load} from './common.mjs';
for(const name of process.argv.slice(2)){
 const r=load(name);console.log(name,r.space,r.surface,r.roles,r.flow,r.businessCheck,r.combined??r.ms);
 if(!r.space){console.log(r.turns.at(-1)?.questions?.map(q=>[q.text,q.options?.[0]?.text,q.recommendation]));continue}
 const t=load(name+'-trial');console.log(t.commands.map(c=>[c.id,c.inputs.map(f=>f.id.split('.').at(-1)+':'+f.name+(f.managed?'*':'')).join(',')]),t.participants?.map(p=>p.roleId+'-'+p.number));
 if(t.linkedRecords)console.log(t.linkedRecords.tables.map(tab=>[tab.queryId,tab.columns?.join(),tab.autoKey]));
 if(t.surface)console.log(JSON.stringify(t.surface.plan).slice(0,690));
 console.log(r.guide.rows.map(c=>c.text).join(' / ').slice(0,460));
}
