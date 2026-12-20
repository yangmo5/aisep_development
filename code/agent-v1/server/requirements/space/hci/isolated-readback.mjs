import {canonicalHash} from '../../identity.mjs';

// Commands and reads use the normal operation executor on a disposable world.
// Evidence contains counts and column names, never the example or live values.
export function isolatedReadback(resolved,execute,report){
  const {candidate}=resolved;
  let state=structuredClone(resolved.initial);
  const observed={};
  function run(person,stage,op,values,expected,expectedRows){
    const query=Array.isArray(expectedRows),operationId=(query?'query':'action')+'.interaction.'+op;
    const step={id:'trial.read.s'+(report.steps.length+1),stage,operationId,roleId:person.roleId,number:person.number,expected};
    report.steps.push(step);
    const declaration=(query?candidate.queryModule?.queries:candidate.model.actions)?.find(d=>d.id===operationId);
    if(!declaration){step.reason='operation';return false;}
    const input=Object.fromEntries(Object.entries(values).map(([k,v])=>[op+'.'+k,v]));
    // Only the local review compiler requests the immutable synthetic example.
    // Record expectations before invoking the implementation under test.
    resolved.declareExample?.(structuredClone({person,stage,op,operationId,values,input,expected,expectedRows,query}));
    const before=canonicalHash(state);
    const result=execute(resolved,{query,declaration,state,input,roleId:person.roleId,number:person.number});
    state=result.state??state;
    step.status=result.status;step.changed=canonicalHash(state)!==before;
    if(query){
      const rows=result.rows;
      step.observedRows=Array.isArray(rows)?rows.length:null;
      step.expectedRows=expectedRows.length;
      step.comparedColumns=Object.keys(expectedRows[0]??{});
      step.matchesExpected=Array.isArray(rows)&&rows.length===expectedRows.length&&
        expectedRows.every(e=>rows.some(row=>Object.entries(e).every(([k,v])=>row[k]===v)));
    }
    if(step.status!==expected)step.reason='expectation';
    else if(step.changed&&(query||expected==='denied'))step.reason='denied-write';
    else if(query&&!step.matchesExpected)step.reason='readback';
    else if(!query&&expected==='allowed'&&!step.changed)step.reason='no-change';
    if(query&&!step.reason)observed[op]=structuredClone(result.rows);
    return !step.reason;
  }
  function read(person,stage,expected,query='rows'){
    return run(person,stage,query,{},'allowed',expected);
  }
  return {run,read,observed};
}
