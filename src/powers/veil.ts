import { BufferAttribute, BufferGeometry, Color, CustomBlending, DoubleSide, Mesh, OneFactor, OneMinusSrcAlphaFactor, Scene, ShaderMaterial, Vector3 } from 'three';
import { env } from '../world/sky';

const AROUND = 48, UP = 14;

/** What a veil looks like. wind: pale streaks racing round. dome: a skin of light. heat: tongues of glowing air. */
export type Weave = 'wind' | 'dome' | 'heat';
const WEAVES: Record<Weave, string> = {
  wind: `float a = texture2D(uNoise, vec2(vF.x * 2.0 - uTime * 0.85 + vF.y * 0.9, vF.y * 0.55 - uTime * 0.1)).a, b = texture2D(uNoise, vec2(vF.x * 4.0 - uTime * 1.5 + vF.y * 1.6, vF.y * 1.1)).a;
      float thread = smoothstep(0.46, 0.62, a) * 0.8 + smoothstep(0.52, 0.64, b) * 0.65; k = (thread + 0.1 + 0.3 * pow(max(1.0 - face, 0.0), 2.0)) * smoothstep(0.0, 0.12, vF.y) * smoothstep(1.0, 0.55, vF.y); c = mix(uColor, vec3(1.0), thread * 0.6) * (1.0 - uStorm * 0.25); solid = 0.9;`,
  dome: `float a = texture2D(uNoise, vec2(vF.x * 2.0 + uTime * 0.05, vF.y * 0.6 - uTime * 0.11)).a, star = smoothstep(0.70, 0.78, texture2D(uNoise, vec2(vF.x * 7.0 - uTime * 0.03, vF.y * 2.1 - uTime * 0.2)).a);
      float rim = pow(max(1.0 - face, 0.0), 2.2); k = rim * 0.85 + smoothstep(0.52, 0.72, a) * 0.16 + star * 0.9; c = mix(uColor, vec3(1.0, 0.95, 1.1), star) * 1.3; k *= smoothstep(1.0, 0.86, vF.y) + 0.15; solid = 0.28;`,
  heat: `float a = texture2D(uNoise, vec2(vF.x * 3.0 + vF.y * 0.2, vF.y * 0.5 - uTime * 0.7)).a, b = texture2D(uNoise, vec2(vF.x * 6.0, vF.y * 1.1 - uTime * 1.3)).a, n = a * 0.6 + b * 0.4;
      float tongue = smoothstep(0.34 + vF.y * 0.34, 0.60 + vF.y * 0.3, n); k = tongue * smoothstep(1.0, 0.4, vF.y); c = mix(uColor, vec3(1.0, 0.82, 0.36), smoothstep(0.5, 0.9, n - vF.y * 0.25 + 0.2)) * 1.25; solid = 0.25;`,
};

/** A standing skin of moving air or light round a place: narrow or wide at the foot, as wide as it likes at the top. */
export class Veil {
  readonly mesh: Mesh<BufferGeometry, ShaderMaterial>;
  private power = 0;
  constructor(scene: Scene, weave: Weave, color: number) {
    const g = new BufferGeometry(), pos: number[] = [], idx: number[] = [];
    for (let i = 0; i <= AROUND; i++) for (let j = 0; j <= UP; j++) { pos.push(i / AROUND, j / UP, 0); if (i < AROUND && j < UP) { const a = i * (UP + 1) + j; idx.push(a, a + UP + 1, a + 1, a + 1, a + UP + 1, a + UP + 2); } }
    g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3)); g.setIndex(idx);
    this.mesh = new Mesh(g, new ShaderMaterial({
      transparent: true, depthWrite: false, side: DoubleSide, blending: CustomBlending, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor,
      uniforms: { ...env, uAt: { value: new Vector3() }, uSize: { value: new Vector3(1, 1, 1) }, uPower: { value: 0 }, uColor: { value: new Color(color) } },
      vertexShader: `uniform vec3 uAt; uniform vec3 uSize; uniform float uTime; varying vec2 vF; varying vec3 vW; varying vec3 vN;
        vec3 skin(float u, float v) {
          float a = u * 6.283185;
          ${weave === 'dome' ? 'float t = v * 1.5708, r = uSize.x * cos(t), y = uSize.z * sin(t);' : 'float r = mix(uSize.x, uSize.y, pow(max(v, 0.0), 0.75)) * (1.0 + 0.06 * sin(a * 3.0 + uTime * 5.0 + v * 7.0)), y = v * uSize.z;'}
          return uAt + vec3(cos(a) * r, y, sin(a) * r);
        }
        void main() { vF = position.xy; vW = skin(vF.x, vF.y); vec3 n = cross(skin(vF.x + 0.01, vF.y) - vW, skin(vF.x, vF.y - 0.02) - vW); vN = n / max(length(n), 1e-5); gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0); }`,
      fragmentShader: `uniform sampler2D uNoise; uniform float uTime; uniform float uStorm; uniform float uPower; uniform vec3 uColor; varying vec2 vF; varying vec3 vW; varying vec3 vN;
        void main() {
          float face = abs(dot(vN, normalize(cameraPosition - vW))), k, solid; vec3 c;
          ${WEAVES[weave]}
          k = clamp(k * uPower, 0.0, 1.0);
          gl_FragColor = vec4(c, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          gl_FragColor = vec4(gl_FragColor.rgb * k, k * solid);
        }`,
    }));
    this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.renderOrder = 6;
    scene.add(this.mesh);
  }
  /** foot and top: radii. on: should be showing now. */
  update(dt: number, on: boolean, at: Vector3, foot: number, top: number, high: number) {
    this.power += ((on ? 1 : 0) - this.power) * (1 - Math.exp(-(on ? 6 : 8) * dt));
    this.mesh.visible = this.power > 0.02;
    const u = this.mesh.material.uniforms;
    u.uPower!.value = this.power;
    if (on) { (u.uAt!.value as Vector3).copy(at); (u.uSize!.value as Vector3).set(foot, top, high); }
  }
  reset() { this.power = 0; this.mesh.visible = false; }
}
