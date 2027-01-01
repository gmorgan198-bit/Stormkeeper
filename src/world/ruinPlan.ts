import { HEART, RING, STORM, terrainHeight } from './layout';

export type Shape = 'drum' | 'block' | 'cap' | 'lintel';
/** Full sizes: x width, y height, z depth. */
export const SIZE: Record<Shape, readonly [number, number, number]> = {
  drum: [1.36, 1.25, 1.36], block: [1.62, 0.95, 0.95], cap: [1.8, 0.45, 1.8], lintel: [5.4, 0.72, 1.15],
};

export interface Placed { shape: Shape; x: number; y: number; z: number; yaw: number; supports: number[]; grounded: boolean }

/** Decides which blocks rest on which, from geometry alone. */
export function linkSupports(blocks: Placed[]) {
  blocks.forEach((b, i) => {
    b.supports = [];
    if (b.grounded) return;
    const bottom = b.y - SIZE[b.shape][1] / 2, hx = SIZE[b.shape][0] / 2, hz = SIZE[b.shape][2] / 2;
    const c = Math.cos(b.yaw), s = Math.sin(b.yaw);
    blocks.forEach((a, j) => {
      if (i === j || Math.abs(a.y + SIZE[a.shape][1] / 2 - bottom) > 0.12) return;
      // The lower block's centre, in the upper block's frame.
      const dx = a.x - b.x, dz = a.z - b.z, lx = Math.abs(c * dx - s * dz), lz = Math.abs(s * dx + c * dz);
      const reach = Math.min(SIZE[a.shape][0], SIZE[a.shape][2]) * 0.55;
      if (lx < hx + reach * 0.6 && lz < hz + reach * 0.6) b.supports.push(j);
    });
  });
  return blocks;
}

/**
 * Blocks that must fall once some are gone. A block holds while more than half of its supports stand, so
 * walls bridge a small gap but a lintel drops as soon as it loses either column.
 */
export function unsupported(blocks: Placed[], gone: (i: number) => boolean): number[] {
  const falling = new Set<number>();
  for (let changed = true; changed;) {
    changed = false;
    blocks.forEach((b, i) => {
      if (b.grounded || gone(i) || falling.has(i)) return;
      const up = b.supports.filter((j) => !gone(j) && !falling.has(j)).length;
      if (up * 2 <= b.supports.length) { falling.add(i); changed = true; }
    });
  }
  return [...falling];
}

export function ruinPlan(): Placed[] {
  const out: Placed[] = [];
  const put = (shape: Shape, x: number, y: number, z: number, yaw: number, grounded = false) => {
    out.push({ shape, x, y: y + SIZE[shape][1] / 2, z, yaw, supports: [], grounded });
    return y + SIZE[shape][1];
  };
  const column = (x: number, z: number, drums: number, cap: boolean, yaw: number) => {
    let y = put('cap', x, terrainHeight(x, z) - 0.12, z, yaw, true);
    for (let i = 0; i < drums; i++) y = put('drum', x, y, z, yaw + i * 0.4);
    return cap ? put('cap', x, y, z, yaw) : y;
  };
  const beam = (a: readonly [number, number], b: readonly [number, number], y: number) =>
    put('lintel', (a[0] + b[0]) / 2, y, (a[1] + b[1]) / 2, -Math.atan2(b[1] - a[1], b[0] - a[0]));

  /** Columns in linked pairs around a centre, close enough for one lintel each, with any left over standing broken. */
  const henge = (cx: number, cz: number, R: number, slots: number, turn: number, linked: number[], stumps: [number, number][]) => {
    const spot = (i: number) => { const a = (i / slots) * Math.PI * 2 + turn; return [cx + Math.cos(a) * R, cz + Math.sin(a) * R] as const; };
    for (const i of linked) {
      const a = spot(i), b = spot(i + 1), mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2, k = 2.05 / Math.hypot(a[0] - mx, a[1] - mz);
      const pair = [a, b].map(([x, z]) => [mx + (x - mx) * k, mz + (z - mz) * k] as const), yaw = -Math.atan2(b[1] - a[1], b[0] - a[0]);
      let top = terrainHeight(cx, cz);
      const level = top;
      for (const [x, z] of pair) {
        let y = put('cap', x, level - 0.12, z, yaw, true);
        for (let d = 0; d < 3; d++) y = put('drum', x, y, z, yaw + d * 0.4);
        top = put('cap', x, y, z, yaw);
      }
      beam(pair[0]!, pair[1]!, top);
    }
    for (const [i, drums] of stumps) { const [x, z] = spot(i); column(x, z, drums, false, i); }
  };
  // Stormwatch: a ring of columns around a sealed cell.
  henge(STORM.x, STORM.z, 9.2, 8, Math.PI / 8, [0, 2, 4], [[6, 2], [7, 1]]);
  henge(RING.x, RING.z, 8.6, 12, 0.35, [1, 4, 6, 9], [[0, 2], [3, 1], [8, 3], [11, 1]]);
  const per = 13, cell = (per * 1.62) / (Math.PI * 2) + 0.12, floor = terrainHeight(STORM.x, STORM.z) - 0.1;
  for (let c = 0; c < 4; c++) for (let i = 0; i < per; i++) {
    const a = ((i + (c % 2) / 2) / per) * Math.PI * 2;
    put('block', STORM.x + Math.cos(a) * cell, floor + c * SIZE.block[1], STORM.z + Math.sin(a) * cell, -a - Math.PI / 2, c === 0);
  }

  // Haven: weathered columns and an arch behind the Heartstone.
  for (const [a, drums, cap] of [[0.35, 3, true], [2.8, 2, false], [3.5, 3, true], [5.9, 1, false]] as const) {
    column(HEART.x + Math.cos(a) * 9.4, HEART.z + Math.sin(a) * 9.4, drums, cap, a);
  }
  const l = [HEART.x - 2.05, HEART.z - 9.2] as const, r = [HEART.x + 2.05, HEART.z - 9.2] as const;
  const top = column(l[0], l[1], 3, true, 0);
  column(r[0], r[1], 3, true, 0);
  beam(l, r, top);
  return linkSupports(out);
}
