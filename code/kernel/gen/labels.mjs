import { designInstructions } from './design.mjs';

// Labels are presentation hints. Build keys from validated public identifiers and never interpret tag text as a rule.
export function displayLabels(contract, ...revisions) {
  const byId = items => items.map(item=>item.id);
  const fields = contract.entities.flatMap(entity=>entity.fields.map(f=>[`${entity.id}.${f.id}`,f]));
  const keys = {
    roles:contract.roles, entities:byId(contract.entities), commands:byId(contract.commands), queries:byId(contract.queries),
    fields:fields.map(([id])=>id), inputs:contract.commands.flatMap(cmd=>cmd.input.map(f=>`${cmd.id}.${f.id}`)),
    values:fields.flatMap(([id,f])=>(f.values??[]).map(value=>`${id}.${value}`)),
  };
  // A qualified spelling can also be another label's bare key. Count both
  // spellings so a bare lookup never consumes a key reserved for a scope.
  const occurrences = new Map();
  for (const [group,names] of Object.entries(keys)) for (const name of names) {
    const qualified = `${group}.${name}`;
    occurrences.set(name, (occurrences.get(name) ?? 0) + 1);
    occurrences.set(qualified, (occurrences.get(qualified) ?? 0) + 1);
  }
  const labels={};
  for (const [group,names] of Object.entries(keys)) {
    const words = new Map();
    for (const proposed of revisions) {
      if (!proposed || typeof proposed !== 'object' || Array.isArray(proposed)) continue;
      const entries = Object.hasOwn(proposed,group) ? proposed[group] : undefined;
      const scoped = entries && typeof entries === 'object' && !Array.isArray(entries);
      for (const name of names) {
        const qualified = `${group}.${name}`;
        let text;
        if (scoped && Object.hasOwn(entries,name)) text = entries[name];
        else if (Object.hasOwn(proposed,qualified)) text = proposed[qualified];
        else if (occurrences.get(name) === 1 && Object.hasOwn(proposed,name)) text = proposed[name];
        if (typeof text !== 'string' || !text.trim() || /[<>\p{Cc}]/u.test(text) || [...text].length > 40) continue;
        words.set(name,text.trim());
      }
    }
    if (words.size) labels[group] = Object.fromEntries(words);
  }
  return Object.keys(labels).length ? labels : undefined;
}

export const labelInstructions = `按本项目的展示语言为业务名称提供简短的 labels 字典，沿用用户用词，不写解释、权限断言或技术信息。首选按分组嵌套的字典，例如在 labels.roles 内以角色编号作键。仅显示用，不改变任何 id 或业务值。roles、entities、commands、queries 用各自的编号作键，fields 用 实体.字段，inputs 用 命令.输入，values 用 实体.字段.枚举值 作键。改口时只给新增或变动的名称。
${designInstructions}`;
