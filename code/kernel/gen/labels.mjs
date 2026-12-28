import { designInstructions } from './design.mjs';

// Support both flat dotted keys ("device.status.available") and nested maps
// ({ device: { status: { available: "在库" } } }) inside a label group, using own properties only.
function lookupNested(obj, name) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return undefined;
  if (Object.hasOwn(obj, name)) return obj[name];
  for (let idx = name.indexOf('.'); idx !== -1; idx = name.indexOf('.', idx + 1)) {
    const head = name.slice(0, idx);
    if (!Object.hasOwn(obj, head)) continue;
    const child = obj[head];
    if (!child || typeof child !== 'object' || Array.isArray(child)) continue;
    const found = lookupNested(child, name.slice(idx + 1));
    if (found !== undefined) return found;
  }
  return undefined;
}

const HAN_RE = /\p{Script=Han}/u;
const ASCII_LETTER_RE = /[A-Za-z]/u;
const escapeRegExp = (str) => str.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');

// Strip redundant trailing parenthesized English enum literal from Chinese display labels,
// e.g. "待收货（open）" or "待收货 (open)" -> "待收货", while preserving pure-English labels
// and non-enum parenthetical notes.
function cleanValueLabel(text, enumValue) {
  if (typeof enumValue !== 'string' || !enumValue || !ASCII_LETTER_RE.test(enumValue) || !HAN_RE.test(text)) {
    return text;
  }
  const suffixRe = new RegExp(`\\s*[（(]\\s*${escapeRegExp(enumValue)}\\s*[)）]$`, 'iu');
  if (!suffixRe.test(text)) return text;
  const stripped = text.replace(suffixRe, '').trim();
  return stripped || text;
}

// Labels are presentation hints. Build keys from validated public identifiers and never interpret tag text as a rule.
export function displayLabels(contract, ...revisions) {
  const byId = items => items.map(item=>item.id);
  const fields = contract.entities.flatMap(entity=>entity.fields.map(f=>[`${entity.id}.${f.id}`,f]));
  const valueLiteralByKey = new Map();
  const valueKeys = [];
  for (const [id, f] of fields) {
    for (const value of f.values ?? []) {
      const key = `${id}.${value}`;
      valueKeys.push(key);
      valueLiteralByKey.set(key, value);
    }
  }
  for (const cmd of contract.commands) {
    for (const f of cmd.input) {
      for (const value of f.values ?? []) {
        const key = `${cmd.id}.${f.id}.${value}`;
        valueKeys.push(key);
        valueLiteralByKey.set(key, value);
      }
    }
  }
  const keys = {
    roles:contract.roles, entities:byId(contract.entities), commands:byId(contract.commands), queries:byId(contract.queries),
    fields:fields.map(([id])=>id), inputs:contract.commands.flatMap(cmd=>cmd.input.map(f=>`${cmd.id}.${f.id}`)),
    values:valueKeys,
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
        const nested = scoped ? lookupNested(entries, name) : undefined;
        if (scoped && (Object.hasOwn(entries, name) || nested !== undefined)) text = nested;
        else if (Object.hasOwn(proposed,qualified)) text = proposed[qualified];
        else if (occurrences.get(name) === 1 && Object.hasOwn(proposed,name)) text = proposed[name];
        if (typeof text !== 'string' || !text.trim() || /[<>\p{Cc}]/u.test(text) || [...text].length > 40) continue;
        const trimmed = text.trim();
        words.set(name, group === 'values' ? cleanValueLabel(trimmed, valueLiteralByKey.get(name)) : trimmed);
      }
    }
    if (words.size) labels[group] = Object.fromEntries(words);
  }
  return Object.keys(labels).length ? labels : undefined;
}

export const labelInstructions = `按本项目的展示语言为业务名称提供完整的 labels 字典，沿用用户用词，不写解释、权限断言或技术信息。首选按分组嵌套的字典，例如在 labels.roles 内以角色编号作键。仅显示用，不改变任何 id 或业务值。roles、entities、commands、queries、fields、inputs、values 均须完整覆盖（尤其必须给每个 command 提供简短动词短语作为按钮名称，且 values 须覆盖全部实体字段枚举 实体.字段.枚举值 与命令入参枚举 命令.输入.枚举值），避免界面按钮或下拉框露出英文编号。中文展示名严禁在末尾加英文括号原值（例如写‘待收货’，不写‘待收货（open）’）。改口时只给新增或变动的名称。
${designInstructions}`;
