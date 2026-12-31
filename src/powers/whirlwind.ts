import {
  BufferAttribute, BufferGeometry, CylinderGeometry, DoubleSide, Group, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, Scene, ShaderMaterial, Vector3,
} from 'three';
import { clamp, damp, smoothstep } from '../core/math';
import type { Player } from '../player';
import { terrainHeight } from '../world/layout';
import { SKY_GLSL, env } from '../world/sky';
import type { ElementWorld } from './shared';

export const TWISTER_LIFE = 7.5, TWISTER_REACH = 9;
const HEIGHT = 13, LEAVES = 150, WIND_UP = 0.75;

export interface Twister {
  id: number; age: number; at: Vector3; dir: Vector3; phase: number; pulse: number; tear: number; dust: number; wet: number; flung: boolean;
  shell: Mesh<BufferGeometry, ShaderMaterial>; leaves: Mesh<InstancedBufferGeometry, ShaderMaterial>;
}
export const twisterPower = (t: Twister) => smoothstep(WIND_UP * 0.5, 2, t.age) * (1 - smoothstep(TWISTER_LIFE - 1.4, TWISTER_LIFE, t.age));

/** The axis snakes with height; shared by both shaders. */
const AXIS = `vec2 axis(float h, float t) { return vec2(sin(h * 3.1 - t * 1.9), cos(h * 2.6 - t * 1.6)) * h * h * 1.1; }`;

/**
 * A whirlwind that spins up, wanders off, and does its work over time: it combs the grass, lifts what is loose,
 * whirls it around and throws it out as it dies. Over the sea it draws up a waterspout.
 */
export class Whirlwinds {
  /** Each quarter second while a whirlwind is alive. */
  onPulse: ((t: Twister, dt: number) => void)[] = [];
  onTear: ((t: Twister) => void)[] = [];
  /** Places worth drifting towards. */
  lures: () => Iterable<Vector3> = () => [];
  private pool: Twister[];

  constructor(scene: Scene, private w: ElementWorld, private player: Player) {
    this.pool = [0, 1].map(() => {
      const group = new Group();
      scene.add(group);
      return { id: 0, age: 99, at: new Vector3(), dir: new Vector3(), phase: 0, pulse: 0, tear: 0, dust: 0, wet: 0, flung: true, shell: this.shell(group), leaves: this.leaves(group) };
    });
    w.physics.onStep.push((dt) => this.step(dt));
  }

  private shell(parent: Group) {
    // Three nested funnels in one mesh; y holds height 0..1, z the layer.
    const pos: number[] = [], uv: number[] = [];
    for (let layer = 0; layer < 3; layer++) {
      const g = new CylinderGeometry(1, 1, 1, 30, 20, true).toNonIndexed(), p = g.attributes.position!, u = g.attributes.uv!;
      for (let i = 0; i < p.count; i++) { pos.push(p.getX(i), p.getY(i) + 0.5, p.getZ(i)); uv.push(u.getX(i), layer); }
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3)); g.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
    const mesh = new Mesh(g, new ShaderMaterial({
      transparent: true, depthWrite: false, side: DoubleSide, uniforms: { ...env, uAge: { value: 0 }, uPower: { value: 0 }, uWet: { value: 0 }, uDetail: { value: this.w.detail } },
      vertexShader: `uniform float uTime; uniform float uPower; varying vec3 vC; varying float vFace; varying float vLayer; ${AXIS}
        void main() {
          float h = position.y, layer = uv.y, grow = 0.25 + 0.75 * uPower;
          float r = (0.42 + layer * 0.34 + pow(h, 1.7) * (2.6 + layer * 1.15)) * grow;
          r *= 1.0 + 0.09 * sin(h * 17.0 - uTime * 7.0 + layer * 2.0) + 0.3 * exp(-h * 14.0);
          vec2 c = axis(h, uTime);
          vec3 p = vec3(position.x * r + c.x, h * ${HEIGHT.toFixed(1)} * grow, position.z * r + c.y);
          vec4 w = modelMatrix * vec4(p, 1.0);
          vFace = abs(dot(normalize(vec3(position.x, 0.0, position.z)), normalize((cameraPosition - w.xyz) * vec3(1.0, 0.0, 1.0))));
          vC = vec3(uv.x, h, r); vLayer = layer;
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: `uniform float uTime; uniform float uPower; uniform float uWet; uniform sampler2D uDetail; varying vec3 vC; varying float vFace; varying float vLayer; ${SKY_GLSL}
        void main() {
          float h = vC.y, spin = uTime * (1.5 - vLayer * 0.28);
          // Streaks climb as they circle, faster near the core.
          vec2 q = vec2(vC.x * 2.0 + spin + h * 1.5, h * 1.1 - uTime * 0.5 + vC.x * 0.0);
          float a = texture2D(uDetail, q * vec2(1.0, 0.45) + vLayer * 0.37).a, b = texture2D(uDetail, q * vec2(2.0, 1.4) + 0.2).a;
          float n = a * 0.62 + b * 0.38;
          float wisp = 0.22 + smoothstep(0.40, 0.62, n) * 0.75 + smoothstep(0.55, 0.7, b) * 0.4;
          float fade = smoothstep(0.0, 0.05, h) * smoothstep(1.0, 0.62, h) * (0.25 + 0.75 * smoothstep(0.0, 0.6, vFace)) * uPower;
          // Shaded on the side away from the sun, and dark between the streaks, so it stands out against the sky.
          float around = vC.x * 6.283, sun = 0.5 + 0.5 * (sin(around) * uSunDir.x + cos(around) * uSunDir.z);
          vec3 dust = mix(vec3(0.52, 0.46, 0.34), vec3(0.72, 0.78, 0.76), smoothstep(0.0, 0.45, h)), spray = vec3(0.52, 0.76, 0.80);
          vec3 c = mix(dust, spray, uWet) * (0.42 + 0.35 * sun + 1.6 * smoothstep(0.45, 0.75, n) * 0.5) * (1.0 - uStorm * 0.35) + uFlash * 0.4;
          gl_FragColor = vec4(c, clamp(wisp * fade * (0.95 - vLayer * 0.2) + fade * exp(-h * 9.0) * 0.3, 0.0, 0.92));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    mesh.visible = false; mesh.frustumCulled = false; mesh.renderOrder = 4;
    parent.add(mesh);
    return mesh;
  }

  /** Leaves and twigs on spiral paths, moved entirely on the GPU. Over water they become droplets. */
  private leaves(parent: Group) {
    const g = new InstancedBufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array([-1, 0, 0, 0, -0.45, 0, 1, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0.45, 0]), 3));
    const seed = new Float32Array(LEAVES * 4);
    for (let i = 0; i < seed.length; i++) seed[i] = Math.random();
    g.setAttribute('aSeed', new InstancedBufferAttribute(seed, 4));
    g.instanceCount = LEAVES;
    const mesh = new Mesh(g, new ShaderMaterial({
      transparent: true, side: DoubleSide, uniforms: { ...env, uPower: { value: 0 }, uWet: { value: 0 } },
      vertexShader: `attribute vec4 aSeed; uniform float uTime; uniform float uPower; uniform float uWet; varying vec3 vColor; varying float vA; ${AXIS}
        void main() {
          float h = fract(aSeed.x + uTime * (0.10 + aSeed.y * 0.16)), r = (0.8 + pow(h, 1.3) * 4.4 + aSeed.z * 1.6) * (0.3 + 0.7 * uPower);
          float a = aSeed.w * 6.283 + uTime * (6.5 - h * 3.6 + aSeed.y);
          vec2 c = axis(h, uTime);
          vec3 at = vec3(cos(a) * r + c.x, h * ${HEIGHT.toFixed(1)} * 0.92 * uPower, -sin(a) * r + c.y);
          float s = mix(0.14 + 0.12 * aSeed.z, 0.06, uWet), f = uTime * (7.0 + 9.0 * aSeed.y) + aSeed.x * 20.0;
          vec3 p = position * s; p.yz = mat2(cos(f), sin(f), -sin(f), cos(f)) * p.yz; p.xz = mat2(cos(a), sin(a), -sin(a), cos(a)) * p.xz;
          vColor = mix(mix(vec3(0.28, 0.50, 0.16), vec3(0.80, 0.62, 0.20), aSeed.z) * (0.65 + 0.45 * abs(sin(f))), vec3(0.85, 0.97, 1.0), uWet);
          vA = smoothstep(0.0, 0.06, h) * smoothstep(1.0, 0.85, h) * smoothstep(0.05, 0.4, uPower);
          gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(at + p, 1.0);
        }`,
      fragmentShader: 'varying vec3 vColor; varying float vA; void main() { gl_FragColor = vec4(vColor, vA);\n#include <colorspace_fragment>\n}',
    }));
    mesh.visible = false; mesh.frustumCulled = false; mesh.renderOrder = 4;
    parent.add(mesh);
    return mesh;
  }

  *live() { for (const t of this.pool) if (t.age < TWISTER_LIFE) yield t; }
  reset() { for (const t of this.pool) { t.age = 99; t.shell.visible = t.leaves.visible = false; } for (const w of env.uWhirl.value) w.w = 0; }

  raise(o: Vector3, dir: Vector3, id: number) {
    const t = this.pool.reduce((a, b) => (a.age > b.age ? a : b));
    t.id = id; t.age = 0; t.phase = Math.random() * 6; t.pulse = 0; t.tear = 1.6; t.flung = false; t.wet = 0;
    t.at.copy(o).addScaledVector(dir, 3.2); t.dir.copy(dir);
    return t;
  }

  /** Air speed that a loose body at p would be carried with. Zero outside the whirlwind. */
  flow(t: Twister, p: Vector3, out: Vector3) {
    const power = twisterPower(t), h = p.y - t.at.y;
    out.set(0, 0, 0);
    if (h > HEIGHT + 2 || h < -2.5) return 0;
    const lean = clamp(h / HEIGHT, 0, 1) ** 2 * 1.1, dx = p.x - (t.at.x + Math.sin((h / HEIGHT) * 3.1 - env.uTime.value * 1.9) * lean), dz = p.z - (t.at.z + Math.cos((h / HEIGHT) * 2.6 - env.uTime.value * 1.6) * lean);
    const d = Math.hypot(dx, dz) || 0.01, grip = power * (1 - smoothstep(TWISTER_REACH * 0.45, TWISTER_REACH, d));
    if (grip <= 0) return 0;
    // Things circle in a ring that widens with height, rising until they near the top.
    const ring = 1.8 + Math.max(0, h) * 0.24, spin = 9.5, pull = clamp((ring - d) * 2.4, -7, 5);
    out.set((dx / d) * pull + (dz / d) * spin, (h < HEIGHT * 0.55 ? 5.5 : -1.5) * (1 - smoothstep(3.5, 7, d)), (dz / d) * pull - (dx / d) * spin);
    return grip;
  }

  private step(dt: number) {
    for (const t of this.live()) {
      const { physics, waves } = this.w, power = twisterPower(t);
      t.age += dt;
      if (t.age > WIND_UP) {
        // Drift ahead, meander, and lean towards something worth catching.
        let best: Vector3 | null = null, near = 24;
        for (const l of this.lures()) { const d = Math.hypot(l.x - t.at.x, l.z - t.at.z); if (d < near && ((l.x - t.at.x) * t.dir.x + (l.z - t.at.z) * t.dir.z > -2)) { near = d; best = l; } }
        const sway = Math.sin(t.age * 1.7 + t.phase) * 0.55;
        v.copy(t.dir).add(v2.set(-t.dir.z * sway, 0, t.dir.x * sway)).multiplyScalar(3.2);
        if (best) { v2.set(best.x - t.at.x, 0, best.z - t.at.z); const d = v2.length(); v.lerp(v2.multiplyScalar(clamp(d, 0, 6) / (d || 1)), 0.75); }
        t.at.addScaledVector(v, dt * Math.min(1, power + 0.2));
      }
      const land = terrainHeight(t.at.x, t.at.z), sea = waves.sample(t.at.x, t.at.z).y, y = Math.max(land, sea);
      t.at.y += (y - t.at.y) * (t.age < 0.1 ? 1 : damp(8, dt));
      t.wet += ((sea > land + 0.2 ? 1 : 0) - t.wet) * damp(2.5, dt);
      const fling = t.age > TWISTER_LIFE - 1.1 && !t.flung;
      if (fling) t.flung = true;
      for (const a of physics.actors) {
        if (!a.body.isDynamic()) continue;
        const grip = this.flow(t, a.curP, air);
        if (!grip) continue;
        const b = a.body, l = b.linvel(), m = b.mass(), k = m * grip * Math.min(1, 1.6 / Math.sqrt(m)) * dt;
        b.applyImpulse({ x: (air.x - l.x) * 4.2 * k, y: ((air.y - l.y) * 3.4 + 17) * k, z: (air.z - l.z) * 4.2 * k }, true);
        b.applyTorqueImpulse({ x: (Math.random() - 0.5) * k * 2, y: k * 0.7, z: (Math.random() - 0.5) * k * 2 }, true);
        if (fling) { v.set(a.curP.x - t.at.x, 0, a.curP.z - t.at.z).normalize(); b.applyImpulse({ x: v.x * m * 7, y: m * 4, z: v.z * m * 7 }, true); }
      }
      // The caster can step in and ride it.
      const pl = this.player, grip = this.flow(t, pl.center, air);
      if (grip > 0.25 && Math.hypot(pl.center.x - t.at.x, pl.center.z - t.at.z) < 3.6) {
        pl.velocity.y = Math.max(pl.velocity.y, Math.min(9, pl.velocity.y + (GRAVITY + 34) * grip * dt));
        if (pl.motion === 'ground' || pl.motion === 'swim' || pl.motion === 'skim') pl.launch(6);
      }
      t.pulse += dt;
      if (t.pulse > 0.25) { for (const f of this.onPulse) f(t, t.pulse); t.pulse = 0; }
      if ((t.tear -= dt) < 0 && power > 0.7) { t.tear = 0.45; for (const f of this.onTear) f(t); }
    }
  }

  update(dt: number) {
    this.pool.forEach((t, i) => {
      const on = t.age < TWISTER_LIFE, power = on ? twisterPower(t) : 0;
      t.shell.visible = on && t.age > 0.2; t.leaves.visible = on && t.age > 0.35;
      env.uWhirl.value[i]!.set(t.at.x, t.at.z, 13, power);
      if (!on) return;
      for (const m of [t.shell, t.leaves]) { m.position.copy(t.at); m.material.uniforms.uPower!.value = Math.max(0.12, power); m.material.uniforms.uWet!.value = t.wet; }
      t.dust += dt * (14 + 26 * power);
      const n = Math.floor(t.dust); t.dust -= n;
      for (let k = 0; k < n; k++) {
        const a = Math.random() * 6.28, r = 1 + Math.random() * 2.8, wet = Math.random() < t.wet;
        at.set(t.at.x + Math.cos(a) * r, t.at.y + 0.2, t.at.z + Math.sin(a) * r);
        v.set(Math.sin(a) * 7 - Math.cos(a) * 1.5, 1 + Math.random() * 3.5, -Math.cos(a) * 7 - Math.sin(a) * 1.5);
        if (wet && k % 2) this.w.particles.emit({ at, count: 2, velocity: v.setY(5), scatter: 1.5, gravity: 9, life: 1, size: 0.13, look: 'drop', color: [0.8, 0.96, 1], alpha: 0.9 });
        else this.w.particles.emit({ at, count: 1, velocity: v, scatter: 0.6, life: 1.5, size: 1, grow: 1.6, look: 'mist', color: wet ? [0.88, 0.97, 1] : [0.74, 0.69, 0.55], alpha: 0.5 * power + 0.08 });
      }
    });
  }
}
const GRAVITY = 27;
const v = new Vector3(), v2 = new Vector3(), air = new Vector3(), at = new Vector3();
