import { compileExpression } from '../runtime/expression.mjs';

// Conservative finite implication for an independently sourced, partitioned
// read. This is deliberately limited to equality over finite enum/boolean
// fields and identity comparisons. Unknown expressions or large domains fail
// closed rather than guessing a relationship between business predicates.
export function cohortCoverage({policies,sources,contract,entity,role,field,where,migrationFacts}) {
  const partition=policy=>migrationFacts?.entities?.find(item=>item.entity===entity)?.fields?.find(item=>
    item.field===policy.discriminator && item.separated===true &&
    item.migrated?.source==='added-field-default' && Number.isSafeInteger(item.migrated.verifiedRows) &&
    item.migrated.verifiedRows===migrationFacts.entities.find(entry=>entry.entity===entity).records);
  const scoped=[];
  for (const policy of policies) {
    if (!['all','existing','created'].includes(policy.cohort)) return {status:'unresolved'};
    let condition=policy.scope ?? true;
    if (policy.cohort!=='all') {
      const proof=partition(policy);
      if (!proof) return {status:'unresolved'};
      condition=['and',condition,[policy.cohort==='existing'?'eq':'ne',['row',policy.discriminator],proof.migrated.value]];
    } else if (policy.discriminator !== undefined) return {status:'unresolved'};
    scoped.push({...policy,condition});
  }
  const schema=contract.entities.find(item=>item.id===entity);
  if (!schema) return {status:'unresolved'};
  // Source-review scopes must be valid boolean Kernel expressions. `neq` is
  // accepted only as a review-output spelling of the existing `ne` operator.
  const normalize=expr=>Array.isArray(expr)
    ? expr.map((part,index)=>index===0 && part==='neq' ? 'ne' : normalize(part)) : expr;
  const expressionScope={entities:contract.entities,row:entity,input:[],roles:contract.roles};
  try {
    compileExpression(normalize(where),expressionScope,'boolean');
    for (const policy of scoped) compileExpression(normalize(policy.condition),expressionScope,'boolean');
  } catch { return {status:'unresolved'}; }
  const columns=new Map([...schema.fields,{id:'_id',type:'integer'},{id:'_rev',type:'integer'},
    {id:'_createdAt',type:'time'},{id:'_createdBy',type:'actor'}].map(item=>[item.id,item]));
  const variables=new Map(), constants=new Set();
  function parse(expr) {
    if (!Array.isArray(expr)) {
      if (expr!==null && !['string','number','boolean'].includes(typeof expr)) throw Error('unsupported');
      constants.add(expr); return {value:expr};
    }
    const [op,...args]=expr;
    if (op==='row' && args.length===1 && columns.has(args[0])) {
      const key=`row:${args[0]}`; variables.set(key,columns.get(args[0])); return {key};
    }
    if (op==='actor.id' && !args.length) { variables.set('actor.id',{type:'actor'}); return {key:'actor.id'}; }
    if (op==='actor.hasRole' && args.length===1 && typeof args[0]==='string') return {value:args[0]===role};
    if ((op==='eq' || op==='ne' || op==='neq') && args.length===2 || op==='not' && args.length===1 ||
        (op==='and' || op==='or') && args.length>=1 || op==='in' && args.length>=2)
      return {op:op==='neq' ? 'ne' : op,args:args.map(parse)};
    throw Error('unsupported');
  }
  let target, conditions;
  try { target=parse(where); conditions=scoped.map(item=>parse(item.condition)); }
  catch { return {status:'unresolved'}; }
  if (variables.size>6) return {status:'unresolved'};
  const symbols=Array.from({length:Math.max(2,variables.size)},()=>Symbol());
  const strings=[...constants].filter(value=>typeof value==='string');
  const numbers=[...constants].filter(value=>typeof value==='number');
  let combinations=1;
  const domains=[...variables].map(([key,column])=>{
    const values=column.type==='enum' ? [...column.values,...(!column.required ? [null] : [])]
      : column.type==='boolean' ? [true,false,...(!column.required ? [null] : [])]
      : column.type==='integer' || column.type?.startsWith('ref(') ? [...numbers,...symbols,...(!column.required ? [null] : [])]
      : ['text','actor'].includes(column.type) ? [...strings,...symbols,...(!column.required ? [null] : [])] : [];
    combinations*=values.length;
    return {key,values};
  });
  if (!combinations || combinations>8192) return {status:'unresolved'};
  const evaluate=(node,env)=>{
    if (Object.hasOwn(node,'value')) return node.value;
    if (node.key) return env[node.key];
    if (node.op==='not') {
      const value=evaluate(node.args[0],env);
      if (typeof value!=='boolean') throw Error('unresolved');
      return !value;
    }
    if (node.op==='and' || node.op==='or') {
      for (const part of node.args) {
        const value=evaluate(part,env);
        if (typeof value!=='boolean') throw Error('unresolved');
        if (node.op==='and' && !value) return false;
        if (node.op==='or' && value) return true;
      }
      return node.op==='and';
    }
    const args=node.args.map(part=>evaluate(part,env));
    if (node.op==='eq') return args[0]===args[1];
    if (node.op==='ne') return args[0]!==args[1];
    if (node.op==='in') return args.slice(1).some(value=>value===args[0]);
  };
  let issue, any=false;
  const env={};
  function visit(i) {
    if (issue) return;
    if (i<domains.length) {
      const domain=domains[i];
      for (const value of domain.values) { env[domain.key]=value; visit(i+1); if (issue) return; }
      return;
    }
    if (evaluate(target,env)!==true) return;
    any=true;
    let granted=false, denied=false;
    for (const source of sources) {
      const matching=scoped.map((policy,index)=>({policy,index})).filter(({policy,index})=>policy.source===source.id &&
        (policy.fields?.includes(field) || policy.decision==='unknown' && !policy.fields?.length) && evaluate(conditions[index],env)===true);
      if (matching.some(({policy})=>policy.decision==='unknown')) { issue='unresolved'; return; }
      if (matching.some(({policy})=>policy.decision==='deny')) { granted=false; denied=true; }
      else if (matching.some(({policy})=>['allow','inherit'].includes(policy.decision))) { granted=true; denied=false; }
    }
    if (!granted) issue=denied ? 'conflict' : 'unresolved';
  }
  // Nullable boolean fields are not false when their value is null. An
  // indeterminate expression cannot prove either an allowance or a denial.
  try { visit(0); } catch { return {status:'unresolved'}; }
  return issue ? {status:issue} : {status:any?'supported':'unresolved'};
}
