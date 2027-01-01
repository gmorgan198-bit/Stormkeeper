import { BufferAttribute, BufferGeometry, Color, ConeGeometry, DynamicDrawUsage, IcosahedronGeometry, InstancedMesh, Matrix4, Mesh, MeshLambertMaterial, Quaternion, Scene, Vector3, type Texture } from 'three';
import { fbm, noise2, smoothstep } from '../core/math';
import { terrainHeight } from '../world/layout';
import type { ElementWorld } from './shared';

const SPIRES = 44, SHARDS = 26, FAST = 36;
interface Spire { born: number; until: number; at: Vector3; turn: Quaternion; size: Vector3 }
interface Shard { on: boolean; age: number; p: Vector3; v: Vector3; spin: number }

const tinted = (g: BufferGeometry, color: (x: number, y: number, z: number, out: Color) => void) => {
  const p = g.attributes.position!, c = new Float32Array(p.count * 3), k = new Color();
  // Flat faces: one colour for each triangle.
  for (let i = 0; i < p.count; i += 3) { color((p.getX(i) + p.getX(i + 1) + p.getX(i + 2)) / 3, (p.getY(i) + p.getY(i + 1) + p.getY(i + 2)) / 3, (p.getZ(i) + p.getZ(i + 1) + p.getZ(i + 2)) / 3, k); for (let j = 0; j < 3; j++) c.set([k.r, k.g, k.b], (i + j) * 3); }
  g.setAttribute('color', new BufferAttribute(c, 3)); g.computeVertexNormals();
  return g;
};
const GRASS = new Color(0x4f9a35), LOAM = new Color(0x4a3322), CLAY = new Color(0x8a5a34), ROCK = new Color(0x77736c), PALE = new Color(0xa59f92);

/** Rock that answers the hand: spires that thrust out of the ground, shards that fly, and one great clod torn up with the grass still on it. */
export class Stone {
  /** A shard met something. */
  onStrike: (at: Vector3, dir: Vector3) => void = () => {};
  /** The clod came down. */
  onFall: (at: Vector3, dir: Vector3) => void = () => {};
  readonly clod: Mesh;
  /** 0 none, 1 carried, 2 in the air. */
  state: 0 | 1 | 2 = 0;
  private speed = new Vector3();
  private grown = 0;
  private spires: Spire[] = Array.from({ length: SPIRES }, () => ({ born: 0, until: 0, at: new Vector3(), turn: new Quaternion(), size: new Vector3() }));
  private shards: Shard[] = Array.from({ length: SHARDS }, () => ({ on: false, age: 0, p: new Vector3(), v: new Vector3(), spin: 0 }));
  private spireMesh: InstancedMesh;
  private shardMesh: InstancedMesh;
  private nextSpire = 0;
  private nextShard = 0;
  private drip = 0;

  constructor(scene: Scene, private w: ElementWorld, grain: Texture) {
    const mat = new MeshLambertMaterial({ vertexColors: true, map: grain });
    const cone = new ConeGeometry(1, 1, 6, 4).toNonIndexed(), p = cone.attributes.position!;
    for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i) + 0.5, z = p.getZ(i), a = Math.atan2(z, x), k = 0.78 + 0.5 * noise2(Math.cos(a) * 2 + y * 3 + 9, Math.sin(a) * 2 + 9); p.setXYZ(i, x * k + y * y * 0.22, y, z * k); }
    this.spireMesh = new InstancedMesh(tinted(cone, (x, y, z, c) => c.copy(ROCK).lerp(PALE, noise2(x * 4 + 7, y * 6 + z * 4)).lerp(LOAM, smoothstep(0.35, 0.05, y))), mat, SPIRES);
    const chip = new IcosahedronGeometry(0.2, 0); chip.scale(0.62, 0.62, 1.75);
    this.shardMesh = new InstancedMesh(tinted(chip, (x, y, z, c) => c.copy(ROCK).lerp(PALE, noise2(x * 30 + 4, y * 30 + z * 9 + 4))), mat, SHARDS);
    for (const [m, n] of [[this.spireMesh, SPIRES], [this.shardMesh, SHARDS]] as const) { for (let i = 0; i < n; i++) m.setMatrixAt(i, none); m.instanceMatrix.setUsage(DynamicDrawUsage); m.castShadow = true; m.frustumCulled = false; m.visible = false; scene.add(m); }

    const ball = new IcosahedronGeometry(1, 4), q = ball.attributes.position!;
    for (let i = 0; i < q.count; i++) {
      // Flat on top where the turf was, and drawn to a ragged point of roots and rock below.
      let x = q.getX(i), y = q.getY(i), z = q.getZ(i);
      const n = fbm(x * 1.6 + y * 1.1 + 8, z * 1.6 - y * 0.9 + 8, 3), lump = 0.72 + 0.56 * n;
      if (y > 0) y = Math.min(y * lump, 0.42 + 0.14 * n); else { const k = 1 - 0.34 * y * y; x *= k; z *= k; y *= lump * 1.25; }
      q.setXYZ(i, x * lump * 1.1, y, z * lump * 1.1);
    }
    this.clod = new Mesh(tinted(ball, (x, y, z, c) => { const n = noise2(x * 3 + 11, z * 3 + y * 4 + 11); if (y > 0.3 + n * 0.16) c.copy(GRASS).multiplyScalar(0.75 + 0.5 * n); else c.copy(LOAM).lerp(CLAY, smoothstep(0.25, -0.25, y + n * 0.3)).lerp(ROCK, smoothstep(-0.35, -0.7, y + n * 0.3)).multiplyScalar(0.8 + 0.5 * n); }), mat);
    this.clod.castShadow = this.clod.receiveShadow = true; this.clod.visible = false; scene.add(this.clod);
  }

  /** One spire, thrust up after a delay and drawn back down at the end. */
  spire(x: number, z: number, high: number, wide: number, delay: number, life: number, lean: Vector3) {
    const s = this.spires[this.nextSpire]!, now = this.w.physics.time;
    this.nextSpire = (this.nextSpire + 1) % SPIRES;
    s.born = now + delay; s.until = s.born + life; s.at.set(x, terrainHeight(x, z) - 0.3, z);
    s.turn.setFromUnitVectors(UP, v.copy(lean).add(v2.set((Math.random() - 0.5) * 0.3, 1, (Math.random() - 0.5) * 0.3)).normalize()).multiply(q0.setFromAxisAngle(UP, Math.random() * 6.28));
    s.size.set(wide, high, wide);
  }
  shoot(from: Vector3, dir: Vector3) {
    const s = this.shards[this.nextShard]!;
    this.nextShard = (this.nextShard + 1) % SHARDS;
    s.on = true; s.age = 0; s.p.copy(from); s.v.copy(dir).multiplyScalar(FAST).add(v.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(2.6)); s.spin = Math.random() * 9;
  }

  /** Takes the clod out of the ground at a place. */
  lift(at: Vector3) { this.state = 1; this.grown = 0; this.clod.position.copy(at); this.clod.rotation.set(0, Math.random() * 6, 0); this.clod.visible = true; this.speed.set(0, 7, 0); }
  /** Keeps it in the air near a point. */
  carry(dt: number, to: Vector3) {
    if (this.state !== 1) return;
    this.speed.addScaledVector(v.subVectors(to, this.clod.position), 26 * dt).multiplyScalar(Math.exp(-5.2 * dt));
    this.clod.position.addScaledVector(this.speed, dt);
  }
  hurl(to: Vector3) {
    if (this.state !== 1) return;
    const p = this.clod.position, t = Math.min(1.15, Math.max(0.32, p.distanceTo(to) / 27));
    this.state = 2; this.speed.subVectors(to, p).multiplyScalar(1 / t); this.speed.y += 0.5 * PULL * t;
  }
  reset() { for (const s of this.spires) s.until = 0; for (const s of this.shards) s.on = false; this.state = 0; this.clod.visible = this.spireMesh.visible = this.shardMesh.visible = false; }

  /** meets: something solid or living is at this point. */
  update(dt: number, meets: (p: Vector3, r: number) => boolean) {
    const { particles, physics, waves } = this.w, now = physics.time;
    let any = false;
    this.spires.forEach((s, i) => {
      if (now < s.born || now > s.until) { this.spireMesh.setMatrixAt(i, none); return; }
      any = true;
      const t = now - s.born, out = t < 0.14 ? (t / 0.14) * 1.14 : 1 + 0.14 * Math.exp(-(t - 0.14) * 13), k = out * (1 - smoothstep(s.until - 0.9, s.until, now));
      this.spireMesh.setMatrixAt(i, m.compose(s.at, s.turn, v.set(s.size.x * (0.5 + 0.5 * k), s.size.y * k + 0.001, s.size.z * (0.5 + 0.5 * k))));
    });
    this.spireMesh.visible = any; if (any) this.spireMesh.instanceMatrix.needsUpdate = true;
    any = false;
    this.shards.forEach((s, i) => {
      if (!s.on) { this.shardMesh.setMatrixAt(i, none); return; }
      any = true; s.age += dt; s.v.y -= 7 * dt;
      // Two steps, so that it cannot pass through anything thin.
      let hit = false;
      for (let n = 0; n < 2 && !hit; n++) { s.p.addScaledVector(s.v, dt / 2); hit = s.p.y < Math.max(terrainHeight(s.p.x, s.p.z), waves.sample(s.p.x, s.p.z).y) + 0.05 || meets(s.p, 0.25); }
      if (hit || s.age > 0.75) { s.on = false; if (hit) this.onStrike(s.p, v2.copy(s.v).normalize()); }
      this.shardMesh.setMatrixAt(i, s.on ? m.compose(s.p, q0.setFromUnitVectors(AHEAD, v.copy(s.v).normalize()).multiply(q1.setFromAxisAngle(AHEAD, s.spin + s.age * 14)), ONE) : none);
    });
    this.shardMesh.visible = any; if (any) this.shardMesh.instanceMatrix.needsUpdate = true;
    if (!this.state) return;
    const c = this.clod, p = c.position;
    this.grown = Math.min(1, this.grown + dt * 3.5); c.scale.setScalar(CLOD * (0.75 + 0.25 * smoothstep(0, 1, this.grown)));
    c.rotation.y += dt * (this.state === 2 ? 3 : 0.5);
    if (this.state === 2) c.rotation.x += dt * 5.5; else c.rotation.x = Math.sin(now * 1.7) * 0.09;
    if ((this.drip += dt) > 0.05) { this.drip = 0; particles.emit({ at: v.copy(p).setY(p.y - 1.1), count: this.state === 2 ? 5 : 2, spread: 1, velocity: v2.copy(this.speed).multiplyScalar(0.25), scatter: 0.9, gravity: 13, life: 1.1, size: 0.17, look: 'dot', color: Math.random() < 0.5 ? [0.33, 0.22, 0.14] : [0.52, 0.36, 0.22], alpha: 1 }); }
    if (this.state !== 2) return;
    for (let n = 0; n < 3; n++) {
      this.speed.y -= (PULL * dt) / 3; p.addScaledVector(this.speed, dt / 3);
      if (p.y < Math.max(terrainHeight(p.x, p.z), waves.sample(p.x, p.z).y) + 0.7 || meets(p, CLOD)) { this.state = 0; c.visible = false; this.onFall(p.clone(), v2.copy(this.speed).setY(0).normalize().clone()); return; }
    }
  }
}
const PULL = 21, CLOD = 1.85, UP = new Vector3(0, 1, 0), AHEAD = new Vector3(0, 0, 1), ONE = new Vector3(1, 1, 1), none = new Matrix4().makeScale(0, 0, 0), m = new Matrix4(), v = new Vector3(), v2 = new Vector3(), q0 = new Quaternion(), q1 = new Quaternion();
