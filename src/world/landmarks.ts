import {
  AdditiveBlending, BoxGeometry, BufferAttribute, BufferGeometry, CapsuleGeometry, Color, ConeGeometry, CylinderGeometry, DoubleSide, Group, IcosahedronGeometry, InstancedMesh, LatheGeometry,
  Matrix4, Mesh, MeshLambertMaterial, Quaternion, Scene, ShaderMaterial, SphereGeometry, TorusGeometry, Vector2, Vector3, type Texture,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { tube, type Section } from '../creature/shapes';
import { RAPIER, groups, type Actor, type Physics } from '../physics';
import type { Player } from '../player';
import { Crystal } from './crystal';
import { BRIDGE, COVE, FALL, HEAD, HEART, HOLLOW, LEDGE, RING, STORM_BEACON, SUMMIT, TIDE_BEACON, terrainHeight } from './layout';
import type { Particles } from './particles';
import { SKY_GLSL, env } from './sky';
import { paint } from './terrain';

export const part = (g: BufferGeometry, hex: number, low = hex) => {
  if (!g.attributes.normal) g.computeVertexNormals();
  const c = g.index ? g.toNonIndexed() : g;
  c.computeBoundingBox();
  const { min, max } = c.boundingBox!, a = new Color(low), b = new Color(hex);
  if (!c.attributes.uv) c.setAttribute('uv', new BufferAttribute(new Float32Array(c.attributes.position!.count * 2), 2));
  return paint(c, (_x, y) => a.clone().lerp(b, (y - min.y) / (max.y - min.y || 1)));
};
export const merge = (parts: BufferGeometry[]) => mergeGeometries(parts.map((p) => { for (const n of Object.keys(p.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(n)) p.deleteAttribute(n); return p; }))!;
const STONE = 0xb9b09a, DARK = 0x6f6a60, NAVY = 0x33497c, WOOD = 0x9a7046, PLANK = 0xb88a58, GOLD = 0xd8b24a, WHITE = 0xe9f3ee, BONE = 0xe4d9c0;

/** Posts with a lamp, beside the ways. */
const LAMPS: [number, number][] = [[1.9, 57], [-7.5, 33.6], [6.9, 31.5], [-23, 23.4], [-20, 45.5], [-9.8, 8.4], [10.6, -5.2], [39, 27.6], [47.4, 23.6], [47.4, -6.4], [53.3, -23.4], [46.6, -46.4], [-47.6, -18.2], [-36, -58.2], [41.2, 39.4]];
/** x, z, height of the cap. They throw whoever lands on them. */
export const MUSHROOMS: [number, number, number][] = [[20.5, -57, 1.1], [33.5, -65.5, 1.5], [25, -67.5, 0.8], [13, -15.5, 1.2], [-52.5, -29, 1.3], [-20, 12, 1]];

/** Everything built or grown that gives a place its face. */
export class Landmarks {
  heart = new Crystal(0x4ff5e6, 1.15, 2.3);
  heartAt: Vector3;
  rods: { ring: Vector3; storm: Vector3 };
  turbineAt: Vector3;
  lampAt: Vector3;
  buoy: Actor;
  /** 0 cold, 1 alight. */
  lit = { lamp: 0, ring: 0, turbine: 0, tide: 0 };
  onBounce: ((at: Vector3) => void)[] = [];
  private gems: Record<'ring' | 'storm' | 'turbine' | 'tide', Crystal>;
  private rotor: Mesh;
  private spin = 0;
  private float = new Group();
  private sweep: Mesh<BufferGeometry, ShaderMaterial>;
  private lampGlass: MeshLambertMaterial;
  private caps: { mesh: Mesh; at: Vector3; squash: number; speed: number }[] = [];
  private mist = 0;
  private lampLight = new MeshLambertMaterial({ color: 0x333333, emissive: 0xffb45a, emissiveIntensity: 1.3 });

  constructor(scene: Scene, private physics: Physics, private particles: Particles, grain: Texture) {
    const stone = new MeshLambertMaterial({ vertexColors: true, map: grain });
    const place = (g: BufferGeometry, x: number, y: number, z: number, yaw = 0) => { const m = new Mesh(g, stone); m.position.set(x, y, z); m.rotation.y = yaw; m.castShadow = m.receiveShadow = true; scene.add(m); return m; };

    // Heartstone
    const hy = terrainHeight(HEART.x, HEART.z);
    place(merge([
      part(new CylinderGeometry(3.4, 3.7, 0.35, 10).translate(0, 0.1, 0), DARK), part(new CylinderGeometry(2.5, 2.8, 0.35, 10).translate(0, 0.42, 0), STONE),
      ...[0, 1, 2, 3].map((i) => part(new BoxGeometry(0.42, 1.7, 0.42).rotateX(0.22).translate(0, 1.2, 1.95).rotateY((i * Math.PI) / 2 + 0.78), NAVY)),
    ]), HEART.x, hy, HEART.z);
    physics.fixed(RAPIER.ColliderDesc.cylinder(0.17, 3.5).setTranslation(HEART.x, hy + 0.1, HEART.z));
    physics.fixed(RAPIER.ColliderDesc.cylinder(0.17, 2.6).setTranslation(HEART.x, hy + 0.42, HEART.z));
    physics.fixed(RAPIER.ColliderDesc.cylinder(0.9, 0.7).setTranslation(HEART.x, hy + 1.5, HEART.z));
    this.heart.group.position.set(HEART.x, hy, HEART.z);
    this.heartAt = new Vector3(HEART.x, hy + 2.3, HEART.z);

    // Lightning rods: one in the sealed cell at Stormwatch, one in the Old Ring
    const rod = (p: { x: number; z: number }) => {
      const y = terrainHeight(p.x, p.z);
      place(merge([part(new CylinderGeometry(1.1, 1.3, 0.4, 8), DARK), part(new CylinderGeometry(0.32, 0.62, 2.2, 8).translate(0, 1.2, 0), NAVY), part(new TorusGeometry(0.5, 0.08, 6, 14).rotateX(Math.PI / 2).translate(0, 2.1, 0), GOLD)]), p.x, y, p.z);
      physics.fixed(RAPIER.ColliderDesc.cylinder(1.2, 0.6).setTranslation(p.x, y + 1.2, p.z));
      return new Vector3(p.x, y + 3.1, p.z);
    };
    this.rods = { storm: rod(STORM_BEACON), ring: rod(RING) };

    // The turbine on the summit
    const wy = terrainHeight(SUMMIT.x, SUMMIT.z), wz = SUMMIT.z - 2;
    place(merge([part(new CylinderGeometry(1.2, 1.4, 0.4, 8), DARK), part(new CylinderGeometry(0.28, 0.6, 6, 8).translate(0, 3, 0), STONE), part(new BoxGeometry(0.7, 0.6, 1.3).translate(0, 6.1, 0.2), NAVY)]), SUMMIT.x, wy, wz);
    physics.fixed(RAPIER.ColliderDesc.cylinder(3, 0.5).setTranslation(SUMMIT.x, wy + 3, wz));
    const blades = [0, 1, 2, 3].map((i) => merge([part(new BoxGeometry(0.12, 2.7, 0.08).translate(0, 1.5, 0), DARK), part(new BoxGeometry(0.72, 2.1, 0.05).rotateY(0.35).translate(0.3, 1.8, 0), WHITE)]).rotateZ((i * Math.PI) / 2));
    this.rotor = place(merge([...blades, part(new CylinderGeometry(0.22, 0.22, 0.4, 10).rotateX(Math.PI / 2), GOLD)]), SUMMIT.x, wy + 6.1, wz + 1);
    this.turbineAt = new Vector3(SUMMIT.x, wy + 5.5, wz);

    // The old lighthouse
    const ly = terrainHeight(HEAD.x, HEAD.z), lx = HEAD.x + 2, lz = HEAD.z - 1;
    place(merge([
      part(new CylinderGeometry(2.5, 2.9, 0.7, 12).translate(0, 0.2, 0), DARK), part(new CylinderGeometry(1.35, 2.05, 7.4, 12, 4).translate(0, 4, 0), WHITE, STONE),
      ...[2.2, 4.6].map((y) => part(new CylinderGeometry(1.97 - y * 0.095, 2.06 - y * 0.095, 0.95, 12, 1, true).scale(1.02, 1, 1.02).translate(0, y, 0), 0x3f78b8)),
      part(new CylinderGeometry(2.05, 1.7, 0.35, 12).translate(0, 7.8, 0), DARK), part(new ConeGeometry(1.5, 1.3, 12).translate(0, 10.35, 0), NAVY), part(new SphereGeometry(0.2, 8, 6).translate(0, 11.1, 0), GOLD),
      ...[0, 1, 2, 3, 4, 5].map((i) => part(new CylinderGeometry(0.05, 0.05, 1.8, 5).translate(1.12, 8.85, 0).rotateY((i * Math.PI) / 3), DARK)),
      part(new TorusGeometry(1.95, 0.05, 5, 20).rotateX(Math.PI / 2).translate(0, 8.5, 0), GOLD), part(new BoxGeometry(0.9, 1.7, 0.3).translate(0, 1.3, 1.93), WOOD),
    ]), lx, ly, lz);
    physics.fixed(RAPIER.ColliderDesc.cylinder(3.9, 1.8).setTranslation(lx, ly + 4, lz));
    physics.fixed(RAPIER.ColliderDesc.cylinder(0.17, 2).setTranslation(lx, ly + 7.8, lz));
    physics.fixed(RAPIER.ColliderDesc.cone(0.65, 1.5).setTranslation(lx, ly + 10.35, lz));
    this.lampAt = new Vector3(lx, ly + 8.85, lz);
    this.lampGlass = new MeshLambertMaterial({ color: 0x9fb4c0, emissive: 0xffd27a, emissiveIntensity: 0.05 });
    const glass = new Mesh(new SphereGeometry(0.72, 14, 10).scale(1, 1.15, 1), this.lampGlass); glass.position.copy(this.lampAt); scene.add(glass);
    this.sweep = new Mesh(new CylinderGeometry(7, 0.4, 70, 20, 1, true).rotateZ(-Math.PI / 2).translate(35, 0, 0), new ShaderMaterial({
      transparent: true, depthWrite: false, side: DoubleSide, blending: AdditiveBlending, uniforms: { uPower: { value: 0 } },
      vertexShader: 'varying float vX; varying float vEdge; void main() { vX = position.x / 70.0; vec4 mv = modelViewMatrix * vec4(position, 1.0); vEdge = abs(dot(normalize(normalMatrix * normal), normalize(-mv.xyz))); gl_Position = projectionMatrix * mv; }',
      fragmentShader: 'varying float vX; varying float vEdge; uniform float uPower; void main() { gl_FragColor = vec4(vec3(1.0, 0.86, 0.55) * uPower * pow(max(1.0 - vX, 0.0), 1.7) * vEdge * vEdge * 0.5, 1.0); }',
    }));
    this.sweep.position.copy(this.lampAt); this.sweep.renderOrder = 5; this.sweep.visible = false; scene.add(this.sweep);

    this.bridge(place);
    this.bones(place);
    this.boat(place);
    this.fall(scene);

    // Lamps along the ways
    const post = merge([part(new CylinderGeometry(0.07, 0.1, 1.9, 6).translate(0, 0.9, 0), WOOD, 0x5d4128), part(new BoxGeometry(0.5, 0.07, 0.07).translate(0.2, 1.85, 0), WOOD), part(new ConeGeometry(0.17, 0.14, 6).translate(0.38, 1.77, 0), DARK)]);
    const posts = new InstancedMesh(post, stone, LAMPS.length), glow = new InstancedMesh(new IcosahedronGeometry(0.12, 1).translate(0.38, 1.6, 0), this.lampLight, LAMPS.length);
    LAMPS.forEach(([x, z], i) => { m.compose(v.set(x, terrainHeight(x, z), z), q.setFromAxisAngle(UP, i * 2.1), ONE); posts.setMatrixAt(i, m); glow.setMatrixAt(i, m); physics.fixed(RAPIER.ColliderDesc.cylinder(0.95, 0.1).setTranslation(x, terrainHeight(x, z) + 0.95, z)); });
    posts.castShadow = true; posts.computeBoundingSphere(); glow.computeBoundingSphere(); scene.add(posts, glow);

    // Springy mushrooms
    const cap = merge([
      part(new LatheGeometry([[0, 0.5], [0.5, 0.46], [0.95, 0.24], [1.12, -0.02], [1.0, -0.12], [0.5, -0.05], [0.2, -0.04]].map(([x, y]) => new Vector2(x, y)), 18), 0xff9d6b, 0xc24a6a),
      ...[[0.45, 0, 0.47], [-0.3, 0.5, 0.42], [-0.35, -0.45, 0.43], [0.6, -0.55, 0.3], [0.5, 0.65, 0.27], [-0.85, 0.05, 0.28]].map(([x, z, y]) => part(new SphereGeometry(0.13, 8, 6).scale(1, 0.5, 1).translate(x!, y!, z!), 0xfff0d0)),
    ]);
    for (const [x, z, h] of MUSHROOMS) {
      const y = terrainHeight(x, z);
      place(part(new CylinderGeometry(0.2, 0.34, h + 0.3, 9).translate(0, h / 2, 0), 0xf3e6cc, 0xcbb592), x, y, z);
      physics.fixed(RAPIER.ColliderDesc.cylinder(h / 2, 0.3).setTranslation(x, y + h / 2, z));
      this.caps.push({ mesh: place(cap, x, y + h, z, x), at: new Vector3(x, y + h + 0.45, z), squash: 0, speed: 0 });
    }

    // Tide: a moored float
    const body = physics.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(TIDE_BEACON.x, 0.5, TIDE_BEACON.z).setCanSleep(false).setLinearDamping(0.2));
    physics.world.createCollider(RAPIER.ColliderDesc.cylinder(0.35, 1.5).setDensity(0.8).setFriction(0.9).setCollisionGroups(groups('prop')), body);
    this.buoy = physics.addActor(body, { floats: [[-1.1, 0, 0], [1.1, 0, 0], [0, 0, -1.1], [0, 0, 1.1]].map((f) => new Vector3(...(f as [number, number, number]))), buoyancy: 2.2, draft: 0.9 });
    const raft = new Mesh(merge([part(new CylinderGeometry(1.5, 1.3, 0.6, 10), NAVY), part(new TorusGeometry(1.42, 0.17, 6, 18).rotateX(Math.PI / 2).translate(0, 0.1, 0), 0xf2ead8), part(new CylinderGeometry(0.16, 0.4, 1.5, 8).translate(0, 0.9, 0), STONE)]), stone);
    raft.castShadow = raft.receiveShadow = true;
    this.float.add(raft); scene.add(this.float);
    physics.onStep.push((dt) => {
      const t = body.translation(), l = body.linvel(), k = body.mass() * dt;
      body.applyImpulse({ x: ((TIDE_BEACON.x - t.x) * 3.5 - l.x * 1.5) * k, y: 0, z: ((TIDE_BEACON.z - t.z) * 3.5 - l.z * 1.5) * k }, true);
    });

    this.gems = { ring: new Crystal(0xffd95a, 0.62, 3.1), storm: new Crystal(0xb48cff, 0.62, 3.1), turbine: new Crystal(0x9dffc0, 0.62, 7.6), tide: new Crystal(0x9fe8ff, 0.62, 2.35) };
    this.gems.ring.group.position.set(RING.x, this.rods.ring.y - 3.1, RING.z);
    this.gems.storm.group.position.set(STORM_BEACON.x, this.rods.storm.y - 3.1, STORM_BEACON.z);
    this.gems.turbine.group.position.set(SUMMIT.x, wy, wz);
    this.float.add(this.gems.tide.group);
    scene.add(this.heart.group, this.gems.ring.group, this.gems.storm.group, this.gems.turbine.group);
  }

  /** Planks in a shallow arch, with posts and sagging ropes. */
  private bridge(place: (g: BufferGeometry, x: number, y: number, z: number) => Mesh) {
    const { x, z0, z1, y } = BRIDGE, n = 26, parts: BufferGeometry[] = [], rise = (t: number) => y + 0.05 + 1.3 * Math.sin(Math.PI * t), at = (t: number) => z0 - 1.4 + (z1 - z0 + 2.8) * t;
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n, slope = Math.atan2(rise(t - 0.01) - rise(t + 0.01), at(t + 0.01) - at(t - 0.01)), wide = 2.9 + Math.sin(i * 7.3) * 0.16;
      parts.push(part(new BoxGeometry(wide, 0.16, 0.9).rotateX(slope).rotateY(Math.sin(i * 3.1) * 0.03).translate(Math.sin(i * 5.7) * 0.06, rise(t), at(t)), i % 3 ? PLANK : WOOD));
      this.physics.fixed(RAPIER.ColliderDesc.cuboid(1.45, 0.08, 0.58).setTranslation(x, rise(t), at(t)).setRotation(q.setFromAxisAngle(v.set(1, 0, 0), slope)));
    }
    const stops = [0.03, 0.27, 0.5, 0.73, 0.97];
    for (const s of [-1.42, 1.42]) {
      for (const t of stops) parts.push(part(new CylinderGeometry(0.08, 0.1, 1.5, 6).translate(s, rise(t) + 0.55, at(t)), WOOD, 0x5d4128));
      for (const t of [stops[1]!, stops[3]!]) parts.push(part(new CylinderGeometry(0.15, 0.2, rise(t) + 3.4, 7).translate(s * 0.85, (rise(t) - 3.4) / 2, at(t)), 0x7c5a38, 0x4a3826));
      for (let i = 1; i < stops.length; i++) parts.push(part(tube(Array.from({ length: 7 }, (_, k): Section => { const f = k / 6, t = stops[i - 1]! + (stops[i]! - stops[i - 1]!) * f; return [[s, rise(t) + 1.2 - Math.sin(f * Math.PI) * 0.28, at(t)], 0.035, 0.035]; }), 5), 0xd8c49a));
    }
    place(merge(parts), x, 0, 0);
  }

  /** What is left of whatever burned the hollow. */
  private bones(place: (g: BufferGeometry, x: number, y: number, z: number, yaw?: number) => Mesh) {
    const parts: BufferGeometry[] = [];
    for (let i = 0; i < 6; i++) for (const s of [-1, 1]) {
      if (i === 4 && s > 0) continue;
      const size = 1 - Math.abs(i - 2.2) * 0.12, z = (i - 2.5) * 2.5, broken = (i + (s > 0 ? 2 : 0)) % 4 === 3 ? 0.62 : 1;
      parts.push(part(tube(Array.from({ length: 9 }, (_, k): Section => { const f = (k / 8) * broken, a = f * 2.25; return [[s * (5.2 * size * Math.cos(a * 0.9) + 0.9), 6.1 * size * Math.sin(a * 0.86) - 0.6, z + f * 1.1], 0.34 * (1 - f * 0.72) * size, 0.27 * (1 - f * 0.72) * size]; }), 7), BONE, 0x8d806c));
      for (let k = 0; k < 3; k++) { const a = (k / 8) * 2.25; this.physics.fixed(RAPIER.ColliderDesc.ball(0.4).setTranslation(HOLLOW.x + s * (5.2 * size * Math.cos(a * 0.9) + 0.9), terrainHeight(HOLLOW.x, HOLLOW.z) + 6.1 * size * Math.sin(a * 0.86) - 0.4, HOLLOW.z + z)); }
    }
    place(merge(parts), HOLLOW.x, terrainHeight(HOLLOW.x, HOLLOW.z), HOLLOW.z);
  }

  private boat(place: (g: BufferGeometry, x: number, y: number, z: number, yaw?: number) => Mesh) {
    const x = COVE.x + 1.5, z = COVE.z - 3, hull: number[] = [], S = 12;
    const at = (t: number, a: number) => { const w = 0.95 * Math.sin(Math.PI * Math.min(0.97, 0.12 + t * 0.88)) ** 0.6, c = Math.cos(a), s = Math.sin(a); return [c * w, 0.95 - s * (0.85 + 0.1 * t) + (t - 0.4) ** 2 * 1.1, (t - 0.5) * 4.8]; };
    for (let i = 0; i < S; i++) for (let j = 0; j < 8; j++) { const p = [at(i / S, (j / 8) * Math.PI), at((i + 1) / S, (j / 8) * Math.PI), at(i / S, ((j + 1) / 8) * Math.PI), at((i + 1) / S, ((j + 1) / 8) * Math.PI)]; hull.push(...p[0]!, ...p[2]!, ...p[1]!, ...p[1]!, ...p[2]!, ...p[3]!); hull.push(...p[0]!, ...p[1]!, ...p[2]!, ...p[1]!, ...p[3]!, ...p[2]!); }
    const g = new BufferGeometry(); g.setAttribute('position', new BufferAttribute(new Float32Array(hull), 3)); g.computeVertexNormals();
    const boat = place(merge([part(g, 0xa86f45, 0x5f4630), ...[-0.9, 0.5].map((d) => part(new BoxGeometry(1.5, 0.08, 0.34).translate(0, 0.72, d), PLANK)), part(new CapsuleGeometry(0.05, 2.3, 3, 6).rotateX(1.35).translate(0.35, 0.95, 0.3), WOOD)]), x, terrainHeight(x, z) - 0.12, z, 0.9);
    boat.rotation.z = 0.24;
    this.physics.fixed(RAPIER.ColliderDesc.cuboid(0.75, 0.45, 2).setTranslation(x, terrainHeight(x, z) + 0.4, z).setRotation(q.setFromAxisAngle(UP, 0.9)));
  }

  /** The waterfall: a spring on the ledge that runs to the edge, leaps, and breaks up as it drops. */
  private fall(scene: Scene) {
    const U = 44, W = 14, pos: number[] = [], data: number[] = [], idx: number[] = [], top = LEDGE.y + 0.12, side = { x: -FALL.z, z: FALL.x };
    for (let i = 0; i <= U; i++) for (let j = 0; j <= W; j++) {
      const u = i / U, w = (j / W) * 2 - 1;
      let along: number, y: number;
      if (u < 0.25) { along = -2 + (u / 0.25) * 9; y = top; } else { const t = ((u - 0.25) / 0.75) * 1.28; along = 7 + 5.2 * t; y = top - 9.4 * t * t; }
      const spread = (u < 0.25 ? 0.5 + 1.5 * (u / 0.25) ** 0.7 : 2 + (u - 0.25) * 1.5) * w, bow = (1 - w * w) * 0.35 * Math.min(1, u * 3);
      pos.push(LEDGE.x + FALL.x * (along + bow) + side.x * spread, y - (u < 0.25 ? 0.07 * w * w : 0), LEDGE.z + FALL.z * (along + bow) + side.z * spread);
      data.push(u, w);
      if (i < U && j < W) { const a = pos.length / 3 - 1; idx.push(a, a + 1, a + W + 1, a + 1, a + W + 2, a + W + 1); }
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3)); g.setAttribute('uv', new BufferAttribute(new Float32Array(data), 2)); g.setIndex(idx); g.computeVertexNormals();
    const sheet = new Mesh(g, new ShaderMaterial({
      transparent: true, side: DoubleSide, uniforms: env,
      vertexShader: `varying vec2 vUv; varying vec3 vW; varying vec3 vN; uniform float uTime;
        void main() { vUv = uv; float drop = smoothstep(0.25, 1.0, uv.x); vec3 p = position + normal * (sin(uv.x * 30.0 - uTime * 9.0 + uv.y * 4.0) * 0.07 + sin(uv.y * 9.0 + uTime * 3.0) * 0.09) * drop; vW = p; vN = normal; gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0); }`,
      fragmentShader: `precision highp float; varying vec2 vUv; varying vec3 vW; varying vec3 vN; uniform float uTime; uniform sampler2D uNoise; ${SKY_GLSL}
        void main() {
          float fallen = smoothstep(0.25, 1.0, vUv.x), run = vUv.x < 0.25 ? vUv.x * 2.2 - uTime * 0.32 : pow(max((vUv.x - 0.25) / 0.75, 0.0), 0.7) * 2.0 - uTime * 0.85;
          float a = texture2D(uNoise, vec2(vUv.y * 0.42, run * 0.42)).a, b = texture2D(uNoise, vec2(vUv.y * 1.3 + 0.3, run * 0.9)).a, strands = a * 0.6 + b * 0.4;
          vec3 V = normalize(cameraPosition - vW), N = normalize(vN); if (dot(N, V) < 0.0) N = -N;
          float foam = clamp(smoothstep(0.50 - 0.20 * fallen, 0.66, strands) + fallen * 0.25 + smoothstep(0.72, 1.0, abs(vUv.y)) * 0.5, 0.0, 1.0);
          vec3 c = mix(vec3(0.05, 0.42, 0.50), skyColor(reflect(-V, N)), 0.25 + 0.45 * pow(max(1.0 - max(dot(N, V), 0.0), 0.0), 3.0));
          c = mix(c * (1.0 - 0.5 * uNight), vec3(0.90, 0.98, 1.0) * (1.0 - uStorm * 0.35) * mix(vec3(1.0), vec3(0.26, 0.36, 0.54), uNight), foam) + uFlash * 0.25;
          // It tears into strands towards the bottom and the edges.
          float body = smoothstep(0.0, 0.05, vUv.x) * smoothstep(1.0, 0.82 - 0.25 * (1.0 - strands), abs(vUv.y)) * mix(1.0, smoothstep(0.34, 0.56, strands + 0.13), fallen * 0.9) * smoothstep(1.0, 0.93, vUv.x);
          gl_FragColor = vec4(c, body * mix(0.72, 0.9, foam));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    sheet.renderOrder = 2;
    scene.add(sheet);
  }

  gust(power = 7) { this.spin = Math.min(16, this.spin + power); }
  get spinning() { return this.spin; }
  reset() { this.physics.teleport(this.buoy, new Vector3(TIDE_BEACON.x, 0.5, TIDE_BEACON.z)); }

  update(dt: number, time: number, player: Player, woken: boolean) {
    this.float.position.copy(this.buoy.position); this.float.quaternion.copy(this.buoy.rotation);
    this.lampLight.emissiveIntensity = 1.3 + 4 * env.uNight.value;
    this.heart.update(dt, time, woken ? 0.8 : 0.35, woken ? 0.22 : 0);
    this.gems.ring.update(dt, time, this.lit.ring, this.lit.ring * 0.5); this.gems.turbine.update(dt, time, this.lit.turbine, this.lit.turbine * 0.5); this.gems.tide.update(dt, time, this.lit.tide, this.lit.tide * 0.5); this.gems.storm.update(dt, time, 0.6);
    this.spin = Math.max(this.lit.turbine ? 4 : 0.35, this.spin * Math.exp(-0.25 * dt));
    this.rotor.rotation.z -= this.spin * dt;
    const u = this.sweep.material.uniforms.uPower!; u.value += (this.lit.lamp - (u.value as number)) * Math.min(1, dt * 1.5);
    this.sweep.visible = (u.value as number) > 0.01; this.sweep.rotation.y = time * 0.55; this.lampGlass.emissiveIntensity = 0.05 + 2.4 * (u.value as number);

    for (const c of this.caps) {
      c.speed += (-c.squash * 260 - c.speed * 9) * dt; c.squash += c.speed * dt;
      c.mesh.scale.set(1 + c.squash * 0.35, 1 - c.squash * 0.75, 1 + c.squash * 0.35);
      const p = player.position, dx = p.x - c.at.x, dz = p.z - c.at.z, foot = p.y - 0.92 - c.at.y;
      if (dx * dx + dz * dz < 1.5 && foot < 0.25 && foot > -0.7 && player.velocity.y < 1) { player.velocity.y = 0; player.launch(16.5); c.speed = 9; for (const f of this.onBounce) f(c.at); }
    }
    // Spray where the fall meets the pool
    if (player.position.distanceTo(v.set(LEDGE.x + FALL.x * 13.5, 1, LEDGE.z + FALL.z * 13.5)) > 70) return;
    for (this.mist += dt * 34; this.mist > 1; this.mist--) {
      const w = (Math.random() * 2 - 1) * 3, r = Math.random();
      v.set(LEDGE.x + FALL.x * 13.5 - FALL.z * w, 0.3, LEDGE.z + FALL.z * 13.5 + FALL.x * w);
      if (r < 0.5) this.particles.emit({ at: v, count: 1, spread: 0.4, velocity: v2.set(FALL.x, 1.6, FALL.z), scatter: 0.8, life: 2.2, size: 1.3, grow: 1.5, look: 'mist', color: [0.93, 0.99, 1], alpha: 0.32 });
      else this.particles.emit({ at: v, count: 1, spread: 0.4, velocity: v2.set(FALL.x * 2, 4, FALL.z * 2), scatter: 1.8, gravity: 11, life: 0.8, size: 0.13, look: 'drop', color: [0.82, 0.97, 1], alpha: 0.95 });
    }
  }
}
const UP = new Vector3(0, 1, 0), ONE = new Vector3(1, 1, 1), v = new Vector3(), v2 = new Vector3(), m = new Matrix4(), q = new Quaternion();
