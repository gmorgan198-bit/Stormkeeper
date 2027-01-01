import { BufferAttribute, Color, DoubleSide, IcosahedronGeometry, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, PlaneGeometry, Quaternion, Scene, ShaderMaterial, Vector3, type BufferGeometry } from 'three';
import { angleDelta, clamp, damp, lerp, smoothstep } from '../core/math';
import { Spring } from '../creature/spring';
import type { Player } from '../player';
import type { Fx } from '../powers/fx';
import { reaches, type Hit, type Mark } from '../powers/powers';
import { terrainHeight } from '../world/layout';
import type { Particles } from '../world/particles';
import type { WaveField } from '../world/waves';
import { crowd, type FoeKind } from './foeShapes';
import { Wyrm } from './wyrm';

export type { FoeKind } from './foeShapes';
type Mood = 'rest' | 'chase' | 'wind' | 'act' | 'spent' | 'home';
type Move = 'lunge' | 'orb' | 'slam' | 'fan' | 'marks' | 'burst';

interface Breed { name: string; hp: number; size: number; pace: number; heft: number; sight: number; hover: number; radius: number; most: number; boss?: boolean }
/** heft: 0 is thrown about by anything, 1 does not budge. */
export const BREEDS: Record<FoeKind, Breed> = {
  wisp: { name: 'Gloomling', hp: 30, size: 1, pace: 5.2, heft: 0, sight: 21, hover: 1.5, radius: 0.75, most: 14 },
  hexer: { name: 'Hexer', hp: 44, size: 1.1, pace: 4.2, heft: 0.2, sight: 25, hover: 2.3, radius: 0.9, most: 8 },
  brute: { name: 'Boulderback', hp: 130, size: 1.25, pace: 3.7, heft: 0.85, sight: 20, hover: 0, radius: 1.4, most: 4 },
  murkmaw: { name: 'Murkmaw', hp: 540, size: 2.5, pace: 4.4, heft: 0.97, sight: 15, hover: 0, radius: 2.7, most: 1, boss: true },
  warden: { name: 'The Storm Warden', hp: 660, size: 2.5, pace: 5.5, heft: 0.97, sight: 15, hover: 4, radius: 2.1, most: 1, boss: true },
  cinder: { name: 'Cinderling', hp: 26, size: 0.95, pace: 6.3, heft: 0.05, sight: 20, hover: 0.95, radius: 0.7, most: 12 },
  wyrm: { name: 'Scoria', hp: 760, size: 2.3, pace: 0, heft: 1, sight: 12, hover: 0, radius: 2, most: 1, boss: true },
};
const KINDS = Object.keys(BREEDS) as FoeKind[];

export class Foe implements Mark {
  alive = false;
  position = new Vector3();
  velocity = new Vector3();
  home = new Vector3();
  hp = 1;
  mood: Mood = 'rest';
  move: Move = 'lunge';
  clock = 0;
  yaw = 0;
  /** Which camp it belongs to; roamers have none. */
  camp = '';
  chill = 0;
  frozen = 0;
  wet = 0;
  stun = 0;
  /** Alight, weighed down by starlight, and reeling: seconds left of each. */
  burn = 0;
  heavy = 0;
  daze = 0;
  /** Harm taken since it last reeled. */
  poise = 0;
  private ember = 0;
  /** Out of reach under the lava. */
  buried = false;
  seen = 0;
  charge = 0;
  raise = 0;
  flash = 0;
  squash = new Spring(16, 0.3);
  wander = Math.random() * 9;
  struck = false;
  aim = new Vector3();
  calls = 0;
  turn = 0;
  private known = new Map<number, number>();
  constructor(readonly kind: FoeKind, readonly slot: number) {}
  get breed() { return BREEDS[this.kind]; }
  get radius() { return this.breed.radius; }
  get health() { return this.hp / this.breed.hp; }
  get awake() { return this.alive && this.mood !== 'rest' && this.mood !== 'home'; }
  /** Has this hit landed already? */
  /** Burning bites in half seconds. */
  scorched(dt: number) { this.ember += dt; if (this.ember < 0.5) return false; this.ember = 0; return true; }
  fresh(id: number, now: number) { if (this.known.has(id)) return false; this.known.set(id, now); if (this.known.size > 24) for (const [k, t] of this.known) if (now - t > 9) this.known.delete(k); return true; }
  forget() { this.known.clear(); }
}

interface Orb { hot: boolean; on: boolean; p: Vector3; v: Vector3; age: number; ours: boolean; big: number }
interface Warning { mesh: Mesh<BufferGeometry, ShaderMaterial>; age: number; life: number }
interface Shock { at: Vector3; r: number; reach: number; hit: boolean; puff: number }

/** The gloom: everything that fights back. */
export class Foes {
  list: Foe[] = KINDS.flatMap((k) => Array.from({ length: BREEDS[k].most }, (_, i) => new Foe(k, i)));
  onDeath: ((f: Foe) => void)[] = [];
  onHurt: ((f: Foe, damage: number, big: boolean) => void)[] = [];
  onWake: ((f: Foe) => void)[] = [];
  onDaze: ((f: Foe) => void)[] = [];
  onSound: ((s: 'orb' | 'slam' | 'roar' | 'burst', at: Vector3) => void)[] = [];
  /** amount in half hearts. */
  strike: (amount: number, from: Vector3) => boolean = () => false;
  /** Calls lightning down on a place. */
  smite: (at: Vector3) => void = () => {};
  /** Nobody fights a keeper who has just fallen. */
  calm = false;
  wind: (p: Vector3, out: Vector3) => number = () => 0;
  burns: (p: Vector3) => boolean = () => false;
  live: (p: Vector3) => boolean = () => false;
  private crowds = Object.fromEntries(KINDS.map((k) => [k, crowd(k, BREEDS[k].most)])) as Record<FoeKind, ReturnType<typeof crowd>>;
  private orbs: Orb[] = Array.from({ length: 26 }, () => ({ hot: false, on: false, p: new Vector3(), v: new Vector3(), age: 0, ours: false, big: 1 }));
  private orbMesh: InstancedMesh;
  private warnings: Warning[];
  private shocks: Shock[] = [];
  private later: { at: number; run: () => void }[] = [];
  private time = 0;
  private wyrm: Wyrm;
  /** Gifts of the keeper that change what becomes of foes. */
  brittle = false;
  cinders = false;

  constructor(scene: Scene, private waves: WaveField, readonly particles: Particles, private fx: Fx, readonly player: Player) {
    this.wyrm = new Wyrm(scene, this);
    for (const k of KINDS) { const c = this.crowds[k]; for (let i = 0; i < BREEDS[k].most; i++) c.mesh.setMatrixAt(i, hidden); scene.add(c.mesh); }
    this.orbMesh = new InstancedMesh(new IcosahedronGeometry(0.3, 2), new MeshBasicMaterial({ color: 0xffffff }), this.orbs.length);
    this.orbMesh.frustumCulled = false;
    this.orbs.forEach((_, i) => { this.orbMesh.setMatrixAt(i, hidden); this.orbMesh.setColorAt(i, GLOOM); });
    scene.add(this.orbMesh);
    this.warnings = Array.from({ length: 7 }, () => {
      const mesh = new Mesh(new PlaneGeometry(2, 2, 16, 16).rotateX(-Math.PI / 2), new ShaderMaterial({
        transparent: true, depthWrite: false, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6, uniforms: { uFill: { value: 0 }, uFade: { value: 1 } },
        vertexShader: 'varying vec2 vP; void main() { vP = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: `varying vec2 vP; uniform float uFill; uniform float uFade;
          void main() { float r = length(vP); if (r > 1.0) discard; float edge = smoothstep(0.90, 0.95, r), fill = smoothstep(uFill, uFill - 0.05, r);
            gl_FragColor = vec4(mix(vec3(1.0, 0.30, 0.10), vec3(1.0, 0.72, 0.35), edge), (edge * 0.9 + fill * (0.22 + 0.25 * r) + 0.10) * uFade);
            #include <colorspace_fragment>
          }`,
      }));
      mesh.visible = false; mesh.frustumCulled = false; mesh.renderOrder = 2;
      scene.add(mesh);
      return { mesh, age: 9, life: 1 };
    });
  }

  *living() { for (const f of this.list) if (f.alive) yield f; }
  sound(s: 'orb' | 'slam' | 'roar' | 'burst', at: Vector3) { for (const g of this.onSound) g(s, at); }
  after(wait: number, run: () => void) { this.later.push({ at: this.time + wait, run }); }
  get fighting() { return this.list.some((f) => f.awake); }
  get boss() { return this.list.find((f) => f.awake && f.breed.boss) ?? null; }
  count(camp: string) { return this.list.reduce((n, f) => n + (f.alive && f.camp === camp ? 1 : 0), 0); }
  clear() { for (const f of this.list) f.alive = false; for (const o of this.orbs) o.on = false; for (const w of this.warnings) w.mesh.visible = false; this.shocks.length = this.later.length = 0; this.wyrm.hide(); }
  floor(x: number, z: number) { return Math.max(terrainHeight(x, z), this.waves.sample(x, z).y); }

  spawn(kind: FoeKind, x: number, z: number, camp = '') {
    const f = this.list.find((o) => o.kind === kind && !o.alive);
    if (!f) return null;
    f.alive = true; f.hp = f.breed.hp; f.mood = 'rest'; f.clock = 0; f.camp = camp; f.chill = f.frozen = f.wet = f.stun = f.charge = f.raise = f.flash = f.seen = f.calls = f.burn = f.heavy = f.daze = f.poise = 0; f.forget();
    f.squash.reset(-0.9); f.yaw = Math.random() * 6;
    f.position.set(x, this.floor(x, z) + (f.breed.hover || f.breed.size * 0.95), z); f.home.copy(f.position); f.velocity.set(0, 0, 0); f.buried = false; if (kind === 'wyrm') { this.wyrm.reset(f); f.buried = true; return f; }
    this.particles.emit({ at: f.position, count: 16, spread: f.breed.size, velocity: up, scatter: 1.6, life: 1.2, size: 0.9, grow: 1.2, look: 'mist', color: [0.3, 0.2, 0.42], alpha: 0.5 });
    return f;
  }

  hit(h: Hit) {
    if (h.weight !== 'big' || h.kind === 'surge' || h.kind === 'ember' || h.kind === 'star') for (const o of this.orbs) {
      if (!o.on || o.ours || !reaches(h, o.p, 0.7)) continue;
      // Wind sends it back where it came from. Anything else puts it out.
      if (h.kind === 'gale') { o.ours = true; o.age = 0; o.v.copy(h.weight === 'stream' ? h.dir : v.subVectors(o.p, h.at).normalize()).multiplyScalar(21); } else { o.on = false; this.puff(o.p, 8); }
    }
    for (const f of this.list) {
      if (!f.alive || f.buried || !reaches(h, f.position, f.radius * 0.9) || !f.fresh(h.id, this.time)) continue;
      if (h.conducted && terrainHeight(f.position.x, f.position.z) > 0 && !this.live(f.position)) continue;
      this.wound(f, h);
    }
  }

  private wound(f: Foe, h: Hit) {
    const give = 1 - f.breed.heft;
    let damage = h.damage;
    if (h.kind === 'bolt' && f.wet > 0) { damage *= 1.5; if (h.weight !== 'stream') this.particles.emit({ at: f.position, count: 20, scatter: 6, life: 0.5, size: 0.17, look: 'spark', color: [0.6, 0.85, 1], alpha: 1, glow: 1 }); }
    // Born of fire: flame only warms it, and water and cold bite deep.
    if (f.kind === 'wyrm' || f.kind === 'cinder') damage *= h.kind === 'ember' ? 0.25 : h.kind === 'surge' ? 1.5 : h.kind === 'frost' ? 1.3 : 1;
    if (f.frozen > 0 && h.kind !== 'frost' && h.weight !== 'stream') {
      damage *= 2; f.frozen = 0; f.chill = -0.4;
      if (this.brittle) { const from = f.position.clone(); this.fx.ring(from, 5.5, 0xbdefff, 0.5); this.particles.emit({ at: from, count: 40, scatter: 12, life: 0.7, size: 0.26, look: 'spark', color: [0.75, 0.95, 1], alpha: 1, glow: 0.8 }); this.after(0.06, () => this.scathe(from, 5.5, 30, f, 0.5)); }
      this.particles.emit({ at: f.position, count: 40, spread: f.radius * 0.6, velocity: up, scatter: 6, gravity: 12, life: 1, size: 0.2, look: 'spark', color: [0.75, 0.95, 1], alpha: 1, glow: 0.7 });
    }
    if (f.daze > 0) damage *= 1.35;
    switch (h.kind) {
      case 'surge': f.wet = 6; f.burn = 0; f.velocity.addScaledVector(h.weight === 'burst' ? v.subVectors(f.position, h.at).setY(0).normalize() : h.dir, (h.weight === 'stream' ? 1.5 : 12) * give); break;
      case 'gale':
        if (h.weight === 'burst') { f.velocity.y = 12 * (give > 0.5 ? 1 : give + 0.25); f.stun = Math.max(f.stun, 1.1 * give + 0.2); } else if (h.weight === 'stream') f.velocity.addScaledVector(h.dir, 2.7 * give + 0.1); else if (h.damage > 30) f.velocity.addScaledVector(v.copy(h.dir).setY(0.45), 17 * give);
        break;
      case 'ember':
        if (f.kind === 'wyrm' || f.kind === 'cinder') break;
        if (f.frozen > 0) { f.frozen = Math.max(0.05, f.frozen - h.damage * 0.08); f.chill = 0; } else if (f.wet > 0) { f.wet -= h.damage * 0.12; if (Math.random() < 0.4) this.particles.emit({ at: f.position, count: 3, spread: f.radius * 0.6, velocity: up, scatter: 1, life: 1, size: 0.9, grow: 1.4, look: 'mist', color: [0.95, 0.98, 1], alpha: 0.35 }); } else f.burn = h.weight === 'stream' ? Math.max(f.burn, 2.4) : 4;
        f.chill = Math.max(0, f.chill - 0.2);
        if (h.weight !== 'stream') f.velocity.addScaledVector(v.subVectors(f.position, h.at).setY(0).normalize(), 9 * give);
        break;
      case 'stone': f.velocity.addScaledVector(h.weight === 'stream' ? h.dir : v.subVectors(f.position, h.at).setY(3).normalize(), (h.weight === 'stream' ? 0.5 : 11) * give); f.stun = Math.max(f.stun, h.weight === 'stream' ? 0.05 : 0.55 * give); f.poise += damage * 0.35; break;
      case 'star': f.heavy = Math.max(f.heavy, h.weight === 'stream' ? 1.2 : 2.5); if (h.weight === 'big' && h.damage > 40) f.velocity.addScaledVector(v.subVectors(f.position, h.at).setY(2).normalize(), 15 * give); break;
      case 'frost':
        f.burn = 0; f.chill += (h.damage / 26) * lerp(1, f.breed.boss ? 0.12 : 0.35, f.breed.heft);
        if (f.chill >= 1 && f.frozen <= 0) { f.frozen = f.breed.boss ? 1.6 : 3.4 - f.breed.heft; f.chill = 1; f.mood = 'chase'; f.charge = f.raise = 0; }
        break;
      case 'bolt': f.velocity.multiplyScalar(0.5); f.stun = Math.max(f.stun, h.weight === 'stream' ? 0.06 : 0.35 * give); break;
    }
    // A solid blow spoils whatever it was about to do.
    if (h.weight !== 'stream' && f.mood === 'wind' && f.breed.heft < 0.5) { f.mood = 'spent'; f.clock = 0.5; f.charge = f.raise = 0; }
    // Enough harm in a row and even the heaviest lose their footing.
    if (f.breed.heft > 0.5 && f.daze <= 0) { f.poise += damage; if (f.poise > f.breed.hp * (f.breed.boss ? 0.22 : 0.5) && f.hp > damage) this.stagger(f); }
    f.hp -= damage; f.flash = Math.min(1, f.flash + (h.weight === 'stream' ? 0.13 : 1)); f.squash.kick(h.weight === 'stream' ? 0.9 : 5);
    this.rouse(f);
    for (const g of this.onHurt) g(f, damage, h.weight !== 'stream');
    if (f.hp <= 0) this.kill(f);
  }

  private stagger(f: Foe) {
    f.poise = 0; f.daze = f.breed.boss ? 3 : 2; f.charge = f.raise = 0; f.mood = 'spent'; f.clock = f.daze; f.squash.kick(8);
    for (const w of this.warnings) if (w.mesh.visible && w.mesh.position.distanceTo(f.position) < 3.5) w.mesh.visible = false;
    this.fx.ring(f.position, f.radius * 2.4, 0xffe9a0, 0.5);
    for (const g of this.onDaze) g(f);
  }

  rouse(f: Foe) {
    if (f.mood !== 'rest' && f.mood !== 'home') return;
    if (this.calm) return;
    f.mood = 'chase'; f.clock = 0.4 + Math.random() * 0.9; f.velocity.y += 3 * (1 - f.breed.heft);
    for (const g of this.onWake) g(f);
    if (f.camp) for (const o of this.list) if (o !== f && o.alive && o.camp === f.camp && o.position.distanceTo(f.position) < 26) this.rouse(o);
  }

  kill(f: Foe) {
    if (!f.alive) return;
    f.alive = false; f.hp = 0;
    const big = f.breed.size;
    if (f.kind === 'wyrm') this.wyrm.hide();
    // A cinderling goes off when it dies, unless the cold has put it out.
    if (f.kind === 'cinder' && f.frozen <= 0) this.detonate(f, false);
    if (this.cinders && f.burn > 0) { const at = f.position.clone(); this.blast(at, 1); this.after(0.08, () => this.scathe(at, 5, 30, f)); }
    this.particles.emit({ at: f.position, count: 26 * big, spread: 0.4 * big, scatter: 4 * big, life: 1, size: 0.5 * big, grow: 0.9, look: 'mist', color: [0.34, 0.18, 0.46], alpha: 0.75 });
    this.particles.emit({ at: f.position, count: 18 * big, spread: 0.3 * big, velocity: up, scatter: 3.5 * big, life: 1.3, size: 0.17, look: 'spark', color: [0.5, 1, 0.95], alpha: 1, glow: 1 });
    this.fx.ring(f.position, 3 * big, 0x9af7ff, 0.45);
    for (const g of this.onDeath) g(f);
  }

  /** Harms every foe near a place but one. */
  private scathe(at: Vector3, r: number, n: number, but: Foe, chill = 0) {
    for (const o of this.list) if (o !== but && o.alive && !o.buried && o.position.distanceTo(at) < r + o.radius) {
      o.hp -= n; o.flash = 1; o.squash.kick(5); o.chill += chill; o.velocity.addScaledVector(v.subVectors(o.position, at).setY(1).normalize(), 8 * (1 - o.breed.heft)); this.rouse(o);
      for (const g of this.onHurt) g(o, n, true);
      if (o.hp <= 0) this.kill(o);
    }
  }
  private blast(at: Vector3, k: number) {
    this.fx.ring(at, 4 * k, 0xffa050, 0.4); this.sound('burst', at);
    this.particles.emit({ at, count: 30 * k, spread: 0.4, velocity: up, scatter: 7, gravity: 2, life: 0.7, size: 1.2, grow: 0.5, look: 'flame', color: [1, 0.45, 0.1], alpha: 0.9, glow: 0.7 });
    this.particles.emit({ at, count: 24 * k, scatter: 9, gravity: 9, life: 0.9, size: 0.17, look: 'spark', color: [1, 0.7, 0.3], alpha: 1, glow: 1 });
  }
  /** harms: the blast also reaches the keeper. */
  private detonate(f: Foe, harms: boolean) {
    const at = f.position.clone(), q = this.player.position;
    this.blast(at, 1); this.after(0.07, () => this.scathe(at, 3.4, 34, f));
    if (harms && q.distanceTo(at) < 3.5) this.strike(2, at);
  }

  private puff(p: Vector3, n: number, ours = false) { this.particles.emit({ at: p, count: n, scatter: 3.5, life: 0.5, size: 0.3, color: ours ? [0.5, 1, 0.9] : [0.75, 0.35, 1], glow: 0.8 }); }

  shoot(f: Foe, spread: number, speed = 11, size = 1, hot = false) {
    const o = this.orbs.find((x) => !x.on);
    if (!o) return;
    o.on = true; o.age = 0; o.ours = false; o.big = size; o.hot = hot;
    o.p.copy(f.position).add(v.set(Math.sin(f.yaw), 0.05, Math.cos(f.yaw)).multiplyScalar(f.radius + 0.2));
    o.v.subVectors(this.player.position, o.p).setY((this.player.position.y - o.p.y) * 0.9).normalize().multiplyScalar(speed);
    const c = Math.cos(spread), s = Math.sin(spread), x = o.v.x; o.v.x = x * c - o.v.z * s; o.v.z = o.v.z * c + x * s;
  }

  /** Marks ground that is about to be hit. */
  warn(at: Vector3, r: number, life: number) {
    const w = this.warnings.reduce((a, b) => (a.age / a.life > b.age / b.life ? a : b)), p = w.mesh.geometry.attributes.position as BufferAttribute;
    for (let i = 0; i < p.count; i++) { const u = ((i % 17) / 16) * 2 - 1, q = (Math.floor(i / 17) / 16) * 2 - 1; p.setXYZ(i, u * r, this.floor(at.x + u * r, at.z + q * r) - at.y + 0.12, q * r); }
    p.needsUpdate = true;
    w.mesh.position.copy(at); w.mesh.visible = true; w.age = 0; w.life = life;
  }

  slam(f: Foe) {
    const at = f.position.clone(), r = f.breed.boss ? 5.5 : 4.3;
    at.y = this.floor(at.x, at.z);
    for (const g of this.onSound) g('slam', at);
    this.fx.ring(v.copy(at).setY(at.y + 0.3), r * 1.25, 0xffb070, 0.5);
    this.particles.emit({ at: v.copy(at).setY(at.y + 0.4), count: 34, spread: r * 0.5, velocity: up, scatter: 5, gravity: 5, life: 1.2, size: 1, grow: 1.5, look: 'mist', color: [0.62, 0.52, 0.4], alpha: 0.5 });
    const pl = this.player.position;
    if (Math.hypot(pl.x - at.x, pl.z - at.z) < r && pl.y - at.y < 3) this.strike(2, f.position);
    if (f.breed.boss) this.shocks.push({ at, r: 3, reach: 17, hit: false, puff: 0 });
  }

  private choose(f: Foe, d: number): Move {
    const k = f.kind, n = f.turn++;
    if (k === 'wisp') return 'lunge';
    if (k === 'cinder') return 'burst';
    if (k === 'hexer') return 'orb';
    if (k === 'brute') return 'slam';
    if (k === 'murkmaw') return d < 8 ? 'slam' : n % 2 ? 'fan' : 'lunge';
    return (['fan', 'marks', 'lunge'] as const)[n % 3]!;
  }
  private static WIND: Record<Move, number> = { lunge: 0.55, orb: 0.75, slam: 0.95, fan: 0.8, marks: 0.7, burst: 0.85 };
  /** Guardians take longer over it, so that there is time to get clear. */
  private static wind(f: Foe) { return Foes.WIND[f.move] * (f.breed.boss ? 1.25 : 1); }
  private near(f: Foe) { return { wisp: 7, hexer: 17, brute: 3.8, murkmaw: 16, warden: 19, cinder: 2.9, wyrm: 0 }[f.kind]; }

  update(dt: number) {
    this.time += dt;
    for (const l of this.later.filter((x) => x.at <= this.time)) { this.later.splice(this.later.indexOf(l), 1); l.run(); }
    for (const f of this.list) if (f.alive) this.think(f, dt);
    this.fly(dt); this.rumble(dt);
    for (const w of this.warnings) if (w.mesh.visible) { w.age += dt; const t = w.age / w.life; w.mesh.material.uniforms.uFill!.value = Math.min(1, t); w.mesh.material.uniforms.uFade!.value = 1 - smoothstep(1, 1.25, t); if (t > 1.25) w.mesh.visible = false; }
    // Only as many are drawn as there are; hidden ones would still cost their triangles.
    for (const k of KINDS) { const c = this.crowds[k]; c.mesh.count = this.list.reduce((n, f) => (f.alive && f.kind === k ? Math.max(n, f.slot + 1) : n), 0); c.mesh.visible = c.mesh.count > 0; c.mesh.instanceMatrix.needsUpdate = true; c.act.needsUpdate = true; }
    for (const f of this.list) {
      const c = this.crowds[f.kind];
      if (!f.alive) { c.mesh.setMatrixAt(f.slot, hidden); continue; }
      const s = f.breed.size, q = f.squash.value, tip = f.mood === 'wind' && f.move === 'lunge' ? -0.35 * f.charge : f.mood === 'act' && f.move === 'lunge' ? 0.5 : clamp(Math.hypot(f.velocity.x, f.velocity.z) * 0.03, 0, 0.25);
      turn.setFromAxisAngle(up1, f.yaw).multiply(tilt.setFromAxisAngle(side, tip));
      // Heavy ones rock from foot to foot.
      if (!f.breed.hover) turn.multiply(tilt.setFromAxisAngle(ahead, Math.sin(this.time * 7) * 0.07 * Math.min(1, Math.hypot(f.velocity.x, f.velocity.z) / 2)));
      c.mesh.setMatrixAt(f.slot, m.compose(f.position, turn, scale.set(s * (1 - q * 0.3), s * Math.max(0.05, 1 + q * 0.5), s * (1 - q * 0.3))));
      c.act.setXYZW(f.slot, f.raise, f.flash, f.charge, f.frozen > 0 ? 1 : clamp(f.chill, 0, 1) * 0.6);
    }
  }

  private think(f: Foe, dt: number) {
    if (f.kind === 'wyrm') { this.wyrm.think(f, dt, this.time); return; }
    const p = f.position, b = f.breed, pl = this.player.position, floor = this.floor(p.x, p.z), dx = pl.x - p.x, dz = pl.z - p.z, d = Math.hypot(dx, dz), stand = b.hover ? floor + b.hover : floor + b.size * 0.93;
    f.flash *= Math.exp(-11 * dt); f.squash.update(dt); f.wet -= dt; f.stun -= dt; f.clock -= dt;
    if (f.frozen > 0) {
      f.frozen -= dt; f.velocity.x *= 0.9; f.velocity.z *= 0.9; f.velocity.y -= 20 * dt; p.addScaledVector(f.velocity, dt);
      if (p.y < floor + b.size * 0.8) { p.y = floor + b.size * 0.8; f.velocity.y = 0; }
      if (f.frozen <= 0) { f.chill = -0.4; f.clock = 0.6; }
      return;
    }
    f.heavy -= dt;
    if (f.burn > 0) {
      f.burn -= dt;
      if (Math.random() < dt * 22) this.particles.emit({ at: v.copy(p).setY(p.y + b.size * 0.2), count: 1, spread: f.radius * 0.7, velocity: up, scatter: 0.6, life: 0.6, size: 0.6 + b.size * 0.35, grow: 0.2, look: 'flame', color: [1, 0.52, 0.15], alpha: 0.9, glow: 0.7 });
      if (f.scorched(dt) && (f.hp -= 4) <= 0) { this.kill(f); return; }
    }
    if (f.daze > 0) {
      f.daze -= dt; f.mood = 'spent'; f.clock = Math.max(f.clock, 0.2);
      const a = this.time * 6; for (let i = 0; i < 2; i++) if (Math.random() < dt * 30) this.particles.emit({ at: v.set(p.x + Math.cos(a + i * 3.14) * f.radius * 0.7, p.y + b.size * 1.15, p.z + Math.sin(a + i * 3.14) * f.radius * 0.7), count: 1, scatter: 0.2, life: 0.5, size: 0.3, look: 'spark', color: [1, 0.9, 0.5], alpha: 1, glow: 1 });
    }
    f.chill = f.chill > 0 ? Math.max(0, f.chill - dt * 0.16) : Math.min(0, f.chill + dt * 0.12);
    const slow = (1 - 0.55 * clamp(f.chill, 0, 1)) * (f.heavy > 0 ? 0.62 : 1), watching = f.awake && !this.calm;
    want.set(0, 0, 0);
    let face = f.yaw, height = stand + (b.hover ? Math.sin(this.time * 2.3 + f.slot * 1.7) * 0.25 : 0);

    if (this.calm && f.awake) f.mood = 'home';
    switch (f.mood) {
      case 'rest': {
        // Drifts about its post.
        f.wander += dt * 0.35;
        want.set(f.home.x + Math.cos(f.wander + f.slot * 2) * 3 - p.x, 0, f.home.z + Math.sin(f.wander * 1.3 + f.slot) * 3 - p.z).multiplyScalar(0.5);
        if (want.length() > 1.3) want.setLength(1.3);
        if (want.length() > 0.2) face = Math.atan2(want.x, want.z);
        if (!this.calm && d < b.sight && Math.abs(pl.y - p.y) < 12) this.rouse(f);
        break;
      }
      case 'home': {
        want.subVectors(f.home, p).setY(0);
        const far = want.length();
        if (far < 2) { f.mood = 'rest'; f.hp = b.hp; f.calls = 0; }
        want.setLength(Math.min(far, b.pace)); face = Math.atan2(want.x, want.z);
        if (!this.calm && d < b.sight * 0.5) f.mood = 'chase';
        break;
      }
      case 'chase': {
        const near = this.near(f), keep = f.kind === 'hexer' ? 10 : f.kind === 'warden' ? 10 : f.kind === 'murkmaw' ? 5 : f.kind === 'brute' ? 2.6 : f.kind === 'cinder' ? 0.5 : 3.4;
        face = Math.atan2(dx, dz);
        const pull = clamp((d - keep) / 3, -0.8, 1), round = (f.slot % 2 ? 1 : -1) * (1 - Math.min(1, Math.abs(pull))) * (b.hover ? 0.75 : 0.25);
        want.set((dx / (d || 1)) * pull - (dz / (d || 1)) * round, 0, (dz / (d || 1)) * pull + (dx / (d || 1)) * round).multiplyScalar(b.pace);
        const far = Math.hypot(pl.x - f.home.x, pl.z - f.home.z);
        if (far > (b.boss ? 42 : 50)) f.mood = 'home';
        else if (b.boss && f.health < 0.68 - f.calls * 0.34) this.call(f);
        else if (f.clock <= 0 && d < near && f.stun <= 0) { f.mood = 'wind'; f.move = this.choose(f, d); f.clock = Foes.wind(f) / slow; f.struck = false; if (f.move === 'slam') this.warn(v.set(p.x, floor, p.z), b.boss ? 5.5 : 4.3, f.clock); if (f.move === 'marks') this.marks(f); if (f.move === 'burst') this.warn(v.set(p.x + dx * 0.4, floor, p.z + dz * 0.4), 3.5, f.clock); if (f.move === 'orb' || f.move === 'fan') for (const g of this.onSound) g('orb', p); }
        break;
      }
      case 'wind': {
        const t = clamp(1 - f.clock / (Foes.wind(f) / slow), 0, 1);
        f.charge = t; face = Math.atan2(dx, dz);
        if (f.move === 'slam' || f.move === 'marks') f.raise = smoothstep(0, 0.7, t); else if (f.move === 'lunge') { want.set(-dx / (d || 1), 0, -dz / (d || 1)).multiplyScalar(2.2); f.raise = b.hover ? -0.6 * t : 0.5 * t; }
        if (f.move === 'burst') { f.raise = t; f.squash.kick(t * 1.6 * Math.sin(this.time * 40)); if (f.clock <= 0) { this.detonate(f, true); f.frozen = 1; this.kill(f); return; } break; }
        if (f.clock <= 0) {
          f.mood = 'act';
          f.aim.set(dx, (pl.y - p.y) * 0.8, dz).normalize();
          if (f.move === 'lunge') f.clock = b.boss ? 0.75 : 0.42;
          else if (f.move === 'slam') { f.clock = 0.16; } else {
            f.clock = 0.25;
            if (f.move === 'orb') this.shoot(f, 0);
            if (f.move === 'fan') { const n = f.health < 0.5 ? 2 : 1; for (let i = -n; i <= n; i++) this.shoot(f, i * 0.26, 11.5, 1.35); if (f.kind === 'warden') this.later.push({ at: this.time + 0.45, run: () => { if (f.alive && f.frozen <= 0) for (let i = -1; i <= 1; i += 2) this.shoot(f, i * 0.13, 13, 1.35); } }); }
          }
        }
        break;
      }
      case 'act': {
        if (f.move === 'lunge') { want.copy(f.aim).setY(0).normalize().multiplyScalar(b.boss ? 17 : 15); f.raise = b.hover ? 1 : 0.3; face = Math.atan2(f.aim.x, f.aim.z); if (b.hover) height = Math.max(floor + 0.9, lerp(height, pl.y, 0.9)); } else if (f.move === 'slam') f.raise = f.clock / 0.16;
        if (f.clock <= 0) { if (f.move === 'slam') { this.slam(f); f.squash.kick(-7); } f.mood = 'spent'; f.charge = 0; f.raise = 0; f.clock = { wisp: 1.1, hexer: 1.5, brute: 1.7, murkmaw: 1.3, warden: 1.1, cinder: 1, wyrm: 1 }[f.kind] * (f.breed.boss && f.health < 0.5 ? 0.7 : 1); }
        break;
      }
      case 'spent': if (f.daze > 0) { f.raise = -0.5; height -= b.hover * 0.45; break; } if (f.raise < 0) f.raise = 0; if (f.clock <= 0) { f.mood = 'chase'; f.clock = 0.3 + Math.random() * 0.8; } face = Math.atan2(dx, dz); break;
    }

    // Room for each other
    for (const o of this.list) if (o !== f && o.alive) { sep.subVectors(p, o.position).setY(0); const s = sep.length(), gap = f.radius + o.radius + 0.5; if (s < gap && s > 0.01) want.addScaledVector(sep, ((gap - s) / s) * 2.2); }
    want.multiplyScalar(slow);
    const grip = this.wind(p, air) * (1 - b.heft * 0.92);
    if (!b.hover) {
      // Walkers stay on land and off cliffs.
      const l = want.length() || 1, nx = p.x + (want.x / l) * 1.6, nz = p.z + (want.z / l) * 1.6, ahead = terrainHeight(nx, nz);
      if (ahead < 0.35 || Math.abs(ahead - terrainHeight(p.x, p.z)) > 2.1) want.set(0, 0, 0);
    }
    if (grip > 0.05) { f.velocity.lerp(air, damp(2.6 + 5 * grip, dt)); f.yaw += grip * 9 * dt; f.stun = Math.max(f.stun, 0.2); }
    else if (f.stun > 0) { f.velocity.x *= Math.exp(-1.6 * dt); f.velocity.z *= Math.exp(-1.6 * dt); f.velocity.y -= 19 * dt; }
    else {
      const k = damp(f.mood === 'act' ? 14 : b.hover ? 3.4 : 6, dt);
      f.velocity.x = lerp(f.velocity.x, want.x, k); f.velocity.z = lerp(f.velocity.z, want.z, k);
      if (b.hover) f.velocity.y = lerp(f.velocity.y, clamp((height - p.y) * 3.2, -9, 9), damp(6, dt)); else f.velocity.y -= 22 * dt;
      f.yaw += angleDelta(f.yaw, face) * damp(f.mood === 'act' ? 2 : 6, dt);
    }
    p.addScaledVector(f.velocity, dt);
    const bottom = b.hover ? floor + 0.75 * b.size : stand;
    if (p.y < bottom) { if (f.velocity.y < -7 && f.stun > -0.2) { f.hp -= 8; f.squash.kick(-5); f.flash = 0.6; if (f.hp <= 0) { this.kill(f); return; } } p.y = bottom; f.velocity.y = Math.max(0, f.velocity.y); }
    if (this.burns(p) && (f.hp -= dt * 16) <= 0) { this.kill(f); return; }

    // Contact: a lunge hurts, a mere brush only jostles.
    const gap = v.subVectors(pl, p).length();
    if (gap < f.radius + 0.55) {
      if (f.mood === 'act' && f.move === 'lunge' && !f.struck) { f.struck = true; if (this.strike(b.boss ? 2 : 1, p) && !b.boss) f.velocity.multiplyScalar(-0.5); }
      else if (watching) this.player.impulse.addScaledVector(v.setY(0).normalize(), 18 * dt);
    }
  }

  /** A guardian in trouble shouts for help. */
  private call(f: Foe) {
    f.calls++; f.clock = 1.2; f.mood = 'spent'; f.squash.kick(6);
    for (const g of this.onSound) g('roar', f.position);
    this.fx.ring(f.position, 12, 0xd48bff, 0.9);
    for (let i = 0; i < 2; i++) { const a = f.yaw + 1.6 + i * 3.1, o = this.spawn('wisp', f.position.x + Math.cos(a) * 5, f.position.z + Math.sin(a) * 5, f.camp); if (o) this.rouse(o); }
  }

  /** Lightning that will fall where you stand and where you are heading. */
  private marks(f: Foe) {
    const { position: p, velocity: l } = this.player, n = f.health < 0.5 ? 5 : 3;
    for (let i = 0; i < n; i++) {
      const at = new Vector3(p.x + (i ? l.x * 0.35 * i + (Math.random() - 0.5) * 7 : 0), 0, p.z + (i ? l.z * 0.35 * i + (Math.random() - 0.5) * 7 : 0)), wait = 1.05 + i * 0.16;
      at.y = this.floor(at.x, at.z); this.warn(at, 2.3, wait);
      this.later.push({ at: this.time + wait, run: () => { this.smite(at); const q = this.player.position; if (Math.hypot(q.x - at.x, q.z - at.z) < 2.3 && q.y - at.y < 9) this.strike(1, at); } });
    }
  }

  private fly(dt: number) {
    this.orbs.forEach((o, i) => {
      if (!o.on) { this.orbMesh.setMatrixAt(i, hidden); return; }
      o.age += dt;
      const pl = this.player.position, speed = o.v.length();
      // A gentle pull towards you, easily outrun sideways.
      if (!o.ours && o.age < 1.6) { v.set(pl.x - o.p.x, pl.y - o.p.y, pl.z - o.p.z).setLength(speed); o.v.lerp(v, damp(0.55, dt)).setLength(speed); }
      o.p.addScaledVector(o.v, dt);
      let gone = o.age > 4.5 || o.p.y < this.floor(o.p.x, o.p.z) + 0.1;
      if (!o.ours && o.p.distanceTo(pl) < 0.72 + 0.3 * o.big) { this.strike(1, o.p); gone = true; }
      if (o.ours) for (const f of this.list) if (f.alive && !f.buried && f.position.distanceTo(o.p) < f.radius + 0.5) { f.hp -= 32; f.flash = 1; f.squash.kick(5); this.rouse(f); for (const g of this.onHurt) g(f, 32, true); if (f.hp <= 0) this.kill(f); gone = true; break; }
      if (gone) { o.on = false; this.puff(o.p, 14, o.ours); this.orbMesh.setMatrixAt(i, hidden); return; }
      this.particles.emit({ at: o.p, count: 1, spread: 0.12, scatter: 0.4, life: 0.5, size: 0.62 * o.big, grow: -0.4, color: o.ours ? [0.3, 0.95, 0.8] : o.hot ? [1, 0.36, 0.06] : [0.62, 0.2, 0.95], alpha: 0.75, glow: 0.9 });
      this.orbMesh.setMatrixAt(i, m.makeScale(o.big, o.big, o.big).setPosition(o.p)); this.orbMesh.setColorAt(i, o.ours ? OURS : o.hot ? HOT : GLOOM);
    });
    this.orbMesh.count = this.orbs.reduce((n, o, i) => (o.on ? i + 1 : n), 0); this.orbMesh.visible = this.orbMesh.count > 0;
    this.orbMesh.instanceMatrix.needsUpdate = true; if (this.orbMesh.instanceColor) this.orbMesh.instanceColor.needsUpdate = true;
  }

  /** Waves through the ground from a guardian's fists. Jump them. */
  private rumble(dt: number) {
    this.shocks = this.shocks.filter((s) => {
      s.r += dt * 12;
      for (s.puff += dt * 130; s.puff > 1; s.puff--) { const a = Math.random() * 6.28; v.set(s.at.x + Math.cos(a) * s.r, 0, s.at.z + Math.sin(a) * s.r); v.y = this.floor(v.x, v.z) + 0.25; this.particles.emit({ at: v, count: 1, velocity: up, scatter: 0.8, gravity: 5, life: 0.55, size: 0.75, grow: 0.9, look: Math.random() < 0.5 ? 'flame' : 'mist', color: [1, 0.55, 0.22], alpha: 0.75, glow: 0.4 }); }
      const p = this.player.position, d = Math.hypot(p.x - s.at.x, p.z - s.at.z);
      if (!s.hit && Math.abs(d - s.r) < 0.8 && p.y - 0.92 < this.floor(p.x, p.z) + 0.75) { s.hit = true; this.strike(1, s.at); }
      return s.r < s.reach;
    });
  }
}
const hidden = new Matrix4().makeScale(0, 0, 0), m = new Matrix4(), turn = new Quaternion(), tilt = new Quaternion(), scale = new Vector3(), up1 = new Vector3(0, 1, 0), side = new Vector3(1, 0, 0), ahead = new Vector3(0, 0, 1), up = new Vector3(0, 2.6, 0), want = new Vector3(), sep = new Vector3(), air = new Vector3(), v = new Vector3();
const GLOOM = new Color(1.25, 0.6, 1.5), OURS = new Color(0.55, 1, 0.9), HOT = new Color(1.1, 0.4, 0.06);
