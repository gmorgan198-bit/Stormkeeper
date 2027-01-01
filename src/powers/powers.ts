import { PointLight, Scene, Vector3, type Texture } from 'three';
import type { FollowCamera } from '../core/camera';
import { POWER_IDS, type PowerId } from '../core/input';
import { angleDelta, clamp, smoothstep } from '../core/math';
import type { Creature } from '../creature/creature';
import type { Physics } from '../physics';
import type { Player } from '../player';
import { terrainHeight } from '../world/layout';
import type { Earth } from '../world/earth';
import type { Living } from '../world/living';
import type { Particles } from '../world/particles';
import { env, type Sky } from '../world/sky';
import type { Water } from '../world/water';
import { WaveField, type Surge } from '../world/waves';
import type { BoonId } from '../game/boons';
import { Breakers, GATHER } from './breaker';
import { Chunks } from './chunks';
import { Conjure } from './conjure';
import { CREEP, Ice, SHEET_AHEAD } from './ice';
import { CHARGE, Lightning, STRIKE } from './lightning';
import { Flow, type FlowKind } from './flow';
import { HATCH, Phoenix } from './phoenix';
import { HOLE_REACH, Singularity } from './singularity';
import { Shaping } from './shaping';
import { Stars } from './stars';
import { Stone } from './stone';
import { Ripples } from './ripple';
import type { ElementWorld } from './shared';
import { Whirlwinds, twisterPower, type Twister } from './whirlwind';

/** Seconds before the big power, and before the quick burst, can be used again. */
export const COOLDOWN: Record<PowerId, number> = { surge: 7, gale: 7, frost: 8, bolt: 6, ember: 7, star: 9, stone: 7 }, QUICK: Record<PowerId, number> = { surge: 1.5, gale: 1.9, frost: 2.2, bolt: 1.8, ember: 1.7, star: 2, stone: 2 };
/** What each element is called in its uses. shape: what the open hand does with it. */
export const MOVES: Record<PowerId, { name: string; hold: string; tap: string; big: string; jump: string; shape: string; how: string }> = {
  surge: { name: 'Water', hold: 'Torrent', tap: 'Breakwater', big: 'Great wave', jump: 'Geyser', shape: 'Part the sea', how: 'Opens a way through the sea that you can walk. Away from the sea, it carries a hill of water inland.' },
  gale: { name: 'Wind', hold: 'Gale stream', tap: 'Updraft', big: 'Whirlwind', jump: 'Skyward', shape: 'Gyre', how: 'Presses a bowl into the sea, or scours the land, and sends everything loose round and round. Let go to fling it.' },
  frost: { name: 'Ice', hold: 'Frost breath', tap: 'Crystal crown', big: 'Deep freeze', jump: 'Ice steps', shape: 'Frozen wave', how: 'A wave that freezes as it climbs. Look up to climb, then run along it.' },
  bolt: { name: 'Lightning', hold: 'Chain lightning', tap: 'Thunderclap', big: 'Skybreaker', jump: 'Flash dash', shape: 'Storm scar', how: 'A bolt that stays. Drag it along to burn a glowing trench, or to blast the sea.' },
  ember: { name: 'Fire', hold: 'Flame breath', tap: 'Flare', big: 'Phoenix', jump: 'Flame leap', shape: 'Magma pit', how: 'Melts the ground into lava. Let go and it blows, and leaves a small volcano.' },
  star: { name: 'Space', hold: 'Star beam', tap: 'Falling stars', big: 'Black hole', jump: 'Blink', shape: 'Weightless', how: 'Lifts sea, soil and foes off the ground. Let go and it all comes down at once.' },
  stone: { name: 'Earth', hold: 'Rock shards', tap: 'Groundswell', big: 'Earthsplitter', jump: 'Stone step', shape: 'Uproot', how: 'Tears a piece out of the ground and carries it. Let go to throw it. Out at sea, it raises the sea bed into a road.' },
};
/** Seconds between shards. */
const SHARD = 0.075;
const TICK = 0.12, STREAM_DPS: Record<PowerId, number> = { surge: 30, gale: 20, frost: 24, bolt: 32, ember: 30, star: 27, stone: 30 };

/** What a power did, for anything that wants to react. Cones have a direction and a cosine limit. */
export interface Hit {
  id: number; kind: PowerId; at: Vector3; radius: number; dir: Vector3; cos: number;
  /** Electricity in the water: reaches only things touching the sea. */
  conducted: boolean;
  damage: number;
  /** A held stream, a quick burst, or one of the great powers. */
  weight: 'stream' | 'burst' | 'big';
}

export function reaches(h: Hit, p: Vector3, radius = 0) {
  const dx = p.x - h.at.x, dy = p.y - h.at.y, dz = p.z - h.at.z, d = Math.hypot(dx, dy, dz);
  if (d > h.radius + radius) return false;
  if (h.cos <= -1 || d < radius + 2) return true;
  return (dx * h.dir.x + dy * h.dir.y + dz * h.dir.z) / d > h.cos;
}

export interface Aimable { position: Vector3; priority: number }
/** Something a held element homes in on. */
export interface Mark { position: Vector3; radius: number }

export interface PowerWorld {
  scene: Scene; physics: Physics; player: Player; creature: Creature; camera: FollowCamera; waves: WaveField; earth: Earth; living: Living; water: Water; particles: Particles; sky: Sky;
}

/** A surge on its way, where its crest is, and what it has picked up. */
interface Wave { surge: Surge; id: number; next: number; crest: Vector3; cold: boolean; volt: boolean }
export type Mix = 'Waterspout' | 'Blizzard' | 'Firestorm' | 'Thunder twister' | 'Downpour' | 'Live wave' | 'Ice tide' | 'Shatter' | 'Live ground' | 'Wildfire' | 'Steam' | 'Supernova';
/** A power in progress. Each stage runs once, at its own time after the tap. */
interface Cast { id: PowerId; age: number; dir: Vector3; stages: [number, () => void][]; each?: (age: number, dt: number) => void; until: number }

/** Seconds from the tap until the hand meets the ground. */
const SLAM = 0.4;

export class Powers {
  ready: Record<PowerId, number> = { surge: 1, gale: 1, frost: 1, bolt: 1, ember: 1, star: 1, stone: 1 };
  /** Subscribers get every hit; ids repeat while one effect sweeps, so that targets can count it once. */
  onHit: ((h: Hit) => void)[] = [];
  onCast: ((id: PowerId, dir: Vector3) => void)[] = [];
  /** Things lightning seeks. */
  aimables: (() => Iterable<Aimable>)[] = [];
  /** Two elements met. first: not announced for a while. */
  onMix: ((name: Mix, at: Vector3, first: boolean) => void)[] = [];
  onZap: ((at: Vector3) => void)[] = [];
  onBurst: ((id: PowerId) => void)[] = [];
  chunks: Chunks;
  /** The element in hand. */
  current: PowerId = 'surge';
  /** What is pouring out right now. */
  streaming: PowerId | null = null;
  /** Which way the hand points, in radians above level. */
  pitch = 0;
  quick: Record<PowerId, number> = { surge: 1, gale: 1, frost: 1, bolt: 1, ember: 1, star: 1, stone: 1 };
  might = 1;
  /** Boons that change how the elements behave. */
  gifts: ReadonlySet<BoonId> = new Set();
  locked: Mark | null = null;
  /** Enemies, and other things worth aiming at. */
  marks: () => Iterable<Mark> = () => [];
  private flows: Record<FlowKind, Flow>;
  private ripples: Ripples;
  private held = false;
  private grasp = false;
  private tick = 0;
  private arcs = 0;
  private aim = new Vector3(0, 0, 1);
  private sting = 0;
  private told = new Map<Mix, number>();
  private later: { at: number; run: () => void }[] = [];
  ice: Ice; whirlwinds: Whirlwinds; lightning: Lightning; breakers: Breakers;
  phoenix: Phoenix; hole: Singularity; private stars: Stars;
  rock: Stone; shaping: Shaping;
  /** What has been taken up into the hand, and the black hole that it may be. */
  conjure: Conjure; maw: Singularity;
  private spare() { return !this.hole.live ? this.hole : !this.maw.live ? this.maw : this.hole.settled ? this.hole : this.maw; }
  /** Trees and the like near a black hole: pulled up, or swallowed. */
  onPluck: (x: number, z: number, r: number) => void = () => {};
  onGulp: (at: Vector3, r: number) => number = () => 0;
  private nextId = 1;
  private sweeps: Wave[] = [];
  private casts: Cast[] = [];
  private light = new PointLight(0x8fb8ff, 0, 45, 1.4);
  private lightAt = new Vector3();

  constructor(private w: PowerWorld, looks: { ferns: Texture; detail: Texture; grain: Texture }) {
    const { scene, physics, player } = w;
    this.chunks = new Chunks(scene, physics);
    const world: ElementWorld = { physics, waves: w.waves, water: w.water, particles: w.particles, living: w.living, chunks: this.chunks, earth: w.earth, ...looks };
    this.ice = new Ice(scene, world);
    this.whirlwinds = new Whirlwinds(scene, world, player);
    this.lightning = new Lightning(scene, world, w.sky);
    this.breakers = new Breakers(scene, world);
    this.flows = { surge: new Flow(scene, world, 'surge'), gale: new Flow(scene, world, 'gale'), frost: new Flow(scene, world, 'frost'), ember: new Flow(scene, world, 'ember'), star: new Flow(scene, world, 'star') };
    this.ripples = new Ripples(scene, world);
    this.phoenix = new Phoenix(scene, world); this.hole = new Singularity(scene, world); this.maw = new Singularity(scene, world); this.stars = new Stars(scene, w.particles);
    this.kindle();
    this.rock = new Stone(scene, world, looks.grain);
    this.rock.onStrike = (at, dir) => {
      const sea = this.seaAt(at.x, at.z);
      this.emit('stone', at.clone(), 1, dir.clone(), STREAM_DPS.stone * SHARD, -1, false, this.nextId++, 'stream');
      w.particles.emit({ at, count: 5, scatter: 3, velocity: v.copy(dir).multiplyScalar(-2).setY(2.5), gravity: 12, life: 0.55, size: 0.13, look: sea !== null && at.y < sea + 0.3 ? 'drop' : 'dot', color: sea !== null && at.y < sea + 0.3 ? [0.86, 0.98, 1] : [0.55, 0.5, 0.44], alpha: 1 });
      w.particles.emit({ at, count: 1, scatter: 0.5, life: 0.6, size: 0.6, grow: 1.5, look: 'mist', color: [0.7, 0.64, 0.54], alpha: 0.3 });
    };
    this.lightning.scars = (x, z) => w.earth.yields(x, z) > 0.5;
    this.shaping = new Shaping({
      scene, earth: w.earth, player, camera: w.camera, creature: w.creature, world, stone: this.rock, lightning: this.lightning, ice: this.ice, ripples: this.ripples,
      emit: (kind, at, radius, dir, damage, weight, id) => { this.emit(kind, at, radius, dir, damage, -1, false, id ?? this.nextId++, weight); },
      push: (at, radius, out, upward) => this.push(at, radius, out, upward), after: (t, run) => this.later.push({ at: physics.time + t, run }),
      flare: (at, power, color) => { if (power > this.flare) { this.flare = power; this.flareAt.copy(at); this.flareColor = color; } }, locked: () => this.locked, id: () => this.nextId++,
    });
    this.conjure = new Conjure({
      scene, world, player, camera: w.camera, ice: this.ice, lightning: this.lightning, ripples: this.ripples, whirlwinds: this.whirlwinds, hole: () => this.spare(),
      emit: (kind, at, radius, dir, damage, weight, id) => { this.emit(kind, at, radius, dir, damage, -1, false, id ?? this.nextId++, weight); },
      push: (at, radius, out, upward) => this.push(at, radius, out, upward), dent: (at, r, depth, heat, clods) => this.dent(at, r, depth, heat, clods), scorch: (x, z, r, heat) => this.scorch(x, z, r, heat), blaze: (at, n, force) => this.blaze(at, n, force),
      flare: (at, power, color) => { if (power > this.flare) { this.flare = power; this.flareAt.copy(at); this.flareColor = color; } },
      marks: () => this.marks(), locked: () => this.locked, solid: (p, dir, far) => physics.ray(p, dir, far, 'solid') !== null, id: () => this.nextId++,
    }, looks.grain);
    this.conjure.grip = { get: () => this.shaping.grip, spend: (n) => { this.shaping.grip = Math.max(0, this.shaping.grip - n); } };
    this.lightning.conductors = () => this.targets();
    this.whirlwinds.onPulse.push((t) => {
      // A fresh id every second and a half, so a whirlwind that lingers does more.
      const beat = Math.floor(t.age / 1.5);
      if (twisterPower(t) > 0.4) this.emit('gale', at0.copy(t.at).setY(t.at.y + 5).clone(), 7, t.dir, 12, -1, false, t.id + beat / 32);
      if (t.cold > 0.5 && twisterPower(t) > 0.4) this.emit('frost', at0.copy(t.at).setY(t.at.y + 3).clone(), 6.5, t.dir, 9, -1, false, t.id + 0.4 + beat / 32);
      if (t.volt > 0) this.discharge(t);
    });
    this.whirlwinds.onChange.push((t, what) => this.changed(t, what));
    this.aimables.push(() => this.mixable());
    scene.add(this.light);
    physics.onStep.push((dt) => this.step(dt));
  }
  /** A blow that lands on the world itself: a hole in the ground, or a dent in the sea that springs back. */
  private dent(at: Vector3, r: number, depth: number, heat = 0, clods = 0) {
    const land = terrainHeight(at.x, at.z), { waves, earth } = this.w;
    if (this.seaAt(at.x, at.z) !== null) { waves.swell.kick(at.x, at.z, r, -depth * 6); return; }
    if (at.y - land > r + 2.5) return;
    earth.crater(at.x, at.z, r, depth, heat);
    for (let i = 0; i < clods; i++) { const a = Math.random() * 6.28, f = 3 + Math.random() * 5; this.chunks.toss(heat > 0.9 && i % 2 ? 'magma' : 'earth', v.set(at.x + Math.cos(a), land + 0.8, at.z + Math.sin(a)), v2.set(Math.cos(a) * f, 6 + Math.random() * 5, Math.sin(a) * f), 0.22 + Math.random() * 0.35); }
  }
  /** What fire and space do when they arrive. */
  private kindle() {
    const { living, particles, camera } = this.w, { phoenix, hole, stars } = this;
    phoenix.onSweep = (at, dir) => {
      const floor = Math.max(terrainHeight(at.x, at.z), this.w.waves.sample(at.x, at.z).y);
      this.emit('ember', at.clone(), 4, dir, 38, -1, false, this.flight);
      if (at.y - floor < 4) this.scorch(at.x, at.z, 2.2, 0.9);
      for (const h of [hole, this.maw]) if (h.live && h.at.distanceTo(at) < 5) h.hot = 1;
      for (const t of this.whirlwinds.live()) if (Math.hypot(t.at.x - at.x, t.at.z - at.z) < 5) { t.want.hot = 1; t.want.cold = 0; }
    };
    phoenix.onBurst = (at, dir) => {
      this.emit('ember', at, 7.2, dir, 78); this.push(at, 8, 9, 6); this.scorch(at.x, at.z, 4, 1); camera.shake = Math.max(camera.shake, 0.7);
      this.blaze(at, 60, 7); this.dent(at, 3.3, 2, 1, 6); this.flare = 2.4; this.flareAt.copy(at); this.flareColor = 0xff8a3a;
      this.onBoom(at, false);
    };
    for (const h of [hole, this.maw]) {
      h.onPulse = (at, size) => { this.emit('star', at.clone(), 5.5 * size ** 0.8, UP, 9 * size ** 0.7); if (living.fireAt(at.x, at.z) > 0.2) h.hot = 1; };
      h.onFeast = (at, r) => this.chunks.swallow(at, r) + this.onGulp(at, r + 0.8);
      h.onGnaw = (at, size) => {
        // Earth and sea rise to meet it, and the trees round about lose their hold.
        const a = Math.random() * 6.28, d = Math.random() * 3.4 * size, x = at.x + Math.cos(a) * d, z = at.z + Math.sin(a) * d, land = terrainHeight(x, z), sea = this.seaAt(x, z);
        if (at.y - Math.max(land, sea ?? -99) > 7 * size) return;
        this.onPluck(at.x, at.z, 4.5 * size);
        if (sea !== null) { this.w.waves.swell.kick(at.x, at.z, 2.6 * size, 5 + 2.5 * size); particles.emit({ at: v.set(x, sea + 0.2, z), count: 14, spread: 1.2, velocity: v2.set(at.x - x, at.y - sea, at.z - z).multiplyScalar(1.5), scatter: 1.5, life: 0.7, size: 0.2, look: 'drop', color: [0.84, 0.98, 1], alpha: 1 }); return; }
        this.w.earth.crater(x, z, 1.1 + 0.9 * size, 0.28 + 0.2 * size);
        for (let i = 0; i < 2; i++) this.chunks.toss('earth', v.set(x, land + 0.7, z), v2.set((at.x - x) * 0.8, 9 + 2 * size, (at.z - z) * 0.8), 0.3 + Math.random() * 0.25 * size);
        particles.emit({ at: v.set(x, land + 0.3, z), count: 10, spread: 1.4, velocity: v2.set(at.x - x, at.y - land, at.z - z).multiplyScalar(1.4), scatter: 1.4, life: 0.75, size: 0.17, look: 'dot', color: [0.42, 0.31, 0.2], alpha: 1 });
      };
      h.onBurst = (at, hot, size) => {
        const k = (hot ? 1.4 : 1) * size ** 0.8;
        if (hot) this.mix('Supernova', at);
        this.emit('star', at, 7.5 * k, UP, 85 * k); if (hot) { this.emit('ember', at, 9 * size ** 0.8, UP, 30); this.scorch(at.x, at.z, 6, 1); this.blaze(at, 60, 10); }
        this.push(at, HOLE_REACH * k, 15, 8); camera.shake = Math.max(camera.shake, Math.min(1.2, 0.9 * k)); this.flare = 3.4; this.flareAt.copy(at); this.flareColor = hot ? 0xffa050 : 0xa070ff;
        this.ripples.fire(at.clone().setY(at.y - 1.2), 9 * k, false); this.dent(at, Math.min(8, 4.4 * k), Math.min(4.6, 3.1 * k), hot ? 1 : 0, 7);
        particles.emit({ at, count: Math.round(110 * Math.min(1.5, k)), scatter: 15 * k, life: 1.1, size: 0.26, look: 'spark', color: hot ? [1, 0.75, 0.4] : [0.8, 0.66, 1], alpha: 1, glow: 1 });
        particles.emit({ at, count: 30, spread: 0.6, scatter: 7 * k, life: 0.9, size: 1.7 * k, grow: 1.2, color: hot ? [1, 0.4, 0.1] : [0.42, 0.16, 0.95], alpha: 0.6, glow: 1 });
        this.onBoom(at, true);
      };
    }
    stars.onHit = (at) => { this.emit('star', at, 1.5, UP, 13, -1, false, undefined, 'burst'); if (at.y - terrainHeight(at.x, at.z) < 1) this.dent(at, 1.25, 0.45, 0.35); };
  }
  onBoom: (at: Vector3, star: boolean) => void = () => {};
  /** The ground broke open. */
  onCrack: (at: Vector3) => void = () => {};
  private flight = 0;
  private flare = 0;
  private flareAt = new Vector3();
  private flareColor = 0xff8a3a;
  private blaze(at: Vector3, n: number, force: number) {
    const p = this.w.particles;
    p.emit({ at, count: n, spread: 0.8, velocity: v.set(0, 2.5, 0), scatter: force, gravity: -2, life: 0.9, size: 1.5, grow: 0.5, look: 'flame', color: [1, 0.5, 0.14], alpha: 0.95, glow: 0.8 });
    p.emit({ at, count: n * 0.7, velocity: v.set(0, 4, 0), scatter: force * 1.3, gravity: 9, life: 1.2, size: 0.16, look: 'spark', color: [1, 0.72, 0.3], alpha: 1, glow: 1 });
  }
  /** Fire meets the world: it lights growth, and turns ice and water to steam. */
  private scorch(x: number, z: number, r: number, heat: number) {
    const { living } = this.w, at = ground.set(x, Math.max(terrainHeight(x, z), this.w.waves.sample(x, z).y) + 0.5, z);
    if (living.melt(x, z, r, heat) > r * 1.2) { this.mix('Steam', at.clone()); this.w.particles.emit({ at, count: 8, spread: r * 0.6, velocity: v.set(0, 2.6, 0), scatter: 1, life: 1.6, size: 1.3, grow: 1.6, look: 'mist', color: [0.95, 0.98, 1], alpha: 0.4 }); } else if (terrainHeight(x, z) > 0.3) living.ignite(x, z, r * 0.42, 0.22);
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
      this.emit('surge', at, 7.5, t.dir, 30);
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
    this.emit('bolt', to, 2, t.dir, 20);
    for (const f of this.onZap) f(to);
  }

  reset() {
    for (const id of POWER_IDS) this.ready[id] = this.quick[id] = 1;
    for (const f of Object.values(this.flows)) f.reset();
    this.rock.reset(); this.shaping.reset(); this.grasp = false;
    this.ripples.reset(); this.held = false; this.streaming = null;
    this.sweeps.length = this.casts.length = this.later.length = 0;
    this.told.clear(); this.chunks.reset();
    this.phoenix.reset(); this.hole.reset(); this.maw.reset(); this.conjure.reset(); this.stars.reset(); this.flare = 0;
    this.ice.reset(); this.whirlwinds.reset(); this.lightning.reset(); this.breakers.reset();
  }

  hold(on: boolean) { this.held = on; }
  /** The open hand is held out. */
  shape(on: boolean) { this.grasp = on; }
  /** How far the view was turned this frame, in radians: right, and up. */
  readonly steer = { x: 0, y: 0 };

  /** Where the element should go: at whatever is locked, else at whatever is roughly ahead, else where you look. */
  private seek(reach: number): Mark | null {
    const { player, camera } = this.w, o = player.position;
    if (this.locked && this.locked.position.distanceTo(o) < reach * 1.6) return this.locked;
    camera.forward(ahead);
    let best: Mark | null = null, least = Infinity;
    for (const m of this.marks()) {
      const dx = m.position.x - o.x, dz = m.position.z - o.z, d = Math.hypot(dx, dz), cos = (dx * ahead.x + dz * ahead.z) / (d || 1);
      if (d - m.radius > reach || (cos < 0.72 && d > 4.5)) continue;
      const score = d / reach + (1 - cos) * 1.5;
      if (score < least) { least = score; best = m; }
    }
    return best;
  }

  /** Works the held element for one frame. */
  private pour(dt: number) {
    const { player, camera, creature } = this.w, id = this.current, want = this.held && !this.casts.length && !this.shaping.active, on = want && player.rolling <= 0;
    this.streaming = on ? id : null;
    const hand = creature.hand.clone(), mark = on ? this.seek(id === 'bolt' ? 19 : id === 'star' ? 18 : 15) : null;
    if (on) {
      if (mark) {
        v.copy(mark.position).sub(hand);
        // Water drops on the way, so aim above.
        if (id === 'surge') v.y += 0.011 * v.lengthSq();
        v.normalize();
      } else {
        // Straight ahead along the view, lifted enough to clear rising ground.
        camera.forward(ahead);
        let p = clamp(0.3 - camera.pitch, -0.6, 0.55);
        for (const d of [4, 8, 12]) p = Math.max(p, Math.atan2(terrainHeight(hand.x + ahead.x * d, hand.z + ahead.z * d) + 1 - hand.y, d) - (id === 'surge' ? 0.03 : 0.06));
        v.copy(ahead).multiplyScalar(Math.cos(p)).setY(Math.sin(p));
      }
      if (this.aim.dot(v) < 0.2) this.aim.copy(v); else this.aim.lerp(v, 1 - Math.exp(-16 * dt)).normalize();
      player.aim = Math.atan2(this.aim.x, this.aim.z); this.pitch = Math.asin(clamp(this.aim.y, -1, 1));
    } else if (!want && !this.casts.length && !this.shaping.active && !this.conjure.turning) player.aim = null;
    const turned = Math.abs(angleDelta(player.facing, Math.atan2(this.aim.x, this.aim.z))) < 1.1;
    const list = on || this.flows[id as FlowKind]?.live ? [...this.marks()] : [];
    const blocked = (p: Vector3, r: number) => { for (const m of list) if (m.position.distanceTo(p) < m.radius + r * 0.6) return true; return false; };
    for (const f of Object.values(this.flows)) if (f.live || (on && f.kind === id)) f.update(dt, hand, this.aim, on && turned && f.kind === id, blocked);
    if (!on || !turned) { this.arcs = Math.min(this.arcs, 0.05); return; }
    this.tick += dt; this.arcs += dt;
    if (id === 'bolt') { this.chain(hand, mark); return; }
    if (id === 'stone') { for (; this.arcs >= SHARD; this.arcs -= SHARD) this.rock.shoot(hand, this.aim); if (this.tick > 0.24) { this.tick = 0; this.w.particles.emit({ at: hand, count: 3, spread: 0.15, velocity: v.copy(this.aim).multiplyScalar(5), scatter: 1.4, gravity: 9, life: 0.5, size: 0.11, look: 'dot', color: [0.5, 0.42, 0.33], alpha: 1 }); } return; }
    const flow = this.flows[id], { living, particles, waves } = this.w;
    if (this.tick < TICK) { if (id === 'surge' && flow.struck) this.splash(flow.tip); return; }
    this.tick = 0;
    const hit = this.nextId++, power = STREAM_DPS[id] * TICK, dir = this.aim.clone();
    this.emit(id, flow.tip.clone(), id === 'surge' ? 1.3 : 1.9, dir, power, -1, false, hit, 'stream');
    flow.along((p, r) => {
      this.emit(id, p.clone(), r + 0.35, dir, power, -1, false, hit, 'stream');
      const floor = Math.max(terrainHeight(p.x, p.z), waves.sample(p.x, p.z).y), low = p.y - floor < 2.4 + r * 0.4;
      // Breath settles on whatever it passes over: enough of it makes a road across the sea.
      if (id === 'frost' && low) { living.freeze(p.x, p.z, 1.3 + r * 0.9, 0.16, (near) => 1.9 * smoothstep(0, 0.5, near)); if (Math.random() < 0.16 && terrainHeight(p.x, p.z) > 0.3) this.ice.needle(ground.set(p.x + (Math.random() - 0.5) * r, floor, p.z + (Math.random() - 0.5) * r)); }
    });
    // Spray, breath and dust carried along inside it
    flow.along((p, r) => {
      v.copy(dir).multiplyScalar(id === 'surge' ? 17 : 11);
      if (id === 'surge') particles.emit({ at: p, count: 2, spread: r * 0.8, velocity: v, scatter: 2.2, gravity: 11, life: 0.55, size: 0.19, look: 'drop', color: [0.84, 0.98, 1], alpha: 0.95 });
      else if (id === 'ember') particles.emit({ at: p, count: 3, spread: r * 0.6, velocity: v.setY(v.y + 1.5), scatter: 1.4, life: 0.55, size: 0.5 + r * 0.7, grow: 0.7, look: 'flame', color: [1, 0.52, 0.15], alpha: 0.9, glow: 0.75 });
      else if (id === 'star') particles.emit({ at: p, count: 1, spread: r * 1.6, velocity: v.multiplyScalar(0.35), scatter: 0.9, life: 0.5, size: 0.15, look: 'spark', color: Math.random() < 0.5 ? [0.75, 0.55, 1] : [1, 0.96, 1], alpha: 1, glow: 1 });
      else particles.emit({ at: p, count: 1, spread: r * 0.5, velocity: v, scatter: 1, life: 0.6, size: 0.5 + r * 0.55, grow: 1.5, look: 'mist', color: id === 'frost' ? [0.86, 0.97, 1] : [0.94, 1, 0.96], alpha: id === 'frost' ? 0.34 : 0.2 });
      if (id === 'frost') particles.emit({ at: p, count: 1, spread: r, velocity: v, scatter: 1.5, gravity: 2, life: 0.8, size: 0.09, look: 'spark', color: [0.75, 0.95, 1], alpha: 1, glow: 1 });
    });
    for (const a of this.w.physics.actors) {
      if (!a.body.isDynamic() || a.curP.distanceTo(flow.tip) > 2.6) continue;
      const k = a.body.mass() * (id === 'gale' ? 2.6 : id === 'surge' ? 1.5 : 0.2);
      a.body.applyImpulse({ x: dir.x * k, y: (dir.y + 0.35) * k, z: dir.z * k }, true);
    }
    if (id === 'surge' && flow.struck) { living.soak(flow.tip.x, flow.tip.z, 1.8, 0.3); this.splash(flow.tip); }
    if (id === 'ember') {
      if (flow.struck) this.scorch(flow.tip.x, flow.tip.z, 1.5, 0.3);
      flow.along((p) => { if (p.y - Math.max(terrainHeight(p.x, p.z), 0) < 1.8) living.melt(p.x, p.z, 1.6, 0.16); for (const h of [this.hole, this.maw]) if (h.live && h.at.distanceTo(p) < 4.5) h.hot = 1; for (const t of this.whirlwinds.live()) if (Math.hypot(t.at.x - p.x, t.at.z - p.z) < 4) { t.want.hot = 1; t.want.cold = 0; } });
      particles.emit({ at: flow.tip, count: 3, spread: 0.5, velocity: v.copy(dir).multiplyScalar(3).setY(3), scatter: 2.5, gravity: 5, life: 0.8, size: 0.13, look: 'spark', color: [1, 0.7, 0.3], alpha: 1, glow: 1 });
      this.flare = Math.max(this.flare, 0.5); this.flareAt.copy(flow.tip).lerp(hand, 0.5); this.flareColor = 0xff8a3a;
    }
    if (id === 'star') { particles.emit({ at: flow.tip, count: 7, scatter: 4, life: 0.45, size: 0.18, look: 'spark', color: [0.84, 0.7, 1], alpha: 1, glow: 1 }); particles.emit({ at: flow.tip, count: 1, scatter: 0.2, life: 0.25, size: 1.5, grow: 0.5, color: [0.55, 0.3, 1], alpha: 0.6, glow: 1 }); this.flare = Math.max(this.flare, 0.4); this.flareAt.copy(flow.tip); this.flareColor = 0xa070ff; }
    if (id === 'frost') particles.emit({ at: flow.tip, count: 5, spread: 1, velocity: v.copy(dir).multiplyScalar(4), scatter: 1.2, gravity: 1.5, life: 1, size: 0.1, look: 'spark', color: [0.75, 0.95, 1], alpha: 1, glow: 1 });
    if (id === 'gale') { flow.along((p) => { if (Math.random() < 0.5) particles.emit({ at: p, count: 1, spread: 0.9, velocity: v.copy(dir).multiplyScalar(13), scatter: 2, life: 0.8, size: 0.14, look: 'dot', color: Math.random() < 0.6 ? [0.45, 0.68, 0.25] : [0.86, 0.72, 0.35], alpha: 1 }); }); player.impulse.addScaledVector(dir, player.motion === 'ground' ? 0 : -0.35); }
  }

  private splash(at: Vector3) {
    const p = this.w.particles;
    p.emit({ at, count: 3, spread: 0.3, velocity: v.copy(this.aim).multiplyScalar(-3).setY(3.4), scatter: 3.2, gravity: 12, life: 0.7, size: 0.13, look: 'drop', color: [0.82, 0.97, 1], alpha: 0.95 });
    if (Math.random() < 0.5) p.emit({ at, count: 1, spread: 0.3, velocity: v.set(0, 1.4, 0), scatter: 1.2, life: 1, size: 0.8, grow: 1.7, look: 'mist', color: [0.92, 0.99, 1], alpha: 0.34 });
  }

  /** Lightning from the hand that leaps on to whoever stands near. */
  private chain(hand: Vector3, mark: Mark | null) {
    const { particles, living, waves } = this.w, path: Mark[] = mark ? [mark] : [];
    if (mark) for (let i = 0; i < (this.gifts.has('longchain') ? 4 : 2); i++) {
      const last = path[path.length - 1]!;
      let next: Mark | null = null, near = 9;
      for (const m of this.marks()) { const d = m.position.distanceTo(last.position); if (!path.includes(m) && d < near) { near = d; next = m; } }
      if (next) path.push(next); else break;
    }
    const strike = this.tick >= TICK, flash = this.arcs >= 0.035;
    if (flash) {
      this.arcs = 0;
      let from = hand;
      for (const m of path) { for (let i = 0; i < 2; i++) this.lightning.arc(from, m.position, i ? 0.24 : 0.55, 1.25, 0.06, 0.16); from = m.position; }
      if (!mark) for (let i = 0; i < 3; i++) {
        // Nothing to hit: it forks and claws at the ground ahead.
        const a = (Math.random() - 0.5) * 0.9, d = 5 + Math.random() * 6, x = hand.x + (this.aim.x * Math.cos(a) - this.aim.z * Math.sin(a)) * d, z = hand.z + (this.aim.z * Math.cos(a) + this.aim.x * Math.sin(a)) * d, floor = Math.max(terrainHeight(x, z), waves.sample(x, z).y);
        v2.set(x, Math.max(floor + 0.05, hand.y + this.aim.y * d - Math.random() * 1.2), z);
        this.lightning.arc(hand, v2, i ? 0.25 : 0.45, 1, 0.07, 0.24);
        if (v2.y < floor + 0.5) particles.emit({ at: v2, count: 3, scatter: 3, velocity: v.set(0, 2.5, 0), gravity: 13, life: 0.4, size: 0.12, look: 'spark', color: [0.7, 0.88, 1], alpha: 1, glow: 1 });
      }
      this.sting = 1; this.lightAt.copy(path[0]?.position ?? v2);
    }
    if (!strike) return;
    this.tick = 0;
    const dir = this.aim.clone();
    path.forEach((m, i) => {
      this.emit('bolt', m.position.clone(), 0.5, dir, STREAM_DPS.bolt * TICK * 0.72 ** i, -1, false, this.nextId++, 'stream');
      particles.emit({ at: m.position, count: 5, spread: m.radius * 0.6, scatter: 4.5, velocity: v.set(0, 1.5, 0), gravity: 12, life: 0.45, size: 0.13, look: 'spark', color: [0.7, 0.88, 1], alpha: 1, glow: 1 });
    });
    if (!mark) { living.electrify(v2.x, v2.z, 5); this.emit('bolt', v2.clone(), 1.6, dir, STREAM_DPS.bolt * TICK, -1, false, this.nextId++, 'stream'); }
  }

  /** The quick move of the element in hand. */
  burst(id: PowerId = this.current) {
    if (this.quick[id] < 1 || this.casts.length || this.shaping.active) return false;
    this.quick[id] = 0;
    const { player, particles, living, camera, water } = this.w, o = player.position, now = this.w.physics.time, dir = this.w.camera.forward(new Vector3());
    const after = (t: number, run: () => void) => this.later.push({ at: now + t, run });
    switch (id) {
      case 'surge': for (const wait of this.gifts.has('tides') ? [0.1, 0.55] : [0.1]) after(wait, () => {
        const at = o.clone(), sea = this.seaAt(at.x, at.z);
        this.ripples.fire(at.clone().setY(at.y - 0.9), 7.5, true);
        if (sea !== null) { water.shock(at.x, at.z, 10); this.w.waves.swell.kick(at.x, at.z, 3.4, -7); } else living.soak(at.x, at.z, 7, 0.7);
        this.push(at, 7.5, 10, 3); this.emit('surge', at, 7.2, dir, 32, -1, false, undefined, 'burst'); camera.shake = Math.max(camera.shake, 0.3);
      }); break;
      case 'gale': after(0.1, () => {
        const at = o.clone();
        player.launch(13.5); this.ripples.fire(at.clone().setY(at.y - 0.9), 5, false);
        this.push(at, 7, 3, 9); this.emit('gale', at, 6.5, dir, 18, -1, false, undefined, 'burst');
        for (let i = 0; i < 40; i++) { const a = i * 0.7, h = (i / 40) * 7, r = 1 + h * 0.22; particles.emit({ at: v.set(at.x + Math.cos(a) * r, at.y - 0.8 + h * 0.3, at.z + Math.sin(a) * r), count: 1, velocity: v2.set(-Math.sin(a) * 7, 6 + h * 1.6, Math.cos(a) * 7), scatter: 0.6, life: 0.9, size: i % 4 ? 0.8 : 0.16, grow: 1.3, look: i % 4 ? 'mist' : 'dot', color: i % 4 ? [0.9, 0.98, 0.93] : [0.5, 0.72, 0.28], alpha: i % 4 ? 0.34 : 1 }); }
      }); break;
      case 'frost': after(0.15, () => {
        const at = o.clone();
        this.ice.ring(at, 6); this.emit('frost', at, 6.3, dir, 30, -1, false, undefined, 'burst'); camera.shake = Math.max(camera.shake, 0.3);
        for (let i = 0; i < 20; i++) { const a = i * 0.314; particles.emit({ at: v.set(at.x + Math.cos(a), at.y - 0.6, at.z + Math.sin(a)), count: 1, velocity: v2.set(Math.cos(a) * 8, 0.8, Math.sin(a) * 8), scatter: 0.8, life: 1.3, size: 1, grow: 1.6, look: 'mist', color: [0.86, 0.97, 1], alpha: 0.4 }); }
      }); break;
      case 'ember': after(0.1, () => {
        const at = o.clone();
        this.emit('ember', at, 6.6, dir, 34, -1, false, undefined, 'burst'); this.push(at, 7, 8, 5); this.scorch(at.x, at.z, 4.5, 0.8); camera.shake = Math.max(camera.shake, 0.35);
        for (let i = 0; i < 48; i++) { const a = i * 0.1309, q = 7 + Math.random() * 5; particles.emit({ at: v.set(at.x + Math.cos(a) * 0.8, at.y - 0.5 + Math.random() * 0.5, at.z + Math.sin(a) * 0.8), count: 1, velocity: v2.set(Math.cos(a) * q, 1 + Math.random() * 2, Math.sin(a) * q), scatter: 0.5, gravity: -2, life: 0.75, size: 1.15, grow: 0.9, look: 'flame', color: [1, 0.44, 0.11], alpha: 0.85, glow: 0.45 }); }
        particles.emit({ at, count: 36, velocity: v.set(0, 5, 0), scatter: 8, gravity: 10, life: 1, size: 0.15, look: 'spark', color: [1, 0.74, 0.34], alpha: 1, glow: 1 });
        this.flare = 2; this.flareAt.copy(at); this.flareColor = 0xff8a3a;
      }); break;
      case 'star': {
        const near = [...this.marks()].filter((m) => m.position.distanceTo(o) < 21).sort((a, b) => (a === this.locked ? -99 : a.position.distanceTo(o)) - (b === this.locked ? -99 : b.position.distanceTo(o))).slice(0, 4);
        this.stars.fire(o, dir, near);
        if (this.gifts.has('starfall')) after(1.3, () => this.stars.fire(o, dir, near));
        break;
      }
      case 'bolt': {
        const near = [...this.marks()].filter((m) => m.position.distanceTo(o) < 18).sort((a, b) => (a === this.locked ? -99 : a.position.distanceTo(o)) - (b === this.locked ? -99 : b.position.distanceTo(o)));
        for (let i = 0; i < 3; i++) after(0.1 + i * 0.13, () => {
          const m = near.length ? near[i % near.length]! : null, a = (i - 1) * 0.55, at = m ? m.position.clone() : new Vector3(o.x + (dir.x * Math.cos(a) - dir.z * Math.sin(a)) * 7, 0, o.z + (dir.z * Math.cos(a) + dir.x * Math.sin(a)) * 7);
          const land = terrainHeight(at.x, at.z), floor = Math.max(land, this.w.waves.sample(at.x, at.z).y);
          if (!m) at.y = floor;
          this.lightning.smite(at); this.sting = 2.5; this.lightAt.copy(at); this.push(at, 4, 5, 5);
          this.emit('bolt', at, 2.6, dir, 30, -1, false, undefined, 'burst');
          if (living.electrify(at.x, at.z, 8) > 4) this.emit('bolt', ground.set(at.x, floor + 0.5, at.z).clone(), 8, dir, 16, -1, true, undefined, 'burst');
          camera.shake = Math.max(camera.shake, 0.35);
          for (const f of this.onZap) f(at);
          if (at.y - floor < 1.4) this.dent(at, 1.5, 0.6, 0.7, 1);
        });
        break;
      }
      case 'stone': for (const wait of this.gifts.has('aftershock') ? [0.14, 0.8] : [0.14]) after(wait, () => {
        // The ground heaves up in a ring, and rock comes through it.
        const at = o.clone(), low = at.y - terrainHeight(at.x, at.z) < 3;
        this.emit('stone', at, 6.6, dir, 34, -1, false, undefined, 'burst'); this.push(at, 7, 5, 8); camera.shake = Math.max(camera.shake, 0.45); this.ripples.fire(at.clone().setY(at.y - 0.9), 6.5, false);
        if (!low) return;
        this.w.earth.mould(at.x, at.z, 7, 1, (d, was) => { const to = 0.75 * Math.exp(-(((d - 0.64) / 0.13) ** 2)); return to > was ? to : null; }, 0.9);
        for (let i = 0; i < 18; i++) { const a = (i / 18) * 6.283 + Math.random() * 0.2, d = i % 2 ? 4.9 : 3.3, x = at.x + Math.cos(a) * d, z = at.z + Math.sin(a) * d; if (terrainHeight(x, z) > -1.5) this.rock.spire(x, z, (i % 2 ? 2.1 : 1.4) + Math.random() * 0.8, 0.5 + Math.random() * 0.2, d * 0.03, 2.6, ground.set(Math.cos(a) * 0.55, 0, Math.sin(a) * 0.55)); }
        particles.emit({ at, count: 46, spread: 3, velocity: v.set(0, 6, 0), scatter: 5, gravity: 14, life: 1.1, size: 0.18, look: 'dot', color: [0.4, 0.29, 0.18], alpha: 1 });
      }); break;
    }
    for (const f of this.onBurst) f(id);
    return true;
  }

  /** The great power of an element. */
  cast(id: PowerId, stick: { x: number; z: number }) {
    if (this.ready[id] < 1 || this.shaping.active) return false;
    this.streaming = null;
    const { player, camera } = this.w;
    const dir = Math.hypot(stick.x, stick.z) > 0.25 ? new Vector3(stick.x, 0, stick.z).normalize() : camera.forward(new Vector3()).setY(0).normalize();
    this.ready[id] = 0;
    this.casts.push(this[id](dir));
    player.aim = null; player.facing = Math.atan2(dir.x, dir.z);
    for (const f of this.onCast) f(id, dir);
    return true;
  }

  private emit(kind: PowerId, at: Vector3, radius: number, dir: Vector3, damage: number, cos = -1, conducted = false, id = this.nextId++, weight: Hit['weight'] = 'big') {
    const hit: Hit = { id, kind, at, radius, dir, cos, conducted, damage: damage * this.might, weight };
    for (const f of this.onHit) f(hit);
    return hit;
  }

  /** A dodge that strikes. One call to begin it, then one each frame with the same id. */
  get stepId() { return this.nextId++; }
  pass(at: Vector3, id: number) { this.emit(this.current, at.clone(), 1.7, UP, 22, -1, false, id, 'burst'); }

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

  /** Something built stands within r of here. */
  private solid(p: Vector3, r: number) { const d = v.copy(p).sub(this.w.player.position).setY(0).normalize(); return this.w.physics.ray(p, d, r, 'solid') !== null; }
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
          player.velocity.y = Math.max(player.velocity.y, Math.min(9.5, player.velocity.y + (20 + 20) * lift * dt));
        }
        for (let i = 0; i < 2; i++) {
          const a = age * 11 + i * Math.PI + Math.random() * 0.5, r = 1.6 - age * 0.5;
          particles.emit({ at: v.set(player.position.x + Math.cos(a) * r, player.position.y - 0.9 + age * 1.2, player.position.z + Math.sin(a) * r), count: 1, velocity: v2.set(-Math.sin(a) * 6, 2.5, Math.cos(a) * 6), scatter: 0.4, life: 0.8, size: 0.65, grow: 1.3, look: 'mist', color: [0.9, 0.98, 0.93], alpha: 0.4 });
        }
      },
    };
  }

  /** Fire: embers climb overhead, become a bird, and the arm sends it off. */
  private ember(dir: Vector3): Cast {
    const { player, camera } = this.w, mark = this.seek(34);
    this.flight = this.nextId++;
    this.phoenix.rise(player.position, dir, () => (mark && (mark as { alive?: boolean }).alive !== false ? mark.position : null));
    return { id: 'ember', age: 0, dir, until: 1.35, stages: [[HATCH, () => { camera.shake = Math.max(camera.shake, 0.4); player.impulse.addScaledVector(dir, -4); }]] };
  }

  /** Space: the sky is pressed into a point between the palms and thrown. */
  private star(dir: Vector3): Cast {
    const { player, creature, particles } = this.w;
    return {
      id: 'star', age: 0, dir, until: 1.25,
      stages: [[0.75, () => {
        const mark = this.seek(20), o = player.position, d = mark ? clamp(mark.position.distanceTo(o) - 1.5, 5, 18) : 12, to = mark ? v.copy(mark.position).sub(o).setY(0).normalize() : dir, x = o.x + to.x * d, z = o.z + to.z * d;
        this.spare().open(creature.hand.clone(), new Vector3(x, Math.max(terrainHeight(x, z), this.w.waves.sample(x, z).y) + 2.7, z));
        player.impulse.addScaledVector(dir, -3);
      }]],
      each: (age) => {
        if (age > 0.75) return;
        // Light bends in towards the hands.
        const a = Math.random() * 6.28, b = Math.random() * 2.4 - 0.7, r = 2.6, at = creature.hand;
        v.set(at.x + Math.cos(a) * r, at.y + b, at.z + Math.sin(a) * r);
        particles.emit({ at: v, count: 2, spread: 0.3, velocity: v2.subVectors(at, v).multiplyScalar(3.2), scatter: 0.3, life: 0.45, size: 0.17, grow: -0.6, look: 'spark', color: [0.8, 0.65, 1], alpha: 1, glow: 1 });
      },
    };
  }

  /** Ice: a hand to the ground, and frost creeps out from it over water, land, or both. */
  private frost(dir: Vector3): Cast {
    const { player, particles } = this.w, o = new Vector3(), id = this.nextId++;
    const front = (d: number) => () => {
      const x = o.x + dir.x * d, z = o.z + dir.z * d;
      this.emit('frost', new Vector3(x, Math.max(terrainHeight(x, z), this.w.waves.sample(x, z).y) + 0.3, z), 5.5, dir, 35, -1, false, id);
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

  /** Earth: a fist to the ground, and it splits open along a line, with rock standing up on both sides. */
  private stone(dir: Vector3): Cast {
    const { player, particles, camera, waves, earth } = this.w, o = new Vector3(), id = this.nextId++, N = 14;
    const crack = (i: number) => () => {
      const d = 3 + i * 2, bend = Math.sin(i * 1.3) * 0.55, x = o.x + dir.x * d - dir.z * bend, z = o.z + dir.z * d + dir.x * bend, land = terrainHeight(x, z), at = new Vector3(x, Math.max(land, this.seaAt(x, z) ?? land) + 0.6, z);
      this.emit('stone', at, 3.8, dir, 78, -1, false, id); this.push(at, 4, 4, 8); camera.shake = Math.max(camera.shake, 0.5);
      if (land < -0.8) { waves.swell.kick(x, z, 2.6, 9); particles.emit({ at, count: 24, spread: 1, velocity: v.set(0, 10, 0), scatter: 3, gravity: 13, life: 1.2, size: 0.22, look: 'drop', color: [0.86, 0.98, 1], alpha: 0.95 }); }
      else earth.mould(x, z, 2.9, 1, (q, was) => { const to = -2.9 * (1 - smoothstep(0.08, 0.66, q)) + 0.5 * Math.exp(-(((q - 0.8) / 0.12) ** 2)); return to < was || q > 0.68 ? to : null; }, 1);
      if (land > -5) for (const s of [-1, 1]) { const w = 1.9 + Math.random() * 0.7; this.rock.spire(x - dir.z * s * w, z + dir.x * s * w, 2.3 + Math.random() * 1.7 + Math.max(0, -land), 0.62 + Math.random() * 0.3, 0.04, 5 + Math.random(), ground.set(-dir.z * s * 0.6, 0, dir.x * s * 0.6)); }
      particles.emit({ at, count: 20, spread: 1.2, velocity: v.set(0, 7, 0), scatter: 4, gravity: 14, life: 1.1, size: 0.19, look: 'dot', color: [0.38, 0.27, 0.17], alpha: 1 });
      particles.emit({ at, count: 3, spread: 1.5, velocity: v.set(0, 1.6, 0), scatter: 1.4, life: 1.8, size: 1.5, grow: 1.7, look: 'mist', color: [0.68, 0.58, 0.45], alpha: 0.34 });
      if (i % 3 === 0) this.onCrack(at);
    };
    return { id: 'stone', age: 0, dir, until: 1.7, stages: [[SLAM, () => { o.copy(player.position); camera.shake = Math.max(camera.shake, 0.6); }], ...Array.from({ length: N }, (_, i): [number, () => void] => [SLAM + 0.02 + i * 0.062, crack(i)])] };
  }

  /** Lightning: charge gathers in hand and cloud, a leader seeks the best target, and the strokes follow. */
  private bolt(dir: Vector3): Cast {
    const { player, camera, creature } = this.w, o = player.position;
    let best: Vector3 | null = this.locked && this.locked.position.distanceTo(o) < 46 ? this.locked.position : null, bestScore = best ? -Infinity : Infinity;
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
      const hit = this.emit('bolt', at.clone(), 4.2, dir, 95), sea = this.seaAt(at.x, at.z), { living } = this.w, land = terrainHeight(at.x, at.z);
      if (at.y - Math.max(land, sea ?? land) < 4 && this.ice.shatter(at, 6)) { this.push(at, 8, 5, 6); this.mix('Shatter', at); }
      const wet = sea !== null && at.y - sea < 2.5;
      if (wet) {
        this.push(at, 18, 1.5, 3.5);
        this.emit('bolt', new Vector3(at.x, sea, at.z), 18, dir, 45, -1, true, hit.id);
      } else if (at.y - land < 5) {
        // Wet ground carries it outward; dry growth burns.
        if (living.electrify(at.x, at.z, 15) > 6) {
          this.mix('Live ground', at);
          this.later.push({ at: this.w.physics.time + 0.3, run: () => this.emit('bolt', new Vector3(at.x, land + 1, at.z), 15, dir, 45, -1, true, hit.id) });
        } else if (living.ignite(at.x, at.z, 4.6)) this.mix('Wildfire', at);
      }
      this.dent(at, 2.7, 1.8, 0.9, 6);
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
    for (const id of POWER_IDS) { this.ready[id] = Math.min(1, this.ready[id] + (dt / COOLDOWN[id]) * (this.gifts.has('breath') ? 1.5 : 1)); this.quick[id] = Math.min(1, this.quick[id] + (dt / QUICK[id]) * (this.gifts.has('hands') ? 1.5 : 1)); }
    this.casts = this.casts.filter((c) => {
      c.age += dt;
      while (c.stages.length && c.age >= c.stages[0]![0]) c.stages.shift()![1]();
      c.each?.(c.age, dt);
      return c.stages.length > 0 || c.age < c.until;
    });
    const now = this.w.physics.time, { living } = this.w;
    this.shaping.span = this.gifts.has('grasp') ? 1.5 : 1;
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
        this.emit('surge', at, 5.5, dir, 60, -1, false, s.id);
        if (living.soak(px, pz, 5, 0.3) > 5) this.mix('Steam', at);
        // It breaks up the ice it meets and carries the cold along with it.
        if (living.iceAt(px, pz) > 0.45 && now - s.surge.born > 1.2) {
          this.ice.shatter(at, 5.5, 0.25, 0.2);
          if (!s.cold) { s.cold = true; this.mix('Ice tide', at); }
        }
        if (s.cold) {
          this.emit('frost', at, 5.5, dir, 20, -1, false, s.id + 0.5);
          this.w.particles.emit({ at, count: 3, spread: 3, velocity: v2.set(dx * 6, 2, dz * 6), scatter: 1.5, life: 1.6, size: 1.5, grow: 1.4, look: 'mist', color: [0.84, 0.96, 1], alpha: 0.35 });
        }
        if (s.volt) this.emit('bolt', at, 5, dir, 40, -1, false, s.id + 0.25);
      }
      // Current runs along a charged crest.
      if (s.volt) for (let i = 1; i < ends.length; i++) this.lightning.arc(v.copy(ends[i - 1]!).setY(ends[i - 1]!.y + 0.8), v2.copy(ends[i]!).setY(ends[i]!.y + 0.8), 0.45, 1.1, 0.13, 0.3);
      return true;
    });
  }

  /** Moves everything visible. Call once bodies are in their drawn places. */
  draw(dt: number) {
    const { player, creature } = this.w;
    this.shaping.update(dt, this.grasp, this.current, !this.casts.length && player.rolling <= 0 && this.conjure.state === 'none');
    this.conjure.update(dt, this.steer);
    this.pour(dt); this.ripples.update(dt);
    this.rock.update(dt, (p, r) => { for (const m of this.marks()) if (m.position.distanceTo(p) < m.radius + r) return true; return r > 1 && this.solid(p, r); });
    for (const p of this.chunks.embers()) if (Math.random() < 0.6) this.w.particles.emit({ at: p, count: 1, scatter: 0.4, life: 0.5, size: 0.6, grow: 0.4, look: 'flame', color: [1, 0.45, 0.1], alpha: 0.85, glow: 0.8 });
    this.phoenix.update(dt, player.position); this.hole.update(dt, this.w.camera.camera); this.maw.update(dt, this.w.camera.camera); this.stars.update(dt, player.position, () => this.seek(24));
    this.ice.update(); this.whirlwinds.update(dt); this.breakers.update(dt, player.position);
    this.lightning.update(dt, creature.chest.clone());
    this.light.position.copy(this.lightAt).setY(this.lightAt.y + 3.5);
    this.sting *= Math.exp(-14 * dt);
    const glow = Math.max(this.lightning.glow * 260, this.sting * 45 * (0.6 + Math.random() * 0.6)), burn = Math.min(42, this.w.living.fires * 2) * (0.85 + Math.random() * 0.3);
    this.light.intensity = Math.max(glow, burn);
    if (burn > glow) { this.light.position.copy(this.w.living.blaze).setY(this.w.living.blaze.y + 2.5); this.light.color.setHex(0xff8a3a); } else this.light.color.setHex(0x8fb8ff);
    if (this.phoenix.live) { this.flare = Math.max(this.flare, 0.9); this.flareAt.copy(this.phoenix.at); this.flareColor = 0xff8a3a; }
    if (this.flare * 34 > this.light.intensity) { this.light.intensity = this.flare * 34 * (0.9 + Math.random() * 0.2); this.light.position.copy(this.flareAt); this.light.color.setHex(this.flareColor); }
    // With nothing else alight, the keeper is its own lantern in the dark.
    const lantern = env.uNight.value * 9;
    if (this.light.intensity < lantern) { this.light.intensity = lantern; this.light.position.copy(player.position).setY(player.position.y + 2.2); this.light.color.setHex(0x86c8ff); }
    this.flare *= Math.exp(-4.5 * dt);
  }
}
const UP = new Vector3(0, 1, 0), v = new Vector3(), v2 = new Vector3(), at0 = new Vector3(), ahead = new Vector3(), ground = new Vector3();
