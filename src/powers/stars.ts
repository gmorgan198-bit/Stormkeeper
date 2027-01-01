import { DynamicDrawUsage, InstancedMesh, Matrix4, MeshBasicMaterial, OctahedronGeometry, Quaternion, Scene, Vector3 } from 'three';
import { damp } from '../core/math';
import { terrainHeight } from '../world/layout';
import type { Particles } from '../world/particles';
import type { Mark } from './powers';

const COUNT = 7;
interface Star { age: number; p: Vector3; v: Vector3; slot: number; mark: Mark | null; on: boolean }

/** Small stars that circle the caster, then each pick a target and fall on it. */
export class Stars {
  onHit: (at: Vector3) => void = () => {};
  private list: Star[] = Array.from({ length: COUNT }, (_, slot) => ({ age: 9, p: new Vector3(), v: new Vector3(), slot, mark: null, on: false }));
  private mesh: InstancedMesh;
  private ahead = new Vector3();

  constructor(scene: Scene, private particles: Particles) {
    this.mesh = new InstancedMesh(new OctahedronGeometry(0.2).scale(0.7, 1.5, 0.7), new MeshBasicMaterial({ color: 0xf1e8ff, fog: false }), COUNT);
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage); this.mesh.frustumCulled = false; this.mesh.visible = false;
    scene.add(this.mesh);
  }
  fire(o: Vector3, dir: Vector3, marks: Mark[]) {
    this.ahead.copy(dir);
    for (const s of this.list) { s.on = true; s.age = -s.slot * 0.045; s.mark = marks.length ? marks[s.slot % marks.length]! : null; s.p.copy(o); }
  }
  reset() { for (const s of this.list) s.on = false; this.mesh.visible = false; }

  update(dt: number, o: Vector3, again: () => Mark | null) {
    if (!this.list.some((s) => s.on)) { this.mesh.visible = false; return; }
    this.mesh.visible = true;
    for (const s of this.list) {
      if (!s.on) { this.mesh.setMatrixAt(s.slot, none); continue; }
      s.age += dt;
      if (s.age < 0.34) {
        const a = (s.slot / COUNT) * 6.28 + s.age * 11, r = 0.5 + Math.max(0, s.age) * 4;
        v.set(o.x + Math.cos(a) * r, o.y + 0.5 + Math.max(0, s.age) * 2.6, o.z + Math.sin(a) * r); s.v.subVectors(v, s.p).multiplyScalar(dt > 0 ? 0.4 / dt : 0).clampLength(0, 9); s.p.copy(v);
      } else {
        // Marks belong to foes that may be gone by now.
        if (s.mark && (s.mark as { alive?: boolean }).alive === false) s.mark = again();
        const to = s.mark ? v.copy(s.mark.position) : v.copy(o).addScaledVector(this.ahead, 15).add(side.set((s.slot - 3) * 1.3 * this.ahead.z, -0.9, -(s.slot - 3) * 1.3 * this.ahead.x));
        const far = to.distanceTo(s.p), hard = damp(4 + s.age * 9, dt);
        s.v.lerp(to.sub(s.p).setLength(25), hard); s.p.addScaledVector(s.v, dt);
        if (far < (s.mark?.radius ?? 0.5) + 0.7 || s.age > 2 || s.p.y < terrainHeight(s.p.x, s.p.z) + 0.1) {
          s.on = false; this.mesh.setMatrixAt(s.slot, none); this.onHit(s.p.clone());
          this.particles.emit({ at: s.p, count: 12, scatter: 5, life: 0.6, size: 0.2, look: 'spark', color: [0.82, 0.7, 1], alpha: 1, glow: 1 });
          continue;
        }
      }
      this.particles.emit({ at: s.p, count: 1, scatter: 0.3, life: 0.45, size: 0.5, grow: -0.6, color: [0.62, 0.4, 1], alpha: 0.7, glow: 1 });
      if (Math.random() < 0.5) this.particles.emit({ at: s.p, count: 1, spread: 0.15, scatter: 0.8, life: 0.5, size: 0.11, look: 'spark', color: [1, 0.95, 1], alpha: 1, glow: 1 });
      this.mesh.setMatrixAt(s.slot, m.compose(s.p, q.setFromUnitVectors(up, side.copy(s.v).normalize()), one));
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
const none = new Matrix4().makeScale(0, 0, 0), m = new Matrix4(), q = new Quaternion(), up = new Vector3(0, 1, 0), one = new Vector3(1, 1, 1), v = new Vector3(), side = new Vector3();
