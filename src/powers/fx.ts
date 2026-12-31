import {
  AdditiveBlending, BufferAttribute, BufferGeometry, Color, DoubleSide, DynamicDrawUsage, Mesh, MeshBasicMaterial, PlaneGeometry, RingGeometry, Scene,
  ShaderMaterial, Vector3,
} from 'three';

const SEGMENTS = 14, BRANCHES = 3;
const POINTS = (SEGMENTS + 1) + BRANCHES * 5;
const QUADS = SEGMENTS + BRANCHES * 4;

/** One jagged, camera-facing lightning strike with short branches. */
class Strike {
  mesh: Mesh<BufferGeometry, MeshBasicMaterial>;
  private age = 1;
  private pos = new BufferAttribute(new Float32Array(POINTS * 2 * 3), 3);
  private from = new Vector3();
  private to = new Vector3();
  private redraw = 0;

  constructor(scene: Scene) {
    const g = new BufferGeometry(), idx: number[] = [];
    const strip = (start: number, n: number) => { for (let i = 0; i < n; i++) { const a = (start + i) * 2; idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); } };
    strip(0, SEGMENTS);
    for (let b = 0; b < BRANCHES; b++) strip(SEGMENTS + 1 + b * 5, 4);
    if (idx.length !== QUADS * 6) throw new Error('strike index');
    g.setAttribute('position', this.pos.setUsage(DynamicDrawUsage));
    g.setIndex(idx);
    this.mesh = new Mesh(g, new MeshBasicMaterial({ color: new Color(1.6, 2.6, 3.2), transparent: true, blending: AdditiveBlending, depthWrite: false, side: DoubleSide, fog: false }));
    this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.renderOrder = 4;
    scene.add(this.mesh);
  }
  get idle() { return !this.mesh.visible; }
  fire(from: Vector3, to: Vector3) { this.from.copy(from); this.to.copy(to); this.age = 0; this.redraw = 0; this.mesh.visible = true; }

  private shape(eye: Vector3) {
    const len = this.from.distanceTo(this.to), jag = len * 0.055;
    side.subVectors(this.to, this.from).cross(d.subVectors(eye, this.to)).normalize();
    d.subVectors(this.to, this.from).normalize();
    const put = (i: number, p: Vector3, w: number) => {
      this.pos.setXYZ(i * 2, p.x - side.x * w, p.y - side.y * w, p.z - side.z * w);
      this.pos.setXYZ(i * 2 + 1, p.x + side.x * w, p.y + side.y * w, p.z + side.z * w);
    };
    const j = () => (Math.random() - 0.5) * 2 * jag;
    let k = SEGMENTS + 1;
    for (let i = 0; i <= SEGMENTS; i++) {
      const t = i / SEGMENTS, e = Math.sin(Math.PI * t) + 0.12;
      p.lerpVectors(this.from, this.to, t);
      if (i > 0 && i < SEGMENTS) { p.addScaledVector(side, j() * e); p.x += j() * e * 0.5; p.z += j() * e * 0.5; }
      put(i, p, 0.16 * (1.25 - t * 0.5));
      if (i % 4 === 3 && k < POINTS) {
        const dir = (Math.random() - 0.5) * 2;
        for (let s = 0; s < 5; s++) {
          q.copy(p).addScaledVector(side, dir * s * len * 0.045 + j() * 0.4 * s * 0.3).addScaledVector(d, s * len * 0.045);
          put(k++, q, 0.075 * (1 - s / 5));
        }
      }
    }
    this.pos.needsUpdate = true;
  }
  update(dt: number, eye: Vector3) {
    if (!this.mesh.visible) return;
    this.age += dt;
    if (this.age > 0.38) { this.mesh.visible = false; return; }
    if ((this.redraw -= dt) <= 0) { this.shape(eye); this.redraw = 0.05; }
    this.mesh.material.opacity = (1 - this.age / 0.38) * (Math.random() * 0.4 + 0.6);
  }
}
const side = new Vector3(), d = new Vector3(), p = new Vector3(), q = new Vector3();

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

/** Curling streaks that race outward along a cone of wind. */
class Gust {
  mesh: Mesh<BufferGeometry, ShaderMaterial>;
  constructor(scene: Scene) {
    const g = new PlaneGeometry(1, 1, 24, 10 * 2 - 1).toNonIndexed();
    // Keep every second row: ten separate ribbons in one mesh.
    const a = g.attributes.position!, uv = g.attributes.uv!, keepP: number[] = [], keepU: number[] = [];
    for (let i = 0; i < a.count; i += 3) {
      const row = Math.floor(((uv.getY(i) + uv.getY(i + 1) + uv.getY(i + 2)) / 3) * 19);
      if (row % 2) continue;
      const lo = row / 19, hi = (row + 1) / 19;
      for (let v = i; v < i + 3; v++) { keepP.push(row / 2, (uv.getY(v) - lo) / (hi - lo), 0); keepU.push(uv.getX(v), 0); }
    }
    const out = new BufferGeometry();
    out.setAttribute('position', new BufferAttribute(new Float32Array(keepP), 3));
    out.setAttribute('uv', new BufferAttribute(new Float32Array(keepU), 2));
    this.mesh = new Mesh(out, new ShaderMaterial({
      uniforms: { uAge: { value: 1 }, uSeed: { value: 0 } }, transparent: true, depthWrite: false, side: DoubleSide, blending: AdditiveBlending,
      vertexShader: `uniform float uAge; uniform float uSeed; varying float vA;
        void main() {
          float id = position.x, w = position.y - 0.5, s = uv.x;
          float h = fract(sin(id * 12.9 + uSeed) * 43758.5);
          float head = uAge * 1.5 - h * 0.3, t = clamp(head - (1.0 - s) * 0.32, 0.0, 1.2);
          float ang = id * 0.628 + t * (2.4 + h * 2.0), rad = 0.7 + t * (5.0 + 4.0 * h);
          vec3 p = vec3(cos(ang) * rad, sin(ang) * rad * 0.55 + 0.4, t * 20.0);
          p.y += w * (0.12 + 0.35 * t);
          vA = smoothstep(0.0, 0.3, s) * smoothstep(1.0, 0.8, s) * (1.0 - uAge) * step(0.001, t) * smoothstep(1.2, 0.9, t);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: `varying float vA; void main() { gl_FragColor = vec4(vec3(0.72, 1.0, 0.9) * vA * 0.75, 1.0);
        #include <colorspace_fragment>
      }`,
    }));
    this.mesh.visible = false; this.mesh.frustumCulled = false; this.mesh.renderOrder = 4;
    scene.add(this.mesh);
  }
  fire(at: Vector3, dir: Vector3) {
    this.mesh.position.copy(at); this.mesh.rotation.set(0, Math.atan2(dir.x, dir.z), 0);
    this.mesh.material.uniforms.uAge!.value = 0; this.mesh.material.uniforms.uSeed!.value = Math.random() * 9; this.mesh.visible = true;
  }
  update(dt: number) {
    if (!this.mesh.visible) return;
    const u = this.mesh.material.uniforms.uAge!;
    u.value += dt * 1.35;
    if (u.value >= 1) this.mesh.visible = false;
  }
}

/** Pooled effects shared by powers, enemies and beacons. */
export class Fx {
  private strikes: Strike[]; private rings: Ring[]; private gusts: Gust[];
  constructor(scene: Scene) {
    this.strikes = Array.from({ length: 4 }, () => new Strike(scene));
    this.rings = Array.from({ length: 6 }, () => new Ring(scene));
    this.gusts = Array.from({ length: 2 }, () => new Gust(scene));
  }
  strike(from: Vector3, to: Vector3) { (this.strikes.find((s) => s.idle) ?? this.strikes[0]!).fire(from, to); }
  ring(at: Vector3, radius: number, color: number, life = 0.6) { (this.rings.find((s) => s.idle) ?? this.rings[0]!).fire(at, radius, color, life); }
  gust(at: Vector3, dir: Vector3) { (this.gusts.find((s) => !s.mesh.visible) ?? this.gusts[0]!).fire(at, dir); }
  update(dt: number, eye: Vector3) {
    for (const s of this.strikes) s.update(dt, eye);
    for (const s of this.rings) s.update(dt);
    for (const s of this.gusts) s.update(dt);
  }
}
