import { Matrix4, Quaternion, Scene, Vector3 } from 'three';
import { angleDelta, clamp, damp, lerp, smoothstep } from '../core/math';
import { KILN, LAVA } from '../world/layout';
import { crowd } from './foeShapes';
import type { Foe, Foes } from './foes';

const LINKS = 17, RING = 13.4, LAVA_Y = LAVA[LAVA.length - 1]!.y;
type Act = 'deep' | 'rise' | 'spit' | 'aim' | 'strike' | 'stuck' | 'back' | 'rain' | 'sink' | 'reel';

/** Scoria: a wyrm in a ring of lava. It swims, rears up, spits, throws itself at you, and lies stunned when it misses. */
export class Wyrm {
  act: Act = 'deep';
  private clock = 0;
  private angle = 0;
  private step = 0;
  private shots = 0;
  private from = new Vector3();
  private mark = new Vector3();
  private anchor = new Vector3();
  private body = crowd('coil', LINKS);
  private shown = 0;

  constructor(scene: Scene, private den: Foes) { this.body.mesh.count = 0; scene.add(this.body.mesh); }

  /** Curled up below, waiting. */
  reset(f: Foe) { this.go(f, 'deep', 1.4); this.angle = 2.4; this.step = 0; this.shown = 0; this.seat(); f.position.copy(this.anchor).setY(LAVA_Y - 4); }
  private go(f: Foe, act: Act, time: number) { this.act = act; this.clock = time; this.from.copy(f.position); this.shots = 0; f.charge = 0; }
  private seat() { this.anchor.set(KILN.x + Math.cos(this.angle) * RING, LAVA_Y, KILN.z + Math.sin(this.angle) * RING); }
  /** Where the head hangs when it rears, leaning in over the arena. */
  private perch(out: Vector3, time: number) { return out.set(KILN.x + Math.cos(this.angle) * (RING - 2.2) + Math.sin(time * 1.3) * 0.8, KILN.y + 5.2 + Math.sin(time * 2.1) * 0.5, KILN.z + Math.sin(this.angle) * (RING - 2.2) + Math.cos(time * 1.1) * 0.8); }

  think(f: Foe, dt: number, time: number) {
    const { den } = this, pl = den.player.position, p = f.position, inside = Math.hypot(pl.x - KILN.x, pl.z - KILN.z), ground = den.floor(p.x, p.z);
    f.flash *= Math.exp(-11 * dt); f.squash.update(dt); f.wet -= dt; f.stun = 0; f.burn = 0; f.heavy -= dt;
    f.chill = f.chill > 0 ? Math.max(0, f.chill - dt * 0.14) : Math.min(0, f.chill + dt * 0.12);
    f.buried = (this.act === 'deep' || this.act === 'rain') && p.y < LAVA_Y - 1;
    if (f.frozen > 0) { f.frozen -= dt; if (f.frozen <= 0) f.chill = -0.4; this.draw(f, time); return; }
    const pace = dt * (1 - 0.4 * clamp(f.chill, 0, 1)) * (f.heavy > 0 ? 0.75 : 1);
    if (f.mood === 'rest' || f.mood === 'home') {
      if (f.mood === 'home') { f.hp = Math.min(f.breed.hp, f.hp + dt * 260); if (f.hp >= f.breed.hp) { f.mood = 'rest'; f.calls = 0; } }
      if (this.act !== 'deep') this.go(f, 'deep', 1);
      p.lerp(v.copy(this.anchor).setY(LAVA_Y - 4), damp(3, dt));
      if (!den.calm && inside < KILN.r && Math.abs(pl.y - KILN.y) < 4) den.rouse(f);
      this.draw(f, time); return;
    }
    if (den.calm || inside > 34) { f.mood = 'home'; this.draw(f, time); return; }
    if (f.daze > 0) { if (this.act !== 'reel') this.go(f, 'reel', 0); f.daze -= dt; }
    this.clock -= pace; f.mood = 'chase';
    const face = Math.atan2(pl.x - p.x, pl.z - p.z); let turn = 5;
    f.raise = lerp(f.raise, this.act === 'rise' || this.act === 'aim' || this.act === 'strike' ? 1 : 0.1, damp(8, dt));

    switch (this.act) {
      case 'deep': case 'rain': {
        // It slides round under the crust to the far side, and the lava gives it away.
        const want = Math.atan2(pl.z - KILN.z, pl.x - KILN.x) + (this.act === 'rain' ? Math.PI : 2.2 * (this.step % 2 ? 1 : -1));
        this.angle += clamp(angleDelta(this.angle, want), -1, 1) * 2.1 * pace; this.seat();
        p.lerp(v.copy(this.anchor).setY(LAVA_Y - 4), damp(6, dt));
        if (Math.random() < dt * 40) den.particles.emit({ at: v.copy(this.anchor).setY(LAVA_Y + 0.2), count: 1, spread: 1.2, velocity: up, scatter: 2, gravity: 6, life: 0.9, size: 1.1, grow: 0.3, look: 'flame', color: [1, 0.45, 0.1], alpha: 0.9, glow: 0.8 });
        if (this.act === 'rain' && this.shots < (f.health < 0.35 ? 8 : 6) && this.clock < 3.1 - this.shots * 0.3) { this.shots++; this.erupt(f); }
        if (this.clock <= 0) { this.go(f, 'rise', 0.7); den.sound('roar', p); this.gush(this.anchor, 1); }
        break;
      }
      case 'rise': {
        const t = clamp(1 - this.clock / 0.7, 0, 1);
        p.lerpVectors(this.from, this.perch(v, time), smoothstep(0, 1, t)); p.y += Math.sin(t * Math.PI) * 1.6;
        if (this.clock <= 0) {
          f.calls = this.help(f);
          if (this.step++ % 2) { this.go(f, 'aim', 1.15); this.target(); } else this.go(f, 'spit', f.health < 0.5 ? 3.9 : 2.9);
        }
        break;
      }
      case 'spit': {
        p.lerp(this.perch(v, time), damp(4, dt));
        const due = this.clock % 1, n = f.health < 0.5 ? 2 : 1;
        f.charge = clamp((0.62 - due) / 0.5, 0, 1); f.raise = f.charge;
        if (this.clock < (f.health < 0.5 ? 3.9 : 2.9) - 0.9 - this.shots) { this.shots++; den.sound('orb', p); for (let i = -n; i <= n; i++) den.shoot(f, i * 0.24, 12.5, 1.5, true); f.squash.kick(4); }
        if (this.clock <= 0) { this.go(f, 'aim', 1.15); this.target(); }
        break;
      }
      case 'aim': {
        // Draws back while the ground shows where it will land.
        f.charge = clamp(1 - this.clock / 1.15, 0, 1);
        this.perch(v, time); v.x += Math.cos(this.angle) * 1.6 * f.charge; v.z += Math.sin(this.angle) * 1.6 * f.charge; v.y += 1.5 * f.charge; p.lerp(v, damp(6, dt));
        if (this.clock <= 0) { this.go(f, 'strike', 0.3); f.struck = false; den.sound('roar', p); }
        break;
      }
      case 'strike': {
        const t = clamp(1 - this.clock / 0.3, 0, 1); turn = 20;
        p.lerpVectors(this.from, v.copy(this.mark).setY(this.mark.y + 1.1), t * t); p.y += Math.sin(t * Math.PI) * 1.2;
        if (this.clock <= 0) { den.slam(f); f.squash.kick(-8); f.charge = 0; const again = f.health < 0.4 && this.shots === 0 && this.step % 2 === 0; this.go(f, 'stuck', again ? 0.8 : 2.1); }
        break;
      }
      case 'stuck':
        turn = 0; f.charge = 0; p.y = lerp(p.y, ground + 1, damp(8, dt)); p.x += Math.sin(time * 31) * 0.02;
        if (this.clock <= 0) this.go(f, 'back', 0.8);
        break;
      case 'reel': {
        // Beaten down on to the edge of the arena, where anyone can reach it.
        turn = 0; f.raise = 0.4; f.charge = 0;
        p.lerp(v.set(KILN.x + Math.cos(this.angle) * 7.6, KILN.y + 1, KILN.z + Math.sin(this.angle) * 7.6), damp(5, dt));
        if (Math.random() < dt * 20) den.particles.emit({ at: v.copy(p).setY(p.y + 2), count: 1, spread: 1, scatter: 0.4, life: 0.5, size: 0.34, look: 'spark', color: [1, 0.9, 0.5], alpha: 1, glow: 1 });
        if (f.daze <= 0) this.go(f, 'back', 0.8);
        break;
      }
      case 'back':
        p.lerpVectors(this.from, this.perch(v, time), smoothstep(0, 1, 1 - this.clock / 0.8));
        if (this.clock <= 0) this.go(f, 'sink', 0.6);
        break;
      case 'sink':
        p.lerpVectors(this.from, v.copy(this.anchor).setY(LAVA_Y - 4), (1 - clamp(this.clock / 0.6, 0, 1)) ** 2);
        if (this.clock <= 0) { this.gush(this.anchor, 0.7); const rain = f.health < 0.66 && this.step % 2 === 0; this.go(f, rain ? 'rain' : 'deep', rain ? 3.4 : f.health < 0.35 ? 0.9 : 1.5); }
        break;
    }
    if (turn) f.yaw += angleDelta(f.yaw, face) * damp(turn, dt);
    // Its weight hurts while it falls. Otherwise it only shoves.
    const gap = v.subVectors(pl, p).length();
    if (gap < f.radius + 0.6 && !f.buried) { if (this.act === 'strike' && !f.struck) { f.struck = true; den.strike(2, p); } else den.player.impulse.addScaledVector(v.setY(0).normalize(), 22 * dt); }
    this.draw(f, time);
  }

  private target() { const pl = this.den.player.position, l = this.den.player.velocity; this.mark.set(pl.x + l.x * 0.25, 0, pl.z + l.z * 0.25); const d = Math.hypot(this.mark.x - KILN.x, this.mark.z - KILN.z); if (d > 9.5) { this.mark.x = KILN.x + ((this.mark.x - KILN.x) * 9.5) / d; this.mark.z = KILN.z + ((this.mark.z - KILN.z) * 9.5) / d; } this.mark.y = this.den.floor(this.mark.x, this.mark.z); this.den.warn(this.mark, 5.5, 1.45); }
  /** Calls a brood of cinderlings at two thirds and at one third. */
  private help(f: Foe) {
    if (f.health > 0.68 - f.calls * 0.34) return f.calls;
    this.den.sound('roar', f.position);
    for (let i = 0; i < 3; i++) { const a = this.angle + 1.6 + i * 1.5, o = this.den.spawn('cinder', KILN.x + Math.cos(a) * 9, KILN.z + Math.sin(a) * 9, f.camp); if (o) this.den.rouse(o); }
    return f.calls + 1;
  }
  /** The floor bursts under you, or close by. */
  private erupt(f: Foe) {
    const pl = this.den.player.position, a = Math.random() * 6.28, r = this.shots % 2 ? 0 : 2 + Math.random() * 5, at = new Vector3(pl.x + Math.cos(a) * r, 0, pl.z + Math.sin(a) * r), d = Math.hypot(at.x - KILN.x, at.z - KILN.z);
    if (d > KILN.r - 1) { at.x = KILN.x + ((at.x - KILN.x) * (KILN.r - 1)) / d; at.z = KILN.z + ((at.z - KILN.z) * (KILN.r - 1)) / d; }
    at.y = this.den.floor(at.x, at.z); this.den.warn(at, 2.5, 1.05);
    this.den.after(1.05, () => { if (!f.alive) return; this.gush(at, 0.9); this.den.sound('slam', at); const q = this.den.player.position; if (Math.hypot(q.x - at.x, q.z - at.z) < 2.5 && q.y - at.y < 5) this.den.strike(1, at); });
  }
  private gush(at: Vector3, k: number) {
    const { particles } = this.den;
    particles.emit({ at: v.copy(at).setY(at.y + 0.4), count: 44 * k, spread: 0.8, velocity: v2.set(0, 9, 0), scatter: 4, gravity: 13, life: 1.1, size: 1.3, grow: 0.3, look: 'flame', color: [1, 0.44, 0.1], alpha: 0.95, glow: 0.8 });
    particles.emit({ at: v, count: 40 * k, spread: 0.6, velocity: v2.set(0, 11, 0), scatter: 6, gravity: 15, life: 1.4, size: 0.2, look: 'spark', color: [1, 0.65, 0.25], alpha: 1, glow: 1 });
  }

  /** The neck hangs in one curve from the lava to the back of the head. */
  private draw(f: Foe, time: number) {
    const { mesh, act } = this.body, p = f.position;
    this.shown = f.alive && p.y > LAVA_Y - 3.6 ? 1 : 0; mesh.visible = this.shown > 0; mesh.count = this.shown ? LINKS : 0;
    if (!this.shown) return;
    const back = v.set(Math.sin(f.yaw), 0, Math.cos(f.yaw)), low = this.anchor, rise = Math.max(1, p.y - LAVA_Y);
    b.set(low.x, LAVA_Y + rise * 0.95 + 1.2, low.z); c.copy(p).addScaledVector(back, -3.6).setY(p.y + 0.7 + (this.act === 'stuck' || this.act === 'reel' ? 2.4 : 0));
    for (let i = 0; i < LINKS; i++) {
      const t = 0.03 + (i / (LINKS - 1)) * 0.94;
      bend(t, low, b, c, p, at); bend(Math.min(1, t + 0.03), low, b, c, p, next);
      at.y -= (1 - t) * 1.6; next.y -= (0.97 - t) * 1.6; at.x += Math.sin(time * 3 + i * 0.6) * 0.16 * (1 - t); next.x += Math.sin(time * 3 + i * 0.6 + 0.36) * 0.16 * (1 - t);
      const k = lerp(1.35, 0.78, t) * (1 + 0.05 * Math.sin(time * 4 - i * 0.9));
      mesh.setMatrixAt(i, m.compose(at, q.setFromUnitVectors(ahead, next.sub(at).normalize()), scale.set(k, k, k * 1.05)));
      act.setXYZW(i, 0, f.flash, Math.max(f.charge * 0.7, 0.12 + 0.12 * Math.sin(time * 3 - i * 0.7)), f.frozen > 0 ? 1 : clamp(f.chill, 0, 1) * 0.6);
    }
    mesh.instanceMatrix.needsUpdate = true; act.needsUpdate = true;
  }
  hide() { this.body.mesh.visible = false; this.body.mesh.count = 0; }
}
const bend = (t: number, p0: Vector3, p1: Vector3, p2: Vector3, p3: Vector3, out: Vector3) => { const s = 1 - t; return out.set(0, 0, 0).addScaledVector(p0, s * s * s).addScaledVector(p1, 3 * s * s * t).addScaledVector(p2, 3 * s * t * t).addScaledVector(p3, t * t * t); };
const v = new Vector3(), v2 = new Vector3(), b = new Vector3(), c = new Vector3(), at = new Vector3(), next = new Vector3(), scale = new Vector3(), up = new Vector3(0, 2.5, 0), ahead = new Vector3(0, 0, 1), m = new Matrix4(), q = new Quaternion();
