import { BufferAttribute, Color, IcosahedronGeometry, InstancedMesh, Matrix4, MeshLambertMaterial, Quaternion, Scene, SphereGeometry, Vector3, type BufferGeometry } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { angleDelta, damp } from '../core/math';
import type { Player } from '../player';
import { reaches, type Aimable, type Hit } from '../powers/powers';
import { HEART, terrainHeight } from '../world/layout';
import type { Fx } from '../powers/fx';
import type { Particles } from '../world/particles';
import { env } from '../world/sky';
import type { WaveField } from '../world/waves';

export const MAX_GLOOM = 9;
interface Gloom { alive: boolean; position: Vector3; velocity: Vector3; hp: number; frozen: number; lastHit: number; yaw: number; size: number; born: number; draining: boolean }

function geometry(): BufferGeometry {
  const body = new IcosahedronGeometry(0.62, 3), p = body.attributes.position!;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i), t = Math.max(0, -y / 0.62);
    // A drop shape: round on top, trailing to a wisp below.
    const k = 1 - 0.55 * t * t;
    p.setXYZ(i, p.getX(i) * k, y * (1 + 0.75 * t * t), p.getZ(i) * k);
  }
  const horn = (s: number) => { const h = new SphereGeometry(0.13, 6, 5).scale(0.7, 2.1, 0.7).rotateZ(-s * 0.5).translate(s * 0.3, 0.58, -0.05).toNonIndexed(); return h; };
  const eye = (s: number) => new SphereGeometry(0.1, 8, 6).scale(1.35, 0.7, 0.5).rotateZ(s * 0.35).translate(s * 0.22, 0.12, 0.54).toNonIndexed();
  const tint = (g: BufferGeometry, top: number, low: number, glow: number) => {
    const q = g.attributes.position!, c = new Float32Array(q.count * 3), e = new Float32Array(q.count).fill(glow), a = new Color(top), b = new Color(low), o = new Color();
    for (let i = 0; i < q.count; i++) { o.copy(b).lerp(a, Math.min(1, Math.max(0, q.getY(i) + 0.6))); c.set([o.r, o.g, o.b], i * 3); }
    g.setAttribute('color', new BufferAttribute(c, 3)); g.setAttribute('aGlow', new BufferAttribute(e, 1)); g.deleteAttribute('uv');
    return g;
  };
  return mergeGeometries([tint(body, 0x3a2350, 0x7a3f8f, 0.12), tint(horn(1), 0x5b3470, 0x3a2350, 0), tint(horn(-1), 0x5b3470, 0x3a2350, 0), tint(eye(1), 0xffa31f, 0xffa31f, 0.8), tint(eye(-1), 0xffa31f, 0xffa31f, 0.8)])!;
}

/** Storm spirits that drift in from the sea to drain the Heartstone. One instanced draw call. */
export class Gloomlings {
  list: Gloom[] = Array.from({ length: MAX_GLOOM }, () => ({ alive: false, position: new Vector3(), velocity: new Vector3(), hp: 0, frozen: 0, lastHit: -1, yaw: 0, size: 1, born: 0, draining: false }));
  onDeath: ((at: Vector3) => void)[] = [];
  onBump: (() => void)[] = [];
  defeated = 0;
  /** Air speed at a place, and how firmly it holds (0..1). */
  wind: (p: Vector3, out: Vector3) => number = () => 0;
  /** Places where the air itself burns, and wet ground that carries current. */
  burns: (p: Vector3) => boolean = () => false;
  live: (p: Vector3) => boolean = () => false;
  private mesh: InstancedMesh;
  private time = 0;

  constructor(scene: Scene, private waves: WaveField, private particles: Particles, private fx: Fx, private player: Player) {
    const material = new MeshLambertMaterial({ vertexColors: true });
    material.onBeforeCompile = (s) => {
      s.uniforms.uTime = env.uTime;
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aGlow; varying float vGlow; uniform float uTime;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          vGlow = aGlow;
          float wob = sin(uTime * 5.0 + position.y * 5.0 + float(gl_InstanceID) * 2.0);
          transformed.xz += vec2(wob, cos(uTime * 4.3 + position.y * 4.0)) * 0.09 * smoothstep(0.1, -1.0, position.y);`);
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vGlow;')
        .replace('#include <emissivemap_fragment>', `totalEmissiveRadiance += vColor.rgb * vGlow + vec3(0.42, 0.18, 0.55) * pow(1.0 - max(dot(normalize(vNormal), normalize(vViewPosition)), 0.0), 2.0);`);
    };
    this.mesh = new InstancedMesh(geometry(), material, MAX_GLOOM);
    this.mesh.frustumCulled = false; this.mesh.castShadow = true;
    this.list.forEach((_, i) => { this.mesh.setMatrixAt(i, hidden); this.mesh.setColorAt(i, white); });
    scene.add(this.mesh);
  }

  get count() { return this.list.reduce((n, g) => n + (g.alive ? 1 : 0), 0); }
  get draining() { return this.list.filter((g) => g.alive && g.draining).length; }
  clear() { for (const g of this.list) g.alive = false; this.defeated = 0; }
  *aimables(): Iterable<Aimable> { for (const g of this.list) if (g.alive) yield { position: g.position, priority: 0.3 }; }

  spawn(angle = Math.random() * Math.PI * 2, distance = 74) {
    const g = this.list.find((x) => !x.alive);
    if (!g) return;
    const x = HEART.x + Math.cos(angle) * distance, z = HEART.z + Math.sin(angle) * distance;
    Object.assign(g, { alive: true, hp: 2, frozen: 0, lastHit: -1, size: 0.9 + Math.random() * 0.4, born: this.time, draining: false });
    g.position.set(x, this.floor(x, z) - 1, z); g.velocity.set(0, 2, 0);
    this.particles.emit({ at: g.position, count: 24, spread: 1, velocity: up, scatter: 2, gravity: 8, life: 1, size: 0.4, color: [0.45, 0.3, 0.6] });
    return g;
  }

  private floor(x: number, z: number) { return Math.max(terrainHeight(x, z), this.waves.sample(x, z).y); }

  hit(h: Hit) {
    for (const g of this.list) {
      if (!g.alive || g.lastHit === h.id || !reaches(h, g.position, 0.9)) continue;
      if (h.conducted && ((terrainHeight(g.position.x, g.position.z) > 0 && !this.live(g.position)) || g.frozen > 0)) continue;
      g.lastHit = h.id;
      const brittle = g.frozen > 0;
      switch (h.kind) {
        case 'bolt': g.hp -= 2; break;
        case 'surge': g.hp -= 2; g.velocity.addScaledVector(h.dir, 14); break;
        case 'gale': g.hp -= 1; break;
        case 'frost': g.hp -= 1; g.frozen = 4.5; g.velocity.set(0, 0, 0); break;
      }
      if (g.hp <= 0 || brittle) this.kill(g);
      else this.particles.emit({ at: g.position, count: 10, scatter: 3, life: 0.5, size: 0.25, color: [0.8, 0.5, 1], glow: 0.6 });
    }
  }

  private kill(g: Gloom) {
    g.alive = false; this.defeated++;
    this.particles.emit({ at: g.position, count: 30, spread: 0.4, scatter: 4.5, life: 0.9, size: 0.4, grow: 0.8, color: [0.42, 0.22, 0.55], alpha: 0.7 });
    this.particles.emit({ at: g.position, count: 16, spread: 0.3, velocity: up, scatter: 3, life: 1.1, size: 0.16, color: [0.5, 1, 0.95], alpha: 1, glow: 1 });
    this.fx.ring(g.position, 3, 0x9af7ff, 0.4);
    for (const f of this.onDeath) f(g.position);
  }

  update(dt: number) {
    this.time += dt;
    const heartY = terrainHeight(HEART.x, HEART.z) + 2.3;
    this.list.forEach((g, i) => {
      if (!g.alive) { this.mesh.setMatrixAt(i, hidden); return; }
      const p = g.position, floor = this.floor(p.x, p.z);
      g.draining = false;
      if (g.frozen > 0) {
        g.frozen -= dt;
        g.velocity.y = p.y > floor + 0.7 ? g.velocity.y - 18 * dt : 0;
        p.addScaledVector(g.velocity, dt);
        p.y = Math.max(p.y, floor + 0.65);
      } else {
        to.set(HEART.x - p.x, 0, HEART.z - p.z);
        const d = to.length();
        const pace = d > 3.4 ? 4.4 : 0;
        to.multiplyScalar(pace / (d || 1));
        // Circle the stone while feeding on it.
        if (d < 4.6) { to.x += (-(HEART.z - p.z) / d) * 1.4; to.z += ((HEART.x - p.x) / d) * 1.4; g.draining = d < 4.4; }
        for (const o of this.list) if (o !== g && o.alive) { sep.subVectors(p, o.position).setY(0); const s = sep.length(); if (s < 2.2 && s > 0.01) to.addScaledVector(sep, ((2.2 - s) / s) * 2); }
        const height = g.draining ? heartY + Math.sin(this.time * 2 + i) * 0.5 : floor + 1.5 + Math.sin(this.time * 2.4 + i * 1.7) * 0.25;
        to.y = (height - p.y) * 3;
        // A whirlwind overrules where they want to go.
        const grip = this.wind(p, air);
        if (grip > 0.05) { to.lerp(air, grip); g.velocity.lerp(to, damp(2.6 + 5 * grip, dt)); g.yaw += grip * 9 * dt; g.draining = false; }
        else g.velocity.lerp(to, damp(2.6, dt));
        p.addScaledVector(g.velocity, dt);
        if (p.y < floor + 0.5) p.y = floor + 0.5;
        g.yaw += angleDelta(g.yaw, Math.atan2(HEART.x - p.x, HEART.z - p.z)) * damp(6, dt);
      }
      if (this.burns(p) && (g.hp -= dt * 1.3) <= 0) this.kill(g);
      if (g.alive) this.touch(g);
      const age = Math.min(1, (this.time - g.born) / 0.6), k = g.size * age;
      if (!g.alive) { this.mesh.setMatrixAt(i, hidden); return; }
      this.mesh.setMatrixAt(i, m.compose(p, q.setFromAxisAngle(up1, g.yaw), scale.set(k, k * (1 + Math.sin(this.time * 6 + i) * 0.05), k)));
      this.mesh.setColorAt(i, g.frozen > 0 ? ice : white);
    });
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  /** A sprinting Stormkeeper breaks straight through; a slow one gets knocked back. */
  private touch(g: Gloom) {
    const pl = this.player;
    sep.subVectors(pl.position, g.position);
    if (sep.length() > 1.25 * g.size + 0.2) return;
    if (pl.speed > 9.5 || g.frozen > 0) { this.kill(g); return; }
    sep.setY(0).normalize();
    pl.impulse.addScaledVector(sep, 11); pl.launch(5);
    g.velocity.addScaledVector(sep, -9);
    for (const f of this.onBump) f();
  }
}
const hidden = new Matrix4().makeScale(0, 0, 0), m = new Matrix4(), q = new Quaternion(), scale = new Vector3(), up1 = new Vector3(0, 1, 0), up = new Vector3(0, 3, 0), to = new Vector3(), sep = new Vector3(), air = new Vector3();
const white = new Color(1, 1, 1), ice = new Color(2.4, 3.6, 4.2);
