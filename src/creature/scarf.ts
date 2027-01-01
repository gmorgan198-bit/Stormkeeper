import { BufferAttribute, BufferGeometry, Color, DoubleSide, DynamicDrawUsage, Mesh, MeshPhongMaterial, Scene, Vector3 } from 'three';
import { env } from '../world/sky';

const NODES = 9, LINK = 0.135;

/** Two cloth streamers simulated as rope and drawn as ribbons. */
export class Scarf {
  mesh: Mesh<BufferGeometry, MeshPhongMaterial>;
  private p: Vector3[][];
  private old: Vector3[][];
  private pos = new BufferAttribute(new Float32Array(NODES * 2 * 2 * 3), 3);
  private nor = new BufferAttribute(new Float32Array(NODES * 2 * 2 * 3), 3);

  constructor(scene: Scene) {
    this.p = [0, 1].map(() => Array.from({ length: NODES }, () => new Vector3()));
    this.old = [0, 1].map(() => Array.from({ length: NODES }, () => new Vector3()));
    const g = new BufferGeometry(), col = new Float32Array(NODES * 4 * 3), idx: number[] = [], c = new Color();
    for (let t = 0; t < 2; t++) for (let i = 0; i < NODES; i++) {
      const base = (t * NODES + i) * 2;
      for (let s = 0; s < 2; s++) { c.setHex(0x5cc4f7).lerp(new Color(s ? 0x2f6fe0 : 0x6af0ea), (i / NODES) * 0.8); col.set([c.r, c.g, c.b], (base + s) * 3); }
      if (i < NODES - 1) idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
    }
    g.setAttribute('position', this.pos.setUsage(DynamicDrawUsage));
    g.setAttribute('normal', this.nor.setUsage(DynamicDrawUsage));
    g.setAttribute('color', new BufferAttribute(col, 3));
    g.setIndex(idx);
    this.mesh = new Mesh(g, new MeshPhongMaterial({ vertexColors: true, side: DoubleSide, emissive: 0x1d7fa0, emissiveIntensity: 0.5, shininess: 30 }));
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    scene.add(this.mesh);
  }

  reset(at: Vector3) { for (const l of [...this.p, ...this.old]) for (const n of l) n.copy(at); }

  update(dt: number, time: number, anchor: Vector3, back: Vector3, center: Vector3, ground: number) {
    if (dt <= 0) return;
    const h = Math.min(dt, 1 / 30), wind = 3 + env.uStorm.value * 9;
    side.set(back.z, 0, -back.x);
    for (let t = 0; t < 2; t++) {
      const p = this.p[t]!, old = this.old[t]!, sign = t ? 1 : -1;
      if (p[0]!.distanceToSquared(anchor) > 9) this.reset(anchor);
      p[0]!.copy(anchor).addScaledVector(side, sign * 0.05);
      for (let i = 1; i < NODES; i++) {
        const n = p[i]!, o = old[i]!;
        v.subVectors(n, o).multiplyScalar(0.94);
        o.copy(n);
        const flap = Math.sin(time * (7 + t) - i * 0.9 + t * 1.7) * (1.5 + wind * 0.35);
        n.add(v);
        n.x += (back.x * 7 + side.x * (flap + sign * 3.2) + wind * 0.5) * h * h;
        n.y += (-5.5 + Math.sin(time * 5.3 - i * 0.7 + t * 2) * (2 + wind * 0.3) + wind * 0.25) * h * h;
        n.z += (back.z * 7 + side.z * (flap + sign * 3.2) - wind * 0.3) * h * h;
      }
      for (let k = 0; k < 4; k++) {
        for (let i = 1; i < NODES; i++) {
          v.subVectors(p[i]!, p[i - 1]!);
          const d = v.length() || 1e-4, f = (d - LINK) / d;
          if (i === 1) p[i]!.addScaledVector(v, -f);
          else { p[i]!.addScaledVector(v, -f * 0.5); p[i - 1]!.addScaledVector(v, f * 0.5); }
        }
      }
      for (let i = 1; i < NODES; i++) {
        // Stay outside the body and above ground.
        const n = p[i]!, dx = n.x - center.x, dz = n.z - center.z, d = Math.hypot(dx, dz);
        if (d < 0.24 && n.y < anchor.y + 0.05) { const f = 0.24 / (d || 1); n.x = center.x + dx * f; n.z = center.z + dz * f; }
        if (n.y < ground + 0.06) n.y = ground + 0.06;
      }
      for (let i = 0; i < NODES; i++) {
        dir.subVectors(p[Math.min(i + 1, NODES - 1)]!, p[Math.max(i - 1, 0)]!).normalize();
        // Ribbon width leans sideways, twisting along its length.
        across.set(0, 1, 0).addScaledVector(side, Math.sin(time * 3 + i * 0.5 + t) * 0.5).addScaledVector(dir, -dir.y).normalize();
        if (across.lengthSq() < 0.5) across.copy(side); // A ribbon hanging straight down has no up of its own.
        nrm.crossVectors(dir, across).normalize(); if (nrm.lengthSq() < 0.5) nrm.set(0, 1, 0);
        const w = (0.032 + 0.045 * Math.sin((i / (NODES - 1)) * 2.4)) * (i === NODES - 1 ? 0.75 : 1), b = (t * NODES + i) * 2;
        const cut = i === NODES - 1 ? 0.09 : 0; // A slanted, swallow-tail end.
        this.pos.setXYZ(b, p[i]!.x + across.x * w + dir.x * cut, p[i]!.y + across.y * w + dir.y * cut, p[i]!.z + across.z * w + dir.z * cut);
        this.pos.setXYZ(b + 1, p[i]!.x - across.x * w, p[i]!.y - across.y * w, p[i]!.z - across.z * w);
        this.nor.setXYZ(b, nrm.x, nrm.y, nrm.z); this.nor.setXYZ(b + 1, nrm.x, nrm.y, nrm.z);
      }
    }
    this.pos.needsUpdate = this.nor.needsUpdate = true;
  }
}
const v = new Vector3(), dir = new Vector3(), side = new Vector3(), across = new Vector3(), nrm = new Vector3();
