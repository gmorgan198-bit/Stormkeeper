import {
  BufferAttribute, BufferGeometry, ConeGeometry, InstancedMesh, Matrix4, MeshPhongMaterial, Quaternion, Scene, Vector3,
} from 'three';
import { noise2, rng, smoothstep } from '../core/math';
import { terrainHeight } from '../world/layout';
import { ICE_GLSL } from '../world/iceLook';
import { LASTING } from '../world/living';
import { SKY_GLSL, env } from '../world/sky';
import type { IcePatch } from '../world/waves';
import { settle, type ElementWorld } from './shared';

const RADIUS = 10.5;
/** The middle of the frozen area, measured from the caster, who stands just inside it. */
export const SHEET_AHEAD = 8;
/** Seconds for the freezing front to cross it. */
export const CREEP = 2.3;
/** How long the swell stays calm under a sheet: about as long as the ice holds. */
const CALM = 27, SPIKES = 70;

interface Front { o: Vector3; x: number; z: number; age: number; wait: number }
interface Spike { until: number; born: number; at: Vector3; turn: Quaternion; size: Vector3 }

/**
 * Ice as one continuous thing. A front of frost runs out from the caster and the surface it crosses freezes, sea or
 * land, in the living grid. The sheet carries weight, joins up with other ice, thins from its rim, cracks into
 * floes and melts. On land, needles of ice push up behind the front.
 */
export class Ice {
  /** Fires with a place and a loudness 0..1 as ice creaks, cracks and breaks. */
  onCreak: ((at: Vector3, force: number) => void)[] = [];
  private fronts: Front[] = [];
  private calms: { patch: IcePatch; tick: number }[] = [];
  private spikes: Spike[] = Array.from({ length: SPIKES }, () => ({ until: 0, born: 0, at: new Vector3(), turn: new Quaternion(), size: new Vector3() }));
  private mesh: InstancedMesh;
  private next = 0;

  constructor(scene: Scene, private w: ElementWorld) {
    // Needles in clusters: one tall, three leaning away from it, each a slightly bent shard.
    const pos: number[] = [], r = rng(8);
    for (let i = 0; i < 4; i++) {
      const g = new ConeGeometry(1, 1, 5, 3).toNonIndexed(), p = g.attributes.position!, h = i ? 0.35 + r() * 0.35 : 1, w = i ? 0.5 + r() * 0.25 : 1, a = i * 2.1 + r(), lean = i ? 0.35 + r() * 0.4 : 0.06;
      for (let k = 0; k < p.count; k++) {
        const y = p.getY(k) + 0.5, wide = w * (1 - 0.25 * Math.sin(y * 3)), twist = y * 0.5, x = p.getX(k) * wide, z = p.getZ(k) * wide * 0.8;
        pos.push(x * Math.cos(twist) - z * Math.sin(twist) + Math.cos(a) * (y * y * lean * 4 + (i ? 0.8 : 0)), y * h, x * Math.sin(twist) + z * Math.cos(twist) + Math.sin(a) * (y * y * lean * 4 + (i ? 0.8 : 0)));
      }
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3)); g.computeVertexNormals();
    const m = new MeshPhongMaterial({ transparent: true, shininess: 200, specular: 0xbfe6f2 });
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, env, { uFerns: { value: w.ferns }, uDetail: { value: w.detail } });
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec4 vIce;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvIce = vec4((modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz, position.y);');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nuniform sampler2D uFerns; uniform sampler2D uDetail; varying vec4 vIce; ${SKY_GLSL} ${ICE_GLSL}`)
        .replace('#include <emissivemap_fragment>', `
          vec3 eye = normalize(cameraPosition - vIce.xyz), wn = normalize((vec4(normal, 0.0) * viewMatrix).xyz); float shine;
          vec3 ice = iceColor(wn, eye, vIce.xz * 0.6 + vIce.y * vec2(0.9, 0.5), smoothstep(0.45, 1.0, vIce.w) * 0.5, 0.0, shine);
          // Light soaks through and comes out turquoise.
          ice = mix(ice, mix(vec3(0.12, 0.60, 0.76), vec3(0.76, 0.97, 1.0), pow(max(1.0 - abs(dot(wn, eye)), 0.0), 1.5)) * (1.0 - uStorm * 0.35), 0.6);
          diffuseColor = vec4(ice * 0.7, 0.88); totalEmissiveRadiance += ice * (0.28 + 0.35 * shine);`);
    };
    this.mesh = new InstancedMesh(g, m, SPIKES);
    this.mesh.castShadow = true; this.mesh.frustumCulled = false; this.mesh.renderOrder = 2;
    for (let i = 0; i < SPIKES; i++) this.mesh.setMatrixAt(i, zero);
    scene.add(this.mesh);
    w.physics.onStep.push((dt) => this.step(dt));
  }

  /** Starts freezing whatever lies ahead of a caster at o. */
  freeze(o: Vector3, dir: Vector3) {
    const x = o.x + dir.x * SHEET_AHEAD, z = o.z + dir.z * SHEET_AHEAD, sea = (px: number, pz: number) => terrainHeight(px, pz) < -0.4;
    this.fronts.push({ o: o.clone(), x, z, age: 0, wait: 0 });
    if ([-6, 0, 6].some((d) => sea(x + dir.x * d, z + dir.z * d))) this.calms.push({ patch: this.w.waves.addIce(x, z, RADIUS, CALM), tick: 3 });
    for (let i = 0; i < 20; i++) {
      // Needles crowd along the path of the cast and thin out to the sides.
      const f = i / 20, side = (Math.random() - 0.5) * (3 + f * 10), along = 3 + f * 13;
      const px = o.x + dir.x * along - dir.z * side, pz = o.z + dir.z * along + dir.x * side, y = terrainHeight(px, pz);
      if (y > 0.3) this.spike(at.set(px, y, pz), 0.25 + (along / 17) * CREEP, 9 + Math.random() * 2, 0.6 + f * 0.8);
    }
  }

  /** A crown of crystal around a caster at o, spreading outward over whatever ground or sea is there. */
  ring(o: Vector3, reach: number) {
    for (let i = 0; i < 34; i++) {
      const outer = i % 3, a = (i / 34) * Math.PI * 2 + Math.random() * 0.15, d = reach * (0.42 + outer * 0.24) + Math.random() * 0.5, x = o.x + Math.cos(a) * d, z = o.z + Math.sin(a) * d, y = Math.max(terrainHeight(x, z), this.w.waves.sample(x, z).y);
      if (Math.abs(y - o.y) < 3.5) this.spike(at.set(x, y, z), 0.1 + d * 0.035, 3.4 + Math.random(), 1.25 + outer * 0.35);
    }
    this.w.living.freeze(o.x, o.z, reach, 1, (near) => 1.1 * smoothstep(0, 0.45, near));
  }
  /** One needle, for breath that plays on the ground. */
  needle(p: Vector3) { this.spike(p, 0, 3.2, 0.55); }

  private spike(p: Vector3, delay: number, life: number, size: number) {
    const s = this.spikes[this.next]!, k = size * (0.55 + Math.random() * 0.9), now = this.w.physics.time;
    this.next = (this.next + 1) % SPIKES;
    s.born = now + delay; s.until = now + life; s.at.copy(p).setY(p.y - 0.12);
    s.turn.setFromAxisAngle(v.set(Math.random() - 0.5, 4 * (Math.random() - 0.5), Math.random() - 0.5).normalize(), Math.random() * 0.9);
    s.size.set(k * 0.16, k * (0.8 + Math.random() * 0.9), k * 0.16);
  }

  /** Is this place solidly frozen? */
  covers(x: number, z: number) { return this.w.living.iceAt(x, z) > 0.6; }

  /** Blows a hole in the ice, cracks what is around it and throws chunks. Returns whether there was any. */
  shatter(p: Vector3, radius: number, force = 1, keep = 0) {
    const { living, chunks, waves, particles } = this.w;
    if (living.iceAt(p.x, p.z) < 0.3) return false;
    living.wear(p.x, p.z, radius, keep);
    const sea = Math.max(terrainHeight(p.x, p.z), waves.sample(p.x, p.z).y);
    for (let i = 0; i < 9 * force; i++) {
      const a = Math.random() * 6.28, d = Math.random() * radius * 0.45;
      chunks.toss('ice', at.set(p.x + Math.cos(a) * d, sea + 0.5, p.z + Math.sin(a) * d), v.set(Math.cos(a) * (2 + Math.random() * 5), 5 + Math.random() * 6 * force, Math.sin(a) * (2 + Math.random() * 5)), 0.35 + Math.random() * 0.5);
    }
    particles.emit({ at: at.set(p.x, sea + 0.4, p.z), count: 40 * force, spread: radius * 0.3, velocity: v.set(0, 5, 0), scatter: 5, gravity: 11, life: 1.2, size: 0.16, look: 'spark', color: [0.8, 0.96, 1], alpha: 1, glow: 0.6 });
    particles.emit({ at, count: 12 * force, spread: radius * 0.35, velocity: v.set(0, 1.6, 0), scatter: 1.8, life: 2.2, size: 1.4, grow: 1.7, look: 'mist', color: [0.88, 0.97, 1], alpha: 0.4 });
    // Broken ice lets the swell back in.
    for (const c of this.calms) if (Math.hypot(c.patch.x - p.x, c.patch.z - p.z) < RADIUS) c.patch.life = Math.min(c.patch.life, this.w.physics.time - c.patch.born + 2.5);
    for (const f of this.onCreak) f(at, 1);
    return true;
  }

  reset() { this.fronts.length = this.calms.length = 0; for (const s of this.spikes) s.until = 0; }

  private step(dt: number) {
    const { living, particles, physics } = this.w;
    for (const f of this.fronts) {
      f.age += dt;
      if ((f.wait -= dt) > 0) continue;
      f.wait = 0.066;
      const run = (f.age / CREEP) * RADIUS * 1.95 + 1;
      living.freeze(f.x, f.z, RADIUS * 1.25, 0.11, (near) => LASTING * smoothstep(0.1, 0.55, near) + 0.15, (x, z) => {
        // A ragged outline and a ragged front, so that no two sheets look alike.
        const rough = noise2(x * 0.24 + 60, z * 0.24 + 60);
        return Math.hypot(x - f.x, z - f.z) < RADIUS * (0.78 + 0.42 * rough) && Math.hypot(x - f.o.x, z - f.o.z) + (noise2(x * 0.5 + 90, z * 0.5) - 0.5) * 4 < run;
      });
      if (f.age > CREEP) continue;
      // Breath of cold along the front.
      const a = Math.atan2(f.z - f.o.z, f.x - f.o.x) + (Math.random() - 0.5) * 1.5, x = f.o.x + Math.cos(a) * run, z = f.o.z + Math.sin(a) * run, y = Math.max(terrainHeight(x, z), this.w.waves.sample(x, z).y);
      particles.emit({ at: at.set(x, y + 0.2, z), count: 2, spread: 0.9, velocity: v.set(0, 0.7, 0), scatter: 0.5, life: 2, size: 1.3, grow: 1, look: 'mist', color: [0.86, 0.96, 1], alpha: 0.28 });
      particles.emit({ at, count: 3, spread: 1.1, velocity: v.set(0, 1.2, 0), scatter: 0.8, gravity: 0.8, life: 1.6, size: 0.11, look: 'spark', color: [0.75, 0.95, 1], alpha: 1, glow: 1 });
    }
    this.fronts = this.fronts.filter((f) => f.age < CREEP + 1.4);
    this.calms = this.calms.filter((c) => {
      const age = physics.time - c.patch.born;
      if (age > c.patch.life) return false;
      // Creaks come faster as the sheet thins.
      if ((c.tick -= dt) < 0) { c.tick = age > CALM - 7 ? 0.8 : 3.2; for (const f of this.onCreak) f(at.set(c.patch.x, 0, c.patch.z), age > CALM - 7 ? 0.5 : 0.18); }
      return true;
    });
  }

  update() {
    const now = this.w.physics.time;
    this.spikes.forEach((s, i) => {
      if (now > s.until || now < s.born) { this.mesh.setMatrixAt(i, zero); return; }
      // They shoot up in stages, the way brittle growth does.
      const t = now - s.born, grow = settle(t / 0.35) * 0.7 + settle((t - 0.4) / 0.5) * 0.3, melt = 1 - smoothstep(s.until - 2.5, s.until, now);
      scale.copy(s.size); scale.y *= grow * melt; scale.x *= grow * Math.sqrt(melt); scale.z = scale.x;
      this.mesh.setMatrixAt(i, m.compose(s.at, s.turn, scale));
    });
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
const zero = new Matrix4().makeScale(0, 0, 0), m = new Matrix4(), at = new Vector3(), v = new Vector3(), scale = new Vector3();
