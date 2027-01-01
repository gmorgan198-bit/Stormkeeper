import {
  AdditiveBlending, BufferAttribute, BufferGeometry, DoubleSide, DynamicDrawUsage, Group, Mesh, PlaneGeometry, Scene, ShaderMaterial, SphereGeometry, Vector3,
} from 'three';
import { clamp, smoothstep } from '../core/math';
import { terrainHeight } from '../world/layout';
import { env, type Sky } from '../world/sky';
import { settle, type ElementWorld } from './shared';

const MAX_POINTS = 1500;
export const CHARGE = 0.95, LEADER = 0.4;
/** The first return stroke lands here; more follow down the same channel. */
export const STRIKE = CHARGE + LEADER;
const STROKES = [0, 0.13, 0.34, 0.62], CLOUD_HEIGHT = 17;

/** Every arc in the game, rebuilt each frame into one mesh: a white-hot core inside a wide soft halo. */
class Arcs {
  private pos = new Float32Array(MAX_POINTS * 2 * 3);
  private tan = new Float32Array(MAX_POINTS * 2 * 3);
  private info = new Float32Array(MAX_POINTS * 2 * 3);
  private geometry = new BufferGeometry();
  private count = 0;
  private index = new Uint16Array(MAX_POINTS * 6);
  private tris = 0;
  constructor(parent: Group) {
    const add = (name: string, a: Float32Array) => this.geometry.setAttribute(name, new BufferAttribute(a, 3).setUsage(DynamicDrawUsage));
    add('position', this.pos); add('aTangent', this.tan); add('aInfo', this.info);
    this.geometry.setIndex(new BufferAttribute(this.index, 1).setUsage(DynamicDrawUsage));
    const mesh = new Mesh(this.geometry, new ShaderMaterial({
      transparent: true, depthWrite: false, side: DoubleSide, blending: AdditiveBlending,
      vertexShader: `attribute vec3 aTangent; attribute vec3 aInfo; varying float vSide; varying float vPower;
        void main() {
          vec3 side = normalize(cross(aTangent, cameraPosition - position) + 1e-5);
          vSide = aInfo.x; vPower = aInfo.z;
          gl_Position = projectionMatrix * viewMatrix * vec4(position + side * aInfo.x * aInfo.y, 1.0);
        }`,
      fragmentShader: `varying float vSide; varying float vPower;
        void main() {
          float x = abs(vSide), edge = 1.0 - x;
          float core = smoothstep(0.17, 0.05, x), glow = edge * edge * edge * 0.55 + exp(-x * 9.0) * 0.8;
          gl_FragColor = vec4((vec3(1.0, 1.0, 1.0) * core * 1.4 + vec3(0.30, 0.55, 1.0) * glow) * vPower, 1.0);
        }`,
    }));
    mesh.frustumCulled = false; mesh.renderOrder = 7;
    parent.add(mesh);
  }
  begin() { this.count = 0; this.tris = 0; }
  /** width is the halo's half-width in metres. taper thins the far end. */
  path(p: readonly Vector3[], width: number, power: number, taper = 0.6, upTo = 1) {
    const n = Math.max(2, Math.ceil(p.length * upTo));
    if (power < 0.02 || this.count + n > MAX_POINTS || p.length < 2) return;
    for (let i = 0; i < n; i++) {
      const a = p[i]!, k = (this.count + i) * 6, w = width * (1 - taper * (i / (p.length - 1)));
      t.subVectors(p[Math.min(i + 1, p.length - 1)]!, p[Math.max(0, i - 1)]!).normalize();
      for (let s = 0; s < 2; s++) {
        const o = k + s * 3;
        this.pos[o] = a.x; this.pos[o + 1] = a.y; this.pos[o + 2] = a.z; this.tan[o] = t.x; this.tan[o + 1] = t.y; this.tan[o + 2] = t.z;
        this.info[o] = s * 2 - 1; this.info[o + 1] = w; this.info[o + 2] = power;
      }
      if (i < n - 1) for (const c of QUAD) this.index[this.tris++] = (this.count + i) * 2 + c;
    }
    this.count += n;
  }
  end() {
    this.geometry.setDrawRange(0, this.tris);
    if (!this.tris) return;
    for (const a of Object.values(this.geometry.attributes)) a.needsUpdate = true;
    this.geometry.index!.needsUpdate = true;
  }
}
const t = new Vector3(), QUAD = [0, 1, 2, 1, 3, 2];

/** Fractal path by midpoint displacement: jagged at every scale, like a real channel. */
export function channel(from: Vector3, to: Vector3, rough: number, levels = 5) {
  let p = [from.clone(), to.clone()], jag = from.distanceTo(to) * rough;
  for (let l = 0; l < levels; l++) {
    const next: Vector3[] = [p[0]!];
    for (let i = 1; i < p.length; i++) {
      const mid = p[i - 1]!.clone().lerp(p[i]!, 0.42 + Math.random() * 0.16);
      mid.x += (Math.random() - 0.5) * jag; mid.y += (Math.random() - 0.5) * jag * 0.45; mid.z += (Math.random() - 0.5) * jag;
      next.push(mid, p[i]!);
    }
    p = next; jag *= 0.54;
  }
  return p;
}

interface Branch { path: Vector3[]; at: number; width: number }
interface Storm {
  age: number; from: Vector3; target: Vector3; top: Vector3; trunk: Vector3[]; branches: Branch[]; struck: number;
  crawl: { path: Vector3[]; until: number; width: number }[]; chain: Vector3[]; wet: boolean; onStrike: (at: Vector3, first: boolean) => void; hand: () => Vector3;
}

/**
 * Lightning that has to build. Charge crackles over the caster while a cloud gathers above the target; a dim leader
 * feels its way down; then the return stroke blazes up the same channel several times. Arcs crawl away over ground,
 * water and nearby bodies, and the burnt mark glows as it cools.
 */
export class Lightning {
  /** Nearby places that current may jump to. */
  conductors: () => Iterable<Vector3> = () => [];
  onStroke: ((at: Vector3, first: boolean) => void)[] = [];
  private arcs: Arcs;
  private storms: Storm[] = [];
  private cloud: Mesh<BufferGeometry, ShaderMaterial>;
  private scorch: { mesh: Mesh<BufferGeometry, ShaderMaterial>; age: number }[];
  private loose: { path: Vector3[]; until: number; width: number; power: number }[] = [];
  private clock = 0;
  private cloudPower = 0;
  private tick = 0;

  constructor(scene: Scene, private w: ElementWorld, private sky: Sky) {
    const group = new Group();
    scene.add(group);
    this.arcs = new Arcs(group);
    // A flattened dome of churning cloud, lit from inside.
    this.cloud = new Mesh(new SphereGeometry(1, 56, 20).scale(17, 3.6, 17), new ShaderMaterial({
      transparent: true, depthWrite: false, side: DoubleSide,
      uniforms: { ...env, uPower: { value: 0 }, uLit: { value: 0 } },
      vertexShader: `varying vec3 vP; varying float vFace; varying vec3 vN; uniform float uTime; uniform sampler2D uNoise;
        void main() {
          vP = position; vec3 n = normalize(position / vec3(17.0 * 17.0, 3.6 * 3.6, 17.0 * 17.0));
          float b = textureLod(uNoise, position.xz * 0.018 + uTime * 0.008, 2.0).a;
          vec4 w = modelMatrix * vec4(position + n * (b - 0.45) * 5.0, 1.0);
          vN = n; vFace = abs(dot(n, normalize(cameraPosition - w.xyz)));
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: `varying vec3 vP; varying float vFace; varying vec3 vN; uniform float uTime; uniform float uPower; uniform float uLit; uniform float uStorm; uniform sampler2D uNoise;
        void main() {
          float r = length(vP.xz) / 17.0, a = atan(vP.z, vP.x);
          // Spiral arms draw inward as the charge grows.
          vec2 q = vec2(cos(a + (1.0 - r) * 2.6 - uTime * 0.5), sin(a + (1.0 - r) * 2.6 - uTime * 0.5)) * r;
          float n = texture2D(uNoise, q * 0.62 + 0.3).a * 0.65 + texture2D(uNoise, q * 1.7 - uTime * 0.02).a * 0.35;
          float body = smoothstep(0.34, 0.58, n + uPower * 0.18 - r * 0.12) * smoothstep(0.05, 0.42, vFace) * smoothstep(1.0, 0.75, r);
          vec3 c = mix(vec3(0.10, 0.13, 0.20), vec3(0.34, 0.40, 0.50), n * (0.4 + 0.6 * vN.y));
          float pocket = smoothstep(0.55, 0.75, texture2D(uNoise, q * 0.9 + floor(uTime * 9.0) * 0.31).a);
          c += vec3(0.40, 0.58, 1.0) * (uLit * (1.5 - r) + uPower * pocket * 0.55);
          gl_FragColor = vec4(c, body * min(1.0, uPower * 1.4) * 0.93);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    this.cloud.visible = false; this.cloud.frustumCulled = false; this.cloud.renderOrder = 6;
    group.add(this.cloud);
    this.scorch = [0, 1, 2].map(() => {
      const mesh = new Mesh(new PlaneGeometry(9, 9, 12, 12).rotateX(-Math.PI / 2), new ShaderMaterial({
        transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -5,
        uniforms: { uAge: { value: 0 }, uFerns: { value: w.ferns }, uShift: { value: 0 } },
        vertexShader: 'varying vec2 vP; void main() { vP = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: `varying vec2 vP; uniform float uAge; uniform float uShift; uniform sampler2D uFerns;
          void main() {
            float r = length(vP) / 4.5; vec3 f = texture2D(uFerns, vP * 0.11 + uShift).rgb;
            float mark = clamp(f.r * 1.3 * smoothstep(1.0, 0.5, r) + smoothstep(0.35, 0.05, r), 0.0, 1.0) * (1.0 - smoothstep(6.0, 9.0, uAge));
            // Cools from white through orange to char.
            float heat = exp(-uAge * (0.7 + r * 1.6)) * mark;
            vec3 glow = vec3(3.2, 1.0, 0.22) * heat + vec3(0.7, 1.4, 3.0) * heat * heat * exp(-uAge * 5.0);
            gl_FragColor = vec4(vec3(0.035, 0.03, 0.035) + glow, mark * (0.78 * smoothstep(1.0, 0.6, r)));
            #include <colorspace_fragment>
          }`,
      }));
      mesh.visible = false; mesh.renderOrder = 1; mesh.frustumCulled = false;
      group.add(mesh);
      return { mesh, age: 99 };
    });
  }

  /** The ground here takes a real scar, so none needs to be painted on. */
  scars: (x: number, z: number) => boolean = () => false;

  /** target may keep moving until the stroke lands. */
  call(hand: () => Vector3, target: Vector3, onStrike: (at: Vector3, first: boolean) => void) {
    if (this.storms.length > 2) this.storms.shift();
    this.storms.push({ age: 0, from: new Vector3(), target, top: new Vector3(), trunk: [], branches: [], struck: 0, crawl: [], chain: [], wet: false, onStrike, hand });
  }
  reset() { this.storms.length = this.loose.length = 0; }
  /** A single arc between two places, for current that other elements carry. */
  arc(from: Vector3, to: Vector3, width = 0.35, power = 1, life = 0.14, rough = 0.24) { if (this.loose.length < 40) this.loose.push({ path: channel(from, to, rough, 4), until: this.clock + life, width, power }); }

  /** A quick bolt out of the sky, with a few forks. */
  smite(to: Vector3) {
    const top = v.set(to.x + (Math.random() - 0.5) * 7, to.y + 19, to.z + (Math.random() - 0.5) * 7), trunk = channel(top, to, 0.2), until = this.clock + 0.3;
    this.loose.push({ path: trunk, until, width: 1, power: 1.7 });
    for (let i = 0; i < 4; i++) {
      const a = trunk[Math.floor(trunk.length * (0.25 + Math.random() * 0.55))]!;
      this.loose.push({ path: channel(a, new Vector3(a.x + (Math.random() - 0.5) * 9, a.y - 2 - Math.random() * 5, a.z + (Math.random() - 0.5) * 9), 0.3, 4), until: until - 0.1, width: 0.45, power: 0.9 });
    }
    this.w.particles.emit({ at: to, count: 40, spread: 0.25, velocity: p0.set(0, 5, 0), scatter: 8, gravity: 15, life: 0.8, size: 0.19, look: 'spark', color: [0.75, 0.9, 1], alpha: 1, glow: 1 });
    this.w.particles.emit({ at: to, count: 7, spread: 0.6, velocity: p0.set(0, 2, 0), scatter: 1.2, life: 1.5, size: 1.1, grow: 1.7, look: 'mist', color: [0.55, 0.57, 0.63], alpha: 0.35 });
    this.sky.flash(0.55);
  }

  private surface(x: number, z: number) { return Math.max(terrainHeight(x, z), this.w.waves.sample(x, z).y); }

  private build(s: Storm) {
    s.top.set(s.target.x + (Math.random() - 0.5) * 5, s.target.y + CLOUD_HEIGHT, s.target.z + (Math.random() - 0.5) * 5);
    s.trunk = channel(s.top, s.target, 0.2);
    s.branches = [];
    const fork = (path: Vector3[], start: number, length: number, width: number, depth: number, at: number) => {
      const a = path[start]!, dir = t.subVectors(path[Math.min(path.length - 1, start + 2)]!, a).normalize();
      const end = new Vector3(a.x + dir.x * length + (Math.random() - 0.5) * length * 1.7, a.y - length * (0.35 + Math.random() * 0.5), a.z + dir.z * length + (Math.random() - 0.5) * length * 1.7);
      const b = { path: channel(a, end, 0.26, 4 - depth), at, width };
      s.branches.push(b);
      if (depth < 2) for (let i = 0; i < 2; i++) fork(b.path, 1 + Math.floor(Math.random() * (b.path.length - 2)), length * 0.5, width * 0.6, depth + 1, at + 0.12);
    };
    for (let i = 0; i < 8; i++) { const k = 2 + Math.floor(Math.random() * (s.trunk.length * 0.78)); fork(s.trunk, k, 2.5 + Math.random() * 4.5, 0.42, 0, k / s.trunk.length); }
  }

  private strike(s: Storm, n: number) {
    const { particles, water } = this.w, at = s.target, first = n === 0;
    if (first) {
      const sea = this.w.waves.sample(at.x, at.z).y;
      s.wet = sea > terrainHeight(at.x, at.z) + 0.6 && at.y - sea < 2.5;
      if (s.wet) water.shock(at.x, at.z, 19);
      else {
        const m = this.scorch.reduce((a, b) => (a.age > b.age ? a : b)), g = terrainHeight(at.x, at.z);
        if (at.y - g < 5 && g > 0 && !this.scars(at.x, at.z)) {
          const p = m.mesh.geometry.attributes.position!;
          for (let i = 0; i < p.count; i++) p.setY(i, terrainHeight(at.x + p.getX(i), at.z + p.getZ(i)) - g + 0.06);
          p.needsUpdate = true;
          m.mesh.position.set(at.x, g, at.z); m.mesh.material.uniforms.uShift!.value = Math.random(); m.age = 0; m.mesh.visible = true;
        }
      }
      s.chain = [...this.conductors()].filter((c) => { const d = c.distanceTo(at); return d > 0.8 && d < 12; }).sort((a, b) => a.distanceTo(at) - b.distanceTo(at)).slice(0, 5);
      const steam: [number, number, number] = s.wet ? [0.85, 0.95, 1] : [0.4, 0.4, 0.45];
      particles.emit({ at, count: 16, spread: 0.8, velocity: v.set(0, 2.6, 0), scatter: 1.4, life: 2.6, size: 1.5, grow: 1.8, look: 'mist', color: steam, alpha: 0.42 });
    }
    // The channel shifts a little between strokes.
    if (n === 2) s.trunk = channel(s.top, at, 0.2);
    particles.emit({ at, count: first ? 60 : 22, spread: 0.25, velocity: v.set(0, 5, 0), scatter: first ? 9 : 6, gravity: 15, life: 0.9, size: 0.2, look: 'spark', color: [0.75, 0.9, 1], alpha: 1, glow: 1 });
    this.sky.flash(first ? 1.5 : 0.75);
    s.onStrike(at, first);
    for (const f of this.onStroke) f(at, first);
  }

  /** Short restless arcs that hug a body. */
  private crackle(at: Vector3, radius: number, count: number, power: number) {
    for (let i = 0; i < count; i++) {
      if (Math.random() < 0.35) continue;
      const a = Math.random() * 6.28, b = a + 0.7 + Math.random() * 1.6, h = (Math.random() - 0.5) * 1.5, k = (Math.random() - 0.5) * 1.5;
      p0.set(at.x + Math.cos(a) * radius, at.y + h, at.z + Math.sin(a) * radius); p1.set(at.x + Math.cos(b) * radius, at.y + k, at.z + Math.sin(b) * radius);
      this.arcs.path(channel(p0, p1, 0.5, 3), 0.1, power * (0.5 + Math.random() * 0.5));
    }
  }

  update(dt: number, body: Vector3) {
    const a = this.arcs;
    a.begin();
    let cloud = 0, lit = 0;
    this.tick -= dt;
    const beat = this.tick <= 0;
    if (beat) this.tick = 0.05;
    for (const s of this.storms) {
      s.age += dt;
      const hand = s.hand(), charge = clamp(s.age / CHARGE, 0, 1), since = s.age - STRIKE;
      if (s.age < STRIKE) {
        cloud = Math.max(cloud, settle(charge));
        p1.set(s.target.x, s.target.y + CLOUD_HEIGHT, s.target.z);
        if (this.cloudPower < 0.1) this.cloud.position.copy(p1); else this.cloud.position.lerp(p1, Math.min(1, dt * 5));
        this.crackle(body, 0.55, Math.ceil(1 + charge * 5), 0.5 + charge * 0.6);
        // Threads climb from the raised hand towards the cloud.
        if (Math.random() < charge) a.path(channel(hand, p1.set(hand.x + (Math.random() - 0.5) * 2, hand.y + 0.7 + charge * 1.8, hand.z + (Math.random() - 0.5) * 2), 0.35, 4), 0.09, charge);
        if (beat) this.w.particles.emit({ at: hand, count: 2, spread: 0.5, scatter: 1.2, life: 0.4, size: 0.12, look: 'spark', color: [0.6, 0.85, 1], alpha: 1, glow: 1 });
        if (s.age >= CHARGE) {
          if (!s.trunk.length) this.build(s);
          // The leader comes down in jumps.
          const k = Math.floor(((s.age - CHARGE) / LEADER) * 9) / 9;
          a.path(s.trunk, 0.2, 0.42, 0, Math.max(0.06, k));
          for (const b of s.branches) if (b.at < k) a.path(b.path, b.width * 0.35, 0.34, 0.7, clamp((k - b.at) * 4, 0.2, 1));
        }
      } else {
        if (!s.trunk.length) this.build(s);
        while (s.struck < STROKES.length && since >= STROKES[s.struck]!) { this.strike(s, s.struck); s.struck++; }
        cloud = Math.max(cloud, 1 - smoothstep(1.2, 3.2, since));
        const last = STROKES[Math.max(0, s.struck - 1)]!, fresh = since - last, blaze = Math.exp(-fresh * 7.5) * (0.75 + Math.random() * 0.25) * (s.struck === 1 ? 1.7 : 1.05);
        lit = Math.max(lit, blaze);
        a.path(s.trunk, 1.05, blaze, 0.15);
        if (s.struck < 3) for (const b of s.branches) a.path(b.path, b.width * 1.5, blaze * 0.6, 0.85);
        // Leftover current crawls outward over whatever it touched.
        const left = 1 - smoothstep(0.5, 2, since);
        if (left > 0) {
          if (beat) {
            s.crawl = s.crawl.filter((c) => c.until > s.age);
            for (let i = 0; i < 3; i++) {
              const ang = Math.random() * 6.28, len = 1.6 + Math.random() * 5.5 * left, path: Vector3[] = [];
              let x = s.target.x, z = s.target.z, h = ang;
              for (let k = 0; k <= 9; k++) { path.push(new Vector3(x, k ? this.surface(x, z) + 0.12 + Math.random() * 0.25 : Math.min(s.target.y, this.surface(x, z) + 1), z)); h += (Math.random() - 0.5) * 1.3; x += Math.cos(h) * len / 9; z += Math.sin(h) * len / 9; }
              s.crawl.push({ path, until: s.age + 0.09 + Math.random() * 0.12, width: 0.16 });
            }
          }
          for (const c of s.crawl) a.path(c.path, c.width, left * (0.6 + Math.random() * 0.6), 0.8);
          for (const c of s.chain) if (Math.random() < 0.8) { a.path(channel(s.target, c, 0.22, 4), 0.3, left * (0.6 + Math.random() * 0.6), 0.2); if (Math.random() < 0.3) this.crackle(c, 0.6, 2, left); }
        }
      }
    }
    this.clock += dt;
    this.loose = this.loose.filter((l) => l.until > this.clock);
    for (const l of this.loose) a.path(l.path, l.width, l.power * (0.6 + Math.random() * 0.5), 0.3);
    this.storms = this.storms.filter((s) => s.age < STRIKE + 3.4);
    a.end();
    this.cloudPower = cloud;
    this.cloud.visible = this.cloudPower > 0.01;
    this.cloud.material.uniforms.uPower!.value = this.cloudPower; this.cloud.material.uniforms.uLit!.value = lit;
    for (const s of this.scorch) if (s.mesh.visible) { s.age += dt; s.mesh.material.uniforms.uAge!.value = s.age; if (s.age > 9) s.mesh.visible = false; }
  }
  /** 0..1.7, for lighting the scene. */
  get glow() { return this.storms.reduce((m, s) => Math.max(m, s.age < STRIKE ? (s.age / STRIKE) * 0.35 * (0.6 + Math.random() * 0.4) : Math.exp(-(s.age - STRIKE) * 2.5) * 1.6), 0); }
}
const v = new Vector3(), p0 = new Vector3(), p1 = new Vector3();
