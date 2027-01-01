import { clamp, fbm, lerp, smoothstep } from '../core/math';

export interface Isle { name: string; x: number; z: number; r: number }

export const MAIN: Isle = { name: 'Haven', x: 0, z: 0, r: 84 };
export const TIDE: Isle = { name: 'Tide Rest', x: 130, z: -58, r: 17 };
export const STORM: Isle = { name: 'Stormwatch', x: -120, z: 76, r: 23 };
export const CINDER: Isle = { name: 'Cinder Isle', x: -118, z: -88, r: 38 };
export const ISLES: Isle[] = [MAIN, TIDE, STORM, CINDER];

/** From the middle of Cinder Isle to the main island: the side with the beach and the gate. */
export const TOWARDS = { x: 0.8, z: 0.6 };
const outward = (turn: number, d: number) => { const c = Math.cos(turn), s = Math.sin(turn); return { x: CINDER.x + (TOWARDS.x * c - TOWARDS.z * s) * d, z: CINDER.z + (TOWARDS.z * c + TOWARDS.x * s) * d }; };
/** The crater: an arena, a moat of lava, and a wall with one gate. */
export const KILN = { x: CINDER.x, z: CINDER.z, y: 7, r: 11, moat: 15.6, rim: 19 };
export const GATE = outward(0, 18.6);
export const CINDER_BEACH = outward(0, 30);
/** Each wakes to one element. */
export const ALTARS = [{ id: 'altar-ember', kind: 'ember', ...outward(1.35, 28.5) }, { id: 'altar-star', kind: 'star', ...outward(Math.PI, 28.5) }, { id: 'altar-tide', kind: 'surge', ...outward(-1.35, 28.5) }] as const;
const POOL_R = 6.4, ALTAR_R = 1.9;
/** Every body of lava, and the height of its surface. */
export const LAVA = [...ALTARS.map((a) => ({ x: a.x, z: a.z, r: POOL_R + 0.5, inner: 1.2, y: 2.3 })), { x: KILN.x, z: KILN.z, r: KILN.moat + 1, inner: KILN.r - 0.8, y: 6.45 }];

export const HEART = { x: 0, z: 30 };
export const SUMMIT = { x: -16, z: -36, y: 30 };
export const RING = { x: -50, z: 14 };
export const HOLLOW = { x: -34, z: 50 };
export const POOL = { x: 30, z: -30, r: 8.5 };
/** The shelf that the waterfall drops from. */
export const LEDGE = { x: 12, z: -37, y: 15 };
/** Which way the water falls, and the hollow in the rock behind it. */
export const FALL = { x: 0.932, z: 0.362 };
export const NICHE = { x: LEDGE.x + FALL.x * 10.4, z: LEDGE.z + FALL.z * 10.4 };
export const PINES = { x: 27, z: -61 };
export const HEAD = { x: 57, z: 37, y: 13 };
export const COVE = { x: -64, z: -25 };
export const BRIDGE = { x: 50, z0: -4, z1: 21, y: 4.6 };
export const TIDE_BEACON = { x: 110, z: -38 };
export const STORM_BEACON = { x: STORM.x, z: STORM.z };
export const SPAWN = { x: 4, z: 64 };
export const SEA_FLOOR = -14;
export const WORLD_RADIUS = 210;

/** Somewhere worth walking to. r: how near counts as having found it. */
export interface Place { id: string; name: string; x: number; z: number; r: number; note: string }
export const PLACES: Place[] = [
  { id: 'court', name: 'Heartstone Court', ...HEART, r: 13, note: 'The stone mends whoever rests beside it.' },
  { id: 'ring', name: 'The Old Ring', ...RING, r: 15, note: 'Older than the storms, and waiting for one.' },
  { id: 'hollow', name: 'Ember Hollow', ...HOLLOW, r: 17, note: 'Something large sleeps in the bowl.' },
  { id: 'sky', name: 'Skyreach', x: SUMMIT.x, z: SUMMIT.z, r: 14, note: 'The whole sea turns beneath you.' },
  { id: 'falls', name: 'Mirror Falls', x: POOL.x, z: POOL.z, r: 20, note: 'The water hides what stands behind it.' },
  { id: 'pines', name: 'Whisper Pines', ...PINES, r: 15, note: 'The trees lean together and listen.' },
  { id: 'bridge', name: 'Gull Bridge', x: BRIDGE.x, z: 8.5, r: 13, note: 'Mind the gap, or dive through it.' },
  { id: 'head', name: 'Lantern Head', x: HEAD.x, z: HEAD.z, r: 10, note: 'Its lamp has been cold for years.' },
  { id: 'cove', name: 'Quiet Cove', ...COVE, r: 12, note: 'Nobody comes here by accident.' },
  { id: 'tide', name: 'Tide Rest', x: TIDE.x, z: TIDE.z, r: 20, note: 'The last sand before open sea.' },
  { id: 'storm', name: 'Stormwatch', x: STORM.x, z: STORM.z, r: 25, note: 'The Warden has never left its post.' },
  { id: 'cinder', name: 'Cinder Shore', ...CINDER_BEACH, r: 15, note: 'Cold makes stone of fire. Three altars sleep here.' },
  { id: 'kiln', name: 'The Kiln', x: KILN.x, z: KILN.z, r: 12, note: 'Something turns over in the lava.' },
];
export const placeOf = (id: string) => PLACES.find((p) => p.id === id)!;

type Node = readonly [x: number, z: number, y?: number];
/** Walkable ways. Heights, where given, are cut into or built up from the land. */
const PATHS: Node[][] = [
  [[5, 74], [3, 58], [0, 42]],
  // West to the ring, with a branch down into the hollow
  [[-10, 31], [-22, 26], [-38, 19]],
  [[-8, 37], [-18, 43], [-28, 47]],
  // North and round the mountain to the top
  [[-3, 20], [-7, 8, 6], [-25, -6, 8], [-45, -20, 12], [-49, -40, 16.5], [-33, -56, 20.5], [-12, -60, 23.5], [5, -51, 26], [1, -42, 28], [-9, -38, 30]],
  // Down to the cove
  [[-45, -20, 12], [-58, -12, 6.5], [-63, -20, 1.5]],
  // The pool, and the steep way up to the ledge above it
  [[-7, 8, 6], [8, -5, 5.5], [17, -18, 2]],
  [[8, -5, 5.5], [1, -20, 10], [7, -31, 15]],
  // East to the bridge, then the headland
  [[11, 29], [26, 29], [42, 25, 4.8], [50, 22.5, 4.6]],
  [[42, 25, 4.8], [39, 38, 7], [48, 46, 10.5], [55, 40, 13]],
  // Over the bridge to the pines
  [[50, -5.5, 4.6], [51, -24, 5], [44, -46, 5.5], [33, -58]],
  // Up from the black beach, through the gate and over the moat
  [[outward(0, 41).x, outward(0, 41).z, 0.7], [CINDER_BEACH.x, CINDER_BEACH.z, 3], [GATE.x, GATE.z, KILN.y], [outward(0, 9).x, outward(0, 9).z, KILN.y]],
];
const WIDE = 1.5, VERGE = 5.2;

const flatten = (h: number, x: number, z: number, cx: number, cz: number, r0: number, r1: number, level: number) =>
  lerp(level, h, smoothstep(r0, r1, Math.hypot(x - cx, z - cz)));
/** How far along segment ab the nearest point to p is, and how far away. */
const nearest = (x: number, z: number, a: Node, b: Node) => {
  const dx = b[0] - a[0], dz = b[1] - a[1], t = clamp(((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz), 0, 1);
  return { t, d: Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t) };
};
const gouge = (h: number, x: number, z: number, a: Node, b: Node, r0: number, r1: number, level: number) => {
  const { d } = nearest(x, z, a, b);
  return d > r1 ? h : Math.min(h, lerp(level, h, smoothstep(r0, r1, d)));
};

/** Cinder Isle: a broken cone with a floor inside, and three pools on its skirts. */
function forge(h: number, x: number, z: number) {
  const d = Math.hypot(x - KILN.x, z - KILN.z), rough = (fbm(x * 0.13 + 3, z * 0.13 + 7, 3) - 0.5) * 5;
  const cone = 15.5 * smoothstep(28.5, KILN.rim, d + rough * 0.7);
  h += cone * smoothstep(-1, 1, h);
  if (d < KILN.rim) { h = lerp(KILN.y - 1.1, h + rough * 0.4, smoothstep(KILN.moat, KILN.rim - 1, d)); h = lerp(KILN.y, h, smoothstep(KILN.r, KILN.r + 1.1, d)); }
  for (const a of ALTARS) {
    const k = Math.hypot(x - a.x, z - a.z);
    if (k > 11) continue;
    h = lerp(2.9, h, smoothstep(7.4, 11, k));
    if (k < 7.4) h = lerp(1.6, 2.9, smoothstep(POOL_R - 0.9, POOL_R + 0.3, k));
    if (k < ALTAR_R + 1) h = lerp(3, h, smoothstep(ALTAR_R, ALTAR_R + 1, k));
  }
  return flatten(h, x, z, CINDER_BEACH.x, CINDER_BEACH.z, 5, 10, 3);
}

/** The land before any path is cut into it. */
function wild(x: number, z: number): number {
  let h = SEA_FLOOR;
  for (const isle of ISLES) {
    const dx = x - isle.x, dz = z - isle.z, d = Math.hypot(dx, dz);
    if (d > isle.r + 70) continue;
    const c = d > 0.001 ? dx / d : 1, s = d > 0.001 ? dz / d : 0;
    const edge = isle.r * (0.88 + 0.22 * fbm(c * 1.9 + isle.x * 0.1 + 9, s * 1.9 + 5, 2));
    const m = edge - d; // metres inland
    let k: number;
    if (m > 0) {
      k = 2.6 * smoothstep(0, Math.min(15, isle.r * 0.5), m) + 0.6 * smoothstep(0, 10, m);
      k += 3.4 * smoothstep(8, 26, m) * (fbm(x * 0.06 + 40, z * 0.06 + 40, 3) - 0.35);
      if (isle === MAIN) k += 6.5 * smoothstep(12, 34, m) * Math.max(0, fbm(x * 0.028 + 7, z * 0.028 + 21, 2) - 0.42) * 2;
    } else k = SEA_FLOOR * smoothstep(0, 46, -m) + Math.max(-0.7, m * 0.07);
    h = Math.max(h, k);
  }
  if (Math.hypot(x - CINDER.x, z - CINDER.z) < 50) return Math.max(forge(h, x, z), SEA_FLOOR);
  if (Math.hypot(x, z) > MAIN.r + 30) {
    h = flatten(h, x, z, STORM.x, STORM.z, 11, 16, 2.6);
    return Math.max(h, SEA_FLOOR);
  }
  // The mountain: terraces of rock that only the path makes easy.
  const sd = Math.hypot(x - SUMMIT.x, z - SUMMIT.z);
  if (sd < 48) {
    const rough = (fbm(x * 0.09 + 11, z * 0.09 + 3, 3) - 0.5) * 9, up = (SUMMIT.y - 5) * smoothstep(45, 9, sd + rough);
    const step = 4.5, k = up / step, shelf = (Math.floor(k) + smoothstep(0.35, 0.95, k - Math.floor(k))) * step;
    h += lerp(up, shelf, 0.55) * smoothstep(-1, 1.5, h);
    h = flatten(h, x, z, SUMMIT.x, SUMMIT.z, 7, 11, SUMMIT.y);
  }
  // A rim around the hollow, and the hollow itself
  const hd = Math.hypot(x - HOLLOW.x, z - HOLLOW.z);
  if (hd < 30) { h += 2.8 * Math.exp(-(((hd - 18) / 4.5) ** 2)) * smoothstep(0.5, 2.5, h); h = lerp(1.9, h, smoothstep(10, 17, hd)); }
  h = flatten(h, x, z, HEART.x, HEART.z, 11, 19, 5);
  h = flatten(h, x, z, RING.x, RING.z, 9.5, 17, 6.4);
  h = flatten(h, x, z, PINES.x, PINES.z, 7, 15, 5);
  h = flatten(h, x, z, HEAD.x, HEAD.z, 7.5, 13, HEAD.y);
  h = flatten(h, x, z, COVE.x, COVE.z, 4.5, 11, 1);
  h = flatten(h, x, z, LEDGE.x, LEDGE.z, 7, 10.5, LEDGE.y);
  // Water that reaches inland: an arm of the sea, a stream, and the pool under the falls
  h = gouge(h, x, z, [92, 5], [38, 9], 4.5, 10.5, -3);
  h = gouge(h, x, z, [38, 9], [32, -22], 1.6, 6, -1.3);
  h = gouge(h, x, z, [POOL.x, POOL.z], [POOL.x + 0.1, POOL.z], POOL.r, POOL.r + 4.5, -3.2);
  h = flatten(h, x, z, NICHE.x, NICHE.z, 1.3, 2.9, 0.7);
  return Math.max(h, SEA_FLOOR);
}

const ROUTES = PATHS.map((p) => p.map(([x, z, y]): [number, number, number] => [x, z, y ?? wild(x, z)]));

/** Height and how much of a path lies here, 0..1. */
function shape(x: number, z: number): [number, number] {
  let h = wild(x, z), on = 0;
  if (Math.hypot(x, z) > MAIN.r + 10 && Math.hypot(x - CINDER.x, z - CINDER.z) > 48) return [h, 0];
  let best = Infinity, level = 0;
  for (const r of ROUTES) for (let i = 1; i < r.length; i++) {
    const a = r[i - 1]!, b = r[i]!, { t, d } = nearest(x, z, a, b);
    if (d < best) { best = d; level = lerp(a[2], b[2], t); }
  }
  if (best < WIDE + VERGE) { h = lerp(level, h, smoothstep(WIDE, WIDE + VERGE, best)); on = 1 - smoothstep(WIDE * 0.5, WIDE * 1.7, best); }
  return [h, on];
}

/** The land is worked out once on this grid. The mesh and collider use its points, so everything agrees on where the ground is. */
export const CELL = 1.25, SPAN = 280;
export const ORIGIN = -(SPAN * CELL) / 2;
/** The land as it is now. Only earth.ts may change it. */
export const heights = new Float32Array((SPAN + 1) ** 2);
const ways = new Float32Array((SPAN + 1) ** 2);
for (let j = 0, k = 0; j <= SPAN; j++) for (let i = 0; i <= SPAN; i++, k++) [heights[k], ways[k]] = shape(ORIGIN + i * CELL, ORIGIN + j * CELL) as [number, number];

/** The land as it was made, and as it mends back to. */
export const natural = heights.slice();

export const gridAt = (x: number) => Math.round((x - ORIGIN) / CELL);
export const gridX = (i: number) => ORIGIN + i * CELL;

function read(a: Float32Array, x: number, z: number, outside: number) {
  const u = (x - ORIGIN) / CELL, v = (z - ORIGIN) / CELL, i = Math.floor(u), j = Math.floor(v);
  if (!(i >= 0 && j >= 0 && i < SPAN && j < SPAN)) return outside;
  const k = j * (SPAN + 1) + i, fx = u - i, fz = v - j;
  return (a[k]! * (1 - fx) + a[k + 1]! * fx) * (1 - fz) + (a[k + SPAN + 1]! * (1 - fx) + a[k + SPAN + 2]! * fx) * fz;
}
/** Terrain height in metres; sea level is 0. */
export const terrainHeight = (x: number, z: number) => read(heights, x, z, SEA_FLOOR);
/** What the height was before anyone dug here. */
export const naturalHeight = (x: number, z: number) => read(natural, x, z, SEA_FLOOR);
/** 0 off the paths, 1 in the middle of one. */
export const pathAt = (x: number, z: number) => read(ways, x, z, 0);

/** Surface of the lava here, or null where there is none. */
export function lavaAt(x: number, z: number) {
  for (const l of LAVA) if (Math.hypot(x - l.x, z - l.z) < l.r && terrainHeight(x, z) < l.y) return l.y;
  return null;
}
/** How warm the rock is from lava close by, 0 to 1. */
export function heatAt(x: number, z: number) {
  let k = 0;
  for (const l of LAVA) { const d = Math.hypot(x - l.x, z - l.z), y = terrainHeight(x, z) - l.y; if (d < l.r + 4) k = Math.max(k, smoothstep(l.r + 4, l.r - 0.5, d) * smoothstep(3.4, 0, y) * (l.inner > 5 ? smoothstep(l.inner - 3.5, l.inner + 0.8, d) : 1)); }
  return k;
}

export function terrainNormalY(x: number, z: number) {
  const e = CELL / 2;
  const gx = (terrainHeight(x + e, z) - terrainHeight(x - e, z)) / (2 * e);
  const gz = (terrainHeight(x, z + e) - terrainHeight(x, z - e)) / (2 * e);
  return 1 / Math.hypot(1, gx, gz);
}

/** Ground that plants and fire leave alone: metres from its edge, negative inside. */
export const openGround = (x: number, z: number) => Math.min(
  Math.hypot(x - HEART.x, z - HEART.z) - 11, Math.hypot(x - SUMMIT.x, z - SUMMIT.z) - 7, Math.hypot(x - RING.x, z - RING.z) - 10.5,
  Math.hypot(x - HEAD.x, z - HEAD.z) - 5, Math.hypot(x - STORM.x, z - STORM.z) - 14, Math.hypot(x - HOLLOW.x, z - HOLLOW.z) - 9,
  Math.hypot(x - CINDER.x, z - CINDER.z) - 55,
  Math.abs(x - BRIDGE.x) < 5 && z > BRIDGE.z0 - 4 && z < BRIDGE.z1 + 4 ? -1 : 99);

export const keepInWorld = (x: number, z: number) => clamp(Math.hypot(x, z) - WORLD_RADIUS, 0, 40);
