import { DoubleSide, Group, Mesh, MeshBasicMaterial, PlaneGeometry, RingGeometry, Scene, ShaderMaterial, SphereGeometry, Vector3, type BufferGeometry, type Camera } from 'three';
import { clamp, damp, smoothstep } from '../core/math';
import { terrainHeight } from '../world/layout';
import { env } from '../world/sky';
import type { ElementWorld } from './shared';

/** Seconds: thrown, holding on, falling in on itself. */
const THROW = 0.45, HOLD = 3.1, FOLD = 0.4;
/** How far an ordinary one pulls, in metres. */
export const HOLE_REACH = 11;
/** It cannot swallow more than this. */
const FULL = 3.5;

/** A hole in the air. It hangs in place, drags in what is loose, then folds up and bursts. */
export class Singularity {
  onPulse: (at: Vector3, size: number) => void = () => {};
  /** hot: it swallowed fire. */
  onBurst: (at: Vector3, hot: boolean, size: number) => void = () => {};
  /** Loose things within r of it. Returns how many went in. */
  onFeast: (at: Vector3, r: number) => number = () => 0;
  /** One big enough tears at whatever lies under it. */
  onGnaw: (at: Vector3, size: number) => void = () => {};
  /** 1 is ordinary. It grows with every meal. */
  size = 1;
  readonly at = new Vector3();
  hot = 0;
  private from = new Vector3();
  private to = new Vector3();
  private age = 99;
  /** Held in the hand, or thrown and not yet settled. */
  private held: 'no' | 'hand' | 'flight' = 'no';
  private heldFor = 0;
  private gnaw = 0;
  private beat = 0;
  private puff = 0;
  private shown = 0;
  /** How fast it is being spun in the hand, 0 to 1. */
  twirl = 0;
  private group = new Group();
  private core: Mesh;
  private disc: Mesh<BufferGeometry, ShaderMaterial>;
  private halo: Mesh<BufferGeometry, ShaderMaterial>;

  constructor(scene: Scene, private w: ElementWorld) {
    const uniforms = { uNoise: env.uNoise, uTime: env.uTime, uPower: { value: 0 }, uHot: { value: 0 } };
    const tint = 'vec3 tint(float k) { vec3 cold = mix(vec3(0.16, 0.03, 0.55), mix(vec3(0.85, 0.28, 1.5), vec3(1.5, 1.35, 1.9), smoothstep(0.6, 1.1, k)), smoothstep(0.1, 0.65, k)); vec3 warm = mix(vec3(0.6, 0.05, 0.02), mix(vec3(1.9, 0.55, 0.05), vec3(2.2, 1.9, 1.2), smoothstep(0.6, 1.1, k)), smoothstep(0.1, 0.65, k)); return mix(cold, warm, uHot); }';
    const tail = '\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}';
    this.core = new Mesh(new SphereGeometry(1, 28, 20), new MeshBasicMaterial({ color: 0x020108, fog: false }));
    this.disc = new Mesh(new RingGeometry(1.12, 3.6, 72, 5).rotateX(-Math.PI / 2), new ShaderMaterial({
      transparent: true, depthWrite: false, side: DoubleSide, uniforms,
      vertexShader: 'varying vec2 vP; void main() { vP = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `varying vec2 vP; uniform sampler2D uNoise; uniform float uTime; uniform float uPower; uniform float uHot; ${tint}
        void main() {
          float r = length(vP), k = (r - 1.12) / 2.48, a = atan(vP.y, vP.x);
          // Inner lanes overtake the outer ones.
          vec2 flow = vP / r, lane = vec2(a / 6.28318 + uTime * 0.16 + 0.9 / r, r * 0.20 - uTime * 0.05);
          float n = texture2D(uNoise, lane * vec2(2.0, 1.6)).a * 0.6 + texture2D(uNoise, lane * vec2(5.0, 4.0) + 0.3).a * 0.4;
          float glow = smoothstep(0.36, 0.68, n) + 0.55 * pow(max(1.0 - k, 0.0), 4.0), beam = 1.0 + 0.45 * flow.x;
          gl_FragColor = vec4(tint(glow * (1.15 - k * 0.75)) * beam, clamp(glow * 1.25, 0.0, 1.0) * smoothstep(1.0, 0.45, k) * uPower);${tail}`,
    }));
    // Light from behind, bent round the edge. Always faces the camera.
    this.halo = new Mesh(new PlaneGeometry(7, 7), new ShaderMaterial({
      transparent: true, depthWrite: false, uniforms,
      vertexShader: 'varying vec2 vP; void main() { vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `varying vec2 vP; uniform sampler2D uNoise; uniform float uTime; uniform float uPower; uniform float uHot; ${tint}
        void main() {
          float r = length(vP), a = atan(vP.y, vP.x) / 6.28318, n = texture2D(uNoise, vec2(a * 2.0 + uTime * 0.07, r * 0.12 + uTime * 0.1)).a;
          float ring = exp(-pow(abs((r - 1.13) * 9.0), 2.0)) * 1.4 + exp(-pow(abs((r - 1.42) * 5.0), 2.0)) * 0.55 * n, veil = exp(-max(0.0, r - 1.0) * 1.35) * (0.28 + 0.5 * n) * smoothstep(3.5, 2.2, r);
          gl_FragColor = vec4(tint(ring + veil), clamp(ring + veil, 0.0, 1.0) * uPower * smoothstep(0.9, 1.05, r));${tail}`,
    }));
    this.disc.renderOrder = 6; this.halo.renderOrder = 5; this.disc.rotation.set(0.32, 0, 0.2);
    this.group.add(this.core, this.disc, this.halo); this.group.visible = false;
    for (const m of [this.core, this.disc, this.halo]) m.frustumCulled = false;
    scene.add(this.group);
    w.physics.onStep.push((dt) => this.step(dt));
  }

  /** Giants last longer. */
  private get life() { return THROW + FOLD + HOLD * (0.55 + 0.45 * this.size); }
  get live() { return this.held !== 'no' || this.age < this.life; }
  /** It has settled, and holds on. */
  get settled() { return this.held === 'no' && this.age < this.life; }
  get reach() { return HOLE_REACH * this.size ** 0.8; }
  get power() { return this.held !== 'no' ? smoothstep(0, 0.5, this.heldFor) : this.live ? (this.sudden ? 1 : smoothstep(0, THROW + 0.25, this.age)) * (1 - smoothstep(this.life - 0.12, this.life, this.age)) : 0; }
  /** Already whole when it opened. */
  private sudden = false;
  open(from: Vector3, to: Vector3, size = 1, sudden = false) { this.from.copy(from); this.to.copy(to); this.at.copy(from); this.held = 'no'; this.sudden = sudden; this.size = size; this.age = sudden ? THROW : 0; this.beat = 0.3; this.gnaw = 0.2; if (!sudden) this.hot = 0; }
  /** Keeps a closed one at a point. flying: it already drags at what it passes. */
  carry(at: Vector3, size: number, hot: number, flying: boolean) { if (this.held === 'no') this.heldFor = 0; this.held = flying ? 'flight' : 'hand'; this.at.copy(at); this.size = size; this.hot = hot; this.age = 99; }
  reset() { this.age = 99; this.held = 'no'; this.group.visible = false; }

  /** The pull at a point. Returns how firmly it holds, 0 to 1. */
  flow(p: Vector3, out: Vector3) {
    const loose = this.held === 'flight' ? 0.6 : this.held === 'hand' || this.age < THROW ? 0 : 1, { reach, size, life } = this;
    if (!loose) return 0;
    const d = v.subVectors(this.at, p).length(), grip = loose * this.power * (1 - smoothstep(reach * 0.5, reach, d));
    if (grip <= 0) return 0;
    const fold = this.held === 'no' ? smoothstep(life - FOLD, life, this.age) : 0, pull = clamp((d - 1.4 * size) * 3, -3, 6 + 3 * size + fold * 8);
    v.multiplyScalar(1 / (d || 1));
    out.set(v.x * pull + v.z * 4.5, v.y * pull, v.z * pull - v.x * 4.5);
    return grip;
  }

  private step(dt: number) {
    if (!this.live || this.held === 'hand') return;
    for (const a of this.w.physics.actors) {
      if (!a.body.isDynamic()) continue;
      const grip = this.flow(a.curP, v2);
      if (grip <= 0.02) continue;
      const l = a.body.linvel(), k = a.body.mass() * grip * 7 * dt;
      a.body.applyImpulse({ x: (v2.x - l.x) * k, y: (v2.y - l.y) * k + a.body.mass() * grip * 9 * dt, z: (v2.z - l.z) * k }, true);
    }
  }

  update(dt: number, camera: Camera) {
    if (!this.live) { this.group.visible = false; return; }
    const { particles } = this.w;
    this.age += dt; this.heldFor += dt;
    const { life, size } = this, t = this.held !== 'no' ? smoothstep(0, 0.6, this.heldFor) : this.sudden ? 1 : clamp(this.age / THROW, 0, 1);
    if (this.held === 'no') {
      if (!this.sudden) this.at.lerpVectors(this.from, this.to, 1 - (1 - t) ** 2);
      this.at.y += Math.sin(this.age * 1.7) * 0.15 * (this.sudden ? dt : 1);
      this.at.y = Math.max(this.at.y, terrainHeight(this.at.x, this.at.z) + 1.6 * size ** 0.85);
      if (this.age >= life) { this.group.visible = false; this.onBurst(this.at.clone(), this.hot > 0.5, size); return; }
    }
    if (this.held !== 'hand') {
      if ((this.beat -= dt) <= 0) { this.beat = 0.3; this.onPulse(this.at, size); this.size = Math.max(size, Math.min(FULL, size + 0.06 * this.onFeast(this.at, 1.5 + size * 1.3))); }
      if (this.held === 'no' && size > 1.15 && (this.gnaw -= dt) <= 0) { this.gnaw = 0.32; this.onGnaw(this.at, size); }
    }
    const fold = this.held === 'no' ? smoothstep(life - FOLD, life, this.age) : 0, wide = (0.25 + 0.75 * t) * (1 + Math.sin(this.heldFor * 9) * 0.03) * (1 - fold * 0.85) * size ** 0.85 * (this.held === 'hand' ? 0.42 : 1);
    this.shown += (wide - this.shown) * damp(this.held === 'hand' ? 14 : 7, dt);
    this.group.visible = true; this.group.position.copy(this.at); this.group.scale.setScalar((fold > 0 || (this.held === 'no' && !this.sudden) ? (this.shown = wide) : this.shown) * 1.6);
    this.halo.quaternion.copy(camera.quaternion); this.disc.rotation.y += dt * (0.6 + fold * 9 + (this.held === 'hand' ? this.twirl * 9 : 0));
    const u = this.disc.material.uniforms; u.uPower!.value = this.power; u.uHot!.value += (Math.min(1, this.hot) - u.uHot!.value) * damp(5, dt);
    // Dust and light spiral in from all around.
    const far = this.held === 'hand' ? 0.3 : size ** 0.8;
    for (this.puff += dt * (this.held === 'hand' ? 34 : 75 * Math.min(1.5, far)); this.puff > 1; this.puff--) {
      const a = Math.random() * 6.28, r = (4 + Math.random() * 5) * far, h = (Math.random() - 0.4) * 4 * far, life = 0.75;
      v.set(this.at.x + Math.cos(a) * r, Math.max(terrainHeight(this.at.x + Math.cos(a) * r, this.at.z + Math.sin(a) * r) + 0.15, this.at.y + h), this.at.z + Math.sin(a) * r);
      particles.emit({ at: v, count: 1, velocity: v2.subVectors(this.at, v).multiplyScalar(1.9).add(v3.set(-Math.sin(a) * 4 * far, 0, Math.cos(a) * 4 * far)), scatter: 0.3, life, size: Math.random() < 0.7 ? 0.14 : 0.5, grow: -0.5, look: Math.random() < 0.7 ? 'spark' : 'dot', color: this.hot > 0.5 ? [1, 0.6, 0.25] : Math.random() < 0.5 ? [0.72, 0.5, 1] : [0.85, 0.9, 1], alpha: 0.95, glow: 0.9 });
    }
  }
}
const v = new Vector3(), v2 = new Vector3(), v3 = new Vector3();
