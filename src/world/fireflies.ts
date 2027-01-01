import { AdditiveBlending, BufferAttribute, BufferGeometry, Points, Scene, ShaderMaterial, Vector3 } from 'three';
import { CINDER } from './layout';
import { env } from './sky';
import { LIVING_GLSL } from './living';
import { SHORE_HALF } from './water';

const COUNT = 260;

/** Small lights over the grass at night. They live in a box that follows the eye, and are worked out on the GPU. */
export class Fireflies {
  private points: Points<BufferGeometry, ShaderMaterial>;
  constructor(scene: Scene, ground: { value: unknown }) {
    const seed = new Float32Array(COUNT * 3).map(() => Math.random()), g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(seed, 3));
    this.points = new Points(g, new ShaderMaterial({
      transparent: true, depthWrite: false, blending: AdditiveBlending,
      uniforms: { uTime: env.uTime, uNight: env.uNight, uStorm: env.uStorm, uLiving: env.uLiving, uShore: ground, uEye: { value: new Vector3() }, uScale: { value: 400 } },
      vertexShader: `uniform float uTime; uniform float uNight; uniform float uStorm; uniform vec3 uEye; uniform float uScale; uniform sampler2D uShore; varying float vA; varying float vWarm; ${LIVING_GLSL}
        void main() {
          vec2 box = vec2(64.0), xz = uEye.xz + box * (fract(position.xy + vec2(sin(uTime * 0.11 + position.z * 40.0), cos(uTime * 0.13 + position.x * 40.0)) * 0.02 - uEye.xz / box) - 0.5);
          float land = texture2D(uShore, xz / ${(SHORE_HALF * 2).toFixed(1)} + 0.5).r;
          vec3 p = vec3(xz.x, land + 0.5 + position.z * 2.2 + sin(uTime * 0.9 + position.x * 60.0) * 0.35, xz.y);
          float blink = smoothstep(0.1, 0.9, sin(uTime * (0.7 + position.y) + position.x * 90.0) * 0.5 + 0.5);
          vA = blink * uNight * (1.0 - smoothstep(0.3, 0.6, uStorm)) * smoothstep(1.6, 2.6, land) * smoothstep(20.0, 12.0, land) * smoothstep(32.0, 24.0, distance(xz, uEye.xz)) * (1.0 - livingAt(xz).b) * smoothstep(48.0, 56.0, distance(xz, vec2(${CINDER.x.toFixed(1)}, ${CINDER.z.toFixed(1)})));
          vWarm = position.z;
          vec4 mv = viewMatrix * vec4(p, 1.0); gl_Position = projectionMatrix * mv;
          gl_PointSize = vA < 0.01 ? 0.0 : uScale * 0.32 / max(0.5, -mv.z);
        }`,
      fragmentShader: `varying float vA; varying float vWarm;
        void main() { float r = length(gl_PointCoord * 2.0 - 1.0), c = exp(-r * r * 26.0) * 2.6 + 0.22 * pow(max(0.0, 1.0 - r), 2.0); gl_FragColor = vec4(mix(vec3(0.72, 1.0, 0.30), vec3(1.0, 0.82, 0.32), vWarm) * c * vA, 1.0);
          #include <colorspace_fragment>
        }`,
    }));
    this.points.frustumCulled = false; this.points.renderOrder = 5; scene.add(this.points);
  }
  update(eye: Vector3, scale: number) {
    this.points.visible = env.uNight.value > 0.3;
    this.points.material.uniforms.uEye!.value.copy(eye); this.points.material.uniforms.uScale!.value = scale;
  }
}
