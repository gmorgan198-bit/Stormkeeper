import { rng } from '../core/math';

export type P2 = [number, number];
export interface PlateShape { centre: P2; /** Outline around the centre, counter-clockwise. */ outline: P2[]; /** 0 at the caster's edge, 1 at the far side. */ reach: number }

const clip = (poly: P2[], nx: number, nz: number, d: number): P2[] => {
  const out: P2[] = [];
  poly.forEach((a, i) => {
    const b = poly[(i + 1) % poly.length]!, da = a[0] * nx + a[1] * nz - d, db = b[0] * nx + b[1] * nz - d;
    if (da <= 0) out.push(a);
    if ((da < 0 && db > 0) || (da > 0 && db < 0)) { const t = da / (da - db); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
  });
  return out;
};

/** Splits a rough-edged sheet into interlocking plates. The caster stands at (0, -radius). */
export function sheetLayout(radius: number, count: number, seed: number): PlateShape[] {
  const r = rng(seed);
  let points: P2[] = Array.from({ length: count }, () => { const a = r() * 6.283, d = Math.sqrt(r()) * radius * 0.95; return [Math.cos(a) * d, Math.sin(a) * d]; });
  const rim: P2[] = Array.from({ length: 26 }, (_, i) => { const a = (i / 26) * Math.PI * 2, d = radius * (0.84 + r() * 0.2); return [Math.cos(a) * d, Math.sin(a) * d]; });
  // Clipping needs a convex start, so the ragged rim is trimmed from each cell afterwards.
  const disc: P2[] = Array.from({ length: 20 }, (_, i) => { const a = (i / 20) * Math.PI * 2; return [Math.cos(a) * radius, Math.sin(a) * radius]; });
  const cells = () => points.map((p, i) => {
    let poly = disc;
    points.forEach((q, j) => {
      if (i === j) return;
      const nx = q[0] - p[0], nz = q[1] - p[1], n = Math.hypot(nx, nz) || 1e-6;
      poly = clip(poly, nx / n, nz / n, (p[0] + q[0]) / 2 * (nx / n) + (p[1] + q[1]) / 2 * (nz / n));
    });
    return poly;
  });
  const middle = (poly: P2[]): P2 => [poly.reduce((s, p) => s + p[0], 0) / poly.length, poly.reduce((s, p) => s + p[1], 0) / poly.length];
  // One pass evens out the sizes without making them regular.
  points = cells().map(middle);
  const limit = (x: number, z: number) => {
    const a = ((Math.atan2(z, x) / (Math.PI * 2)) * 26 + 26) % 26, i = Math.floor(a), f = a - i;
    return Math.hypot(...rim[i]!) * (1 - f) + Math.hypot(...rim[(i + 1) % 26]!) * f;
  };
  return cells().filter((c) => c.length > 2).map((poly) => {
    const shaped = poly.map(([x, z]): P2 => { const d = Math.hypot(x, z), m = limit(x, z), k = d > m ? m / d : 1; return [x * k, z * k]; });
    const centre = middle(shaped);
    return { centre, outline: shaped.map(([x, z]): P2 => [x - centre[0], z - centre[1]]), reach: Math.hypot(centre[0], centre[1] + radius) / (radius * 2) };
  });
}
