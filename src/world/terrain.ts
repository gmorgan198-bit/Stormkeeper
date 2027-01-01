import {
  BufferAttribute, BufferGeometry, Color, ConeGeometry, CylinderGeometry, DoubleSide, IcosahedronGeometry, InstancedMesh, Matrix4, Mesh,
  MeshLambertMaterial, PlaneGeometry, Quaternion, Scene, Vector3, type Camera, type Texture,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { clamp, fbm, lerp, rng, smoothstep } from '../core/math';
import { RAPIER, groups, type Actor, type Physics } from '../physics';
import { GROUND_GLSL, type Bounds, type Earth } from './earth';
import { CELL, CINDER, HOLLOW, MAIN, PINES, SEA_FLOOR, SPAN, STORM, TIDE, gridX, heatAt, heights, natural, naturalHeight, openGround, pathAt, terrainHeight, terrainNormalY, type Isle } from './layout';
import { LIVING_GLSL } from './living';
import { Patches, Sight, type Thinning } from './patches';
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

const W = SPAN + 1, SIDE = 40, TILES = SPAN / SIDE, DEEP = -8.5, FLAT = SEA_FLOOR + 0.05;
/** Colour and path of each grid point, worked out when first needed. */
const tint = new Float32Array(W * W * 3), way = new Float32Array(W * W), known = new Uint8Array(W * W), shade = new Color();
function know(k: number) {
  known[k] = 1;
  const i = k % W, j = (k - i) / W, x = gridX(i), z = gridX(j), nx = naturalHeight(x - 0.625, z) - naturalHeight(x + 0.625, z), nz = naturalHeight(x, z - 0.625) - naturalHeight(x, z + 0.625);
  colorAt(x, natural[k]!, z, 1.25 / Math.hypot(1.25, nx, nz), shade); tint.set([shade.r, shade.g, shade.b], k * 3);
  way[k] = Math.hypot(x - CINDER.x, z - CINDER.z) < 64 ? pathAt(x, z) || -heatAt(x, z) : pathAt(x, z);
}

/** One square of land: drawn, stood on, and rebuilt when the ground beneath it moves. Takes its points straight from the height grid. */
class Tile {
  private mesh: Mesh | null = null;
  private collider: RAPIER.Collider | null = null;
  private old: RAPIER.Collider | null = null;
  constructor(private i0: number, private j0: number, private scene: Scene, private physics: Physics, private material: MeshLambertMaterial) { if (this.solid()) { this.build(); this.firm(); } }

  /** Triangles down to where water hides them, and down to the flat floor. */
  private near = 0;
  private all = 0;
  private cell(k: number, above: number) { return Math.max(heights[k]!, heights[k + 1]!, heights[k + W]!, heights[k + W + 1]!) > above; }
  private solid() { for (let j = 0; j < SIDE; j++) for (let i = 0; i < SIDE; i++) if (this.cell((this.j0 + j) * W + this.i0 + i, FLAT)) return true; return false; }

  build() {
    if (!this.mesh) {
      if (!this.solid()) return;
      const g = new BufferGeometry(), n = (SIDE + 1) ** 2, add = (name: string, size: number) => g.setAttribute(name, new BufferAttribute(new Float32Array(n * size), size));
      add('position', 3); add('normal', 3); add('color', 3); add('uv', 2); add('aWay', 1); g.setIndex(new BufferAttribute(new Uint16Array(SIDE * SIDE * 6), 1));
      const col = g.attributes.color!.array as Float32Array, uv = g.attributes.uv!.array as Float32Array, ways = g.attributes.aWay!.array as Float32Array;
      for (let j = 0, q = 0; j <= SIDE; j++) for (let i = 0; i <= SIDE; i++, q++) {
        const k = (this.j0 + j) * W + this.i0 + i;
        if (!known[k]) know(k);
        col[q * 3] = tint[k * 3]!; col[q * 3 + 1] = tint[k * 3 + 1]!; col[q * 3 + 2] = tint[k * 3 + 2]!; ways[q] = way[k]!; uv[q * 2] = gridX(this.i0 + i) * 0.13; uv[q * 2 + 1] = gridX(this.j0 + j) * 0.13;
      }
      this.mesh = new Mesh(g, this.material); this.mesh.receiveShadow = true; this.mesh.matrixAutoUpdate = false; this.scene.add(this.mesh);
    }
    const g = this.mesh.geometry, pos = g.attributes.position!.array as Float32Array, nor = g.attributes.normal!.array as Float32Array, idx = g.index!.array as Uint16Array;
    for (let j = 0, q = 0; j <= SIDE; j++) for (let i = 0; i <= SIDE; i++, q++) {
      const gi = this.i0 + i, gj = this.j0 + j, k = gj * W + gi, y = heights[k]!;
      pos[q * 3] = gridX(gi); pos[q * 3 + 1] = y; pos[q * 3 + 2] = gridX(gj);
      const nx = heights[gi > 0 ? k - 1 : k]! - heights[gi < SPAN ? k + 1 : k]!, nz = heights[gj > 0 ? k - W : k]! - heights[gj < SPAN ? k + W : k]!, l = 1 / Math.hypot(nx, 2 * CELL, nz);
      nor[q * 3] = nx * l; nor[q * 3 + 1] = 2 * CELL * l; nor[q * 3 + 2] = nz * l;
    }
    let n = 0;
    // What lies deep comes last in the list, so that it can be left out.
    for (const deep of [false, true]) {
    for (let j = 0; j < SIDE; j++) for (let i = 0; i < SIDE; i++) {
      const gi = this.i0 + i, gj = this.j0 + j, k = gj * W + gi, q = j * (SIDE + 1) + i;
      if (!this.cell(k, FLAT) || this.cell(k, DEEP) === deep) continue;
      const a = q, b = q + 1, d = q + SIDE + 1, e = d + 1;
      // Alternating diagonals avoid a visible grain across slopes.
      if ((gi + gj) & 1) { idx[n++] = a; idx[n++] = d; idx[n++] = b; idx[n++] = b; idx[n++] = d; idx[n++] = e; } else { idx[n++] = a; idx[n++] = d; idx[n++] = e; idx[n++] = a; idx[n++] = e; idx[n++] = b; }
    }
    if (!deep) this.near = n;
    }
    this.all = n;
    g.attributes.position!.needsUpdate = g.attributes.normal!.needsUpdate = g.index!.needsUpdate = true;
    g.computeBoundingSphere(); this.show(this.bare);
  }
  /** Makes what is drawn solid. Costs more than drawing it, so moving ground does this less often. */
  firm() {
    if (!this.mesh) return;
    const g = this.mesh.geometry, pos = g.attributes.position!.array as Float32Array, idx = g.index!.array as Uint16Array, n = this.all;
    // Queries only see a new collider after the next step, so the last one stays until then.
    if (this.old) this.physics.world.removeCollider(this.old, false);
    this.old = this.collider;
    this.collider = n ? this.physics.fixed(RAPIER.ColliderDesc.trimesh(pos.slice(), new Uint32Array(idx.subarray(0, n)), RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES), 'terrain', 0.9) : null;
  }
  private bare = false;
  /** bare: the sea has been moved aside, so its floor may show. */
  show(bare: boolean) { this.bare = bare; if (!this.mesh) return; const n = bare ? this.all : this.near; this.mesh.geometry.setDrawRange(0, n); this.mesh.visible = n > 0; }
  settle() { if (this.old) { this.physics.world.removeCollider(this.old, false); this.old = null; } }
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

/** rooted: stands on ground that may move. */
function sway(m: MeshLambertMaterial, amount: number, power: number, rooted = true) {
  m.onBeforeCompile = (s) => {
    // Both sides of a leaf take the same light; flipped normals would turn half of them black.
    s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;');
    s.uniforms.uTime = env.uTime; s.uniforms.uStorm = env.uStorm; s.uniforms.uWhirl = env.uWhirl; s.uniforms.uLiving = env.uLiving; s.uniforms.uGround = env.uGround;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime; uniform float uStorm; uniform vec4 uWhirl[2];' + LIVING_GLSL + GROUND_GLSL)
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
        ${rooted ? `vec4 land = groundAt(base.xz);
        ${amount > 0.1 ? 'transformed *= 1.0 - smoothstep(0.22, 0.6, land.g);' : ''}
        transformed.y += land.r / max(length(instanceMatrix[1].xyz), 0.001);` : ''}
        #endif`);
  };
  return m;
}

/** Land that shows what has happened to it: damp, frosted, scorched, smouldering or live with current. */
function ground(grain: Texture, ferns: Texture) {
  const m = new MeshLambertMaterial({ vertexColors: true, map: grain });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { uLiving: env.uLiving, uGround: env.uGround, uBare: env.uBare, uTime: env.uTime, uStorm: env.uStorm, uNoise: env.uNoise, uFerns: { value: ferns } });
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aWay; varying vec3 vLand; varying vec2 vWay;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWay = vec2(aWay, normal.y); vLand = (modelMatrix * vec4(position, 1.0)).xyz;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
        varying vec3 vLand; varying vec2 vWay; uniform float uTime; uniform float uBare; uniform float uStorm; uniform sampler2D uNoise; uniform sampler2D uFerns; vec3 ember; ${LIVING_GLSL}${GROUND_GLSL}`)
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
          // The sea floor, seen when the water has been sent away: wet rippled sand, pebbles, weed, shells, and light that still plays on it.
          float sunk = smoothstep(-1.9, -3.6, vLand.y) * uBare;
          if (sunk > 0.0) {
            float ripple = sin(vLand.x * 1.1 + vLand.z * 5.2 + soft.a * 13.0 + fine.a * 3.0), weedy = smoothstep(0.56, 0.68, soft.a + (fine.a - 0.5) * 0.35), pebble = texture2D(uNoise, vLand.xz * 0.61).a;
            vec3 bed = mix(vec3(0.34, 0.33, 0.25), vec3(0.60, 0.55, 0.40), 0.5 + 0.28 * ripple + (fine.a - 0.5) * 0.7);
            bed = mix(bed, mix(vec3(0.16, 0.19, 0.20), vec3(0.40, 0.41, 0.39), fine.a), smoothstep(0.60, 0.66, pebble) * 0.85);
            bed = mix(bed, mix(vec3(0.05, 0.15, 0.11), vec3(0.14, 0.33, 0.17), smoothstep(0.35, 0.65, pebble)), weedy * 0.85);
            vec2 cell = vLand.xz * 0.55, id = floor(cell), h = fract(sin(vec2(dot(id, vec2(127.1, 311.7)), dot(id, vec2(269.5, 183.3)))) * 43758.5), q = cell - id - 0.25 - h * 0.5;
            float turn = atan(q.y, q.x), shell = 1.0 - smoothstep(0.85, 1.0, length(q) / (0.055 + 0.055 * (0.5 + 0.5 * cos(turn * 5.0 + h.x * 6.28))));
            if (h.y > 0.62) bed = mix(bed, h.x > 0.5 ? vec3(0.92, 0.42, 0.24) : vec3(0.93, 0.86, 0.78), shell);
            float play = texture2D(uNoise, vLand.xz * 0.16 + uTime * 0.018).a - texture2D(uNoise, vLand.zx * 0.19 - uTime * 0.021).a;
            bed += vec3(0.10, 0.19, 0.17) * smoothstep(0.045, 0.0, abs(play));
            diffuseColor.rgb = mix(diffuseColor.rgb, bed * mix(1.0, 0.72, smoothstep(-5.0, -14.0, vLand.y)), sunk);
          }
          // Torn ground: dark topsoil, then clay, then stone the deeper it goes, with clods and pebbles in it.
          vec4 dug = groundAt(vLand.xz + (fine.rg - 0.5) * 0.9);
          if (dug.g + dug.b > 0.01) {
            float torn = smoothstep(0.16, 0.42, dug.g + (soft.a - 0.5) * 0.35 + (fine.a - 0.5) * 0.3), down = max(0.0, -dug.r) + (fine.a - 0.5) * 0.9 + (soft.a - 0.5) * 0.7;
            vec2 side = mix(vLand.xz * 0.5, vec2(vLand.x + vLand.z, vLand.y * 2.0) * 0.5, steep); float clod = texture2D(uNoise, side * 0.9).a, grit = texture2D(uNoise, side * 2.3 + 0.4).a;
            vec3 loam = mix(vec3(0.13, 0.082, 0.05), vec3(0.27, 0.175, 0.10), clod), clay = mix(vec3(0.42, 0.24, 0.12), vec3(0.58, 0.36, 0.19), clod), stone = mix(vec3(0.22, 0.215, 0.215), vec3(0.43, 0.41, 0.385), clod);
            vec3 raw = mix(mix(loam, clay, smoothstep(0.75, 1.15, down)), stone, smoothstep(2.1, 2.7, down));
            raw = mix(raw, vec3(0.52, 0.47, 0.40), smoothstep(0.66, 0.72, grit) * 0.7) * (0.66 + 0.6 * smoothstep(0.3, 0.6, grit));
            raw *= 1.0 - 0.34 * smoothstep(0.5, 3.5, -dug.r);
            // Under the sea it is pale sand and dark rock instead.
            raw = mix(raw, mix(vec3(0.30, 0.33, 0.30), vec3(0.62, 0.58, 0.45), clod), smoothstep(0.3, -1.0, vLand.y) * 0.75);
            diffuseColor.rgb = mix(diffuseColor.rgb, raw, torn);
            // Molten: plates of crust drift on it, widening as it cools.
            if (dug.b > 0.01) {
              float flow = uTime * 0.035, a = texture2D(uNoise, vLand.xz * 0.11 + vec2(flow, -flow * 0.6)).a, b = texture2D(uNoise, vLand.xz * 0.27 - vec2(flow * 0.7, flow)).a, plate = a * 0.62 + b * 0.38;
              float hot = smoothstep(0.02, 0.5, dug.b + (fine.a - 0.5) * 0.3), open = smoothstep(0.30 + 0.36 * (1.0 - dug.b), 0.62 + 0.25 * (1.0 - dug.b), plate), seam = smoothstep(0.05, 0.0, abs(plate - 0.5));
              diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.045, 0.035, 0.036) + 0.06 * fine.a, hot);
              ember += (mix(vec3(0.9, 0.10, 0.0), vec3(3.0, 1.25, 0.25), smoothstep(0.1, 0.9, open * dug.b)) * open * (0.35 + 1.1 * dug.b) + vec3(1.9, 0.42, 0.04) * seam * smoothstep(0.0, 0.3, dug.b)) * hot;
            }
          }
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

/** Leaves between the eye and whoever it follows thin out, so that a tree never hides you. */
function clearing(m: MeshLambertMaterial, kind: string) {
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
  m.customProgramCacheKey = () => `clearing ${kind}`;
  return m;
}

interface Tree { kind: number; i: number; at: Vector3; scale: Vector3; turn: Quaternion; collider: RAPIER.Collider; loose: Actor | null; slot: number; age: number }
const LOOSE = 6;

export class Terrain {
  private grass!: Patches;
  private grassMax = 6400;
  private tiles: Tile[] = [];
  private stale = new Set<Tile>();
  private built = new Set<Tile>();
  private soft = new Set<Tile>();
  private stepped = -1;
  private spent = 0;
  private clock = 0;
  private floor: Mesh;
  private trees: Tree[] = [];
  private woods: { fixed: Patches; loose: InstancedMesh }[] = [];
  private rocks!: { mesh: Patches; spots: Vector3[]; sizes: number[]; colliders: RAPIER.Collider[] };
  /** A tree came out of the ground. */
  onUproot: (at: Vector3) => void = () => {};

  constructor(private scene: Scene, private physics: Physics, private earth: Earth, grain: Texture, ferns: Texture) {
    const material = ground(grain, ferns);
    for (let j = 0; j < TILES; j++) for (let i = 0; i < TILES; i++) this.tiles.push(new Tile(i * SIDE, j * SIDE, scene, physics, material));
    // Beyond the slopes the floor is flat, and one sheet will do.
    const sheet = new PlaneGeometry(700, 700).rotateX(-Math.PI / 2).translate(0, SEA_FLOOR - 0.04, 0), color = colorAt(0, SEA_FLOOR, 130, 1, new Color()); paint(sheet, () => color);
    sheet.setAttribute('aWay', new BufferAttribute(new Float32Array(4), 1)); const uv = sheet.attributes.uv!; for (let i = 0; i < 4; i++) uv.setXY(i, sheet.attributes.position!.getX(i) * 0.13, sheet.attributes.position!.getZ(i) * 0.13);
    this.floor = new Mesh(sheet, material); this.floor.receiveShadow = true; this.floor.visible = false; scene.add(this.floor);
    physics.fixed(RAPIER.ColliderDesc.cuboid(350, 1, 350).setTranslation(0, SEA_FLOOR - 1.04, 0), 'terrain', 0.9);
    this.plants(grain);
    earth.onShape.push((b) => this.moved(b));
  }

  private moved(b: Bounds) {
    // A point's slope depends on its neighbours, so go one further out.
    const t = (n: number) => clamp(Math.floor(n / SIDE), 0, TILES - 1);
    for (let j = t(b.j0 - 2); j <= t(b.j1 + 1); j++) for (let i = t(b.i0 - 2); i <= t(b.i1 + 1); i++) this.stale.add(this.tiles[j * TILES + i]!);
    const x0 = gridX(b.i0), x1 = gridX(b.i1), z0 = gridX(b.j0), z1 = gridX(b.j1), inside = (p: Vector3) => p.x >= x0 && p.x <= x1 && p.z >= z0 && p.z <= z1;
    for (const tree of this.trees) if (!tree.loose && inside(tree.at) && this.earth.soilAt(tree.at.x, tree.at.z) > 0.4 && Math.abs(this.earth.offset(tree.at.x, tree.at.z)) > 0.6) this.uproot(tree);
    const r = this.rocks;
    r.spots.forEach((p, i) => { if (!inside(p)) return; const y = terrainHeight(p.x, p.z); r.mesh.get(i, m4); m4.elements[13] = y - 0.1; r.mesh.set(i, m4); r.colliders[i]!.setTranslation({ x: p.x, y: y - 0.1, z: p.z }); });
  }

  /** Roots and all: from here on it is a loose thing like any other. */
  private uproot(t: Tree) {
    const held = this.trees.filter((o) => o.loose && o.kind === t.kind);
    if (held.length >= LOOSE) this.retire(held.reduce((a, b) => (a.age > b.age ? a : b)));
    t.slot = [...Array(LOOSE).keys()].find((n) => !this.trees.some((o) => o.loose && o.kind === t.kind && o.slot === n)) ?? 0;
    t.age = 0; t.collider.setEnabled(false);
    const tall = t.scale.y * 2.4, a = Math.random() * 6.28;
    const body = this.physics.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(t.at.x, Math.max(t.at.y, terrainHeight(t.at.x, t.at.z)) + tall + 0.3, t.at.z).setRotation(t.turn).setLinvel(Math.cos(a) * 4.5, 4.5, Math.sin(a) * 4.5).setAngvel({ x: Math.sin(a) * 1.1, y: 0, z: -Math.cos(a) * 1.1 }).setAngularDamping(0.7).setLinearDamping(0.1));
    this.physics.world.createCollider(RAPIER.ColliderDesc.capsule(tall * 0.8, 0.34).setDensity(0.5).setFriction(0.9).setCollisionGroups(groups('debris')), body);
    t.loose = this.physics.addActor(body, { floats: [new Vector3(0, tall * 0.7, 0), new Vector3(0, -tall * 0.7, 0)], buoyancy: 1.7, draft: 0.7 });
    this.woods[t.kind]!.fixed.set(t.i, GONE);
    this.onUproot(t.at);
  }
  private retire(t: Tree) {
    if (t.loose) { this.physics.removeActor(t.loose); t.loose = null; this.woods[t.kind]!.loose.setMatrixAt(t.slot, GONE); this.woods[t.kind]!.loose.instanceMatrix.needsUpdate = true; }
    t.age = -2.5;
  }

  /** Rebuilds what has moved, a few times a second while it is still moving. */
  /** bare: part of the sea is out of its bed. */
  update(dt: number, bare = false) {
    env.uBare.value = clamp(env.uBare.value + (bare ? dt : -dt) * 2.2, 0, 1);
    if (bare !== this.floor.visible) { this.floor.visible = bare; for (const t of this.tiles) t.show(bare); }
    // A frame may pass without a step, so wait until there has been one.
    this.spent += dt;
    if (this.physics.time === this.stepped) return;
    dt = this.spent; this.spent = 0; this.stepped = this.physics.time;
    for (const t of this.built) t.settle();
    this.built.clear();
    if ((this.clock -= dt) <= 0 && this.stale.size) { this.clock = 1 / 24; for (const t of this.stale) { t.build(); this.soft.delete(t); this.soft.add(t); } this.stale.clear(); }
    // One in a step, turn about.
    else for (const t of this.soft) { t.firm(); this.soft.delete(t); this.built.add(t); break; }
    for (const t of this.trees) {
      const wood = this.woods[t.kind]!;
      if (t.loose) {
        t.age += dt;
        if (t.age > 45 || t.loose.curP.y < -14) { this.retire(t); continue; }
        // The body turns about its middle, the drawing about its foot.
        v.set(0, -t.scale.y * 2.4, 0).applyQuaternion(t.loose.rotation).add(t.loose.position);
        wood.loose.setMatrixAt(t.slot, m4.compose(v, t.loose.rotation, sz.copy(t.scale).multiplyScalar(1 - smoothstep(43, 45, t.age)))); wood.loose.instanceMatrix.needsUpdate = true;
      } else if (!t.collider.isEnabled()) {
        // A new one grows once the ground has closed.
        if (t.age < 0 ? Math.abs(this.earth.offset(t.at.x, t.at.z)) > 0.1 : false) continue;
        t.age += dt;
        const k = smoothstep(-2.5, 0, t.age);
        wood.fixed.set(t.i, m4.compose(v.set(t.at.x, t.at.y - 0.2, t.at.z), t.turn, sz.copy(t.scale).multiplyScalar(k)));
        if (t.age >= 0) t.collider.setEnabled(true);
      }
    }
    for (const w of this.woods) w.loose.visible = this.trees.some((t) => t.loose && this.woods[t.kind] === w);
  }
  /** Pulls the nearest standing tree within r out by the roots. */
  pluck(x: number, z: number, r: number) {
    let best: Tree | null = null, near = r;
    for (const t of this.trees) { const d = Math.hypot(t.at.x - x, t.at.z - z); if (!t.loose && t.collider.isEnabled() && d < near) { near = d; best = t; } }
    if (best) this.uproot(best);
    return !!best;
  }
  /** Takes away loose trees within r of a point. Returns how many. */
  gulp(at: Vector3, r: number) { let n = 0; for (const t of this.trees) if (t.loose && t.age > 0.5 && t.loose.position.distanceTo(at) < r) { this.retire(t); n++; } return n; }
  reset() { for (const t of this.trees) if (t.loose || !t.collider.isEnabled()) { this.retire(t); t.age = -0.01; } }
  get uprooted() { return this.trees.filter((t) => t.loose).length; }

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
    const r = rng(5), q = new Quaternion(), up = new Vector3(0, 1, 0), s = new Vector3();
    const instanced = (g: BufferGeometry, mat: MeshLambertMaterial, spots: Vector3[], scale: () => number, sink: number, side: number, thinning?: Thinning) => {
      const at: Matrix4[] = [], forms: { scale: Vector3; turn: Quaternion }[] = [];
      spots.forEach((p) => {
        const k = scale();
        q.setFromAxisAngle(up, r() * Math.PI * 2);
        at.push(new Matrix4().compose(new Vector3(p.x, p.y - sink, p.z), q, s.set(k, k * lerp(0.9, 1.15, r()), k)));
        forms.push({ scale: s.clone(), turn: q.clone() });
      });
      return { mesh: new Patches(this.scene, g, mat, at, side, !thinning, thinning), forms };
    };
    const palms = [...this.scatter(MAIN, 34, 11, 1.2, 3.6, 5.5), ...this.scatter(TIDE, 5, 12, 1, 4, 4), ...this.scatter(STORM, 5, 13, 0.9, 3.5, 4)];
    // A thick wood at Whisper Pines, and strays elsewhere.
    const near = (p: Vector3) => Math.hypot(p.x - PINES.x, p.z - PINES.z);
    const pines = [...this.scatter({ name: '', ...PINES, r: 20 }, 34, 22, 2.6, 12, 2.9).filter((p) => near(p) > 7), ...this.scatter(MAIN, 42, 21, 3.6, 21, 4).filter((p) => near(p) > 20)];
    const leaf = (rooted: boolean) => clearing(sway(new MeshLambertMaterial({ vertexColors: true, side: DoubleSide }), 0.012, 1.8, rooted), rooted ? 'rooted' : 'loose');
    for (const [kind, [g, spots, size]] of ([[palmGeometry(), palms, () => 0.85 + r() * 0.35], [pineGeometry(), pines, () => 0.9 + r() * 0.6]] as const).entries()) {
      const { mesh, forms } = instanced(g, leaf(true), spots, size, 0.2, 9), loose = new InstancedMesh(g, leaf(false), LOOSE);
      for (let i = 0; i < LOOSE; i++) loose.setMatrixAt(i, GONE);
      loose.castShadow = true; loose.frustumCulled = false; loose.visible = false; this.scene.add(loose); this.woods.push({ fixed: mesh, loose });
      spots.forEach((p, i) => this.trees.push({ kind, i, at: p, ...forms[i]!, collider: this.physics.fixed(RAPIER.ColliderDesc.capsule(1.6, 0.3).setTranslation(p.x, p.y + 1.7, p.z)), loose: null, slot: 0, age: 0 }));
    }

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
    const { mesh: stones } = instanced(rock, new MeshLambertMaterial({ vertexColors: true, map: grain }), rocks, () => sizes[i++]!, 0.1, 9);
    this.rocks = { mesh: stones, spots: rocks, sizes, colliders: rocks.map((p, k) => this.physics.fixed(RAPIER.ColliderDesc.ball(sizes[k]! * 0.82).setTranslation(p.x, p.y - 0.1, p.z))) };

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
    this.grass = instanced(g, sway(new MeshLambertMaterial({ vertexColors: true, side: DoubleSide }), 0.16, 1.5), spots, () => 0.8 + r() * 0.9, 0.03, 13, { near: 22, far: 75, least: 0.25 }).mesh;
    this.grassMax = spots.length;
  }

  setGrass(count: number) { this.grass.share = Math.min(1, count / this.grassMax); }
  private sight = new Sight();
  /** Leaves out what the camera cannot see. Call once the camera has moved. */
  cull(camera: Camera) { this.sight.look(camera); for (const p of [this.grass, this.rocks.mesh, ...this.woods.map((w) => w.fixed)]) p.cull(this.sight); }
}
const GONE = new Matrix4().makeScale(0, 0, 0), m4 = new Matrix4(), v = new Vector3(), sz = new Vector3();
