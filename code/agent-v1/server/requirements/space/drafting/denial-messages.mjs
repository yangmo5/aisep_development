// A composable rule can have more checks than the eight notices a command
// may emit. Its guards already form a lazy AND. Store only the corresponding
// fixed labels, and lower their first failure to ONE existing RDL notice.
// No new expression in a message can be supplied by the model or a client.
export function guardChecks(guard,count){
  const checks=[];
  while(checks.length<count-1){
    if(guard?.op!=='if'||guard.else?.op!=='literal'||guard.else.value!==false)return;
    checks.push(guard.condition);guard=guard.then;
  }
  if(guard) return [...checks,guard];
}
const lit=value=>({op:'literal',valueType:{kind:typeof value==='boolean'?'bool':'text'},value});
const pick=(condition,yes,no)=>({op:'if',condition:structuredClone(condition),then:yes,else:no});
export function firstDenial(guard,labels){
  const checks=guardChecks(guard,labels.length);
  const last=labels.findLastIndex(Boolean);
  if(!checks||last<0)throw Error('Missing denial guard or business label');
  let condition={op:'not',arg:structuredClone(checks[last])},message=lit(labels[last]);
  for(let i=last-1;i>=0;i--){
    // A silent failure must stop the chain too. The message expression is
    // only evaluated when the condition has already selected a named branch.
    condition=pick(checks[i],condition,lit(Boolean(labels[i])));
    if(labels[i])message=pick(checks[i],message,lit(labels[i]));
  }
  return {status:'denied',condition,message};
}

// Read an ordered chain of constant alternatives, never condition operands,
// values computed at runtime or attempted inputs. Legacy literals still work.
export function denialLabels(action){
  const result=[];
  for(const notice of action.notices??[]){
    if(notice.status!=='denied')continue;
    const labels=[];let node=notice.message;
    while(node?.op==='if'&&node.else?.op==='literal'&&typeof node.else.value==='string'){
      labels.push(node.else.value);node=node.then;
    }
    if(node?.op==='literal'&&typeof node.value==='string')result.push(...labels,node.value);
  }
  return result;
}

// A shared numeral makes a denial useful to compare, not a verified rule.
// Quote it only as a prototype message, never as an acceptance assertion.
export function reviewHint(action,sources){
  const labels=denialLabels(action);
  const values=t=>String(t).match(/\d+(?:\.\d+)?/gu)??[];
  const stated=new Set(sources.filter(s=>['user_stated','user_answer','feedback'].includes(s.kind)&&
    s.confirmed!==false&&s.role!=='assistant'&&action.sourceRefs?.includes(s.id)).flatMap(s=>values(s.text)));
  if(!stated.size)return;
  const numbers=new Set();
  function collect(node){
    if(!node||typeof node!=='object')return;
    if(node.op==='literal'&&Number.isSafeInteger(node.value)&&node.value>0)numbers.add(String(node.value));
    else for(const child of Object.values(node))collect(child);
  }
  collect(action.guard);
  const candidates=labels.filter(text=>text.length<=100&&values(text).some(v=>stated.has(v)&&numbers.has(v)));
  if(candidates.length===1)return candidates[0];
}
