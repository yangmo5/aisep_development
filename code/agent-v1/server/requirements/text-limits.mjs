// Only unconditional, direct input bounds may be used for hints and HTTP
// preflight. The full action guard is still executed against the current world.
export function directTextLimits(action) {
  const ids = new Set((action?.inputFields ?? []).filter(field => field.valueType?.kind === 'text' && !field.nullable).map(field => field.id));
  const limits = new Map();
  function add(arg, operator, value) {
    if (arg?.op !== 'field' || !ids.has(arg.id)) return;
    const next = limits.get(arg.id) ?? {};
    if (['gte','gt','eq'].includes(operator)) next.min = Math.max(next.min ?? 0, value + Number(operator === 'gt'));
    if (['lte','lt','eq'].includes(operator)) next.max = Math.min(next.max ?? Infinity, value - Number(operator === 'lt'));
    if (next.min !== undefined || next.max !== undefined) limits.set(arg.id, next);
  }
  function visit(node) {
    if (node?.op === 'all') return node.args.forEach(visit);
    if (node?.op === 'nonBlank') return add(node.arg,'gte',1);
    if (node?.op !== 'compare') return;
    const reversed = node.right?.op === 'textLength';
    const [measure, literal] = reversed ? [node.right,node.left] : [node.left,node.right];
    if (measure?.op !== 'textLength' || literal?.op !== 'literal' || literal.valueType?.kind !== 'integer'
      || literal.valueType.unit !== '1' || !Number.isSafeInteger(literal.value)) return;
    const operator = reversed ? {lt:'gt',lte:'gte',gt:'lt',gte:'lte',eq:'eq'}[node.operator] : node.operator;
    add(measure.arg, operator, literal.value);
  }
  visit(action?.guard);
  return Object.fromEntries(limits);
}
