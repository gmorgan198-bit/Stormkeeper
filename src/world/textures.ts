import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RGBAFormat, RepeatWrapping, SRGBColorSpace } from 'three';
import { fbm, noise2, rng } from '../core/math';

function bake(size: number, fill: (u: number, v: number, out: number[]) => void, srgb = false) {
  const data = new Uint8Array(size * size * 4);
  const px = [0, 0, 0, 1];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    fill(x / size, y / size, px);
    for (let c = 0; c < 4; c++) data[(y * size + x) * 4 + c] = Math.max(0, Math.min(255, px[c]! * 255));
  }
  const t = new DataTexture(data, size, size, RGBAFormat);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.magFilter = LinearFilter; t.minFilter = LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  if (srgb) t.colorSpace = SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

/** Water detail: rg is the ripple slope, b is lacy foam, a is soft noise. */
export function waterDetail(size = 256) {
  const cells = 9, r = rng(77);
  const pts = Array.from({ length: cells * cells }, () => [r(), r()] as const);
  const height = (u: number, v: number) => {
    const a = fbm(u * 8, v * 8, 4, 8), b = fbm(u * 5 + 3, v * 5 + 7, 3, 5);
    return (1 - Math.abs(a * 2 - 1)) * 0.65 + (1 - Math.abs(b * 2 - 1)) * 0.35;
  };
  const e = 1 / size;
  return bake(size, (u, v, o) => {
    const h = height(u, v);
    o[0] = 0.5 + (height((u + e) % 1, v) - h) * 7;
    o[1] = 0.5 + (height(u, (v + e) % 1) - h) * 7;
    // Distance between the two nearest cells gives the edges of a foam lattice.
    let f1 = 9, f2 = 9;
    const wu = u * cells + (noise2(u * 16, v * 16, 16) - 0.5) * 0.7, wv = v * cells + (noise2(u * 16 + 5, v * 16, 16) - 0.5) * 0.7;
    const cx = Math.floor(wu), cy = Math.floor(wv);
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const gx = (((cx + i) % cells) + cells) % cells, gy = (((cy + j) % cells) + cells) % cells;
      const p = pts[gy * cells + gx]!;
      const d = Math.hypot(cx + i + p[0] - wu, cy + j + p[1] - wv);
      if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) f2 = d;
    }
    o[2] = Math.pow(Math.max(0, 1 - (f2 - f1) * 2.1), 1.6);
    o[3] = fbm(u * 6, v * 6, 4, 6);
  });
}

/** Neutral grain that breaks up vertex colours on land and stone. */
export function groundGrain(size = 256) {
  return bake(size, (u, v, o) => {
    const n = fbm(u * 10, v * 10, 5, 10), f = fbm(u * 48, v * 48, 2, 48);
    o[0] = o[1] = o[2] = 0.74 + 0.3 * n + (f - 0.5) * 0.22;
    o[3] = 1;
  }, true);
}
