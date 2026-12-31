import { Color, IcosahedronGeometry, InstancedMesh, Matrix4, MeshPhongMaterial, Scene, Vector3 } from 'three';
import { fbm, smoothstep } from '../core/math';
import { RAPIER, groups, type Actor, type Physics } from '../physics';

const COUNT = 18, LIFE = 11;
interface Chunk { actor: Actor | null; age: number; size: number; stretch: Vector3 }

/** Loose lumps of ice and earth that the powers break off and throw. Oldest ones are reused. */
export class Chunks {
  private list: Chunk[] = Array.from({ length: COUNT }, () => ({ actor: null, age: 0, size: 1, stretch: new Vector3() }));
  private mesh: InstancedMesh;

  constructor(scene: Scene, private physics: Physics) {
    const g = new IcosahedronGeometry(1, 1), p = g.attributes.position!;
    for (let i = 0; i < p.count; i++) p.setXYZ(i, ...([p.getX(i), p.getY(i), p.getZ(i)].map((c) => c * (0.72 + 0.6 * fbm(p.getX(i) * 1.1 + 5, p.getY(i) * 1.1 + p.getZ(i) * 1.6 + 5, 2))) as [number, number, number]));
    g.computeVertexNormals();
    this.mesh = new InstancedMesh(g, new MeshPhongMaterial({ shininess: 90, specular: 0x8fb4c0, flatShading: true }), COUNT);
    this.mesh.castShadow = true; this.mesh.frustumCulled = false;
    for (let i = 0; i < COUNT; i++) { this.mesh.setMatrixAt(i, zero); this.mesh.setColorAt(i, ICE); }
    scene.add(this.mesh);
  }

  toss(kind: 'ice' | 'earth', at: Vector3, velocity: Vector3, size: number) {
    const i = this.list.reduce((best, c, n) => (score(c) > score(this.list[best]!) ? n : best), 0), c = this.list[i]!;
    if (c.actor) this.physics.removeActor(c.actor);
    c.age = 0; c.size = size; c.stretch.set(0.8 + Math.random() * 0.6, 0.5 + Math.random() * 0.5, 0.8 + Math.random() * 0.5);
    const body = this.physics.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(at.x, at.y, at.z).setLinvel(velocity.x, velocity.y, velocity.z)
      .setAngvel({ x: (Math.random() - 0.5) * 9, y: (Math.random() - 0.5) * 9, z: (Math.random() - 0.5) * 9 }).setAngularDamping(0.4));
    this.physics.world.createCollider(RAPIER.ColliderDesc.ball(size * 0.72).setDensity(kind === 'ice' ? 0.5 : 1).setFriction(kind === 'ice' ? 0.1 : 0.8).setCollisionGroups(groups('debris')), body);
    c.actor = this.physics.addActor(body, kind === 'ice' ? { floats: [new Vector3(0.3 * size, 0, 0), new Vector3(-0.3 * size, 0, 0)], buoyancy: 1.8, draft: size * 1.3 } : {});
    this.mesh.setColorAt(i, kind === 'ice' ? ICE : EARTH);
    this.mesh.instanceColor!.needsUpdate = true;
  }

  reset() { this.list.forEach((c, i) => this.drop(c, i)); this.mesh.instanceMatrix.needsUpdate = true; }
  private drop(c: Chunk, i: number) { if (c.actor) this.physics.removeActor(c.actor); c.actor = null; this.mesh.setMatrixAt(i, zero); }

  update(dt: number) {
    this.list.forEach((c, i) => {
      if (!c.actor) return;
      c.age += dt;
      if (c.age > LIFE || c.actor.curP.y < -12) { this.drop(c, i); return; }
      this.mesh.setMatrixAt(i, m.compose(c.actor.position, c.actor.rotation, scale.copy(c.stretch).multiplyScalar(c.size * (1 - smoothstep(LIFE - 3, LIFE, c.age)))));
    });
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
const score = (c: Chunk) => (c.actor ? c.age : 99);
const ICE = new Color(0.72, 1.25, 1.5), EARTH = new Color(0.36, 0.27, 0.17), zero = new Matrix4().makeScale(0, 0, 0), m = new Matrix4(), scale = new Vector3();
