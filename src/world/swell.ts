import { ClampToEdgeWrapping, DataTexture, DataUtils, HalfFloatType, LinearFilter, RGFormat, Vector4 } from 'three';
import { clamp, smoothstep } from '../core/math';
import { terrainHeight } from './layout';
import type { Living } from './living';

/** A square of sea that follows the keeper: so many cells of this size. */
export const SIDE = 144, CELL = 0.8;
const SPAN = SIDE * CELL, LOWEST = -17, HIGHEST = 40, RIM = 9;

/** r: how far the sea has been moved from where its waves would have it. g: how churned it is. */
export const SWELL_GLSL = /* glsl */ `
uniform sampler2D uSwell; uniform vec4 uSwellBox;
vec2 swellAt(vec2 xz) { return uSwellBox.w > 0.0 ? textureLod(uSwell, (xz - uSwellBox.xy) * uSwellBox.z, 0.0).rg : vec2(0.0); }`;

/**
 * The part of the sea that powers take hold of. It is a live simulation: what is pushed down or piled up flows back by itself,
 * runs outward as real waves and comes back off the shore. The result is added to the rolling waves, for drawing and physics alike.
 */
export class Swell {
  active = false;
  readonly box = new Vector4(0, 0, 1 / SPAN, 0);
  readonly texture: DataTexture;
  living: Living | null = null;
  /** Who moves the sea. The square stays around them. */
  keeper: { x: number; z: number } | null = null;
  private h = new Float32Array(SIDE * SIDE);
  private v = new Float32Array(SIDE * SIDE);
  private foam = new Float32Array(SIDE * SIDE);
  private bed = new Float32Array(SIDE * SIDE);
  /** Held fast by ice. */
  private pin = new Uint8Array(SIDE * SIDE);
  private pixels = new Uint16Array(SIDE * SIDE * 2);
  /** Grid numbers of the near corner. */
  private ci = 0;
  private cj = 0;
  private beat = 0;
  private idle = 0;
  private changed = false;

  constructor() {
    const t = this.texture = new DataTexture(this.pixels, SIDE, SIDE, RGFormat, HalfFloatType);
    t.minFilter = t.magFilter = LinearFilter; t.wrapS = t.wrapT = ClampToEdgeWrapping; t.needsUpdate = true;
  }

  private sound() { for (let j = 0, k = 0; j < SIDE; j++) for (let i = 0; i < SIDE; i++, k++) this.bed[k] = terrainHeight((this.ci + i + 0.5) * CELL, (this.cj + j + 0.5) * CELL); }
  /** The sea bed has moved. */
  resound() { if (this.active) this.sound(); }

  /** Wakes the simulation, and keeps the square around whoever is moving the sea. */
  private focus(x: number, z: number) {
    if (this.keeper) { x = this.keeper.x; z = this.keeper.z; }
    const ci = Math.floor(x / CELL) - SIDE / 2, cj = Math.floor(z / CELL) - SIDE / 2, dx = ci - this.ci, dz = cj - this.cj;
    this.idle = 0;
    if (this.active && Math.max(Math.abs(dx), Math.abs(dz)) < 16) return;
    if (this.active && Math.max(Math.abs(dx), Math.abs(dz)) < SIDE) {
      for (const name of ['h', 'v', 'foam'] as const) {
        const from = this[name], to = new Float32Array(SIDE * SIDE);
        for (let j = Math.max(0, -dz); j < Math.min(SIDE, SIDE - dz); j++) for (let i = Math.max(0, -dx); i < Math.min(SIDE, SIDE - dx); i++) to[j * SIDE + i] = from[(j + dz) * SIDE + i + dx]!;
        this[name] = to;
      }
    } else { this.h.fill(0); this.v.fill(0); this.foam.fill(0); }
    this.ci = ci; this.cj = cj; this.active = true; this.changed = true;
    this.sound(); this.grip();
  }
  private grip() { if (this.living) for (let j = 0, k = 0; j < SIDE; j++) for (let i = 0; i < SIDE; i++, k++) this.pin[k] = this.bed[k]! < 0.3 && this.living.iceAt((this.ci + i + 0.5) * CELL, (this.cj + j + 0.5) * CELL) > 0.4 ? 1 : 0; }

  private each(x0: number, z0: number, x1: number, z1: number, f: (k: number, x: number, z: number) => void) {
    const lo = (v: number, c: number) => clamp(Math.floor(v / CELL) - c, 1, SIDE - 1), hi = (v: number, c: number) => clamp(Math.ceil(v / CELL) - c, 0, SIDE - 2);
    for (let j = lo(z0, this.cj); j <= hi(z1, this.cj); j++) for (let i = lo(x0, this.ci); i <= hi(x1, this.ci); i++) f(j * SIDE + i, (this.ci + i + 0.5) * CELL, (this.cj + j + 0.5) * CELL);
  }

  /**
   * Opens the sea along a line, down to its bed. half: half the width. k: how much of the way to go this step.
   * What is pushed aside stands as a lip along both edges.
   */
  part(ax: number, az: number, bx: number, bz: number, half: number, k: number, lip = 1.3) {
    this.focus(ax, az);
    const dx = bx - ax, dz = bz - az, len = dx * dx + dz * dz || 1, m = half + 7;
    this.each(Math.min(ax, bx) - m, Math.min(az, bz) - m, Math.max(ax, bx) + m, Math.max(az, bz) + m, (n, x, z) => {
      if (this.bed[n]! > 0.4) return;
      const t = clamp(((x - ax) * dx + (z - az) * dz) / len, 0, 1), d = Math.hypot(x - ax - dx * t, z - az - dz * t) + Math.sin(x * 0.9 + z * 0.5) * 0.18 + Math.sin(z * 1.1 - x * 0.4) * 0.18;
      if (d > m) return;
      const open = 1 - smoothstep(half - 0.8, half + 0.7, d), down = Math.max(LOWEST, this.bed[n]! - 2.4);
      const want = down * open + (1 - open) * lip * Math.exp(-(((d - half - 1.4) / 1.7) ** 2)) * smoothstep(0.3, -1.6, this.bed[n]!), firm = open > 0.02 ? 1 : Math.exp(-(((d - half - 1.2) / 2) ** 2)) * 0.5;
      this.h[n] = this.h[n]! + (want - this.h[n]!) * k * firm; this.v[n] = this.v[n]! * (1 - 0.7 * firm); this.foam[n] = Math.max(this.foam[n]!, open * 0.25 + 0.9 * Math.exp(-(((d - half - 0.4) / 0.9) ** 2)));
    });
    this.changed = true;
  }
  /** Two walls running together along a line that was open: each stands w from the middle. */
  close(ax: number, az: number, bx: number, bz: number, half: number, w: number, k: number) {
    const dx = bx - ax, dz = bz - az, len = dx * dx + dz * dz || 1, m = half + 6;
    this.focus(ax, az);
    this.each(Math.min(ax, bx) - m, Math.min(az, bz) - m, Math.max(ax, bx) + m, Math.max(az, bz) + m, (n, x, z) => {
      if (this.bed[n]! > 0.4) return;
      const t = clamp(((x - ax) * dx + (z - az) * dz) / len, 0, 1), d = Math.hypot(x - ax - dx * t, z - az - dz * t);
      if (d > m || d < w) return;
      const in0 = 1 - smoothstep(half + 1, m, d);
      this.h[n] = this.h[n]! + (1.9 * Math.exp(-(((d - w - 1.2) / 1.7) ** 2)) - 0.4 - this.h[n]!) * k * in0; this.v[n] = this.v[n]! * (1 - in0); this.foam[n] = Math.max(this.foam[n]!, in0);
    });
    this.changed = true;
  }
  /** Draws the sea towards a form. d: distance as a share of r. Returns where the surface should be, or null. land: also over dry ground. pin: it stays there. */
  form(x: number, z: number, r: number, k: number, want: (d: number, bed: number, now: number, x: number, z: number) => number | null, land = false, pin = false) {
    this.focus(x, z);
    this.each(x - r, z - r, x + r, z + r, (n, px, pz) => {
      const d = Math.hypot(px - x, pz - z) / r, bed = this.bed[n]!;
      if (d > 1 || (!land && bed > 0.4)) return;
      const to = want(d, bed, this.h[n]!, px, pz);
      if (to === null) return;
      this.h[n] = this.h[n]! + (clamp(to, LOWEST, HIGHEST) - this.h[n]!) * k; this.v[n] = this.v[n]! * (1 - k); this.foam[n] = Math.max(this.foam[n]!, pin ? 0 : 0.35);
      if (pin) this.pin[n] = 1;
    });
    this.changed = true;
  }
  /** Gives the water a shove, up or down. */
  kick(x: number, z: number, r: number, speed: number) {
    const k = this.keeper;
    if (k && Math.hypot(k.x - x, k.z - z) > SPAN / 2 - r) return;
    this.focus(x, z);
    this.each(x - r * 1.5, z - r * 1.5, x + r * 1.5, z + r * 1.5, (n, px, pz) => { const q = ((px - x) ** 2 + (pz - z) ** 2) / (r * r); if (this.bed[n]! < 0.2) { const g = Math.exp(-q * 1.6); this.v[n] = this.v[n]! + speed * g; this.foam[n] = Math.min(1.2, this.foam[n]! + g * Math.min(1, Math.abs(speed) * 0.14)); } });
  }
  reset() { this.h.fill(0); this.v.fill(0); this.foam.fill(0); this.active = false; this.box.w = 0; }

  step(dt: number) {
    if (!this.active) return;
    const { h, v, foam, bed, pin } = this, k2 = (dt * dt) / (CELL * CELL), drag = Math.exp(-0.42 * dt), fade = Math.exp(-0.55 * dt), sink = Math.exp(-4.5 * dt);
    if (++this.beat % 12 === 0) this.grip();
    let most = 0;
    for (let j = 1; j < SIDE - 1; j++) for (let i = 1, k = j * SIDE + 1; i < SIDE - 1; i++, k++) {
      const a = h[k]!, b = bed[k]!;
      // Over land there is nothing to flow through: it drains away.
      if (b > 0.4) { if (a) { h[k] = Math.abs(a) < 0.01 ? 0 : a * sink; v[k] = 0; most = Math.max(most, Math.abs(h[k]!)); } foam[k] = foam[k]! * fade; continue; }
      if (pin[k]) { v[k] = 0; most = Math.max(most, Math.abs(a) * 0.5); continue; }
      // Shore and ice are walls. Between two cells the water is as deep as the higher of them makes it: both reckon alike, so none is lost.
      let pull = 0;
      for (let side = 0; side < 4; side++) { const n = k + (side === 0 ? 1 : side === 1 ? -1 : side === 2 ? SIDE : -SIDE), c = bed[n]!; if (c > 0.4 || pin[n]) continue; const o = h[n]!, deep = 9.8 * ((o > a ? o : a) - (c > b ? c : b)); pull += (o - a) * (deep < 6 ? 6 : deep > 62 ? 62 : deep); }
      v[k] = (v[k]! + (pull * k2) / dt - a * 0.5 * dt) * drag;
    }
    for (let j = 1; j < SIDE - 1; j++) for (let i = 1, k = j * SIDE + 1; i < SIDE - 1; i++, k++) {
      if (bed[k]! > 0.4 || pin[k]) continue;
      const edge = Math.min(i, j, SIDE - 1 - i, SIDE - 1 - j), rim = edge < RIM ? 0.9 + 0.1 * (edge / RIM) : 1, s = v[k]!;
      // Once the bed is dry there is nothing left to sink.
      const low = Math.max(LOWEST, bed[k]! - 2.4), to = h[k]! + s * dt, dry = to < low;
      h[k] = (dry ? low : to > HIGHEST ? HIGHEST : to) * rim; v[k] = dry ? 0 : s * rim;
      foam[k] = Math.min(1.2, foam[k]! * fade + Math.max(0, Math.abs(s) - 2.2) * dt * 0.55);
      const e = Math.abs(h[k]!) + Math.abs(s) * 0.25; if (e > most) most = e;
    }
    this.changed = true;
    if (most > 0.035) this.idle = 0; else if ((this.idle += dt) > 0.6) this.reset();
  }

  /** Height to add to the sea here. The same blend the graphics card makes. */
  at(x: number, z: number) {
    if (!this.active) return 0;
    const u = x / CELL - this.ci - 0.5, w = z / CELL - this.cj - 0.5, i = Math.floor(u), j = Math.floor(w);
    if (i < 0 || j < 0 || i > SIDE - 2 || j > SIDE - 2) return 0;
    const k = j * SIDE + i, fx = u - i, fz = w - j, { h } = this;
    return (h[k]! * (1 - fx) + h[k + 1]! * fx) * (1 - fz) + (h[k + SIDE]! * (1 - fx) + h[k + SIDE + 1]! * fx) * fz;
  }

  /** Hands the surface to the graphics card. Once a frame. */
  present() {
    this.box.set(this.ci * CELL, this.cj * CELL, 1 / SPAN, this.active ? 1 : 0);
    if (!this.changed || !this.active) return;
    this.changed = false;
    const half = DataUtils.toHalfFloat, { pixels, h, foam } = this;
    for (let k = 0; k < SIDE * SIDE; k++) { pixels[k * 2] = half(h[k]!); pixels[k * 2 + 1] = half(foam[k]!); }
    this.texture.needsUpdate = true;
  }
}
