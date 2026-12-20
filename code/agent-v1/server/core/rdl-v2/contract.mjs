// Link the small IR to the already type-checked specification. Guards, effects
// and query predicates are content-addressed, never re-parsed from display text.
import {isDeepStrictEqual} from 'node:util';
import schema from './contract.schema.json' with {type:'json'};
import {canonicalHash as hash} from '../../requirements/identity.mjs';

function requireRule(condition,path){
 if(!condition)throw Object.assign(Error(`Invalid RDL contract at ${path}`),{code:'RDL_INVALID',status:422,path});
}
// Exactly the JSON Schema vocabulary emitted for this linked IR. Shape checking
// is followed by binding against the native compiler's trusted output.
function check(node,value,path){
 if(node.$ref)return check(schema.$defs[node.$ref.slice(8)],value,path);
 if('const' in node)requireRule(node.const===value,path);
 if(node.enum)requireRule(node.enum.includes(value),path);
 if(!node.type)return;
 const type=value===null?'null':Array.isArray(value)?'array':Number.isSafeInteger(value)?'integer':typeof value;
 requireRule([node.type].flat().includes(type),path);
 if(node.pattern)requireRule(new RegExp(node.pattern,'u').test(value),path);
 if(node.minLength)requireRule(value.length>=node.minLength,path);
 if(node.minimum)requireRule(value>=node.minimum,path);
 if(type==='array'){
  requireRule(value.length>=(node.minItems??0),path);
  for(const [i,item] of value.entries())check(node.items,item,`${path}[${i}]`);
 }
 if(type==='object'){
  for(const key of node.required??[])requireRule(Object.hasOwn(value,key),path+'.'+key);
  for(const [key,item] of Object.entries(value)){
   const child=Object.hasOwn(node.properties??{},key)?node.properties[key]:node.additionalProperties;
   requireRule(!!child,path+'.'+key);check(child,item,path+'.'+key);
  }
 }
}
function validateStructure(ir){
 check(schema,ir,'$');
 for(const group of ['R','S','C','Q','I','A','P','E'])requireRule(new Set(ir[group].map(r=>r.id)).size===ir[group].length,group);
 const contains=(group,id)=>group.some(item=>item.id===id);
 for(const op of [...ir.C,...ir.Q,...ir.P])requireRule(op.roles.every(id=>contains(ir.R,id)),op.id+'.roles');
 for(const c of ir.C)requireRule(c.modifies.length&&c.modifies.every(id=>contains(ir.S,id)),c.id+'.modifies');
 for(const a of ir.A)for(const s of a.steps)requireRule(contains(ir.P,s.operation)&&s.roles.every(id=>contains(ir.R,id)),a.id+'.steps');
 for(const s of ir.S)requireRule(s.id===s.type.id,s.id+'.type');
 for(const op of [...ir.C,...ir.Q]){
  const projection=ir.P.find(p=>p.id===op.id);
  requireRule(projection?.kind===(ir.C.includes(op)?'command':'query')&&isDeepStrictEqual(projection.roles,op.roles),op.id+'.projection');
  requireRule(contains(ir.E,op.id),op.id+'.source');
 }
 requireRule(ir.P.length===ir.C.length+ir.Q.length,'P');
 return ir;
}
// For reloads and external consumers, trust the local compiler, not the supplied IR.
export function validateContract(ir,trusted){
 validateStructure(ir);
 requireRule(isDeepStrictEqual(ir,trusted),'binding');
 return ir;
}
const field=({id,valueType,nullable})=>({id,type:valueType.kind,nullable:!!nullable});
const inputs=op=>(op.inputFields??[]).map(field);
export function compileTrialContract(resolved,externs={}){
 const {candidate,specIdentity,participants,plans,space,initial}=resolved;
 if(resolved.context||!['space.llm.rules','space.llm.workspace'].includes(space.id))return null;
 const {roles,entities,actions,constraints}=candidate.model;
 const queries=candidate.queryModule?.queries??[];
 const R=roles.map(({id,name})=>({id,name,subjects:participants.length?participants.filter(p=>p.roleId===id).map(p=>p.number):[1]}));
 const S=entities.flatMap(e=>e.fields.map(f=>({id:f.id,type:field(f),columns:(f.valueType.elementType?.fields??[]).map(field)})));
 const C=actions.map(a=>({id:a.id,name:a.name,roles:a.allowedRoles,inputs:inputs(a),requires:hash(a.guard??true),
  modifies:[...new Set(a.effects.map(e=>e.fieldId))],mode:Object.hasOwn(externs,a.id)?'extern':'direct',ensures:hash(a.effects)}));
 const Q=queries.map(q=>({id:q.id,roles:q.allowedRoles,inputs:inputs(q),columns:q.resultType.elementType.fields.map(field),visibility:hash(q)}));
 const I=constraints.map(c=>({id:c.id,label:c.text,condition:hash(c.condition)}));
 const A=plans.map(({trajectory,steps})=>({id:trajectory.id,initial:hash(trajectory.initial?.values??initial),
  steps:steps.map(({step,roles,number})=>({operation:step.actionId??step.queryId,roles,actor:number,input:step.input??{},expect:step.expect?.status??'unspecified'}))}));
 const P=[...C,...Q].map(op=>({id:op.id,roles:op.roles,kind:C.includes(op)?'command':'query'}));
 const E=[...actions,...queries,...constraints].map(rule=>{
  const sources=(rule.sourceRefs??[]).filter(id=>space.sources.some(s=>s.id===id));
  return {id:rule.id,sources,origin:sources.length?'derived':'unattributed'};
 });
 const ir={version:'rdl/2',spec:specIdentity.specHash,R,S,C,Q,I,A,P,E};
 return validateStructure(ir);
}
