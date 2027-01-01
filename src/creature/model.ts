import {
  BackSide, Bone, Color, CylinderGeometry, MeshBasicMaterial, MeshPhongMaterial, OctahedronGeometry, Skeleton, SkinnedMesh, SphereGeometry, TorusGeometry,
  type BufferGeometry,
} from 'three';
import { PartList, tube, type Section, type V3 } from './shapes';

/** Bone name, parent, bind position in metres with the soles at y = 0 and the face towards +z. */
const RIG = [
  ['hips', '', [0, 1.0, 0]], ['spine', 'hips', [0, 1.1, 0]], ['chest', 'spine', [0, 1.28, 0]], ['neck', 'chest', [0, 1.55, 0]], ['head', 'neck', [0, 1.62, 0.01]],
  ['armL', 'chest', [0.235, 1.47, 0]], ['foreL', 'armL', [0.285, 1.2, -0.01]], ['handL', 'foreL', [0.305, 0.94, 0.01]],
  ['armR', 'chest', [-0.235, 1.47, 0]], ['foreR', 'armR', [-0.285, 1.2, -0.01]], ['handR', 'foreR', [-0.305, 0.94, 0.01]],
  ['legL', 'hips', [0.115, 0.97, 0]], ['shinL', 'legL', [0.14, 0.55, 0.02]], ['footL', 'shinL', [0.15, 0.14, -0.03]],
  ['legR', 'hips', [-0.115, 0.97, 0]], ['shinR', 'legR', [-0.14, 0.55, 0.02]], ['footR', 'shinR', [-0.15, 0.14, -0.03]],
  ['tail0', 'hips', [0, 1.0, -0.08]], ['tail1', 'tail0', [0, 0.93, -0.25]], ['tail2', 'tail1', [0, 0.83, -0.41]], ['tail3', 'tail2', [0, 0.72, -0.56]],
  ['tail4', 'tail3', [0, 0.62, -0.72]], ['tail5', 'tail4', [0, 0.55, -0.9]], ['tail6', 'tail5', [0, 0.52, -1.08]],
] as const satisfies readonly (readonly [string, string, V3])[];

export type BoneName = (typeof RIG)[number][0];
export const BONES = RIG.map((r) => r[0]) as BoneName[];
const B = Object.fromEntries(BONES.map((n, i) => [n, i])) as Record<BoneName, number>;
export const THIGH = 0.42, SHIN = 0.41, HIP_HEIGHT = 1.0;

const NAVY = 0x2a3f73, BLUE = 0x2f7ad6, SKY = 0x59b8f2, WHITE = 0xeaf1f7, STEEL = 0x8c97a6, JOINT = 0x222a3f, GLOW = 0x5ff2ff;

const ball = (p: V3, r: V3, w = 12, h = 8) => new SphereGeometry(1, w, h).scale(...r).translate(...p);
const gem = (p: V3, r: V3) => new OctahedronGeometry(1).scale(...r).translate(...p);
const disc = (p: V3, r: number, t: number) => new CylinderGeometry(r, r, t, 14).rotateZ(Math.PI / 2).translate(...p);
/** A thin luminous inlay along a path. */
const vein = (path: V3[], w = 0.009) => tube(path.map((p, i): Section => [p, i === 0 || i === path.length - 1 ? w * 0.4 : w, w]), 5);
const halo = (p: V3, r: number, t = 0.009) => new TorusGeometry(r, t, 5, 16).rotateY(Math.PI / 2).translate(...p);

function geometry(): BufferGeometry {
  const m = new PartList();
  // Torso
  m.add(B.spine, tube([[[0, 1.0, -0.01], 0.1, 0.075], [[0, 1.13, -0.01], 0.088, 0.07], [[0, 1.28, 0], 0.12, 0.085]], 12), JOINT);
  for (const [i, y, w] of [[0, 1.105, 0.078], [1, 1.17, 0.085], [2, 1.235, 0.096]] as const) {
    m.add(i ? B.spine : B.hips, tube([[[0, y - 0.034, 0.03], w * 0.55, 0.04], [[0, y - 0.012, 0.035], w, 0.056], [[0, y + 0.026, 0.035], w * 0.97, 0.055], [[0, y + 0.036, 0.03], w * 0.6, 0.04]], 10, 0.35), WHITE);
  }
  m.add(B.hips, tube([[[0, 0.865, 0.012], 0.028, 0.035], [[0, 0.93, 0.012], 0.078, 0.075], [[0, 1.02, 0], 0.122, 0.092], [[0, 1.065, 0], 0.105, 0.08]], 12, 0.25), WHITE);
  m.pair(B.hips, B.hips, tube([[[0.05, 1.075, 0.075], 0.02, 0.02], [[0.115, 1.055, 0.04], 0.035, 0.04], [[0.15, 1.07, -0.03], 0.022, 0.05], [[0.12, 1.08, -0.09], 0.012, 0.02]], 8, 0.4), BLUE);
  m.add(B.chest, tube([[[0, 1.25, 0], 0.105, 0.085], [[0, 1.34, 0.005], 0.178, 0.118], [[0, 1.44, 0], 0.205, 0.13], [[0, 1.52, -0.01], 0.15, 0.1], [[0, 1.57, -0.01], 0.07, 0.065]], 14, 0.25), NAVY);
  m.pair(B.chest, B.chest, tube([[[0.05, 1.3, 0.085], 0.045, 0.03], [[0.088, 1.36, 0.095], 0.085, 0.05], [[0.1, 1.44, 0.085], 0.09, 0.056], [[0.1, 1.51, 0.045], 0.05, 0.035]], 9, 0.45), BLUE, 0, 0.55);
  m.add(B.chest, gem([0, 1.415, 0.148], [0.046, 0.062, 0.03]), GLOW, 1.5);
  m.pair(B.chest, B.chest, vein([[0.045, 1.425, 0.148], [0.085, 1.445, 0.146], [0.12, 1.42, 0.135], [0.155, 1.435, 0.112]]), GLOW, 1.3);
  m.pair(B.chest, B.chest, vein([[0.03, 1.365, 0.14], [0.075, 1.345, 0.147], [0.12, 1.36, 0.13]]), GLOW, 1.3);
  // Back plate
  m.add(B.chest, tube([[[0, 1.27, -0.075], 0.03, 0.02], [[0, 1.36, -0.105], 0.075, 0.035], [[0, 1.46, -0.11], 0.12, 0.035], [[0, 1.53, -0.085], 0.06, 0.025]], 8, 0.4), WHITE);
  m.pair(B.spine, B.spine, vein([[0.03, 1.08, -0.085], [0.045, 1.16, -0.082], [0.03, 1.24, -0.09]]), GLOW, 1.2);

  // Head
  m.add(B.neck, tube([[[0, 1.52, 0], 0.05, 0.05], [[0, 1.66, 0], 0.05, 0.05]], 8), JOINT);
  m.add(B.head, tube([[[0, 1.6, -0.01], 0.055, 0.06], [[0, 1.66, -0.005], 0.09, 0.105], [[0, 1.75, 0], 0.104, 0.13], [[0, 1.83, -0.008], 0.088, 0.118], [[0, 1.885, -0.025], 0.05, 0.075], [[0, 1.905, -0.035], 0.015, 0.03]], 14), NAVY);
  m.add(B.head, tube([[[0, 1.578, 0.078], 0.018, 0.02], [[0, 1.61, 0.074], 0.044, 0.045], [[0, 1.655, 0.07], 0.074, 0.062], [[0, 1.695, 0.06], 0.083, 0.068]], 9, 0.2), WHITE, 0, 0.5);
  m.add(B.head, tube([[[0, 1.7, 0.066], 0.082, 0.062], [[0, 1.738, 0.066], 0.084, 0.063]], 12), JOINT);
  m.pair(B.head, B.head, tube([[[0.014, 1.708, 0.131], 0.006, 0.006], [[0.034, 1.717, 0.128], 0.016, 0.013], [[0.062, 1.736, 0.108], 0.013, 0.012], [[0.078, 1.752, 0.09], 0.004, 0.005]], 6), 0xbffaff, 2.2);
  m.pair(B.head, B.head, tube([[[0.012, 1.742, 0.138], 0.012, 0.01], [[0.05, 1.768, 0.118], 0.02, 0.018], [[0.095, 1.8, 0.055], 0.014, 0.02]], 6), BLUE);
  m.add(B.head, tube([[[0, 1.725, 0.138], 0.012, 0.01], [[0, 1.79, 0.128], 0.04, 0.022], [[0, 1.87, 0.075], 0.032, 0.024], [[0, 1.94, -0.02], 0.008, 0.012]], 6), BLUE, 0, 0.4);
  m.add(B.head, gem([0, 1.805, 0.148], [0.015, 0.034, 0.012]), GLOW, 1.8);
  m.pair(B.head, B.head, disc([0.108, 1.71, -0.012], 0.046, 0.036), STEEL);
  m.pair(B.head, B.head, halo([0.128, 1.71, -0.012], 0.028), GLOW, 1.4);
  m.pair(B.head, B.head, tube([[[0.106, 1.72, -0.015], 0.012, 0.03], [[0.13, 1.8, -0.02], 0.02, 0.058], [[0.158, 1.92, -0.055], 0.016, 0.05], [[0.19, 2.05, -0.105], 0.009, 0.028], [[0.212, 2.14, -0.145], 0.002, 0.004]], 8), WHITE, 0, 0.5);
  m.pair(B.head, B.head, tube([[[0.138, 1.79, 0.022], 0.007, 0.012], [[0.152, 1.88, 0.0], 0.007, 0.014], [[0.182, 2.02, -0.066], 0.004, 0.009]], 5), GLOW, 1.0);
  m.pair(B.head, B.head, tube([[[0.07, 1.79, -0.08], 0.014, 0.03], [[0.095, 1.83, -0.16], 0.012, 0.03], [[0.12, 1.885, -0.255], 0.002, 0.005]], 6), BLUE, 0, 0.5);
  // Scarf collar
  const wrap = (y: number, r: number, t: number, tilt: number) => new TorusGeometry(r, t, 8, 18).scale(1.12, 1, 0.8).rotateX(Math.PI / 2 + tilt).translate(0, y, 0.004);
  m.add(B.neck, wrap(1.545, 0.112, 0.045, 0.14), SKY, 0.22);
  m.add(B.neck, wrap(1.592, 0.092, 0.036, -0.1), 0x7fd4ff, 0.26);

  // Arms
  m.pair(B.armL, B.armR, ball([0.262, 1.482, 0], [0.09, 0.094, 0.1]), NAVY);
  m.pair(B.armL, B.armR, tube([[[0.2, 1.55, 0], 0.03, 0.05], [[0.268, 1.562, 0], 0.075, 0.085], [[0.34, 1.52, 0], 0.045, 0.09], [[0.365, 1.44, 0], 0.012, 0.045]], 8, 0.3), BLUE, 0, 0.5);
  m.pair(B.armL, B.armR, halo([0.352, 1.472, 0.0], 0.034), GLOW, 1.4);
  m.pair(B.armL, B.armR, tube([[[0.258, 1.42, 0], 0.045, 0.048], [[0.274, 1.32, -0.004], 0.05, 0.054], [[0.284, 1.22, -0.008], 0.036, 0.04]], 10), WHITE);
  m.pair(B.foreL, B.foreR, ball([0.285, 1.2, -0.01], [0.044, 0.044, 0.044], 10, 6), JOINT);
  m.pair(B.foreL, B.foreR, tube([[[0.287, 1.185, -0.008], 0.036, 0.04], [[0.295, 1.12, -0.002], 0.062, 0.067], [[0.302, 1.03, 0.004], 0.054, 0.058], [[0.305, 0.965, 0.01], 0.038, 0.04]], 10, 0.2), BLUE);
  m.pair(B.foreL, B.foreR, tube([[[0.345, 0.98, 0.0], 0.012, 0.03], [[0.366, 1.08, -0.01], 0.017, 0.055], [[0.368, 1.2, -0.035], 0.013, 0.042], [[0.358, 1.31, -0.07], 0.002, 0.006]], 7), NAVY, 0, 0.5);
  m.pair(B.foreL, B.foreR, vein([[0.366, 1.0, 0.004], [0.386, 1.08, -0.004], [0.384, 1.17, -0.028], [0.37, 1.24, -0.05]]), GLOW, 1.3);
  m.pair(B.handL, B.handR, tube([[[0.305, 0.95, 0.01], 0.028, 0.032], [[0.306, 0.905, 0.012], 0.024, 0.045], [[0.306, 0.868, 0.014], 0.018, 0.04]], 8, 0.4), JOINT);
  for (const z of [-0.018, 0.014, 0.046]) m.pair(B.handL, B.handR, tube([[[0.306, 0.875, z], 0.013, 0.014], [[0.305, 0.83, z + 0.004], 0.012, 0.012], [[0.292, 0.785, z + 0.006], 0.002, 0.002]], 6), WHITE);
  m.pair(B.handL, B.handR, tube([[[0.295, 0.915, 0.05], 0.013, 0.013], [[0.285, 0.875, 0.075], 0.011, 0.011], [[0.278, 0.84, 0.08], 0.002, 0.002]], 6), WHITE);

  // Legs
  m.pair(B.legL, B.legR, ball([0.118, 0.965, 0], [0.075, 0.075, 0.075], 10, 7), JOINT);
  m.pair(B.legL, B.legR, tube([[[0.13, 1.0, 0], 0.05, 0.05], [[0.142, 0.92, 0.004], 0.085, 0.1], [[0.145, 0.82, 0.01], 0.09, 0.11], [[0.143, 0.7, 0.014], 0.068, 0.082], [[0.14, 0.6, 0.016], 0.05, 0.056]], 12, 0.2), NAVY);
  m.pair(B.legL, B.legR, tube([[[0.185, 0.985, 0.0], 0.02, 0.04], [[0.212, 0.9, 0.006], 0.028, 0.075], [[0.215, 0.79, 0.012], 0.024, 0.07], [[0.19, 0.67, 0.016], 0.012, 0.035]], 8, 0.3), BLUE, 0, 0.5);
  m.pair(B.legL, B.legR, vein([[0.222, 0.955, 0.045], [0.243, 0.88, 0.05], [0.24, 0.79, 0.045], [0.222, 0.74, 0.02], [0.206, 0.68, 0.02]]), GLOW, 1.3);
  m.pair(B.shinL, B.shinR, tube([[[0.14, 0.625, 0.055], 0.028, 0.02], [[0.14, 0.575, 0.066], 0.05, 0.035], [[0.14, 0.51, 0.06], 0.038, 0.028], [[0.14, 0.47, 0.05], 0.012, 0.012]], 7, 0.2), WHITE, 0, 0.5);
  m.pair(B.shinL, B.shinR, disc([0.16, 0.55, 0.01], 0.04, 0.09), STEEL);
  m.pair(B.shinL, B.shinR, tube([[[0.14, 0.56, 0.01], 0.044, 0.048], [[0.143, 0.46, -0.004], 0.062, 0.076], [[0.146, 0.36, -0.014], 0.056, 0.066], [[0.149, 0.22, -0.024], 0.036, 0.042], [[0.15, 0.15, -0.028], 0.036, 0.04]], 11, 0.15), BLUE);
  m.pair(B.shinL, B.shinR, tube([[[0.143, 0.45, 0.055], 0.03, 0.016], [[0.146, 0.36, 0.04], 0.034, 0.02], [[0.149, 0.2, 0.01], 0.016, 0.014]], 6, 0.2), NAVY, 0, 0.5);
  m.pair(B.shinL, B.shinR, gem([0.144, 0.435, 0.07], [0.015, 0.034, 0.01]), GLOW, 1.4);
  m.pair(B.shinL, B.shinR, tube([[[0.15, 0.17, -0.06], 0.014, 0.018], [[0.15, 0.23, -0.092], 0.013, 0.026], [[0.15, 0.3, -0.135], 0.002, 0.004]], 6), WHITE);
  m.pair(B.footL, B.footR, disc([0.15, 0.135, -0.03], 0.034, 0.095), STEEL);
  m.pair(B.footL, B.footR, tube([[[0.15, 0.06, -0.085], 0.034, 0.035], [[0.15, 0.075, -0.03], 0.05, 0.06], [[0.152, 0.055, 0.05], 0.062, 0.045], [[0.153, 0.035, 0.105], 0.05, 0.026]], 9, 0.35), NAVY);
  m.pair(B.footL, B.footR, tube([[[0.15, 0.125, 0.0], 0.03, 0.02], [[0.152, 0.098, 0.05], 0.042, 0.02], [[0.153, 0.06, 0.1], 0.03, 0.014]], 7, 0.3), BLUE);
  for (const [x, z] of [[0.112, 0.085], [0.153, 0.1], [0.194, 0.085]] as const) {
    m.pair(B.footL, B.footR, tube([[[x, 0.032, z], 0.02, 0.026], [[x, 0.034, z + 0.05], 0.016, 0.02], [[x, 0.008, z + 0.105], 0.002, 0.004]], 6), WHITE);
  }
  m.pair(B.footL, B.footR, tube([[[0.15, 0.04, -0.09], 0.018, 0.022], [[0.15, 0.03, -0.125], 0.012, 0.014], [[0.15, 0.006, -0.155], 0.002, 0.003]], 6), WHITE);

  // Tail: one smooth sweep, weighted between neighbouring bones.
  const joints = RIG.filter((r) => r[0].startsWith('tail')).map((r) => r[2] as V3);
  const path: V3[] = [...joints, [0, 0.545, -1.27], [0, 0.6, -1.4]];
  const wide = [0.07, 0.066, 0.06, 0.052, 0.044, 0.036, 0.027, 0.015, 0.002];
  const tail = m.add(B.tail0, tube(path.map((p, i): Section => [p, wide[i]!, wide[i]! * 0.86]), 10), NAVY, 0, 1.2);
  const spine = m.add(B.tail0, vein(path.slice(0, 7).map((p, i): V3 => [p[0], p[1] + wide[i]! * 0.84, p[2] - wide[i]! * 0.2]), 0.011), GLOW, 1.2);
  const white = new Color(WHITE);
  for (const g of [tail, spine]) {
    const p = g.attributes.position!, n = g.attributes.normal!, si = g.attributes.skinIndex!, sw = g.attributes.skinWeight!;
    for (let i = 0; i < p.count; i++) {
      const z = p.getZ(i);
      let k = 0;
      while (k < 6 && z < joints[k + 1]![2]) k++;
      const near = joints[k]![2], far = k < 6 ? joints[k + 1]![2] : -1.27, f = Math.min(1, Math.max(0, (near - z) / (near - far)));
      // Blend towards the previous bone near a joint, so bends stay round.
      const back = k > 0 ? Math.max(0, 0.5 - f) : 0, ahead = k < 6 ? Math.max(0, f - 0.5) : 0;
      si.setXYZW(i, B.tail0 + k, B.tail0 + (back > 0 ? k - 1 : Math.min(6, k + 1)), 0, 0);
      sw.setXYZW(i, 1 - back - ahead, back + ahead, 0, 0);
      if (g === tail && (z < -1.0 || n.getY(i) < -0.45)) g.attributes.color!.setXYZ(i, white.r, white.g, white.b);
    }
  }
  return m.build();
}

export function buildCreature() {
  const bones = RIG.map(([name]) => { const b = new Bone(); b.name = name; return b; });
  RIG.forEach(([, parent, p], i) => {
    const at = RIG.find((r) => r[0] === parent);
    bones[i]!.position.set(p[0] - (at?.[2][0] ?? 0), p[1] - (at?.[2][1] ?? 0), p[2] - (at?.[2][2] ?? 0));
    if (at) bones[B[at[0]]]!.add(bones[i]!);
  });
  const uGlow = { value: 1 };
  const material = new MeshPhongMaterial({ vertexColors: true, shininess: 70, specular: 0x5a6f8c });
  material.onBeforeCompile = (s) => {
    s.uniforms.uGlow = uGlow;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aGlow; varying float vGlow;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = aGlow;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vGlow; uniform float uGlow;')
      .replace('#include <emissivemap_fragment>', `
        // Inlays shine by themselves; a cool rim lifts dark armour off dark water.
        totalEmissiveRadiance += vColor.rgb * vGlow * uGlow;
        float rim = pow(max(1.0 - max(dot(normal, normalize(vViewPosition)), 0.0), 0.0), 3.0);
        totalEmissiveRadiance += vec3(0.16, 0.36, 0.52) * rim;`);
  };
  const g = geometry();
  const mesh = new SkinnedMesh(g, material);
  mesh.add(bones[0]!);
  mesh.updateMatrixWorld(true);
  const skeleton = new Skeleton(bones);
  mesh.bind(skeleton);
  mesh.castShadow = true;
  mesh.frustumCulled = false;

  // Ink line: the same skin, pushed out and turned inside out.
  const ink = new MeshBasicMaterial({ color: 0x0b1226, side: BackSide });
  ink.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aGlow;')
      .replace('#include <begin_vertex>', 'vec3 transformed = position + normal * (aGlow > 0.5 ? -0.004 : 0.0075);');
  };
  const outline = new SkinnedMesh(g, ink);
  outline.bind(skeleton, mesh.bindMatrix);
  outline.frustumCulled = false;
  return { mesh, outline, bones, uGlow };
}
