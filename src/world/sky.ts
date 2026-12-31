import {
  BackSide, Color, DirectionalLight, Fog, HemisphereLight, Mesh, Scene, ShaderMaterial, SphereGeometry, Vector3, Vector4, type Texture,
} from 'three';
import { damp } from '../core/math';

/** Uniforms shared by the sky dome and by water reflections. */
export const env = {
  uSunDir: { value: new Vector3(-0.55, 0.42, 0.72).normalize() },
  uStorm: { value: 0 },
  uFlash: { value: 0 },
  uTime: { value: 0 },
  /** Up to two whirlwinds: x, z, radius, strength. */
  uWhirl: { value: [new Vector4(0, 0, 1, 0), new Vector4(0, 0, 1, 0)] },
  /** Frozen ground: centre x, z, how far the frost has run from its caster, strength. Then where the caster stood. */
  uFrost: { value: [new Vector4(), new Vector4()] },
  uFrostFrom: { value: [new Vector4(), new Vector4()] },
  uNoise: { value: null as Texture | null },
};

/** GLSL sky colour by direction, without clouds: cheap enough for reflections. */
export const SKY_GLSL = /* glsl */ `
uniform vec3 uSunDir; uniform float uStorm; uniform float uFlash;
vec3 horizonColor() { return mix(vec3(0.96, 0.76, 0.58), vec3(0.25, 0.36, 0.42), uStorm); }
vec3 skyColor(vec3 d) {
  float h = max(d.y, 0.0);
  vec3 top = mix(vec3(0.045, 0.21, 0.50), vec3(0.035, 0.075, 0.14), uStorm);
  vec3 mid = mix(vec3(0.27, 0.56, 0.74), vec3(0.11, 0.18, 0.25), uStorm);
  vec3 c = mix(horizonColor(), mid, smoothstep(0.0, 0.22, h));
  c = mix(c, top, smoothstep(0.12, 0.75, h));
  float s = max(dot(d, uSunDir), 0.0);
  c += vec3(1.0, 0.62, 0.30) * (pow(s, 6.0) * 0.22 + pow(s, 48.0) * 0.45) * (1.0 - uStorm * 0.8);
  return c + vec3(0.55, 0.7, 0.9) * uFlash * (0.25 + 0.4 * h);
}`;

export class Sky {
  sun = new DirectionalLight(0xffe2b8, 3.1);
  hemi = new HemisphereLight(0xbfe0ff, 0x8a7f68, 2.0);
  /** 0 calm, 1 full storm. Eases towards this. */
  target = 0.15;
  private dome: Mesh;
  private fog = new Fog(0xffffff, 90, 520);

  constructor(private scene: Scene, noise: Texture, shadows: boolean) {
    env.uNoise.value = noise;
    env.uStorm.value = this.target;
    this.dome = new Mesh(
      new SphereGeometry(700, 32, 20),
      new ShaderMaterial({
        side: BackSide, depthWrite: false, fog: false, uniforms: env,
        vertexShader: `varying vec3 vDir; void main() { vDir = position; gl_Position = (projectionMatrix * modelViewMatrix * vec4(position, 1.0)).xyww; }`,
        fragmentShader: `precision highp float; varying vec3 vDir; uniform float uTime; uniform sampler2D uNoise; ${SKY_GLSL}
          void main() {
            vec3 d = normalize(vDir);
            vec3 c = skyColor(d);
            float s = max(dot(d, uSunDir), 0.0);
            c += vec3(1.0, 0.85, 0.6) * smoothstep(0.9988, 0.9994, s) * 3.0 * (1.0 - uStorm);
            if (d.y > 0.01) {
              vec2 p = d.xz / (d.y + 0.16);
              float n = texture2D(uNoise, p * 0.055 + uTime * 0.0016).a * 0.62 + texture2D(uNoise, p * 0.17 - uTime * 0.0024).a * 0.38;
              float cover = mix(0.46, 0.34, uStorm);
              float m = smoothstep(cover, cover + 0.13, n) * smoothstep(0.01, 0.16, d.y);
              float lit = texture2D(uNoise, p * 0.055 + uTime * 0.0016 + uSunDir.xz * 0.02).a;
              vec3 cloud = mix(vec3(1.0, 0.93, 0.83), vec3(0.62, 0.62, 0.74), smoothstep(0.42, 0.66, lit));
              cloud = mix(cloud, vec3(0.13, 0.18, 0.25) + (0.6 - lit) * 0.18, uStorm);
              cloud += uFlash * vec3(0.6, 0.75, 1.0) * n;
              c = mix(c, cloud, m * 0.88);
            }
            // Seen through shallow water, below the horizon is open sea, not sky.
            c = mix(c, mix(vec3(0.0, 0.16, 0.22), vec3(0.01, 0.06, 0.09), uStorm), smoothstep(-0.03, -0.14, d.y));
            gl_FragColor = vec4(c, 1.0);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
      }),
    );
    this.dome.renderOrder = -10;
    this.dome.frustumCulled = false;
    scene.add(this.dome, this.sun, this.sun.target, this.hemi);
    scene.fog = this.fog;
    this.setShadows(shadows);
    const cam = this.sun.shadow.camera;
    cam.left = cam.bottom = -26; cam.right = cam.top = 26; cam.near = 1; cam.far = 140;
    this.sun.shadow.mapSize.set(1024, 1024);
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.05;
  }

  setShadows(on: boolean) { this.sun.castShadow = on; }

  flash(strength = 1) { env.uFlash.value = Math.max(env.uFlash.value, strength); }

  update(dt: number, time: number, focus: Vector3, eye: Vector3) {
    env.uTime.value = time;
    env.uStorm.value += (this.target - env.uStorm.value) * damp(0.5, dt);
    env.uFlash.value *= Math.exp(-7 * dt);
    const s = env.uStorm.value, f = env.uFlash.value;
    this.sun.intensity = 3.1 - 2.0 * s + f * 2.5;
    this.sun.color.setRGB(1, 0.86 + 0.06 * s, 0.68 + 0.28 * s);
    this.hemi.intensity = 2.0 - 0.55 * s + f * 2;
    this.fog.color.copy(tmp.setRGB(0.96 - 0.71 * s, 0.76 - 0.40 * s, 0.58 - 0.16 * s));
    this.fog.near = 90 - 50 * s; this.fog.far = 520 - 140 * s;
    this.dome.position.copy(eye);
    // Snap the shadow box to whole texels so that shadow edges do not crawl.
    const t = 52 / 1024;
    this.sun.target.position.set(Math.round(focus.x / t) * t, focus.y, Math.round(focus.z / t) * t);
    this.sun.position.copy(this.sun.target.position).addScaledVector(env.uSunDir.value, 70);
  }

  dispose() { this.scene.remove(this.dome); }
}
const tmp = new Color();
