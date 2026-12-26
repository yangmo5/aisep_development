import { applyViewEdits } from './view-revision.mjs';

export const uiCapabilityGuidance = `target.by 来自 contract.commands 中的契约定义。aisep.caps() 的命令项返回 id、input、availability，可有 bounds、ids、needsInputIds；没有 target。
按契约固定命令的目标和提交键。已有目标时，操作只绑定当前授权查询结果中原类型 row._id 存在于 cmd.ids 的行；ids:[] 意味着没有可操作的行。有 needsInputIds 时仅其中的行需补填，未返回时按 availability 判断。无目标命令只用 availability 和表单有效性。
每次写入后，用同一身份新读回的行与 caps 一起重算按钮及绑定。出稿前核对首笔结果出现后的下一项操作，确认命令有该行的 _id 时入口可用，守卫拒绝或仍需输入时保留相应限制。`;

// Only scan the ordinary generated head. An unusual or ambiguous head can use
// the full page editor. Quoted attributes, comments and raw text are atomic.
function styles(html) {
  if (typeof html !== 'string') return [];
  const head = /^\s*(?:<!doctype\s+html\s*>\s*)?<html(?:\s+[^<>]*?)?>\s*<head\s*>/iu.exec(html);
  if (!head) return [];
  const tags = /\s+|<!--[\s\S]*?-->|<(style|script|title)\b((?:[^"'<>]|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/\1\s*>|<(?:meta|link|base)\b(?:[^"'<>]|"[^"]*"|'[^']*')*>|<\/head\s*>/diyu;
  const result = [];
  tags.lastIndex = head[0].length;
  for (let match; (match = tags.exec(html));) {
    if (/^<\/head\s*>$/iu.test(match[0])) return result;
    if (match[1]?.toLowerCase() === 'style' && !/\bdata-aisep-composition\b/iu.test(match[2])) {
      const [start,end] = match.indices[3];
      result.push({ css:match[3], start, end });
    }
  }
  return [];
}

export function styleContext(html) {
  const blocks = styles(html).map(({css}) => css);
  return blocks.length && blocks.join('').length <= 9000 ? blocks : undefined;
}

const colorProperty = /^(?:--(?:aisep-accent|primary|accent|ink|surface|bg|line|muted)|(?:background|border|outline|text-decoration)-color|background|color|fill|stroke)$/u;
const spacing = /^(?:(?:margin|padding)(?:-(?:top|right|bottom|left|block|inline)(?:-(?:start|end))?)?|(?:column-|row-)?gap|letter-spacing|border-radius|font-size)$/u;
const color = /^(?:#(?:[\da-f]{3}|[\da-f]{6})|var\(--[a-z-][a-z\d-]*\)|transparent)$/iu;
const length = /^(?:0|(?:\d{1,2}(?:\.\d{1,2})?|\.\d{1,2})(?:px|rem|em))$/u;
const weight = /^(?:[1-9]00|normal|bold)$/u;
const border = /^(\S+\s+(?:solid|dashed|dotted|double|groove|ridge|inset|outset)\s+)(#\w+|var\(--[a-z-][a-z\d-]*\))$/u;

function declaration(text) {
  const match = /^\s*([a-z-]+)\s*:\s*([^;{}<>]*?)\s*(;?)\s*$/u.exec(text);
  return match?.slice(1);
}

// Delimiters in strings, comments and functions do not end a declaration.
// Keep the exact span of each selector and the scope of its declarations.
function rules({ css, start }) {
  const items = [], scopes = [];
  const tokens = /\/\*[\s\S]*?\*\/|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|\\[\s\S]|[{};()[\]]/gu;
  let from = 0, nesting = 0;
  for (const token of css.matchAll(tokens)) {
    const [part] = token;
    if (part === '(' || part === '[') nesting++;
    if (part === ')' || part === ']') nesting = Math.max(0, nesting - 1);
    if (nesting || !['{','}',';'].includes(part)) continue;
    const end = token.index + (part === ';' ? 1 : 0);
    const text = css.slice(from,end);
    const rule = scopes.at(-1);
    if (part === '{') {
      const selector = text.trim();
      if (rule) rule.flat = false;
      scopes.push({ selector, scope:rule ? `${rule.scope}\u0000${selector}` : selector,
        start:from+text.indexOf(selector), declarations:[], complete:true, flat:true });
    } else if (rule) {
      const parsed = declaration(text);
      if (parsed) rule.declarations.push({start:start+from,end:start+end,text:text.trim(),scope:rule.scope,parsed});
      else if (text.trim()) rule.complete = false;
      if (part === '}') {
        scopes.pop();
        items.push({...rule,start:start+rule.start,end:start+end+1,text:css.slice(rule.start,end+1)});
      }
    }
    from = token.index + 1;
  }
  return items;
}

function appearanceValue(property, value, previous) {
  if (colorProperty.test(property)) return color.test(value);
  if (property === 'border') {
    const before = border.exec(previous), after = border.exec(value);
    return Boolean(before && after && before[1] === after[1] && color.test(after[2]));
  }
  if (property === 'font-weight') return weight.test(value);
  return spacing.test(property) && value.split(/\s+/u).every(part => length.test(part));
}

function styleError(index) {
  const code = 'UI_EDIT_SCOPE';
  return Object.assign(new TypeError(code), { code, diagnostic:{code,index,
    reason:'在原有 style 内唯一定位同一规则中的连续声明，或完整匹配原规则。只改颜色、字号、字重或间距；边框简写只换颜色。保留选择器、其他声明、标记和脚本。'} });
}

function declarationValues(rule) {
  return new Map(rule.declarations.map(({parsed:[property,value]})=>[property,value]));
}

function declarationEdit(html, pageRules, start, find, replace, index) {
  const trimmed = find.trim();
  const firstOffset = start + find.indexOf(trimmed), lastOffset = firstOffset + trimmed.length;
  for (const rule of pageRules) {
    const anchors = rule.declarations.filter(item=>item.start < lastOffset && item.end > firstOffset);
    if (!anchors.length) continue;
    const first = anchors[0], last = anchors.at(-1);
    const lastTextEnd = html.slice(last.start,last.end).trimEnd().length + last.start;
    if (firstOffset !== first.start + html.slice(first.start,first.end).indexOf(first.text) ||
        (lastOffset !== lastTextEnd && !(last.text.endsWith(';') && lastOffset === lastTextEnd - 1))) continue;
    if (anchors.some((item,i)=>i > 0 && html.slice(anchors[i-1].end,item.start).trim())) throw styleError(index);
    const changes = [];
    const parts = replace.trim().match(/[^;]*;|[^;]+$/gu) ?? [];
    if (parts.length !== anchors.length) throw styleError(index);
    for (const [i, anchor] of anchors.entries()) {
      const [property,value,separator] = anchor.parsed;
      const after = declaration(parts[i]);
      const expectedSeparator = i === anchors.length-1 && !trimmed.endsWith(';') ? '' : separator;
      if (!after || after[0] !== property || after[2] !== expectedSeparator) throw styleError(index);
      if (after[1] === value) continue;
      if (!appearanceValue(property,after[1],value)) throw styleError(index);
      changes.push({anchor,property,value:after[1]});
    }
    if (!changes.length) throw styleError(index);
    return changes;
  }
}

function styleEdit(html, pageRules, {find,replace}, index) {
  const start = html.indexOf(find);
  const token = find.trim();
  const declarations = declarationEdit(html,pageRules,start,find,replace,index);
  if (declarations) return {declarations};

  const rule = pageRules.find(item=>item.start === start + find.indexOf(token) && item.text === token);
  const [next,...extra] = rules({css:replace,start:0});
  if (!rule?.flat || !rule.complete || rule.selector.startsWith('@') || !next?.flat || !next.complete || extra.length ||
      next.text !== replace.trim() || rule.selector !== next.selector) throw styleError(index);
  const before = declarationValues(rule), after = declarationValues(next);
  const kept = [...after.keys()].filter(property=>before.has(property));
  if (before.size !== rule.declarations.length || after.size !== next.declarations.length ||
      kept.length !== before.size || [...before.keys()].some((property,i)=>kept[i] !== property)) throw styleError(index);
  const changes = [...after].filter(([property,value])=>value !== before.get(property));
  if (!changes.length || changes.some(([property,value])=>!appearanceValue(property,value,before.get(property)))) throw styleError(index);
  return {rule,changes};
}

export function applyScopedStyles(html, edits) {
  if (typeof html !== 'string') throw styleError();
  const updated = applyViewEdits(html, JSON.stringify({ edits }));
  const pageRules = styles(html).flatMap(rules);
  for (const [index,edit] of edits.entries()) styleEdit(html,pageRules,edit,index);
  return updated;
}

// A later page draft may retain the declaration or leave its previous value.
// Reapply a still unambiguous anchor locally and reject an altered selector.
export function retainScopedStyles(previous, html, edits) {
  const base = styles(previous).flatMap(rules);
  const current = styles(html).flatMap(rules);
  const declarations = current.flatMap(rule=>rule.declarations);
  const pending = [];
  for (const [index,edit] of edits.entries()) {
    const {declarations:editsToRetain,rule,changes} = styleEdit(previous,base,edit,index);
    if (rule) {
      const candidates = current.filter(item=>item.scope === rule.scope);
      if (candidates.length !== 1) throw styleError(index);
      const [actual] = candidates;
      const values = declarationValues(actual);
      if (changes.every(([name,wanted])=>values.get(name) === wanted)) continue;
      if (actual.text !== rule.text) throw styleError(index);
      pending.push({find:actual.text,replace:edit.replace.trim()});
      continue;
    }
    for (const {anchor,property,value} of editsToRetain) {
      const candidates = declarations.filter(item => item.scope === anchor.scope && item.parsed[0] === property);
      if (candidates.length !== 1) throw styleError(index);
      const [actual] = candidates;
      if (actual.parsed[1] === value) continue;
      if (actual.parsed[1] !== anchor.parsed[1]) throw styleError(index);
      pending.push({find:actual.text,replace:property+':'+value+actual.parsed[2]});
    }
  }
  return pending.length ? applyScopedStyles(html,pending) : html;
}
