import {
  BufferAttribute, BufferGeometry, Color, ConeGeometry, IcosahedronGeometry, InstancedBufferAttribute, InstancedMesh, LatheGeometry, MeshLambertMaterial, OctahedronGeometry, SphereGeometry, TorusGeometry, Vector2, Vector3,
} from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { fbm } from '../core/math';
import { tube, type Section } from '../creature/shapes';
import { env } from '../world/sky';

export type FoeKind = 'wisp' | 'hexer' | 'brute' | 'murkmaw' | 'warden' | 'cinder' | 'wyrm';

/** glow: shines by itself. limb: +1 or -1 for arms that the shader lifts, 2 for parts that trail and sway. */
function tint(g: BufferGeometry, top: number, low: number, glow = 0, limb = 0) {
  if (!g.attributes.normal) g.computeVertexNormals();
  const q = g.index ? g.toNonIndexed() : g, p = q.attributes.position!, n = p.count, c = new Float32Array(n * 3), e = new Float32Array(n * 2), a = new Color(top), b = new Color(low), o = new Color();
  q.computeBoundingBox();
  const { min, max } = q.boundingBox!;
  for (let i = 0; i < n; i++) { o.copy(b).lerp(a, (p.getY(i) - min.y) / (max.y - min.y || 1)); c.set([o.r, o.g, o.b], i * 3); e[i * 2] = glow; e[i * 2 + 1] = limb; }
  const out = new BufferGeometry();
  out.setAttribute('position', p); out.setAttribute('normal', q.attributes.normal!); out.setAttribute('color', new BufferAttribute(c, 3)); out.setAttribute('aTrait', new BufferAttribute(e, 2));
  return out;
}
/** A lump of stone: a ball pushed about by noise. */
function lump(r: number, seed: number, rough: number, detail = 3) {
  const bare = new IcosahedronGeometry(1, detail); bare.deleteAttribute('uv'); bare.deleteAttribute('normal');
  const g = mergeVertices(bare), p = g.attributes.position!;
  for (let i = 0; i < p.count; i++) { const k = r * (1 + rough * (fbm(p.getX(i) * 1.5 + seed, p.getY(i) * 1.5 + p.getZ(i) * 1.9 + seed, 3) - 0.5) * 2); p.setXYZ(i, p.getX(i) * k, p.getY(i) * k, p.getZ(i) * k); }
  g.computeVertexNormals();
  return g;
}
const eye = (x: number, y: number, z: number, r: number, color: number, slant = 0.35) => tint(new SphereGeometry(r, 10, 7).scale(1.35, 0.72, 0.5).rotateZ(Math.sign(x) * slant).translate(x, y, z), color, color, 0.95);

function wisp() {
  const body = new IcosahedronGeometry(0.62, 3), p = body.attributes.position!;
  for (let i = 0; i < p.count; i++) { const y = p.getY(i), t = Math.max(0, -y / 0.62), k = 1 - 0.55 * t * t; p.setXYZ(i, p.getX(i) * k, y * (1 + 0.75 * t * t), p.getZ(i) * k); }
  return [tint(body, 0x3a2350, 0x8a47a0, 0.12, 2), ...[1, -1].flatMap((s) => [tint(new SphereGeometry(0.13, 6, 5).scale(0.7, 2.1, 0.7).rotateZ(-s * 0.5).translate(s * 0.3, 0.58, -0.05), 0x6b4080, 0x3a2350), eye(s * 0.22, 0.12, 0.54, 0.1, 0xffa31f)])];
}
function hexer(crown = false) {
  const bell = new LatheGeometry([[0, 0.72], [0.34, 0.66], [0.62, 0.42], [0.76, 0.08], [0.82, -0.2], [0.7, -0.26], [0.56, -0.1], [0, 0]].map(([x, y]) => new Vector2(x, y)), 20), hood = crown ? 0x2b2350 : 0x1f4a5e, hem = crown ? 0x8d6bff : 0x63d0c4;
  const arms = Array.from({ length: crown ? 8 : 6 }, (_, i) => {
    const a = (i / (crown ? 8 : 6)) * Math.PI * 2 + 0.3, r = 0.42;
    return tint(tube(Array.from({ length: 6 }, (_, k): Section => [[Math.cos(a) * (r + k * 0.03), -0.05 - k * (crown ? 0.34 : 0.25), Math.sin(a) * (r + k * 0.03)], 0.075 * (1 - k * 0.17), 0.075 * (1 - k * 0.17)]), 6), hood, hem, 0.25, 2);
  });
  return [tint(bell, hood, hem, 0.16), ...arms, tint(new SphereGeometry(0.34, 16, 12).translate(0, 0.02, 0.42), 0xfdf3d8, 0xe8d6b0, 0.25), tint(new SphereGeometry(0.17, 12, 8).scale(0.62, 1, 0.5).translate(0, 0.02, 0.73), crown ? 0xff5a3c : 0xd14bff, crown ? 0xff5a3c : 0xd14bff, 0.9),
    ...(crown ? [tint(new TorusGeometry(0.5, 0.06, 6, 20).rotateX(Math.PI / 2).translate(0, 0.6, 0), 0xd8b24a, 0xd8b24a, 0.3), ...[0, 1, 2, 3, 4, 5].map((i) => tint(new OctahedronGeometry(0.16).scale(0.6, 2.2, 0.6).translate(0.52, 0.9, 0).rotateY((i * Math.PI) / 3), 0xffe28a, 0xb48cff, 0.9))] : [])];
}
function brute(boss = false) {
  const top = boss ? 0x5d4a44 : 0x6d7468, low = boss ? 0x2c2126 : 0x3c4340, hot = boss ? 0xff6a24 : 0xffb13c;
  const parts = [tint(lump(0.86, 4, 0.34).scale(1.12, 0.95, 0.98).translate(0, 0.12, 0), top, low), tint(lump(0.42, 9, 0.3, 2).scale(1.1, 0.8, 0.9).translate(0, 0.3, 0.72), top, low)];
  for (const s of [1, -1]) {
    parts.push(tint(tube([[[s * 0.78, 0.42, 0.12], 0.24, 0.24], [[s * 1.16, 0.1, 0.25], 0.2, 0.2], [[s * 1.24, -0.3, 0.42], 0.24, 0.24]], 8), top, low, 0, s), tint(lump(0.4, 20 + s, 0.34, 2).scale(1, 0.95, 1.1).translate(s * 1.24, -0.56, 0.5), top, low, 0, s));
    parts.push(eye(s * 0.2, 0.4, 1.06, 0.085, hot), tint(lump(0.28, 30 + s, 0.3, 2).scale(1, 0.9, 1.2).translate(s * 0.45, -0.72, 0.05), low, low));
  }
  // Cracks that glow along the back, and whatever grows there
  for (let i = 0; i < (boss ? 9 : 5); i++) { const a = i * 2.4, r = 0.25 + (i % 3) * 0.2, h = boss ? 0.95 + (i % 3) * 0.35 : 0.5; parts.push(tint(new ConeGeometry(0.15, h, 5).translate(0, h / 2, 0).rotateZ(-Math.cos(a) * r * 1.2).rotateX(-0.25 + Math.sin(a) * r).translate(Math.cos(a) * r, 0.68, -0.2 + Math.sin(a) * r), boss ? 0xff9b4a : 0x9fb872, low, boss ? 0.5 : 0)); }
  parts.push(tint(tube([[[-0.24, 0.13, 1.02], 0.02, 0.02], [[0, 0.09, 1.1], 0.045, 0.04], [[0.24, 0.13, 1.02], 0.02, 0.02]], 6), hot, hot, 0.9));
  return parts;
}
/** A hot little stone with a fuse. */
function cinder() {
  const horn = (a: number, tip: number) => tint(new ConeGeometry(0.11, 0.55, 5).translate(0, 0.72, 0).rotateX(tip).rotateY(a), 0xffc04a, 0x5a2a1c, 0.55);
  return [tint(lump(0.56, 14, 0.42), 0x4b3634, 0x1d1517), tint(new IcosahedronGeometry(0.5, 2), 0xff7a1e, 0xff3a08, 0.95), horn(0, 0.15), horn(2.1, 0.55), horn(4.2, 0.55), eye(0.2, 0.1, 0.52, 0.1, 0xfff0a0), eye(-0.2, 0.1, 0.52, 0.1, 0xfff0a0),
    ...[0, 1, 2, 3].map((i) => tint(new ConeGeometry(0.1, 0.42, 4).rotateX(Math.PI).translate(0.3 * Math.cos(i * 1.57 + 0.78), -0.55, 0.3 * Math.sin(i * 1.57 + 0.78)), 0x3a2a2a, 0x1d1517, 0, 2))];
}
/** Head of the wyrm. Everything with limb 3 is the lower jaw. */
function wyrm() {
  const top = 0x54413f, low = 0x1f171a, hot = 0xff7320, parts = [
    tint(lump(0.62, 41, 0.3).scale(0.95, 0.72, 1.15).translate(0, 0.14, -0.1), top, low), tint(lump(0.4, 47, 0.24).scale(0.92, 0.55, 1.5).translate(0, 0.08, 0.72), top, low),
    tint(lump(0.38, 52, 0.24).scale(0.95, 0.36, 1.55).translate(0, -0.3, 0.62), top, low, 0, 3), tint(new IcosahedronGeometry(0.3, 1).scale(0.8, 0.45, 1.7).translate(0, -0.1, 0.55), hot, 0xff3a06, 0.95)];
  for (const s of [1, -1]) {
    parts.push(eye(s * 0.36, 0.3, 0.48, 0.1, 0xffd23a, 0.5));
    for (const [y, l, w] of [[0.42, 1.25, 0.5], [0.22, 0.85, 0.85], [-0.02, 0.6, 1.05]] as const) parts.push(tint(tube([[[s * 0.34, y, -0.25], 0.14, 0.14], [[s * (0.34 + w * 0.5), y + 0.22, -0.3 - l * 0.55], 0.1, 0.1], [[s * (0.3 + w * 0.55), y + 0.52, -0.3 - l], 0.01, 0.01]], 6), 0xffa04a, low, 0.3));
    for (let i = 0; i < 4; i++) { const z = 0.5 + i * 0.22; parts.push(tint(new ConeGeometry(0.05, 0.24, 4).rotateX(Math.PI).translate(s * (0.3 - i * 0.045), -0.1, z), 0xf2dfc0, 0xf2dfc0), tint(new ConeGeometry(0.045, 0.2, 4).translate(s * (0.3 - i * 0.045), -0.16, z), 0xf2dfc0, 0xf2dfc0, 0, 3)); }
  }
  for (let i = 0; i < 4; i++) parts.push(tint(new ConeGeometry(0.11, 0.5 - i * 0.06, 4).rotateX(-0.7).translate(0, 0.62 - i * 0.06, 0.28 - i * 0.26), 0xff9a44, low, 0.45));
  return parts;
}
/** One ring of its neck: plates over a hot core. */
function coil() {
  const parts = [tint(new IcosahedronGeometry(0.66, 2).scale(1, 1, 0.9), 0xff6a18, 0xd42a04, 0.75)];
  for (let i = 0; i < 7; i++) { const a = (i / 7) * Math.PI * 2; parts.push(tint(lump(0.42, 60 + i, 0.32, 1).scale(1, 0.5, 1.25).translate(0, 0.62, 0).rotateZ(a), 0x54413f, 0x1f171a)); }
  parts.push(tint(new ConeGeometry(0.17, 0.75, 4).rotateX(-0.6).translate(0, 1, -0.1), 0xff9a44, 0x3a2523, 0.3));
  return parts;
}
const SHAPE: Record<FoeKind | 'coil', () => BufferGeometry[]> = { cinder, wyrm, coil, wisp, hexer: () => hexer(), brute: () => brute(), murkmaw: () => brute(true), warden: () => hexer(true) };

/** An instanced crowd of one kind. aAct per body: arms raised, flash, charge, chill. */
export function crowd(kind: FoeKind | 'coil', count: number) {
  const g = mergeGeometries(SHAPE[kind]())!, act = new InstancedBufferAttribute(new Float32Array(count * 4), 4), m = new MeshLambertMaterial({ vertexColors: true });
  g.setAttribute('aAct', act);
  m.onBeforeCompile = (s) => {
    s.uniforms.uTime = env.uTime; s.uniforms.uRim = { value: kind === 'wyrm' || kind === 'coil' || kind === 'cinder' ? new Vector3(0.34, 0.09, 0.02) : new Vector3(0.32, 0.14, 0.44) };
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 aTrait; attribute vec4 aAct; varying float vGlow; varying vec4 vAct; uniform float uTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vGlow = aTrait.x; vAct = aAct;
        if (aTrait.y > 2.5) {
          float a = 0.1 + aAct.x * 0.62; vec3 q = transformed - vec3(0.0, -0.12, -0.2);
          q.yz = mat2(cos(a), -sin(a), sin(a), cos(a)) * q.yz; transformed = q + vec3(0.0, -0.12, -0.2);
        } else if (aTrait.y > 1.5) {
          float id = float(gl_InstanceID) * 2.0, low = smoothstep(0.1, -1.1, position.y);
          transformed.xz += vec2(sin(uTime * 5.0 + position.y * 5.0 + id + position.x * 3.0), cos(uTime * 4.3 + position.y * 4.0 + id + position.z * 3.0)) * 0.13 * low * (1.0 - aAct.w);
          transformed.z -= 0.35 * low * aAct.x;
        } else if (aTrait.y != 0.0) {
          // Arms swing up over the head about the shoulder.
          float a = -aAct.x * 2.5; vec3 q = transformed - vec3(aTrait.y * 0.78, 0.42, 0.12);
          q.yz = mat2(cos(a), sin(a), -sin(a), cos(a)) * q.yz; transformed = q + vec3(aTrait.y * 0.78, 0.42, 0.12);
        }`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vGlow; varying vec4 vAct; uniform vec3 uRim;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.50, 0.86, 1.0), vAct.w * 0.85);')
      .replace('#include <emissivemap_fragment>', `float rim = pow(max(1.0 - max(dot(normalize(vNormal), normalize(vViewPosition)), 0.0), 0.0), 2.0);
        totalEmissiveRadiance += vColor.rgb * vGlow * (1.0 - vAct.w * 0.7) + uRim * rim * (1.0 - vAct.w) + vec3(0.25, 0.6, 0.8) * rim * vAct.w;
        totalEmissiveRadiance += vec3(1.1, 0.22, 0.02) * vAct.z * (0.16 + rim) + vec3(1.0, 0.95, 0.9) * vAct.y * 0.85;`);
  };
  const mesh = new InstancedMesh(g, m, count);
  mesh.frustumCulled = false; mesh.castShadow = true;
  return { mesh, act };
}
