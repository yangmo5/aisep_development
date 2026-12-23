// Synthetic model replies for pipeline plumbing. The frozen ladder checks remain separate.
export function broadenRemoval(previous) {
  const next = structuredClone(previous);
  next.sources.push({id:'sharing',text:'现在班里的人也可以删别人的留言，外部人员仍然不能操作。'});
  const remove = next.commands.find(c => c.id === 'remove');
  remove.guard = true;
  remove.sources.push('sharing');
  const scenario = next.scenarios.find(s => s.id === 'ownership');
  scenario.sources.push('sharing');
  const [blocked, allowed] = scenario.steps.filter(s => s.command === 'remove');
  allowed.actor = blocked.actor;
  blocked.actor = {id:'x',roles:['outside']};
  blocked.expect.code = 'ROLE';
  return next;
}

export function exampleExpectations({ sources, roles, queries, commands }) {
  const [query] = queries;
  const command = commands[0].id;
  const actor = {id:'one',roles:[roles[0]]};
  const field = commands[0].input[0].id;
  const row = { _id:1, [field]:'样本', ...(query.fields.includes('status') && {status:'pending'}),
    ...(query.fields.includes('closedBy') && {closedBy:null}), ...(query.fields.includes('returned') && {returned:false}) };
  return { scenarios:[{id:'roundTrip',sources:[sources.at(-1).id],steps:[
    {actor,command,input:{[field]:'样本'},expect:{status:'ok',id:1}},
    {actor,query:query.id,id:1,expect:{status:'ok',rows:[row]}},
    {actor,query:query.id,id:2,expect:{status:'ok',rows:[]}},
  ]}] };
}
