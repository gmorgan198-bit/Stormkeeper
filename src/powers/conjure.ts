import { Color, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, RingGeometry, Scene, SphereGeometry, Vector3, type Texture } from 'three';
import type { FollowCamera } from '../core/camera';
import type { PowerId } from '../core/input';
import { angleDelta, clamp, damp, lerp, smoothstep } from '../core/math';
import { strength, type Swipe } from '../core/swipe';
import type { Player } from '../player';
import { terrainHeight } from '../world/layout';
import { Forms } from './forms';
import type { Ice } from './ice';
import type { Lightning } from './lightning';
import { blend, blow, burden, canSplit, conjure, elements, girth, shatter, sized, title, weight, type Matter } from './matter';
import type { Hit, Mark } from './powers';
import type { Ripples } from './ripple';
import type { ElementWorld } from './shared';
import type { Singularity } from './singularity';
import { Swarm, type Piece } from './swarm';
import type { Whirlwinds } from './whirlwind';

export type ConjureSound = 'rip' | 'splash' | 'freeze' | 'ignite' | 'zap' | 'updraft' | 'press' | 'fling' | 'steam' | 'stone' | 'mix' | 'erupt' | 'icebreak' | 'clap' | 'boom' | 'crystal' | 'select' | 'splashring' | 'strike';
/** What it needs from the other powers. */
export interface Hands {
  scene: Scene; world: ElementWorld; player: Player; camera: FollowCamera; ice: Ice; lightning: Lightning; ripples: Ripples; whirlwinds: Whirlwinds;
  /** A black hole that is not in use. */
  hole: () => Singularity;
  emit: (kind: PowerId, at: Vector3, radius: number, dir: Vector3, damage: number, weight: Hit['weight'], id?: number) => void;
  push: (at: Vector3, radius: number, outward: number, upward: number) => void;
  dent: (at: Vector3, r: number, depth: number, heat?: number, clods?: number) => void;
  scorch: (x: number, z: number, r: number, heat: number) => void;
  blaze: (at: Vector3, n: number, force: number) => void;
  flare: (at: Vector3, power: number, color: number) => void;
  marks: () => Iterable<Mark>;
  locked: () => Mark | null;
  solid: (p: Vector3, dir: Vector3, far: number) => boolean;
  id: () => number;
}

/** What it costs to take something up, and to make it one size bigger. */
const COST = 0.3, GROWTH = 0.14, LONG = 6;
/** How much it grows in a second of holding on. */
export const GROW = 0.75;
const STEPS = 24;
const TINT: Record<PowerId, [number, number, number]> = { surge: [0.7, 0.97, 1], gale: [0.86, 1, 0.92], frost: [0.8, 0.97, 1], bolt: [0.78, 0.88, 1], ember: [1, 0.55, 0.16], star: [0.72, 0.5, 1], stone: [0.5, 0.42, 0.33] };

/**
 * Something taken up into the hand. It stays there while you move, turns into other things as elements are worked into it,
 * and goes where you flick it: further the faster, curved as it was drawn, and steered by the view while it flies.
 */
export class Conjure {
  matter: Matter | null = null;
  state: 'none' | 'held' | 'flying' | 'back' = 'none';
  readonly at = new Vector3();
  readonly speed = new Vector3();
  /** Wound up by drawing circles, 0 to 1. */
  spin = 0;
  /** What it was last turned into. */
  onChange: (did: string, m: Matter) => void = () => {};
  onThrow: (m: Matter) => void = () => {};
  onSound: (s: ConjureSound, at: Vector3) => void = () => {};
  /** Strength left in the hand, and a way to spend it. */
  grip = { get: () => 1, spend: (_: number) => {} };
  private age = 0;
  private power = 0.5;
  private bend = 0;
  private time = 1;
  private target: Mark | null = null;
  private boosts = 0;
  private skips = 0;
  private shot = 0;
  private finger: { x: number; y: number } | null = null;
  private aim = new Vector3();
  private maw: Singularity | null = null;
  private crackle = 0;
  private puff = 0;
  private facing = 0;
  readonly swarm: Swarm;
  private forms: Forms;
  private trail: InstancedMesh;
  private ring: Mesh;

  constructor(private h: Hands, grain: Texture) {
    this.forms = new Forms(h.scene, grain); this.swarm = new Swarm(h.scene);
    const pale = new MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, depthWrite: false, fog: false });
    this.trail = new InstancedMesh(new SphereGeometry(1, 8, 6), pale, STEPS); this.trail.frustumCulled = false; this.trail.visible = false; this.trail.renderOrder = 7;
    this.ring = new Mesh(new RingGeometry(0.8, 1, 40).rotateX(-Math.PI / 2), new MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.8, depthWrite: false, depthTest: false, fog: false })); this.ring.visible = false; this.ring.renderOrder = 7;
    h.scene.add(this.trail, this.ring);
  }

  get held() { return this.state === 'held' || this.state === 'back'; }
  /** In the air, whole or in pieces. */
  get flying() { return this.state === 'flying'; }
  /** The body turns towards a throw for a moment. */
  get turning() { return this.facing > 0; }
  get name() { return this.matter ? title(this.matter) : ''; }
  get burden() { return this.state === 'held' ? burden(this.matter) : 0; }
  get radius() { return this.matter ? girth(this.matter) * (this.matter.split ? 1.5 : 1) : 0; }

  reset() { this.state = 'none'; this.matter = null; this.finger = null; this.spin = this.facing = 0; this.target = null; this.forms.hide(); this.swarm.reset(); this.maw?.reset(); this.maw = null; this.trail.visible = this.ring.visible = false; }

  private surface(x: number, z: number) { return Math.max(terrainHeight(x, z), this.h.world.waves.sample(x, z).y); }
  private seaAt(x: number, z: number) { return this.h.world.waves.sample(x, z).y > terrainHeight(x, z) + 0.5; }

  /** Takes something up. Returns whether there was the strength for it. */
  take(id: PowerId, size = 1) {
    if (this.state !== 'none' || this.grip.get() < COST) return false;
    const { player, camera, world } = this.h, o = player.position, dir = camera.forward(new Vector3()), m = (this.matter = conjure(id, size));
    this.grip.spend(COST); this.state = 'held'; this.age = 0; this.spin = 0; this.finger = null;
    const from = v.set(o.x + dir.x * 5, 0, o.z + dir.z * 5).clone(); from.y = this.surface(from.x, from.z);
    this.at.copy(from); this.speed.set(0, 5, 0);
    if (m.base === 'rock') { this.h.dent(from, 1.7, 1, 0, 4); this.dust(from, 12); camera.shake = Math.max(camera.shake, 0.3); this.onSound('rip', from); }
    else if (m.base === 'water') {
      if (this.seaAt(from.x, from.z)) { world.waves.swell.kick(from.x, from.z, 2.6, -8); this.burstOf('surge', from, 26, 4); } else this.at.copy(this.home(v3));
      this.onSound('splash', from);
    } else { this.at.copy(this.home(v3)); this.onSound(({ ice: 'freeze', fire: 'ignite', spark: 'zap', wind: 'updraft', void: 'press' } as const)[m.base as 'ice'], this.at); }
    if (m.base === 'void') { this.maw = this.h.hole(); this.maw.carry(this.at, m.size, 0, false); }
    this.onChange('', m);
    return true;
  }
  /** Lets it fall apart. */
  drop() { if (!this.held) return; this.burstOf(elements(this.matter!)[0]?.[0] ?? 'star', this.at, 20, 3); this.state = 'none'; this.matter = null; this.forms.hide(); this.swarm.drop(); this.maw?.reset(); this.maw = null; }

  /** Works another element into it. */
  infuse(id: PowerId) {
    if (!this.held || !this.matter) return false;
    const was = this.matter, { matter, did } = blend(was, id);
    this.turnTo(matter); this.burstOf(id, this.at, 26, 3.4);
    this.onSound(({ surge: was.heat ? 'steam' : 'splash', gale: 'updraft', frost: was.heat ? 'steam' : 'freeze', bolt: 'zap', ember: was.base === 'ice' || was.base === 'water' ? 'steam' : 'ignite', star: 'press', stone: 'stone' } as const)[id], this.at);
    if ((id === 'surge' || id === 'frost') && was.heat || (id === 'ember' && (was.base === 'ice' || was.base === 'water'))) this.steam(this.at, 14);
    this.onChange(did, matter);
    return true;
  }
  /** Breaks it into pieces, or draws them back together. In the air it bursts there and then. */
  split() {
    const m = this.matter;
    if (!m) return false;
    if (this.flying) { this.pop(); return true; }
    if (!canSplit(m)) return false;
    this.turnTo(shatter(m)); this.burstOf(elements(m)[0]![0], this.at, 24, 5); this.onSound(m.split ? 'select' : m.base === 'ice' ? 'icebreak' : m.base === 'rock' ? 'stone' : 'crystal', this.at);
    this.onChange(m.split ? 'Drawn together' : 'Shattered', this.matter!);
    return true;
  }
  /** Makes it bigger or smaller, as far as strength allows. */
  grow(by: number) {
    const m = this.matter;
    if (this.state !== 'held' || !m) return;
    if (by > 0) { by = Math.min(by, this.grip.get() / GROWTH); this.grip.spend(by * GROWTH); }
    const next = sized(m, m.size + by);
    if (next.size === m.size) return;
    this.turnTo(next);
    if (by > 0 && Math.random() < 0.5) { const [id] = elements(m)[0] ?? ['star' as PowerId]; const a = Math.random() * 6.28, r = this.radius + 1.6; this.h.world.particles.emit({ at: v.set(this.at.x + Math.cos(a) * r, this.at.y + (Math.random() - 0.5) * 2, this.at.z + Math.sin(a) * r), count: 2, spread: 0.2, velocity: v2.subVectors(this.at, v).multiplyScalar(2.4), scatter: 0.4, life: 0.42, size: 0.2, look: id === 'stone' ? 'dot' : id === 'surge' ? 'drop' : 'spark', color: TINT[id], alpha: 1, glow: id === 'stone' || id === 'surge' ? 0 : 0.9 }); }
  }
  /** Winds it up. turns: how much of a circle was drawn. */
  wind(turns: number) { if (this.state === 'held') this.spin = clamp(this.spin + Math.abs(turns) * 0.34, 0, 1); }
  /** Where a finger has it, from -1 to 1 across the view, or null. */
  drag(at: { x: number; y: number } | null) { this.finger = this.state === 'held' ? at : null; }

  private turnTo(m: Matter) { this.matter = m; if (m.split) this.swarm.gather(m, this.at); else this.swarm.drop(); }

  /** Where it hangs when left alone: ahead, above the shoulder. */
  private home(out: Vector3) {
    // Off to one side where there is room, so that the line of the throw can be seen past it.
    const { player, camera } = this.h, r = this.radius, side = clamp(camera.camera.aspect * 0.85, 0.5, 1.5) + r * 0.25;
    camera.forward(ahead);
    return out.copy(player.position).addScaledVector(ahead, 1.5 + r * 0.9).add(v2.set(-ahead.z * side, 1.15 + r * 1.25, ahead.x * side));
  }
  /** Where a plain throw would come down: on whoever is locked, or further off the higher you look. */
  private where(out: Vector3, near = 0) {
    const { player, camera } = this.h, o = player.position, mark = this.h.locked();
    if (mark && mark.position.distanceTo(o) < 48) return out.copy(mark.position);
    camera.forward(ahead);
    const p = camera.pitch - 0.26, far = near || clamp(17 - p * (p > 0 ? 15 : 54), 5, 44) * (1 + this.spin * 0.25);
    out.set(o.x + ahead.x * far, 0, o.z + ahead.z * far); out.y = this.surface(out.x, out.z);
    return out;
  }

  /** Lets fly. Without a swipe it goes where the line points. */
  throw(s: Swipe | null = null) {
    const m = this.matter;
    if (this.state !== 'held' || !m || this.age < 0.18) return false;
    const { player, camera } = this.h, o = player.position, power = clamp((s ? strength(s.speed) : 0.5) + this.spin * 0.4, 0, 1);
    camera.forward(ahead);
    let bend = 0, target: Mark | null = this.h.locked();
    if (s) {
      // Sideways on the glass is sideways in the world. A downward flick drops it close by.
      const turn = s.y > 0.3 ? 0 : clamp(Math.atan2(s.x, Math.max(-s.y, 0.05)) * 0.75, -1.15, 1.15), far = s.y > 0.3 ? 5 : lerp(8, 58, power), yaw = Math.atan2(ahead.x, ahead.z) - turn - (s.y > 0.3 ? 0 : s.curve * 0.34);
      ahead.set(Math.sin(yaw), 0, Math.cos(yaw)); bend = s.curve;
      if (target && Math.abs(turn) > 0.85) target = null;
      // With nobody locked, it favours whoever stands where you threw it.
      if (!target && s.y < 0.3) { let best = 0.35; for (const k of this.h.marks()) { const d = Math.hypot(k.position.x - o.x, k.position.z - o.z), off = Math.abs(angleDelta(yaw, Math.atan2(k.position.x - o.x, k.position.z - o.z))) + Math.abs(d - far) * 0.006; if (d > 3 && d < far * 1.4 + 6 && off < best) { best = off; target = k; } } }
      this.aim.set(o.x + ahead.x * far, 0, o.z + ahead.z * far); this.aim.y = this.surface(this.aim.x, this.aim.z);
      if (target) this.aim.copy(target.position);
    } else this.where(this.aim);
    this.target = target; this.power = power; this.boosts = this.skips = 0; this.shot = this.h.id(); this.age = 0; this.finger = null;
    const pace = lerp(17, 42, power) * (m.gust ? 1.25 : 1) * (m.light ? 1.1 : 1) / m.size ** 0.18;
    this.facing = 0.45; player.aim = Math.atan2(this.aim.x - o.x, this.aim.z - o.z);
    if (m.split) {
      // Fanned a little, unless there is somebody to fan it at.
      const spread = (target ? target.radius + 1.3 : 2.4 + o.distanceTo(this.aim) * 0.09) * (m.gust ? 1.6 : 1), to = this.aim.clone(), around = target ? [...this.h.marks()].filter((k) => k !== target && k.position.distanceTo(to) < 9).slice(0, 4) : [];
      this.swarm.loose((i) => { const k = around.length && i % 2 ? around[(i >> 1) % around.length]!.position : to, a = i * 2.4, r = Math.sqrt((i % 20) / 20) * spread; return v.set(k.x + Math.cos(a) * r, k.y + (target ? (Math.random() - 0.5) * 1.2 : 0), k.z + Math.sin(a) * r); }, pace * 1.15, power, this.shot, 0.5, bend * 0.4);
      this.time = o.distanceTo(this.aim) / pace; this.bend = bend;
    } else {
      const far = Math.max(1, this.at.distanceTo(this.aim)), t = (this.time = far / pace);
      this.speed.subVectors(this.aim, this.at).divideScalar(t); this.speed.y += weight(m) * t * 0.5;
      // A curved swipe leaves wide and comes round.
      this.bend = (bend * 1.5) / t; if (bend) this.speed.applyAxisAngle(UP, bend * 0.75);
    }
    this.state = 'flying'; this.spin = Math.max(this.spin, Math.abs(bend));
    this.onSound('fling', this.at); this.onThrow(m); camera.shake = Math.max(camera.shake, 0.12 * m.size);
    return true;
  }
  /** One more shove on its way. */
  boost() {
    if (!this.flying || this.boosts >= 2 || this.age < 0.12) return false;
    this.boosts++; this.power = Math.min(1.3, this.power + 0.18); this.speed.multiplyScalar(1.4);
    for (const s of this.swarm.pieces) if (s.mode === 'flying') { s.v.multiplyScalar(1.4); s.power = this.power; }
    if (!this.matter!.split) { this.h.ripples.fire(this.at, 2.4, false); this.burstOf('star', this.at, 12, 3); }
    this.onSound('fling', this.at);
    return true;
  }
  /** Calls it back to the hand. */
  recall() {
    if (!this.flying || !this.matter || this.age < 0.15) return false;
    if (this.matter.split) this.swarm.recall(); else if (this.matter.base === 'void') this.maw!.carry(this.at, this.matter.size, this.matter.heat, false);
    this.state = 'back'; this.age = 0; this.onSound('updraft', this.at);
    return true;
  }
  /** Sends it after somebody else. */
  seek(mark: Mark) { if (!this.flying) return; this.target = mark; this.bend = 0; for (const s of this.swarm.pieces) if (s.mode === 'flying' || s.mode === 'waiting') s.aim.copy(mark.position); }
  /** Bursts where it is: what can break flies on in pieces. */
  private pop() {
    const m = this.matter!;
    if (m.split) return;
    if (m.base === 'void') { this.land(); return; }
    if (m.base !== 'rock' && m.base !== 'ice' && m.base !== 'water') { this.strike(this.at, this.speed, m, this.power, true); this.end(); return; }
    const broken = shatter(m), dir = v3.copy(this.speed).normalize().clone(), far = Math.max(12, this.at.distanceTo(this.aim)), pace = Math.max(26, this.speed.length());
    this.matter = broken; this.forms.hide(); this.swarm.gather(broken, this.at); this.burstOf(elements(m)[0]![0], this.at, 30, 6); this.h.ripples.fire(this.at, 3.5, false);
    const from = this.at.clone(), target = this.target;
    this.swarm.loose(() => { if (target && Math.random() < 0.7) return v.copy(target.position).add(v2.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(target.radius * 2 + 1)); v.copy(from).addScaledVector(dir, far).add(v2.set(Math.random() - 0.5, 0, Math.random() - 0.5).multiplyScalar(far * 0.8)); v.y = this.surface(v.x, v.z); return v; }, pace, this.power, this.h.id(), 0.05);
    this.onSound(m.base === 'ice' ? 'icebreak' : 'stone', this.at);
  }
  private end() { this.state = 'none'; this.matter = null; this.forms.hide(); this.target = null; }

  /** steer: how far the view has just been turned, in radians: right, and up. */
  update(dt: number, steer: { x: number; y: number }) {
    const { camera } = this.h, { maw } = this, m = this.matter;
    this.age += dt; this.facing -= dt;
    this.spin = Math.max(0, this.spin - dt * (this.state === 'held' ? (this.finger ? 0.05 : 0.12) : 0.3));
    let stretch = 0;
    if (m && this.held) {
      const to = this.home(v3);
      if (this.finger) this.under(this.finger, to);
      const heavy = 1 / (1 + (m.light ? 0 : 0.35 * m.size));
      if (this.state === 'back' && !m.split) { this.speed.lerp(v.subVectors(to, this.at).setLength(36), damp(7, dt)); this.at.addScaledVector(this.speed, dt); if (this.at.distanceTo(to) < 1.6 || this.age > 3) this.caught(); }
      else {
        if (this.state === 'back' && (!this.swarm.count('back') || this.age > 3)) this.caught();
        // It hangs on a spring: the heavier it is, the more it lags.
        const k = this.finger ? 420 : 150 * heavy + 40;
        this.speed.addScaledVector(v.subVectors(to, this.at), k * dt).multiplyScalar(Math.exp(-(this.finger ? 30 : 15) * dt)); this.at.addScaledVector(this.speed, dt);
        if (this.at.distanceTo(to) > 14) this.at.copy(to);
      }
      const floor = this.surface(this.at.x, this.at.z) + girth(m) * 0.6; if (this.age > 0.5 && this.at.y < floor) this.at.y = floor;
      if (m.base === 'void') { maw!.twirl = this.spin; maw!.carry(this.at, m.size, m.heat, false); }
    } else if (m && this.flying) {
      this.power = Math.min(1.3, this.power);
      const turn = this.bend * dt + steer.x * 1.15;
      if (m.split) {
        const end = !this.swarm.count('flying', 'waiting', 'circling');
        this.centre(); if (end) { this.end(); }
      } else {
        this.guide(this.speed, this.at, dt, turn, steer.y, this.age, this.time, weight(m), 1);
        this.speed.y -= weight(m) * dt; if (m.base === 'void') this.speed.multiplyScalar(Math.exp(-0.2 * dt));
        stretch = m.base === 'rock' || m.base === 'ice' ? 0 : clamp(this.speed.length() / 40, 0, 1);
        if (m.base === 'void') this.at.y = Math.max(this.at.y, this.surface(this.at.x, this.at.z) + girth(m) * 1.3);
        if (this.met(m, dt) || this.age > LONG) { if (!this.skim(m)) this.land(); } else { this.at.addScaledVector(this.speed, dt); if (m.base === 'void') maw!.carry(this.at, m.size, m.heat, true); }
      }
    }
    const now = this.matter;
    if (now && this.state !== 'none') { this.forms.show(dt, now, this.at, this.held ? smoothstep(0, 0.45, this.state === 'back' ? 1 : this.age + (now.split ? 1 : 0)) : 1, this.spin, stretch, this.speed); this.dress(dt, now); }
    this.swarm.update(dt, this.at, now ? girth(now) * 1.25 + 0.3 : 1, this.spin, (s, d) => this.fly(s, d, steer), () => {});
    this.line(dt, camera.camera.position);
  }
  private caught() { if (this.matter?.split) this.matter = { ...this.matter, split: Math.max(1, this.swarm.count('circling')) }; this.state = 'held'; this.age = 0.3; this.target = null; this.onSound('select', this.at); }
  private centre() { let n = 0; v.setScalar(0); for (const s of this.swarm.pieces) if (s.mode === 'flying') { v.add(s.p); n++; } if (n) this.at.copy(v.divideScalar(n)); }

  /** The point under a finger, as far from the eye as where it hangs. */
  private under(f: { x: number; y: number }, out: Vector3) {
    const cam = this.h.camera.camera, far = out.distanceTo(cam.position) * 0.94;
    v.set(f.x, f.y, 0.5).unproject(cam).sub(cam.position).normalize();
    return out.copy(cam.position).addScaledVector(v, far);
  }

  /** Turns a thing in flight: its own curve, your hand on it, and the pull of whoever it was meant for. */
  private guide(speed: Vector3, at: Vector3, dt: number, turn: number, lift: number, age: number, time: number, g: number, keen: number) {
    if (turn) speed.applyAxisAngle(UP, -turn);
    if (lift) speed.y += lift * speed.length() * 0.9;
    const t = this.target;
    if (!t || age < time * 0.3) return;
    const far = Math.hypot(t.position.x - at.x, t.position.z - at.z), pace = Math.hypot(speed.x, speed.z);
    if (far < 0.5 || pace < 1) return;
    const want = angleDelta(Math.atan2(speed.x, speed.z), Math.atan2(t.position.x - at.x, t.position.z - at.z));
    // Gone past. Let it go.
    if (Math.abs(want) > 1.9) return;
    speed.applyAxisAngle(UP, clamp(want, -3.6 * keen * dt, 3.6 * keen * dt) + want * damp(3 * keen, dt));
    const left = far / pace, rise = (t.position.y - at.y) / left + g * left * 0.5;
    speed.y = lerp(speed.y, clamp(rise, -40, 30), damp(4 * keen, dt));
  }
  private struck: Mark | null = null;
  /** Has the whole thing run into something? */
  private met(m: Matter, dt: number) {
    const r = girth(m); this.struck = null;
    for (const k of this.h.marks()) if (k.position.distanceTo(this.at) < k.radius + r + 0.2) { this.struck = k; return true; }
    if (this.age < 0.06) return false;
    // A black hole floats over the ground until it has gone as far as it was thrown.
    if (m.base === 'void') return this.age > this.time * 1.15 || this.h.solid(this.at, v.copy(this.speed).normalize(), this.speed.length() * dt + 0.5);
    v.copy(this.speed); const pace = v.length() || 1; v.divideScalar(pace);
    return this.at.y + this.speed.y * dt < this.surface(this.at.x, this.at.z) + r * 0.45 || this.h.solid(this.at, v, pace * dt + r * 0.8);
  }
  /** Flat and fast, a stone skips off the sea. */
  private skim(m: Matter) {
    if (this.struck || (m.base !== 'rock' && m.base !== 'ice') || m.size > 1.3 || this.skips >= 4 || this.age > LONG || !this.seaAt(this.at.x, this.at.z)) return false;
    const pace = Math.hypot(this.speed.x, this.speed.z);
    if (pace < 16 || -this.speed.y > pace * 0.5 || this.at.y > this.surface(this.at.x, this.at.z) + 1.5) return false;
    this.skips++; this.speed.y = Math.max(3.4, -this.speed.y * 0.72); this.speed.x *= 0.9; this.speed.z *= 0.9; this.at.y += 0.2;
    this.burstOf('surge', this.at, 16, 3); this.h.world.waves.swell.kick(this.at.x, this.at.z, 1.8, -4); this.h.ripples.fire(v.copy(this.at).setY(this.surface(this.at.x, this.at.z) + 0.1), 2.6, true); this.onSound('splash', this.at);
    return true;
  }
  /** One piece on its way. */
  private fly(s: Piece, dt: number, steer: { x: number; y: number }) {
    this.guide(s.v, s.p, dt, (this.time > 0 ? (this.bend / Math.max(this.time, 0.2)) * 0.8 * dt : 0) + steer.x * 1.15, steer.y, s.age, this.time * 0.6, weight(s.matter), 0.55);
    const wet = this.seaAt(s.p.x, s.p.z);
    for (const k of this.h.marks()) if (k.position.distanceTo(s.p) < k.radius + 0.45) { this.nick(s, true, wet); return true; }
    if (s.p.y + s.v.y * dt < this.surface(s.p.x, s.p.z) + 0.1) { this.nick(s, false, wet); return true; }
    v3.copy(s.v); const pace = v3.length() || 1;
    if (this.h.solid(s.p, v3.divideScalar(pace), pace * dt + 0.25)) { this.nick(s, true, wet); return true; }
    return false;
  }
  /** What one piece does where it lands. */
  private nick(s: Piece, hit: boolean, wet: boolean) {
    const m = s.matter, { particles, living } = this.h.world, dir = v2.copy(s.v).normalize().clone(), at = s.p.clone(), all = blow(m) * (0.8 + 0.5 * s.power) * 1.5 * s.part;
    elements(m).forEach(([id, share], i) => this.h.emit(id, at, 1.1, dir, all * share, 'burst', s.id + i / 1e5));
    const [id] = elements(m)[0]!, c = TINT[m.heat && m.base === 'rock' ? 'ember' : id];
    particles.emit({ at, count: 4, scatter: 3, velocity: v.copy(dir).multiplyScalar(-2).setY(2.6), gravity: 12, life: 0.5, size: 0.14, look: wet && !hit ? 'drop' : id === 'stone' && !m.heat ? 'dot' : id === 'surge' ? 'drop' : 'spark', color: wet && !hit ? TINT.surge : c, alpha: 1, glow: id === 'stone' && !m.heat ? 0 : 0.7 });
    const seldom = s.id * 1000 % 5 < 1;
    if (!hit && !wet && seldom && m.base === 'rock') this.h.dent(at, 1.1, 0.35, m.heat ? 0.5 : 0);
    if (m.heat && seldom && !wet) this.h.scorch(at.x, at.z, 1.2, 0.3);
    if (!hit && m.base === 'ice' && seldom) living.freeze(at.x, at.z, 1.8, 0.6);
    if (m.charge && seldom) { this.h.lightning.arc(at, v.set(at.x + (Math.random() - 0.5) * 4, at.y + Math.random() * 2, at.z + (Math.random() - 0.5) * 4), 0.4, 1.2, 0.12); if (wet) living.electrify(at.x, at.z, 5); }
    if (seldom) this.onSound(m.base === 'ice' ? 'crystal' : m.base === 'rock' ? 'stone' : m.charge || m.base === 'spark' ? 'zap' : 'splash', at);
  }

  /** The whole of it arrives. */
  private land() {
    const m = this.matter!;
    if (m.base === 'void') { const to = this.at.clone(); to.y = Math.max(to.y, this.surface(to.x, to.z) + 1.8 * m.size ** 0.85); this.maw!.twirl = 0; this.maw!.open(to, to, m.size, true); this.maw = null; this.onSound('press', to); this.end(); return; }
    this.strike(this.at, this.speed, m, this.power, this.at.y - this.surface(this.at.x, this.at.z) > 2.6);
    this.end();
  }
  /** Everything a whole thing does where it strikes, each element in its own way. high: nowhere near the ground. */
  private strike(where: Vector3, speed: Vector3, m: Matter, power: number, high: boolean) {
    const { world, camera, push, dent, scorch, blaze, flare, ripples, emit, ice, lightning, whirlwinds } = this.h, { living, waves, particles, chunks, water } = world, at = where.clone(), s = m.size, r = 2.6 + 1.9 * s, dir = speed.clone().setY(0).normalize(), sea = this.seaAt(at.x, at.z), floor = this.surface(at.x, at.z), id = this.h.id(), all = blow(m) * (0.8 + 0.5 * power);
    elements(m).forEach(([kind, share], i) => emit(kind, at, r, dir, all * share, s >= 1 ? 'big' : 'burst', id + i / 16));
    push(at, r * 1.25, 5 + 3 * s, 4 + 2.5 * s); camera.shake = Math.max(camera.shake, Math.min(1, (0.3 + 0.25 * s) * clamp(1.5 - at.distanceTo(this.h.player.position) / 40, 0.2, 1)));
    ripples.fire(at.clone().setY(Math.max(at.y - 0.4, floor + 0.1)), r, sea);
    if (sea && !high) { waves.swell.kick(at.x, at.z, 1.6 + 1.3 * s, -9 - 4 * s); water.shock(at.x, at.z, r * 1.6); this.burstOf('surge', v3.copy(at).setY(floor + 0.3), 34 + 20 * s, 5 + 2 * s, 8); }
    const has = (x: PowerId) => elements(m).some(([k]) => k === x);
    if (m.base === 'rock') {
      if (!sea && !high) { dent(at, 1.5 + 1.1 * s, 0.7 + 0.85 * s, m.heat === 2 ? 1 : m.heat ? 0.55 : 0, Math.round(5 + 2 * s)); this.dust(at, 16); }
      else for (let i = 0; i < 5; i++) chunks.toss(m.heat ? 'magma' : 'earth', at, v.set((Math.random() - 0.5) * 9, 4 + Math.random() * 5, (Math.random() - 0.5) * 9), 0.3 + Math.random() * 0.3);
      if (m.glass) particles.emit({ at, count: 40, scatter: 11, velocity: v.set(0, 3, 0), gravity: 12, life: 0.9, size: 0.17, look: 'spark', color: [0.6, 0.7, 1], alpha: 1, glow: 0.8 });
      this.onSound(sea ? 'clap' : 'erupt', at);
    }
    if (m.base === 'water' || m.wet) { living.soak(at.x, at.z, r * 1.2, 1); this.burstOf('surge', at, 50 + 24 * s, 7 + 2 * s, 6); particles.emit({ at, count: 10 + 5 * s, spread: s, velocity: v.set(0, 2, 0), scatter: 3.5, life: 1.5, size: 1.5, grow: 1.7, look: 'mist', color: m.heat ? [1, 0.97, 0.94] : [0.9, 0.99, 1], alpha: 0.4 }); if (m.heat) { living.melt(at.x, at.z, r, 1); this.steam(at, 18); } this.onSound(m.heat ? 'steam' : 'splashring', at); }
    if (has('frost')) { living.freeze(at.x, at.z, r * 1.15, 1.4); if (!high) for (let i = 0; i < 4 + 3 * s; i++) { const a = i * 2.4, d = 0.8 + (i % 4) * 0.5 * s; ice.needle(v.set(at.x + Math.cos(a) * d, floor, at.z + Math.sin(a) * d)); } this.burstOf('frost', at, 40, 8); if (m.base === 'ice') { for (let i = 0; i < 6; i++) chunks.toss('ice', at, v.set((Math.random() - 0.5) * 10, 4 + Math.random() * 5, (Math.random() - 0.5) * 10), 0.3 + Math.random() * 0.35); this.onSound('icebreak', at); } }
    if (m.base === 'fire' || m.heat) {
      const cold = m.base === 'fire' && m.rime;
      if (m.base !== 'water' && !cold) { scorch(at.x, at.z, r * 0.75, 1); blaze(at, 34 + 22 * s, 5 + 2 * s); }
      if (cold) particles.emit({ at, count: 60, velocity: v.set(0, 3, 0), scatter: 8, gravity: -2, life: 0.9, size: 1.4, grow: 0.5, look: 'flame', color: [0.25, 0.75, 1], alpha: 0.95, glow: 0.85 });
      if (m.base === 'fire') { if (!high) dent(at, 1.2 + 0.8 * s, 0.4 + 0.4 * s, cold ? 0 : 0.9, 3); this.onSound('boom', at); }
      flare(at, 1.6 + s * 0.6, cold ? 0x4ab4ff : 0xff8a3a);
    }
    if (has('bolt')) {
      for (let i = 0; i < 6 + 3 * s; i++) { const a = Math.random() * 6.28, d = r * (0.7 + Math.random() * 0.7); v3.set(at.x + Math.cos(a) * d, 0, at.z + Math.sin(a) * d); v3.y = high ? at.y + (Math.random() - 0.5) * 6 : this.surface(v3.x, v3.z); lightning.arc(at, v3, 0.5, 1.3, 0.2, 0.28); }
      let n = 0; for (const k of this.h.marks()) if (n < 4 && k.position.distanceTo(at) < r * 2.2) { n++; lightning.arc(at, k.position, 0.7, 1.5, 0.22); emit('bolt', k.position.clone(), 0.6, dir, all * 0.35, 'burst'); }
      living.electrify(at.x, at.z, 6 + 3 * s); if (s >= 1.7) lightning.smite(at); flare(at, 2, 0x9fc0ff); this.burstOf('bolt', at, 40, 10); this.onSound(s >= 1.7 ? 'strike' : 'zap', at);
    }
    if (m.base === 'wind' || m.gust) {
      if (s >= 0.9 || m.base !== 'wind') { const t = whirlwinds.raise(v.copy(at).addScaledVector(dir, -3.2).setY(floor), dir, this.h.id()); if (m.heat || m.base === 'fire') t.want.hot = 1; else if (has('frost')) t.want.cold = 1; if (has('surge')) t.load = 0.8; if (has('bolt')) t.volt = 1; }
      push(at, r * 1.6, 12, 7); this.burstOf('gale', at, 30, 9); this.onSound('updraft', at);
    }
    if (m.light) { push(at, r * 1.5, 1, 11); this.burstOf('star', at, 40, 6); }
    if (!high && !sea && m.base !== 'rock' && m.base !== 'fire') dent(at, 1 + 0.7 * s, 0.3 + 0.3 * s);
  }

  /** What clings to it, trails from it and drips off it. */
  private dress(dt: number, m: Matter) {
    const { world, lightning, flare } = this.h, { particles } = world, r = this.radius, fast = this.flying;
    if ((m.charge || m.base === 'spark') && !m.split && (this.crackle -= dt) <= 0) {
      this.crackle = 0.07; const a = Math.random() * 6.28, b = Math.random() * 2 - 1; v.set(Math.cos(a), b, Math.sin(a)).setLength(r * 1.05).add(this.at); v2.set(Math.cos(a + 1.3), -b, Math.sin(a + 1.3)).setLength(r * (1.2 + Math.random() * 0.7)).add(this.at);
      lightning.arc(v, v2, 0.22, 1.1, 0.08, 0.3);
    }
    if (m.base === 'fire' || (m.heat && m.base === 'rock')) flare(this.at, 0.45 + 0.2 * m.size, m.rime ? 0x4ab4ff : 0xff8a3a); else if (m.base === 'spark' || m.charge) flare(this.at, 0.4, 0x9fc0ff);
    if (m.split) {
      // Only the ones that burn leave a trail.
      if (fast && (m.heat || m.base === 'fire')) for (const s of this.swarm.pieces) if (s.mode === 'flying' && Math.random() < dt * 22) particles.emit({ at: s.p, count: 1, scatter: 0.3, life: 0.35, size: 0.42, grow: 0.3, look: 'flame', color: m.rime ? [0.25, 0.75, 1] : [1, 0.5, 0.14], alpha: 0.9, glow: 0.8 });
      return;
    }
    for (this.puff += dt * (fast ? 95 : 30) * Math.sqrt(m.size); this.puff > 1; this.puff--) {
      v.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).setLength(r * (0.6 + Math.random() * 0.4)).add(this.at);
      if (m.base === 'fire' || (m.heat && m.base === 'rock')) particles.emit({ at: v, count: 1, velocity: v2.copy(this.speed).multiplyScalar(0.12).setY(2.2), scatter: 0.7, life: 0.5, size: 0.5 + 0.3 * m.size, grow: 0.3, look: 'flame', color: m.rime ? [0.25, 0.75, 1] : [1, 0.5, 0.14], alpha: 0.85, glow: 0.8 });
      else if (m.base === 'water') { if (fast || Math.random() < 0.3) particles.emit({ at: v, count: 1, velocity: v2.copy(this.speed).multiplyScalar(0.25), scatter: 0.9, gravity: 11, life: 0.7, size: 0.13, look: 'drop', color: TINT.surge, alpha: 0.95 }); }
      else if (m.base === 'ice' || m.rime) { if (fast || Math.random() < 0.4) particles.emit({ at: v, count: 1, velocity: v2.set(0, -0.6, 0), scatter: 0.4, life: 1, size: fast ? 0.7 : 0.4, grow: 1.4, look: 'mist', color: [0.86, 0.97, 1], alpha: 0.28 }); }
      else if (m.base === 'wind' || (m.gust && Math.random() < 0.5)) particles.emit({ at: v, count: 1, velocity: v2.set(-(v.z - this.at.z), 0.3, v.x - this.at.x).multiplyScalar(7 / r), scatter: 0.4, life: 0.5, size: 0.35, grow: 1.5, look: 'mist', color: [0.92, 1, 0.96], alpha: 0.3 });
      else if (m.base === 'rock') { if (fast ? Math.random() < 0.5 : Math.random() < 0.12) particles.emit({ at: v, count: 1, velocity: v2.setScalar(0), scatter: 0.5, gravity: 9, life: 0.7, size: 0.11, look: 'dot', color: m.wet ? [0.8, 0.95, 1] : [0.45, 0.37, 0.29], alpha: 1 }); }
      if (m.light && Math.random() < 0.3) particles.emit({ at: v, count: 1, velocity: v2.set(0, 0.8, 0), scatter: 0.4, life: 0.8, size: 0.14, look: 'spark', color: [0.8, 0.62, 1], alpha: 1, glow: 1 });
    }
  }

  /** The way it would go, and where it would land. */
  private line(dt: number, eye: Vector3) {
    const m = this.matter, on = this.state === 'held' && !!m && this.age > 0.4, locked = !!this.h.locked();
    this.trail.visible = on; this.ring.visible = on && !locked;
    if (!on) return;
    // Settles rather than jumps as the ground goes up and down under it.
    this.where(v3); if (this.ring.userData.on !== this.shot) { this.ring.userData.on = this.shot; this.aim.copy(v3); } else this.aim.lerp(v3, damp(14, dt));
    const g = weight(m), t = this.at.distanceTo(this.aim) / (lerp(17, 42, clamp(0.5 + this.spin * 0.4, 0, 1)) * (m.gust ? 1.25 : 1) * (m.light ? 1.1 : 1) / m.size ** 0.18), flow = (performance.now() / 1000) % 1;
    for (let i = 0; i < STEPS; i++) {
      const k = (i + 1.5 + flow) / (STEPS + 2.5), q = k * t;
      v.lerpVectors(this.at, this.aim, k); v.y += g * 0.5 * q * (t - q);
      const size = (0.028 + 0.0042 * v.distanceTo(eye)) * smoothstep(0, 0.12, k) * (1 - 0.35 * k);
      this.trail.setMatrixAt(i, m4.makeScale(size, size, size).setPosition(v));
    }
    this.trail.instanceMatrix.needsUpdate = true;
    const hue = elements(m)[0]?.[0] ?? 'star'; tint.setRGB(...TINT[hue]).lerp(WHITE, 0.45); (this.trail.material as MeshBasicMaterial).color.copy(tint); (this.ring.material as MeshBasicMaterial).color.copy(tint);
    this.ring.position.copy(this.aim).setY(this.aim.y + 0.25); this.ring.scale.setScalar((0.9 + 0.75 * m.size) * (1 + 0.05 * Math.sin(this.age * 5)));
  }

  private burstOf(id: PowerId, at: Vector3, n: number, force: number, up = 2) { this.h.world.particles.emit({ at, count: n, spread: this.radius * 0.5 + 0.2, velocity: v2.set(0, up, 0), scatter: force, gravity: id === 'ember' || id === 'star' || id === 'gale' ? 0 : 11, life: 0.75, size: id === 'ember' ? 0.7 : id === 'gale' ? 0.8 : 0.18, grow: id === 'ember' ? 0.4 : id === 'gale' ? 1.5 : 1, look: id === 'ember' ? 'flame' : id === 'gale' ? 'mist' : id === 'surge' ? 'drop' : id === 'stone' ? 'dot' : 'spark', color: TINT[id], alpha: id === 'gale' ? 0.35 : 1, glow: id === 'stone' || id === 'surge' || id === 'gale' ? 0 : 0.9 }); }
  private steam(at: Vector3, n: number) { this.h.world.particles.emit({ at, count: n, spread: 1, velocity: v2.set(0, 3, 0), scatter: 1.6, life: 1.8, size: 1.3, grow: 1.9, look: 'mist', color: [0.97, 0.99, 1], alpha: 0.45 }); }
  private dust(at: Vector3, n: number) { this.h.world.particles.emit({ at: v.copy(at).setY(at.y + 0.4), count: n, spread: 1.4, velocity: v2.set(0, 1.6, 0), scatter: 2.4, life: 1.6, size: 1.3, grow: 1.7, look: 'mist', color: [0.66, 0.56, 0.42], alpha: 0.36 }); }
}
const WHITE = new Color(1, 1, 1), tint = new Color(), m4 = new Matrix4(), UP = new Vector3(0, 1, 0), v = new Vector3(), v2 = new Vector3(), v3 = new Vector3(), ahead = new Vector3();
