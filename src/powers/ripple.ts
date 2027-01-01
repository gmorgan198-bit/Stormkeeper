import { BufferAttribute, BufferGeometry, DoubleSide, Mesh, Scene, ShaderMaterial, Vector3 } from 'three';
import { clamp, smoothstep } from '../core/math';
import { terrainHeight } from '../world/layout';
import { BODY } from './breaker';
import type { ElementWorld } from './shared';

const AROUND = 56, UP = 9, LIFE = 0.95;

/** A low wall of water that bursts outward in a circle, curls over and falls. Also worn by the wind as a skirt of dust. */
export class Ripples {
  private list: { mesh: Mesh<BufferGeometry, ShaderMaterial>; age: number; at: Vector3; reach: number; wet: boolean }[];

  constructor(scene: Scene, private w: ElementWorld) {
    const g = new BufferGeometry(), pos: number[] = [], idx: number[] = [];
    for (let i = 0; i <= AROUND; i++) for (let j = 0; j <= UP; j++) { pos.push(i / AROUND, j / UP, 0); if (i < AROUND && j < UP) { const a = i * (UP + 1) + j; idx.push(a, a + UP + 1, a + 1, a + 1, a + UP + 1, a + UP + 2); } }
    g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3)); g.setIndex(idx);
    this.list = [0, 1, 2].map(() => {
      const mesh = new Mesh(g, new ShaderMaterial({
        transparent: true, side: DoubleSide, uniforms: { ...w.water.uniforms, uAt: { value: new Vector3() }, uAge: { value: 0 }, uReach: { value: 1 }, uWet: { value: 1 }, uLow: { value: new Float32Array(16) } },
        vertexShader: `uniform vec3 uAt; uniform float uAge; uniform float uReach; uniform float uLow[16]; uniform sampler2D uDetail; varying vec3 vW; varying vec3 vN; varying vec3 vF;
          vec3 wall(float u, float v) {
            float a = u * 6.28318, n = textureLod(uDetail, vec2(u * 2.0, uAge * 0.15), 0.0).a, run = 1.0 - pow(max(1.0 - uAge, 0.0), 2.6), r = 0.5 + uReach * run * (0.93 + 0.14 * n);
            float h = 2.1 * sin(3.1416 * pow(max(uAge, 0.0), 0.6)) * (0.55 + 0.9 * n), curl = smoothstep(0.15, 0.8, uAge), th = v * mix(1.2, 3.0, curl), b = h * 0.45;
            vec2 q = v < 0.4 ? vec2(-(0.4 - v) * 2.0 * (0.4 + run), h * smoothstep(0.0, 0.4, v)) : vec2(sin((th - 0.4) * 1.1) * b * 1.2, h - b + cos((th - 0.4) * 1.1) * b);
            float k = u * 16.0; int i = int(mod(floor(k), 16.0)), j = int(mod(floor(k) + 1.0, 16.0));
            return vec3(uAt.x + cos(a) * (r + q.x), mix(uLow[i], uLow[j], fract(k)) + q.y, uAt.z + sin(a) * (r + q.x));
          }
          void main() { float u = position.x, v = position.y; vec3 p = wall(u, v); vW = p; vN = normalize(cross(wall(u + 0.01, v) - p, wall(u, v + 0.03) - p) + 1e-5); vF = vec3(u, v, uAge); gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0); }`,
        fragmentShader: `precision highp float; varying vec3 vW; varying vec3 vN; varying vec3 vF; uniform float uWet; ${BODY}
          void main() {
            vec3 V = normalize(cameraPosition - vW), N = normalize(vN); if (dot(N, V) < 0.0) N = -N;
            // Threads drawn upward by the burst, torn into spray at the lip and thin at the foot.
            vec2 flow = vec2(vF.x * 70.0, vF.y * 2.0 - uTime * 3.0);
            float n = texture2D(uDetail, vec2(vF.x * 12.0, vF.y * 0.22 - uTime * 0.5)).a, m = texture2D(uDetail, vec2(vF.x * 7.0 + 0.3, vF.y * 0.35 - uTime * 0.35)).a;
            vec3 c = waterWall(N, V, flow, 0.8, clamp(smoothstep(0.52, 0.78, n + vF.y * 0.32 + vF.z * 0.16), 0.0, 1.0) * 0.92);
            c = mix(vec3(0.92, 0.95, 0.88) * (1.0 - uStorm * 0.35), c, uWet);
            float whole = m * 0.75 + n * 0.45 + 0.34 - vF.z * 0.42, a = smoothstep(vF.y * 0.55 + 0.05, vF.y * 0.55 + 0.25, whole - 0.25) * smoothstep(0.0, 0.34, vF.y - (0.5 - m) * 0.5) * smoothstep(1.0, 0.7, vF.z);
            a = mix(smoothstep(0.50, 0.72, texture2D(uDetail, vec2(vF.x * 5.0 + vF.y * 0.35 - uTime * 0.7, vF.y * 0.5)).a) * smoothstep(0.0, 0.3, vF.y) * smoothstep(1.0, 0.55, vF.y) * smoothstep(1.0, 0.4, vF.z) * 0.62, a * 0.93, uWet);
            gl_FragColor = vec4(c, a);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
      }));
      mesh.visible = false; mesh.frustumCulled = false; mesh.renderOrder = 5;
      scene.add(mesh);
      return { mesh, age: 9, at: new Vector3(), reach: 1, wet: true };
    });
  }

  fire(at: Vector3, reach: number, wet: boolean) {
    const r = this.list.reduce((a, b) => (a.age > b.age ? a : b)), u = r.mesh.material.uniforms, low = u.uLow!.value as Float32Array;
    r.age = 0; r.reach = reach; r.wet = wet; r.at.copy(at); r.mesh.visible = true;
    (u.uAt!.value as Vector3).copy(at); u.uReach!.value = reach; u.uWet!.value = wet ? 1 : 0; u.uAge!.value = 0;
    for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2, x = at.x + Math.cos(a) * reach * 0.8, z = at.z + Math.sin(a) * reach * 0.8; low[i] = clamp(Math.max(terrainHeight(x, z), this.w.waves.sample(x, z).y), at.y - 3, at.y + 2) - 0.1; }
  }
  reset() { for (const r of this.list) { r.age = 9; r.mesh.visible = false; } }

  update(dt: number) {
    for (const r of this.list) {
      if (!r.mesh.visible) continue;
      r.age += dt / LIFE; r.mesh.material.uniforms.uAge!.value = Math.min(1, r.age);
      if (r.age >= 1) { r.mesh.visible = false; continue; }
      const run = 1 - (1 - r.age) ** 2.6, low = r.mesh.material.uniforms.uLow!.value as Float32Array;
      for (let i = 0; i < 5; i++) {
        const k = Math.random(), a = k * Math.PI * 2, d = 0.5 + r.reach * run;
        v.set(r.at.x + Math.cos(a) * d, low[Math.floor(k * 16)]! + 0.4 + 1.4 * (1 - smoothstep(0.5, 1, r.age)), r.at.z + Math.sin(a) * d);
        if (r.wet && i % 3) this.w.particles.emit({ at: v, count: 2, velocity: v2.set(Math.cos(a) * 6, 4.5, Math.sin(a) * 6), scatter: 1.4, gravity: 12, life: 0.8, size: 0.14, look: 'drop', color: [0.82, 0.97, 1], alpha: 0.95 });
        else this.w.particles.emit({ at: v, count: 1, velocity: v2.set(Math.cos(a) * 4, 1.5, Math.sin(a) * 4), scatter: 0.8, life: 1.2, size: 1, grow: 1.5, look: 'mist', color: r.wet ? [0.93, 0.99, 1] : [0.84, 0.82, 0.7], alpha: 0.3 });
      }
    }
  }
}
const v = new Vector3(), v2 = new Vector3();
