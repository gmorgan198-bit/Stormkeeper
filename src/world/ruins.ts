import { BatchedMesh, Color, Matrix4, MeshLambertMaterial, Quaternion, Scene, Vector3, type Texture } from 'three';
import { clamp } from '../core/math';
import { RAPIER, groups, type Actor, type Physics } from '../physics';
import { reaches, type Aimable, type Hit } from '../powers/powers';
import { fractureShape, type Fractured } from './fracture';
import { terrainHeight } from './layout';
import type { Particles } from './particles';
import { SIZE, ruinPlan, unsupported, type Placed, type Shape } from './ruinPlan';

type State = 'standing' | 'loose' | 'gone';
interface Block { plan: Placed; state: State; instance: number; collider: RAPIER.Collider | null; actor: Actor | null; speed: number; brittle: boolean; position: Vector3 }
interface Debris { actor: Actor; instance: number; age: number }

const MAX_DEBRIS = 70, MAX_LOOSE = 26, LIFE = 9;
const SHAPES = Object.keys(SIZE) as Shape[];
const UP = new Vector3(0, 1, 0), ONE = new Vector3(1, 1, 1);

/** Breakable stonework. All blocks and all debris share one batched draw call. */
export class Ruins {
  blocks: Block[];
  onBreak: ((at: Vector3) => void)[] = [];
  limit = MAX_DEBRIS;
  private mesh: BatchedMesh;
  private parts = {} as Record<Shape, Fractured & { wholeId: number; pieceIds: number[] }>;
  private debris: Debris[] = [];
  /** Blocks about to burst. A few go each frame, nearest first, so one blow never stalls the game. */
  private bursting: { block: Block; velocity: Vector3 }[] = [];
  private shaking: { block: Block; velocity: Vector3 }[] = [];
  private unsettled = false;
  private free: number[] = [];

  constructor(scene: Scene, private physics: Physics, private particles: Particles, grain: Texture) {
    const plan = ruinPlan();
    const cut = SHAPES.map((s, i) => [s, fractureShape(s, 11 + i)] as const);
    const all = cut.flatMap(([, f]) => [f.whole, ...f.pieces.map((p) => p.geometry)]);
    const vertices = all.reduce((n, g) => n + g.attributes.position!.count, 0);
    this.mesh = new BatchedMesh(plan.length + MAX_DEBRIS, vertices, 0, new MeshLambertMaterial({ vertexColors: true, map: grain }));
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.mesh.sortObjects = false;
    this.mesh.frustumCulled = false; // Culled per block instead.
    for (const [s, f] of cut) this.parts[s] = { ...f, wholeId: this.mesh.addGeometry(f.whole), pieceIds: f.pieces.map((p) => this.mesh.addGeometry(p.geometry)) };
    this.blocks = plan.map((p) => ({
      plan: p, state: 'standing', instance: this.mesh.addInstance(this.parts[p.shape].wholeId), collider: null, actor: null, speed: 0, brittle: false, position: new Vector3(p.x, p.y, p.z),
    }));
    for (let i = 0; i < MAX_DEBRIS; i++) {
      const id = this.mesh.addInstance(this.parts.block.wholeId);
      this.mesh.setVisibleAt(id, false);
      this.mesh.setColorAt(id, white);
      this.free.push(id);
    }
    scene.add(this.mesh);
    this.reset();
  }

  /** Rebuilds every structure. */
  reset() {
    this.bursting.length = this.shaking.length = 0; this.unsettled = false;
    while (this.debris.length) this.dropDebris(0);
    for (const b of this.blocks) {
      if (b.actor) this.physics.removeActor(b.actor);
      if (b.collider) this.physics.world.removeCollider(b.collider, false);
      const { x, y, z, yaw, shape } = b.plan;
      q.setFromAxisAngle(UP, yaw);
      const [w, h, d] = SIZE[shape];
      const desc = shape === 'drum' ? RAPIER.ColliderDesc.cylinder(h / 2, w / 2) : RAPIER.ColliderDesc.cuboid(w / 2, h / 2, d / 2);
      Object.assign(b, { state: 'standing', actor: null, speed: 0, brittle: false, collider: this.physics.fixed(desc.setTranslation(x, y, z).setRotation(q)) });
      b.position.set(x, y, z);
      this.mesh.setMatrixAt(b.instance, m.compose(b.position, q, ONE));
      this.mesh.setVisibleAt(b.instance, true);
      this.mesh.setColorAt(b.instance, white);
    }
  }

  get standing() { return this.blocks.filter((b) => b.state === 'standing').length; }
  get debrisCount() { return this.debris.length; }

  *aimables(): Iterable<Aimable> { for (const b of this.blocks) if (b.state === 'standing') yield { position: b.position, priority: -0.35 }; }

  hit(h: Hit) {
    // Held streams only chill stone; bursts crack what they touch; the great powers bring it down.
    if (h.conducted || (h.weight === 'stream' && h.kind !== 'frost')) return;
    const broken: Block[] = [], shaken: Block[] = [];
    for (const b of this.blocks) {
      if (b.state === 'gone' || !reaches(h, b.position, 0.6)) continue;
      const d = b.position.distanceTo(h.at);
      if (h.kind === 'frost') { b.brittle = true; this.mesh.setColorAt(b.instance, frosted); }
      else if (h.kind === 'gale' && h.weight === 'burst') continue;
      else if (b.brittle || (h.kind === 'bolt' && d < 2.3) || (h.weight === 'big' && (h.kind === 'ember' || h.kind === 'star' || h.kind === 'stone') && h.damage > 60 && d < 3.4)) broken.push(b);
      else if (h.kind === 'bolt' || (h.weight === 'big' && h.damage > 60 && (h.kind === 'ember' || h.kind === 'star' || h.kind === 'stone')) || (h.kind === 'surge' && b.state === 'standing')) shaken.push(b);
    }
    broken.sort((a, b) => a.position.distanceToSquared(h.at) - b.position.distanceToSquared(h.at));
    const cone = h.cos > -1, blast = h.kind === 'bolt' || h.kind === 'star' || h.kind === 'stone' ? 9 : 7;
    const shove = (p: Vector3) => {
      v.subVectors(p, h.at).normalize().multiplyScalar(cone ? 2 : blast);
      if (cone || h.kind === 'surge') v.addScaledVector(h.dir, blast);
      v.y += 3;
      return v.clone();
    };
    for (const b of broken) if (!this.bursting.some((x) => x.block === b)) this.bursting.push({ block: b, velocity: shove(b.position) });
    shaken.sort((a, b) => a.position.distanceToSquared(h.at) - b.position.distanceToSquared(h.at));
    for (const b of shaken) if (!this.shaking.some((x) => x.block === b)) this.shaking.push({ block: b, velocity: shove(b.position).multiplyScalar(0.45) });
  }

  /** Wind works the topmost stone loose. */
  tear(at: Vector3, radius: number) {
    let top: Block | null = null;
    for (const b of this.blocks) if (b.state === 'standing' && Math.hypot(b.position.x - at.x, b.position.z - at.z) < radius && (!top || b.position.y > top.position.y)) top = b;
    if (!top) return;
    this.loosen(top, new Vector3(0, 5, 0));
    this.settle();
  }

  /** Breaks some stone and lets it land, so the browser has compiled that physics before play. Rebuilds afterwards. */
  rehearse() {
    const near = this.blocks.filter((b) => b.position.distanceTo(this.blocks[0]!.position) < 6).slice(0, 8);
    near.forEach((b, i) => { if (i % 2) this.shatter(b, new Vector3(0, 1, 0)); else this.loosen(b, new Vector3(0, 1, 0)); });
    for (let i = 0; i < 40; i++) { this.physics.update(1 / 60 + 1e-6); this.update(1 / 60); }
    this.reset();
  }

  /** Knocks down everything the giant wave reaches. */
  flood(at: Vector3, radius: number, dir: Vector3) {
    let n = 0;
    for (const b of this.blocks) {
      if (b.state !== 'standing' || b.position.distanceTo(at) > radius) continue;
      this.loosen(b, v.copy(dir).multiplyScalar(5).setY(2).clone());
      if (++n >= 14) break;
    }
    if (n) this.settle();
  }

  private settle() {
    // A long collapse is shared out over several frames.
    const falling = unsupported(this.blocks.map((b) => b.plan), (j) => this.blocks[j]!.state !== 'standing');
    for (const i of falling.slice(0, 4)) this.loosen(this.blocks[i]!, null);
    this.unsettled = falling.length > 4;
  }

  private release(b: Block) {
    if (b.collider) this.physics.world.removeCollider(b.collider, true);
    b.collider = null;
  }

  private loosen(b: Block, velocity: Vector3 | null) {
    if (b.state === 'standing') {
      if (this.blocks.filter((o) => o.state === 'loose').length >= MAX_LOOSE) { this.shatter(b, velocity ?? v.set(0, -1, 0).clone()); return; }
      this.release(b);
      b.state = 'loose';
      const body = this.physics.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(b.position.x, b.position.y, b.position.z)
        .setRotation(q.setFromAxisAngle(UP, b.plan.yaw)).setAngularDamping(0.4));
      const hull = RAPIER.ColliderDesc.convexHull(this.parts[b.plan.shape].hull)!;
      this.physics.world.createCollider(hull.setDensity(1.6).setFriction(0.8).setCollisionGroups(groups('prop')), body);
      b.actor = this.physics.addActor(body);
    }
    if (velocity) {
      b.actor!.body.setLinvel(velocity, true);
      b.actor!.body.setAngvel({ x: velocity.z * 0.3, y: 0, z: -velocity.x * 0.3 }, true);
    }
    b.speed = velocity?.length() ?? 0;
  }

  /** Swaps a block for its pre-cut pieces, which take over its motion. */
  private shatter(b: Block, velocity: Vector3) {
    if (b.state === 'gone') return;
    const part = this.parts[b.plan.shape];
    if (b.actor) { p0.copy(b.actor.curP); q0.copy(b.actor.curQ); this.physics.removeActor(b.actor); b.actor = null; }
    else { p0.copy(b.position); q0.setFromAxisAngle(UP, b.plan.yaw); }
    this.release(b);
    b.state = 'gone';
    this.mesh.setVisibleAt(b.instance, false);
    // Pieces are sorted by size, so a small budget keeps the ones that matter.
    const count = Math.min(part.pieces.length, this.limit < 40 ? 5 : 12);
    for (let i = 0; i < count; i++) {
      const piece = part.pieces[i]!;
      v.copy(piece.offset).applyQuaternion(q0);
      const at = v.clone().add(p0);
      while (this.debris.length >= this.limit) this.dropDebris(0);
      const id = this.free.pop();
      if (id === undefined) break;
      const hull = RAPIER.ColliderDesc.convexHull(piece.hull);
      if (!hull) { this.free.push(id); continue; }
      v.normalize().multiplyScalar(2.5).add(velocity);
      const body = this.physics.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(at.x, at.y, at.z).setRotation(q0)
        .setLinvel(v.x + rnd() * 1.5, v.y + rnd() * 1.5, v.z + rnd() * 1.5).setAngvel({ x: rnd() * 6, y: rnd() * 6, z: rnd() * 6 }).setAngularDamping(0.5));
      this.physics.world.createCollider(hull.setDensity(1.6).setFriction(0.7).setRestitution(0.15).setCollisionGroups(groups('debris')), body);
      this.mesh.setGeometryIdAt(id, part.pieceIds[i]!);
      this.mesh.setVisibleAt(id, true);
      this.debris.push({ actor: this.physics.addActor(body), instance: id, age: 0 });
    }
    this.particles.emit({ at: p0, count: 16, spread: 0.7, velocity: v.copy(velocity).multiplyScalar(0.25), scatter: 1.6, life: 1.2, size: 0.8, grow: 1.6, color: [0.82, 0.76, 0.64], alpha: 0.42 });
    for (const f of this.onBreak) f(p0);
  }

  private dropDebris(i: number) {
    const [d] = this.debris.splice(i, 1);
    if (!d) return;
    this.physics.removeActor(d.actor);
    this.mesh.setVisibleAt(d.instance, false);
    this.free.push(d.instance);
  }

  update(dt: number) {
    let settle = false;
    for (const { block, velocity } of this.bursting.splice(0, 1)) { this.shatter(block, velocity); settle = true; }
    for (const { block, velocity } of this.shaking.splice(0, 3)) if (block.state !== 'gone') { this.loosen(block, velocity); settle = true; }
    for (const b of this.blocks) {
      if (b.state !== 'loose') continue;
      const a = b.actor!, l = a.body.linvel(), speed = Math.hypot(l.x, l.y, l.z);
      b.position.copy(a.position);
      // A hard stop means a hard landing.
      if (b.speed - speed > 6.5) { this.shatter(b, v.set(l.x, 1.5, l.z).clone()); settle = true; continue; }
      b.speed = speed;
      this.mesh.setMatrixAt(b.instance, m.compose(a.position, a.rotation, ONE));
      if (a.curP.y < -16) { this.physics.removeActor(a); b.actor = null; b.state = 'gone'; this.mesh.setVisibleAt(b.instance, false); }
    }
    if (settle || this.unsettled) this.settle();
    for (let i = this.debris.length - 1; i >= 0; i--) {
      const d = this.debris[i]!;
      d.age += dt;
      const p = d.actor.position;
      if (d.age > LIFE || p.y < -9 || p.y < terrainHeight(p.x, p.z) - 2) { this.dropDebris(i); continue; }
      this.mesh.setMatrixAt(d.instance, m.compose(p, d.actor.rotation, s.setScalar(clamp((LIFE - d.age) / 0.8, 0.001, 1))));
    }
  }
}
const rnd = () => Math.random() * 2 - 1;
const white = new Color(1, 1, 1), frosted = new Color(0.72, 1.05, 1.3);
const m = new Matrix4(), q = new Quaternion(), q0 = new Quaternion(), v = new Vector3(), p0 = new Vector3(), s = new Vector3();
