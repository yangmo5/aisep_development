// Declarative controls for a shared object. The model describes what the user
// selects, enters and sees. All reads and writes are ordinary RDL operations.
const label=v=>typeof v==='string'&&v.trim()===v&&v.length>0&&v.length<=48&&!/[\r\n\0]/.test(v);
const every=(a,min,max,test)=>Array.isArray(a)&&a.length>=min&&a.length<=max&&a.every(test);
const distinct=a=>new Set(a).size===a.length;
const only=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).every(k=>keys.includes(k));
export const flowRole=i=>i===0?'role.owner':'role.receiver';
export function validFlow(p){
  if(!only(p,['kind','subject','submit','address','layout','roles','fields','start','steps','uniqueOn','pending','accent','search','submitKey','groups','excluded'])||
     p.kind!=='flow'||!label(p.subject)||!label(p.submit)||!['person','team'].includes(p.address)||
     !['thread','inbox','board'].includes(p.layout)||!['blue','teal','violet','amber','rose'].includes(p.accent))return false;
  if('groups' in p&&(!only(p.groups,['label','create','post'])||!label(p.groups.label)||!label(p.groups.create)||!label(p.groups.post)||p.layout!=='thread'))return false;
  if('excluded' in p&&!every(p.excluded,0,16,label))return false;
  if('search' in p&&typeof p.search!=='boolean')return false;
  if('submitKey' in p&&(p.layout!=='thread'||!['ctrlEnter','enter'].includes(p.submitKey)))return false;
  if(!every(p.roles,1,2,r=>only(r,['name','people'])&&label(r.name)&&every(r.people,1,12,label))||!distinct(p.roles.map(r=>r.name)))return false;
  if(!every(p.fields,1,8,f=>only(f,['label','kind','options'])&&label(f.label)&&
    (f.kind==='choice'?every(f.options,2,24,label)&&distinct(f.options):!f.options&&['text','longText','integer','date','time'].includes(f.kind))))return false;
  const labels=p.fields.map(f=>f.label);
  if(!distinct(labels)||!every(p.uniqueOn,0,p.fields.length,k=>labels.includes(k))||!distinct(p.uniqueOn))return false;
  if(!every(p.steps,0,5,s=>only(s,['action','state','by'])&&label(s.action)&&label(s.state)&&['sender','receiver'].includes(s.by)))return false;
  if(!every(p.pending,0,24,s=>typeof s==='string'&&s.trim()&&s.length<=160))return false;
  if(p.layout==='thread')return p.address==='person'&&p.roles.length===1&&p.fields.length===1&&['longText','text'].includes(p.fields[0].kind)&&p.roles[0].people.length>=(p.groups?4:3)&&p.steps.length===0&&p.uniqueOn.length===0&&!p.start;
  return p.roles.length===2&&p.steps.length>0&&label(p.start)&&distinct([p.start,...p.steps.map(s=>s.state)])&&
    distinct(p.steps.map(s=>s.action))&&p.steps[0].by==='receiver';
}
// Up to seven invitees per simulated group. All declared people remain selectable.
export const groupSlots=plan=>Array.from({length:Math.min(7,plan.roles[0].people.length-1)},(_,i)=>'member'+(i+1));
export function flowPeople(plan,identity){
  return plan.roles.flatMap(({people},i)=>people.map((name,index)=>{
    const roleId=flowRole(i),number=index+1;
    return {roleId,number,id:identity(roleId,number),name,display:people.filter(n=>n===name).length===1?name:`${name} · ${number}`};
  }));
}
