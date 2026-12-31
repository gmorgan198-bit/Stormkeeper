import { clamp, fbm, lerp, smoothstep } from '../core/math';

export interface Isle { name: string; x: number; z: number; r: number }

export const MAIN: Isle = { name: 'Haven', x: 0, z: 0, r: 48 };
export const TIDE: Isle = { name: 'Tide Rest', x: 98, z: -36, r: 15 };
export const STORM: Isle = { name: 'Stormwatch', x: -84, z: 46, r: 23 };
export const ISLES: Isle[] = [MAIN, TIDE, STORM];

export const HEART = { x: 0, z: 14 };
export const HILL = { x: -11, z: -20 };
export const TIDE_BEACON = { x: 82, z: -4 };
export const STORM_BEACON = { x: STORM.x, z: STORM.z };
export const SPAWN = { x: 6, z: 23 };
export const SEA_FLOOR = -14;
export const WORLD_RADIUS = 210;

const flatten = (h: number, x: number, z: number, cx: number, cz: number, r0: number, r1: number, level: number) =>
  lerp(level, h, smoothstep(r0, r1, Math.hypot(x - cx, z - cz)));

/** Terrain height in metres; sea level is 0. The one source for mesh, collider and shore depth. */
export function terrainHeight(x: number, z: number): number {
  let h = SEA_FLOOR;
  for (const isle of ISLES) {
    const dx = x - isle.x, dz = z - isle.z, d = Math.hypot(dx, dz);
    if (d > isle.r + 70) continue;
    const c = d > 0.001 ? dx / d : 1, s = d > 0.001 ? dz / d : 0;
    const edge = isle.r * (0.86 + 0.28 * fbm(c * 1.6 + isle.x * 0.1 + 9, s * 1.6 + 5, 2));
    const m = edge - d; // metres inland
    let k: number;
    if (m > 0) {
      k = 2.6 * smoothstep(0, Math.min(15, isle.r * 0.5), m) + 0.6 * smoothstep(0, 10, m);
      k += 3.4 * smoothstep(8, 26, m) * (fbm(x * 0.06 + 40, z * 0.06 + 40, 3) - 0.35);
    } else {
      k = SEA_FLOOR * smoothstep(0, 46, -m) + Math.max(-0.7, m * 0.07);
    }
    h = Math.max(h, k);
  }
  const hd = Math.hypot(x - HILL.x, z - HILL.z);
  if (hd < 34) {
    h += 9 * Math.exp(-(hd * hd) / 190) * smoothstep(-1, 1.5, h);
    h = flatten(h, x, z, HILL.x, HILL.z, 3.5, 7.5, 11.5);
  }
  h = flatten(h, x, z, HEART.x, HEART.z, 10, 17, 3.1);
  h = flatten(h, x, z, STORM.x, STORM.z, 11, 16, 2.6);
  return Math.max(h, SEA_FLOOR);
}

export function terrainNormalY(x: number, z: number) {
  const e = 0.6;
  const gx = (terrainHeight(x + e, z) - terrainHeight(x - e, z)) / (2 * e);
  const gz = (terrainHeight(x, z + e) - terrainHeight(x, z - e)) / (2 * e);
  return 1 / Math.hypot(1, gx, gz);
}

/** Signed distance to the nearest nominal island rim: negative is inland. */
export const shoreDistance = (x: number, z: number) =>
  Math.min(...ISLES.map((i) => Math.hypot(x - i.x, z - i.z) - i.r));

export const keepInWorld = (x: number, z: number) => clamp(Math.hypot(x, z) - WORLD_RADIUS, 0, 40);
