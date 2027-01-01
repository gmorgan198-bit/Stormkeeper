import { ClampToEdgeWrapping, DataTexture, LinearFilter, RGBAFormat, Vector3 } from 'three';
import { clamp, noise2, smoothstep } from '../core/math';
import { lavaAt, openGround, pathAt, terrainHeight } from './layout';
import type { Particles } from './particles';
import { env } from './sky';

const HALF = 192, N = 320, CELL = (HALF * 2) / N, TICK = 1 / 15, MAX_FIRES = 150;
/** Ice this strong carries weight; the sheet stands this far above the water. */
export const WALKABLE = 0.35, FREEBOARD = 0.3;
/** How long solid ice lasts is stored as strength above 1. */
export const LASTING = 2.6;
const MELT_SEA = 0.09, MELT_LAND = 0.13;

/** r: ice or frost. g: wetness. b: scorching. a: fire where dry, electric charge where wet. */
export const LIVING_GLSL = /* glsl */ `
uniform sampler2D uLiving;
vec4 livingAt(vec2 xz) { return textureLod(uLiving, xz / ${(HALF * 2).toFixed(1)} + 0.5, 0.0); }
float iceRise(float ice) { return ${FREEBOARD.toFixed(2)} * smoothstep(0.2, 0.7, ice); }`;
export const iceRise = (ice: number) => FREEBOARD * smoothstep(0.2, 0.7, ice);

const AROUND = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]].map(([x, z]) => ({ x: x!, z: z!, step: z! * N + x!, length: Math.hypot(x!, z!) }));
const WIND = { x: 0.8, z: -0.6 };

/**
 * The state of every patch of land and sea: frozen, wet, burning, scorched, charged. Powers write to it, it changes
 * by itself, and everything that is drawn or that moves reads it. Only patches in use cost anything.
 */
export class Living {
  /** 0..1; a storm dampens fires. */
  rain = 0;
  fires = 0;
  /** Middle of whatever is burning. */
  readonly blaze = new Vector3();
  onIgnite: ((at: Vector3) => void)[] = [];
  onSteam: ((at: Vector3) => void)[] = [];
  private ice = new Float32Array(N * N);
  private wet = new Float32Array(N * N);
  private fire = new Float32Array(N * N);
  private vigour = new Float32Array(N * N);
  private char = new Float32Array(N * N);
  private charge = new Float32Array(N * N);
  private due = new Float32Array(N * N);
  private shocked = new Float32Array(N * N).fill(-99);
  private spent = new Float32Array(N * N);
  private fuel = new Float32Array(N * N);
  private height = new Float32Array(N * N);
  private listed = new Uint8Array(N * N);
  private active: number[] = [];
  private burning: number[] = [];
  private pixels = new Uint8Array(N * N * 4);
  private texture: DataTexture;
  private clock = 0;
  private wait = 0;
  /** What has changed since the last upload. */
  private stale = { low: N, high: 0, left: N, right: 0 };
  private flames = 0;

  constructor() {
    for (let j = 0, k = 0; j < N; j++) for (let i = 0; i < N; i++, k++) {
      const x = this.x(k), z = this.z(k), y = this.height[k] = terrainHeight(x, z);
      if (y < 1.7) continue;
      this.fuel[k] = smoothstep(1.7, 2.6, y) * smoothstep(26, 20, y) * smoothstep(0, 2, openGround(x, z)) * (1 - pathAt(x, z)) * (0.5 + 0.7 * noise2(x * 0.16 + 50, z * 0.16 + 50));
    }
    this.texture = new DataTexture(this.pixels, N, N, RGBAFormat);
    this.texture.magFilter = this.texture.minFilter = LinearFilter;
    this.texture.wrapS = this.texture.wrapT = ClampToEdgeWrapping;
    this.texture.needsUpdate = true;
    this.texture.onUpdate = () => { this.stale = { low: N, high: 0, left: N, right: 0 }; };
    env.uLiving.value = this.texture;
  }

  /** The ground moved: what was land may be sea now, and torn soil has nothing to burn. */
  reshape(x0: number, z0: number, x1: number, z1: number, soil: (x: number, z: number) => number) {
    const lo = (v: number) => Math.max(1, Math.floor((v + HALF) / CELL) - 1), hi = (v: number) => Math.min(N - 2, Math.floor((v + HALF) / CELL) + 1);
    for (let j = lo(z0); j <= hi(z1); j++) for (let i = lo(x0); i <= hi(x1); i++) {
      const k = j * N + i, x = this.x(k), z = this.z(k);
      this.height[k] = terrainHeight(x, z);
      if (soil(x, z) > 0.4) { this.spent[k] = this.fuel[k]!; this.use(k); }
    }
  }

  private x(k: number) { return ((k % N) + 0.5) * CELL - HALF; }
  private z(k: number) { return (Math.floor(k / N) + 0.5) * CELL - HALF; }
  private cell(x: number, z: number) {
    const i = Math.floor((x + HALF) / CELL), j = Math.floor((z + HALF) / CELL);
    return i < 1 || j < 1 || i > N - 2 || j > N - 2 ? -1 : j * N + i;
  }
  private use(k: number) { if (!this.listed[k]) { this.listed[k] = 1; this.active.push(k); } }
  private isSea(k: number) { return this.height[k]! < -0.05; }

  /** Calls f for each cell within r. near: 1 in the middle, 0 at the rim. */
  private each(x: number, z: number, r: number, f: (k: number, near: number) => void) {
    const lo = (v: number) => Math.max(1, Math.floor((v - r + HALF) / CELL)), hi = (v: number) => Math.min(N - 2, Math.floor((v + r + HALF) / CELL));
    for (let j = lo(z); j <= hi(z); j++) for (let i = lo(x); i <= hi(x); i++) {
      const k = j * N + i, d = Math.hypot(this.x(k) - x, this.z(k) - z);
      if (d < r) f(k, 1 - d / r);
    }
  }

  /** The same blend the graphics card makes, so what you see is what you stand on. */
  private blend(a: Float32Array, x: number, z: number) {
    const u = (x + HALF) / CELL - 0.5, v = (z + HALF) / CELL - 0.5, i = Math.floor(u), j = Math.floor(v);
    if (i < 0 || j < 0 || i > N - 2 || j > N - 2) return 0;
    const k = j * N + i, fx = u - i, fz = v - j, at = (n: number) => clamp(a[n]!, 0, 1);
    return (at(k) * (1 - fx) + at(k + 1) * fx) * (1 - fz) + (at(k + N) * (1 - fx) + at(k + N + 1) * fx) * fz;
  }
  iceAt(x: number, z: number) { return this.blend(this.ice, x, z); }
  wetAt(x: number, z: number) { return this.blend(this.wet, x, z); }
  fireAt(x: number, z: number) { return this.blend(this.fire, x, z); }
  scorchAt(x: number, z: number) { return this.blend(this.char, x, z); }
  /** Top of ice that would carry a body, or null. */
  footing(x: number, z: number, sea: number) { const i = this.iceAt(x, z); return i < WALKABLE ? null : (lavaAt(x, z) ?? sea) + iceRise(i); }
  /** Did current just run through this place? */
  charged(x: number, z: number) { const k = this.cell(x, z); return k >= 0 && this.clock - this.shocked[k]! < 1.4; }

  /** Freezes by up to `amount`, never beyond `limit(near)`. */
  freeze(x: number, z: number, r: number, amount: number, limit: (near: number) => number = () => LASTING, where: (x: number, z: number) => boolean = () => true) {
    let doused = 0;
    this.each(x, z, r, (k, near) => {
      if (!where(this.x(k), this.z(k))) return;
      const most = limit(near) * (this.isSea(k) ? 1 : 0.75);
      if (this.ice[k]! >= most) return;
      // Forms in view, then gains its lasting strength at once.
      this.ice[k] = this.ice[k]! >= 1 ? most : Math.min(most, this.ice[k]! + amount);
      if (this.fire[k]! > 0) { this.fire[k] = 0; this.vigour[k] = 0; doused++; }
      this.use(k);
    });
    if (doused > 5) this.steam(x, z);
  }
  /** Wears ice down to at most `left` in the middle. Returns how much ice was there. */
  wear(x: number, z: number, r: number, left: number) {
    let had = 0;
    this.each(x, z, r, (k, near) => {
      const now = clamp(this.ice[k]!, 0, 1);
      had += now;
      this.ice[k] = Math.min(this.ice[k]!, left + (1 - near) ** 2 * (1 - left) * 1.1);
    });
    return had;
  }
  /** Heat takes ice off and dries the ground. Returns how much ice went. */
  melt(x: number, z: number, r: number, amount: number) {
    let gone = 0;
    this.each(x, z, r, (k, near) => {
      const had = this.ice[k]!;
      this.ice[k] = Math.max(0, had - amount * (0.4 + near)); gone += Math.min(1, had) - Math.min(1, this.ice[k]!);
      if (had <= 0) this.wet[k] = Math.max(0, this.wet[k]! - amount * 0.5);
    });
    return gone;
  }
  soak(x: number, z: number, r: number, amount: number) {
    let doused = 0;
    this.each(x, z, r, (k, near) => {
      if (this.isSea(k)) return;
      this.wet[k] = Math.min(1, this.wet[k]! + amount * (0.35 + near));
      if (this.fire[k]! > 0) { this.fire[k] = Math.max(0, this.fire[k]! - amount * 2); if (this.fire[k] === 0) this.vigour[k] = 0; doused++; }
      this.char[k] = this.char[k]! * (1 - 0.15 * amount);
      this.use(k);
    });
    if (doused > 5) this.steam(x, z);
    return doused;
  }
  private steam(x: number, z: number) { for (const f of this.onSteam) f(spot.set(x, Math.max(0, terrainHeight(x, z)), z)); }

  /** Sets dry growth alight. Frost and damp are dried out first. Returns whether anything caught. */
  ignite(x: number, z: number, r: number, vigour = 1) {
    let lit = 0;
    this.each(x, z, r, (k) => {
      if (this.ice[k]! > 0 && !this.isSea(k)) { this.ice[k] = Math.max(0, this.ice[k]! - 1.2); this.wet[k] = Math.max(this.wet[k]!, 0.3); return; }
      if (this.wet[k]! > 0.2) { this.wet[k] = this.wet[k]! - 0.25; return; }
      if (this.fuel[k]! - this.spent[k]! < 0.15 || this.fire[k]! > 0 || this.burning.length + lit >= MAX_FIRES) return;
      this.fire[k] = 0.15; this.vigour[k] = vigour; lit++;
      this.use(k);
    });
    if (lit && !this.fires) for (const f of this.onIgnite) f(spot.set(x, terrainHeight(x, z), z));
    return lit > 0;
  }

  /** Sends current outward through connected wet ground and sea. Returns how many land cells it reached. */
  electrify(x: number, z: number, range: number) {
    const start = this.cell(x, z), queue: number[] = [], seen = new Set<number>();
    if (start < 0) return 0;
    const carries = (k: number) => (this.isSea(k) || this.wet[k]! > 0.22) && this.ice[k]! < 0.6;
    this.each(x, z, CELL * 2, (k) => { if (carries(k)) { queue.push(k); seen.add(k); } });
    let land = 0;
    for (let n = 0; n < queue.length; n++) {
      const k = queue[n]!, d = Math.hypot(this.x(k) - x, this.z(k) - z);
      this.shocked[k] = this.clock;
      if (!this.isSea(k)) { land++; this.due[k] = 0.001 + d / 26; this.use(k); }
      for (const a of AROUND) {
        const m = k + a.step;
        if (!seen.has(m) && carries(m) && Math.hypot(this.x(m) - x, this.z(m) - z) < range) { seen.add(m); queue.push(m); }
      }
    }
    return land;
  }

  reset() {
    for (const k of this.active) { this.ice[k] = this.wet[k] = this.fire[k] = this.vigour[k] = this.char[k] = this.charge[k] = this.due[k] = this.spent[k] = this.listed[k] = 0; this.pixels.fill(0, k * 4, k * 4 + 4); }
    this.active.length = this.burning.length = this.fires = 0;
    this.stale = { low: 0, high: N, left: 0, right: N - 1 }; this.texture.clearUpdateRanges();
    this.texture.needsUpdate = true;
  }

  step(dt: number) {
    this.clock += dt;
    if ((this.wait += dt) < TICK) return;
    this.wait -= TICK;
    this.advance(TICK);
  }

  private advance(dt: number) {
    if (!this.active.length) return;
    const { stale } = this;
    let fires = 0, bx = 0, bz = 0;
    this.burning.length = 0;
    const list = this.active, keep: number[] = [];
    // Neighbours that catch fire join the end of the list and are first worked on next time.
    const count = list.length;
    for (let n = 0; n < count; n++) {
      const k = list[n]!, sea = this.isSea(k);
      let ice = this.ice[k]!, wet = this.wet[k]!, fire = this.fire[k]!, charge = this.charge[k]!;
      if (ice > 0) {
        ice = Math.max(0, ice - dt * (sea ? MELT_SEA : MELT_LAND));
        // Thawing ground is left wet.
        if (!sea && ice < 1) wet = Math.max(wet, 0.5 * (1 - ice) * (ice > 0 ? 1 : 0));
      } else if (wet > 0) wet = Math.max(0, wet - dt * 0.035);
      if (fire > 0) {
        const grass = this.fuel[k]! - this.spent[k]!;
        fire = Math.min(1, fire + dt * (grass > 0.05 ? 1.5 : -0.8) - dt * this.rain * 0.9);
        this.spent[k] = this.spent[k]! + dt * 0.24 * Math.max(0, fire);
        this.char[k] = Math.min(1, this.char[k]! + dt * 0.6 * Math.max(0, fire));
        if (fire <= 0) { fire = 0; this.vigour[k] = 0; } else {
          this.burning.push(k); fires++; bx += this.x(k); bz += this.z(k);
          const v = this.vigour[k]!;
          if (fire > 0.4 && v > 0.12 && this.burning.length < MAX_FIRES) for (const a of AROUND) {
            const m = k + a.step, more = this.fuel[m]! - this.spent[m]!;
            if (this.fire[m]! > 0 || more < 0.2) continue;
            if (this.ice[m]! > 0) { this.ice[m] = Math.max(0, this.ice[m]! - dt * 0.8); this.wet[m] = Math.max(this.wet[m]!, 0.3); this.use(m); continue; }
            if (this.wet[m]! > 0.15) { this.wet[m] = this.wet[m]! - dt * 0.3; continue; }
            if (Math.random() < (dt * 1.5 * more * fire * (1 + 1.1 * (a.x * WIND.x + a.z * WIND.z) / a.length) * (1 - this.rain * 0.8)) / a.length) {
              this.fire[m] = 0.12; this.vigour[m] = v - (0.05 + Math.random() * 0.09) * a.length; this.use(m);
            }
          }
        }
      } else {
        this.spent[k] = Math.max(0, this.spent[k]! - dt * 0.02);
        this.char[k] = Math.max(0, this.char[k]! - dt * 0.018);
      }
      if (this.due[k]! > 0) { this.due[k] = this.due[k]! - dt; if (this.due[k]! <= 0) { this.due[k] = 0; charge = 1; } }
      charge = Math.max(0, charge - dt * 1.6);
      this.ice[k] = ice; this.wet[k] = wet; this.fire[k] = fire; this.charge[k] = charge;
      const p = k * 4, row = Math.floor(k / N);
      this.pixels[p] = Math.min(1, ice) * 255; this.pixels[p + 1] = wet * 255; this.pixels[p + 2] = this.char[k]! * 255; this.pixels[p + 3] = Math.max(fire, charge) * 255;
      if (row < stale.low) stale.low = row; if (row > stale.high) stale.high = row;
      const column = k - row * N;
      if (column < stale.left) stale.left = column; if (column > stale.right) stale.right = column;
      if (ice + wet + fire + charge + this.char[k]! + this.spent[k]! + this.due[k]! > 0) keep.push(k); else this.listed[k] = 0;
    }
    this.active = keep.concat(list.slice(count));
    this.fires = fires;
    if (fires) this.blaze.set(bx / fires, 0, bz / fires).setY(Math.max(0, terrainHeight(bx / fires, bz / fires)));
    // Only the rows in use go to the graphics card, one range each.
    this.texture.clearUpdateRanges();
    if (stale.high - stale.low < 90) for (let row = stale.low; row <= stale.high; row++) this.texture.addUpdateRange((row * N + stale.left) * 4, (stale.right - stale.left + 1) * 4);
    this.texture.needsUpdate = true;
  }

  /** Flames, smoke and embers for whatever burns. */
  draw(dt: number, particles: Particles) {
    if (!this.burning.length) return;
    this.flames += dt * Math.min(260, 40 + this.burning.length * 6);
    for (; this.flames > 1; this.flames--) {
      const k = this.burning[Math.floor(Math.random() * this.burning.length)]!, f = this.fire[k]!, i = Math.random();
      at.set(this.x(k) + (Math.random() - 0.5) * CELL, this.height[k]! + 0.25, this.z(k) + (Math.random() - 0.5) * CELL);
      if (i < 0.72) particles.emit({ at, count: 1, velocity: v.set(WIND.x * 0.8, 1.7 + f, WIND.z * 0.8), scatter: 0.4, life: 0.75, size: 0.7 + f * (0.5 + Math.random() * 0.7), grow: -0.2, look: 'flame', color: [1, 0.55, 0.14], alpha: 0.95, glow: 0.8 });
      else if (i < 0.86) particles.emit({ at: at.setY(at.y + 1.2), count: 1, velocity: v.set(WIND.x * 2, 2.6, WIND.z * 2), scatter: 0.5, life: 2.6, size: 1.2, grow: 2, look: 'mist', color: [0.16, 0.15, 0.16], alpha: 0.42 });
      else particles.emit({ at, count: 1, velocity: v.set(WIND.x * 2, 3.4, WIND.z * 2), scatter: 1.5, gravity: -0.5, life: 1.6, size: 0.1, look: 'spark', color: [1, 0.5, 0.12], alpha: 1, glow: 1 });
    }
  }
}
const spot = new Vector3(), at = new Vector3(), v = new Vector3();
