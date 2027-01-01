import { Scene, Vector3 } from 'three';
import type { FollowCamera } from '../core/camera';
import type { PowerId } from '../core/input';
import { clamp, damp, lerp, noise2, smoothstep } from '../core/math';
import type { Creature } from '../creature/creature';
import type { Player } from '../player';
import type { Earth } from '../world/earth';
import { terrainHeight } from '../world/layout';
import { LASTING } from '../world/living';
import type { Ice } from './ice';
import type { Lightning } from './lightning';
import type { Hit, Mark } from './powers';
import type { Ripples } from './ripple';
import type { ElementWorld } from './shared';
import type { Stone } from './stone';
import { Veil } from './veil';

/** Seconds the world can be held for, and seconds to get that strength back. */
export const GRIP = 9, REGAIN = 4.5;
/** Half the width of the way through the sea, and how far it runs. */
export const WAY = 4.6, WAY_LONG = 42;
const TICK = 0.12, TEAR = 0.8, CLAP = 0.5;
const RADIUS: Record<PowerId, number> = { surge: 5, gale: 7.5, frost: 3, bolt: 2.4, ember: 4.6, star: 7.5, stone: 4 };

export type ShapeSound = 'rumble' | 'rip' | 'clap' | 'erupt' | 'fling' | 'freeze' | 'press';
/** What the hand needs from the other powers. */
export interface Tools {
  scene: Scene; earth: Earth; player: Player; camera: FollowCamera; creature: Creature; world: ElementWorld; stone: Stone; lightning: Lightning; ice: Ice; ripples: Ripples;
  emit: (kind: PowerId, at: Vector3, radius: number, dir: Vector3, damage: number, weight: Hit['weight'], id?: number) => void;
  push: (at: Vector3, radius: number, outward: number, upward: number) => void;
  after: (seconds: number, run: () => void) => void;
  flare: (at: Vector3, power: number, color: number) => void;
  locked: () => Mark | null;
  id: () => number;
}

/**
 * The open hand. While it is held the element takes hold of the world itself: the sea, the ground, and whatever lies on them.
 * Looking about steers it, and letting go finishes it.
 */
export class Shaping {
  grip = 1;
  /** How many times longer than usual it can be held. */
  span = 1;
  active: PowerId | null = null;
  /** Where the hand has hold. */
  readonly at = new Vector3();
  readonly dir = new Vector3(0, 0, 1);
  onSound: (s: ShapeSound, at: Vector3) => void = () => {};
  /** Working on the sea rather than the land. */
  wet = false;
  private age = 0;
  private tick = 0;
  private beat = 0;
  private reach = 0;
  private spent = false;
  private near = 11;
  private head = new Vector3();
  private stamp = new Vector3();
  private torn = false;
  private from = new Vector3();
  private closing: { ax: number; az: number; bx: number; bz: number; half: number; t: number; open: boolean } | null = null;
  private flood: { at: Vector3; dir: Vector3; t: number; id: number } | null = null;
  private cone: { at: Vector3; t: number } | null = null;
  private wind: Veil; private dome: Veil; private heat: Veil;

  constructor(private t: Tools) {
    this.wind = new Veil(t.scene, 'wind', 0xbfe8d4); this.dome = new Veil(t.scene, 'dome', 0x8a55ff); this.heat = new Veil(t.scene, 'heat', 0xff5a14);
    t.world.physics.onStep.push((dt) => this.step(dt));
    t.stone.onFall = (at, dir) => this.land(at, dir);
  }

  reset() { this.active = null; this.grip = 1; this.spent = false; this.closing = this.flood = this.cone = null; this.wind.reset(); this.dome.reset(); this.heat.reset(); }

  private surface(x: number, z: number) { return Math.max(terrainHeight(x, z), this.t.world.waves.sample(x, z).y); }
  /** Height of the waves alone, without what is being done to them. */
  private calm(x: number, z: number) { const { waves } = this.t.world; return waves.sample(x, z).y - waves.swell.at(x, z); }
  private isSea(x: number, z: number) { return terrainHeight(x, z) < -0.5; }

  /** Takes hold, holds on, or lets go. free: nothing else is keeping the hands busy. */
  update(dt: number, held: boolean, id: PowerId, free: boolean) {
    if (!held) this.spent = false;
    if (this.active && (!held || this.active !== id || this.grip <= 0)) { if (this.grip <= 0) this.spent = true; this.release(); }
    else if (!this.active && held && free && !this.spent && this.grip > 0.12) this.begin(id);
    this.grip = clamp(this.grip + (this.active ? -dt / (GRIP * this.span) : dt / REGAIN), 0, 1);
    if (this.active) {
      this.age += dt; this.steer(dt);
      const beat = (this.tick += dt) >= TICK;
      if (beat) this.tick = 0;
      this[this.active](dt, beat);
    }
    this.finish(dt);
    const on = this.active, a = this.at, wide = smoothstep(0, 1.1, this.age);
    this.wind.update(dt, on === 'gale', low.copy(a).setY(a.y - (this.wet ? 3.6 : 0.4)), this.wet ? 1.6 : 1, 6.2 * wide + 0.4, this.wet ? 9.5 : 7);
    this.dome.update(dt, on === 'star', low.copy(a).setY(a.y - 0.4), 7.3 * wide + 0.3, 0, 8.2 * wide + 0.3);
    this.heat.update(dt, on === 'ember', low.copy(a).setY(a.y - 0.5), 2.1 + 2 * wide, 2.6 + 2.2 * wide, 3.4);
  }

  /** Where the eye rests: looking up reaches further. */
  private steer(dt: number) {
    const { camera, player } = this.t, o = player.position, mark = this.t.locked();
    camera.forward(this.dir);
    if (mark) { v.subVectors(mark.position, o).setY(0); const d = v.length(); if (d > 1 && d < 30) { this.dir.copy(v).divideScalar(d); this.near = d; } }
    else { const p = camera.pitch - 0.26; this.near = lerp(this.near, clamp(11 - p * (p > 0 ? 9 : 21), 4.5, 24), damp(9, dt)); }
    player.aim = Math.atan2(this.dir.x, this.dir.z);
    const slow = this.active === 'ember' ? 1.5 : this.active === 'bolt' ? 7 : 5;
    this.at.x = lerp(this.at.x, o.x + this.dir.x * this.near, damp(slow, dt)); this.at.z = lerp(this.at.z, o.z + this.dir.z * this.near, damp(slow, dt));
    const calm = terrainHeight(this.at.x, this.at.z), y = this.wet || calm < 0 ? Math.max(calm, this.calm(this.at.x, this.at.z)) : calm;
    this.at.y = lerp(this.at.y, y, damp(10, dt));
  }

  private begin(id: PowerId) {
    const { camera, player, water } = { ...this.t, water: this.t.world.water }, o = player.position;
    camera.forward(this.dir); this.near = clamp(11 - (camera.pitch - 0.26) * 12, 4.5, 24);
    this.active = id; this.age = this.tick = this.beat = this.reach = 0; this.torn = false;
    this.at.set(o.x + this.dir.x * this.near, 0, o.z + this.dir.z * this.near); this.at.y = this.surface(this.at.x, this.at.z);
    this.wet = this.isSea(this.at.x, this.at.z);
    if (id === 'surge') { this.wet = false; for (let d = 0; d < 27; d += 3) this.wet ||= this.isSea(o.x + this.dir.x * d, o.z + this.dir.z * d); this.closing = null; }
    if (id === 'stone') { this.from.copy(this.at); this.wet = terrainHeight(this.at.x, this.at.z) < 0.1; }
    if (id === 'frost') { this.head.copy(o).addScaledVector(this.dir, 1.9); this.head.y = o.y - 0.9; this.stamp.copy(this.head).addScaledVector(this.dir, -9); }
    water.lead.set(0, 0);
    this.onSound(id === 'frost' ? 'freeze' : id === 'star' ? 'press' : 'rumble', this.at);
  }

  private release() {
    const id = this.active!, { player, camera, emit, push, earth, ripples, stone, lightning, after, flare } = this.t, { waves, particles } = this.t.world, at = this.at.clone(), dir = this.dir.clone(), strong = smoothstep(0.15, 1, this.age);
    this.active = null; player.aim = null;
    const shake = (n: number) => { camera.shake = Math.max(camera.shake, n); };
    switch (id) {
      case 'surge': {
        if (this.wet) { const o = player.position; this.closing = { ax: o.x - dir.x * 7, az: o.z - dir.z * 7, bx: o.x + dir.x * this.reach, bz: o.z + dir.z * this.reach, half: WAY * smoothstep(0, 0.6, this.age), t: 0, open: true }; }
        else this.flood = { at, dir, t: 0, id: this.t.id() };
        this.onSound('fling', at); break;
      }
      case 'stone': {
        if (stone.state !== 1) { if (this.wet) shake(0.3); break; }
        const mark = this.t.locked(), to = mark ? mark.position.clone() : v.copy(player.position).addScaledVector(dir, Math.max(this.near, 9)).clone();
        if (!mark) to.y = this.surface(to.x, to.z);
        stone.hurl(to); this.onSound('fling', at); player.impulse.addScaledVector(dir, -3); break;
      }
      case 'gale': {
        for (const a of this.t.world.physics.actors) if (a.body.isDynamic() && Math.hypot(a.curP.x - at.x, a.curP.z - at.z) < RADIUS.gale + 1 && a.curP.y < at.y + 9) { const k = a.body.mass() * strong, l = a.body.linvel(); a.body.applyImpulse({ x: (dir.x * 21 - l.x) * k, y: 7 * k, z: (dir.z * 21 - l.z) * k }, true); }
        emit('gale', at.clone().setY(at.y + 2.5), RADIUS.gale, dir, 48 * strong, 'big'); ripples.fire(at, 8, false); shake(0.35);
        if (this.wet) { waves.swell.kick(at.x, at.z, 3, 9 * strong); after(0.45, () => this.geyser(at, 7)); }
        for (let i = 0; i < 36; i++) { const a = i * 0.7; particles.emit({ at: v.set(at.x + Math.cos(a) * 3, at.y + 1 + (i % 9) * 0.5, at.z + Math.sin(a) * 3), count: 1, velocity: v2.copy(dir).multiplyScalar(14 + Math.random() * 9).setY(2), scatter: 2, life: 0.9, size: i % 3 ? 0.9 : 0.16, grow: 1.4, look: i % 3 ? 'mist' : 'dot', color: i % 3 ? [0.92, 1, 0.95] : [0.5, 0.66, 0.26], alpha: i % 3 ? 0.35 : 1 }); }
        this.onSound('fling', at); break;
      }
      case 'frost': {
        const h = this.head;
        emit('frost', h.clone(), 4.5, dir, 34, 'big'); this.onSound('freeze', h);
        // The crest throws up a crown, like a breaker stopped in the act.
        for (let i = 0; i < 10; i++) { const s = (i - 4.5) * 0.5; this.t.ice.needle(v.set(h.x + dir.x * (1.5 - Math.abs(s) * 0.3) - dir.z * s, h.y, h.z + dir.z * (1.5 - Math.abs(s) * 0.3) + dir.x * s)); }
        particles.emit({ at: h, count: 40, spread: 1.3, velocity: v.copy(dir).multiplyScalar(5).setY(4), scatter: 3, gravity: 9, life: 1.2, size: 0.15, look: 'spark', color: [0.78, 0.96, 1], alpha: 1, glow: 0.9 });
        break;
      }
      case 'bolt': {
        lightning.smite(at); emit('bolt', at, 5.5, dir, 62 * strong, 'big'); push(at, 7, 8, 7); shake(0.7); flare(at, 3, 0xbfd4ff);
        if (this.wet) { waves.swell.kick(at.x, at.z, 3.2, 13 * strong); this.geyser(at, 9); } else if (strong > 0.4) { earth.crater(at.x, at.z, 3, 2.1, 0.95); this.debris(at, 7, 'earth'); }
        this.onSound('erupt', at); break;
      }
      case 'ember': {
        const big = smoothstep(0.3, 1.9, this.age);
        for (const [i, wait] of [0, 0.16, 0.34].entries()) after(wait, () => {
          const top = at.clone().setY(at.y + 0.6);
          emit('ember', top, 4 + 2.6 * big, dir, (i ? 18 : 58) * big, 'big'); shake(0.75 - i * 0.2); flare(top, 3.2, 0xff8a3a);
          particles.emit({ at: top, count: 46, spread: 1.2, velocity: v.set(0, 13 + 5 * big, 0), scatter: 4.5, gravity: 13, life: 1.5, size: 1, grow: 0.5, look: 'flame', color: [1, 0.46, 0.1], alpha: 0.95, glow: 0.85 });
          particles.emit({ at: top, count: 40, spread: 1, velocity: v.set(0, 15, 0), scatter: 7, gravity: 14, life: 1.8, size: 0.2, look: 'spark', color: [1, 0.72, 0.28], alpha: 1, glow: 1 });
          if (!this.wet) for (let n = 0; n < 4; n++) { const a = Math.random() * 6.28, f = 3 + Math.random() * 6; this.t.world.chunks.toss('magma', v.set(top.x + Math.cos(a), top.y + 1, top.z + Math.sin(a)), v2.set(Math.cos(a) * f, 10 + Math.random() * 7, Math.sin(a) * f), 0.35 + Math.random() * 0.4); }
        });
        push(at, 8, 8, 8); this.onSound('erupt', at);
        if (this.wet) { waves.swell.kick(at.x, at.z, 3.6, 17 * big); after(0.2, () => this.geyser(at, 13)); this.steam(at, 26, 4); } else if (big > 0.35) this.cone = { at, t: 0 };
        break;
      }
      case 'star': {
        const k = smoothstep(0.2, 1.5, this.age), ground0 = at.clone().setY(this.surface(at.x, at.z));
        for (const a of this.t.world.physics.actors) if (a.body.isDynamic() && a.curP.distanceTo(at) < 9) { const l = a.body.linvel(), n = a.body.mass(); a.body.applyImpulse({ x: -l.x * n, y: (-22 - l.y) * n * k, z: -l.z * n }, true); }
        this.onSound('press', at);
        after(0.14, () => {
          emit('star', at.clone().setY(at.y + 1), 7.5, dir, 78 * k, 'big'); shake(0.95 * k); flare(ground0, 3, 0xa070ff); ripples.fire(ground0, 10, this.wet);
          if (this.wet) { waves.swell.kick(at.x, at.z, 4.5, -19 * k); after(0.5, () => this.geyser(at, 9)); } else { earth.crater(at.x, at.z, 3 + 2 * k, 3.6 * k); this.debris(at, 8, 'earth'); push(at, 9, 6, 7); }
          particles.emit({ at, count: 80, scatter: 11, life: 0.9, size: 0.22, look: 'spark', color: [0.8, 0.62, 1], alpha: 1, glow: 1 }); this.onSound('erupt', at);
        });
        break;
      }
    }
  }

  /** What goes on after the hand has let go. */
  private finish(dt: number) {
    const { player, emit, push, camera, ripples, earth } = this.t, { waves, particles, living } = this.t.world;
    const c = this.closing;
    if (c) {
      const was = c.t;
      c.t += dt;
      const w = c.half * (1 - (c.t / CLAP) ** 1.7), dx = c.bx - c.ax, dz = c.bz - c.az, len = Math.hypot(dx, dz) || 1, ux = dx / len, uz = dz / len;
      if (c.t < CLAP) { waves.swell.close(c.ax, c.az, c.bx, c.bz, c.half, Math.max(0, w), 1 - Math.exp(-26 * dt)); this.lips(c.ax, c.az, ux, uz, len, Math.max(0.4, w), 5, 1); }
      else if (was < CLAP) {
        // The walls meet: a ridge of white water leaps up along the whole seam.
        const id = this.t.id(), p = player.position, along = (p.x - c.ax) * ux + (p.z - c.az) * uz, off = Math.abs((p.x - c.ax) * uz - (p.z - c.az) * ux);
        camera.shake = Math.max(camera.shake, 0.85); this.onSound('clap', p);
        for (let d = 3; d < len; d += 5) { const x = c.ax + ux * d, z = c.az + uz * d; if (!this.isSea(x, z)) continue; waves.swell.kick(x, z, 3, 7.5); const at = new Vector3(x, this.calm(x, z), z); this.geyser(at, 5 + Math.random() * 6); emit('surge', at, 6.5, this.dir.clone(), 52, 'big', id); push(at, 6, 4, 9); }
        if (along > 0 && along < len && off < c.half + 1 && this.isSea(p.x, p.z)) player.launch(12);
        this.closing = null;
      }
    }
    const f = this.flood;
    if (f) {
      // What was carried over land is let go as a flood that runs on ahead.
      f.t += dt / 1.15;
      const k = Math.min(1, f.t), r = lerp(4.6, 9.5, 1 - (1 - k) ** 2), high = 3.5 * (1 - k) ** 1.2 + 0.25;
      f.at.addScaledVector(f.dir, 15 * (1 - k * 0.6) * dt);
      if (k < 1) { this.mound(f.at.x, f.at.z, r, high, 1 - Math.exp(-14 * dt)); if ((this.beat += dt) > 0.1) { this.beat = 0; f.at.y = terrainHeight(f.at.x, f.at.z) + 1; emit('surge', f.at.clone(), r, f.dir, 46, 'big', f.id); push(f.at, r, 3, 3); living.soak(f.at.x, f.at.z, r, 0.7); earth.quench(f.at.x, f.at.z, r, 0.6); particles.emit({ at: f.at, count: 24, spread: r * 0.6, velocity: v.copy(f.dir).multiplyScalar(8).setY(4), scatter: 3, gravity: 12, life: 0.8, size: 0.19, look: 'drop', color: [0.84, 0.98, 1], alpha: 0.95 }); } }
      else { ripples.fire(f.at, 6, true); this.flood = null; }
    }
    const n = this.cone;
    if (n) {
      // Thrown rock piles up round the mouth: a small volcano, glowing at the heart until it cools.
      n.t += dt;
      earth.mould(n.at.x, n.at.z, 6.2, 1 - Math.exp(-5 * dt), (d) => { const q = d + (noise2(n.at.x + d * 9, n.at.z) - 0.5) * 0.1; return 2.7 * (1 - smoothstep(0.2, 1, q)) - 2.3 * (1 - smoothstep(0.02, 0.34, q)); }, 1);
      earth.heat(n.at.x, n.at.z, 2.9, 1);
      if (Math.random() < 0.6) particles.emit({ at: v.copy(n.at).setY(terrainHeight(n.at.x, n.at.z) + 0.3), count: 2, spread: 0.7, velocity: v2.set(0, 4, 0), scatter: 1.5, gravity: 4, life: 1, size: 0.15, look: 'spark', color: [1, 0.6, 0.2], alpha: 1, glow: 1 });
      if (n.t > 1.1) this.cone = null;
    }
    // The fine part of the sea's surface goes where the work is.
    const { water } = this.t.world, lead = waves.swell.active ? (this.active === 'surge' || this.closing ? 17 : 11) : 0;
    water.lead.x = lerp(water.lead.x, this.dir.x * lead, damp(3, dt)); water.lead.y = lerp(water.lead.y, this.dir.z * lead, damp(3, dt));
  }

  // --- Water: the sea stands back, or a piece of it is carried inland.

  private surge(dt: number, beat: boolean) {
    const { player, camera } = this.t, { waves, living } = this.t.world, o = player.position, d = this.dir;
    if (!this.wet) {
      const r = 4.6 * smoothstep(0, 0.9, this.age) + 0.8;
      this.mound(this.at.x, this.at.z, r, 3.6 * smoothstep(0, 1.1, this.age) + 0.25 * Math.sin(this.age * 5), 1 - Math.exp(-11 * dt));
      if (!beat) return;
      this.t.emit('surge', this.at.clone().setY(this.at.y + 1.5), r, d, 5, 'stream'); living.soak(this.at.x, this.at.z, r, 0.5); if (this.t.earth.quench(this.at.x, this.at.z, r, 0.5) > 0.5) this.steam(this.at, 3, r * 0.6);
      this.t.world.particles.emit({ at: v.copy(this.at).setY(this.at.y + 2), count: 9, spread: r * 0.7, velocity: v2.set(0, 3, 0), scatter: 2.4, gravity: 11, life: 0.8, size: 0.16, look: 'drop', color: [0.84, 0.98, 1], alpha: 0.95 });
      return;
    }
    this.reach = Math.min(WAY_LONG, Math.max(this.reach, 4) + 34 * dt);
    const half = WAY * smoothstep(0, 0.7, this.age), ax = o.x - d.x * 7, az = o.z - d.z * 7;
    waves.swell.part(ax, az, o.x + d.x * this.reach, o.z + d.z * this.reach, half, 1 - Math.exp(-7.5 * dt));
    this.lips(ax, az, d.x, d.z, this.reach + 7, half + 0.6, 3, 0.55);
    camera.shake = Math.max(camera.shake, 0.16 * (1 - smoothstep(0.6, 2, this.age)) + 0.05);
  }
  /** A hill of water lying on whatever is there. */
  private mound(x: number, z: number, r: number, high: number, k: number) {
    const { swell } = this.t.world.waves, calm = this.calm(x, z);
    swell.form(x, z, r + 1, k, (d, bed) => { const q = Math.min(1, (d * (r + 1)) / r), h = high * Math.sqrt(Math.max(0, 1 - q * q)); return bed > 0.4 ? (q < 1 ? bed - calm + h : bed - calm - 1.2) : h * 1.2; }, true);
  }
  /** Spray that streams off two standing edges. */
  private lips(ax: number, az: number, ux: number, uz: number, len: number, half: number, n: number, force: number) {
    const { particles } = this.t.world;
    for (let i = 0; i < n; i++) {
      const t = Math.random() * len, s = Math.random() < 0.5 ? 1 : -1, x = ax + ux * t - uz * half * s, z = az + uz * t + ux * half * s;
      if (!this.isSea(x, z)) continue;
      v.set(x - uz * s * 1.1, this.calm(x, z) + 1, z + ux * s * 1.1);
      particles.emit({ at: v, count: 3, spread: 0.4, velocity: v2.set(uz * s * 2.5, 2 + 4 * force, -ux * s * 2.5), scatter: 1.1, gravity: 11, life: 1, size: 0.17, look: 'drop', color: [0.86, 0.98, 1], alpha: 0.95 });
      if (i % 2) particles.emit({ at: v, count: 1, spread: 0.6, velocity: v2.set(uz * s * 1.5, 1, -ux * s * 1.5), scatter: 0.5, life: 1.3, size: 1.1, grow: 1.4, look: 'mist', color: [0.93, 0.99, 1], alpha: 0.24 });
    }
  }
  private geyser(at: Vector3, high: number) {
    const { particles } = this.t.world;
    v.set(at.x, this.surface(at.x, at.z) + 0.3, at.z);
    particles.emit({ at: v, count: 34, spread: 1.2, velocity: v2.set(0, high * 1.25, 0), scatter: 3.6, gravity: 13, life: 1.5, size: 0.24, look: 'drop', color: [0.88, 0.99, 1], alpha: 0.95 });
    particles.emit({ at: v, count: 8, spread: 1.4, velocity: v2.set(0, high * 0.7, 0), scatter: 2, gravity: 4, life: 1.7, size: 1.7, grow: 1.5, look: 'mist', color: [0.94, 0.99, 1], alpha: 0.42 });
  }
  private steam(at: Vector3, n: number, wide: number) { this.t.world.particles.emit({ at: v.copy(at).setY(this.surface(at.x, at.z) + 0.6), count: n, spread: wide, velocity: v2.set(0, 3.4, 0), scatter: 1.4, life: 2, size: 1.7, grow: 1.9, look: 'mist', color: [0.96, 0.98, 1], alpha: 0.4 }); }

  // --- Earth: a clod torn out and thrown, or the sea bed raised as a road.

  private stone(dt: number, beat: boolean) {
    const { earth, camera, stone, emit, player } = this.t, { waves, particles, chunks } = this.t.world, at = this.at;
    if (this.wet) {
      earth.mould(at.x, at.z, 4.6, 1 - Math.exp(-3.6 * dt), (d, was, base, x, z) => { const to = (1.25 + (noise2(x * 0.5 + 3, z * 0.5) - 0.5) * 1.1 - base) * (1 - smoothstep(0.5, 1, d)); return to > was ? to : null; }, 0.9);
      camera.shake = Math.max(camera.shake, 0.17);
      if (!beat) return;
      const shallow = terrainHeight(at.x, at.z);
      if (this.isSea(at.x, at.z)) waves.swell.kick(at.x, at.z, 3.4, 2.6);
      v.set(at.x, Math.max(shallow, 0) + 0.3, at.z);
      particles.emit({ at: v, count: 12, spread: 2.4, velocity: v2.set(0, 5, 0), scatter: 2.6, gravity: 12, life: 0.9, size: 0.2, look: 'drop', color: [0.8, 0.9, 0.86], alpha: 0.95 });
      particles.emit({ at: v, count: 6, spread: 2.2, velocity: v2.set(0, 4, 0), scatter: 2.6, gravity: 12, life: 0.9, size: 0.2, look: 'dot', color: [0.44, 0.38, 0.27], alpha: 1 });
      emit('stone', v.clone(), 3.6, this.dir, 4, 'stream');
      return;
    }
    const f = this.from;
    if (!this.torn) {
      // First it swells and cracks where you first took hold.
      const k = this.age / TEAR;
      earth.mould(f.x, f.z, 4, 1 - Math.exp(-7 * dt), (d, was, _b, x, z) => { const to = 1.7 * k * (1 - d * d) * (0.72 + 0.56 * noise2(x * 1.3 + 5, z * 1.3)); return to > was ? to : null; }, 0.55 * k);
      camera.shake = Math.max(camera.shake, 0.14 + 0.2 * k);
      if (beat) { particles.emit({ at: v.copy(f).setY(terrainHeight(f.x, f.z) + 0.2), count: 10, spread: 2.4, velocity: v2.set(0, 2.5 + 2 * k, 0), scatter: 1.6, gravity: 12, life: 0.7, size: 0.16, look: 'dot', color: [0.36, 0.25, 0.15], alpha: 1 }); this.dust(f, 2, 2.6); }
      if (k < 1) return;
      this.torn = true;
      const top = terrainHeight(f.x, f.z);
      earth.crater(f.x, f.z, 3.5, 3.1 + Math.max(0, earth.offset(f.x, f.z))); stone.lift(v.set(f.x, top + 0.3, f.z));
      emit('stone', f.clone(), 4.2, this.dir, 26, 'burst'); this.t.push(f, 5, 4, 6); this.debris(f, 6, 'earth'); this.dust(f, 16, 3); camera.shake = Math.max(camera.shake, 0.6); this.onSound('rip', f);
    }
    const d = clamp(this.near, 5, 9), o = player.position;
    stone.carry(dt, v.set(o.x + this.dir.x * d, Math.max(o.y + 3.3, this.surface(o.x + this.dir.x * d, o.z + this.dir.z * d) + 3) + 0.25 * Math.sin(this.age * 2.3), o.z + this.dir.z * d));
    if (beat && Math.random() < 0.12 && chunks) this.dust(this.t.stone.clod.position, 1, 0.8);
  }
  /** The clod lands, and the ground shows it. */
  private land(at: Vector3, dir: Vector3) {
    const { earth, emit, push, camera, ripples } = this.t, { waves } = this.t.world, sea = this.isSea(at.x, at.z), low0 = at.y - terrainHeight(at.x, at.z) < 2.5;
    emit('stone', at, 5.2, dir, 84, 'big'); push(at, 7, 8, 7); camera.shake = Math.max(camera.shake, 0.75);
    if (sea) { waves.swell.kick(at.x, at.z, 3.4, -16); this.geyser(at, 10); this.t.after(0.5, () => { waves.swell.kick(at.x, at.z, 2.4, 9); }); }
    else { if (low0) earth.crater(at.x, at.z, 2.9, 2); ripples.fire(at.clone().setY(at.y - 0.6), 6, false); this.dust(at, 18, 2); }
    this.debris(at, 10, 'earth'); this.onSound(sea ? 'clap' : 'erupt', at);
  }
  private debris(at: Vector3, n: number, kind: 'earth' | 'ice') {
    const y = this.surface(at.x, at.z);
    for (let i = 0; i < n; i++) { const a = Math.random() * 6.28, f = 2.5 + Math.random() * 5; this.t.world.chunks.toss(kind, v.set(at.x + Math.cos(a) * 1.2, y + 0.8, at.z + Math.sin(a) * 1.2), v2.set(Math.cos(a) * f, 6 + Math.random() * 6, Math.sin(a) * f), 0.25 + Math.random() * 0.42); }
    this.t.world.particles.emit({ at: v.set(at.x, y + 0.4, at.z), count: 44, spread: 1.6, velocity: v2.set(0, 7, 0), scatter: 5, gravity: 14, life: 1.2, size: 0.19, look: 'dot', color: [0.36, 0.25, 0.15], alpha: 1 });
  }
  private dust(at: Vector3, n: number, wide: number) { this.t.world.particles.emit({ at: v.copy(at).setY(at.y + 0.4), count: n, spread: wide, velocity: v2.set(0, 1.5, 0), scatter: 2, life: 1.7, size: 1.4, grow: 1.7, look: 'mist', color: [0.66, 0.56, 0.42], alpha: 0.36 }); }

  // --- Wind: a bowl pressed into the sea, a scour across the land, and everything loose going round.

  private gale(dt: number, beat: boolean) {
    const { earth, emit } = this.t, { waves, particles } = this.t.world, at = this.at, k = smoothstep(0, 1.2, this.age), t = this.age;
    this.wet = this.isSea(at.x, at.z);
    if (this.wet) waves.swell.form(at.x, at.z, 9, 1 - Math.exp(-6 * dt), (d, bed, _n, x, z) => { const a = Math.atan2(z - at.z, x - at.x); return Math.max(bed - 1.2, -5.6 * k * (1 - smoothstep(0.08, 0.74, d))) + 1.7 * k * Math.exp(-(((d - 0.8 - 0.05 * Math.sin(a * 2 + t * 5)) / 0.13) ** 2)) * (1 + 0.45 * Math.sin(a * 3 + t * 6)); });
    else earth.mould(at.x, at.z, 4.2, 1 - Math.exp(-1.5 * k * dt), (d, was) => { const to = -1.15 * (1 - smoothstep(0.1, 1, d)); return to < was ? to : null; }, 0.75);
    for (let i = 0; i < (this.wet ? 4 : 7); i++) {
      const h = Math.random() * 4.5, a = Math.random() * 6.28, r = this.wet ? 3.5 + Math.random() * 3.6 : 1.6 + h * 0.75 + Math.random() * 1.2, fast = 11;
      v.set(at.x + Math.cos(a) * r, at.y + (this.wet ? 0.6 : 0.2) + h * 0.5, at.z + Math.sin(a) * r); v2.set(-Math.sin(a) * fast, 2.2, Math.cos(a) * fast);
      if (i === 0 || (!this.wet && i < 3)) particles.emit({ at: v, count: 1, velocity: v2, scatter: 0.8, life: 0.8, size: this.wet ? 0.9 : 1.2, grow: 1.3, look: 'mist', color: this.wet ? [0.93, 0.99, 1] : i ? [0.66, 0.55, 0.38] : [0.9, 0.93, 0.84], alpha: this.wet ? 0.3 : 0.42 });
      else if (this.wet) particles.emit({ at: v, count: 2, velocity: v2.setY(4), scatter: 1, gravity: 7, life: 0.9, size: 0.17, look: 'drop', color: [0.86, 0.98, 1], alpha: 0.95 });
      else particles.emit({ at: v, count: 1, velocity: v2, scatter: 1, gravity: -1, life: 0.9, size: i % 2 ? 0.24 : 0.16, look: 'dot', color: i % 2 ? [0.36, 0.6, 0.2] : [0.45, 0.33, 0.2], alpha: 1 });
    }
    if (beat) emit('gale', v.copy(at).setY(at.y + 2).clone(), 6.5, STILL, 3.2, 'stream');
  }

  // --- Ice: a wave that freezes as it climbs, and stays to be walked on.

  private frost(dt: number, beat: boolean) {
    const { earth, player, camera, emit } = this.t, { waves, living, particles } = this.t.world, h = this.head, d = this.dir, climb = clamp(0.2 - (camera.pitch - 0.26) * 1.1, -0.35, 0.62);
    const ahead = Math.hypot(h.x - player.position.x, h.z - player.position.z), pace = 9.5 * (1 - smoothstep(20, 27, ahead));
    h.addScaledVector(d, pace * dt); h.y = clamp(h.y + climb * pace * dt, 0.5, 26);
    const bed = terrainHeight(h.x, h.z), base = bed > 0.3 ? bed : 0;
    h.y = clamp(h.y, base + 0.3, base + 12);
    if (Math.random() < 0.8) { v.copy(h).addScaledVector(d, 1.5); particles.emit({ at: v, count: 2, spread: 1.2, velocity: v2.copy(d).multiplyScalar(4).setY(1.5), scatter: 1.2, life: 1.3, size: 1, grow: 1.4, look: 'mist', color: [0.87, 0.97, 1], alpha: 0.32 }); particles.emit({ at: v, count: 4, spread: 1.4, velocity: v2.setY(3), scatter: 1.8, gravity: 6, life: 1, size: 0.11, look: 'spark', color: [0.75, 0.95, 1], alpha: 1, glow: 1 }); }
    if (beat) emit('frost', h.clone(), 3, d, 3.4, 'stream');
    if (h.distanceTo(this.stamp) < 0.7) return;
    this.stamp.copy(h);
    const x = h.x, z = h.z, wave = this.calm(x, z);
    if (bed < 0.45) {
      waves.swell.form(x, z, 4.4, 1, (q, b, now) => { if (b > 0.4) return null; const to = (h.y - wave) * (1 - smoothstep(0.55, 1, q)) + 0.02; return to > now ? to : q < 0.55 ? now : null; }, false, true);
      if ((this.beat += 1) % 9 === 1) waves.addIce(x, z, 8, 27);
    }
    earth.mould(x, z, 3.9, 1, (q, was, b) => { if (b < 0.3) return null; const to = (h.y - b) * (1 - smoothstep(0.55, 1, q)); return to > was ? to : null; }, 0.12);
    living.freeze(x, z, 4.3, 1, (near) => LASTING * smoothstep(0.02, 0.4, near) + 0.5);
    if (Math.random() < 0.55) { const s = Math.random() < 0.5 ? 1 : -1; this.t.ice.needle(v.set(x - d.z * 2.3 * s, h.y - 0.5, z + d.x * 2.3 * s)); }
  }

  // --- Lightning: a bolt that stays, and writes on the ground.

  private bolt(_dt: number, beat: boolean) {
    const { earth, emit, lightning, flare, camera } = this.t, { waves, living, particles } = this.t.world, at = this.at;
    this.wet = this.isSea(at.x, at.z);
    const y = this.surface(at.x, at.z);
    if ((this.beat += _dt) > 0.04) {
      this.beat = 0; const a = Math.random() * 6.28;
      low.set(at.x + Math.sin(this.age * 3) * 4, y + 38, at.z + Math.cos(this.age * 2.3) * 4); ground.set(at.x, y, at.z);
      lightning.arc(low, ground, 1.15, 1.6, 0.07, 0.12); lightning.arc(low, ground, 0.4, 1.2, 0.06, 0.2);
      lightning.arc(ground, v.set(at.x + Math.cos(a) * 4, y + 0.3, at.z + Math.sin(a) * 4), 0.35, 1.2, 0.08, 0.3);
      if (Math.random() < 0.5) lightning.arc(this.t.creature.hand, ground, 0.25, 0.8, 0.07, 0.2);
      particles.emit({ at: ground, count: 5, spread: 0.3, velocity: v2.set(0, 6, 0), scatter: 5.5, gravity: 15, life: 0.7, size: 0.17, look: 'spark', color: this.wet ? [0.7, 0.9, 1] : [1, 0.85, 0.55], alpha: 1, glow: 1 });
    }
    flare(ground, 2.2, 0xa9c6ff); camera.shake = Math.max(camera.shake, 0.2);
    if (!beat) return;
    emit('bolt', new Vector3(at.x, y + 0.6, at.z), RADIUS.bolt, this.dir, 6.2, 'stream');
    if (this.wet) { waves.swell.kick(at.x, at.z, 2.1, 5); this.steam(at, 2, 1.4); if (living.electrify(at.x, at.z, 9) > 3) emit('bolt', ground.clone(), 7, this.dir, 2, 'stream'); return; }
    if (this.t.ice.shatter(at, 3.4, 0.5)) return;
    earth.mould(at.x, at.z, 2.5, 0.5, (d, was) => { const to = -1.3 * (1 - smoothstep(0.1, 0.8, d)) + 0.35 * Math.exp(-(((d - 0.85) / 0.12) ** 2)); return to < was || d > 0.7 ? to : null; }, 1);
    earth.heat(at.x, at.z, 2.1, 0.85); if (Math.random() < 0.05) living.ignite(at.x, at.z, 2.6, 0.3); if (Math.random() < 0.4) this.dust(at, 1, 0.8);
  }

  // --- Fire: the ground melts under the hand, and then it blows.

  private ember(dt: number, beat: boolean) {
    const { earth, emit, flare } = this.t, { waves, living, particles } = this.t.world, at = this.at, k = smoothstep(0, 2.1, this.age), r = 1.9 + 2.9 * k;
    this.wet = this.isSea(at.x, at.z);
    flare(at, 1.2 + k, 0xff7a2a);
    if (this.wet) {
      waves.swell.form(at.x, at.z, 7, 1 - Math.exp(-5 * dt), (d, bed) => Math.max(bed - 1.2, -4.8 * k * (1 - smoothstep(0.1, 0.8, d))) + 0.9 * Math.exp(-(((d - 0.88) / 0.12) ** 2)) + 0.35 * Math.sin(d * 21 - this.age * 15) * k);
      if (beat) { this.steam(at, 7, r); living.melt(at.x, at.z, r + 2, 0.5); emit('ember', at.clone(), r, this.dir, 4.4, 'stream'); particles.emit({ at, count: 12, spread: r, velocity: v.set(0, 5, 0), scatter: 2, gravity: 11, life: 0.8, size: 0.18, look: 'drop', color: [0.9, 0.97, 1], alpha: 0.9 }); }
      return;
    }
    earth.mould(at.x, at.z, r * 1.35, 1 - Math.exp(-2.6 * dt), (d, was) => { const q = d * 1.35, to = -2.1 * k * (1 - smoothstep(0.45, 1, q)) + 0.5 * k * Math.exp(-(((q - 1.12) / 0.13) ** 2)); return q > 0.95 || to < was ? to : null; }, 1);
    earth.heat(at.x, at.z, r * 1.05, smoothstep(0, 0.8, this.age));
    const y = terrainHeight(at.x, at.z);
    for (let i = 0; i < 2; i++) { const a = Math.random() * 6.28, q = Math.random() * r * 0.8; v.set(at.x + Math.cos(a) * q, y + 0.3, at.z + Math.sin(a) * q); particles.emit({ at: v, count: 1, velocity: v2.set(0, 2.6, 0), scatter: 0.8, gravity: -1, life: 0.8, size: 1, grow: 0.5, look: 'flame', color: [1, 0.44, 0.1], alpha: 0.8, glow: 0.7 }); particles.emit({ at: v, count: 1, velocity: v2.set(0, 5, 0), scatter: 1.5, gravity: 3, life: 1.3, size: 0.13, look: 'spark', color: [1, 0.7, 0.28], alpha: 1, glow: 1 }); }
    if (!beat) return;
    emit('ember', at.clone().setY(y + 0.5), r, this.dir, 4.6, 'stream');
    if (Math.random() < 0.05) living.ignite(at.x, at.z, r * 1.25, 0.3);
  }

  // --- Space: weight is taken away, and then given back all at once.

  private star(dt: number, beat: boolean) {
    const { earth, emit, flare } = this.t, { waves, particles, chunks } = this.t.world, at = this.at, k = smoothstep(0, 1.5, this.age);
    this.wet = this.isSea(at.x, at.z);
    flare(v.copy(at).setY(at.y + 2), 1.3, 0xa070ff);
    if (this.wet) waves.swell.form(at.x, at.z, 7.5, 1 - Math.exp(-4 * dt), (d, _b, _n, x, z) => 6.4 * k * (1 - smoothstep(0.05, 0.8, d)) * (0.86 + 0.28 * noise2(x * 0.5 + this.age, z * 0.5)) - 1.2 * k * Math.exp(-(((d - 0.9) / 0.1) ** 2)));
    else earth.mould(at.x, at.z, 4.6, 1 - Math.exp(-3 * dt), (d, was, _b, x, z) => { const to = 2.5 * k * (1 - smoothstep(0.55, 0.95, d + (noise2(x * 0.9 + 2, z * 0.9) - 0.5) * 0.35)); return to > was ? to : null; }, 0.8);
    if (beat) {
      emit('star', v.copy(at).setY(at.y + 2).clone(), 6.6, this.dir, 3.4, 'stream');
      if (!this.wet && this.age < 1.6 && Math.random() < 0.55) { const a = Math.random() * 6.28, r = 2 + Math.random() * 2.5; chunks.toss('earth', v.set(at.x + Math.cos(a) * r, this.surface(at.x, at.z) + 0.6, at.z + Math.sin(a) * r), v2.set(0, 3, 0), 0.25 + Math.random() * 0.4); }
    }
    for (let i = 0; i < 3; i++) { const a = Math.random() * 6.28, r = Math.sqrt(Math.random()) * 6; v.set(at.x + Math.cos(a) * r, at.y + 0.2, at.z + Math.sin(a) * r); if (this.wet && i) particles.emit({ at: v, count: 2, velocity: v2.set(0, 2.4, 0), scatter: 0.5, gravity: -0.6, life: 1.9, size: 0.2, look: 'drop', color: [0.84, 0.94, 1], alpha: 0.95 }); else particles.emit({ at: v, count: 1, velocity: v2.set(0, 2, 0), scatter: 0.3, gravity: -0.5, life: 1.8, size: i ? 0.13 : 0.16, look: i ? 'dot' : 'spark', color: i ? [0.42, 0.32, 0.22] : [0.78, 0.6, 1], alpha: 1, glow: i ? 0 : 1 }); }
  }

  /** How the air or the lack of weight carries a foe here. Returns how firmly. */
  flow(p: Vector3, out: Vector3) {
    const id = this.active;
    if (id !== 'gale' && id !== 'star' && !(id === 'surge' && !this.wet)) return 0;
    const dx = p.x - this.at.x, dz = p.z - this.at.z, d = Math.hypot(dx, dz), r = RADIUS[id];
    if (d > r || p.y > this.at.y + 10) return 0;
    const k = smoothstep(r, r * 0.6, d) * smoothstep(0, 0.6, this.age), n = d || 1;
    if (id === 'gale') out.set((-dz / n) * 8 - (dx / n) * (d - 3.6) * 3, (this.at.y + 3.4 - p.y) * 2, (dx / n) * 8 - (dz / n) * (d - 3.6) * 3);
    else if (id === 'star') out.set(-dx * 0.25, (this.at.y + 4.2 + Math.sin(this.age * 2 + p.x) * 0.5 - p.y) * 1.5, -dz * 0.25);
    else out.set(-dx * 3, (this.at.y + 1.6 - p.y) * 3, -dz * 3);
    return k * 0.9;
  }
  /** The same for loose things, at the physics rate. */
  private step(dt: number) {
    if (this.active !== 'gale' && this.active !== 'star' && !(this.active === 'surge' && !this.wet)) return;
    for (const a of this.t.world.physics.actors) {
      if (!a.body.isDynamic()) continue;
      const k = this.flow(a.curP, air);
      if (!k) continue;
      const l = a.body.linvel(), m = a.body.mass(), g = this.active === 'surge' ? 5 : 4;
      a.body.applyImpulse({ x: (air.x - l.x) * m * g * k * dt, y: ((air.y - l.y) * g * k + 18 * k) * m * dt, z: (air.z - l.z) * m * g * k * dt }, true);
    }
  }
}
const STILL = new Vector3(0, 0.05, 0), v = new Vector3(), v2 = new Vector3(), low = new Vector3(), ground = new Vector3(), air = new Vector3();
