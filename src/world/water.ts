import {
  BufferAttribute, BufferGeometry, ClampToEdgeWrapping, DataTexture, DataUtils, HalfFloatType, LinearFilter, Mesh, RedFormat, Scene,
  ShaderMaterial, Vector2, Vector3, Vector4, type Texture,
} from 'three';
import { terrainHeight } from './layout';
import { SKY_GLSL, env } from './sky';
import { WAVE_GLSL, type WaveField } from './waves';

const SHORE_HALF = 160;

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
uniform vec4 uIce[5];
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

  // Frost creeping out from ice patches.
  for (int i = 0; i < 5; i++) {
    if (uIce[i].w > 0.0) {
      float r = length(vWorld.xz - uIce[i].xy) / uIce[i].z;
      float f = uIce[i].w * smoothstep(1.55, 0.95, r + (lace.y - 0.5) * 0.7);
      c = mix(c, vec3(0.66, 0.88, 0.95), f * 0.75);
    }
  }
  // Lightning spreading through the water.
  if (uShockAge < 1.0) {
    float r = length(vWorld.xz - uShock.xy);
    float ring = smoothstep(uShock.z * uShockAge * 1.3 + 1.0, uShock.z * uShockAge * 1.3 - 5.0, r) * smoothstep(uShock.z, uShock.z * 0.5, r);
    float vein = pow(texture2D(uDetail, vWorld.xz * 0.06 + floor(uTime * 18.0) * 0.137).b, 2.5);
    c += vec3(0.45, 0.9, 1.0) * ring * (vein * 5.0 + 0.35) * (1.0 - uShockAge) * uShock.w;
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
  private uniforms;

  constructor(private scene: Scene, private field: WaveField, detail: Texture, segments: number) {
    this.uniforms = {
      ...env,
      ...Object.fromEntries(Object.entries(field.gpu).map(([k, value]) => [k, { value }])),
      uDetail: { value: detail }, uShore: { value: shoreMap() },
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
    this.uniforms.uShockAge.value = Math.min(1, this.uniforms.uShockAge.value + dt * 1.25);
    const s = env.uStorm.value;
    this.uniforms.uFogRange.value.set(90 - 50 * s, 520 - 140 * s);
  }
  dispose() { this.scene.remove(this.mesh); }
}
