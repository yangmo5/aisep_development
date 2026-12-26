export default function(ctx) {
  const q = ctx.queries;
  let rows = [];
  if (typeof q === "function") {
    rows = q("myCounter") || [];
  } else if (q && typeof q.myCounter === "function") {
    rows = q.myCounter() || [];
  }
  const row = rows[0];
  if (row) {
    return { op: "update", entity: "counter", id: row._id, set: { left: row.left + 1 } };
  }
  return { op: "insert", entity: "counter", set: { left: 1, right: 0 } };
}