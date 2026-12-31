import { PointLight, Scene, Vector3, type Texture } from 'three';
import type { FollowCamera } from '../core/camera';
import { POWER_IDS, type PowerId } from '../core/input';
import { smoothstep } from '../core/math';
import type { Creature } from '../creature/creature';
import type { Physics } from '../physics';
import type { Player } from '../player';
import { terrainHeight } from '../world/layout';
import type { Particles } from '../world/particles';
import type { Sky } from '../world/sky';
import type { Water } from '../world/water';
import { WaveField, type Surge } from '../world/waves';
import { Breakers, GATHER } from './breaker';
import { CREEP, Ice, SHEET_AHEAD } from './ice';
import { CHARGE, Lightning, STRIKE } from './lightning';
import type { ElementWorld } from './shared';
import { Whirlwinds, twisterPower } from './whirlwind';

export const COOLDOWN: Record<PowerId, number> = { surge: 4.2, gale: 4.5, frost: 6, bolt: 3.2 };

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
  scene: Scene; physics: Physics; player: Player; creature: Creature; camera: FollowCamera; waves: WaveField; water: Water; particles: Particles; sky: Sky;
}

interface Wave { surge: Surge; id: number; next: number }
/** A power in progress. Each stage runs once, at its own time after the tap. */
interface Cast { id: PowerId; age: number; dir: Vector3; stages: [number, () => void][]; each?: (age: number, dt: number) => void; until: number }

/** Seconds from the tap until the hand meets the ground. */
const SLAM = 0.4;

export class Powers {
  ready: Record<PowerId, number> = { surge: 1, gale: 1, frost: 1, bolt: 1 };
  /** Subscribers get every hit; ids repeat while one effect sweeps, so that targets can count it once. */
  onHit: ((h: Hit) => void)[] = [];
  onCast: ((id: PowerId, dir: Vector3) => void)[] = [];
  /** Things lightning seeks. */
  aimables: (() => Iterable<Aimable>)[] = [];
  ice: Ice; whirlwinds: Whirlwinds; lightning: Lightning; breakers: Breakers;
  private nextId = 1;
  private sweeps: Wave[] = [];
  private casts: Cast[] = [];
  private light = new PointLight(0x8fb8ff, 0, 45, 1.4);
  private lightAt = new Vector3();

  constructor(private w: PowerWorld, looks: { ferns: Texture; detail: Texture }) {
    const { scene, physics, player } = w, world: ElementWorld = { physics, waves: w.waves, water: w.water, particles: w.particles, ...looks };
    this.ice = new Ice(scene, world);
    this.whirlwinds = new Whirlwinds(scene, world, player);
    this.lightning = new Lightning(scene, world, w.sky);
    this.breakers = new Breakers(scene, world);
    this.lightning.conductors = () => this.targets();
    this.whirlwinds.onPulse.push((t) => {
      // A fresh id every second and a half, so a whirlwind that lingers does more.
      const beat = Math.floor(t.age / 1.5);
      if (twisterPower(t) > 0.4) this.emit('gale', at0.copy(t.at).setY(t.at.y + 5).clone(), 7, t.dir, -1, false, t.id + beat / 16);
    });
    scene.add(this.light);
    physics.onStep.push((dt) => this.step(dt));
  }
  private *targets() { for (const list of this.aimables) for (const a of list()) yield a.position; }

  reset() {
    for (const id of POWER_IDS) this.ready[id] = 1;
    this.sweeps.length = this.casts.length = 0;
    this.ice.reset(); this.whirlwinds.reset(); this.lightning.reset(); this.breakers.reset();
  }

  cast(id: PowerId, stick: { x: number; z: number }) {
    if (this.ready[id] < 1) return false;
    const { player, camera } = this.w;
    const dir = Math.hypot(stick.x, stick.z) > 0.25 ? new Vector3(stick.x, 0, stick.z).normalize() : camera.forward(new Vector3()).setY(0).normalize();
    this.ready[id] = 0;
    this.casts.push(this[id](dir));
    player.facing = Math.atan2(dir.x, dir.z);
    for (const f of this.onCast) f(id, dir);
    return true;
  }

  private emit(kind: PowerId, at: Vector3, radius: number, dir: Vector3, cos = -1, conducted = false, id = this.nextId++) {
    const hit: Hit = { id, kind, at, radius, dir, cos, conducted };
    for (const f of this.onHit) f(hit);
    return hit;
  }

  /** Throws loose bodies outward. Strengths are velocity changes in m/s. */
  private push(at: Vector3, radius: number, outward: number, upward: number) {
    for (const a of this.w.physics.actors) {
      const d = a.curP.distanceTo(at);
      if (!a.body.isDynamic() || d > radius + 0.5) continue;
      const k = a.body.mass() * (1 - 0.7 * Math.min(1, d / radius));
      v.subVectors(a.curP, at).setY(0).normalize().multiplyScalar(outward);
      a.body.applyImpulse({ x: v.x * k, y: upward * k, z: v.z * k }, true);
      a.body.applyTorqueImpulse({ x: v.z * k * 0.12, y: 0, z: -v.x * k * 0.12 }, true);
    }
  }

  private seaAt(x: number, z: number) { const y = this.w.waves.sample(x, z).y; return y > terrainHeight(x, z) + 0.6 ? y : null; }

  /** Water: drawn up in spirals around the caster, then let go as a wall that curls and breaks. */
  private surge(dir: Vector3): Cast {
    const { player, camera } = this.w;
    this.breakers.gather();
    return {
      id: 'surge', age: 0, dir, until: 3,
      stages: [
        [GATHER, () => {
          this.sweeps.push({ surge: this.breakers.release(player.position, dir), id: this.nextId++, next: 0.35 });
          player.impulse.addScaledVector(dir, -4);
        }],
        [GATHER + 2.7, () => { camera.shake = Math.max(camera.shake, 0.35); }],
      ],
    };
  }

  /** Wind: air winds up around the caster, lifts them, and walks away as a whirlwind. */
  private gale(dir: Vector3): Cast {
    const { player, particles } = this.w;
    let left = false;
    return {
      id: 'gale', age: 0, dir, until: 1.3,
      stages: [[0.35, () => { this.whirlwinds.raise(player.position, dir, (this.nextId += 1)); }]],
      each: (age, dt) => {
        const lift = smoothstep(0.35, 0.7, age) * (1 - smoothstep(1, 1.3, age));
        if (lift > 0.05) {
          if (!left) { left = true; player.launch(3); }
          player.velocity.y = Math.max(player.velocity.y, Math.min(9.5, player.velocity.y + (27 + 22) * lift * dt));
        }
        for (let i = 0; i < 2; i++) {
          const a = age * 11 + i * Math.PI + Math.random() * 0.5, r = 1.6 - age * 0.5;
          particles.emit({ at: v.set(player.position.x + Math.cos(a) * r, player.position.y - 0.9 + age * 1.2, player.position.z + Math.sin(a) * r), count: 1, velocity: v2.set(-Math.sin(a) * 6, 2.5, Math.cos(a) * 6), scatter: 0.4, life: 0.8, size: 0.65, grow: 1.3, look: 'mist', color: [0.9, 0.98, 0.93], alpha: 0.4 });
        }
      },
    };
  }

  /** Ice: a hand to the ground, and frost creeps out from it over water, land, or both. */
  private frost(dir: Vector3): Cast {
    const { player, particles } = this.w, o = new Vector3(), id = this.nextId++;
    const front = (d: number) => () => {
      const x = o.x + dir.x * d, z = o.z + dir.z * d;
      this.emit('frost', new Vector3(x, Math.max(terrainHeight(x, z), this.w.waves.sample(x, z).y) + 0.3, z), 5.5, dir, -1, false, id);
    };
    return {
      id: 'frost', age: 0, dir, until: SLAM + CREEP + 0.3,
      stages: [
        [SLAM, () => {
          o.copy(player.position);
          let wet = 0, dry = 0;
          for (let d = 2; d < SHEET_AHEAD * 2; d += 2) if (this.seaAt(o.x + dir.x * d, o.z + dir.z * d) !== null) wet++; else dry++;
          if (wet > 1) this.ice.freezeWater(o, dir);
          if (dry > 1) this.ice.freezeGround(o, dir);
          particles.emit({ at: v.copy(o).setY(o.y - 0.7), count: 14, spread: 0.6, velocity: v2.copy(dir).multiplyScalar(3).setY(0.5), scatter: 1.2, life: 2, size: 0.9, grow: 1.8, look: 'mist', color: [0.88, 0.97, 1], alpha: 0.35 });
        }],
        ...[4, 9, 14].map((d): [number, () => void] => [SLAM + 0.15 + (d / (SHEET_AHEAD * 2)) * CREEP, front(d)]),
      ],
    };
  }

  /** Lightning: charge gathers in hand and cloud, a leader seeks the best target, and the strokes follow. */
  private bolt(dir: Vector3): Cast {
    const { player, camera, creature } = this.w, o = player.position;
    let best: Vector3 | null = null, bestScore = Infinity;
    for (const list of this.aimables) for (const a of list()) {
      v.subVectors(a.position, o);
      const d = v.length(), cos = (v.x * dir.x + v.z * dir.z) / (Math.hypot(v.x, v.z) || 1);
      if (d > 46 || (cos < 0.45 && d > 6)) continue;
      const score = d / 46 + (1 - cos) * 1.6 - a.priority;
      if (score < bestScore) { bestScore = score; best = a.position; }
    }
    const live = best, target = best ? best.clone() : o.clone().addScaledVector(dir, 20);
    if (!best) target.y = Math.max(terrainHeight(target.x, target.z), this.w.waves.sample(target.x, target.z).y);
    this.lightAt.copy(target);
    this.lightning.call(() => creature.hand, target, (at, first) => {
      camera.shake = Math.max(camera.shake, first ? 0.75 : 0.3);
      if (!first) { this.push(at, 4, 1.5, 1.5); return; }
      this.lightAt.copy(at);
      this.push(at, 7, 9, 7);
      this.ice.shatter(at, 1);
      const hit = this.emit('bolt', at.clone(), 4.2, dir), sea = this.seaAt(at.x, at.z);
      if (sea !== null && at.y - sea < 2.5) {
        this.push(at, 18, 1.5, 3.5);
        this.emit('bolt', new Vector3(at.x, sea, at.z), 18, dir, -1, true, hit.id);
      }
    });
    return {
      id: 'bolt', age: 0, dir, until: STRIKE, stages: [],
      // The charge follows a moving target until the leader sets off.
      each: (age) => { if (live && age < CHARGE && live.distanceTo(target) < 6) target.copy(live); },
    };
  }

  /** Contact with ice, and the wave's grip on loose things, at the physics rate. */
  private step(dt: number) {
    const { player, physics } = this.w, p = player.center;
    player.slip = player.motion === 'ground' && this.ice.under(p);
    if (player.slip) this.ice.press(p, 0.3);
    for (const { surge: s } of this.sweeps) {
      const f = WaveField.surgeFront(s, physics.time), amp = WaveField.surgeAmp(s, physics.time) / s.amp;
      for (const a of physics.actors) {
        if (!a.body.isDynamic()) continue;
        const rx = a.curP.x - s.x, rz = a.curP.z - s.z, run = rx * s.dx + rz * s.dz - f, land = terrainHeight(a.curP.x, a.curP.z);
        if (run < -3 || run > 2.5 || Math.abs(rz * s.dx - rx * s.dz) > 12 || land < 0 || a.curP.y > land + 3.5) continue;
        const l = a.body.linvel(), gap = Math.max(0, 9 * amp - (l.x * s.dx + l.z * s.dz)), k = a.body.mass() * gap * 5 * dt;
        a.body.applyImpulse({ x: s.dx * k, y: k * 0.5, z: s.dz * k }, true);
      }
    }
  }

  update(dt: number) {
    for (const id of POWER_IDS) this.ready[id] = Math.min(1, this.ready[id] + dt / COOLDOWN[id]);
    this.casts = this.casts.filter((c) => {
      c.age += dt;
      while (c.stages.length && c.age >= c.stages[0]![0]) c.stages.shift()![1]();
      c.each?.(c.age, dt);
      return c.stages.length > 0 || c.age < c.until;
    });
    const now = this.w.physics.time;
    this.sweeps = this.sweeps.filter((s) => {
      if (now - s.surge.born > s.surge.life) return false;
      if ((s.next -= dt) > 0 || WaveField.surgeAmp(s.surge, now) < 1) return true;
      s.next = 0.1;
      const f = WaveField.surgeFront(s.surge, now), { x, z, dx, dz } = s.surge;
      // Three overlapping spheres follow the front.
      for (const side of [-7, 0, 7]) {
        const px = x + dx * f - dz * side, pz = z + dz * f + dx * side, land = terrainHeight(px, pz);
        if (land > 9) continue;
        this.emit('surge', new Vector3(px, Math.max(land + 1, this.w.waves.sample(px, pz).y), pz), 5.5, new Vector3(dx, 0, dz), -1, false, s.id);
      }
      return true;
    });
  }

  /** Moves everything visible. Call once bodies are in their drawn places. */
  draw(dt: number) {
    const { player, creature } = this.w;
    this.ice.update(dt); this.whirlwinds.update(dt); this.breakers.update(dt, player.position);
    this.lightning.update(dt, creature.chest.clone());
    this.light.position.copy(this.lightAt).setY(this.lightAt.y + 3.5);
    this.light.intensity = this.lightning.glow * 260;
  }
}
const v = new Vector3(), v2 = new Vector3(), at0 = new Vector3();
