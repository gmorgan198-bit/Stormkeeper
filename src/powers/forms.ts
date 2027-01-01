import { BufferAttribute, CustomBlending, IcosahedronGeometry, Mesh, MeshLambertMaterial, OneFactor, OneMinusSrcAlphaFactor, Scene, ShaderMaterial, Vector3, type BufferGeometry, type IUniform, type Object3D, type Texture } from 'three';
import { damp, fbm, noise2 } from '../core/math';
import { SKY_GLSL, env } from '../world/sky';
import { girth, type Matter } from './matter';

/** Flat faces that cut a ball into a block of ice: a direction, and how far out each one lies. */
const CUTS = Array.from({ length: 13 }, (_, i) => { const y = 1 - (2 * (i + 0.5)) / 13, r = Math.sqrt(1 - y * y), a = i * 2.399963; return `vec4(${(Math.cos(a) * r).toFixed(3)}, ${y.toFixed(3)}, ${(Math.sin(a) * r).toFixed(3)}, ${(0.78 + 0.2 * noise2(i * 1.7 + 3, 5)).toFixed(3)})`; });
const TAIL = '\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n';

/** The look of a whole thing held in the hand. Changes run through it rather than swapping one picture for another. */
export class Forms {
  private rock: Mesh;
  private orb: Mesh<BufferGeometry, ShaderMaterial>;
  private blaze: Mesh<BufferGeometry, ShaderMaterial>;
  private u: Record<'uHeat' | 'uRime' | 'uGlass' | 'uWet' | 'uCharge' | 'uFreeze' | 'uSpin' | 'uShow', IUniform<number>> = { uHeat: { value: 0 }, uRime: { value: 0 }, uGlass: { value: 0 }, uWet: { value: 0 }, uCharge: { value: 0 }, uFreeze: { value: 0 }, uSpin: { value: 0 }, uShow: { value: 0 } };
  private look = { uFire: { value: 1 }, uSpark: { value: 0 }, uWind: { value: 0 } };
  private scale = 0;
  private last: Object3D | null = null;
  private turn = 0;

  constructor(scene: Scene, grain: Texture) {
    const ball = new IcosahedronGeometry(1, 5), p = ball.attributes.position!, c = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = 0.74 + 0.5 * fbm(x * 1.5 + y * 1.1 + 7, z * 1.5 - y * 0.8 + 7, 3); p.setXYZ(i, x * k * 1.08, y * k * 0.94, z * k); }
    for (let i = 0; i < p.count; i += 3) { const n = noise2(p.getX(i) * 4 + 9, p.getZ(i) * 4 + p.getY(i) * 3 + 9); for (let j = 0; j < 3; j++) c.set([0.30 + 0.26 * n, 0.265 + 0.235 * n, 0.225 + 0.20 * n], (i + j) * 3); }
    ball.setAttribute('color', new BufferAttribute(c, 3)); ball.computeVertexNormals();
    const stone = new MeshLambertMaterial({ vertexColors: true, map: grain });
    stone.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, this.u, { uNoise: env.uNoise, uTime: env.uTime });
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vP;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvP = position;');
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vP; uniform sampler2D uNoise; uniform float uTime; uniform float uHeat; uniform float uRime; uniform float uGlass; uniform float uWet; uniform float uCharge;')
        .replace('#include <color_fragment>', `#include <color_fragment>
          vec3 side = abs(vP) / max(abs(vP.x) + abs(vP.y) + abs(vP.z), 0.001);
          vec4 veins = texture2D(uNoise, vP.yz * 0.33) * side.x + texture2D(uNoise, vP.xz * 0.33 + 0.4) * side.y + texture2D(uNoise, vP.xy * 0.33 + 0.7) * side.z;
          float lumps = texture2D(uNoise, vP.xz * 0.21 + vP.y * 0.17).a;
          diffuseColor.rgb *= 1.0 - 0.5 * uWet - 0.55 * min(uHeat, 1.0);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.012, 0.014, 0.024), uGlass * 0.94);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.68, 0.86, 0.96), clamp(uRime * 1.5 - 0.35 - lumps * 0.5 + vP.y * 0.35, 0.0, 1.0) * uRime);`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          float ember = smoothstep(0.55 - 0.22 * uHeat, 0.95, veins.b) + max(uHeat - 1.0, 0.0) * smoothstep(0.44, 0.62, lumps + 0.05 * sin(uTime * 2.0 + vP.x * 4.0)) * 1.1;
          totalEmissiveRadiance += mix(vec3(1.5, 0.20, 0.015), vec3(2.6, 1.3, 0.3), clamp(ember, 0.0, 1.0)) * ember * min(uHeat, 1.0);
          float facing = clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), rim = (1.0 - facing) * (1.0 - facing);
          totalEmissiveRadiance += uGlass * (rim * vec3(0.32, 0.42, 0.62) + pow(facing, 14.0) * vec3(0.35, 0.4, 0.5));
          float run = smoothstep(0.62, 0.95, veins.b) * step(0.45, fract(lumps * 5.0 - uTime * 2.3));
          totalEmissiveRadiance += uCharge * (run * vec3(1.3, 1.5, 2.6) + rim * vec3(0.1, 0.16, 0.4));`);
    };
    this.rock = new Mesh(ball, stone); this.rock.castShadow = true;

    const skin = new IcosahedronGeometry(1, 14);
    this.orb = new Mesh(skin, new ShaderMaterial({
      transparent: true, uniforms: { ...env, ...this.u },
      vertexShader: `uniform float uTime; uniform float uFreeze; uniform float uSpin; uniform float uHeat; varying vec3 vW; varying vec3 vN; varying vec3 vP;
        float block(vec3 n) { float r = 2.0; vec4 cuts[13] = vec4[13](${CUTS.join(', ')}); for (int i = 0; i < 13; i++) { float d = dot(n, cuts[i].xyz); if (d > 0.2) r = min(r, cuts[i].w / d); } return min(r, 1.16); }
        float slosh(vec3 n) { float t = uTime * (1.0 + uHeat * 1.5); return 1.0 + 0.055 * sin(n.x * 4.0 + t * 3.1) + 0.05 * sin(n.y * 5.0 - t * 2.6 + n.z * 2.0) + 0.045 * sin(n.z * 6.0 + t * 3.7 + n.x * 3.0) + 0.10 * uSpin * sin(atan(n.z, n.x) * 3.0 + t * 9.0) * (1.0 - n.y * n.y); }
        // Ice climbs from the foot of it to the crown.
        vec3 shape(vec3 n) { float f = smoothstep(0.0, 1.0, uFreeze * 2.4 - (n.y + 1.0) * 0.7); return n * mix(slosh(n), block(n), f) * vec3(1.0 + 0.12 * uSpin * (1.0 - f), 1.0 - 0.14 * uSpin * (1.0 - f), 1.0 + 0.12 * uSpin * (1.0 - f)); }
        void main() {
          vec3 n = normalize(position), a = normalize(cross(n, abs(n.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0))), b = cross(n, a), at = shape(n);
          vec3 s = cross(shape(normalize(n + a * 0.05)) - at, shape(normalize(n + b * 0.05)) - at);
          vN = mat3(modelMatrix) * (s / max(length(s), 1e-5)); if (dot(vN, mat3(modelMatrix) * n) < 0.0) vN = -vN;
          vP = n; vW = (modelMatrix * vec4(at, 1.0)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0);
        }`,
      fragmentShader: `${SKY_GLSL}
        uniform sampler2D uNoise; uniform float uTime; uniform float uFreeze; uniform float uHeat; uniform float uCharge; uniform float uRime; varying vec3 vW; varying vec3 vN; varying vec3 vP;
        void main() {
          float f = smoothstep(0.0, 1.0, uFreeze * 2.4 - (vP.y + 1.0) * 0.7), edge = f * (1.0 - f) * 4.0;
          vec3 look = normalize(cameraPosition - vW), flat_ = cross(dFdx(vW), dFdy(vW)); flat_ /= max(length(flat_), 1e-7); if (dot(flat_, look) < 0.0) flat_ = -flat_;
          vec3 wet = vN / max(length(vN), 1e-5), n = mix(wet, flat_, step(0.5, f)); n /= max(length(n), 1e-5);
          float facing = clamp(dot(n, look), 0.0, 1.0), fres = 0.05 + 0.95 * pow(1.0 - facing, 4.0), day = (1.0 - 0.72 * uNight) * (1.0 - 0.3 * uStorm);
          vec3 back = reflect(-look, n), sky = skyColor(back);
          vec4 a = texture2D(uNoise, vP.xy * 0.45 + vec2(uTime * 0.05, -uTime * 0.07)), b = texture2D(uNoise, vP.zy * 0.45 + vec2(-uTime * 0.06, uTime * 0.04) + 0.3);
          float light = clamp(dot(n, uSunDir) * 0.5 + 0.5, 0.0, 1.0);
          // Water: deep in the middle, with threads of light wandering through it.
          vec3 water = mix(vec3(0.20, 0.74, 0.78), vec3(0.015, 0.25, 0.40), facing * 0.9) * (0.55 + 0.6 * light) + vec3(0.55, 0.95, 0.9) * smoothstep(0.35, 0.9, a.b * b.b * 2.4) * 0.5;
          water = mix(water, mix(vec3(0.90, 0.62, 0.48), vec3(1.0, 0.93, 0.86), a.b), min(uHeat, 1.0) * (0.35 + 0.45 * smoothstep(0.4, 0.6, b.a)));
          // Ice: pale at the faces, blue at heart, with white cracks and trapped air.
          vec4 c = texture2D(uNoise, vP.xy * 0.5 + vP.z * 0.21), d = texture2D(uNoise, vP.zy * 1.1 + 0.37);
          vec3 ice = mix(vec3(0.72, 0.90, 0.98), vec3(0.16, 0.50, 0.70), facing * 0.72) * (0.5 + 0.62 * light); ice += vec3(0.8, 0.95, 1.0) * (smoothstep(0.66, 1.0, c.b) * 0.45 + smoothstep(0.8, 1.0, d.b) * 0.22 + smoothstep(0.62, 0.72, d.a) * 0.2);
          vec3 color = mix(water, ice, f) * day + sky * fres * mix(1.0, 0.75, f) + vec3(0.8, 0.95, 1.0) * edge * 0.55;
          color += vec3(2.2, 2.0, 1.7) * pow(max(dot(back, uSunDir), 0.0), mix(160.0, 60.0, f)) * (1.0 - uStorm) * (1.0 - 0.8 * uNight);
          float run = smoothstep(0.7, 1.0, a.b) * step(0.5, fract(b.a * 6.0 - uTime * 2.6));
          color += uCharge * (run * vec3(1.6, 1.7, 2.6) + (1.0 - facing) * vec3(0.10, 0.16, 0.42));
          gl_FragColor = vec4(color, mix(mix(0.66, 0.97, fres), 0.95, f));${TAIL}}`,
    }));
    this.orb.castShadow = true;

    this.blaze = new Mesh(skin, new ShaderMaterial({
      transparent: true, depthWrite: false, blending: CustomBlending, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor,
      uniforms: { ...env, ...this.u, ...this.look },
      vertexShader: `uniform sampler2D uNoise; uniform float uTime; uniform float uFire; uniform float uSpin; varying vec3 vP; varying vec3 vW; varying vec3 vN;
        void main() {
          vec3 n = normalize(position); float a = atan(n.z, n.x) / 6.28318, lick = texture2D(uNoise, vec2(a * 2.0 + uSpin * uTime * 0.5, n.y * 0.25 - uTime * 0.55)).a;
          vec3 p = n * (0.92 + 0.16 * lick); p.y += uFire * (0.25 + 1.5 * max(lick - 0.38, 0.0)) * smoothstep(-0.2, 1.0, n.y) * (1.0 - 0.5 * uSpin); p.xz *= 1.0 - uFire * 0.28 * smoothstep(0.1, 1.5, p.y);
          vP = n; vN = mat3(modelMatrix) * n; vW = (modelMatrix * vec4(p, 1.0)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0);
        }`,
      fragmentShader: `uniform sampler2D uNoise; uniform float uTime; uniform float uFire; uniform float uSpark; uniform float uWind; uniform float uRime; uniform float uCharge; uniform float uStorm; uniform float uShow; varying vec3 vP; varying vec3 vW; varying vec3 vN;
        void main() {
          float face = abs(dot(vN / max(length(vN), 1e-5), normalize(cameraPosition - vW))), a = atan(vP.z, vP.x) / 6.28318;
          vec4 n = texture2D(uNoise, vec2(a * 2.0, vP.y * 0.3 - uTime * 0.6)), m = texture2D(uNoise, vec2(a * 4.0 + uTime * 0.1, vP.y * 0.7 - uTime * 1.1));
          // Fire: white at heart, ragged and red at the edge.
          float heat = clamp(face * 1.15 - 0.12 + (n.a * 0.6 + m.a * 0.4 - 0.5) * 1.5, 0.0, 1.0);
          vec3 warm = mix(vec3(0.75, 0.05, 0.004), mix(vec3(1.5, 0.34, 0.02), vec3(1.9, 1.15, 0.28), smoothstep(0.55, 1.0, heat)), smoothstep(0.08, 0.55, heat)), cold = mix(vec3(0.02, 0.14, 0.9), mix(vec3(0.15, 0.9, 2.0), vec3(1.5, 2.1, 2.4), smoothstep(0.55, 1.0, heat)), smoothstep(0.08, 0.55, heat));
          vec3 fire = mix(warm, cold, uRime) + uCharge * smoothstep(0.7, 1.0, m.b) * vec3(0.9, 0.8, 2.4); float fireK = smoothstep(0.02, 0.3, heat);
          // Lightning: a white core, and threads that jump about its skin.
          float beat = floor(uTime * 18.0), thread = smoothstep(0.72, 1.0, texture2D(uNoise, vec2(a * 1.5 + beat * 0.37, vP.y * 0.35 + beat * 0.61)).b), core = pow(max(face, 0.0), 5.0);
          vec3 spark = mix(vec3(0.35, 0.5, 1.9), vec3(2.3, 2.2, 1.8), clamp(core + thread, 0.0, 1.0)); float sparkK = clamp(core * 1.1 + thread * 0.9 + 0.16 + 0.3 * (1.0 - face), 0.0, 1.0);
          // Wind: pale threads racing round nothing.
          float w1 = texture2D(uNoise, vec2(a * 2.0 - uTime * 0.9 + vP.y * 0.6, vP.y * 0.5)).a, w2 = texture2D(uNoise, vec2(a * 4.0 - uTime * 1.7 - vP.y * 0.9, vP.y * 0.9 + 0.3)).a, lane = smoothstep(0.48, 0.62, w1) * 0.75 + smoothstep(0.53, 0.64, w2) * 0.6;
          vec3 wind = mix(vec3(0.62, 0.92, 0.78), vec3(1.05), lane * 0.6) * (1.0 - 0.25 * uStorm); float windK = clamp(lane * (0.5 + 0.5 * (1.0 - face)) + 0.07 + 0.45 * pow(1.0 - face, 2.5), 0.0, 1.0);
          float k = (fireK * uFire + sparkK * uSpark + windK * uWind) * uShow, solid = uFire * 0.72 + uSpark * 0.35 + uWind * 0.85;
          gl_FragColor = vec4(fire * uFire + spark * uSpark + wind * uWind, 1.0);${TAIL}
          gl_FragColor = vec4(gl_FragColor.rgb * k, k * solid);
        }`,
    }));
    this.blaze.renderOrder = 6;
    for (const m of [this.rock, this.orb, this.blaze]) { m.visible = false; m.frustumCulled = false; scene.add(m); }
  }

  hide() { for (const m of [this.rock, this.orb, this.blaze]) m.visible = false; this.last = null; this.scale = 0; }

  /** grown: 0 to 1 as it gathers. Anything but whole matter hides. */
  show(dt: number, m: Matter, at: Vector3, grown: number, spin: number, stretch = 0, along?: Vector3) {
    const energy = m.base === 'fire' || m.base === 'spark' || m.base === 'wind', it = m.split || m.base === 'void' ? null : m.base === 'rock' ? this.rock : energy ? this.blaze : this.orb, fresh = it !== this.last, u = this.u;
    if (fresh) { for (const o of [this.rock, this.orb, this.blaze]) o.visible = o === it; this.last = it; }
    // What is new starts as it is. What was there already changes before your eyes.
    const to = (x: IUniform<number>, v: number, rate: number) => { x.value = fresh && this.scale < 0.05 ? v : x.value + (v - x.value) * damp(rate, dt); };
    to(u.uHeat, m.heat, 2.4); to(u.uRime, m.rime ? 1 : 0, 2.4); to(u.uGlass, m.glass ? 1 : 0, 5); to(u.uWet, m.wet ? 1 : 0, 4); to(u.uCharge, m.charge ? 1 : 0, 6);
    u.uFreeze.value = fresh && this.scale < 0.05 ? (m.base === 'ice' ? 1 : 0) : u.uFreeze.value + Math.sign((m.base === 'ice' ? 1 : 0) - u.uFreeze.value) * Math.min(Math.abs((m.base === 'ice' ? 1 : 0) - u.uFreeze.value), dt * 1.5);
    to(u.uSpin, spin, 5); to(u.uShow, grown, 20);
    for (const [k, b] of [['uFire', 'fire'], ['uSpark', 'spark'], ['uWind', 'wind']] as const) to(this.look[k], m.base === b ? 1 : 0, 7);
    if (!it) { this.scale = 0; return; }
    this.scale += (girth(m) * (0.12 + 0.88 * grown) - this.scale) * damp(fresh ? 30 : 9, dt);
    this.turn += dt * (0.5 + spin * 15);
    it.position.copy(at);
    if (along && stretch > 0) { it.quaternion.setFromUnitVectors(UP, v.copy(along).normalize().negate()); it.rotateY(this.turn); it.scale.set(this.scale * (1 - stretch * 0.18), this.scale * (1 + stretch * 0.45), this.scale * (1 - stretch * 0.18)); }
    else { it.rotation.set(energy ? 0 : Math.sin(this.turn * 0.37) * 0.35, this.turn, energy ? 0 : Math.cos(this.turn * 0.29) * 0.3); it.scale.setScalar(this.scale); }
  }
}
const UP = new Vector3(0, 1, 0), v = new Vector3();
