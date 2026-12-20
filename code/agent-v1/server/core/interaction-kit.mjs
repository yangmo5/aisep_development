// Small declarations for interaction-specific editors. These emit ordinary RDL
// entities, guards and operations. The editor supplies input, never a new world.
import {col,table,fields,input,insert,match,compare,int,str,draftFor,label} from './process-kit.mjs';
export const pathOf=name=>'field.interaction.'+name;
export const flag=value=>({literal:{type:'bool',value}});
export const at=(collection,id)=>match(pathOf(collection),{id});
export const between=(value,low,high)=>({and:[compare('gte',value,int(low)),compare('lte',value,int(high))]});
export const choices=(value,allowed)=>({or:allowed.map(option=>compare('eq',value,str(option)))});
export function interaction(text,{title,...surface},summary){
  // The model may decorate a display title with a long parenthetical summary.
  // No original wording, field labels or source clauses are shortened here.
  if(typeof title==='string'&&title.length>48){
    const head=title.split(/[（(]/u,1)[0].trim();
    if(head.length>0&&head.length<=48)title=head;
  }
  const tr=(cn,en)=>/\p{Script=Han}/u.test(text)?cn:en;
  const entityId='entity.interaction.data',role='role.owner';
  const roles=[{id:role,name:tr('使用者','Owner')}];
  const columns=new Map(),actions=[],queries=[],tables=[],steps=[],example={};
  const id=col('id',tr('编号','ID'));
  function list(name,description,keys,allowedRoles=[role],filters){
    const key=pathOf(name),all=[id,...keys];columns.set(name,all);example[key]=[];
    tables.push(table(key,description,all));
    queries.push({id:'query.interaction.'+name,name:description,sourceFieldId:key,allowedRoles,...(filters?{filters}:{}),businessKey:{scope:entityId,columns:['id']}});
  }
  function command(op,name,params,checks,effects,allowedRoles=[role]){
    actions.push({id:'action.interaction.'+op,entityId,name,allowedRoles,inputFields:fields(op,params),
      guard:checks.length===1?checks[0]:{and:checks},effects});
  }
  function add(op,name,target,{defaults={},checks=[],optional=[]}={}){
    const params=columns.get(target).filter(c=>!Object.hasOwn(defaults,c.id)),value=k=>input(op,k);
    command(op,name,params,[{not:{hasKey:at(target,value('id'))}},...params.filter(c=>c.type==='text'&&!optional.includes(c.id)).map(c=>({nonBlank:value(c.id)})),...checks],
      [insert(pathOf(target),{...Object.fromEntries(params.map(c=>[c.id,value(c.id)])),...defaults})]);
  }
  function test(op,values,mutation,actorRoles=[role],actorId){
    if(mutation)mutation(Object.fromEntries([...columns.keys()].map(k=>[k,example[pathOf(k)]])));
    steps.push({id:'step.interaction.s'+(steps.length+1),actionId:'action.interaction.'+op,actorRoles,...(actorId?{actorId}:{}),
      input:Object.fromEntries(Object.entries(values).map(([k,v])=>[op+'.'+k,v])),
      expect:mutation?{status:'allowed',state:structuredClone(example)}:{status:'denied',worldUnchanged:true}});
  }
  function finish(scenario){
    const draft=draftFor(text,{title},{summary,roles,entities:[{id:entityId,name:label(title),fields:tables}],
      queries,actions,scenarios:[{id:'scenario.interaction.steps',name:scenario,steps}],presentation:{surface}});
    draft.domain='interaction';return {draft,meta:{surface}};
  }
  return {tr,id,roles,list,command,add,test,finish};
}
