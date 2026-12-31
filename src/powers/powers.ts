import { Vector3 } from 'three';
import type { FollowCamera } from '../core/camera';
import { POWER_IDS, type PowerId } from '../core/input';
import type { Physics } from '../physics';
import type { Player } from '../player';
import { terrainHeight } from '../world/layout';
import type { Particles } from '../world/particles';
import type { Sky } from '../world/sky';
import type { Water } from '../world/water';
import { WaveField, type Surge } from '../world/waves';
import { Floes } from './floes';
import type { Fx } from './fx';

export const COOLDOWN: Record<PowerId, number> = { surge: 4.5, gale: 2.2, frost: 5, bolt: 2.6 };

/** What a power did, for anything that wants to react. Cones have a direction and a cosine limit. */
export interface Hit {
  id: number; kind: PowerId; at: Vector3; radius: number; dir: Vector3; cos: number;
  /** Electricity in the water: reaches only things touching the sea. */
  conducted: boolean;
}

export function reaches(h: Hit, p: Vector3, radius = 0) {
  const dx = p.x - h.at.x, dy = p.y - h.at.y, dz = p.z - h.at.z, d = Math.hypot(dx, dy, dz);
  if (d > h.radius + radius) return false;
  if (h.cos <= -1 || d < radius + 2) return true;
  return (dx * h.dir.x + dy * h.dir.y + dz * h.dir.z) / d > h.cos;
}

export interface Aimable { position: Vector3; priority: number }

export interface PowerWorld {
  physics: Physics; player: Player; camera: FollowCamera; waves: WaveField; water: Water; particles: Particles; sky: Sky; fx: Fx; floes: Floes;
}

interface Wave { surge: Surge; id: number; next: number }

export class Powers {
  ready: Record<PowerId, number> = { surge: 1, gale: 1, frost: 1, bolt: 1 };
  /** Subscribers get every hit; ids repeat while one surge sweeps, so that targets can count it once. */
  onHit: ((h: Hit) => void)[] = [];
  onCast: ((id: PowerId, dir: Vector3) => void)[] = [];
  /** Things lightning seeks. */
  aimables: (() => Iterable<Aimable>)[] = [];
  private nextId = 1;
  private sweeps: Wave[] = [];

  constructor(private w: PowerWorld) {}

  reset() { for (const id of POWER_IDS) this.ready[id] = 1; this.sweeps.length = 0; }

  cast(id: PowerId, stick: { x: number; z: number }) {
    if (this.ready[id] < 1) return false;
    const { player, camera } = this.w;
    const dir = Math.hypot(stick.x, stick.z) > 0.25 ? new Vector3(stick.x, 0, stick.z).normalize() : camera.forward(new Vector3());
    this.ready[id] = 0;
    const origin = player.position.clone();
    this[id](origin, dir);
    player.facing = Math.atan2(dir.x, dir.z);
    for (const f of this.onCast) f(id, dir);
    return true;
  }

  private emit(kind: PowerId, at: Vector3, radius: number, dir: Vector3, cos = -1, conducted = false, id = this.nextId++) {
    const hit: Hit = { id, kind, at, radius, dir, cos, conducted };
    for (const f of this.onHit) f(hit);
    return hit;
  }

  /** Pushes loose bodies. Strength is a velocity change in m/s. */
  private push(at: Vector3, radius: number, cos: number, dir: Vector3, along: number, outward: number, upward: number) {
    const probe: Hit = { id: 0, kind: 'gale', at, radius, dir, cos, conducted: false };
    for (const a of this.w.physics.actors) {
      if (!reaches(probe, a.curP, 0.5)) continue;
      const d = a.curP.distanceTo(at), k = a.body.mass() * (1 - 0.7 * Math.min(1, d / radius));
      v.subVectors(a.curP, at).setY(0).normalize().multiplyScalar(outward).addScaledVector(dir, along);
      a.body.applyImpulse({ x: v.x * k, y: upward * k, z: v.z * k }, true);
      a.body.applyTorqueImpulse({ x: v.z * k * 0.12, y: 0, z: -v.x * k * 0.12 }, true);
    }
  }

  private seaAt(x: number, z: number) { const y = this.w.waves.sample(x, z).y; return y > terrainHeight(x, z) + 0.6 ? y : null; }

  /** Water: a travelling wave from the first open water ahead, and a drenching blast up close. */
  private surge(o: Vector3, dir: Vector3) {
    const { waves, particles, camera, fx } = this.w;
    let start = -1;
    for (let d = 0; d <= 44; d += 2) if (this.seaAt(o.x + dir.x * d, o.z + dir.z * d) !== null) { start = d; break; }
    if (start >= 0) {
      const surge = waves.addSurge({
        x: o.x + dir.x * (start - 3), z: o.z + dir.z * (start - 3), dx: dir.x, dz: dir.z,
        speed: 18, amp: 3.8, width: 4.6, half: 17, rise: 0.45, life: 5.5,
      });
      this.sweeps.push({ surge, id: this.nextId++, next: 0 });
    }
    const chest = o.clone().setY(o.y + 0.4);
    for (let i = 1; i <= 5; i++) {
      particles.emit({ at: v.copy(chest).addScaledVector(dir, i * 0.9), count: 13, spread: 0.3 + i * 0.35, velocity: v2.copy(dir).multiplyScalar(13 + i * 2).setY(4.5), scatter: 3, gravity: 13, life: 0.9, size: 0.42, grow: 1.2, color: [0.42, 0.82, 1], alpha: 0.75 });
    }
    fx.ring(v.copy(o).setY(o.y - 0.7), 5, 0x59c8ff);
    this.push(o, 13, 0.55, dir, 11, 2, 3);
    this.emit('surge', o, 13, dir, 0.55);
    camera.shake = Math.max(camera.shake, 0.35);
  }

  /** Wind: a cone that shoves everything, and lifts the caster into a glide. */
  private gale(o: Vector3, dir: Vector3) {
    const { player, particles, fx } = this.w;
    fx.gust(v.copy(o).setY(o.y - 0.3), dir);
    particles.emit({ at: v.copy(o).addScaledVector(dir, 2), count: 26, spread: 1.4, velocity: v2.copy(dir).multiplyScalar(22).setY(2), scatter: 5, life: 0.7, size: 0.13, color: [0.75, 1, 0.9], alpha: 0.6, glow: 0.7 });
    this.push(o, 21, 0.62, dir, 13, 1, 5);
    const airborne = player.motion === 'air' || player.motion === 'glide';
    player.launch(airborne ? 11.5 : 10);
    player.impulse.addScaledVector(dir, 13);
    this.emit('gale', o, 24, dir, 0.6);
  }

  /** Ice: freezes a walkable floe onto water, or bursts frost across land. */
  private frost(o: Vector3, dir: Vector3) {
    const { floes, particles, fx } = this.w;
    const at = o.clone().addScaledVector(dir, 9.5);
    const sea = this.seaAt(at.x, at.z);
    if (sea !== null) { floes.freeze(at.x, at.z); at.y = sea; } else at.y = terrainHeight(at.x, at.z) + 0.3;
    particles.emit({ at, count: 60, spread: 4.5, velocity: v2.set(0, 2.2, 0), scatter: 2.6, gravity: 3, life: 1.3, size: 0.24, color: [0.7, 0.95, 1], alpha: 0.9, glow: 0.4 });
    particles.emit({ at, count: 14, spread: 3.5, velocity: v2.set(0, 0.6, 0), scatter: 1.4, life: 1.8, size: 1.5, grow: 1, color: [0.85, 0.96, 1], alpha: 0.22 });
    fx.ring(v.copy(at).setY(at.y + 0.3), 7.5, 0xbff2ff, 0.7);
    this.emit('frost', at, 8, dir);
  }

  /** Lightning: seeks the best target ahead, and spreads if it meets water. */
  private bolt(o: Vector3, dir: Vector3) {
    const { water, particles, sky, fx, camera } = this.w;
    let best: Vector3 | null = null, bestScore = Infinity;
    for (const list of this.aimables) for (const a of list()) {
      v.subVectors(a.position, o);
      const d = v.length(), cos = (v.x * dir.x + v.z * dir.z) / (Math.hypot(v.x, v.z) || 1);
      if (d > 46 || (cos < 0.45 && d > 6)) continue;
      const score = d / 46 + (1 - cos) * 1.6 - a.priority;
      if (score < bestScore) { bestScore = score; best = a.position; }
    }
    const at = best ? best.clone() : o.clone().addScaledVector(dir, 20);
    if (!best) at.y = Math.max(terrainHeight(at.x, at.z), this.w.waves.sample(at.x, at.z).y);
    fx.strike(v.set(at.x + (Math.random() - 0.5) * 12, at.y + 42, at.z + (Math.random() - 0.5) * 12), at);
    fx.strike(v.copy(o).setY(o.y + 0.7), at);
    sky.flash(1);
    camera.shake = Math.max(camera.shake, 0.6);
    particles.emit({ at, count: 40, spread: 0.3, velocity: v2.set(0, 4, 0), scatter: 8, gravity: 14, life: 0.7, size: 0.16, color: [0.6, 0.9, 1], alpha: 1, glow: 1 });
    this.push(at, 7, -1, dir, 0, 9, 7);
    const hit = this.emit('bolt', at, 4.2, dir);
    const sea = this.seaAt(at.x, at.z);
    if (sea !== null && at.y - sea < 2.5) {
      water.shock(at.x, at.z, 18);
      this.push(at, 18, -1, dir, 0, 1.5, 3.5);
      this.emit('bolt', v.set(at.x, sea, at.z).clone(), 18, dir, -1, true, hit.id);
      particles.emit({ at: v.set(at.x, sea, at.z), count: 30, spread: 6, velocity: v2.set(0, 5, 0), scatter: 1.5, gravity: 12, life: 0.7, size: 0.25, color: [0.8, 0.95, 1] });
    } else fx.ring(v.copy(at).setY(at.y + 0.2), 5, 0xfff0a0, 0.45);
  }

  update(dt: number) {
    for (const id of POWER_IDS) this.ready[id] = Math.min(1, this.ready[id] + dt / COOLDOWN[id]);
    const now = this.w.physics.time;
    this.sweeps = this.sweeps.filter((s) => {
      const amp = WaveField.surgeAmp(s.surge, now);
      if (now - s.surge.born > s.surge.life) return false;
      if ((s.next -= dt) > 0 || amp < 1) return true;
      s.next = 0.1;
      const f = WaveField.surgeFront(s.surge, now), { x, z, dx, dz } = s.surge;
      // Three overlapping spheres follow the front.
      for (const side of [-10, 0, 10]) {
        const px = x + dx * f - dz * side, pz = z + dz * f + dx * side, sea = this.seaAt(px, pz);
        if (sea === null) continue;
        this.emit('surge', new Vector3(px, sea, pz), 6.5, new Vector3(dx, 0, dz), -1, false, s.id);
        this.w.particles.emit({ at: v.set(px, sea, pz), count: 5, spread: 3.5, velocity: v2.set(dx * 9, 3, dz * 9), scatter: 1.6, gravity: 10, life: 0.7, size: 0.35, color: [0.85, 0.97, 1], alpha: 0.6 });
      }
      return true;
    });
  }
}
const v = new Vector3(), v2 = new Vector3();
