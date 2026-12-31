import {
  BufferAttribute, BufferGeometry, Color, ConeGeometry, CylinderGeometry, DoubleSide, IcosahedronGeometry, InstancedMesh, Matrix4, Mesh,
  MeshLambertMaterial, Quaternion, Scene, Vector3, type Texture,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { fbm, lerp, rng, smoothstep } from '../core/math';
import { RAPIER, type Physics } from '../physics';
import { HEART, HILL, ISLES, MAIN, STORM, terrainHeight, terrainNormalY, type Isle } from './layout';
import { env } from './sky';

const C = (hex: number) => new Color(hex);
const PALETTE = {
  deep: C(0x2f6f78), wet: C(0xb79a6a), sand: C(0xf0d9a4), grass: C(0x86c95c), lush: C(0x55a85a), dry: C(0xc4cf6c), rock: C(0x8b8578), cliff: C(0x5f625f),
};

function colorAt(x: number, y: number, z: number, ny: number, out: Color) {
  const n = fbm(x * 0.11 + 3, z * 0.11 + 8, 3);
  if (y < -0.4) return out.copy(PALETTE.wet).lerp(PALETTE.deep, smoothstep(-0.4, -7, y));
  out.copy(PALETTE.wet).lerp(PALETTE.sand, smoothstep(0.0, 0.5, y));
  const g = smoothstep(1.5, 2.4, y + (n - 0.5) * 1.6);
  const grass = tmpC.copy(PALETTE.grass).lerp(n > 0.5 ? PALETTE.lush : PALETTE.dry, Math.abs(n - 0.5) * 2.2);
  out.lerp(grass, g);
  return out.lerp(n > 0.5 ? PALETTE.rock : PALETTE.cliff, smoothstep(0.86, 0.72, ny));
}
const tmpC = new Color();

function isleGeometry(isle: Isle, cell: number) {
  const half = isle.r + 26, n = Math.ceil((half * 2) / cell);
  const pos = new Float32Array((n + 1) ** 2 * 3), col = new Float32Array(pos.length), uv = new Float32Array((n + 1) ** 2 * 2);
  const idx: number[] = [];
  const c = new Color();
  for (let j = 0, k = 0; j <= n; j++) for (let i = 0; i <= n; i++, k++) {
    const x = isle.x - half + (i / n) * half * 2, z = isle.z - half + (j / n) * half * 2, y = terrainHeight(x, z);
    pos.set([x, y, z], k * 3); uv.set([x * 0.13, z * 0.13], k * 2);
    colorAt(x, y, z, terrainNormalY(x, z), c); col.set([c.r, c.g, c.b], k * 3);
    if (i < n && j < n) {
      const a = k, b = k + 1, d = k + n + 1, e = d + 1;
      // Alternating diagonals avoid a visible grain across slopes.
      if ((i + j) & 1) idx.push(a, d, b, b, d, e); else idx.push(a, d, e, a, e, b);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setAttribute('color', new BufferAttribute(col, 3));
  g.setAttribute('uv', new BufferAttribute(uv, 2));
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
    s.uniforms.uTime = env.uTime; s.uniforms.uStorm = env.uStorm; s.uniforms.uWhirl = env.uWhirl; s.uniforms.uFrost = env.uFrost; s.uniforms.uFrostFrom = env.uFrostFrom;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime; uniform float uStorm; uniform vec4 uWhirl[2]; uniform vec4 uFrost[2]; uniform vec4 uFrostFrom[2];')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        #ifdef USE_INSTANCING
        vec3 base = instanceMatrix[3].xyz;
        float gust = sin(uTime * 1.7 + base.x * 0.13 + base.z * 0.19) * 0.6 + sin(uTime * 4.1 + base.x * 0.7 + base.z) * 0.25 + uStorm * 1.4;
        transformed.x += gust * ${amount.toFixed(3)} * pow(max(position.y, 0.0), ${power.toFixed(1)});
        #ifdef USE_COLOR
        for (int i = 0; i < 2; i++) {
          // Frost climbs each plant as the front passes it, and stiffens it.
          float late = fract(base.x * 3.1 + base.z * 1.7) * 2.5, run = uFrost[i].z - distance(base.xz, uFrostFrom[i].xy) - late;
          float rime = uFrost[i].w * smoothstep(9.5, 6.5, distance(base.xz, uFrost[i].xy) + late * 0.6) * clamp(run * 0.6 - position.y * 0.5, 0.0, 1.0);
          vColor.rgb = mix(vColor.rgb, vec3(0.62, 0.86, 0.95) + 0.25 * min(position.y, 1.0), rime * 0.88);
        }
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

/** Island meshes, their colliders and the plants and rocks on them. */
export class Terrain {
  private grass!: InstancedMesh;
  private grassMax = 2600;

  constructor(private scene: Scene, private physics: Physics, grain: Texture) {
    const material = new MeshLambertMaterial({ vertexColors: true, map: grain });
    for (const isle of ISLES) {
      const g = isleGeometry(isle, isle === MAIN ? 1.5 : 1.2);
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

  private scatter(isle: Isle, count: number, seed: number, minH: number, maxH: number, clear: number, spread = 0.95) {
    const r = rng(seed), out: Vector3[] = [];
    for (let tries = 0; out.length < count && tries < count * 40; tries++) {
      const a = r() * Math.PI * 2, d = Math.sqrt(r()) * isle.r * spread;
      const x = isle.x + Math.cos(a) * d, z = isle.z + Math.sin(a) * d, y = terrainHeight(x, z);
      if (y < minH || y > maxH || terrainNormalY(x, z) < 0.82) continue;
      if (Math.hypot(x - HEART.x, z - HEART.z) < 13 || Math.hypot(x - HILL.x, z - HILL.z) < 6 || Math.hypot(x - STORM.x, z - STORM.z) < 14) continue;
      if (out.some((p) => Math.hypot(p.x - x, p.z - z) < clear)) continue;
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
    const palms = [...this.scatter(MAIN, 20, 11, 1.2, 3.6, 5), ...this.scatter(ISLES[1]!, 4, 12, 1, 4, 4), ...this.scatter(STORM, 5, 13, 0.9, 3.5, 4)];
    const pines = this.scatter(MAIN, 26, 21, 3.4, 11, 3.6);
    const leaf = () => sway(new MeshLambertMaterial({ vertexColors: true, side: DoubleSide }), 0.012, 1.8);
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
    const rocks = [...this.scatter(MAIN, 24, 31, -1.5, 10, 4, 1.05), ...this.scatter(STORM, 9, 32, -1.5, 3, 3, 1.1), ...this.scatter(ISLES[1]!, 7, 33, -1.5, 4, 3, 1.1)];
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
    const spots = [...this.scatter(MAIN, this.grassMax - 300, 41, 2.3, 9, 0.35), ...this.scatter(STORM, 200, 42, 2, 4, 0.35), ...this.scatter(ISLES[1]!, 100, 43, 1.9, 5, 0.35)];
    // Shuffled, so that a lower count thins the field evenly.
    for (let k = spots.length - 1; k > 0; k--) { const j = Math.floor(r() * (k + 1)); [spots[k], spots[j]] = [spots[j]!, spots[k]!]; }
    this.grass = instanced(g, sway(new MeshLambertMaterial({ vertexColors: true, side: DoubleSide }), 0.16, 1.5), spots, () => 0.8 + r() * 0.9, 0.03, false);
    this.grassMax = spots.length;
  }

  setGrass(count: number) { this.grass.count = Math.min(count, this.grassMax); }
}
