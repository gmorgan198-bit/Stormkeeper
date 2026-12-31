import { AdditiveBlending, BufferGeometry, DoubleSide, Mesh, MeshBasicMaterial, RingGeometry, Scene, Vector3 } from 'three';

/** Flat expanding ring for impacts. */
class Ring {
  mesh: Mesh<BufferGeometry, MeshBasicMaterial>;
  private age = 1; private life = 1; private radius = 1;
  constructor(scene: Scene) {
    this.mesh = new Mesh(ringGeometry, new MeshBasicMaterial({ transparent: true, blending: AdditiveBlending, depthWrite: false, side: DoubleSide, fog: false }));
    this.mesh.visible = false; this.mesh.renderOrder = 4;
    scene.add(this.mesh);
  }
  get idle() { return !this.mesh.visible; }
  fire(at: Vector3, radius: number, color: number, life: number) {
    this.mesh.position.copy(at); this.mesh.material.color.setHex(color); this.radius = radius; this.life = life; this.age = 0; this.mesh.visible = true;
  }
  update(dt: number) {
    if (!this.mesh.visible) return;
    this.age += dt;
    const t = this.age / this.life;
    if (t >= 1) { this.mesh.visible = false; return; }
    this.mesh.scale.setScalar(this.radius * (1 - (1 - t) ** 3) + 0.05);
    this.mesh.material.opacity = (1 - t) ** 1.5 * 0.8;
  }
}
const ringGeometry = new RingGeometry(0.86, 1, 48).rotateX(-Math.PI / 2);

/** Pooled rings shared by enemies and beacons. */
export class Fx {
  private rings: Ring[];
  constructor(scene: Scene) { this.rings = Array.from({ length: 6 }, () => new Ring(scene)); }
  ring(at: Vector3, radius: number, color: number, life = 0.6) { (this.rings.find((s) => s.idle) ?? this.rings[0]!).fire(at, radius, color, life); }
  update(dt: number) { for (const s of this.rings) s.update(dt); }
}
