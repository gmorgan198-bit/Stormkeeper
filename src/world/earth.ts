import { ClampToEdgeWrapping, DataTexture, DataUtils, HalfFloatType, LinearFilter, RGBAFormat, type Vector3 } from 'three';
import { clamp, noise2, smoothstep } from '../core/math';
import type { Physics } from '../physics';
import { ALTARS, BRIDGE, CELL, FALL, GATE, HEAD, HEART, KILN, LEDGE, NICHE, ORIGIN, POOL, SPAN, SUMMIT, heights, natural, terrainHeight } from './layout';
import { env } from './sky';

const W = SPAN + 1, DEEPEST = -7.5, HIGHEST = 15;
/** Seconds that a scar lasts before the land starts to close it, and how long that takes. */
const REST = 150, MEND = 7, COOL = 15, TICK = 0.2;

/** r: how far the ground has moved. g: how torn up it is. b: how molten. */
export const GROUND_GLSL = /* glsl */ `
uniform sampler2D uGround;
vec4 groundAt(vec2 xz) { return textureLod(uGround, ((xz - ${ORIGIN.toFixed(3)}) / ${CELL.toFixed(3)} + 0.5) / ${W.toFixed(1)}, 0.0); }`;

export interface Bounds { i0: number; j0: number; i1: number; j1: number }
const nothing = (): Bounds => ({ i0: W, j0: W, i1: -1, j1: -1 });
/** d: distance from the middle as a share of the radius. was: how far the ground has moved already. base: its own height. Returns how far it should be moved, or null to leave it. */
export type Mould = (d: number, was: number, base: number, x: number, z: number) => number | null;

/**
 * Ground that can be dug, raised and melted. Every change goes into the one height grid that the drawing, the collider, plants,
 * foes and the sea all read, so a crater is a real hole: you can stand in it, and by the shore it fills. The land slowly mends.
 */
export class Earth {
  /** The shape has changed here. Called at most once a frame. */
  onShape: ((b: Bounds) => void)[] = [];
  private soil = new Float32Array(W * W);
  private melt = new Float32Array(W * W);
  private wait = new Float32Array(W * W);
  /** 1 where the ground yields fully, 0 under things that must keep standing. */
  private give = new Float32Array(W * W).fill(1);
  private listed = new Uint8Array(W * W);
  private active: number[] = [];
  private shape = nothing();
  private look = nothing();
  private clock = 0;
  private pixels = new Uint16Array(W * W * 4);
  private texture: DataTexture;
  private whole = true;

  constructor(private physics: Physics) {
    const t = this.texture = new DataTexture(this.pixels, W, W, RGBAFormat, HalfFloatType);
    t.minFilter = t.magFilter = LinearFilter; t.wrapS = t.wrapT = ClampToEdgeWrapping; t.needsUpdate = true; t.onUpdate = () => { this.whole = false; };
    env.uGround.value = t;
    this.protect(HEART.x, HEART.z, 4.5); this.protect(SUMMIT.x, SUMMIT.z - 2, 2); this.protect(SUMMIT.x - 3.6, SUMMIT.z + 1.5, 1); this.protect(HEAD.x + 1, HEAD.z, 4);
    this.protect(BRIDGE.x, BRIDGE.z0 - 2, 3.5); this.protect(BRIDGE.x, BRIDGE.z1 + 2, 3.5);
    // The falls and everything that holds lava stay as they are.
    this.protect(LEDGE.x, LEDGE.z, 8); this.protect(NICHE.x, NICHE.z, 4); this.protect(POOL.x, POOL.z, 6); this.protect((LEDGE.x + NICHE.x) / 2 + FALL.x, (LEDGE.z + NICHE.z) / 2 + FALL.z, 7);
    this.protect(KILN.x, KILN.z, KILN.rim + 7); this.protect(GATE.x, GATE.z, 7); for (const a of ALTARS) this.protect(a.x, a.z, 10);
  }

  private each(x: number, z: number, r: number, f: (k: number, d: number, px: number, pz: number) => void) {
    const lo = (v: number) => clamp(Math.ceil((v - r - ORIGIN) / CELL), 1, SPAN), hi = (v: number) => clamp(Math.floor((v + r - ORIGIN) / CELL), 0, SPAN - 1);
    for (let j = lo(z); j <= hi(z); j++) for (let i = lo(x); i <= hi(x); i++) {
      const px = ORIGIN + i * CELL, pz = ORIGIN + j * CELL, d = Math.hypot(px - x, pz - z);
      if (d < r) f(j * W + i, d, px, pz);
    }
  }
  private note(b: Bounds, k: number) { const i = k % W, j = (k - i) / W; if (i < b.i0) b.i0 = i; if (i > b.i1) b.i1 = i; if (j < b.j0) b.j0 = j; if (j > b.j1) b.j1 = j; }
  private use(k: number) { this.wait[k] = REST; if (!this.listed[k]) { this.listed[k] = 1; this.active.push(k); } }

  /** Keeps the ground firm under something that stands on it. */
  protect(x: number, z: number, r: number, soft = 4) { this.each(x, z, r + soft, (k, d) => { this.give[k] = Math.min(this.give[k]!, smoothstep(r, r + soft, d)); }); }
  /** How willingly the ground moves here, 0 to 1. */
  yields(x: number, z: number) { const i = Math.round((x - ORIGIN) / CELL), j = Math.round((z - ORIGIN) / CELL); return i < 1 || j < 1 || i >= SPAN || j >= SPAN ? 0 : this.give[j * W + i]!; }

  /** Moves the ground a share k of the way towards a form. tear: how torn up it is left. heat: how molten. */
  mould(x: number, z: number, r: number, k: number, form: Mould, tear = 1, heat = 0) {
    this.each(x, z, r, (n, dist, px, pz) => {
      const give = this.give[n]!;
      if (give < 0.02) return;
      const d = dist / r, was = heights[n]! - natural[n]!, to = form(d, was, natural[n]!, px, pz);
      if (to === null) return;
      const next = clamp(was + (clamp(to, DEEPEST, HIGHEST) * give - was) * k, DEEPEST, HIGHEST);
      heights[n] = natural[n]! + next;
      const edge = smoothstep(1, 0.75, d) * give;
      this.soil[n] = Math.max(this.soil[n]!, tear * edge * smoothstep(0.03, 0.3, Math.abs(next)));
      if (heat) this.melt[n] = Math.max(this.melt[n]!, heat * edge);
      this.use(n); this.note(this.shape, n); this.note(this.look, n);
    });
  }
  /** Blows a hole with a raised rim, deeper where there is more left to dig. */
  crater(x: number, z: number, r: number, depth: number, heat = 0) {
    this.mould(x, z, r * 1.65, 1, (d, was, _base, px, pz) => {
      const q = d * 1.65 + (noise2(px * 0.55 + 31, pz * 0.55 + 7) - 0.5) * 0.34;
      const bowl = depth * (1 - smoothstep(0.1, 1, q)), rim = depth * 0.34 * Math.exp(-(((q - 1.14) / 0.2) ** 2));
      return was - bowl * clamp(1 + was / 6.5, 0.1, 1) + rim * clamp(1 - was / 3, 0, 1);
    });
    if (heat) this.heat(x, z, r, heat);
  }
  /** Leaves the ground glowing. */
  heat(x: number, z: number, r: number, amount: number) { this.each(x, z, r, (n, d) => { const h = amount * smoothstep(1, 0.5, d / r) * smoothstep(0, 0.3, this.give[n]!); if (h > this.melt[n]!) { this.melt[n] = h; this.use(n); this.note(this.look, n); } }); }
  /** Cools it again, as rain or frost does. */
  quench(x: number, z: number, r: number, amount: number) { let had = 0; this.each(x, z, r, (n) => { if (this.melt[n]! > 0) { had += this.melt[n]!; this.melt[n] = Math.max(0, this.melt[n]! - amount); this.note(this.look, n); } }); return had; }

  private near(a: Float32Array, x: number, z: number) { const i = Math.round((x - ORIGIN) / CELL), j = Math.round((z - ORIGIN) / CELL); return i < 0 || j < 0 || i > SPAN || j > SPAN ? 0 : a[j * W + i]!; }
  meltAt(x: number, z: number) { return this.near(this.melt, x, z); }
  soilAt(x: number, z: number) { return this.near(this.soil, x, z); }
  /** How far the ground stands above or below where it was made. */
  offset(x: number, z: number) { return this.near(heights, x, z) - this.near(natural, x, z); }
  get scars() { return this.active.length; }

  reset() {
    for (const k of this.active) { heights[k] = natural[k]!; this.soil[k] = this.melt[k] = this.wait[k] = this.listed[k] = 0; this.note(this.shape, k); this.note(this.look, k); }
    this.active.length = 0;
  }

  /** keeper: the land does not move by itself while someone stands close. */
  update(dt: number, keeper: Vector3) {
    if ((this.clock += dt) >= TICK) { const t = this.clock; this.clock = 0; this.mend(t, keeper); }
    this.flush();
  }
  private mend(dt: number, keeper: Vector3) {
    if (!this.active.length) return;
    const ease = 1 - Math.exp(-dt / MEND), keep: number[] = [];
    for (const k of this.active) {
      const i = k % W, x = ORIGIN + i * CELL, z = ORIGIN + ((k - i) / W) * CELL;
      if (this.melt[k]! > 0) { this.melt[k] = Math.max(0, this.melt[k]! - dt / COOL); this.note(this.look, k); }
      if (this.wait[k]! > 0) { this.wait[k] = this.wait[k]! - dt; keep.push(k); continue; }
      if (Math.hypot(x - keeper.x, z - keeper.z) < 15) { keep.push(k); continue; }
      const off = heights[k]! - natural[k]!, left = Math.abs(off) < 0.02 ? 0 : off * (1 - ease);
      heights[k] = natural[k]! + left; this.soil[k] = left ? this.soil[k]! * (1 - ease * 0.6) : Math.max(0, this.soil[k]! - dt * 0.2);
      if (off) this.note(this.shape, k);
      this.note(this.look, k);
      if (left || this.soil[k]! > 0 || this.melt[k]! > 0) keep.push(k); else this.listed[k] = 0;
    }
    this.active = keep;
  }
  /** Tells everyone what has changed since last time. */
  flush() {
    const l = this.look, s = this.shape;
    if (l.i1 >= 0) {
      this.look = nothing();
      const half = DataUtils.toHalfFloat, { pixels, texture } = this;
      for (let j = l.j0; j <= l.j1; j++) { for (let i = l.i0; i <= l.i1; i++) { const k = j * W + i, q = k * 4; pixels[q] = half(heights[k]! - natural[k]!); pixels[q + 1] = half(this.soil[k]!); pixels[q + 2] = half(this.melt[k]!); } }
      // No ranges at all means the whole of it.
      if (l.j1 - l.j0 > 110 || texture.updateRanges.length > 400) { texture.clearUpdateRanges(); this.whole = true; }
      if (!this.whole) for (let j = l.j0; j <= l.j1; j++) texture.addUpdateRange((j * W + l.i0) * 4, (l.i1 - l.i0 + 1) * 4);
      texture.needsUpdate = true;
    }
    if (s.i1 < 0) return;
    this.shape = nothing();
    for (const f of this.onShape) f(s);
    // Whatever lay on ground that rose goes up with it.
    const x0 = ORIGIN + s.i0 * CELL - 1, x1 = ORIGIN + s.i1 * CELL + 1, z0 = ORIGIN + s.j0 * CELL - 1, z1 = ORIGIN + s.j1 * CELL + 1;
    for (const a of this.physics.actors) {
      const p = a.body.translation();
      if (p.x < x0 || p.x > x1 || p.z < z0 || p.z > z1 || !a.body.isDynamic()) continue;
      const floor = terrainHeight(p.x, p.z), v = a.body.linvel();
      if (p.y < floor + 0.15 && p.y > floor - 6) { a.body.setTranslation({ x: p.x, y: floor + 0.4, z: p.z }, true); a.body.setLinvel({ x: v.x, y: Math.max(v.y, 1.5), z: v.z }, true); } else a.body.wakeUp();
    }
  }
}
