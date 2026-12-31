import { BufferAttribute, BufferGeometry, LineSegments, NormalBlending, Scene, ShaderMaterial, Vector3 } from 'three';
import { env } from './sky';

const COUNT = 700;

/** Rain in a box that follows the camera. Positions are computed on the GPU and stay fixed in the world. */
export class Rain {
  private lines: LineSegments<BufferGeometry, ShaderMaterial>;
  density = 1;

  constructor(scene: Scene) {
    const seed = new Float32Array(COUNT * 2 * 3), end = new Float32Array(COUNT * 2);
    for (let i = 0; i < COUNT; i++) {
      const s = [Math.random(), Math.random(), Math.random()];
      seed.set([...s, ...s], i * 6); end[i * 2 + 1] = 1;
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(seed, 3));
    g.setAttribute('aEnd', new BufferAttribute(end, 1));
    this.lines = new LineSegments(g, new ShaderMaterial({
      transparent: true, depthWrite: false, blending: NormalBlending,
      uniforms: { uTime: env.uTime, uStorm: env.uStorm, uEye: { value: new Vector3() } },
      vertexShader: `attribute float aEnd; uniform float uTime; uniform vec3 uEye; varying float vA;
        const vec3 box = vec3(30.0, 18.0, 30.0); const vec3 fall = vec3(7.0, -27.0, -4.0);
        void main() {
          vec3 p = uEye + box * (fract(position + fall * uTime / box - uEye / box) - 0.5);
          p -= fall * 0.022 * aEnd;
          vA = (1.0 - aEnd) * smoothstep(15.0, 8.0, length(p - uEye));
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: 'varying float vA; uniform float uStorm; void main() { gl_FragColor = vec4(0.72, 0.83, 0.92, vA * 0.55 * smoothstep(0.45, 0.8, uStorm)); }',
    }));
    this.lines.frustumCulled = false; this.lines.renderOrder = 6;
    scene.add(this.lines);
  }
  update(eye: Vector3) {
    const s = env.uStorm.value;
    this.lines.visible = s > 0.45;
    this.lines.geometry.setDrawRange(0, Math.floor(COUNT * this.density * Math.min(1, (s - 0.4) * 2)) * 2);
    this.lines.material.uniforms.uEye!.value.copy(eye);
  }
}
