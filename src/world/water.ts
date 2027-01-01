import {
  BufferAttribute, BufferGeometry, ClampToEdgeWrapping, DataTexture, DataUtils, HalfFloatType, LinearFilter, Mesh, RedFormat, Scene,
  ShaderMaterial, Vector2, Vector3, Vector4, type Texture,
} from 'three';
import { ICE_GLSL } from './iceLook';
import { terrainHeight } from './layout';
import { LIVING_GLSL } from './living';
import { SKY_GLSL, env } from './sky';
import { GROUND_GLSL } from './earth';
import { SWELL_GLSL } from './swell';
import { WAVE_GLSL, type WaveField } from './waves';

export const SHORE_HALF = 190;

/** Seabed heights as a texture, for depth colour and shoreline foam. */
function shoreMap(size = 304) {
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
${LIVING_GLSL}
${SWELL_GLSL}
void main() {
  vec2 rest = position.xz + uCenter;
  vec3 disp; vec2 slope; float pinch; vec2 push;
  stormWave(rest.x, rest.y, aLod, disp, slope, pinch, push);
  vWorld = vec3(rest.x, 0.0, rest.y) + disp;
  // Ice floats a little proud of the water.
  vWorld.y += iceRise(livingAt(vWorld.xz).r);
  vWorld.y += swellAt(vWorld.xz).r;
  vRest = rest; vShape = vec3(slope, pinch); vPush = length(push);
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}`;

const FRAGMENT = `
precision highp float;
varying vec3 vWorld; varying vec2 vRest; varying vec3 vShape; varying float vPush;
uniform float uTime; uniform sampler2D uDetail; uniform sampler2D uShore; uniform vec2 uFogRange; uniform vec4 uShock; uniform float uShockAge;
uniform sampler2D uFerns; uniform vec4 uStander;
${SKY_GLSL}
${ICE_GLSL}
${LIVING_GLSL}
${GROUND_GLSL}
${SWELL_GLSL}
// How far p is from the edge between its floe and the next. Floes bob apart as they melt.
float floeEdge(vec2 p, float loose) {
  vec2 c = floor(p); float near = 9.0, next = 9.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 g = c + vec2(float(i), float(j)), h = fract(sin(vec2(dot(g, vec2(127.1, 311.7)), dot(g, vec2(269.5, 183.3)))) * 43758.5453);
    h += 0.07 * loose * sin(uTime * 0.7 + h.yx * 6.283);
    float d = distance(g + h, p);
    if (d < near) { next = near; near = d; } else next = min(next, d);
  }
  return next - near;
}
void main() {
  vec3 toEye = cameraPosition - vWorld;
  float dist = length(toEye);
  vec3 V = toEye / dist;
  float bed = texture2D(uShore, vWorld.xz / ${(SHORE_HALF * 2).toFixed(1)} + 0.5).r + groundAt(vWorld.xz).r;
  float depth = max(vWorld.y - bed, 0.0);

  // Ripples ride on the rest position, so they travel with the surface.
  vec2 d1 = texture2D(uDetail, vRest * 0.085 + uTime * vec2(0.021, 0.013)).rg - 0.5;
  vec2 d2 = texture2D(uDetail, vRest * 0.031 - uTime * vec2(0.008, 0.011)).rg - 0.5;
  vec2 d3 = texture2D(uDetail, vRest * 0.23 + uTime * vec2(-0.03, 0.041)).rg - 0.5;
  float near = 1.0 / (1.0 + dist * 0.018);
  vec2 ripple = (d1 * 0.62 + d2 * 0.75 + d3 * 0.34 * near) * mix(0.55, 0.8, uStorm) * mix(0.35, 1.0, near) * smoothstep(0.0, 0.7, depth);
  // Where powers hold the sea: its slope, how wall-like it stands, and how churned it is.
  vec2 lean = vec2(0.0); float churn = 0.0, wall = 0.0;
  if (uSwellBox.w > 0.0) {
    const float e = 0.8;
    lean = vec2(swellAt(vWorld.xz + vec2(e, 0.0)).r - swellAt(vWorld.xz - vec2(e, 0.0)).r, swellAt(vWorld.xz + vec2(0.0, e)).r - swellAt(vWorld.xz - vec2(0.0, e)).r) / (2.0 * e);
    churn = swellAt(vWorld.xz).g; wall = smoothstep(0.7, 2.2, length(lean));
  }
  vec3 N = normalize(vec3(-vShape.x - lean.x - ripple.x * (1.0 + wall * 2.0), max(0.3, 1.0 - vShape.z), -vShape.y - lean.y - ripple.y * (1.0 + wall * 2.0)));

  float NV = max(dot(N, V), 0.02);
  float fresnel = 0.02 + 0.9 * pow(max(1.0 - NV, 0.0), 5.0);
  vec3 R = reflect(-V, N); R.y = abs(R.y) + 0.02;
  vec3 sky = skyColor(normalize(R));

  vec3 abyss = mix(vec3(0.006, 0.105, 0.20), vec3(0.008, 0.050, 0.085), uStorm);
  vec3 lagoon = mix(vec3(0.06, 0.56, 0.56), vec3(0.05, 0.30, 0.34), uStorm);
  vec3 body = mix(lagoon, abyss, 1.0 - exp(-depth * 0.17));
  // Sunlight through thin crests glows teal, strongest when looking towards the sun.
  float through = pow(max(dot(V, -normalize(vec3(uSunDir.x, 0.12, uSunDir.z))), 0.0), 3.0);
  float lift = max(vWorld.y, 0.0);
  float thin = smoothstep(0.02, 0.6, length(vShape.xy)) * (1.0 - exp(-lift * 0.45));
  // A standing wall of sea: lit from above, darker below, with threads of water running down it and shadows swimming past.
  float threads = 0.0;
  if (wall > 0.0) {
    vec2 run = normalize(vec2(-lean.y, lean.x) + 1e-4); float along = dot(vWorld.xz, run), down = vWorld.y;
    float a = texture2D(uDetail, vec2(along * 0.16, down * 0.035 + uTime * 0.16)).a, b = texture2D(uDetail, vec2(along * 0.42 + 0.3, down * 0.06 + uTime * 0.27)).a;
    threads = smoothstep(0.50, 0.72, a * 0.6 + b * 0.4);
    float sun = exp(min(down, 0.0) * 0.24), ray = 0.75 + 0.5 * texture2D(uDetail, vec2(along * 0.05 + uTime * 0.01, down * 0.008)).a;
    vec3 deep = mix(vec3(0.006, 0.13, 0.20), vec3(0.05, 0.52, 0.55), sun * ray) * mix(1.0, 0.6, uStorm);
    // Fish: a slim body and a beating tail, one to a patch, each on its own way.
    vec2 cell = vec2(along * 0.16 + uTime * 0.11, down * 0.42), id = floor(cell); float luck = fract(sin(dot(id, vec2(41.3, 289.1))) * 4375.5);
    vec2 f = (fract(cell) - 0.5 - vec2(0.0, (luck - 0.5) * 0.5)) * vec2(6.2, 2.4); f.y += sin(f.x * 3.0 + uTime * 9.0 + luck * 6.0) * 0.05 * smoothstep(0.3, -0.7, f.x);
    float fish = max(smoothstep(0.03, -0.03, length(vec2(f.x, f.y * 3.2)) - 0.42), smoothstep(0.03, -0.03, abs(f.y) - (-f.x - 0.34) * 0.6) * step(f.x, -0.34) * step(-0.68, f.x)) * step(0.52, luck) * smoothstep(-0.6, -1.6, down);
    deep = mix(deep, deep * 0.30 + vec3(0.0, 0.02, 0.03), fish * 0.85);
    body = mix(body, deep + vec3(0.10, 0.22, 0.22) * threads * 0.55, wall);
  }
  body += vec3(0.02, 0.42, 0.38) * thin * (0.35 + 1.5 * through) * mix(1.0, 0.65, uStorm);
  body += vec3(0.015, 0.10, 0.11) * max(dot(N, uSunDir), 0.0);
  body *= mix(vec3(1.0), vec3(0.20, 0.27, 0.42), uNight);
  vec3 c = mix(body, sky, fresnel * (1.0 - 0.72 * wall));

  vec3 H = normalize(V + uSunDir);
  float NH = max(dot(N, H), 0.0);
  c += mix(mix(vec3(1.0, 0.86, 0.62), vec3(1.3, 0.55, 0.25), uDusk), vec3(0.34, 0.46, 0.66), uNight) * (pow(max(NH, 0.0), 420.0) * 5.0 + pow(max(NH, 0.0), 60.0) * 0.16) * (1.0 - uStorm * 0.85) * min(1.0, abs(uNight - 0.5) * 2.4);

  // Foam: breaking crests, surge fronts, lines washing up the shore.
  vec2 lace = texture2D(uDetail, vRest * 0.075 + d1 * 0.03 + uTime * 0.006).ba;
  float fine = texture2D(uDetail, vRest * 0.21 - uTime * 0.01).b;
  float web = lace.x * 0.7 + fine * 0.5;
  float crest = smoothstep(0.36, 0.86, vShape.z + (lace.y - 0.5) * 0.35);
  float surge = smoothstep(0.35, 2.4, vPush) * (0.35 + 0.65 * smoothstep(0.05, 0.4, vShape.z));
  float wash = sin(depth * 5.0 + uTime * 1.3 + lace.y * 6.0) * 0.5 + 0.5;
  float shore = exp(-depth * 1.5) * (0.35 + 0.65 * wash) + exp(-depth * 7.0);
  float cover = clamp(crest * 0.95 + surge * 0.9 + shore * (1.0 - 0.5 * wall) + churn * (0.62 + 0.3 * lace.y) * (1.0 - 0.45 * wall) + threads * wall * 0.28, 0.0, 1.25);
  float foam = smoothstep(1.02 - cover, 1.32 - cover * 0.75, web + 0.18) * smoothstep(0.02, 0.2, cover);
  float haze = clamp(cover, 0.0, 1.0) * 0.16;
  vec3 foamColor = mix(vec3(0.93, 0.97, 0.96), vec3(0.50, 0.60, 0.66), uStorm * 0.75) * (0.72 + 0.35 * max(dot(N, uSunDir), 0.0)) * mix(vec3(1.0), vec3(0.24, 0.33, 0.50), uNight) + uFlash * 0.4;
  c = mix(c, foamColor, clamp(foam * 0.92 + haze, 0.0, 1.0));

  // Ice: ferns of frost first, then a glassy sheet with rounded rims; cracks open into drifting floes as it thins.
  float solid = 0.0;
  vec2 wander = (d2 + d1 * 0.4) * 1.5;
  vec4 living = livingAt(vWorld.xz + wander);
  if (living.r > 0.01) {
    float ice = living.r;
    vec3 fern = texture2D(uFerns, vRest * 0.15).rgb;
    float skin = smoothstep(fern.g * 0.45, fern.g * 0.45 + 0.12, ice * 0.9);
    c = mix(c, vec3(0.30, 0.62, 0.72) * (1.0 - uStorm * 0.4), skin * 0.55);
    c = mix(c, vec3(0.86, 0.96, 1.0) * (1.0 - uStorm * 0.35), skin * clamp(fern.r * 1.2, 0.0, 0.95));
    foam *= 1.0 - skin * 0.6;
    solid = smoothstep(0.24, 0.40, ice);
    if (solid > 0.0) {
      vec2 e = vec2(1.1, 0.0);
      vec2 tilt = vec2(iceRise(livingAt(vWorld.xz + wander + e.xy).r) - iceRise(livingAt(vWorld.xz + wander - e.xy).r), iceRise(livingAt(vWorld.xz + wander + e.yx).r) - iceRise(livingAt(vWorld.xz + wander - e.yx).r)) / 2.2;
      float thin = 1.0 - smoothstep(0.38, 0.95, ice);
      float gap = floeEdge(vWorld.xz * 0.36 + wander * 0.5, thin), open = thin * 0.42;
      float floe = thin > 0.0 ? smoothstep(open - 0.03, open + 0.05, gap) : 1.0;
      float lip = max(smoothstep(0.75, 0.3, ice) * 0.6, (1.0 - smoothstep(open + 0.02, open + 0.14, gap)) * smoothstep(0.0, 0.25, thin));
      // Wind-packed snow lies in soft drifts; the rest is polished.
      float drift = smoothstep(0.50, 0.66, texture2D(uDetail, vWorld.xz * 0.021 + 0.2).a * 0.7 + texture2D(uDetail, vWorld.xz * vec2(0.09, 0.05)).a * 0.3);
      vec3 In = normalize(vec3(-vShape.x - tilt.x * 1.6 - d1.x * 0.10 - d3.x * 0.16 * drift, 1.0, -vShape.y - tilt.y * 1.6 - d1.y * 0.10 - d3.y * 0.16 * drift));
      float shine;
      vec3 frozen = iceColor(In, V, vWorld.xz, lip, smoothstep(0.0, 0.3, thin) * 0.5, shine);
      vec3 snow = vec3(0.84, 0.92, 0.97) * (0.62 + 0.45 * max(dot(In, uSunDir), 0.0));
      frozen = mix(frozen, snow, drift * 0.8 * (1.0 - thin));
      // Long hairline cracks run through even the soundest ice.
      float line = texture2D(uDetail, vWorld.xz * 0.028 + d2 * 0.02).b;
      frozen = mix(frozen, vec3(0.88, 0.97, 1.0), smoothstep(0.80, 0.97, line) * 0.55);
      frozen *= (1.0 - uStorm * 0.38) * mix(vec3(1.0), vec3(0.34, 0.44, 0.60), uNight);
      frozen += vec3(1.0, 0.9, 0.72) * pow(max(dot(In, normalize(V + uSunDir)), 0.0), 140.0) * 1.5 * (1.0 - uStorm * 0.85) * (1.0 - drift) + uFlash * vec3(0.3, 0.38, 0.5);
      vec2 stand = vWorld.xz - uStander.xy;
      frozen *= 1.0 - 0.5 * uStander.z * exp(-dot(stand, stand) * 2.6);
      solid *= floe;
      c = mix(c, frozen, solid);
    }
  }
  // Current branches across the surface, flickering, and dies back along its own channels.
  if (uShockAge < 1.0) {
    vec2 rel = vWorld.xz - uShock.xy;
    float r = length(rel) / uShock.z, spread = 1.0 - pow(max(1.0 - uShockAge, 0.0), 4.0);
    float beat = floor(uTime * 14.0);
    vec2 jump = vec2(sin(beat * 12.9), cos(beat * 7.3)) * 0.02;
    vec3 a = texture2D(uFerns, rel * 0.075 + 0.5 + jump).rgb, b = texture2D(uFerns, rel * 0.17 + jump * 3.0).rgb;
    float channel = pow(max(a.r, 0.0), 1.6) * 1.5 + pow(max(b.r, 0.0), 2.2) * 0.7;
    float on = smoothstep(spread * 1.15 + 0.05, spread * 1.15 - 0.3, r + a.g * 0.25) * (1.0 - smoothstep(0.7, 1.0, r));
    float flicker = 0.55 + 0.45 * sin(uTime * 61.0) * sin(uTime * 37.0);
    float fade = pow(max(1.0 - uShockAge, 0.0), 1.4) * uShock.w;
    c += (vec3(0.35, 0.72, 1.0) * channel * 3.4 * flicker + vec3(0.05, 0.22, 0.42) * exp(-r * 2.5) * 2.0) * on * fade;
  }

  float alpha = clamp(1.0 - exp(-depth * 0.75) + fresnel * 0.5 + foam * 0.9, 0.0, 1.0) * smoothstep(0.0, 0.06, depth);
  alpha = max(alpha, solid * smoothstep(0.0, 0.04, depth));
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
      uDetail: { value: detail }, uFerns: { value: ferns }, uShore: { value: shoreMap() }, uStander: { value: new Vector3() },
      uCenter: { value: new Vector2() }, uFogRange: { value: new Vector2(90, 520) },
      uSwell: { value: field.swell.texture }, uSwellBox: { value: field.swell.box }, uShock: { value: new Vector4() }, uShockAge: { value: 1 },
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

  /** Ground ahead that should be drawn finely, as far from the eye as this. */
  readonly lead = new Vector2();

  /** Sends a pulse of electricity across the surface. */
  shock(x: number, z: number, radius: number) { this.uniforms.uShock.value.set(x, z, radius, 1); this.uniforms.uShockAge.value = 0; }

  update(dt: number, displayTime: number, eye: Vector3) {
    this.field.present(displayTime);
    this.uniforms.uCenter.value.set(eye.x + this.lead.x, eye.z + this.lead.y);
    this.uniforms.uShockAge.value = Math.min(1, this.uniforms.uShockAge.value + dt / 2.6);
    const s = env.uStorm.value;
    this.uniforms.uFogRange.value.set(90 - 50 * s, 520 - 140 * s);
  }
  dispose() { this.scene.remove(this.mesh); }
}
