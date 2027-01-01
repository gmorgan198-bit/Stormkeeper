import { BufferGeometry, ConeGeometry, CylinderGeometry, InstancedMesh, Matrix4, Mesh, MeshLambertMaterial, OctahedronGeometry, Quaternion, RingGeometry, Scene, ShaderMaterial, TorusGeometry, Vector3, BoxGeometry, type Texture } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { damp, lerp, rng } from '../core/math';
import { RAPIER, type Physics } from '../physics';
import { Crystal } from './crystal';
import { ALTARS, CINDER, GATE, LAVA, TOWARDS, lavaAt, terrainHeight, terrainNormalY } from './layout';
import { merge, part } from './landmarks';
import { LIVING_GLSL } from './living';
import type { Particles } from './particles';
import { SKY_GLSL, env } from './sky';

const BASALT = 0x4a4449, COAL = 0x242025, RUST = 0x7d4630, GOLD = 0xd8a24a;

/** Cinder Isle: lava, the three altars, and the gate of the Kiln. */
export class Cinder {
  /** What each altar answers to, by its place in ALTARS. */
  marks: Vector3[];
  private gems: Crystal[];
  private slab: Mesh;
  private studs: Mesh[];
  private bar: RAPIER.Collider;
  private open = 0;
  private closedY: number;
  private puff = 0;
  private ash = 0;

  constructor(scene: Scene, physics: Physics, private particles: Particles, grain: Texture) {
    const stone = new MeshLambertMaterial({ vertexColors: true, map: grain }), yaw = Math.atan2(TOWARDS.x, TOWARDS.z);
    const place = (g: BufferGeometry, x: number, y: number, z: number, turn = 0) => { const m = new Mesh(g, stone); m.position.set(x, y, z); m.rotation.y = turn; m.castShadow = m.receiveShadow = true; scene.add(m); return m; };

    // Molten rock: all of it in one piece
    const discs = LAVA.map((l) => { const g = new RingGeometry(l.inner, l.r, 56, 10).rotateX(-Math.PI / 2).translate(l.x, l.y, l.z); return g; });
    const lava = new Mesh(mergeGeometries(discs)!, new ShaderMaterial({
      uniforms: env,
      vertexShader: 'varying vec3 vW; uniform float uTime; void main() { vW = position; vW.y += sin(uTime * 0.8 + position.x * 0.5) * cos(uTime * 0.6 + position.z * 0.4) * 0.05; gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0); }',
      fragmentShader: `precision highp float; varying vec3 vW; uniform float uTime; uniform sampler2D uNoise; ${SKY_GLSL} ${LIVING_GLSL}
        void main() {
          vec2 p = vW.xz; float slow = uTime * 0.006;
          float warp = texture2D(uNoise, p * 0.021 + slow).a, a = texture2D(uNoise, p * 0.045 + vec2(warp * 0.35, -slow * 1.6)).a, b = texture2D(uNoise, p * 0.13 - vec2(slow * 2.0, warp * 0.3)).a;
          float heat = a * 0.66 + b * 0.34, pulse = 0.5 + 0.5 * sin(uTime * 0.9 + warp * 14.0);
          // A dark skin that the heat keeps tearing open
          vec3 c = mix(vec3(0.07, 0.016, 0.012), vec3(0.85, 0.075, 0.008), smoothstep(0.34, 0.47, heat));
          c = mix(c, vec3(2.5, 0.52, 0.04), smoothstep(0.45, 0.56, heat)); c = mix(c, vec3(3.4, 1.65, 0.32), smoothstep(0.57, 0.72, heat + 0.05 * pulse));
          // Cold turns it to rock you can stand on, which glows again along its cracks as it thins
          float ice = livingAt(p + (b - 0.5) * 1.2).r;
          if (ice > 0.02) {
            float seam = abs(texture2D(uNoise, p * 0.085 + 0.4).a - 0.5), thin = 1.0 - smoothstep(0.4, 0.95, ice);
            vec3 rock = mix(vec3(0.055, 0.05, 0.06), vec3(0.20, 0.20, 0.23), b) * mix(1.0, 0.4, uNight); rock = mix(rock, vec3(0.56, 0.72, 0.80) * mix(1.0, 0.35, uNight), smoothstep(0.55, 1.0, ice) * smoothstep(0.42, 0.62, b) * 0.65);
            rock += vec3(2.4, 0.42, 0.03) * smoothstep(0.012 + 0.05 * thin, 0.0, seam) * (0.25 + 0.9 * thin);
            c = mix(c, rock, smoothstep(0.2, 0.38, ice));
          }
          c = mix(c, horizonColor(), smoothstep(90.0, 520.0, distance(vW, cameraPosition)));
          gl_FragColor = vec4(c, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    lava.matrixAutoUpdate = false; scene.add(lava);

    // Altars, each on its own rock in the middle of a pool
    const base = [part(new CylinderGeometry(1.25, 1.6, 0.5, 7).translate(0, 0.15, 0), BASALT, COAL), part(new CylinderGeometry(0.42, 0.62, 1.1, 7).translate(0, 0.9, 0), BASALT, COAL)], claws = (n: number) => Array.from({ length: n }, (_, i) => part(new ConeGeometry(0.14, 1.1, 5).rotateX(-0.45).translate(0, 1.55, 0.62).rotateY((i / n) * Math.PI * 2), RUST, COAL));
    const crown: Record<string, BufferGeometry[]> = {
      ember: [part(new CylinderGeometry(0.85, 0.4, 0.5, 9, 1, true).translate(0, 1.6, 0), RUST, COAL), part(new CylinderGeometry(0.72, 0.72, 0.06, 9).translate(0, 1.66, 0), 0x1a1214), ...claws(5)],
      star: [part(new TorusGeometry(0.95, 0.07, 6, 28).rotateX(1.1).translate(0, 2.3, 0), GOLD), part(new TorusGeometry(0.75, 0.05, 6, 24).rotateX(-0.6).rotateZ(0.5).translate(0, 2.3, 0), GOLD)],
      surge: [part(new CylinderGeometry(1, 0.5, 0.45, 12).translate(0, 1.6, 0), 0x3f6a86, COAL), part(new TorusGeometry(0.96, 0.1, 6, 20).rotateX(Math.PI / 2).translate(0, 1.82, 0), 0x6fa6bf)],
    };
    this.gems = ALTARS.map((a) => {
      const y = terrainHeight(a.x, a.z);
      place(merge([...base, ...crown[a.kind]!].map((g) => g.clone())), a.x, y, a.z, yaw);
      physics.fixed(RAPIER.ColliderDesc.cylinder(0.85, 0.75).setTranslation(a.x, y + 0.9, a.z));
      const gem = new Crystal({ ember: 0xff8a2a, star: 0xb07cff, surge: 0x4fb8ff }[a.kind], 0.5, 2.35);
      gem.group.position.set(a.x, y, a.z); scene.add(gem.group);
      return gem;
    });
    this.marks = ALTARS.map((a) => new Vector3(a.x, terrainHeight(a.x, a.z) + 2.1, a.z));

    // The gate: two shoulders of rock, a lintel, and a slab with a stud for each altar
    const gy = (this.closedY = terrainHeight(GATE.x, GATE.z));
    place(merge([
      ...[-1, 1].flatMap((s) => [part(new CylinderGeometry(0.95, 1.5, 7.6, 6).translate(s * 3.9, 3.2, 0), BASALT, COAL), part(new CylinderGeometry(0.7, 1.05, 5.4, 6).translate(s * 5.4, 2.4, 0.5), BASALT, COAL), part(new ConeGeometry(0.75, 2.2, 6).translate(s * 3.9, 8, 0), RUST, COAL)]),
      part(new BoxGeometry(9, 1.1, 1.9).translate(0, 7, 0), BASALT, COAL), part(new BoxGeometry(6, 0.35, 2.1).translate(0, 7.1, 0), RUST),
    ]), GATE.x, gy - 0.4, GATE.z, yaw);
    for (const s of [-1, 1]) physics.fixed(RAPIER.ColliderDesc.cuboid(1.5, 4, 1).setTranslation(GATE.x + Math.cos(yaw) * s * 4.4, gy + 3, GATE.z - Math.sin(yaw) * s * 4.4).setRotation(new Quaternion().setFromAxisAngle(UP, yaw)));
    this.slab = place(merge([part(new BoxGeometry(6.4, 6.8, 0.8).translate(0, 3.1, 0), 0x5a5054, COAL), ...[1.2, 4.9].map((y) => part(new BoxGeometry(6.4, 0.3, 1).translate(0, y, 0), RUST, 0x4d2c22)), part(new TorusGeometry(1.5, 0.12, 6, 30).translate(0, 3.1, 0.42), GOLD)]), GATE.x, gy, GATE.z, yaw);
    this.bar = physics.fixed(RAPIER.ColliderDesc.cuboid(3.2, 4.4, 0.5).setTranslation(GATE.x, gy + 3.2, GATE.z).setRotation(new Quaternion().setFromAxisAngle(UP, yaw)));
    this.studs = ALTARS.map((a, i) => {
      const m = new Mesh(new OctahedronGeometry(0.42), new MeshLambertMaterial({ color: 0x3a3438, emissive: { ember: 0xff8a2a, star: 0xb07cff, surge: 0x4fb8ff }[a.kind], emissiveIntensity: 0.05, flatShading: true }));
      const t = (i * Math.PI * 2) / 3 + Math.PI / 2; m.position.set(Math.cos(t) * 1.5, 3.1 + Math.sin(t) * 1.5, 0.5); this.slab.add(m);
      return m;
    });

    // Columns of cooled rock in broken steps, and trees that burned where they stood
    const r = rng(77), m = new Matrix4(), q = new Quaternion(), s = new Vector3(), p = new Vector3(), column = part(new CylinderGeometry(0.62, 0.62, 1, 6), 0x5f585c, COAL);
    const clear = (x: number, z: number, d: number) => { const dx = x - CINDER.x, dz = z - CINDER.z, along = dx * TOWARDS.x + dz * TOWARDS.z; return terrainHeight(x, z) > 1 && lavaAt(x, z) === null && !(along > 0 && Math.abs(dx * TOWARDS.z - dz * TOWARDS.x) < d) && ALTARS.every((a) => Math.hypot(a.x - x, a.z - z) > 7.2); };
    const columns: Matrix4[] = [], snags: Matrix4[] = [];
    for (let i = 0; i < 900 && columns.length < 130; i++) {
      const a = r() * 6.28, d = 17.5 + r() * 21, x = CINDER.x + Math.cos(a) * d, z = CINDER.z + Math.sin(a) * d;
      if (!clear(x, z, 6)) continue;
      for (let k = 0; k < 5; k++) {
        const cx = x + (k % 3) * 1.1 - 1.1, cz = z + Math.floor(k / 3) * 1.05 + (k % 2) * 0.55, h = 0.8 + r() * (d < 21 ? 4.6 : 2.2), y = terrainHeight(cx, cz);
        if (y < 0.5 || !clear(cx, cz, 5)) continue;
        columns.push(m.compose(p.set(cx, y + h / 2 - 0.7, cz), q.setFromAxisAngle(UP, r() * 0.3), s.set(1, h + 0.9, 1)).clone());
        physics.fixed(RAPIER.ColliderDesc.cylinder((h + 0.9) / 2, 0.58).setTranslation(cx, y + h / 2 - 0.7, cz));
      }
    }
    for (let i = 0; i < 500 && snags.length < 16; i++) {
      const a = r() * 6.28, d = 24 + r() * 13, x = CINDER.x + Math.cos(a) * d, z = CINDER.z + Math.sin(a) * d;
      if (!clear(x, z, 4) || terrainNormalY(x, z) < 0.85) continue;
      snags.push(m.compose(p.set(x, terrainHeight(x, z) - 0.15, z), q.setFromAxisAngle(UP, r() * 6), s.setScalar(0.8 + r() * 0.6)).clone());
      physics.fixed(RAPIER.ColliderDesc.cylinder(1.6, 0.2).setTranslation(x, terrainHeight(x, z) + 1.5, z));
    }
    const snag = merge([part(new CylinderGeometry(0.1, 0.27, 3.6, 6).rotateZ(0.09).translate(0, 1.7, 0), 0x2b2426, 0x17130f), ...[[0.9, 2.1, 0.9], [2.9, 2.6, 0.75], [4.9, 1.7, 0.8], [1.9, 3.1, 0.6]].map(([t, y, l]) => part(new CylinderGeometry(0.03, 0.09, l! * 1.7, 5).translate(0, l! * 0.85, 0).rotateZ(-0.95).rotateY(t!).translate(-0.1, y!, 0), 0x2b2426, 0x17130f))]);
    for (const [g, list] of [[column, columns], [snag, snags]] as const) { const im = new InstancedMesh(g, stone, list.length); list.forEach((x, i) => im.setMatrixAt(i, x)); im.castShadow = im.receiveShadow = true; im.computeBoundingSphere(); scene.add(im); }
  }

  /** lit: which altars are awake. Returns true on the frame that the gate begins to open. */
  update(dt: number, time: number, player: Vector3, lit: boolean[]) {
    const near = Math.hypot(player.x - CINDER.x, player.z - CINDER.z), all = lit.every(Boolean), before = this.open;
    this.gems.forEach((g, i) => { g.group.visible = near < 150; g.update(dt, time, lit[i] ? 1 : 0.1, lit[i] ? 0.45 : 0); });
    this.studs.forEach((s, i) => { s.visible = near < 110; const m = s.material as MeshLambertMaterial; m.emissiveIntensity = lerp(m.emissiveIntensity, lit[i] ? 2.4 : 0.05, damp(2, dt)); s.rotation.y += dt * (lit[i] ? 1.5 : 0); });
    // The slab grinds down into the ground.
    this.open = all ? Math.min(1, this.open + dt / 3.2) : 0;
    this.slab.position.y = this.closedY - this.open * 7.4 + (this.open > 0 && this.open < 1 ? Math.sin(time * 50) * 0.03 : 0); this.slab.visible = this.open < 1;
    if (this.bar.isEnabled() === all) this.bar.setEnabled(!all);
    if (this.open > 0 && this.open < 1 && near < 80) this.particles.emit({ at: v.set(GATE.x + (Math.random() - 0.5) * 6, this.closedY + 0.3, GATE.z + (Math.random() - 0.5) * 4), count: 2, spread: 0.5, velocity: up, scatter: 1.2, life: 1.4, size: 1, grow: 1.4, look: 'mist', color: [0.5, 0.44, 0.42], alpha: 0.45 });
    if (near > 75) return all && before === 0;

    for (this.puff += dt * 26; this.puff > 1; this.puff--) {
      const l = LAVA[Math.floor(Math.random() * LAVA.length)]!, a = Math.random() * 6.28, d = l.inner + Math.random() * (l.r - l.inner); v.set(l.x + Math.cos(a) * d, l.y + 0.1, l.z + Math.sin(a) * d);
      if (lavaAt(v.x, v.z) === null) continue;
      if (Math.random() < 0.72) this.particles.emit({ at: v, count: 1, velocity: up, scatter: 0.9, gravity: -0.6, life: 2.6, size: 0.12, look: 'spark', color: [1, 0.55, 0.18], alpha: 1, glow: 1 }); else this.particles.emit({ at: v, count: 1, velocity: up, scatter: 0.5, life: 0.9, size: 0.9, grow: 0.3, look: 'flame', color: [1, 0.42, 0.1], alpha: 0.7, glow: 0.8 });
    }
    // Ash, falling like snow
    for (this.ash += dt * 16; this.ash > 1; this.ash--) this.particles.emit({ at: v.set(player.x + (Math.random() - 0.5) * 34, player.y + 5 + Math.random() * 6, player.z + (Math.random() - 0.5) * 34), count: 1, velocity: fall, scatter: 0.5, life: 5, size: 0.1, grow: 0, look: 'dot', color: [0.62, 0.58, 0.58], alpha: 0.75 });
    for (const [i, a] of ALTARS.entries()) if (lit[i] && a.kind === 'ember' && Math.random() < dt * 30) this.particles.emit({ at: v.set(a.x, terrainHeight(a.x, a.z) + 1.8, a.z), count: 1, spread: 0.3, velocity: up, scatter: 0.5, life: 0.9, size: 1.1, grow: 0.2, look: 'flame', color: [1, 0.5, 0.14], alpha: 0.9, glow: 0.8 });
    return all && before === 0;
  }
  /** Puts the gate where it belongs without the show. */
  settle(open: boolean) { this.open = open ? 1 : 0; }
}
const UP = new Vector3(0, 1, 0), up = new Vector3(0, 1.8, 0), fall = new Vector3(1.1, -1.5, -0.6), v = new Vector3();
