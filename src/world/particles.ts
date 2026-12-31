import {
  BufferAttribute, BufferGeometry, CustomBlending, DynamicDrawUsage, OneFactor, OneMinusSrcAlphaFactor, Points, Scene, ShaderMaterial, Vector3,
} from 'three';

export interface Burst {
  at: Vector3; count: number;
  /** Half-size of the spawn box. */
  spread?: number;
  velocity?: Vector3; scatter?: number;
  life?: number; size?: number; grow?: number;
  gravity?: number;
  color?: [number, number, number];
  alpha?: number;
  /** 0 paints over the scene, 1 adds light. */
  glow?: number;
}

/** Every particle in the game: one draw call, motion computed on the GPU, data written only on emission. */
export class Particles {
  readonly capacity = 900;
  private limit = 900;
  private next = 0;
  private a = new Float32Array(900 * 4);
  private b = new Float32Array(900 * 4);
  private c = new Float32Array(900 * 4);
  private d = new Float32Array(900 * 4);
  private attrs: BufferAttribute[];
  private time = { value: 0 };
  private scale = { value: 400 };
  private dirty = false;

  constructor(scene: Scene) {
    const g = new BufferGeometry();
    this.attrs = [this.a, this.b, this.c, this.d].map((x) => { const t = new BufferAttribute(x, 4); t.setUsage(DynamicDrawUsage); return t; });
    this.a.fill(-1000);
    g.setAttribute('aOrigin', this.attrs[0]!); // xyz, birth
    g.setAttribute('position', this.attrs[0]!); // only gives three.js a vertex count
    g.setAttribute('aMotion', this.attrs[1]!); // velocity, gravity
    g.setAttribute('aColor', this.attrs[2]!); // rgb, alpha
    g.setAttribute('aShape', this.attrs[3]!); // life, size, growth, glow
    const points = new Points(g, new ShaderMaterial({
      uniforms: { uTime: this.time, uScale: this.scale },
      transparent: true, depthWrite: false, blending: CustomBlending, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor,
      vertexShader: `
        attribute vec4 aOrigin; attribute vec4 aMotion; attribute vec4 aColor; attribute vec4 aShape;
        uniform float uTime; uniform float uScale; varying vec4 vColor;
        void main() {
          float age = uTime - aOrigin.w, t = age / aShape.x;
          if (t < 0.0 || t >= 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
          float slow = (1.0 - exp(-1.6 * age)) / 1.6;
          vec3 p = aOrigin.xyz + aMotion.xyz * slow; p.y -= 0.5 * aMotion.w * age * age;
          vec4 mv = viewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = min(160.0, uScale * aShape.y * (1.0 + aShape.z * t) / max(0.3, -mv.z));
          float a = aColor.a * (1.0 - t) * smoothstep(0.0, 0.08, t);
          vColor = vec4(aColor.rgb * a, a * (1.0 - aShape.w));
        }`,
      fragmentShader: `varying vec4 vColor;
        void main() {
          float r = length(gl_PointCoord - 0.5) * 2.0;
          // Colours are given in display space; converting after premultiplying would wash them out.
          gl_FragColor = vColor * smoothstep(1.0, 0.35, r);
        }`,
    }));
    points.frustumCulled = false;
    points.renderOrder = 3;
    scene.add(points);
  }

  setLimit(n: number) { this.limit = Math.min(n, this.capacity); }
  /** Pixels per metre at one metre away. */
  setViewport(height: number, fov: number) { this.scale.value = height / (2 * Math.tan((fov * Math.PI) / 360)); }

  emit(o: Burst) {
    const { spread = 0, scatter = 1, life = 0.8, size = 0.2, grow = 0.5, gravity = 0, color = [1, 1, 1], alpha = 0.8, glow = 0 } = o;
    const count = Math.ceil(o.count * (this.limit / this.capacity) ** 0.6), rnd = () => Math.random() * 2 - 1;
    for (let n = 0; n < count; n++) {
      const i = this.next * 4;
      this.next = (this.next + 1) % this.limit;
      this.a[i] = o.at.x + rnd() * spread; this.a[i + 1] = o.at.y + rnd() * spread * 0.4; this.a[i + 2] = o.at.z + rnd() * spread;
      this.a[i + 3] = this.time.value;
      this.b[i] = (o.velocity?.x ?? 0) + rnd() * scatter; this.b[i + 1] = (o.velocity?.y ?? 0) + rnd() * scatter;
      this.b[i + 2] = (o.velocity?.z ?? 0) + rnd() * scatter; this.b[i + 3] = gravity;
      this.c[i] = color[0]; this.c[i + 1] = color[1]; this.c[i + 2] = color[2]; this.c[i + 3] = alpha;
      const k = 0.6 + Math.random() * 0.8;
      this.d[i] = life * k; this.d[i + 1] = size * (0.6 + Math.random() * 0.8); this.d[i + 2] = grow; this.d[i + 3] = glow;
    }
    this.dirty = true;
  }

  update(dt: number) {
    this.time.value += dt;
    if (this.dirty) for (const t of this.attrs) t.needsUpdate = true;
    this.dirty = false;
  }
}
