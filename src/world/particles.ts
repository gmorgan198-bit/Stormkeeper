import {
  BufferAttribute, BufferGeometry, CustomBlending, DynamicDrawUsage, OneFactor, OneMinusSrcAlphaFactor, Points, Scene, ShaderMaterial, Vector3, type Texture,
} from 'three';

const CAP = 1600;
import { env } from './sky';
/** dot: soft glow. mist: billowing puff. spark: thin star. drop: crisp bead of water. flame: a licking tongue of fire. */
export type Look = 'dot' | 'mist' | 'spark' | 'drop' | 'flame';
const LOOKS: Look[] = ['dot', 'mist', 'spark', 'drop', 'flame'];

export interface Burst {
  look?: Look;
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
  readonly capacity = CAP;
  private limit = CAP;
  private next = 0;
  private a = new Float32Array(CAP * 4);
  private b = new Float32Array(CAP * 4);
  private c = new Float32Array(CAP * 4);
  private d = new Float32Array(CAP * 4);
  private attrs: BufferAttribute[];
  private time = { value: 0 };
  private scale = { value: 400 };
  private dirty = false;

  constructor(scene: Scene, noise: Texture) {
    const g = new BufferGeometry();
    this.attrs = [this.a, this.b, this.c, this.d].map((x) => { const t = new BufferAttribute(x, 4); t.setUsage(DynamicDrawUsage); return t; });
    this.a.fill(-1000);
    g.setAttribute('aOrigin', this.attrs[0]!); // xyz, birth
    g.setAttribute('position', this.attrs[0]!); // only gives three.js a vertex count
    g.setAttribute('aMotion', this.attrs[1]!); // velocity, gravity
    g.setAttribute('aColor', this.attrs[2]!); // rgb, alpha
    g.setAttribute('aShape', this.attrs[3]!); // life, size, growth, look * 2 + glow
    const points = new Points(g, new ShaderMaterial({
      uniforms: { uNight: env.uNight, uTime: this.time, uScale: this.scale, uNoise: { value: noise } },
      transparent: true, depthWrite: false, blending: CustomBlending, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor,
      vertexShader: `
        attribute vec4 aOrigin; attribute vec4 aMotion; attribute vec4 aColor; attribute vec4 aShape;
        uniform float uTime; uniform float uScale; uniform float uNight; varying vec4 vColor; varying vec3 vLook;
        void main() {
          float look = floor(aShape.w * 0.5 + 0.001), glow = aShape.w - look * 2.0;
          float seed = fract(aOrigin.w * 7.31 + aMotion.x * 3.7 + aColor.a + aMotion.z * 1.9);
          float age = uTime - aOrigin.w, t = age / aShape.x;
          if (t < 0.0 || t >= 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
          float slow = (1.0 - exp(-1.6 * age)) / 1.6;
          vec3 p = aOrigin.xyz + aMotion.xyz * slow; p.y -= 0.5 * aMotion.w * age * age;
          vec4 mv = viewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = min(260.0, uScale * aShape.y * (1.0 + aShape.z * t) / max(0.3, -mv.z));
          float a = aColor.a * (1.0 - t) * smoothstep(0.0, 0.08, t);
          // Dust and spray go dark with the sky. What shines by itself is brighter than white, for the glow to find.
          vColor = vec4(aColor.rgb * mix(mix(vec3(1.0), vec3(0.30, 0.38, 0.54), uNight), vec3(1.22), glow) * a, a * (1.0 - glow));
          vLook = vec3(look, seed, t);
        }`,
      fragmentShader: `varying vec4 vColor; varying vec3 vLook; uniform sampler2D uNoise;
        void main() {
          vec2 p = gl_PointCoord * 2.0 - 1.0;
          float r = length(p), shape;
          if (vLook.x < 0.5) shape = smoothstep(1.0, 0.2, r);
          else if (vLook.x < 1.5) {
            // Puffs erode from their edges as they age.
            float a = vLook.y * 6.283 + vLook.z * 0.8;
            vec2 q = mat2(cos(a), sin(a), -sin(a), cos(a)) * p;
            float n = texture2D(uNoise, q * 0.16 + vLook.y).a;
            shape = smoothstep(1.0, 0.1, r) * smoothstep(0.30 + vLook.z * 0.22, 0.72, n + (1.0 - r) * 0.28);
          } else if (vLook.x < 2.5) {
            float a = vLook.y * 3.14;
            vec2 q = abs(mat2(cos(a), sin(a), -sin(a), cos(a)) * p);
            shape = (0.05 / (0.05 + q.x * q.y * 9.0)) * smoothstep(1.0, 0.0, r) * 1.5;
          } else if (vLook.x > 3.5) {
            // Wide at the root and drawn to a tip that wavers; torn from the edges as it burns out.
            float y = 0.5 - 0.5 * p.y, sway = (texture2D(uNoise, vec2(y * 0.35 - vLook.z * 0.5, vLook.y)).a - 0.5) * 1.3 * y;
            float body = 1.0 - abs(p.x + sway) / (0.72 * pow(max(1.0 - y, 0.0), 0.75) + 0.03);
            float n = texture2D(uNoise, p * 0.22 + vec2(vLook.y, vLook.z * 0.5 + vLook.y)).a;
            shape = smoothstep(0.0, 0.5, body - vLook.z * 0.5 + (n - 0.5) * 1.1) * smoothstep(0.0, 0.18, y);
            float heat = clamp(body * 1.2 - y * 0.6 - vLook.z * 0.5, 0.0, 1.0);
            gl_FragColor = vColor * shape * vec4(1.0, 0.55 + 1.15 * heat, 0.5 + 3.2 * heat * heat, 1.0);
            return;
          } else {
            shape = smoothstep(0.62, 0.42, r) * (0.55 + 0.45 * r) + smoothstep(0.26, 0.05, length(p - vec2(-0.18, -0.2)));
          }
          // Colours are given in display space; converting after premultiplying would wash them out.
          gl_FragColor = vColor * shape;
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
    const { spread = 0, scatter = 1, life = 0.8, size = 0.2, grow = 0.5, gravity = 0, color = [1, 1, 1], alpha = 0.8, glow = 0, look = 'dot' } = o;
    const kind = LOOKS.indexOf(look) * 2 + Math.min(glow, 1);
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
      this.d[i] = life * k; this.d[i + 1] = size * (0.6 + Math.random() * 0.8); this.d[i + 2] = grow; this.d[i + 3] = kind;
    }
    this.dirty = true;
  }

  update(dt: number) {
    this.time.value += dt;
    if (this.dirty) for (const t of this.attrs) t.needsUpdate = true;
    this.dirty = false;
  }
}
