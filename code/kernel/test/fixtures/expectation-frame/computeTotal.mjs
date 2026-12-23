export default function computeTotal(ctx) {
  const widthCm = ctx.input.widthCm;
  const heightCm = ctx.input.heightCm;
  const frameCount = ctx.input.frameCount;
  const totalCm = 2 * (widthCm + heightCm) * frameCount;
  const totalMeters = (totalCm / 100).toFixed(2);
  return {
    op: 'insert',
    entity: 'calc',
    set: { widthCm, heightCm, frameCount, totalCm, totalMeters },
  };
}
