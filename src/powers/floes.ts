import { BufferAttribute, BufferGeometry, Mesh, MeshLambertMaterial, Scene, Vector3 } from 'three';
import { rng, smoothstep } from '../core/math';
import { RAPIER, groups, type Physics } from '../physics';
import type { Particles } from '../world/particles';
import { ICES, WaveField, type IcePatch } from '../world/waves';

export const FLOE_RADIUS = 6.5;
const TOP = 0.42, DEPTH = 0.9;

/** A cracked slab with an uneven rim and a few standing shards. */
function floeGeometry() {
  const r = rng(8), n = 15, pos: number[] = [], col: number[] = [];
  const rim = Array.from({ length: n }, (_, i) => { const a = (i / n) * Math.PI * 2, k = FLOE_RADIUS * (0.88 + r() * 0.14); return [Math.cos(a) * k, Math.sin(a) * k] as const; });
  const mid = rim.map(([x, z]) => [x * (0.45 + r() * 0.12), z * (0.45 + r() * 0.12)] as const);
  const tri = (a: number[], b: number[], c: number[], tone: number) => { pos.push(...a, ...b, ...c); for (let i = 0; i < 3; i++) col.push(0.60 * tone, 0.88 * tone, 1.0 * tone); };
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, a = rim[i]!, b = rim[j]!, c = mid[i]!, d = mid[j]!, y = TOP;
    tri([0, y, 0], [d[0], y, d[1]], [c[0], y, c[1]], 1.02 + r() * 0.12);
    tri([c[0], y, c[1]], [d[0], y, d[1]], [b[0], y - 0.05, b[1]], 0.94 + r() * 0.14);
    tri([c[0], y, c[1]], [b[0], y - 0.05, b[1]], [a[0], y - 0.05, a[1]], 0.92 + r() * 0.14);
    tri([a[0], y - 0.05, a[1]], [b[0], y - 0.05, b[1]], [b[0] * 0.86, -DEPTH, b[1] * 0.86], 0.6);
    tri([a[0], y - 0.05, a[1]], [b[0] * 0.86, -DEPTH, b[1] * 0.86], [a[0] * 0.86, -DEPTH, a[1] * 0.86], 0.55);
    if (i % 3 === 0) {
      const h = 0.7 + r() * 1.1, w = 0.34, bx = a[0] * 0.96, bz = a[1] * 0.96, tip = [bx * 1.07, y + h, bz * 1.07];
      const base = [[bx + w, y - 0.2, bz], [bx, y - 0.2, bz + w], [bx - w, y - 0.2, bz], [bx, y - 0.2, bz - w]];
      for (let k = 0; k < 4; k++) tri(base[(k + 1) % 4]!, base[k]!, tip, 0.85 + 0.2 * (k % 2));
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
  g.computeVertexNormals();
  return g;
}

interface Floe { mesh: Mesh; body: RAPIER.RigidBody; patch: IcePatch | null }

/** Walkable ice. The wave field is calmed under each floe, and the floe rides whatever swell is left. */
export class Floes {
  private floes: Floe[];
  constructor(scene: Scene, private physics: Physics, private waves: WaveField, private particles: Particles) {
    const g = floeGeometry(), m = new MeshLambertMaterial({ vertexColors: true, emissive: 0x1b4a5e, flatShading: true });
    this.floes = Array.from({ length: ICES }, () => {
      const mesh = new Mesh(g, m);
      mesh.visible = false; mesh.castShadow = mesh.receiveShadow = true;
      scene.add(mesh);
      const body = physics.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, -60, 0));
      physics.world.createCollider(RAPIER.ColliderDesc.cylinder((TOP + DEPTH) / 2, FLOE_RADIUS * 0.94)
        .setTranslation(0, (TOP - DEPTH) / 2, 0).setFriction(0.15).setCollisionGroups(groups('solid')), body);
      body.setEnabled(false);
      return { mesh, body, patch: null };
    });
    physics.onStep.push(() => this.step());
  }

  freeze(x: number, z: number, life = 14) {
    const patch = this.waves.addIce(x, z, FLOE_RADIUS, life);
    const floe = this.floes.find((f) => !f.patch) ?? this.floes.reduce((a, b) => (a.patch!.born < b.patch!.born ? a : b));
    floe.patch = patch;
    floe.body.setEnabled(true);
    floe.body.setTranslation({ x, y: this.waves.sample(x, z).y - 1.6, z }, true);
    floe.mesh.rotation.y = Math.random() * 6;
    return patch;
  }

  /** Nearest frozen patch covering a point, if any. */
  covers(x: number, z: number, margin = 0) {
    return this.floes.some((f) => f.patch && Math.hypot(f.patch.x - x, f.patch.z - z) < FLOE_RADIUS + margin);
  }

  private step() {
    for (const f of this.floes) {
      if (!f.patch) continue;
      const age = this.physics.time - f.patch.born;
      if (age >= f.patch.life || !this.waves.ices.includes(f.patch)) {
        this.particles.emit({ at: f.mesh.position, count: 40, spread: FLOE_RADIUS * 0.7, velocity: up, scatter: 2.5, gravity: 9, life: 1, size: 0.28, color: [0.75, 0.95, 1] });
        f.patch = null; f.mesh.visible = false; f.body.setEnabled(false);
        continue;
      }
      const s = this.waves.sample(f.patch.x, f.patch.z).y;
      const rise = (1 - smoothstep(0, 0.45, age)) * 1.6 + smoothstep(f.patch.life - 0.6, f.patch.life, age) * 1.2;
      f.body.setNextKinematicTranslation({ x: f.patch.x, y: s - rise, z: f.patch.z });
      f.mesh.position.set(f.patch.x, s - rise, f.patch.z);
      f.mesh.scale.setScalar(0.3 + 0.7 * smoothstep(0, 0.4, age));
      f.mesh.visible = true;
    }
  }
}
const up = new Vector3(0, 3, 0);
