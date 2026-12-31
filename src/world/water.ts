import {
  BufferAttribute, BufferGeometry, ClampToEdgeWrapping, DataTexture, DataUtils, HalfFloatType, LinearFilter, Mesh, RedFormat, Scene,
  ShaderMaterial, Vector2, Vector3, Vector4, type Texture,
} from 'three';
import { terrainHeight } from './layout';
import { SKY_GLSL, env } from './sky';
import { WAVE_GLSL, type WaveField } from './waves';

export const SHORE_HALF = 160;

/** Seabed heights as a texture, for depth colour and shoreline foam. */
function shoreMap(size = 256) {
  const data = new Uint16Array(size * size);
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const x = ((i + 0.5) / size * 2 - 1) * SHORE_HALF, z = ((j + 0.5) / size * 2 - 1) * SHORE_HALF;
    data[j * size + i] = DataUtils.toHalfFloat(terrainHeight(x, z));
  }
  const t = new DataTexture(data, size, size, RedFormat, HalfFloatType);
  t.minFilter = t.magFilter = LinearFilter; t.wrapS = t.wrapT = ClampToEdgeWrapping;
  t.needsUpdate = true;
  return t;
}

/** A square grid, fine in the middle and coarse at the rim. aLod carries the local spacing. */
function seaGrid(n: number) {
  const near = 62, far = 480;
  const map = (s: number) => near * s + far * s ** 5, grad = (s: number) => near + 5 * far * s ** 4;
  const pos = new Float32Array((n + 1) ** 2 * 3), lod = new Float32Array((n + 1) ** 2), idx = new Uint32Array(n * n * 6);
  for (let j = 0, k = 0, q = 0; j <= n; j++) for (let i = 0; i <= n; i++, k++) {
    const u = (i / n) * 2 - 1, v = (j / n) * 2 - 1;
    pos.set([map(u), 0, map(v)], k * 3);
    lod[k] = Math.max(0, (Math.max(grad(u), grad(v)) * 2) / n - 1.3);
    if (i < n && j < n) { const d = k + n + 1; idx.set([k, d, k + 1, k + 1, d, d + 1], q); q += 6; }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setAttribute('aLod', new BufferAttribute(lod, 1));
  g.setIndex(new BufferAttribute(idx, 1));
  return g;
}

const VERTEX = `
attribute float aLod;
uniform vec2 uCenter;
varying vec3 vWorld; varying vec2 vRest; varying vec3 vShape; varying float vPush;
${WAVE_GLSL}
void main() {
  vec2 rest = position.xz + uCenter;
  vec3 disp; vec2 slope; float pinch; vec2 push;
  stormWave(rest.x, rest.y, aLod, disp, slope, pinch, push);
  vWorld = vec3(rest.x, 0.0, rest.y) + disp;
  vRest = rest; vShape = vec3(slope, pinch); vPush = length(push);
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}`;

const FRAGMENT = `
precision highp float;
varying vec3 vWorld; varying vec2 vRest; varying vec3 vShape; varying float vPush;
uniform float uTime; uniform sampler2D uDetail; uniform sampler2D uShore; uniform vec2 uFogRange; uniform vec4 uShock; uniform float uShockAge;
uniform vec4 uIce[5]; uniform vec4 uIceGrowth[5]; uniform sampler2D uFerns;
${SKY_GLSL}
void main() {
  vec3 toEye = cameraPosition - vWorld;
  float dist = length(toEye);
  vec3 V = toEye / dist;
  float bed = texture2D(uShore, vWorld.xz / ${(SHORE_HALF * 2).toFixed(1)} + 0.5).r;
  float depth = max(vWorld.y - bed, 0.0);

  // Ripples ride on the rest position, so they travel with the surface.
  vec2 d1 = texture2D(uDetail, vRest * 0.085 + uTime * vec2(0.021, 0.013)).rg - 0.5;
  vec2 d2 = texture2D(uDetail, vRest * 0.031 - uTime * vec2(0.008, 0.011)).rg - 0.5;
  vec2 d3 = texture2D(uDetail, vRest * 0.23 + uTime * vec2(-0.03, 0.041)).rg - 0.5;
  float near = 1.0 / (1.0 + dist * 0.018);
  vec2 ripple = (d1 * 0.62 + d2 * 0.75 + d3 * 0.34 * near) * mix(0.55, 0.8, uStorm) * mix(0.35, 1.0, near) * smoothstep(0.0, 0.7, depth);
  vec3 N = normalize(vec3(-vShape.x - ripple.x, max(0.3, 1.0 - vShape.z), -vShape.y - ripple.y));

  float NV = max(dot(N, V), 0.02);
  float fresnel = 0.02 + 0.9 * pow(1.0 - NV, 5.0);
  vec3 R = reflect(-V, N); R.y = abs(R.y) + 0.02;
  vec3 sky = skyColor(normalize(R));

  vec3 abyss = mix(vec3(0.006, 0.105, 0.20), vec3(0.008, 0.050, 0.085), uStorm);
  vec3 lagoon = mix(vec3(0.06, 0.56, 0.56), vec3(0.05, 0.30, 0.34), uStorm);
  vec3 body = mix(lagoon, abyss, 1.0 - exp(-depth * 0.17));
  // Sunlight through thin crests glows teal, strongest when looking towards the sun.
  float through = pow(max(dot(V, -normalize(vec3(uSunDir.x, 0.12, uSunDir.z))), 0.0), 3.0);
  float lift = max(vWorld.y, 0.0);
  float thin = smoothstep(0.02, 0.6, length(vShape.xy)) * (1.0 - exp(-lift * 0.45));
  body += vec3(0.02, 0.42, 0.38) * thin * (0.35 + 1.5 * through) * mix(1.0, 0.65, uStorm);
  body += vec3(0.015, 0.10, 0.11) * max(dot(N, uSunDir), 0.0);
  vec3 c = mix(body, sky, fresnel);

  vec3 H = normalize(V + uSunDir);
  float NH = max(dot(N, H), 0.0);
  c += vec3(1.0, 0.86, 0.62) * (pow(NH, 420.0) * 5.0 + pow(NH, 60.0) * 0.16) * (1.0 - uStorm * 0.85);

  // Foam: breaking crests, surge fronts, lines washing up the shore.
  vec2 lace = texture2D(uDetail, vRest * 0.075 + d1 * 0.03 + uTime * 0.006).ba;
  float fine = texture2D(uDetail, vRest * 0.21 - uTime * 0.01).b;
  float web = lace.x * 0.7 + fine * 0.5;
  float crest = smoothstep(0.36, 0.86, vShape.z + (lace.y - 0.5) * 0.35);
  float surge = smoothstep(0.35, 2.4, vPush) * (0.35 + 0.65 * smoothstep(0.05, 0.4, vShape.z));
  float wash = sin(depth * 5.0 + uTime * 1.3 + lace.y * 6.0) * 0.5 + 0.5;
  float shore = exp(-depth * 1.5) * (0.35 + 0.65 * wash) + exp(-depth * 7.0);
  float cover = clamp(crest * 0.95 + surge * 0.9 + shore, 0.0, 1.25);
  float foam = smoothstep(1.02 - cover, 1.32 - cover * 0.75, web + 0.18) * smoothstep(0.02, 0.2, cover);
  float haze = clamp(cover, 0.0, 1.0) * 0.16;
  vec3 foamColor = mix(vec3(0.93, 0.97, 0.96), vec3(0.50, 0.60, 0.66), uStorm * 0.75) * (0.72 + 0.35 * max(dot(N, uSunDir), 0.0)) + uFlash * 0.4;
  c = mix(c, foamColor, clamp(foam * 0.92 + haze, 0.0, 1.0));

  // A skin of frost feathers out ahead of the hard ice, from the caster's side.
  for (int i = 0; i < 5; i++) {
    if (uIce[i].w > 0.0) {
      vec2 rel = vWorld.xz - uIce[i].xy;
      float R = uIce[i].z, r = length(rel) / R;
      if (r < 1.5) {
        vec3 fern = texture2D(uFerns, vRest * 0.15).rgb;
        float reach = length(rel + uIceGrowth[i].xy * R) / (2.0 * R);
        float front = uIceGrowth[i].z / 2.1 - reach - fern.g * 0.3;
        float skin = smoothstep(0.0, 0.05, front) * smoothstep(1.32, 0.95, r + (lace.y - 0.5) * 0.7) * smoothstep(0.0, 0.25, uIce[i].w + 0.2 * step(uIceGrowth[i].z, 4.0));
        float glass = skin * (0.30 + 0.4 * smoothstep(0.1, 0.6, front)), hot = smoothstep(0.0, 0.02, front) * smoothstep(0.12, 0.02, front) * step(r, 1.15);
        c = mix(c, vec3(0.30, 0.62, 0.72) * (1.0 - uStorm * 0.4), glass);
        c = mix(c, vec3(0.86, 0.96, 1.0) * (1.0 - uStorm * 0.35), clamp(skin * fern.r * 1.1 + hot * 0.6, 0.0, 0.95));
      }
    }
  }
  // Current branches across the surface, flickering, and dies back along its own channels.
  if (uShockAge < 1.0) {
    vec2 rel = vWorld.xz - uShock.xy;
    float r = length(rel) / uShock.z, spread = 1.0 - pow(1.0 - uShockAge, 4.0);
    float beat = floor(uTime * 14.0);
    vec2 jump = vec2(sin(beat * 12.9), cos(beat * 7.3)) * 0.02;
    vec3 a = texture2D(uFerns, rel * 0.075 + 0.5 + jump).rgb, b = texture2D(uFerns, rel * 0.17 + jump * 3.0).rgb;
    float channel = pow(a.r, 1.6) * 1.5 + pow(b.r, 2.2) * 0.7;
    float on = smoothstep(spread * 1.15 + 0.05, spread * 1.15 - 0.3, r + a.g * 0.25) * (1.0 - smoothstep(0.7, 1.0, r));
    float flicker = 0.55 + 0.45 * sin(uTime * 61.0) * sin(uTime * 37.0);
    float fade = pow(1.0 - uShockAge, 1.4) * uShock.w;
    c += (vec3(0.35, 0.72, 1.0) * channel * 3.4 * flicker + vec3(0.05, 0.22, 0.42) * exp(-r * 2.5) * 2.0) * on * fade;
  }

  float alpha = clamp(1.0 - exp(-depth * 0.75) + fresnel * 0.5 + foam * 0.9, 0.0, 1.0) * smoothstep(0.0, 0.06, depth);
  float fog = smoothstep(uFogRange.x, uFogRange.y, dist);
  c = mix(c, horizonColor(), fog);
  gl_FragColor = vec4(c, max(alpha, fog));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export class Water {
  mesh: Mesh<BufferGeometry, ShaderMaterial>;
  /** Shared with the breaker, which is made of the same water. */
  uniforms;

  constructor(private scene: Scene, private field: WaveField, detail: Texture, ferns: Texture, segments: number) {
    this.uniforms = {
      ...env,
      ...Object.fromEntries(Object.entries(field.gpu).map(([k, value]) => [k, { value }])),
      uDetail: { value: detail }, uFerns: { value: ferns }, uShore: { value: shoreMap() }, uIceGrowth: { value: field.iceGrowth },
      uCenter: { value: new Vector2() }, uFogRange: { value: new Vector2(90, 520) },
      uShock: { value: new Vector4() }, uShockAge: { value: 1 },
    };
    this.mesh = new Mesh(seaGrid(segments), new ShaderMaterial({
      uniforms: this.uniforms, vertexShader: VERTEX, fragmentShader: FRAGMENT, transparent: true, fog: false,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    scene.add(this.mesh);
  }

  setSegments(n: number) {
    this.mesh.geometry.dispose();
    this.mesh.geometry = seaGrid(n);
  }

  /** Sends a pulse of electricity across the surface. */
  shock(x: number, z: number, radius: number) { this.uniforms.uShock.value.set(x, z, radius, 1); this.uniforms.uShockAge.value = 0; }

  update(dt: number, displayTime: number, eye: Vector3) {
    this.field.present(displayTime);
    this.uniforms.uCenter.value.set(eye.x, eye.z);
    this.uniforms.uShockAge.value = Math.min(1, this.uniforms.uShockAge.value + dt / 2.6);
    const s = env.uStorm.value;
    this.uniforms.uFogRange.value.set(90 - 50 * s, 520 - 140 * s);
  }
  dispose() { this.scene.remove(this.mesh); }
}
