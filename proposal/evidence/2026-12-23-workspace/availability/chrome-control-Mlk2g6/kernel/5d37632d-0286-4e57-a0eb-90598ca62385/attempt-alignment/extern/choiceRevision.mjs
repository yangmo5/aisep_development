export default function ({ input, queries }) {
  const revision = { op: 'insert', entity: 'Entry', set: {
    poll: input.pollId, kind: 'ballot', label: null, selected: null, result: null,
  } };
  let values;
  try { values = JSON.parse(input.selected); }
  catch { return revision; }
  const options = queries.viewOptions;
  if (!Array.isArray(values) || !options) return revision;
  const allowed = new Set(options.map(option => option._id));
  const chosen = new Set(values);
  if (values.length !== chosen.size || values.some(id => !allowed.has(id))) return revision;

  const previous = queries.readMyChoices?.[0];
  if (!values.length && !previous) return revision;
  const old = new Set(previous ? JSON.parse(previous.selected) : []);
  const prior = JSON.parse(queries.readTotals[0]?.result ?? '{}').counts ?? {};
  const counts = Object.fromEntries(options.map(({ _id }) => [
    _id, (prior[_id] ?? 0) + Number(chosen.has(_id)) - Number(old.has(_id)),
  ]));
  let highest = 0;
  for (const votes of Object.values(counts)) highest = Math.max(highest, votes);
  const leading = highest ? options.filter(({ _id }) => counts[_id] === highest).map(({ _id }) => _id) : [];
  revision.set.selected = JSON.stringify([...chosen].sort((a, b) => a - b));
  revision.set.result = JSON.stringify({ counts, leading });
  return revision;
}