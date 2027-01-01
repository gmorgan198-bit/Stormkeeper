import { DoubleSide, Group, Mesh, MeshBasicMaterial, PlaneGeometry, RingGeometry, Scene, ShaderMaterial, SphereGeometry, Vector3, type BufferGeometry, type Camera } from 'three';
import { clamp, damp, smoothstep } from '../core/math';
import { terrainHeight } from '../world/layout';
import { env } from '../world/sky';
import type { ElementWorld } from './shared';

/** Seconds: thrown, holding on, falling in on itself. */
const THROW = 0.45, HOLD = 3.1, FOLD = 0.4, LIFE = THROW + HOLD + FOLD;
export const HOLE_REACH = 11;

/** A hole in the air. It hangs in place, drags in what is loose, then folds up and bursts. */
export class Singularity {
  onPulse: (at: Vector3) => void = () => {};
  /** hot: it swallowed fire. */
  onBurst: (at: Vector3, hot: boolean) => void = () => {};
  readonly at = new Vector3();
  hot = 0;
  private from = new Vector3();
  private to = new Vector3();
  private age = 99;
  private beat = 0;
  private puff = 0;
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

  get live() { return this.age < LIFE; }
  get power() { return this.live ? smoothstep(0, THROW + 0.25, this.age) * (1 - smoothstep(LIFE - 0.12, LIFE, this.age)) : 0; }
  open(from: Vector3, to: Vector3) { this.from.copy(from); this.to.copy(to); this.at.copy(from); this.age = 0; this.beat = 0.3; this.hot = 0; }
  reset() { this.age = 99; this.group.visible = false; }

  /** The pull at a point. Returns how firmly it holds, 0 to 1. */
  flow(p: Vector3, out: Vector3) {
    const d = v.subVectors(this.at, p).length(), grip = this.age > THROW ? this.power * (1 - smoothstep(HOLE_REACH * 0.5, HOLE_REACH, d)) : 0;
    if (grip <= 0) return 0;
    const fold = smoothstep(LIFE - FOLD, LIFE, this.age), pull = clamp((d - 1.4) * 3, -3, 9 + fold * 8);
    v.multiplyScalar(1 / (d || 1));
    out.set(v.x * pull + v.z * 4.5, v.y * pull, v.z * pull - v.x * 4.5);
    return grip;
  }

  private step(dt: number) {
    if (!this.live) return;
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
    this.age += dt;
    const t = clamp(this.age / THROW, 0, 1);
    this.at.lerpVectors(this.from, this.to, 1 - (1 - t) ** 2); this.at.y += Math.sin(this.age * 1.7) * 0.15;
    this.at.y = Math.max(this.at.y, terrainHeight(this.at.x, this.at.z) + 1.6);
    if (this.age >= LIFE) { this.group.visible = false; this.onBurst(this.at.clone(), this.hot > 0.5); return; }
    if ((this.beat -= dt) <= 0) { this.beat = 0.3; this.onPulse(this.at); }
    const fold = smoothstep(LIFE - FOLD, LIFE, this.age), size = (0.25 + 0.75 * t) * (1 + Math.sin(this.age * 9) * 0.03) * (1 - fold * 0.85);
    this.group.visible = true; this.group.position.copy(this.at); this.group.scale.setScalar(size * 1.6);
    this.halo.quaternion.copy(camera.quaternion); this.disc.rotation.y += dt * (0.6 + fold * 9);
    const u = this.disc.material.uniforms; u.uPower!.value = this.power; u.uHot!.value += (Math.min(1, this.hot) - u.uHot!.value) * damp(5, dt);
    // Dust and light spiral in from all around.
    for (this.puff += dt * 75; this.puff > 1; this.puff--) {
      const a = Math.random() * 6.28, r = 4 + Math.random() * 5, h = (Math.random() - 0.4) * 4, life = 0.75;
      v.set(this.at.x + Math.cos(a) * r, Math.max(terrainHeight(this.at.x + Math.cos(a) * r, this.at.z + Math.sin(a) * r) + 0.15, this.at.y + h), this.at.z + Math.sin(a) * r);
      particles.emit({ at: v, count: 1, velocity: v2.subVectors(this.at, v).multiplyScalar(1.9).add(v3.set(-Math.sin(a) * 4, 0, Math.cos(a) * 4)), scatter: 0.3, life, size: Math.random() < 0.7 ? 0.14 : 0.5, grow: -0.5, look: Math.random() < 0.7 ? 'spark' : 'dot', color: this.hot > 0.5 ? [1, 0.6, 0.25] : Math.random() < 0.5 ? [0.72, 0.5, 1] : [0.85, 0.9, 1], alpha: 0.95, glow: 0.9 });
    }
  }
}
const v = new Vector3(), v2 = new Vector3(), v3 = new Vector3();
