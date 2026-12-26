export default function(ctx){
  const w = ctx.input.widthCm;
  const h = ctx.input.heightCm;
  const n = ctx.input.frameCount;
  const totalCm = 2 * (w + h) * n;
  const totalMeters = (totalCm / 100).toFixed(2);
  return {
    op: "insert",
    entity: "calc",
    set: { widthCm: w, heightCm: h, frameCount: n, totalCm: totalCm, totalMeters: totalMeters }
  };
}
