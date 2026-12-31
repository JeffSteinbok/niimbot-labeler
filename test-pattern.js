// @ts-check
// Integer rectangles only. The caller draws the one-dot outline with the
// same rounded geometry used by design borders and the on-screen guides.
/** @param {CanvasRenderingContext2D} ctx
 * @param {{x:number,y:number,w:number,h:number,r:number}} region
 * @param {number} mm Dots per millimetre */
export function drawMarks(ctx, { x, y, w, h, r }, mm) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = '#000';
  // Reflect each mark about the true midpoint, including half-dot centres.
  const cx = Math.floor((w - 1) / 2), cy = Math.floor((h - 1) / 2);
  const dx = w - 2 * cx, dy = h - 2 * cy;
  const arm = Math.min(mm, Math.floor(Math.min(w, h) / 4) - 1);
  ctx.fillRect(cx - arm, cy, dx + 2 * arm, dy);
  ctx.fillRect(cx, cy - arm, dx, dy + 2 * arm);

  // Ticks follow the curve on round stock as well as on straight edges.
  /** @param {number} length @param {number} span @param {(p:number, inset:number, depth:number)=>void} tick */
  function ticks(length, span, tick) {
    const mid = Math.floor((length - 1) / 2);
    // Leave the diagonal part of each curve clear so perpendicular ticks never meet.
    const corner = r - (r - 6) * Math.SQRT1_2;
    const reach = Math.floor((mid - Math.max(mm, corner)) / mm);
    for (let i = -reach; i <= reach; i++) {
      const depth = Math.min(i % 5 ? 4 : 6, Math.floor(span / 5));
      for (let p = mid + i * mm; p < length - mid + i * mm; p++) {
        const d = Math.max(0, r - p - .5, r - (length - p - .5));
        tick(p, Math.round(r - Math.sqrt(r * r - d * d)), depth);
      }
    }
  }
  ticks(w, h, (p, inset, depth) => {
    ctx.fillRect(p, inset, 1, depth);
    ctx.fillRect(p, h - inset - depth, 1, depth);
  });
  ticks(h, w, (p, inset, depth) => {
    ctx.fillRect(inset, p, depth, 1);
    ctx.fillRect(w - inset - depth, p, depth, 1);
  });

  // A small upward arrow left of centre stays clear of even the shortest crosshair.
  const ax = Math.floor(w * .3), ay = Math.max(Math.min(6, Math.floor(h / 5)) + 2, Math.floor(h * .22));
  const size = Math.min(5, Math.floor(h / 6));
  for (let i = 0; i <= size; i++) {
    ctx.fillRect(ax - i, ay + i, 1, 2);
    ctx.fillRect(ax + i, ay + i, 1, 2);
  }
  ctx.fillRect(ax, ay, 1, 2 * size + 1);
  ctx.restore();
}
