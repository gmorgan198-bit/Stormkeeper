import { Color, IcosahedronGeometry, InstancedMesh, Matrix4, MeshLambertMaterial, MeshPhongMaterial, Scene, Vector3 } from 'three';
import { fbm, smoothstep } from '../core/math';
import { RAPIER, groups, type Actor, type Physics } from '../physics';

const COUNT = 18, LIFE = 11;
interface Chunk { actor: Actor | null; ice: boolean; hot: boolean; age: number; size: number; stretch: Vector3 }

/** Loose lumps of ice and earth that the powers break off and throw. Oldest ones are reused. */
export class Chunks {
  private list: Chunk[] = Array.from({ length: COUNT }, () => ({ actor: null, ice: true, hot: false, age: 0, size: 1, stretch: new Vector3() }));
  private ice: InstancedMesh;
  private earth: InstancedMesh;

  constructor(scene: Scene, private physics: Physics) {
    const g = new IcosahedronGeometry(1, 1), p = g.attributes.position!;
    for (let i = 0; i < p.count; i++) p.setXYZ(i, ...([p.getX(i), p.getY(i), p.getZ(i)].map((c) => c * (0.72 + 0.6 * fbm(p.getX(i) * 1.1 + 5, p.getY(i) * 1.1 + p.getZ(i) * 1.6 + 5, 2))) as [number, number, number]));
    g.computeVertexNormals();
    const clod = g.clone(), c = clod.attributes.position!;
    for (let i = 0; i < c.count; i++) { const k = 0.66 + 0.8 * fbm(c.getX(i) * 2.3 + c.getY(i) * 1.7 + 9, c.getZ(i) * 2.3 - c.getY(i) + 9, 2); c.setXYZ(i, c.getX(i) * k, c.getY(i) * k, c.getZ(i) * k); }
    const make = (shape: typeof g, m: MeshLambertMaterial | MeshPhongMaterial, color: Color) => {
      const mesh = new InstancedMesh(shape, m, COUNT);
      mesh.castShadow = true; mesh.frustumCulled = false; mesh.visible = false;
      for (let i = 0; i < COUNT; i++) { mesh.setMatrixAt(i, zero); mesh.setColorAt(i, color); }
      scene.add(mesh);
      return mesh;
    };
    this.ice = make(g, new MeshPhongMaterial({ shininess: 90, specular: 0x8fb4c0, flatShading: true }), ICE);
    this.earth = make(clod, new MeshLambertMaterial({ flatShading: true }), EARTH);
  }

  toss(kind: 'ice' | 'earth' | 'magma', at: Vector3, velocity: Vector3, size: number) {
    const i = this.list.reduce((best, c, n) => (score(c) > score(this.list[best]!) ? n : best), 0), c = this.list[i]!;
    if (c.actor) this.physics.removeActor(c.actor);
    c.age = 0; c.size = size; c.hot = kind === 'magma'; c.stretch.set(0.8 + Math.random() * 0.6, 0.5 + Math.random() * 0.5, 0.8 + Math.random() * 0.5);
    const body = this.physics.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(at.x, at.y, at.z).setLinvel(velocity.x, velocity.y, velocity.z)
      .setAngvel({ x: (Math.random() - 0.5) * 9, y: (Math.random() - 0.5) * 9, z: (Math.random() - 0.5) * 9 }).setAngularDamping(0.4));
    this.physics.world.createCollider(RAPIER.ColliderDesc.ball(size * 0.72).setDensity(kind === 'ice' ? 0.5 : 1).setFriction(kind === 'ice' ? 0.1 : 0.8).setCollisionGroups(groups('debris')), body);
    c.actor = this.physics.addActor(body, kind === 'ice' ? { floats: [new Vector3(0.3 * size, 0, 0), new Vector3(-0.3 * size, 0, 0)], buoyancy: 1.8, draft: size * 1.3 } : {});
    c.ice = kind === 'ice'; this.ice.setMatrixAt(i, zero); this.earth.setMatrixAt(i, zero);
    this.earth.setColorAt(i, kind === 'magma' ? MAGMA : EARTH); this.earth.instanceColor!.needsUpdate = true;
  }

  /** Where the glowing ones are, while they still glow. */
  *embers() { for (const c of this.list) if (c.actor && c.hot && c.age < 2.6) yield c.actor.position; }

  /** Takes away the ones within r of here. Returns how many. */
  swallow(at: Vector3, r: number) { let n = 0; this.list.forEach((c, i) => { if (c.actor && c.age > 0.4 && c.actor.position.distanceTo(at) < r) { this.drop(c, i); n++; } }); if (n) this.ice.instanceMatrix.needsUpdate = this.earth.instanceMatrix.needsUpdate = true; return n; }

  reset() { this.list.forEach((c, i) => this.drop(c, i)); this.ice.visible = this.earth.visible = false; }
  private drop(c: Chunk, i: number) { if (c.actor) this.physics.removeActor(c.actor); c.actor = null; this.ice.setMatrixAt(i, zero); this.earth.setMatrixAt(i, zero); }

  update(dt: number) {
    this.list.forEach((c, i) => {
      if (!c.actor) return;
      c.age += dt;
      if (c.age > LIFE || c.actor.curP.y < -12) { this.drop(c, i); return; }
      (c.ice ? this.ice : this.earth).setMatrixAt(i, m.compose(c.actor.position, c.actor.rotation, scale.copy(c.stretch).multiplyScalar(c.size * (1 - smoothstep(LIFE - 3, LIFE, c.age)))));
      if (c.hot) { this.earth.setColorAt(i, glow.copy(MAGMA).lerp(CRUST, smoothstep(1, 4, c.age))); this.earth.instanceColor!.needsUpdate = true; }
    });
    for (const [mesh, ice] of [[this.ice, true], [this.earth, false]] as const) { mesh.visible = this.list.some((c) => c.actor && c.ice === ice); if (mesh.visible) mesh.instanceMatrix.needsUpdate = true; }
  }
}
const score = (c: Chunk) => (c.actor ? c.age : 99);
const ICE = new Color(0.72, 1.25, 1.5), EARTH = new Color(0.36, 0.25, 0.15), MAGMA = new Color(3.2, 0.5, 0.05), CRUST = new Color(0.09, 0.07, 0.07), glow = new Color(), zero = new Matrix4().makeScale(0, 0, 0), m = new Matrix4(), scale = new Vector3();
