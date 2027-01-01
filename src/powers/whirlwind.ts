import {
  BufferAttribute, BufferGeometry, CylinderGeometry, DoubleSide, Group, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, Scene, ShaderMaterial, Vector3,
} from 'three';
import { clamp, damp, smoothstep } from '../core/math';
import { GRAVITY, type Player } from '../player';
import { terrainHeight } from '../world/layout';
import { SKY_GLSL, env } from '../world/sky';
import type { ElementWorld } from './shared';
import { waterRopes } from './spout';

export const TWISTER_LIFE = 7.5, TWISTER_REACH = 9;
const HEIGHT = 13, LEAVES = 150, WIND_UP = 0.75;

export interface Twister {
  id: number; age: number; at: Vector3; dir: Vector3; phase: number; pulse: number; tear: number; dust: number; wet: number; flung: boolean;
  /** How much water it carries, and what else it has taken on: each 0..1. */
  load: number; cold: number; hot: number; volt: number;
  /** What cold and heat are heading for. */
  want: { cold: number; hot: number }; grab: number;
  ropes: Mesh<BufferGeometry, ShaderMaterial>; shell: Mesh<BufferGeometry, ShaderMaterial>; leaves: Mesh<InstancedBufferGeometry, ShaderMaterial>;
}
export const twisterPower = (t: Twister) => smoothstep(WIND_UP * 0.5, 2, t.age) * (1 - smoothstep(TWISTER_LIFE - 1.4, TWISTER_LIFE, t.age));

/** The axis snakes with height; shared by both shaders. */
const AXIS = `vec2 axis(float h, float t) { return vec2(sin(h * 3.1 - t * 1.9), cos(h * 2.6 - t * 1.6)) * h * h * 1.1; }`;

/**
 * A whirlwind that spins up, wanders off, and does its work over time: it combs the grass, lifts what is loose,
 * whirls it around and throws it out as it dies. It takes on whatever it crosses: water, which it carries and rains
 * back down, ice, fire, earth and lightning.
 */
export class Whirlwinds {
  /** Each quarter second while a whirlwind is alive. */
  onPulse: ((t: Twister, dt: number) => void)[] = [];
  onTear: ((t: Twister) => void)[] = [];
  /** It took something on, or let go of its water. */
  onChange: ((t: Twister, what: 'water' | 'ice' | 'fire' | 'steam' | 'downpour') => void)[] = [];
  /** Places worth drifting towards. */
  lures: () => Iterable<Vector3> = () => [];
  private pool: Twister[];

  constructor(scene: Scene, private w: ElementWorld, private player: Player) {
    this.pool = [0, 1].map(() => {
      const group = new Group();
      scene.add(group);
      return { id: 0, age: 99, at: new Vector3(), dir: new Vector3(), phase: 0, pulse: 0, tear: 0, dust: 0, wet: 0, load: 0, cold: 0, hot: 0, volt: 0, want: { cold: 0, hot: 0 }, grab: 0, flung: true, ropes: waterRopes(group, w, AXIS, HEIGHT), shell: this.shell(group), leaves: this.leaves(group) };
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
      transparent: true, depthWrite: false, side: DoubleSide, uniforms: { ...env, uAge: { value: 0 }, uPower: { value: 0 }, uWet: { value: 0 }, uMood: { value: new Vector3() }, uDetail: { value: this.w.detail } },
      vertexShader: `uniform float uTime; uniform float uPower; varying vec3 vC; varying float vFace; varying float vLayer; ${AXIS}
        void main() {
          float h = position.y, layer = uv.y, grow = 0.25 + 0.75 * uPower;
          float r = (0.42 + layer * 0.34 + pow(max(h, 0.0), 1.7) * (2.6 + layer * 1.15)) * grow;
          r *= 1.0 + 0.09 * sin(h * 17.0 - uTime * 7.0 + layer * 2.0) + 0.3 * exp(-h * 14.0);
          vec2 c = axis(h, uTime);
          vec3 p = vec3(position.x * r + c.x, h * ${HEIGHT.toFixed(1)} * grow, position.z * r + c.y);
          vec4 w = modelMatrix * vec4(p, 1.0);
          vFace = abs(dot(normalize(vec3(position.x, 0.0, position.z)), normalize((cameraPosition - w.xyz) * vec3(1.0, 0.0, 1.0))));
          vC = vec3(uv.x, h, r); vLayer = layer;
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: `uniform float uTime; uniform float uPower; uniform float uWet; uniform vec3 uMood; uniform sampler2D uDetail; varying vec3 vC; varying float vFace; varying float vLayer; ${SKY_GLSL}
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
          // Snow, fire and lightning each colour the air.
          c = mix(c, vec3(0.74, 0.90, 1.0) * (0.55 + 0.6 * n + 0.25 * sun), uMood.x * 0.85);
          float heat = clamp(n * 1.7 - h * 0.75 - 0.15, 0.0, 1.0);
          vec3 fire = mix(vec3(0.10, 0.06, 0.05), vec3(1.25, 0.26, 0.03), smoothstep(0.05, 0.4, heat)) + vec3(0.9, 0.75, 0.25) * smoothstep(0.4, 0.85, heat);
          c = mix(c, fire, uMood.y * 0.95);
          c += vec3(0.35, 0.6, 1.3) * uMood.z * smoothstep(0.55, 0.75, texture2D(uDetail, q * 0.7 + floor(uTime * 13.0) * 0.37).a) * 1.3;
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
      transparent: true, side: DoubleSide, uniforms: { ...env, uPower: { value: 0 }, uWet: { value: 0 }, uMood: { value: new Vector3() } },
      vertexShader: `attribute vec4 aSeed; uniform float uTime; uniform float uPower; uniform float uWet; uniform vec3 uMood; varying vec3 vColor; varying float vA; ${AXIS}
        void main() {
          float h = fract(aSeed.x + uTime * (0.10 + aSeed.y * 0.16)), r = (0.8 + pow(max(h, 0.0), 1.3) * 4.4 + aSeed.z * 1.6) * (0.3 + 0.7 * uPower);
          float a = aSeed.w * 6.283 + uTime * (6.5 - h * 3.6 + aSeed.y);
          vec2 c = axis(h, uTime);
          vec3 at = vec3(cos(a) * r + c.x, h * ${HEIGHT.toFixed(1)} * 0.92 * uPower, -sin(a) * r + c.y);
          float s = mix(0.14 + 0.12 * aSeed.z, 0.065, max(max(uWet, uMood.x), uMood.y * 0.8)), f = uTime * (7.0 + 9.0 * aSeed.y) + aSeed.x * 20.0;
          vec3 p = position * s; p.yz = mat2(cos(f), sin(f), -sin(f), cos(f)) * p.yz; p.xz = mat2(cos(a), sin(a), -sin(a), cos(a)) * p.xz;
          vColor = mix(mix(vec3(0.28, 0.50, 0.16), vec3(0.80, 0.62, 0.20), aSeed.z) * (0.65 + 0.45 * abs(sin(f))), vec3(0.85, 0.97, 1.0), max(uWet, uMood.x));
          vColor = mix(vColor, mix(vec3(2.4, 0.9, 0.15), vec3(1.6, 0.25, 0.03), aSeed.z), uMood.y);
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
  reset() { for (const t of this.pool) { t.age = 99; t.shell.visible = t.leaves.visible = t.ropes.visible = false; } for (const s of this.w.waves.spouts) s.w = 0; for (const w of env.uWhirl.value) w.w = 0; }

  raise(o: Vector3, dir: Vector3, id: number) {
    const t = this.pool.reduce((a, b) => (a.age > b.age ? a : b));
    t.id = id; t.age = 0; t.phase = Math.random() * 6; t.pulse = 0; t.tear = 1.6; t.flung = false; t.wet = 0;
    t.load = t.cold = t.hot = t.volt = t.want.cold = t.want.hot = 0; t.grab = 1.2;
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

  /** Looks at what lies underneath, takes it on, and leaves its mark. Four times a second. */
  private feed(t: Twister, dt: number) {
    const { living, chunks, waves } = this.w, { x, z } = t.at, change = (what: Parameters<Whirlwinds['onChange'][0]>[1]) => { for (const f of this.onChange) f(t, what); };
    const land = terrainHeight(x, z), sea = land < -0.6, had = t.load, power = twisterPower(t);
    let ice = 0, fire = 0;
    for (let i = 0; i < 5; i++) { const a = i * 1.26 + t.age, r = i ? 2 : 0; ice = Math.max(ice, living.iceAt(x + Math.cos(a) * r, z + Math.sin(a) * r)); fire = Math.max(fire, living.fireAt(x + Math.cos(a) * r, z + Math.sin(a) * r)); }
    t.load = clamp(t.load + (sea ? dt / 1.5 : -dt / 3.5) * power, 0, 1);
    if (t.flung) return;
    if (had < 0.35 && t.load >= 0.35 && sea) change('water');
    if (ice > 0.35 && !t.want.cold) { t.want.cold = 1; t.want.hot = 0; change('ice'); }
    if (fire > 0.25 && !t.want.hot && t.load < 0.3) { t.want.hot = 1; t.want.cold = 0; change('fire'); }
    if (t.want.hot && t.load > 0.3) { t.want.hot = 0; change('steam'); }
    if (power < 0.3) return;
    // Away from the sea its water falls again as rain; cold freezes its track; heat lights dry growth.
    if (!sea && t.load > 0.05) living.soak(x, z, 5.5, 0.22 * t.load);
    if (t.want.cold && t.age > 1.5) living.freeze(x, z, 4.2, 0.5, (near) => 1.7 * smoothstep(0, 0.4, near), () => Math.random() < 0.8);
    if (t.want.hot) living.ignite(x, z, 2.6, 0.7);
    // It also pulls lumps out of the ground, or out of the ice.
    if ((t.grab -= dt) < 0) {
      t.grab = 0.6;
      const a = Math.random() * 6.28, r = 1.5 + Math.random() * 1.5, px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r, icy = living.iceAt(px, pz) > 0.5;
      if (icy || !sea) chunks.toss(icy ? 'ice' : 'earth', at.set(px, Math.max(terrainHeight(px, pz), waves.sample(px, pz).y) + 0.7, pz), v.set(Math.sin(a) * 6, 6, -Math.cos(a) * 6), 0.22 + Math.random() * 0.3);
    }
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
      if (fling) { t.flung = true; if (t.load > 0.3) for (const f of this.onChange) f(t, 'downpour'); t.load *= 0.3; }
      const s = waves.spouts[this.pool.indexOf(t)]!;
      s.set(t.at.x, t.at.z, 3.2, t.age < TWISTER_LIFE ? 2.6 * power * t.wet * (1 - 0.8 * t.cold) : 0);
      t.cold += (t.want.cold - t.cold) * damp(1.6, dt); t.hot += (t.want.hot - t.hot) * damp(1.8, dt);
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
      if (t.pulse > 0.25) { this.feed(t, t.pulse); for (const f of this.onPulse) f(t, t.pulse); t.pulse = 0; }
      if ((t.tear -= dt) < 0 && power > 0.7) { t.tear = 0.45; for (const f of this.onTear) f(t); }
    }
  }

  update(dt: number) {
    this.pool.forEach((t, i) => {
      if (t.age >= TWISTER_LIFE) this.w.waves.spouts[i]!.w = 0;
      const on = t.age < TWISTER_LIFE, power = on ? twisterPower(t) : 0;
      t.shell.visible = on && t.age > 0.2; t.leaves.visible = on && t.age > 0.35; t.ropes.visible = on && t.load > 0.03;
      env.uWhirl.value[i]!.set(t.at.x, t.at.z, 13, power);
      if (!on) return;
      for (const m of [t.shell, t.leaves]) { m.position.copy(t.at); m.material.uniforms.uPower!.value = Math.max(0.12, power); m.material.uniforms.uWet!.value = Math.max(t.wet, t.load * 0.8) * (1 - t.hot); (m.material.uniforms.uMood!.value as Vector3).set(t.cold, t.hot, t.volt); }
      t.ropes.position.copy(t.at); t.ropes.material.uniforms.uLoad!.value = t.load * Math.max(0.12, power); t.ropes.material.uniforms.uCold!.value = t.cold;
      if (t.hot > 0.3) for (let k = 0; k < 2; k++) {
        const h = Math.random() * 0.8, a = Math.random() * 6.28, r = 0.7 + h * h * 4;
        this.w.particles.emit({ at: at.set(t.at.x + Math.cos(a) * r, t.at.y + h * HEIGHT, t.at.z + Math.sin(a) * r), count: 1, velocity: v.set(Math.sin(a) * 8, 4, -Math.cos(a) * 8), scatter: 0.6, life: 0.6, size: 1.5 - h * 0.5, look: 'flame', color: [1, 0.5, 0.12], alpha: 0.9 * t.hot * power, glow: 0.8 });
      }
      t.dust += dt * (14 + 26 * power);
      const n = Math.floor(t.dust); t.dust -= n;
      for (let k = 0; k < n; k++) {
        const a = Math.random() * 6.28, r = 1 + Math.random() * 2.8, wet = Math.random() < Math.max(t.wet, t.load * 0.7);
        at.set(t.at.x + Math.cos(a) * r, t.at.y + 0.2, t.at.z + Math.sin(a) * r);
        v.set(Math.sin(a) * 7 - Math.cos(a) * 1.5, 1 + Math.random() * 3.5, -Math.cos(a) * 7 - Math.sin(a) * 1.5);
        if (wet && k % 2) this.w.particles.emit({ at, count: 2, velocity: v.setY(5), scatter: 1.5, gravity: 9, life: 1, size: 0.13, look: 'drop', color: [0.8, 0.96, 1], alpha: 0.9 });
        else this.w.particles.emit({ at, count: 1, velocity: v, scatter: 0.6, life: 1.5, size: 1, grow: 1.6, look: 'mist', color: t.hot > 0.5 ? [0.22, 0.19, 0.18] : wet || t.cold > 0.5 ? [0.88, 0.97, 1] : [0.74, 0.69, 0.55], alpha: 0.5 * power + 0.08 });
      }
    });
  }
}
const v = new Vector3(), v2 = new Vector3(), air = new Vector3(), at = new Vector3();
