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
    return { op: "update", entity: "counter", id: row._id, set: { right: row.right + 1 } };
  }
  return { op: "insert", entity: "counter", set: { left: 0, right: 1 } };
}