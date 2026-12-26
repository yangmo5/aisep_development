// An offline relation hypothesis. Inputs are only the request and first draft.
// Each witness needs a local operator pair. No catalog, labels or case IDs.

const words = new Intl.Segmenter('zh', { granularity: 'word' });
const han = /\p{Script=Han}/u;
const glue = new Set('this that then them there some will must just only before after until other same also from when have with each should need can not for are and the from 可以 需要 一个 只有 只能 是否 如果 不能 不得 确实 进行 完成 显示 查看 使用 支持 同一 首次 工具 系统 登记 记录 选择 提交 变成 成为 状态 结果 动作 操作 取消 占用 释放 归还 借出 借用 领走 确认 启用 关闭 之后 以后 之前 其中 直接 任何 一次 不能'.split(' '));
const actionChars = new Set('登记记录选择提交变成成为状态结果动作操作取消占用释放归还借出借用领走确认启用关闭之后以后之前其中直接任何一次不能'.split(''));
const namedKey = /\b[a-z]{1,8}-\d{1,8}\b/giu;
const ideaHeading = /^#{1,6}\s*(?:可选|扩展|交互亮点|顺手|建议|optional|ideas|nice to have|interaction highlight)/iu;
const hypothetical = /^(?:(?:交互亮点|顺手(?:之处)?|建议|可选|可考虑)\s*[：:]?|(?:optional|suggestion|interaction highlight|nice to have)\b)/iu;
const omitted = /(?:不(?:要|需要|用|做|加|提(?:供|交)|支(?:持|供)|涉(?:及|供))|无须|无需|范围外|另行处理)|\b(?:out of scope|without|no need to|exclude|do not (?:add|implement|offer|track)|does not offer|not provide)\b/iu;
const passive = /(?:只|仅)(?:需|要)?(?:记录|列出|展示)(?![^。]*[只仅]限)|\b(?:logs? only|(?:only|just) (?:logs?|lists?|displays?|records?)|read-only log)\b/iu;
const viewFilter = /筛选|过滤|默认|初始|\b(?:filter\w*|by default|initially)\b/iu;
const accessLimit = /只(?:能|看|读)|仅(?:可|能|见)|自己|本人|(?:不(?:能|得)|禁止|无权)(?:查看|读|访问)|\b(?:own|only|never|can(?:not|'t)|must not)\b/iu;
const read = /看|读|访问|可见|\b(?:see(?:s|ing)?|read(?:s|ing)?|view(?:s|ing)?|access(?:es)?|visible)\b/iu;
const bindingHandoff = /(?:(?:没(?:有)?|未)(?:经|重新)?[^,。]{0,10}(?:确认|审批|点头)[^,。]{0,12}(?:不能|不得|不可)|(?:确认|审批|点头)[^,。]{0,12}(?:后才能|后方可|后才允许))|\b(?:(?:cannot|can't|must not|may only|can only)\b.{1,66}\b(?:until|before|after)\b.{0,35}\b(?:approv\w*|confirm\w*|signs? off)|(?:approv\w*|confirm\w*|signs? off)\b.{0,35}\b(?:required before|before .{1,30} can))\b/iu;
const slot = /空档|时段|预订|预约|\b(?:slots?|book(?:s|ing|ed)?|intervals?)\b/iu;
const clash = /撞|冲突|重叠|\b(?:clash\w*|conflict\w*|overlap\w*)\b/iu;
const sameTarget = /同一|同个|\b(?:the same|each)\b/iu;
const twin = /同名|一样|相同|\b(?:identical|same (?:label|name)|matching labels?)\b/iu;
const onlyOnce = /(?:只|最)多?能?[^,。]{0,12}一次|(?:不能|不得|拒绝)[^,。]{0,8}(?:重复|再[次做办])|\b(?:only once|at most once|no more than once|reject\w* .{0,28}(?:repeat|second))\b/iu;
const requestRetry = /重试|请求编号|\b(?:retry|retries|request ids?|idempotenc\w*)\b/iu;
const occupied = /占用|占着|占位|\b(?:holds?|holding|held|occup\w*)\b/iu;
const released = /(?:取消|归还).{0,26}(?:释放|别[^,。]{0,8}占|不再占|恢复|空闲|放回)|\b(?:cancel\w*|return\w*)\b.{0,48}\b(?:releas\w*|frees?|available again)\b/iu;
const noHoldEffect = /(?:不会|没有|不)(?:再)?(?:占位|释放)|(?:不会|没有)占用|\b(?:no|does not|doesn't|never) (?:hold\w*|releas\w*)\b/iu;
const holdRelease = span => !passive.test(span) && !noHoldEffect.test(span) && occupied.test(span) && released.test(span);
const borrow = /借(?:用|出)?|\b(?:borrow\w*|check(?:s|ed)? out)\b/iu;
const returnUnit = /归还|谁还|\breturns?\b/iu;
const owner = /谁借谁还|原借|本人|同一|\b(?:original|same|only)\b/iu;
const transit = /在途|交接中|\b(?:in transit|during (?:the )?handoff)\b/iu;
const twoSides = /(?:别让|不能让|不得让).{0,9}两[头端边方].{0,7}都|(?:两[端边方头]|双方|任一[方端]).{0,8}(?:都不能|均不得)|\b(?:neither (?:side|end)|(?:both sides|both ends) .{0,20}(?:cannot|must not))\b/iu;
const shortage = /够不够|不足|未达|缺口|\b(?:enough|shortfall|insufficient)\b/iu;
const remaining = /余量|剩余|可用量|限额|\b(?:remaining|capacity|available amount|limit)\b/iu;
const crosses = /超过|超出|大于|少于|多于|\b(?:exceeds?|more than|less than|above|below)\b/iu;
const terminal = /(?:到|达)\s*([\d零一二三四五六七八九十]+)[^,。]{0,15}(?:赢|获胜|结束)|\b(?:reaches?|hits?)\s+(\d+)\b.{0,40}\b(?:wins?|ends?|stops?)\b/iu;

const rules = [
  ['scoped-read', ['visibility'], span => read.test(span) && accessLimit.test(span) && !viewFilter.test(span)],
  ['gated-handoff', ['visibility'], span => bindingHandoff.test(span)],
  ['clashing-slots', ['resource-conflict'], span => slot.test(span) && clash.test(span)],
  ['distinct-unit-repeat', ['resource-conflict', 'completion'], span =>
    !passive.test(span) && !requestRetry.test(span) && sameTarget.test(span) && onlyOnce.test(span) && twin.test(span)],
  ['hold-and-release', ['resource-conflict', 'correction'], holdRelease],
  ['same-holder-return', ['resource-conflict'], span => !passive.test(span) && borrow.test(span) && returnUnit.test(span) && owner.test(span)],
  ['two-sided-unavailability', ['resource-conflict'], span => transit.test(span) && twoSides.test(span)],
  ['bounded-quantity', ['quantities'], span => remaining.test(span) && crosses.test(span)],
  ['shortage-with-hold', ['quantities'], span => shortage.test(span) && holdRelease(span)],
  ['terminal-value', ['completion'], span => terminal.test(span)],
];

function spans(text) {
  const result = new Set();
  let optionalSection = false;
  for (const line of text.split(/\r?\n/u)) {
    if (/^#{1,6}\s/u.test(line)) {
      optionalSection = ideaHeading.test(line);
      continue;
    }
    if (optionalSection || /^\s*(?:[-*+]\s+)?[@＠?？]\s/u.test(line)) continue;
    const prose = line.normalize('NFKC').replaceAll(/[*`_]/gu, '').trim().toLowerCase();
    if (!prose || hypothetical.test(prose)) continue;
    for (const sentence of prose.split(/[。!?;；！？]|\.(?=\s|$)/u)) {
      const parts = sentence.split(/,|，|但是|\bbut\b/iu).map(s => s.trim());
      for (const [index, part] of parts.entries()) {
        if (!part || omitted.test(part)) continue;
        result.add(part);
        const before = parts[index - 1];
        if (before && !omitted.test(before)) result.add(`${before}, ${part}`);
      }
    }
  }
  return [...result].filter(s => s.length <= 240);
}

function anchors(span) {
  const keys = [...span.matchAll(namedKey)].map(m => m[0]);
  const tokens = [...words.segment(span)].filter(({ segment, isWordLike }) =>
    isWordLike && (han.test(segment) ? segment.length >= 2 : segment.length >= 3) && /\p{L}/u.test(segment))
    .map(({ segment }) => segment.replace(/^([a-z]{3,}[^siu])s$/u, '$1')).filter(term => !glue.has(term));
  const bigrams = [...span.matchAll(/[\p{Script=Han}]{2,}/gu)].flatMap(match => {
    const run = match[0];
    return Array.from({ length: run.length - 1 }, (_, index) => run.slice(index, index + 2));
  }).filter(term => !glue.has(term) && ![...term].some(char => actionChars.has(char)));
  return new Set([...keys, ...tokens, ...bigrams]);
}

function terminalValue(span) {
  const match = terminal.exec(span);
  if (!match) return;
  const token = match[1] ?? match[2];
  if (/^\d+$/u.test(token)) return Number(token);
  if (token.length === 1) return '零一二三四五六七八九十'.indexOf(token);
}

function witnessesFor(kind, clauses, test) {
  const result = clauses.filter(test);
  if (!['hold-and-release', 'shortage-with-hold'].includes(kind)) return result;
  for (let i = 0; i < clauses.length - 1; i++) {
    const pair = `${clauses[i]}, ${clauses[i + 1]}`;
    if (test(pair)) result.push(pair);
  }
  return [...new Set(result)];
}

function connection(left, right, relation) {
  const shared = [...left.anchors].filter(a => right.anchors.has(a));
  if (han.test(left.span) !== han.test(right.span)) {
    // Word identity is unavailable across scripts. Require the same explicit
    // named key for these experimental cross-script additions.
    return shared.filter(key => /^[a-z]{1,8}-\d{1,8}$/u.test(key));
  }
  if (relation === 'terminal-value') {
    const value = terminalValue(left.span);
    // Two different explicit boundaries cannot corroborate each other.
    if (value === undefined || value !== terminalValue(right.span)) return [];
    return [`boundary=${value}`, ...shared];
  }
  return shared;
}

export function readRelations(text) {
  const clauses = spans(text);
  return new Map(rules.map(([kind, checks, test]) => [kind, { checks,
    witnesses: witnessesFor(kind, clauses, test).map(span => ({ span, anchors: anchors(span) })) }]));
}

export function corroborate(source, draft) {
  const result = [];
  for (const [relation, { checks, witnesses }] of source) {
    const draftWitnesses = draft.get(relation).witnesses;
    let best;
    for (const left of witnesses) for (const right of draftWitnesses) {
      const shared = connection(left, right, relation);
      if (shared.length && (!best || shared.length > best.anchors.length)) {
        best = { relation, checks, anchors: shared, source: left.span, draft: right.span };
      }
    }
    if (best) result.push(best);
  }
  return result;
}
