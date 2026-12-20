// Heuristic signals from the original text and compiled operations can
// detect some omissions, not prove the business outcome. Forward bounded,
// unverified fragments alongside the verbatim request when handing off.

import {calendarBounds} from '../requirements/space/hci/calendar-gates.mjs';
import {gapMinutes} from './allocation-draft.mjs';

const CALC_SURFACES = new Set(['worksheet', 'scale', 'apportion', 'occupancy', 'serviceOrders', 'fulfillment', 'sharing']);
const ORDER_SURFACES = new Set(['sequenceFlow', 'flow', 'serviceOrders']);
const NEGATION = /(?:不需要|无需|不用|不必|不做|不涉及|不含|不计算|不计费|不要|没有|无|without|no need (?:to|for)|do not (?:need|use|bill|charge))/iu;

function positiveClauses(text) {
  return String(text ?? '')
    .normalize('NFKC')
    .split(/[。；;\n！？!?\u2014]+/u)
    .map(c => c.trim())
    .filter(Boolean);
}

function hasPositive(clauses, re) {
  return clauses.some(clause => {
    const match = clause.search(re);
    if (match < 0) return false;
    const prefix = clause.slice(Math.max(0, match - 12), match);
    return !NEGATION.test(prefix);
  });
}

function hasFullTextPositive(text, re) {
  const m = String(text ?? '').normalize('NFKC').search(re);
  if (m < 0) return false;
  const prefix = String(text ?? '').slice(Math.max(0, m - 12), m);
  return !NEGATION.test(prefix);
}

function walkAst(node, fn) {
  if (!node || typeof node !== 'object') return false;
  if (fn(node)) return true;
  if (Array.isArray(node)) return node.some(item => walkAst(item, fn));
  return Object.values(node).some(val => walkAst(val, fn));
}

function hasNonTrivialArithmetic(model, requiresScale) {
  const actions = model?.actions ?? [];
  for (const action of actions) {
    for (const effect of action.effects ?? []) {
      const found = walkAst(effect.value, node => {
        if (node.op !== 'arithmetic') return false;
        if (['multiply', 'divFloor', 'divCeil', 'mod'].includes(node.operator)) return true;
        // A buffer or timestamp offset alone cannot apply a quantity rate or round units.
        if (requiresScale) return false;
        if (['min', 'max'].includes(node.operator)) return true;
        // Ignore trivial +1 / -1 counters (e.g. lastId + 1, reopen count + 1)
        const leftIsOne = node.left?.op === 'literal' && node.left.value === 1;
        const rightIsOne = node.right?.op === 'literal' && node.right.value === 1;
        return !leftIsOne && !rightIsOne;
      });
      if (found) return true;
    }
  }
  return false;
}

function hasIntervalConflictGuard(model) {
  const checks = [
    ...(model?.actions ?? []).map(a => a.guard),
    ...(model?.constraints ?? []).map(c => c.condition),
  ];
  return checks.some(root => walkAst(root, node =>
    (node.op === 'some' || node.op === 'every') &&
    walkAst(node.predicate, inner => inner.op === 'compare' && ['lt', 'lte', 'gt', 'gte'].includes(inner.operator))
  ));
}

function hasKeyedUpdateAction(model, {ignoreReleaseOnly = false} = {}) {
  for (const action of model?.actions ?? []) {
    if (ignoreReleaseOnly && action.id === 'action.allocation.release') continue;
    for (const effect of action.effects ?? []) {
      const v = effect.value;
      if (v?.op === 'map' && walkAst(v.value, n => n.op === 'if' && (n.then?.op === 'record' || n.else?.op === 'record'))) {
        if (!ignoreReleaseOnly) return true;
        // Verify the update writes something beyond solely cancelled:true
        const writesNonCancel = walkAst(v.value, n => {
          if (n.op !== 'record' || !n.fields) return false;
          const entries = Object.entries(n.fields);
          return entries.some(([k, expr]) => k !== 'cancelled' && !(expr?.op === 'get' && expr.fieldId === k));
        });
        if (writesNonCancel) return true;
      }
    }
  }
  return false;
}

function countMapBranches(node) {
  if (!node || typeof node !== 'object') return 0;
  if (node.op === 'if') {
    const thenCount = node.then?.op === 'record' ? 1 : countMapBranches(node.then);
    const elseCount = node.else?.op === 'record' ? 1 : countMapBranches(node.else);
    return thenCount + elseCount;
  }
  return 0;
}

function hasConstrainedExchange(model) {
  // Target existence/uniqueness checks only read a primary key. They are
  // injected by the compiler and are not cross-record business conditions.
  const comparesRows = root => walkAst(root, n => ['filter', 'some', 'every'].includes(n.op) &&
    walkAst(n.predicate, part => part.op === 'get' && part.fieldId !== 'id' &&
      part.record?.op === 'variable' && part.record.name === n.as));
  return (model?.actions ?? []).some(action => (action.effects ?? []).some(effect => {
    if (effect.value?.op !== 'map' || countMapBranches(effect.value.value) < 2) return false;
    const refersToSource = node => node.op === 'field' && node.id === effect.fieldId;
    return comparesRows(action.guard) || (model.constraints ?? []).some(c =>
      walkAst(c.condition, refersToSource) && comparesRows(c.condition));
  }));
}

function hasGuardedTransition(model) {
  return (model?.actions ?? []).some(action => {
    const guardReads = new Set();
    walkAst(action.guard, n => {
      if (n.op === 'compare' && n.operator === 'eq') {
        if (n.left?.op === 'get' && n.left.fieldId) guardReads.add(n.left.fieldId);
        if (n.right?.op === 'get' && n.right.fieldId) guardReads.add(n.right.fieldId);
      }
      return false;
    });
    if (!guardReads.size) return false;
    return (action.effects ?? []).some(effect =>
      effect.value?.op === 'map' && walkAst(effect.value.value, n =>
        n.op === 'record' && n.fields && Object.entries(n.fields).some(([k, expr]) =>
          guardReads.has(k) && !(expr?.op === 'get' && expr.fieldId === k)
        )
      )
    );
  });
}

function hasCollectionCalculation(space) {
  if (space?.id !== 'space.llm.collection') return false;
  return (space.base?.model?.actions ?? []).some(a =>
    (a.effects ?? []).some(e => walkAst(e.value, n => n.op === 'arithmetic' && n.operator !== 'add' || (n.op === 'arithmetic' && !(n.right?.op === 'literal' && n.right.value === 1))))
  );
}

const DECLARATION_KEYS = ['allocation', 'tool', 'rules', 'workspace', 'collection', 'flow', 'sharedSummary'];

export function hasIncompatibleDeclarations(decoded) {
  if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) return false;
  const present = DECLARATION_KEYS.filter(k => Object.hasOwn(decoded, k));
  if (present.length <= 1) return false;
  // collection + effects/interaction is a single declaration wrapper handled elsewhere
  return true;
}

export function extractShortcutFragments(decoded) {
  if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) return null;
  const out = {};
  const clip = (val, maxChars = 1600) => {
    try {
      const json = JSON.stringify(val);
      return json.length <= maxChars ? JSON.parse(json) : {truncated: true, keys: Object.keys(val ?? {}).slice(0, 12)};
    } catch { return null; }
  };
  if (decoded.allocation && typeof decoded.allocation === 'object') out.allocation = clip(decoded.allocation);
  if (decoded.tool && typeof decoded.tool === 'object') {
    const t = decoded.tool;
    out.tool = clip({
      kind: t.kind, title: t.title,
      ...(Array.isArray(t.inputs) ? {inputs: t.inputs} : {}),
      ...(Array.isArray(t.outputs) ? {outputs: t.outputs} : {}),
      ...(Array.isArray(t.states) ? {states: t.states} : {}),
      ...(t.reopen !== undefined ? {reopen: t.reopen} : {}),
      ...(t.hold !== undefined ? {hold: t.hold} : {}),
    });
  }
  if (decoded.rules && typeof decoded.rules === 'object') {
    const compact = clip(decoded.rules, 9000);
    out.rules = !compact?.truncated ? compact : clip({
      title: decoded.rules.title,
      tables: Array.isArray(decoded.rules.tables) ? decoded.rules.tables.map(t => ({key: t?.key, label: t?.label})) : [],
      actions: Array.isArray(decoded.rules.actions) ? decoded.rules.actions.map(a => ({key: a?.key, label: a?.label})) : [],
      invariants: Array.isArray(decoded.rules.invariants) ? decoded.rules.invariants.map(i => ({key: i?.key, label: i?.label})) : [],
    });
  }
  if (decoded.workspace && typeof decoded.workspace === 'object') {
    out.workspace = clip({title: decoded.workspace.title, roles: decoded.workspace.roles, records: Array.isArray(decoded.workspace.records) ? decoded.workspace.records.map(r => r?.name) : []});
  }
  if (decoded.collection && typeof decoded.collection === 'object') {
    out.collection = clip({title: decoded.collection.title, record: decoded.collection.record, fields: Array.isArray(decoded.collection.fields) ? decoded.collection.fields.map(f => f?.label) : []});
  }
  return Object.keys(out).length ? {unverified: true, ...out} : null;
}

export function auditCoverage(text, space, decoded = null) {
  const missing = [];
  const checked = [];
  if (hasIncompatibleDeclarations(decoded)) {
    missing.push({
      kind: 'linked-operations',
      detail: 'Multiple disconnected declarations were proposed without a shared record or linked action.',
    });
    return {ok: false, missing, checked: ['linked-declarations'], independentVerification: false};
  }

  const clauses = positiveClauses(text);
  const model = space?.base?.model ?? {};
  const surface = space?.presentation?.surface ?? null;

  // Only a waiting period is evidence here, not an independent date field,
  // approval threshold, expiry window or a user-entered pair of dates.
  const policy = String(text).normalize('NFKC');
  const waiting = /(?:没到期|未到期|不到期)[，,\s]*(?:别让|不许|不允许|不能|禁止|不得)|(?:第|满)\s*\d+\s*天(?:当天)?(?:才可|才能|方可)|\b(?:cannot|must not)\b[^.;\n]{0,30}\buntil\s+\d+\s+days?\b/iu.test(policy);
  const inclusive = /(?:当天|当日|首日)(?:算|计为?|为|是)?第?\s*(?:1|一)\s*天|\b(?:as|is) day (?:one|1)\b/iu.test(policy);
  const bounds = [...policy.matchAll(/(?:第|满)\s*(\d+)\s*天(?:当天)?(?:才可|才能|方可|就可以|可|即)/gu)].map(m=>Number(m[1]));
  if (space?.id==='space.llm.rules' && (waiting || inclusive && bounds.length) &&
      /日期|当天|当日|日历|\bdate\b|\btoday\b/iu.test(policy) &&
      !/(?:手动|自己|自行).{0,6}(?:输入|填|录).{0,6}天数|manually enter.{0,8}days/iu.test(policy)) {
    checked.push('calendar-gate');
    const gates=calendarBounds(model);
    const covered=gates.length && (!inclusive || bounds.every(n=>gates.some(g=>g.offset===n-1)));
    if (!covered) missing.push({kind:'calendar-gate',detail:'No matching lower date bound on the updated record from the service date.'});
  }

  // 1. Computation / rate / rounding / formula
  const needsComputation = hasPositive(
    clauses,
    /(?:每[^，,。；;\n]{1,10}\d+\s*(?:元|块|角|美元|%|％|分(?![钟秒]))|不足[^，,。；;\n]{1,10}(?:按|算)|向上取整|向下取整|四舍五入|进位|按[^，,。；;\n]{1,18}(?:计费|收费|结账|结算|折算|换算)|乘以|除以|打[\d一二三四五六七八九]折|\bround(?:ing)?\s+(?:up|down)\b|\bper\s+[a-z0-9 ]{1,16}\s*\$?\d|\bcharged?\s+per\b)/iu
  );
  if (needsComputation) {
    checked.push('computation');
    const requiresScale = space?.id === 'space.llm.rules' && hasPositive(clauses,
      /不足[^，,。；;\n]{1,10}(?:按|算)|向上取整|向下取整|进位|四舍五入|乘以|除以|\bround(?:ing)?\s+(?:up|down)\b/iu);
    const covered =
      (surface && CALC_SURFACES.has(surface.kind)) ||
      (surface?.kind === 'register' && Boolean(surface.calculation || surface.share)) ||
      hasCollectionCalculation(space) ||
      hasNonTrivialArithmetic(model, requiresScale);
    if (!covered) {
      missing.push({
        kind: 'computation',
        detail: 'The request specifies a calculation, rate, or rounding rule not represented in any executable effect or calculator.',
      });
    }
  }

  // 2. Schedule conflict / overlap / turnaround gap
  const hasBooking = hasFullTextPositive(text, /(?:预约|预订|排期|约时间|约[^，,。；;\n]{0,6}时段|\b(?:book(?:ing|s)?|reserv(?:e|ation|ations)|schedul(?:e|ing))\b)/iu);
  const hasConflictOrGap = hasFullTextPositive(text, /(?:间隔|空出|留出|留(?:出|足|够)?\s*\d+\s*分钟|打扫|清扫|清场|缓冲|冲突|重叠|撞期|\b(?:gap|buffer|turnaround|overlap(?:ping)?|conflict)\b)/iu);
  if (hasBooking && hasConflictOrGap) {
    checked.push('schedule-conflict');
    const statedGap = gapMinutes(text);
    const intervalCovered = surface?.kind === 'interval' && (statedGap === undefined || statedGap === 0 || surface.gapMinutes === statedGap);
    const ruleCovered = hasIntervalConflictGuard(model);
    if (!intervalCovered && !ruleCovered) {
      missing.push({
        kind: 'schedule-conflict',
        detail: 'The request specifies time booking with overlap or turnaround-gap enforcement not bound in the executable guards.',
      });
    }
  }

  // 3. Linked lifecycle: initial booking/order + distinct follow-up settlement/checkout/pickup action
  const hasCreation = hasFullTextPositive(text, /(?:预约|预订|约时间|下单|接单|登记|预约单|\b(?:book(?:ing)?|reserv(?:e|ation)|order|intake)\b)/iu);
  const hasSettlement = hasFullTextPositive(text, /(?:结账|结算|离场|离开时|退房|归还|取走|取件|核销|\b(?:check[\s-]?out|settle(?:ment)?|pick[\s-]?up|redeem|return)\b)/iu);
  if (hasCreation && hasSettlement) {
    checked.push('lifecycle-action');
    const standaloneWorksheet = surface?.kind === 'worksheet';
    const hasLifecycleSurface = surface && ['occupancy', 'serviceOrders', 'fulfillment', 'stockFlow', 'partsLoan', 'handoff', 'custody', 'workOrder'].includes(surface.kind);
    const covered = !standaloneWorksheet && (hasLifecycleSurface || hasKeyedUpdateAction(model, {ignoreReleaseOnly: true}));
    if (!covered) {
      missing.push({
        kind: 'lifecycle-action',
        detail: 'The request requires linking an initial record to a follow-up settlement, checkout, pickup, or completion action on that same record.',
      });
    }
  }

  // 4. Ordered transitions
  const arrowMatches = String(text ?? '').match(/→|->/gu) ?? [];
  const hasOrderedStages = arrowMatches.length >= 2 || hasPositive(clauses, /(?:按(?:照)?(?:规定|指定|流程|步骤|阶段|状态)?顺序|不能跳步|不可跳步|不得跳步|禁止跳步|\bin order\b(?!\s+of\b)|\bcannot skip\b|\bno skipping\b)/iu);
  if (hasOrderedStages) {
    checked.push('ordered-transitions');
    const covered = (surface && ORDER_SURFACES.has(surface.kind)) || hasGuardedTransition(model);
    if (!covered) {
      missing.push({
        kind: 'ordered-transitions',
        detail: 'The request requires ordered stage transitions guarded against skipping steps.',
      });
    }
  }

  // 5. Multi-record atomic swap with cross-record constraints
  const hasSwap = hasFullTextPositive(text, /(?:调换|互换|交换|对调|\b(?:swap|exchange)\b)/iu);
  const hasCrossConstraint = hasFullTextPositive(text, /(?:每周|每星期|每月|连续|不超过|最多|至多|上限|\b(?:per week|weekly|consecutive|cannot exceed|at most)\b)/iu);
  if (hasSwap && hasCrossConstraint) {
    checked.push('multi-record-atomic');
    if (!hasConstrainedExchange(model)) {
      missing.push({
        kind: 'multi-record-atomic',
        detail: 'The request requires atomic multi-record exchange enforced by cross-record constraints.',
      });
    }
  }

  return {
    ok: missing.length === 0,
    missing,
    checked,
    independentVerification: false,
  };
}
