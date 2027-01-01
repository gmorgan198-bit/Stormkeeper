import { BufferAttribute, BufferGeometry, DoubleSide, DynamicDrawUsage, Mesh, Scene, ShaderMaterial, Vector3 } from 'three';
import { clamp } from '../core/math';
import { terrainHeight } from '../world/layout';
import { env } from '../world/sky';
import { BODY } from './breaker';
import type { ElementWorld } from './shared';

const NODES = 26, SIDES = 12;
export type FlowKind = 'surge' | 'gale' | 'frost' | 'ember' | 'star';
interface Spec { speed: number; drop: number; drag: number; life: number; near: number; far: number }
/** far: radius at the end. Water keeps its shape and falls; breath and wind spread out and slow down. */
export const FLOWS: Record<FlowKind, Spec> = {
  surge: { speed: 27, drop: 11, drag: 0.15, life: 0.74, near: 0.13, far: 0.55 },
  gale: { speed: 34, drop: 0, drag: 1.5, life: 0.62, near: 0.3, far: 1.9 },
  frost: { speed: 23, drop: 1, drag: 1.5, life: 0.72, near: 0.14, far: 2 },
  ember: { speed: 25, drop: -3, drag: 1.3, life: 0.66, near: 0.12, far: 1.25 },
  star: { speed: 62, drop: 0, drag: 0, life: 0.27, near: 0.15, far: 0.42 },
};
interface Node { p: Vector3; v: Vector3; age: number; r: number; on: boolean }

/**
 * A stream that leaves the hand and keeps going. Each slice flies on by itself, so sweeping the hand bends the whole
 * stream like a hose, and letting go sends the tail of it on its way.
 */
export class Flow {
  /** Furthest slice still in flight, or where the stream meets something. */
  readonly tip = new Vector3();
  /** It struck ground, sea or a body this step. */
  struck = false;
  private nodes: Node[] = Array.from({ length: NODES }, () => ({ p: new Vector3(), v: new Vector3(), age: 99, r: 0, on: false }));
  private pos = new BufferAttribute(new Float32Array(NODES * (SIDES + 1) * 3), 3);
  private nor = new BufferAttribute(new Float32Array(NODES * (SIDES + 1) * 3), 3);
  private dat = new BufferAttribute(new Float32Array(NODES * (SIDES + 1) * 3), 3);
  private mesh: Mesh<BufferGeometry, ShaderMaterial>;
  private wait = 0;
  private run = 0;
  private power = 0;
  private spec: Spec;

  constructor(scene: Scene, private w: ElementWorld, readonly kind: FlowKind) {
    this.spec = FLOWS[kind];
    const g = new BufferGeometry(), idx: number[] = [];
    for (let i = 0; i < NODES - 1; i++) for (let j = 0; j < SIDES; j++) { const a = i * (SIDES + 1) + j, b = a + SIDES + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); }
    g.setAttribute('position', this.pos.setUsage(DynamicDrawUsage)); g.setAttribute('normal', this.nor.setUsage(DynamicDrawUsage)); g.setAttribute('aFlow', this.dat.setUsage(DynamicDrawUsage)); g.setIndex(idx);
    const vertex = `attribute vec3 aFlow; varying vec3 vW; varying vec3 vN; varying vec3 vF;
      void main() { vW = position; vN = normal; vF = aFlow; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`;
    const water = `precision highp float; varying vec3 vW; varying vec3 vN; varying vec3 vF; ${BODY}
      void main() {
        vec3 V = normalize(cameraPosition - vW), N = normalize(vN); if (dot(N, V) < 0.0) N = -N;
        vec2 flow = vec2(vF.y * 3.0, vF.z * 0.9);
        // Long threads of white water, more of them the further it has flown.
        float n = texture2D(uDetail, vec2(vF.y * 1.0 + vF.z * 0.006, vF.z * 0.022)).a * 0.6 + texture2D(uDetail, vec2(vF.y * 3.0 - vF.z * 0.01, vF.z * 0.05 + 0.4)).a * 0.4;
        float s = texture2D(uDetail, vec2(vF.y * 1.0, vF.z * 0.045)).a, rim = pow(max(1.0 - abs(dot(N, V)), 0.0), 2.0);
        vec3 c = waterWall(N, V, flow, 0.8, clamp(smoothstep(0.43, 0.56, n + rim * 0.08 + vF.x * 0.10), 0.0, 1.0) * 0.9);
        // Whole at the hand, torn apart by the time it arrives.
        float a = smoothstep(1.0, 0.85, vF.x) * smoothstep(0.30 + 0.28 * vF.x * vF.x, 0.52, s + 0.28 - rim * 0.1 * vF.x);
        gl_FragColor = vec4(c + vec3(0.02, 0.14, 0.15), a * 0.94);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`;
    const air = `varying vec3 vW; varying vec3 vN; varying vec3 vF; uniform float uTime; uniform float uStorm; uniform sampler2D uNoise;
      void main() {
        vec3 V = normalize(cameraPosition - vW); float face = abs(dot(normalize(vN), V));
        ${kind === 'ember' ? `
        // White at the hand, then gold, then red tongues that tear away.
        float a = texture2D(uNoise, vec2(vF.y * 1.0 + vF.z * 0.012, vF.z * 0.05)).a, b = texture2D(uNoise, vec2(vF.y * 2.0 - vF.z * 0.03 + 0.4, vF.z * 0.13)).a, n = a * 0.62 + b * 0.38;
        float heat = 1.25 - vF.x * 1.05 + (n - 0.5) * 1.5 - (1.0 - face) * 0.35;
        vec3 c = mix(vec3(0.62, 0.03, 0.0), vec3(1.0, 0.16, 0.01), smoothstep(0.0, 0.4, heat)); c = mix(c, vec3(1.0, 0.50, 0.03), smoothstep(0.35, 0.85, heat)); c = mix(c, vec3(1.0, 0.90, 0.50), smoothstep(0.9, 1.35, heat));
        float d = 1.15 * smoothstep(0.22 + vF.x * 0.2, 0.42 + vF.x * 0.08, n + 0.16 * (1.0 - vF.x)) * smoothstep(0.05, 0.6, face);` : kind === 'star' ? `
        // A hard bright thread in a sleeve of slow violet light, with sparks of white running along it.
        float n = texture2D(uNoise, vec2(vF.y * 1.0 + vF.z * 0.03, vF.z * 0.03)).a, glint = smoothstep(0.64, 0.78, texture2D(uNoise, vec2(vF.y * 2.0, vF.z * 0.12)).a), core = smoothstep(0.5, 0.85, face);
        vec3 c = mix(vec3(0.42, 0.10, 1.25), vec3(1.9, 1.7, 2.4), clamp(core + glint, 0.0, 1.0));
        float d = (0.25 + 0.6 * smoothstep(0.35, 0.6, n)) * smoothstep(0.0, 0.5, face) + core + glint;` : kind === 'frost' ? `
        float a = texture2D(uNoise, vec2(vF.y * 0.5 + vF.z * 0.010, vF.z * 0.035)).a, b = texture2D(uNoise, vec2(vF.y * 1.0 - vF.z * 0.02 + 0.4, vF.z * 0.085)).a, n = a * 0.6 + b * 0.4;
        float glint = smoothstep(0.66, 0.80, texture2D(uNoise, vec2(vF.y * 3.0, vF.z * 0.30)).a);
        vec3 c = mix(vec3(0.42, 0.78, 0.95), vec3(0.95, 0.99, 1.0), smoothstep(0.40, 0.66, n) + 0.25 * vF.x) * (1.0 - uStorm * 0.2) + glint * 0.6;
        float d = (0.24 + 0.76 * smoothstep(0.34, 0.58, n)) * smoothstep(0.0, 0.5, face) * mix(0.95, 0.5, vF.x);` : `
        // Threads of air wound round the stream.
        float wind = vF.y * 2.0 + vF.z * 0.11, a = texture2D(uNoise, vec2(wind, vF.z * 0.012)).a, b = texture2D(uNoise, vec2(wind * 2.0 + vF.z * 0.05, vF.z * 0.02 + 0.3)).a;
        float thread = smoothstep(0.45, 0.58, a) * 0.8 + smoothstep(0.52, 0.64, b) * 0.7;
        vec3 c = mix(vec3(0.66, 0.86, 0.78), vec3(1.0), thread) * (1.0 - uStorm * 0.2);
        float d = (0.12 + thread) * smoothstep(0.0, 0.25, face);`}
        gl_FragColor = vec4(c, clamp(d * smoothstep(0.0, ${kind === 'star' ? '0.01' : '0.06'}, vF.x) * smoothstep(1.0, ${kind === 'star' ? '0.9' : '0.62'}, vF.x), 0.0, ${kind === 'star' ? '1.0' : '0.92'}));
        ${kind === 'ember' ? '' : '#include <tonemapping_fragment>'}
        #include <colorspace_fragment>
      }`;
    this.mesh = new Mesh(g, new ShaderMaterial({ transparent: true, depthWrite: kind === 'surge', side: DoubleSide, uniforms: { ...w.water.uniforms, ...env, uDetail: { value: w.detail } }, vertexShader: vertex, fragmentShader: kind === 'surge' ? water : air }));
    this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.renderOrder = 5;
    scene.add(this.mesh);
  }

  reset() { for (const n of this.nodes) { n.age = 99; n.on = false; } this.power = 0; this.mesh.visible = false; }
  get live() { return this.nodes[0]!.age < this.spec.life || this.power > 0; }

  /** from and dir place the hand; on: still pouring. stop says whether a body blocks a point, given the stream's width there. */
  update(dt: number, from: Vector3, dir: Vector3, on: boolean, stop: (p: Vector3, r: number) => boolean) {
    const s = this.spec, { nodes } = this, gap = s.life / (NODES - 2);
    this.power = clamp(this.power + (on ? dt * 9 : -dt * 9), 0, 1); this.run += dt * s.speed; this.struck = false;
    for (this.wait += dt; this.wait > gap; this.wait -= gap) {
      const n = nodes.pop()!;
      n.p.copy(from); n.v.copy(dir).multiplyScalar(s.speed); n.age = 0; n.r = s.near; n.on = on;
      nodes.unshift(n);
    }
    for (const n of nodes) {
      if (n.age > s.life) continue;
      n.age += dt; n.v.y -= s.drop * dt; n.v.multiplyScalar(Math.exp(-s.drag * dt)); n.p.addScaledVector(n.v, dt);
      n.r = s.near + (s.far - s.near) * (n.age / s.life) ** 0.85;
    }
    const first = nodes[0]!;
    if (on) { first.p.copy(from); first.age = Math.min(first.age, 0.001); first.r = s.near; }
    // Follow it outward until something is in the way.
    let end = -1, alive = -1;
    for (let i = 0; i < NODES; i++) {
      const n = nodes[i]!;
      if (n.age > s.life || !n.on) continue;
      alive = i;
      const floor = Math.max(terrainHeight(n.p.x, n.p.z), this.w.waves.sample(n.p.x, n.p.z).y), low = n.p.y < floor + 0.05;
      if (low || stop(n.p, n.r)) { end = i; if (low) n.p.y = floor + 0.05; break; }
    }
    this.mesh.visible = alive > 0;
    if (alive < 0) return;
    const last = end < 0 ? alive : end;
    this.struck = end >= 0; this.tip.copy(nodes[last]!.p);
    for (let i = 0; i < NODES; i++) {
      const n = nodes[Math.min(i, last)]!, a = nodes[Math.max(0, Math.min(i, last) - 1)]!, b = nodes[Math.min(last, i + 1)]!;
      t.subVectors(b.p, a.p); if (t.lengthSq() < 1e-6) t.copy(dir); t.normalize();
      x.crossVectors(t, UP).normalize(); y.crossVectors(x, t);
      const u = n.age / s.life, ripple = this.kind === 'surge' ? 1 + 0.13 * Math.sin(i * 1.7 - this.run * 0.9) : 1, r = n.on ? n.r * ripple * (this.kind === 'surge' ? 0.5 + 0.5 * this.power : 1) : 0;
      for (let j = 0; j <= SIDES; j++) {
        const q = (j / SIDES) * Math.PI * 2, c = Math.cos(q), d = Math.sin(q), k = i * (SIDES + 1) + j;
        this.nor.setXYZ(k, x.x * c + y.x * d, x.y * c + y.y * d, x.z * c + y.z * d);
        this.pos.setXYZ(k, n.p.x + this.nor.getX(k) * r, n.p.y + this.nor.getY(k) * r, n.p.z + this.nor.getZ(k) * r);
        this.dat.setXYZ(k, Math.max(u, i >= last && !this.struck ? 1 : 0), j / SIDES, n.age * s.speed - this.run);
      }
    }
    this.pos.needsUpdate = this.nor.needsUpdate = this.dat.needsUpdate = true;
  }
  /** Calls f with a few places along the stream. */
  along(f: (p: Vector3, r: number) => void) { for (let i = 3; i < NODES; i += 4) { const n = this.nodes[i]!; if (n.on && n.age < this.spec.life) { f(n.p, n.r); if (n.p.distanceToSquared(this.tip) < 0.01) return; } } }
}
const UP = new Vector3(0, 1, 0.001), t = new Vector3(), x = new Vector3(), y = new Vector3();
