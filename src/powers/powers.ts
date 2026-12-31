import { PointLight, Scene, Vector3, type Texture } from 'three';
import type { FollowCamera } from '../core/camera';
import { POWER_IDS, type PowerId } from '../core/input';
import { smoothstep } from '../core/math';
import type { Creature } from '../creature/creature';
import type { Physics } from '../physics';
import type { Player } from '../player';
import { terrainHeight } from '../world/layout';
import type { Living } from '../world/living';
import type { Particles } from '../world/particles';
import type { Sky } from '../world/sky';
import type { Water } from '../world/water';
import { WaveField, type Surge } from '../world/waves';
import { Breakers, GATHER } from './breaker';
import { Chunks } from './chunks';
import { CREEP, Ice, SHEET_AHEAD } from './ice';
import { CHARGE, Lightning, STRIKE } from './lightning';
import type { ElementWorld } from './shared';
import { Whirlwinds, twisterPower, type Twister } from './whirlwind';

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
  scene: Scene; physics: Physics; player: Player; creature: Creature; camera: FollowCamera; waves: WaveField; living: Living; water: Water; particles: Particles; sky: Sky;
}

/** A surge on its way, where its crest is, and what it has picked up. */
interface Wave { surge: Surge; id: number; next: number; crest: Vector3; cold: boolean; volt: boolean }
export type Mix = 'Waterspout' | 'Blizzard' | 'Firestorm' | 'Thunder twister' | 'Downpour' | 'Live wave' | 'Ice tide' | 'Shatter' | 'Live ground' | 'Wildfire' | 'Steam';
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
  /** Two elements met. first: not announced for a while. */
  onMix: ((name: Mix, at: Vector3, first: boolean) => void)[] = [];
  onZap: ((at: Vector3) => void)[] = [];
  chunks: Chunks;
  private told = new Map<Mix, number>();
  private later: { at: number; run: () => void }[] = [];
  ice: Ice; whirlwinds: Whirlwinds; lightning: Lightning; breakers: Breakers;
  private nextId = 1;
  private sweeps: Wave[] = [];
  private casts: Cast[] = [];
  private light = new PointLight(0x8fb8ff, 0, 45, 1.4);
  private lightAt = new Vector3();

  constructor(private w: PowerWorld, looks: { ferns: Texture; detail: Texture }) {
    const { scene, physics, player } = w;
    this.chunks = new Chunks(scene, physics);
    const world: ElementWorld = { physics, waves: w.waves, water: w.water, particles: w.particles, living: w.living, chunks: this.chunks, ...looks };
    this.ice = new Ice(scene, world);
    this.whirlwinds = new Whirlwinds(scene, world, player);
    this.lightning = new Lightning(scene, world, w.sky);
    this.breakers = new Breakers(scene, world);
    this.lightning.conductors = () => this.targets();
    this.whirlwinds.onPulse.push((t) => {
      // A fresh id every second and a half, so a whirlwind that lingers does more.
      const beat = Math.floor(t.age / 1.5);
      if (twisterPower(t) > 0.4) this.emit('gale', at0.copy(t.at).setY(t.at.y + 5).clone(), 7, t.dir, -1, false, t.id + beat / 32);
      if (t.cold > 0.5 && twisterPower(t) > 0.4) this.emit('frost', at0.copy(t.at).setY(t.at.y + 3).clone(), 6.5, t.dir, -1, false, t.id + 0.4 + beat / 32);
      if (t.volt > 0) this.discharge(t);
    });
    this.whirlwinds.onChange.push((t, what) => this.changed(t, what));
    this.aimables.push(() => this.mixable());
    scene.add(this.light);
    physics.onStep.push((dt) => this.step(dt));
  }
  private *targets() { for (const list of this.aimables) for (const a of list()) yield a.position; }
  /** Bolt may also be drawn to a whirlwind or a wave, but only when nothing better is about. */
  private *mixable(): Iterable<Aimable> {
    for (const t of this.whirlwinds.live()) if (t.age > 1) yield { position: t.at, priority: -0.2 };
    for (const s of this.sweeps) if (s.surge.life - (this.w.physics.time - s.surge.born) > 3) yield { position: s.crest, priority: -0.2 };
  }
  private mix(name: Mix, at: Vector3) {
    const now = this.w.physics.time, last = this.told.get(name) ?? -99;
    if (now - last < 3) return;
    this.told.set(name, now);
    const { camera, player } = this.w;
    if (at.distanceTo(player.position) < 45) camera.shake = Math.max(camera.shake, 0.5);
    for (const f of this.onMix) f(name, at, now - last > 25);
  }

  /** A whirlwind took something on, or dropped its water. */
  private changed(t: Twister, what: 'water' | 'ice' | 'fire' | 'steam' | 'downpour') {
    const { living, particles, waves } = this.w;
    if (what === 'downpour') {
      const land = terrainHeight(t.at.x, t.at.z), at = t.at.clone().setY(Math.max(land, waves.sample(t.at.x, t.at.z).y) + 1);
      living.soak(at.x, at.z, 9, 1);
      this.push(at, 9, 5, 2);
      this.emit('surge', at, 7.5, t.dir);
      particles.emit({ at: v.copy(at).setY(at.y + 7), count: 110, spread: 3.5, velocity: v2.set(0, -3, 0), scatter: 5, gravity: 15, life: 1.4, size: 0.2, look: 'drop', color: [0.8, 0.96, 1], alpha: 0.95 });
      particles.emit({ at, count: 26, spread: 4, velocity: v2.set(0, 2.5, 0), scatter: 4, life: 2, size: 2, grow: 1.6, look: 'mist', color: [0.92, 0.98, 1], alpha: 0.42 });
      this.mix('Downpour', at);
    } else this.mix(({ water: 'Waterspout', ice: 'Blizzard', fire: 'Firestorm', steam: 'Steam' } as const)[what], t.at);
  }

  /** Current leaps from a charged whirlwind to whatever is near. */
  private discharge(t: Twister) {
    if ((t.volt = t.volt > 0.6 ? 0.55 : 1) < 1 || twisterPower(t) < 0.4) return;
    const from = v.copy(t.at).setY(t.at.y + 3 + Math.random() * 5).clone();
    const near = [...this.targets()].filter((p) => p !== t.at && p.distanceTo(from) < 15), a = Math.random() * 6.28, x = t.at.x + Math.cos(a) * 6, z = t.at.z + Math.sin(a) * 6;
    const to = near.length ? near[Math.floor(Math.random() * near.length)]!.clone() : new Vector3(x, Math.max(terrainHeight(x, z), this.w.waves.sample(x, z).y), z);
    for (let i = 0; i < 2; i++) this.lightning.arc(from, to, 0.6, 1.3, 0.16);
    this.w.particles.emit({ at: to, count: 14, spread: 0.2, velocity: v2.set(0, 3, 0), scatter: 5, gravity: 14, life: 0.6, size: 0.16, look: 'spark', color: [0.7, 0.88, 1], alpha: 1, glow: 1 });
    this.emit('bolt', to, 2, t.dir);
    for (const f of this.onZap) f(to);
  }

  reset() {
    for (const id of POWER_IDS) this.ready[id] = 1;
    this.sweeps.length = this.casts.length = this.later.length = 0;
    this.told.clear(); this.chunks.reset();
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
          this.sweeps.push({ surge: this.breakers.release(player.position, dir), id: this.nextId++, next: 0.35, crest: player.position.clone(), cold: false, volt: false });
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
          this.ice.freeze(o, dir);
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
      const hit = this.emit('bolt', at.clone(), 4.2, dir), sea = this.seaAt(at.x, at.z), { living } = this.w, land = terrainHeight(at.x, at.z);
      if (at.y - Math.max(land, sea ?? land) < 4 && this.ice.shatter(at, 6)) { this.push(at, 8, 5, 6); this.mix('Shatter', at); }
      const wet = sea !== null && at.y - sea < 2.5;
      if (wet) {
        this.push(at, 18, 1.5, 3.5);
        this.emit('bolt', new Vector3(at.x, sea, at.z), 18, dir, -1, true, hit.id);
      } else if (at.y - land < 5) {
        // Wet ground carries it outward; dry growth burns.
        if (living.electrify(at.x, at.z, 15) > 6) {
          this.mix('Live ground', at);
          this.later.push({ at: this.w.physics.time + 0.3, run: () => this.emit('bolt', new Vector3(at.x, land + 1, at.z), 15, dir, -1, true, hit.id) });
        } else if (living.ignite(at.x, at.z, 2.2)) this.mix('Wildfire', at);
      }
      for (const t of this.whirlwinds.live()) if (Math.hypot(t.at.x - at.x, t.at.z - at.z) < 7) { t.volt = 1; this.mix('Thunder twister', t.at); }
      for (const s of this.sweeps) if (s.crest.distanceTo(at) < (wet ? 18 : 10)) { s.volt = true; this.mix('Live wave', s.crest); }
    });
    return {
      id: 'bolt', age: 0, dir, until: STRIKE, stages: [],
      // The charge follows a moving target until the leader sets off.
      each: (age) => { if (live && age < CHARGE && live.distanceTo(target) < 6) target.copy(live); },
    };
  }

  /** The wave's grip on loose things, at the physics rate. */
  private step(dt: number) {
    const { physics } = this.w;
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
    const now = this.w.physics.time, { living } = this.w;
    this.chunks.update(dt);
    for (const l of this.later.filter((x) => x.at <= now)) { l.run(); this.later.splice(this.later.indexOf(l), 1); }
    this.sweeps = this.sweeps.filter((s) => {
      if (now - s.surge.born > s.surge.life) return false;
      if ((s.next -= dt) > 0 || WaveField.surgeAmp(s.surge, now) < 1) return true;
      s.next = 0.1;
      const f = WaveField.surgeFront(s.surge, now), { x, z, dx, dz } = s.surge;
      s.crest.set(x + dx * f, 0, z + dz * f);
      s.crest.y = Math.max(terrainHeight(s.crest.x, s.crest.z) + 1, this.w.waves.sample(s.crest.x, s.crest.z).y);
      // Three overlapping spheres follow the front.
      const ends: Vector3[] = [];
      for (const side of [-7, 0, 7]) {
        const px = x + dx * f - dz * side, pz = z + dz * f + dx * side, land = terrainHeight(px, pz);
        if (land > 9) continue;
        const at = new Vector3(px, Math.max(land + 1, this.w.waves.sample(px, pz).y), pz), dir = new Vector3(dx, 0, dz);
        ends.push(at);
        this.emit('surge', at, 5.5, dir, -1, false, s.id);
        if (living.soak(px, pz, 5, 0.3) > 5) this.mix('Steam', at);
        // It breaks up the ice it meets and carries the cold along with it.
        if (living.iceAt(px, pz) > 0.45 && now - s.surge.born > 1.2) {
          this.ice.shatter(at, 5.5, 0.25, 0.2);
          if (!s.cold) { s.cold = true; this.mix('Ice tide', at); }
        }
        if (s.cold) {
          this.emit('frost', at, 5.5, dir, -1, false, s.id + 0.5);
          this.w.particles.emit({ at, count: 3, spread: 3, velocity: v2.set(dx * 6, 2, dz * 6), scatter: 1.5, life: 1.6, size: 1.5, grow: 1.4, look: 'mist', color: [0.84, 0.96, 1], alpha: 0.35 });
        }
        if (s.volt) this.emit('bolt', at, 5, dir, -1, false, s.id + 0.25);
      }
      // Current runs along a charged crest.
      if (s.volt) for (let i = 1; i < ends.length; i++) this.lightning.arc(v.copy(ends[i - 1]!).setY(ends[i - 1]!.y + 0.8), v2.copy(ends[i]!).setY(ends[i]!.y + 0.8), 0.45, 1.1, 0.13, 0.3);
      return true;
    });
  }

  /** Moves everything visible. Call once bodies are in their drawn places. */
  draw(dt: number) {
    const { player, creature } = this.w;
    this.ice.update(); this.whirlwinds.update(dt); this.breakers.update(dt, player.position);
    this.lightning.update(dt, creature.chest.clone());
    this.light.position.copy(this.lightAt).setY(this.lightAt.y + 3.5);
    const glow = this.lightning.glow * 260, burn = Math.min(90, this.w.living.fires * 3) * (0.85 + Math.random() * 0.3);
    this.light.intensity = Math.max(glow, burn);
    if (burn > glow) { this.light.position.copy(this.w.living.blaze).setY(this.w.living.blaze.y + 2.5); this.light.color.setHex(0xff8a3a); } else this.light.color.setHex(0x8fb8ff);
  }
}
const v = new Vector3(), v2 = new Vector3(), at0 = new Vector3();
