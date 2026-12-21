export default function (ctx) {
  const heat = row => row.replies * 3 + row.likes;
  return ctx.queries.feed.sort((a, b) => b.pinned - a.pinned || heat(b) - heat(a)).map(row => row._id);
}
