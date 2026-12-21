// Labels are presentation hints. Build keys from validated public identifiers and never interpret tag text as a rule.
export function displayLabels(contract, ...revisions) {
  const byId = items => items.map(item=>item.id);
  const fields = contract.entities.flatMap(entity=>entity.fields.map(f=>[`${entity.id}.${f.id}`,f]));
  const keys = {
    roles:contract.roles, entities:byId(contract.entities), commands:byId(contract.commands), queries:byId(contract.queries),
    fields:fields.map(([id])=>id), inputs:contract.commands.flatMap(cmd=>cmd.input.map(f=>`${cmd.id}.${f.id}`)),
    values:fields.flatMap(([id,f])=>(f.values??[]).map(value=>`${id}.${value}`)),
  };
  const labels={};
  for (const [group,names] of Object.entries(keys)) {
    const words = new Map();
    for (const proposed of revisions) {
      const entries = proposed?.[group];
      if (!entries || typeof entries !== 'object' || Array.isArray(entries)) continue;
      for (const name of names) {
        if (!Object.hasOwn(entries,name)) continue;
        const text = entries[name];
        if (typeof text !== 'string' || !text.trim() || /[<>\p{Cc}]/u.test(text) || [...text].length > 40) continue;
        words.set(name,text.trim());
      }
    }
    if (words.size) labels[group] = Object.fromEntries(words);
  }
  return Object.keys(labels).length ? labels : undefined;
}

export const labelInstructions = `用简短中文为业务名称提供 labels 字典，沿用用户用词，不写解释、权限断言或技术信息。仅显示用，不改变任何 id 或业务值。roles、entities、commands、queries 用各自的编号作键，fields 用 实体.字段，inputs 用 命令.输入，values 用 实体.字段.枚举值 作键。改口时只给新增或变动的名称。`;
