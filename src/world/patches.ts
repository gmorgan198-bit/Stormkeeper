import { DynamicDrawUsage, Frustum, InstancedMesh, Matrix4, Sphere, Vector3, type BufferGeometry, type Camera, type Material, type Scene } from 'three';
import { lerp, smoothstep } from '../core/math';

interface Area { ball: Sphere; list: number[]; drawn: number }
/** How an area thins with distance, in metres, and the least share of it that stays. */
export interface Thinning { near: number; far: number; least: number }

/** The part of the world in view, widened a little. */
export class Sight {
  readonly eye = new Vector3();
  private frustum = new Frustum();
  look(camera: Camera) { camera.updateMatrixWorld(); this.eye.setFromMatrixPosition(camera.matrixWorld); this.frustum.setFromProjectionMatrix(all.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)); }
  sees(s: Sphere, margin: number) { ball.copy(s).radius += margin; return this.frustum.intersectsSphere(ball); }
}

/**
 * One kind of plant or stone, sorted into small areas. Only what is in view is handed to the graphics chip,
 * packed to the front of a single mesh, so that leaving things out never costs an extra draw.
 */
export class Patches {
  readonly mesh: InstancedMesh;
  /** The share of everything that may be drawn. */
  share = 1;
  private matrices: Float32Array;
  private areas: Area[] = [];
  private slot: Int32Array;

  constructor(scene: Scene, geometry: BufferGeometry, material: Material, at: Matrix4[], side: number, private shadow: boolean, private thinning: Thinning | null = null) {
    this.mesh = new InstancedMesh(geometry, material, at.length);
    this.mesh.castShadow = this.mesh.receiveShadow = shadow; this.mesh.frustumCulled = false; this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.matrices = new Float32Array(at.length * 16); this.slot = new Int32Array(at.length).fill(-1);
    geometry.computeBoundingSphere();
    const own = geometry.boundingSphere!, areas = new Map<string, Area>();
    at.forEach((m, i) => {
      m.toArray(this.matrices, i * 16);
      const k = `${Math.floor(m.elements[12]! / side)} ${Math.floor(m.elements[14]! / side)}`;
      let a = areas.get(k);
      if (!a) { a = { ball: new Sphere(), list: [], drawn: -1 }; areas.set(k, a); this.areas.push(a); }
      a.list.push(i);
    });
    for (const a of this.areas) {
      const c = a.ball.center;
      for (const i of a.list) c.add(ball.copy(own).applyMatrix4(at[i]!).center);
      c.divideScalar(a.list.length);
      // Plants sway, and the ground under them can rise or fall.
      for (const i of a.list) { ball.copy(own).applyMatrix4(at[i]!); a.ball.radius = Math.max(a.ball.radius, ball.center.distanceTo(c) + ball.radius + 1.5); }
    }
    scene.add(this.mesh);
  }

  get(i: number, out: Matrix4) { return out.fromArray(this.matrices, i * 16); }
  set(i: number, m: Matrix4) {
    m.toArray(this.matrices, i * 16);
    if (this.slot[i]! >= 0) { this.mesh.setMatrixAt(this.slot[i]!, m); this.changed(); }
  }
  private changed() { const a = this.mesh.instanceMatrix; a.clearUpdateRanges(); a.addUpdateRange(0, this.mesh.count * 16); a.needsUpdate = true; }

  /** Packs what is in view. Does nothing while that stays the same. */
  cull(sight: Sight) {
    let stale = false;
    for (const a of this.areas) {
      let n = 0;
      // A tree just out of view can still throw its shadow into it.
      if (sight.sees(a.ball, this.shadow ? 10 : 1)) {
        const t = this.thinning, d = sight.eye.distanceTo(a.ball.center) - a.ball.radius;
        // In steps, so that walking does not repack the field every frame. The order is random, so a smaller number thins it evenly.
        n = Math.ceil(a.list.length * this.share * (t ? Math.ceil(lerp(1, t.least, smoothstep(t.near, t.far, d)) * 12) / 12 : 1));
      }
      if (n !== a.drawn) { a.drawn = n; stale = true; }
    }
    if (!stale) return;
    const out = this.mesh.instanceMatrix.array as Float32Array;
    let at = 0;
    this.slot.fill(-1);
    for (const a of this.areas) for (let k = 0; k < a.drawn; k++) { const i = a.list[k]!; out.set(this.matrices.subarray(i * 16, i * 16 + 16), at * 16); this.slot[i] = at++; }
    this.mesh.count = at; this.mesh.visible = at > 0;
    if (at) this.changed();
  }
}
const all = new Matrix4(), ball = new Sphere();
