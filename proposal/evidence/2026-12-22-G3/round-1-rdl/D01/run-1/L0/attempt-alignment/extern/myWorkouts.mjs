export default function(ctx) {
  const rows = [];
  const add = (v) => {
    if (!v) return;
    if (Array.isArray(v)) {
      for (const x of v) add(x);
    } else if (typeof v === "object") {
      if (Object.prototype.hasOwnProperty.call(v, "_id")) {
        rows.push(v);
      } else {
        for (const k of Object.keys(v)) add(v[k]);
      }
    }
  };
  add(ctx.queries);
  const seen = {};
  const out = [];
  for (const r of rows) {
    const key = String(r._id);
    if (seen[key]) continue;
    seen[key] = true;
    if (r._createdBy === ctx.actor.id && r.status !== "revoked") out.push(r._id);
  }
  return out;
}