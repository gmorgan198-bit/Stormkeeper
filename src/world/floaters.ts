import {
  BoxGeometry, BufferGeometry, Color, ConeGeometry, CylinderGeometry, InstancedMesh, Matrix4, MeshLambertMaterial, Scene, TorusGeometry, Vector3,
  type Texture,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { rng } from '../core/math';
import { RAPIER, groups, type Actor, type Physics } from '../physics';
import { applyBuoyancy } from './buoyancy';
import { ISLES, terrainHeight } from './layout';
import type { Living } from './living';
import type { Sea } from './sea';
import { paint } from './terrain';

const c = (hex: number) => new Color(hex);
const solid = (g: BufferGeometry, hex: number) => paint(g.index ? g.toNonIndexed() : g, () => c(hex));

function crate() {
  const parts = [solid(new BoxGeometry(1, 1, 1), 0xb98a54)];
  for (const s of [-1, 1]) {
    for (const t of [-1, 1]) {
      parts.push(solid(new BoxGeometry(1.08, 0.14, 0.14).translate(0, 0.47 * s, 0.47 * t), 0x7a5531));
      parts.push(solid(new BoxGeometry(0.14, 1.08, 0.14).translate(0.47 * s, 0, 0.47 * t), 0x7a5531));
      parts.push(solid(new BoxGeometry(0.14, 0.14, 1.08).translate(0.47 * s, 0.47 * t, 0), 0x7a5531));
    }
  }
  return mergeGeometries(parts)!;
}
function barrel() {
  const parts = [solid(new CylinderGeometry(0.4, 0.4, 1.1, 12), 0x9c5b3c), solid(new CylinderGeometry(0.46, 0.46, 0.5, 12), 0xa9663f)];
  for (const y of [-0.38, 0.38]) parts.push(solid(new CylinderGeometry(0.45, 0.45, 0.09, 12).translate(0, y, 0), 0x4a5563));
  return mergeGeometries(parts)!;
}
function log() {
  const g = new CylinderGeometry(0.3, 0.36, 3.6, 9).toNonIndexed();
  paint(g, (x, y, z) => (Math.abs(y) > 1.79 && Math.hypot(x, z) < 0.5 ? c(0xd9b07a) : c(0x6d5138)));
  return g.rotateZ(Math.PI / 2);
}
function buoy() {
  return mergeGeometries([
    solid(new CylinderGeometry(0.62, 0.5, 0.5, 14).translate(0, -0.15, 0), 0xe8613c), solid(new TorusGeometry(0.6, 0.12, 6, 14).rotateX(Math.PI / 2), 0xf6efe0),
    solid(new ConeGeometry(0.36, 1.3, 10).translate(0, 0.7, 0), 0xf6efe0), solid(new CylinderGeometry(0.12, 0.12, 0.25, 8).translate(0, 1.4, 0), 0xe8613c),
  ])!;
}

interface Kind { mesh: InstancedMesh; actors: Actor[] }

/** Driftwood, crates, barrels and buoys that ride the waves. */
export class Floaters {
  kinds: Kind[] = [];
  private homes = new Map<Actor, Vector3>();

  constructor(scene: Scene, private physics: Physics, private sea: Sea, living: Living, grain: Texture) {
    const material = new MeshLambertMaterial({ vertexColors: true, map: grain });
    const r = rng(91);
    const spots: Vector3[] = [];
    while (spots.length < 24) {
      const isle = ISLES[spots.length % 5 === 0 ? 1 : spots.length % 5 === 1 ? 2 : 0]!;
      const a = r() * Math.PI * 2, d = isle.r + 5 + r() * 24, x = isle.x + Math.cos(a) * d, z = isle.z + Math.sin(a) * d;
      if (terrainHeight(x, z) < -1.2 && spots.every((p) => Math.hypot(p.x - x, p.z - z) > 4)) spots.push(new Vector3(x, 0.4, z));
    }
    const add = (geometry: BufferGeometry, count: number, shape: () => RAPIER.ColliderDesc, floats: number[][], buoyancy: number, draft: number) => {
      const mesh = new InstancedMesh(geometry, material, count);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      scene.add(mesh);
      const actors = spots.splice(0, count).map((p) => {
        const body = physics.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(p.x, p.y, p.z).setCanSleep(false).setLinearDamping(0.05));
        physics.world.createCollider(shape().setDensity(0.6).setFriction(0.6).setCollisionGroups(groups('prop')), body);
        const actor = physics.addActor(body, { floats: floats.map((f) => new Vector3(...f)), buoyancy, draft });
        this.homes.set(actor, p.clone());
        return actor;
      });
      this.kinds.push({ mesh, actors });
    };
    const square = (s: number, y: number) => [[-s, y, -s], [s, y, -s], [-s, y, s], [s, y, s]];
    add(crate(), 8, () => RAPIER.ColliderDesc.cuboid(0.52, 0.52, 0.52), square(0.4, 0), 1.9, 1.1);
    add(barrel(), 7, () => RAPIER.ColliderDesc.cylinder(0.55, 0.45), [[0, -0.45, 0], [0, 0.45, 0], [0.3, 0, 0], [-0.3, 0, 0]], 2.2, 0.9);
    add(log(), 5, () => RAPIER.ColliderDesc.capsule(1.45, 0.34).setRotation({ x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 }), [[-1.5, 0, 0], [-0.5, 0, 0], [0.5, 0, 0], [1.5, 0, 0]], 1.7, 0.7);
    add(buoy(), 4, () => RAPIER.ColliderDesc.cylinder(0.3, 0.6).setTranslation(0, -0.1, 0), square(0.5, -0.1), 2.6, 0.8);
    physics.onStep.push((dt) => { for (const a of physics.actors) applyBuoyancy(a, sea, dt, living); });
  }

  *all() { for (const k of this.kinds) yield* k.actors; }

  /** Drifters that leave the play area return to where they began. */
  private recycle(a: Actor) {
    if (Math.hypot(a.curP.x, a.curP.z) < 190 && a.curP.y > -20) return;
    const home = this.homes.get(a)!;
    this.physics.teleport(a, new Vector3(home.x, this.sea.sample(home.x, home.z).y + 0.5, home.z));
  }

  update() {
    for (const { mesh, actors } of this.kinds) {
      actors.forEach((a, i) => { this.recycle(a); mesh.setMatrixAt(i, m.compose(a.position, a.rotation, one)); });
      mesh.instanceMatrix.needsUpdate = true;
    }
  }
}
const m = new Matrix4(), one = new Vector3(1, 1, 1);
