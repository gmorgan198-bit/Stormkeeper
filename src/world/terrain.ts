import {
  BufferAttribute, BufferGeometry, Color, ConeGeometry, CylinderGeometry, DoubleSide, IcosahedronGeometry, InstancedMesh, Matrix4, Mesh,
  MeshLambertMaterial, Quaternion, Scene, Vector3, type Texture,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { fbm, lerp, rng, smoothstep } from '../core/math';
import { RAPIER, type Physics } from '../physics';
import { CINDER, HOLLOW, ISLES, MAIN, PINES, SPAN, STORM, TIDE, gridAt, gridX, heatAt, openGround, pathAt, terrainHeight, terrainNormalY, type Isle } from './layout';
import { LIVING_GLSL } from './living';
import { env } from './sky';

const C = (hex: number) => new Color(hex);
const PALETTE = {
  deep: C(0x2f6f78), wet: C(0xb79a6a), sand: C(0xf0d9a4), grass: C(0x86c95c), lush: C(0x55a85a), dry: C(0xc4cf6c), rock: C(0x9a9080), cliff: C(0x6a6c68), heath: C(0x9aa867), ember: C(0x5d5348), basalt: C(0x3b3539), ash: C(0x77696a),
};

export function colorAt(x: number, y: number, z: number, ny: number, out: Color) {
  const n = fbm(x * 0.11 + 3, z * 0.11 + 8, 3);
  if (y < -0.4) return out.copy(PALETTE.wet).lerp(PALETTE.deep, smoothstep(-0.4, -7, y));
  out.copy(PALETTE.wet).lerp(PALETTE.sand, smoothstep(0.0, 0.5, y));
  const g = smoothstep(1.5, 2.4, y + (n - 0.5) * 1.6);
  const grass = tmpC.copy(PALETTE.grass).lerp(n > 0.5 ? PALETTE.lush : PALETTE.dry, Math.abs(n - 0.5) * 2.2);
  // High ground turns to heath, and the hollow is scorched bare.
  grass.lerp(PALETTE.heath, smoothstep(14, 24, y) * 0.8);
  out.lerp(grass, g);
  out.lerp(PALETTE.ember, 0.85 * smoothstep(17, 8, Math.hypot(x - HOLLOW.x, z - HOLLOW.z) + (n - 0.5) * 9));
  out.lerp(n > 0.5 ? PALETTE.rock : PALETTE.cliff, smoothstep(0.86, 0.72, ny));
  // Cinder Isle is black sand, ash and basalt from end to end.
  const ash = smoothstep(54, 46, Math.hypot(x - CINDER.x, z - CINDER.z));
  return ash > 0 ? out.lerp(tmpC.copy(PALETTE.basalt).lerp(PALETTE.ash, smoothstep(0.35, 0.7, n) * smoothstep(0.75, 0.95, ny)), ash) : out;
}
const tmpC = new Color();

/** Takes its points straight from the height grid, so that whatever reads heights agrees with what is drawn and stood on. */
function isleGeometry(isle: Isle) {
  const half = isle.r + 24, lo = (c: number) => Math.max(0, gridAt(c - half)), hi = (c: number) => Math.min(SPAN, gridAt(c + half));
  const i0 = lo(isle.x), j0 = lo(isle.z), w = hi(isle.x) - i0, n = hi(isle.z) - j0;
  const pos: number[] = [], col: number[] = [], uv: number[] = [], way: number[] = [], idx: number[] = [], known = new Map<number, number>(), c = new Color();
  const point = (i: number, j: number) => {
    const key = j * (w + 1) + i, had = known.get(key);
    if (had !== undefined) return had;
    const x = gridX(i0 + i), z = gridX(j0 + j), y = terrainHeight(x, z), at = pos.length / 3;
    pos.push(x, y, z); uv.push(x * 0.13, z * 0.13); way.push(isle === CINDER ? pathAt(x, z) || -heatAt(x, z) : pathAt(x, z));
    colorAt(x, y, z, terrainNormalY(x, z), c); col.push(c.r, c.g, c.b);
    known.set(key, at);
    return at;
  };
  for (let j = 0; j < n; j++) for (let i = 0; i < w; i++) {
    const x = gridX(i0 + i), z = gridX(j0 + j);
    // Each island draws its own ground only.
    if (isle !== CINDER && Math.hypot(x - CINDER.x, z - CINDER.z) < 64) continue;
    // The deep sea floor is never seen.
    if (Math.max(terrainHeight(x, z), terrainHeight(x + 2, z + 2), terrainHeight(x + 2, z), terrainHeight(x, z + 2)) < -8.5) continue;
    const a = point(i, j), b = point(i + 1, j), d = point(i, j + 1), e = point(i + 1, j + 1);
    // Alternating diagonals avoid a visible grain across slopes.
    if ((i + j) & 1) idx.push(a, d, b, b, d, e); else idx.push(a, d, e, a, e, b);
  }
  const g = new BufferGeometry(), add = (name: string, v: number[], size: number) => g.setAttribute(name, new BufferAttribute(new Float32Array(v), size));
  add('position', pos, 3); add('color', col, 3); add('uv', uv, 2); add('aWay', way, 1);
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export function paint(g: BufferGeometry, color: (x: number, y: number, z: number) => Color) {
  const p = g.attributes.position!, out = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) { const c = color(p.getX(i), p.getY(i), p.getZ(i)); out.set([c.r, c.g, c.b], i * 3); }
  g.setAttribute('color', new BufferAttribute(out, 3));
  return g;
}

/** A leaning palm: curved trunk, drooping fronds with a folded spine. */
function palmGeometry() {
  const parts: BufferGeometry[] = [];
  const H = 6.2, bend = (y: number) => 1.5 * (y / H) ** 2;
  const trunk = new CylinderGeometry(0.15, 0.27, H, 7, 7).toNonIndexed();
  trunk.translate(0, H / 2, 0);
  const tp = trunk.attributes.position!;
  for (let i = 0; i < tp.count; i++) tp.setX(i, tp.getX(i) + bend(tp.getY(i)));
  paint(trunk, (_x, y) => C(0x8d6b47).lerp(C(0xb08d5f), (y * 1.7) % 1));
  parts.push(trunk);
  for (let f = 0; f < 9; f++) {
    const yaw = (f / 9) * Math.PI * 2 + (f % 2) * 0.2, len = 2.7 + (f % 3) * 0.35, segs = 5;
    const verts: number[] = [];
    const at = (t: number, side: number) => {
      const out = len * t, w = 0.52 * Math.sin(Math.PI * Math.min(1, t * 0.92 + 0.1)) * side;
      const y = H + 0.1 + 0.95 * t - 2.3 * t * t - Math.abs(side) * 0.16;
      return [bend(H) + Math.cos(yaw) * out - Math.sin(yaw) * w, y, Math.sin(yaw) * out + Math.cos(yaw) * w];
    };
    for (let s = 0; s < segs; s++) for (const side of [-1, 1]) {
      const a = at(s / segs, 0), b = at((s + 1) / segs, 0), c = at(s / segs, side), d = at((s + 1) / segs, side);
      verts.push(...a, ...b, ...c, ...c, ...b, ...d);
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(verts), 3));
    g.setAttribute('uv', new BufferAttribute(new Float32Array((verts.length / 3) * 2), 2));
    // Mostly upward normals keep the undersides bright, as if light passed through the leaf.
    g.setAttribute('normal', new BufferAttribute(new Float32Array(verts.map((_, k) => [Math.cos(yaw) * 0.35, 0.9, Math.sin(yaw) * 0.35][k % 3]!)), 3));
    paint(g, (x, _y, z) => C(0x3c8f4a).lerp(C(0x9bc85a), Math.min(1, Math.hypot(x - bend(H), z) / 3)));
    parts.push(g);
  }
  return mergeGeometries(parts)!;
}

function pineGeometry() {
  const parts: BufferGeometry[] = [paint(new CylinderGeometry(0.14, 0.24, 1.6, 6).toNonIndexed().translate(0, 0.8, 0), () => C(0x6b4f37))];
  for (let i = 0; i < 4; i++) {
    const cone = new ConeGeometry(1.55 - i * 0.33, 1.7, 8).toNonIndexed().translate(i * 0.06, 1.9 + i * 0.95, 0);
    parts.push(paint(cone, (_x, y) => C(0x1f5f4b).lerp(C(0x4fa277), smoothstep(1, 5.4, y))));
  }
  return mergeGeometries(parts)!;
}

function sway(m: MeshLambertMaterial, amount: number, power: number) {
  m.onBeforeCompile = (s) => {
    // Both sides of a leaf take the same light; flipped normals would turn half of them black.
    s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;');
    s.uniforms.uTime = env.uTime; s.uniforms.uStorm = env.uStorm; s.uniforms.uWhirl = env.uWhirl; s.uniforms.uLiving = env.uLiving;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime; uniform float uStorm; uniform vec4 uWhirl[2];' + LIVING_GLSL)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        #ifdef USE_INSTANCING
        vec3 base = instanceMatrix[3].xyz;
        float gust = sin(uTime * 1.7 + base.x * 0.13 + base.z * 0.19) * 0.6 + sin(uTime * 4.1 + base.x * 0.7 + base.z) * 0.25 + uStorm * 1.4;
        transformed.x += gust * ${amount.toFixed(3)} * pow(max(position.y, 0.0), ${power.toFixed(1)});
        #ifdef USE_COLOR
        // Frost climbs each plant, fire blackens and eats it, water darkens it.
        vec4 living = livingAt(base.xz);
        float dry = 1.0 - smoothstep(0.1, 0.3, living.g);
        float rime = clamp(living.r * 1.7 - position.y * 0.1 - fract(base.x * 3.1 + base.z * 1.7) * 0.4, 0.0, 1.0);
        vColor.rgb *= 1.0 - 0.35 * living.g;
        vColor.rgb = mix(vColor.rgb, vec3(0.05, 0.045, 0.045), living.b * 0.92);
        vColor.rgb = mix(vColor.rgb, vec3(0.62, 0.86, 0.95) + 0.25 * min(position.y, 1.0), rime * 0.88);
        vColor.rgb = mix(vColor.rgb, mix(vec3(0.6, 1.4, 2.6), vec3(1.9, 0.36, 0.02), dry), living.a * 0.85 / (1.0 + position.y * position.y * 0.5));
        ${amount > 0.1 ? 'transformed.y *= 1.0 - 0.72 * living.b;' : ''}
        #endif
        // Whirlwinds comb plants around themselves. Instances are turned, so undo that first.
        for (int i = 0; i < 2; i++) {
          vec2 to = base.xz - uWhirl[i].xy; float d = length(to) + 0.01;
          float pull = uWhirl[i].w * smoothstep(uWhirl[i].z, 0.0, d);
          if (pull > 0.0) {
            vec2 spin = (vec2(-to.y, to.x) * 1.2 - to * 0.5) / d * pull * (0.8 + 0.35 * sin(uTime * 17.0 + base.x * 3.0));
            vec3 turned = transpose(mat3(instanceMatrix)) * vec3(spin.x, -0.35 * pull, spin.y);
            transformed += turned * ${(amount * 6).toFixed(3)} * pow(max(position.y, 0.0), ${power.toFixed(1)});
          }
        }
        #endif`);
  };
  return m;
}

/** Land that shows what has happened to it: damp, frosted, scorched, smouldering or live with current. */
function ground(grain: Texture, ferns: Texture) {
  const m = new MeshLambertMaterial({ vertexColors: true, map: grain });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { uLiving: env.uLiving, uTime: env.uTime, uStorm: env.uStorm, uNoise: env.uNoise, uFerns: { value: ferns } });
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aWay; varying vec3 vLand; varying vec2 vWay;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWay = vec2(aWay, normal.y); vLand = (modelMatrix * vec4(position, 1.0)).xyz;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
        varying vec3 vLand; varying vec2 vWay; uniform float uTime; uniform float uStorm; uniform sampler2D uNoise; uniform sampler2D uFerns; vec3 ember; ${LIVING_GLSL}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        ember = vec3(0.0);
        {
          vec4 soft = texture2D(uNoise, vLand.xz * 0.06), fine = texture2D(uNoise, vLand.xz * 0.23);
          // Bare rock is layered, with moss on its ledges.
          float steep = smoothstep(0.80, 0.62, vWay.y + (fine.a - 0.5) * 0.25);
          if (steep > 0.0) {
            float band = texture2D(uNoise, vec2((vLand.x + vLand.z) * 0.022, vLand.y * 0.16 + soft.a * 0.25)).a, crack = texture2D(uNoise, vec2((vLand.x - vLand.z) * 0.10, vLand.y * 0.30)).a;
            diffuseColor.rgb *= mix(1.0, 0.62 + 0.75 * smoothstep(0.32, 0.68, band * 0.65 + crack * 0.35), steep);
          }
          // Paths: packed earth with worn stones, and a broken edge.
          float way = smoothstep(0.40, 0.62, vWay.x + (soft.a - 0.5) * 0.35 + (fine.a - 0.5) * 0.45);
          if (way > 0.0) {
            vec2 cell = vLand.xz * 0.95, id = floor(cell); float stone = 1.0;
            for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
              vec2 c = id + vec2(i, j), h = fract(sin(vec2(dot(c, vec2(127.1, 311.7)), dot(c, vec2(269.5, 183.3)))) * 43758.5);
              stone = min(stone, length((cell - c - 0.5 - (h - 0.5) * 0.55) * vec2(1.0, 0.8 + 0.5 * h.x)) + h.y * 0.16);
            }
            vec3 earth = mix(vec3(0.50, 0.36, 0.20), vec3(0.64, 0.50, 0.30), fine.a), slab = mix(vec3(0.50, 0.47, 0.41), vec3(0.72, 0.68, 0.58), soft.a + fine.a * 0.3);
            vec3 tread = mix(mix(earth, slab, smoothstep(0.44, 0.36, stone)), earth * 0.55, smoothstep(0.06, 0.0, abs(stone - 0.43)) * 0.6);
            tread = mix(vec3(dot(tread, vec3(0.16, 0.13, 0.11))), tread, smoothstep(50.0, 56.0, distance(vLand.xz, vec2(${CINDER.x.toFixed(1)}, ${CINDER.z.toFixed(1)}))));
            diffuseColor.rgb = mix(diffuseColor.rgb, tread, way * 0.94);
          }
          // Rock beside lava glows through its cracks.
          if (vWay.x < 0.0) { float hot = -vWay.x; vec2 side = vec2(vLand.x - vLand.z + soft.a * 2.0, vLand.y * 1.5 + vLand.x * 0.4); float seam = smoothstep(mix(0.06, 0.035, steep), 0.0, abs(mix(soft.a * 0.6 + fine.a * 0.4, texture2D(uNoise, side * 0.05).a * 0.6 + texture2D(uNoise, side * 0.17).a * 0.4, steep) - 0.5)); ember += vec3(1.5, 0.26, 0.03) * hot * hot * mix(1.0, 0.7 * hot, steep) * (0.08 + seam * 1.1) * (1.0 - 0.9 * livingAt(vLand.xz).r); }
          vec4 living = livingAt(vLand.xz + (soft.rg - 0.5) * 2.2);
          if (living.r + living.g + living.b + living.a > 0.004) {
            float wet = smoothstep(0.05, 0.6, living.g), pool = smoothstep(0.55, 0.9, living.g + (soft.a - 0.5) * 0.9) * smoothstep(0.90, 0.99, normalize(cross(dFdx(vLand), dFdy(vLand))).y);
            diffuseColor.rgb *= 1.0 - 0.42 * wet;
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.045, 0.04, 0.04) + 0.05 * fine.a, smoothstep(0.08, 0.6, living.b + (fine.a - 0.5) * 0.5) * 0.93);
            vec3 eye = normalize(cameraPosition - vLand);
            ember += mix(vec3(0.42, 0.55, 0.62), vec3(0.16, 0.21, 0.26), uStorm) * wet * (0.03 + 0.40 * pool) * pow(max(1.0 - max(eye.y, 0.0), 0.0), 2.0);
            // Frost creeps out along its own branches before it closes over.
            vec3 f = texture2D(uFerns, vLand.xz * 0.17).rgb, f2 = texture2D(uFerns, vLand.xz * 0.41 + 0.3).rgb;
            float solid = smoothstep(0.35, 0.8, living.r + (soft.a - 0.5) * 0.35) * (0.72 + 0.28 * soft.a);
            float branch = smoothstep(f.g * 0.5, f.g * 0.5 + 0.12, living.r * 0.9) * (f.r + f2.r * 0.6);
            float white = clamp(solid * 0.92 + branch * 0.9, 0.0, 0.96) * smoothstep(0.01, 0.12, living.r);
            diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.46, 0.74, 0.86), vec3(0.93, 0.98, 1.0), clamp(branch + soft.a * 0.7, 0.0, 1.0)), white);
            // Where it is dry this is fire, with embers in the cracks; where wet, it is current.
            float live = smoothstep(0.1, 0.3, living.g);
            float coal = smoothstep(0.42, 0.72, fine.a * 0.75 + texture2D(uNoise, vLand.xz * 0.9).a * 0.35 + 0.08 * sin(uTime * 7.0 + soft.a * 40.0));
            ember += mix(vec3(0.22, 0.03, 0.0), vec3(1.5, 0.30, 0.02), coal) * living.a * (1.0 - live);
            vec2 jump = vec2(sin(floor(uTime * 15.0) * 12.9), cos(floor(uTime * 15.0) * 7.3)) * 0.03;
            float vein = texture2D(uFerns, vLand.xz * 0.11 + jump).r * 1.4 + texture2D(uFerns, vLand.xz * 0.26 - jump * 2.0).r * 0.8;
            ember += (vec3(0.5, 1.2, 2.6) * vein + vec3(0.04, 0.16, 0.36)) * living.a * live;
          }
        }`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += ember;');
  };
  return m;
}

/** Island meshes, their colliders and the plants and rocks on them. */
/** Leaves between the eye and whoever it follows thin out, so that a tree never hides you. */
function clearing(m: MeshLambertMaterial) {
  const inner = m.onBeforeCompile;
  m.onBeforeCompile = (s, r) => {
    inner(s, r);
    s.uniforms.uSubject = env.uSubject;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vSeen;').replace('#include <project_vertex>', '#include <project_vertex>\nvSeen = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vSeen; uniform vec3 uSubject;').replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
      vec3 way = uSubject - cameraPosition, here = vSeen - cameraPosition; float along = dot(here, way) / dot(way, way);
      float wide = length(here - way * clamp(along, 0.0, 1.0)), thin = max((1.0 - smoothstep(1.3, 2.3, wide)) * step(along, 0.93), 1.0 - smoothstep(2.2, 3.6, length(here)));
      vec2 cell = mod(gl_FragCoord.xy, 4.0);
      if (thin * 1.02 > fract(dot(floor(cell), vec2(0.4375, 0.8125)) + 0.03)) discard;`);
  };
  m.customProgramCacheKey = () => 'clearing';
  return m;
}

export class Terrain {
  private grass!: InstancedMesh;
  private grassMax = 6400;

  constructor(private scene: Scene, private physics: Physics, grain: Texture, ferns: Texture) {
    const material = ground(grain, ferns);
    for (const isle of ISLES) {
      const g = isleGeometry(isle);
      const mesh = new Mesh(g, material);
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      scene.add(mesh);
      physics.fixed(RAPIER.ColliderDesc.trimesh(
        g.attributes.position!.array as Float32Array, new Uint32Array(g.index!.array), RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES,
      ), 'terrain', 0.9);
    }
    this.plants(grain);
  }

  private scatter(isle: Isle, count: number, seed: number, minH: number, maxH: number, clear: number, spread = 0.95, margin = 1.5) {
    const r = rng(seed), out: Vector3[] = [];
    for (let tries = 0; out.length < count && tries < count * 40; tries++) {
      const a = r() * Math.PI * 2, d = Math.sqrt(r()) * isle.r * spread;
      const x = isle.x + Math.cos(a) * d, z = isle.z + Math.sin(a) * d, y = terrainHeight(x, z);
      if (y < minH || y > maxH || terrainNormalY(x, z) < 0.82) continue;
      if (openGround(x, z) < margin || pathAt(x, z) > 0.12) continue;
      if (clear && out.some((p) => Math.hypot(p.x - x, p.z - z) < clear)) continue;
      out.push(new Vector3(x, y, z));
    }
    return out;
  }

  private plants(grain: Texture) {
    const r = rng(5), m = new Matrix4(), q = new Quaternion(), up = new Vector3(0, 1, 0), s = new Vector3();
    const instanced = (g: BufferGeometry, mat: MeshLambertMaterial, spots: Vector3[], scale: () => number, sink: number, shadow = true) => {
      const mesh = new InstancedMesh(g, mat, spots.length);
      spots.forEach((p, i) => {
        const k = scale();
        q.setFromAxisAngle(up, r() * Math.PI * 2);
        mesh.setMatrixAt(i, m.compose(new Vector3(p.x, p.y - sink, p.z), q, s.set(k, k * lerp(0.9, 1.15, r()), k)));
      });
      mesh.castShadow = shadow; mesh.receiveShadow = shadow;
      mesh.computeBoundingSphere();
      this.scene.add(mesh);
      return mesh;
    };
    const palms = [...this.scatter(MAIN, 34, 11, 1.2, 3.6, 5.5), ...this.scatter(TIDE, 5, 12, 1, 4, 4), ...this.scatter(STORM, 5, 13, 0.9, 3.5, 4)];
    // A thick wood at Whisper Pines, and strays elsewhere.
    const near = (p: Vector3) => Math.hypot(p.x - PINES.x, p.z - PINES.z);
    const pines = [...this.scatter({ name: '', ...PINES, r: 20 }, 34, 22, 2.6, 12, 2.9).filter((p) => near(p) > 7), ...this.scatter(MAIN, 42, 21, 3.6, 21, 4).filter((p) => near(p) > 20)];
    const leaf = () => clearing(sway(new MeshLambertMaterial({ vertexColors: true, side: DoubleSide }), 0.012, 1.8));
    instanced(palmGeometry(), leaf(), palms, () => 0.85 + r() * 0.35, 0.2);
    instanced(pineGeometry(), leaf(), pines, () => 0.9 + r() * 0.6, 0.2);
    for (const p of [...palms, ...pines]) this.physics.fixed(RAPIER.ColliderDesc.capsule(1.6, 0.3).setTranslation(p.x, p.y + 1.7, p.z));

    const rock = new IcosahedronGeometry(1, 1);
    const rp = rock.attributes.position!;
    for (let i = 0; i < rp.count; i++) {
      const x = rp.getX(i), y = rp.getY(i), z = rp.getZ(i), k = 0.75 + 0.5 * fbm(x * 1.3 + 9, y * 1.3 + z * 1.7 + 9, 2);
      rp.setXYZ(i, x * k * 1.15, y * k * 0.8, z * k);
    }
    rock.computeVertexNormals();
    paint(rock, (_x, y) => C(0x6d6f70).lerp(C(0xa9a497), smoothstep(-0.5, 0.8, y)));
    const rocks = [...this.scatter(MAIN, 46, 31, -1.5, 24, 4.5, 1.05), ...this.scatter(STORM, 9, 32, -1.5, 3, 3, 1.1), ...this.scatter(TIDE, 7, 33, -1.5, 4, 3, 1.1)];
    const sizes = rocks.map(() => 0.6 + r() ** 2 * 1.7);
    let i = 0;
    instanced(rock, new MeshLambertMaterial({ vertexColors: true, map: grain }), rocks, () => sizes[i++]!, 0.1);
    rocks.forEach((p, k) => this.physics.fixed(RAPIER.ColliderDesc.ball(sizes[k]! * 0.82).setTranslation(p.x, p.y - 0.1, p.z)));

    const blade: number[] = [];
    for (let b = 0; b < 5; b++) {
      const a = b * 1.26, x = Math.cos(a) * 0.13, z = Math.sin(a) * 0.13, w = 0.05, h = 0.42 + (b % 3) * 0.13;
      blade.push(x - w * Math.sin(a), 0, z + w * Math.cos(a), x + w * Math.sin(a), 0, z - w * Math.cos(a), x * 2.3, h, z * 2.3);
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(blade), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(blade.map((_, k) => (k % 3 === 1 ? 1 : 0))), 3));
    paint(g, (_x, y) => C(0x63ad52).lerp(C(0xdcee8c), smoothstep(0, 0.5, y)));
    const spots = [...this.scatter(MAIN, this.grassMax - 300, 41, 2.3, 24, 0, 0.95, 0), ...this.scatter(STORM, 200, 42, 2, 4, 0, 0.95, 0), ...this.scatter(TIDE, 100, 43, 1.9, 5, 0, 0.95, 0)];
    // Shuffled, so that a lower count thins the field evenly.
    for (let k = spots.length - 1; k > 0; k--) { const j = Math.floor(r() * (k + 1)); [spots[k], spots[j]] = [spots[j]!, spots[k]!]; }
    this.grass = instanced(g, sway(new MeshLambertMaterial({ vertexColors: true, side: DoubleSide }), 0.16, 1.5), spots, () => 0.8 + r() * 0.9, 0.03, false);
    this.grassMax = spots.length;
  }

  setGrass(count: number) { this.grass.count = Math.min(count, this.grassMax); }
}
