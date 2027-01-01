import {
  BackSide, DirectionalLight, Fog, HemisphereLight, Mesh, Scene, ShaderMaterial, SphereGeometry, Vector3, Vector4, type Texture,
} from 'three';
import { damp, lerp } from '../core/math';
import { DAY, lightAt } from './clock';

/** Uniforms shared by the sky dome and by water reflections. */
export const env = {
  uSunDir: { value: new Vector3(-0.55, 0.42, 0.72).normalize() },
  uStorm: { value: 0 },
  uFlash: { value: 0 },
  /** 1 by night, and 1 while the sun is low. */
  uNight: { value: 0 },
  uDusk: { value: 0 },
  uTime: { value: 0 },
  /** Up to two whirlwinds: x, z, radius, strength. */
  uWhirl: { value: [new Vector4(0, 0, 1, 0), new Vector4(0, 0, 1, 0)] },
  /** The state of land and sea, from living.ts. */
  uLiving: { value: null as Texture | null },
  /** How the ground has been moved, torn and melted. */
  uGround: { value: null as Texture | null },
  /** How far the sea floor shows itself. */
  uBare: { value: 0 },
  uNoise: { value: null as Texture | null },
  /** Whoever the camera follows. */
  uSubject: { value: new Vector3() },
};

/** GLSL sky colour by direction, without clouds: cheap enough for reflections. */
export const SKY_GLSL = /* glsl */ `
uniform vec3 uSunDir; uniform float uStorm; uniform float uFlash; uniform float uNight; uniform float uDusk;
vec3 horizonColor() {
  vec3 c = mix(vec3(0.96, 0.76, 0.58), vec3(1.05, 0.50, 0.30), uDusk);
  return mix(mix(c, vec3(0.075, 0.145, 0.27), uNight), mix(vec3(0.25, 0.36, 0.42), vec3(0.045, 0.075, 0.12), uNight), uStorm);
}
vec3 skyColor(vec3 d) {
  float h = max(d.y, 0.0);
  vec3 top = mix(mix(vec3(0.045, 0.21, 0.50), vec3(0.10, 0.13, 0.40), uDusk), vec3(0.006, 0.016, 0.060), uNight);
  vec3 mid = mix(mix(vec3(0.27, 0.56, 0.74), vec3(0.62, 0.36, 0.52), uDusk), vec3(0.022, 0.058, 0.155), uNight);
  top = mix(top, vec3(0.035, 0.075, 0.14) * (1.0 - 0.7 * uNight), uStorm); mid = mix(mid, vec3(0.11, 0.18, 0.25) * (1.0 - 0.7 * uNight), uStorm);
  vec3 c = mix(horizonColor(), mid, smoothstep(0.0, 0.22, h));
  c = mix(c, top, smoothstep(0.12, 0.75, h));
  float s = max(dot(d, uSunDir), 0.0);
  vec3 halo = mix(vec3(1.0, 0.62, 0.30), vec3(1.25, 0.42, 0.14), uDusk) * (1.0 - smoothstep(0.35, 0.55, uNight)) + vec3(0.10, 0.17, 0.30) * smoothstep(0.55, 0.9, uNight);
  c += halo * (pow(max(s, 0.0), 6.0) * 0.22 + pow(max(s, 0.0), 48.0) * 0.45) * (1.0 - uStorm * 0.8);
  return c + vec3(0.55, 0.7, 0.9) * uFlash * (0.25 + 0.4 * h);
}`;
/** The same horizon for the fog, as [day, dusk, night, storm, stormy night]. */
const HORIZON = [[0.96, 0.76, 0.58], [1.05, 0.5, 0.3], [0.075, 0.145, 0.27], [0.25, 0.36, 0.42], [0.045, 0.075, 0.12]] as const;

export class Sky {
  sun = new DirectionalLight(0xffe2b8, 3.1);
  hemi = new HemisphereLight(0xbfe0ff, 0x8a7f68, 2.0);
  /** 0 calm, 1 full storm. Eases towards this. */
  target = 0.15;
  /** Time of day, from clock.ts. Starts in the morning. */
  hour = 0.26;
  /** Times faster than usual that the day passes. */
  haste = 1;
  private ray = new Vector3();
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
            c += mix(vec3(1.0, 0.85, 0.6), vec3(1.3, 0.55, 0.2), uDusk) * smoothstep(0.9988, 0.9994, s) * 4.0 * (1.0 - uStorm) * step(uNight, 0.5);
            if (uNight > 0.4) {
              float dark = smoothstep(0.5, 0.95, uNight) * (1.0 - uStorm);
              // The moon, with its seas
              vec3 side = normalize(cross(uSunDir, vec3(0.0, 1.0, 0.0))); vec2 m = vec2(dot(d, side), dot(d, cross(side, uSunDir))) / 0.052;
              float face = smoothstep(1.0, 0.93, length(m)) * step(0.0, dot(d, uSunDir)), sea = texture2D(uNoise, m * 0.16 + 0.35).a;
              // Stars turn slowly about the pole, in three sizes
              float w = uTime * 0.0035, cw = cos(w), sw = sin(w); vec3 q = vec3(d.x * cw - d.y * sw, d.x * sw + d.y * cw, d.z);
              vec3 stars = vec3(0.0);
              for (int i = 0; i < 2; i++) {
                float k = i == 0 ? 42.0 : 95.0; vec3 g = q * k, id = floor(g), h = fract(sin(vec3(dot(id, vec3(127.1, 311.7, 74.7)), dot(id, vec3(269.5, 183.3, 246.1)), dot(id, vec3(113.5, 271.9, 124.6)))) * 43758.5);
                float r = length(g - id - 0.25 - h * 0.5), on = step(i == 0 ? 0.90 : 0.86, h.x);
                stars += on * smoothstep(0.17, 0.0, r) * (i == 0 ? 2.4 : 1.0) * (0.65 + 0.35 * sin(uTime * (2.0 + h.y * 4.0) + h.z * 40.0)) * mix(vec3(0.7, 0.82, 1.0), vec3(1.0, 0.86, 0.7), h.y);
              }
              float band = exp(-pow(abs(dot(q, normalize(vec3(0.5, 0.45, -0.74))) * 3.4), 2.0)), cloud = texture2D(uNoise, q.xy * 0.55 + q.z * 0.2).a * 0.65 + texture2D(uNoise, q.zy * 1.5).a * 0.35;
              c += (stars * (1.0 + band) + vec3(0.10, 0.11, 0.24) * band * smoothstep(0.36, 0.72, cloud)) * dark * smoothstep(0.0, 0.16, d.y) * (1.0 - face);
              // Northern lights: curtains that hang and drift
              if (d.y > 0.06) {
                vec2 a = d.xz / (d.y + 0.35); float veil = texture2D(uNoise, a * 0.07 + uTime * 0.0022).a, fold = texture2D(uNoise, vec2(a.x * 0.30 + veil * 0.9, a.y * 0.05 - uTime * 0.004)).a;
                float curtain = smoothstep(0.48, 0.62, veil) * smoothstep(0.78, 0.62, veil) * (0.35 + 0.9 * smoothstep(0.4, 0.7, fold)) * smoothstep(0.35, -0.5, d.z) * smoothstep(0.06, 0.24, d.y);
                c += mix(vec3(0.05, 0.62, 0.42), vec3(0.34, 0.16, 0.62), smoothstep(0.25, 0.75, d.y)) * curtain * dark * 0.75;
              }
              c = mix(c, vec3(0.92, 0.95, 1.0) * (0.95 + 0.75 * sea), face * dark);
            }
            if (d.y > 0.01) {
              vec2 p = d.xz / (d.y + 0.16);
              float n = texture2D(uNoise, p * 0.055 + uTime * 0.0016).a * 0.62 + texture2D(uNoise, p * 0.17 - uTime * 0.0024).a * 0.38;
              float cover = mix(0.46, 0.34, uStorm);
              float m = smoothstep(cover, cover + 0.13, n) * smoothstep(0.01, 0.16, d.y);
              float lit = texture2D(uNoise, p * 0.055 + uTime * 0.0016 + uSunDir.xz * 0.02).a;
              vec3 cloud = mix(vec3(1.0, 0.93, 0.83), vec3(0.62, 0.62, 0.74), smoothstep(0.42, 0.66, lit));
              cloud = mix(cloud, mix(vec3(1.15, 0.56, 0.38), vec3(0.42, 0.26, 0.42), smoothstep(0.42, 0.66, lit)), uDusk * 0.85);
              cloud = mix(cloud, mix(vec3(0.11, 0.15, 0.25), vec3(0.03, 0.05, 0.11), smoothstep(0.42, 0.66, lit)), uNight);
              cloud = mix(cloud, (vec3(0.13, 0.18, 0.25) + (0.6 - lit) * 0.18) * (1.0 - 0.72 * uNight), uStorm);
              cloud += uFlash * vec3(0.6, 0.75, 1.0) * n;
              c = mix(c, cloud, m * mix(0.88, 0.66, uNight));
            }
            // Seen through shallow water, below the horizon is open sea, not sky.
            c = mix(c, mix(vec3(0.0, 0.16, 0.22), vec3(0.01, 0.06, 0.09), uStorm) * (1.0 - 0.75 * uNight), smoothstep(-0.03, -0.14, d.y));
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
    env.uSubject.value.copy(focus);
    env.uTime.value = time;
    env.uStorm.value += (this.target - env.uStorm.value) * damp(0.5, dt);
    env.uFlash.value *= Math.exp(-7 * dt);
    this.hour = (this.hour + (dt * this.haste) / DAY) % 1;
    const s = env.uStorm.value, f = env.uFlash.value, l = lightAt(this.hour), n = l.night, d = l.dusk;
    env.uSunDir.value.set(l.x, l.y, l.z); env.uNight.value = n; env.uDusk.value = d;
    // Shadows never stretch out to the horizon.
    this.ray.set(l.x, Math.max(l.y, 0.24), l.z).normalize();
    this.sun.intensity = (n < 0.5 ? 3.1 - 2.0 * s - 0.7 * d : 1.15 - 0.7 * s) * l.strength + f * 2.5;
    if (n < 0.5) this.sun.color.setRGB(1, 0.86 + 0.06 * s - 0.28 * d, 0.68 + 0.28 * s - 0.36 * d); else this.sun.color.setRGB(0.55, 0.66, 1);
    this.hemi.intensity = lerp(2.0 - 0.55 * s, 1.0 - 0.25 * s, n) + f * 2;
    this.hemi.color.setRGB(lerp(0.52, 0.16, n), lerp(0.745, 0.25, n), lerp(1, 0.84, n)); this.hemi.groundColor.setRGB(lerp(0.254, 0.05, n), lerp(0.212, 0.055, n), lerp(0.138, 0.15, n));
    const clear = (i: number) => lerp(lerp(HORIZON[0][i]!, HORIZON[1][i]!, d), HORIZON[2][i]!, n), tint = (i: number) => lerp(clear(i), lerp(HORIZON[3][i]!, HORIZON[4][i]!, n), s);
    this.fog.color.setRGB(tint(0), tint(1), tint(2));
    this.fog.near = 90 - 50 * s; this.fog.far = 520 - 140 * s;
    this.dome.position.copy(eye);
    // Snap the shadow box to whole texels so that shadow edges do not crawl.
    const t = 52 / 1024;
    this.sun.target.position.set(Math.round(focus.x / t) * t, focus.y, Math.round(focus.z / t) * t);
    this.sun.position.copy(this.sun.target.position).addScaledVector(this.ray, 70);
  }

  dispose() { this.scene.remove(this.dome); }
}
