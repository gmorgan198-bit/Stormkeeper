import { BufferAttribute, BufferGeometry, DoubleSide, Mesh, Scene, ShaderMaterial, Vector3 } from 'three';
import { angleDelta, clamp, damp, smoothstep } from '../core/math';
import { terrainHeight } from '../world/layout';
import { env } from '../world/sky';
import type { ElementWorld } from './shared';

/** Seconds of gathering before it takes wing, and how long it may fly. */
export const HATCH = 0.95;
const FLIGHT = 2.1, ACROSS = 48, ALONG = 12;

/** A bird made of fire. It forms above the caster, sweeps low over the ground and bursts on what it meets. */
export class Phoenix {
  /** Each tenth of a second in flight, and once when it bursts. */
  onSweep: (at: Vector3, dir: Vector3) => void = () => {};
  onBurst: (at: Vector3, dir: Vector3) => void = () => {};
  readonly at = new Vector3();
  private dir = new Vector3(0, 0, 1);
  private age = 99;
  private beat = 0;
  private puff = 0;
  private mesh: Mesh<BufferGeometry, ShaderMaterial>;
  private seek: () => Vector3 | null = () => null;

  constructor(scene: Scene, private w: ElementWorld) {
    // x: across the wings, -1 to 1. y: front to back. z: 0 wings, 1 tail plumes, 2 body.
    const pos: number[] = [], idx: number[] = [];
    const sheet = (nx: number, ny: number, part: number) => { const base = pos.length / 3; for (let i = 0; i <= nx; i++) for (let j = 0; j <= ny; j++) { pos.push((i / nx) * 2 - 1, j / ny, part); if (i < nx && j < ny) { const a = base + i * (ny + 1) + j; idx.push(a, a + ny + 1, a + 1, a + 1, a + ny + 1, a + ny + 2); } } };
    sheet(ACROSS, ALONG, 0); sheet(18, 18, 1); sheet(12, 16, 2);
    const g = new BufferGeometry(); g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3)); g.setIndex(idx);
    this.mesh = new Mesh(g, new ShaderMaterial({
      transparent: true, depthWrite: false, side: DoubleSide, uniforms: { uNoise: env.uNoise, uTime: env.uTime, uForm: { value: 0 } },
      vertexShader: `uniform float uTime; uniform float uForm; varying vec3 vP; varying float vEdge;
        void main() {
          vP = position; float u = position.x, v = position.y, a = abs(u), s = sign(u); vec3 p;
          // Slow on the way down, quick on the way up, with the tips behind the shoulders.
          float beat = uTime * 9.0, flap = sin(beat - a * 1.1) + 0.25 * sin(2.0 * beat - a * 1.6);
          if (position.z < 0.5) {
            float chord = mix(1.45, 0.5, pow(max(a, 0.0), 1.3)) * (1.0 + 0.22 * abs(sin(a * 26.0)) * smoothstep(0.25, 0.6, a) * v), sweep = pow(max(a, 0.0), 2.0) * 1.5 - sin(a * 3.1416) * 0.45;
            p = vec3(u * 3.9 * (1.0 - 0.12 * max(0.0, flap) * a), flap * pow(max(a, 0.0), 1.35) * 1.3 + 0.9 * pow(max(a, 0.0), 1.2) + 0.3 * sin(a * 3.14) - v * v * 0.18, 0.55 - sweep - v * chord);
          } else if (position.z < 1.5) {
            // Three long plumes
            float k = floor((u * 0.5 + 0.5) * 2.999) - 1.0, q = fract((u * 0.5 + 0.5) * 2.999) * 2.0 - 1.0;
            p = vec3(k * (0.18 + v * 0.95) + q * (0.10 + 0.24 * sin(v * 2.6)), sin(uTime * 7.0 - v * 4.5 + k) * 0.35 * v, -0.75 - v * (3.1 - abs(k) * 0.7));
          } else {
            float r = 0.34 * sin(3.1416 * pow(max(v, 0.0), 0.75)) + 0.02, ang = u * 3.1416;
            p = vec3(cos(ang) * r, sin(ang) * r + 0.22 * smoothstep(0.7, 1.0, v), mix(-0.95, 1.35, v));
          }
          p *= 0.35 + 0.65 * uForm;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: `uniform sampler2D uNoise; uniform float uTime; uniform float uForm; varying vec3 vP;
        void main() {
          float a = abs(vP.x), v = vP.y, heat, whole, n = texture2D(uNoise, vec2(vP.x * 0.9, v * 0.22 - uTime * 0.55)).a, m = texture2D(uNoise, vec2(vP.x * 2.3 + 0.4, v * 0.4 - uTime * 0.9)).a;
          if (vP.z < 0.5) { float barb = 0.5 + 0.5 * sin(a * 78.0 + n * 3.0); heat = 1.15 - v * 0.85 - a * 0.25 + 0.25 * barb * v; whole = smoothstep(v * 0.8 - 0.16, v * 0.8 + 0.12, n * 0.9 + 0.32 * barb * (1.0 - v * 0.3) + 0.12) * smoothstep(1.0, 0.93, a); }
          else if (vP.z < 1.5) { float q = abs(fract((vP.x * 0.5 + 0.5) * 2.999) * 2.0 - 1.0), eye = smoothstep(0.16, 0.0, abs(v - 0.84)) * (1.0 - q); heat = 0.95 - v * 0.6 - q * 0.35 + eye; whole = smoothstep(1.0, 0.45, q) * smoothstep(v * 0.7, v * 0.7 + 0.3, n + 0.3 + eye * 0.5); }
          else { heat = 1.35; whole = 1.0; }
          heat += (m - 0.5) * 0.7;
          vec3 c = mix(vec3(0.62, 0.03, 0.0), vec3(1.0, 0.16, 0.01), smoothstep(0.1, 0.5, heat)); c = mix(c, vec3(1.0, 0.50, 0.03), smoothstep(0.4, 0.9, heat)); c = mix(c, vec3(1.0, 0.90, 0.50), smoothstep(0.95, 1.4, heat));
          gl_FragColor = vec4(c, whole * smoothstep(0.0, 0.5, uForm + n * 0.5 - 0.3));
          #include <colorspace_fragment>
        }`,
    }));
    this.mesh.visible = false; this.mesh.frustumCulled = false; this.mesh.renderOrder = 6;
    scene.add(this.mesh);
  }

  get live() { return this.age < HATCH + FLIGHT; }
  /** seek gives whatever it should steer towards. */
  rise(from: Vector3, dir: Vector3, seek: () => Vector3 | null) { this.at.copy(from).setY(from.y + 2.6); this.dir.copy(dir); this.age = 0; this.beat = 0; this.seek = seek; }
  reset() { this.age = 99; this.mesh.visible = false; }

  update(dt: number, home: Vector3) {
    if (!this.live) { this.mesh.visible = false; return; }
    const { particles, waves } = this.w, { at, dir } = this, floor = (x: number, z: number) => Math.max(terrainHeight(x, z), waves.sample(x, z).y);
    this.age += dt;
    const form = smoothstep(0.1, HATCH * 0.9, this.age);
    if (this.age < HATCH) {
      // Embers climb in a spiral and take shape overhead.
      at.copy(home).addScaledVector(dir, 1.1); at.y = home.y + 1.1 + form * 1.3;
      for (this.puff += dt * 90; this.puff > 1; this.puff--) { const a = this.age * 13 + Math.random() * 0.6 + (Math.random() < 0.5 ? Math.PI : 0), r = 2.2 - form * 1.5; v.set(home.x + Math.cos(a) * r, home.y - 0.8 + form * 3.4 * Math.random(), home.z + Math.sin(a) * r); particles.emit({ at: v, count: 1, spread: 0.15, velocity: v2.set(-Math.sin(a) * 3, 3.2, Math.cos(a) * 3), scatter: 0.5, life: 0.6, size: 0.7, grow: -0.3, look: Math.random() < 0.7 ? 'flame' : 'spark', color: [1, 0.55, 0.16], alpha: 0.95, glow: 0.8 }); }
    } else {
      const t = this.age - HATCH, mark = this.seek();
      if (mark) { const want = Math.atan2(mark.x - at.x, mark.z - at.z), yaw = Math.atan2(dir.x, dir.z), turn = yaw + clamp(angleDelta(yaw, want), -3.6 * dt, 3.6 * dt); dir.set(Math.sin(turn), 0, Math.cos(turn)); }
      const speed = 9 + 17 * smoothstep(0, 0.5, t);
      at.addScaledVector(dir, speed * dt);
      const low = Math.max(floor(at.x, at.z), floor(at.x + dir.x * 4, at.z + dir.z * 4)) + 2;
      at.y += ((mark ? clamp(mark.y, low - 0.7, low + 7) : low) - at.y) * damp(5, dt);
      for (this.puff += dt * 120; this.puff > 1; this.puff--) { const side = (Math.random() - 0.5) * 5.5; v.set(at.x + dir.z * side, at.y + (Math.random() - 0.5) * 0.8, at.z - dir.x * side); particles.emit({ at: v, count: 1, velocity: v2.copy(dir).multiplyScalar(5).setY(0.8), scatter: 1.2, life: 0.75, size: 0.95, grow: 0.3, look: 'flame', color: [1, 0.5, 0.14], alpha: 0.85, glow: 0.75 }); }
      if ((this.beat -= dt) <= 0) { this.beat = 0.1; this.onSweep(at, dir); }
      if (this.age >= HATCH + FLIGHT || (mark && mark.distanceTo(at) < 1.5)) { this.age = 99; this.mesh.visible = false; this.onBurst(at.clone(), dir.clone()); return; }
    }
    this.mesh.visible = true; this.mesh.material.uniforms.uForm!.value = form;
    this.mesh.position.copy(at); this.mesh.rotation.set(-0.42, Math.atan2(dir.x, dir.z), 0, 'YXZ');
  }
}
const v = new Vector3(), v2 = new Vector3();
