import { BufferAttribute, BufferGeometry, DoubleSide, Group, Mesh, ShaderMaterial } from 'three';
import { BODY } from './breaker';
import type { ElementWorld } from './shared';

const STREAMS = 7;
/** Ropes of water that a whirlwind draws up out of the sea and carries: tubes laid along spirals in the shader. */
export function waterRopes(parent: Group, w: ElementWorld, axis: string, height: number) {
  const pos: number[] = [], idx: number[] = [], S = 44, A = 6;
  for (let k = 0; k < STREAMS; k++) for (let i = 0; i <= S; i++) for (let j = 0; j <= A; j++) {
    pos.push(i / S, j / A, k);
    if (i < S && j < A) { const a = pos.length / 3 - 1; idx.push(a, a + A + 1, a + 1, a + 1, a + A + 1, a + A + 2); }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3)); g.setIndex(idx);
  const mesh = new Mesh(g, new ShaderMaterial({
    transparent: true, side: DoubleSide, uniforms: { ...w.water.uniforms, uLoad: { value: 0 }, uCold: { value: 0 } },
    vertexShader: `uniform float uLoad; uniform float uTime; varying vec3 vW; varying vec3 vN; varying vec2 vS; ${axis}
      vec3 rope(float s, float k) {
        float tall = (0.45 + 0.5 * fract(k * 0.618 + 0.2)) * uLoad, h = s * tall;
        float a = k * 0.8976 + h * (9.0 + mod(k, 3.0)) - uTime * (6.2 - mod(k, 2.0) * 0.9);
        float r = 0.55 + 2.3 * exp(-h * 13.0) + pow(max(h, 0.0), 1.5) * 3.6 + 0.16 * sin(h * 23.0 - uTime * 5.0 + k * 2.0);
        vec2 c = axis(h, uTime);
        return vec3(cos(a) * r + c.x, h * ${height.toFixed(1)} - 2.2 * exp(-h * 16.0), -sin(a) * r + c.y);
      }
      void main() {
        float s = position.x, k = position.z;
        vec3 c = rope(s, k), tan = normalize(rope(s + 0.01, k) - c + 1e-5);
        vec3 x = normalize(cross(tan, vec3(0.0, 1.0, 0.13))), y = cross(x, tan);
        float an = position.y * 6.2832, bulge = 0.75 + 0.45 * sin(s * 26.0 - uTime * 11.0 + k * 2.3) + 0.2 * sin(s * 61.0 - uTime * 17.0);
        float r = (0.20 + 0.30 * exp(-s * 5.0)) * bulge * (1.0 - s * 0.6) * smoothstep(1.0, 0.86, s) * smoothstep(0.05, 0.4, uLoad);
        vN = x * cos(an) + y * sin(an);
        vec4 w = modelMatrix * vec4(c + vN * r, 1.0);
        vW = w.xyz; vS = vec2(s, position.y + k);
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: `precision highp float; varying vec3 vW; varying vec3 vN; varying vec2 vS; uniform float uLoad; uniform float uCold; ${BODY}
      void main() {
        vec3 V = normalize(cameraPosition - vW), N = normalize(vN); if (dot(N, V) < 0.0) N = -N;
        vec2 flow = vec2(vS.y * 4.0, vS.x * 16.0 - uTime * 7.0);
        float t = texture2D(uDetail, flow * vec2(0.12, 0.05)).b;
        vec3 c = waterWall(N, V, flow, 0.35, smoothstep(0.5, 0.95, t + vS.x * 0.35 + pow(max(1.0 - max(dot(N, V), 0.0), 0.0), 3.0) * 0.4) * 0.8);
        c = mix(c, vec3(0.80, 0.94, 1.0), uCold * 0.7);
        gl_FragColor = vec4(c, 0.9 * smoothstep(1.0, 0.7, vS.x + (t - 0.4) * 0.3) * smoothstep(0.03, 0.25, uLoad));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }));
  mesh.visible = false; mesh.frustumCulled = false; mesh.renderOrder = 4;
  parent.add(mesh);
  return mesh;
}
