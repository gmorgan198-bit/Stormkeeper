import { AdditiveBlending, BoxGeometry, Color, CylinderGeometry, Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, MeshLambertMaterial, OctahedronGeometry, Quaternion, Scene, ShaderMaterial, SphereGeometry, Vector3, type BufferGeometry, type Texture } from 'three';
import { damp, lerp } from '../core/math';
import { RAPIER, type Physics } from '../physics';
import { merge, part } from '../world/landmarks';
import { BRIDGE, terrainHeight } from '../world/layout';
import type { Particles } from '../world/particles';
import type { WaveField } from '../world/waves';
import { CHESTS, SHARDS, type Chest, type Journal } from './journal';

/** How far down a buried chest lies. */
const BURIED = 1.5;
const SEAL_COLOR = { surge: 0x4fb4ff, gale: 0x9dffc0, frost: 0xa8ecff, bolt: 0xffd95a, ember: 0xff8a3a, star: 0xb58cff, stone: 0xffd27a, sea: 0x6ffff0, guard: 0xa25bff };
interface Box { chest: Chest; at: Vector3; lid: Group; shell: Mesh<BufferGeometry, ShaderMaterial>; open: number; seal: number; group: Group; collider: RAPIER.Collider; rest: number }
interface Mote { on: boolean; p: Vector3; v: Vector3; age: number; kind: 'heal' | 'spark' }

/** Everything there is to pick up: shards, chests, and the small lights that healing comes in. */
export class Finds {
  onShard: ((i: number, at: Vector3) => void)[] = [];
  onMote: ((kind: Mote['kind'], at: Vector3) => void)[] = [];
  boxes: Box[];
  private gems: InstancedMesh;
  private glow: InstancedMesh;
  private spots: Vector3[];
  private homes: Vector3[];
  /** Shards close by come to the keeper. */
  magnet = false;
  private motes: Mote[] = Array.from({ length: 24 }, () => ({ on: false, p: new Vector3(), v: new Vector3(), age: 0, kind: 'heal' }));
  private lights: InstancedMesh;
  private embers = 0;

  constructor(scene: Scene, physics: Physics, private waves: WaveField, private particles: Particles, grain: Texture) {
    this.spots = SHARDS.map((s) => new Vector3(s.x, s.deck ? s.lift + 0.9 + 1.3 * Math.sin(Math.PI * Math.min(1, Math.max(0, (s.z - BRIDGE.z0) / (BRIDGE.z1 - BRIDGE.z0)))) : Math.max(terrainHeight(s.x, s.z), 0) + 1.15 + s.lift, s.z));
    this.homes = this.spots.map((s) => s.clone());
    this.gems = new InstancedMesh(new OctahedronGeometry(0.3).scale(0.66, 1.25, 0.66), new MeshLambertMaterial({ color: 0x8ff4ec, emissive: 0x2fd6cf, emissiveIntensity: 0.75, flatShading: true }), SHARDS.length);
    this.glow = new InstancedMesh(new SphereGeometry(0.52, 7, 5), new ShaderMaterial({
      transparent: true, depthWrite: false, blending: AdditiveBlending,
      vertexShader: 'varying float vF; void main() { vec4 mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0); vF = max(0.0, dot(normalize(normalMatrix * normal), normalize(-mv.xyz))); gl_Position = projectionMatrix * mv; }',
      fragmentShader: 'varying float vF; void main() { gl_FragColor = vec4(vec3(0.20, 0.75, 0.72) * pow(max(vF, 0.0), 2.5) * 0.55, 1.0); }',
    }), SHARDS.length);
    this.lights = new InstancedMesh(new SphereGeometry(0.16, 8, 6), new MeshBasicMaterial({ color: 0xffffff }), this.motes.length);
    for (const m of [this.gems, this.glow, this.lights]) m.frustumCulled = false;
    this.motes.forEach((_, i) => { this.lights.setMatrixAt(i, hidden); this.lights.setColorAt(i, HEAL); });
    scene.add(this.gems, this.glow, this.lights);

    const stone = new MeshLambertMaterial({ vertexColors: true, map: grain });
    const trim = (x: number) => part(new BoxGeometry(0.12, 0.62, 0.9).translate(x, 0.31, 0), 0xe2bd55, 0xa97f2c);
    const base = merge([part(new BoxGeometry(1.25, 0.58, 0.82).translate(0, 0.3, 0), 0x3f5f9c, 0x24355f), trim(-0.45), trim(0.45), part(new BoxGeometry(1.32, 0.09, 0.9).translate(0, 0.05, 0), 0xa97f2c), part(new BoxGeometry(1.05, 0.06, 0.66).translate(0, 0.6, 0), 0xffe9a8)]);
    const half = (r: number, w: number) => new CylinderGeometry(r, r, w, 12, 1, false, 0, Math.PI).rotateZ(Math.PI / 2).rotateX(0);
    const lid = merge([part(half(0.42, 1.25), 0x4a70b5, 0x31508a), part(half(0.46, 0.12).translate(-0.45, 0, 0), 0xe2bd55, 0xa97f2c), part(half(0.46, 0.12).translate(0.45, 0, 0), 0xe2bd55, 0xa97f2c), part(new OctahedronGeometry(0.15).translate(0, 0.02, 0.45), 0x8ff4ec)]).translate(0, 0, 0.41);
    this.boxes = CHESTS.map((chest) => {
      const at = new Vector3(chest.x, terrainHeight(chest.x, chest.z) - (chest.seal === 'stone' ? BURIED : 0), chest.z), g = new Group(), body = new Mesh(base, stone), top = new Group(), cover = new Mesh(lid, stone);
      body.castShadow = cover.castShadow = body.receiveShadow = true;
      top.add(cover); top.position.set(0, 0.62, -0.41); g.add(body, top); g.position.copy(at); g.rotation.y = Math.atan2(-chest.x * 0.3 - at.x * 0.1, 6);
      const shell = new Mesh(new SphereGeometry(1.25, 24, 16).translate(0, 0.55, 0), new ShaderMaterial({
        transparent: true, depthWrite: false, blending: AdditiveBlending, uniforms: { uColor: { value: new Color(SEAL_COLOR[chest.seal ?? 'guard']) }, uPower: { value: 0 }, uTime: { value: 0 } },
        vertexShader: 'varying vec3 vP; varying float vF; void main() { vP = position; vec4 mv = modelViewMatrix * vec4(position, 1.0); vF = 1.0 - abs(dot(normalize(normalMatrix * normal), normalize(-mv.xyz))); gl_Position = projectionMatrix * mv; }',
        fragmentShader: 'varying vec3 vP; varying float vF; uniform vec3 uColor; uniform float uPower; uniform float uTime; void main() { float band = smoothstep(0.86, 1.0, sin(vP.y * 9.0 - uTime * 2.0 + sin(atan(vP.x, vP.z) * 3.0 + uTime) * 0.9)); gl_FragColor = vec4(uColor * uPower * (pow(max(vF, 0.0), 2.2) * 0.9 + band * 0.4 + 0.05), 1.0); }',
      }));
      shell.renderOrder = 4; g.add(shell); scene.add(g);
      const collider = physics.fixed(RAPIER.ColliderDesc.cuboid(0.62, 0.45, 0.42).setTranslation(at.x, at.y + 0.45, at.z));
      return { chest, at, lid: top, shell, open: 0, seal: 1, group: g, collider, rest: at.y };
    });
  }

  /** Where shard i floats, for the map. */
  spot(i: number) { return this.spots[i]!; }

  drop(at: Vector3, count: number, kind: Mote['kind'] = 'heal') {
    for (let i = 0; i < count; i++) {
      const m = this.motes.find((x) => !x.on);
      if (!m) return;
      const a = Math.random() * 6.28;
      m.on = true; m.age = 0; m.kind = kind; m.p.copy(at); m.v.set(Math.cos(a) * 3.5, 6 + Math.random() * 2, Math.sin(a) * 3.5);
    }
  }
  /** Puts every shard back where it was. */
  restore() { this.spots.forEach((s, i) => s.copy(this.homes[i]!)); }
  clearMotes() { for (const m of this.motes) m.on = false; }

  update(dt: number, time: number, player: Vector3, j: Journal) {
    this.spots.forEach((s, i) => {
      if (j.shards.has(i)) { this.gems.setMatrixAt(i, hidden); this.glow.setMatrixAt(i, hidden); return; }
      const sea = terrainHeight(s.x, s.z) < 0 && !SHARDS[i]!.deck ? this.waves.sample(s.x, s.z).y : 0, d = player.distanceTo(v.set(s.x, s.y + sea + Math.sin(time * 2 + i) * 0.14, s.z));
      if (this.magnet && d < 12) s.addScaledVector(pull.subVectors(player, v).normalize(), Math.min(d, (16 - d) * 1.1 * dt));
      if (d < 1.9) { j.shards.add(i); for (const f of this.onShard) f(i, v); }
      // Nothing is drawn beyond where it could be seen.
      const k = d > 95 ? 0 : 1;
      this.gems.setMatrixAt(i, m4.compose(v, q.setFromAxisAngle(UP, time * 1.7 + i), scale.setScalar(k))); this.glow.setMatrixAt(i, m4.makeScale(k, k, k).setPosition(v));
    });
    this.gems.instanceMatrix.needsUpdate = this.glow.instanceMatrix.needsUpdate = true;

    for (const b of this.boxes) {
      const open = j.chests.has(b.chest.id), sealed = j.sealed(b.chest);
      b.open = lerp(b.open, open ? 1 : 0, damp(5, dt)); b.seal = lerp(b.seal, sealed ? 1 : 0, damp(4, dt));
      b.lid.rotation.x = -b.open * 1.9; b.shell.visible = b.seal > 0.02;
      // What is buried goes down with the ground that is dug from under it.
      if (b.chest.seal === 'stone') { const y = Math.min(b.rest, terrainHeight(b.at.x, b.at.z)); if (Math.abs(y - b.at.y) > 0.005) { b.at.y = b.group.position.y = y; b.collider.setTranslation({ x: b.at.x, y: y + 0.45, z: b.at.z }); } }
      if (sealed && (b.chest.seal === 'sea' || b.chest.seal === 'stone') && player.distanceTo(b.at) < 60 && Math.random() < dt * 9) { const sea = b.chest.seal === 'sea'; this.particles.emit({ at: v.set(b.at.x, sea ? this.waves.sample(b.at.x, b.at.z).y + 0.1 : b.rest + BURIED + 0.1, b.at.z), count: 1, spread: 1, velocity: rise, scatter: 0.3, life: 1.6, size: sea ? 0.2 : 0.15, look: 'spark', color: sea ? [0.5, 1, 0.94] : [1, 0.84, 0.45], alpha: 1, glow: 1 }); }
      const u = b.shell.material.uniforms; u.uPower!.value = b.seal; u.uTime!.value = time; b.shell.scale.setScalar(1 + (1 - b.seal) * 0.8);
      if (sealed && b.chest.seal === 'surge' && player.distanceTo(b.at) < 70) for (this.embers += dt * 60; this.embers > 1; this.embers--) {
        const a = Math.random() * 6.28, r = 1.2 + Math.random() * 0.7;
        this.particles.emit({ at: v.set(b.at.x + Math.cos(a) * r, b.at.y + 0.2, b.at.z + Math.sin(a) * r), count: 1, velocity: rise, scatter: 0.4, life: 0.8, size: 0.95, grow: -0.2, look: 'flame', color: [1, 0.55, 0.2], alpha: 0.95, glow: 0.8 });
      }
      if (!open && !sealed && player.distanceTo(b.at) < 40 && Math.random() < dt * 5) this.particles.emit({ at: v.set(b.at.x, b.at.y + 0.7, b.at.z), count: 1, spread: 0.6, velocity: rise, scatter: 0.3, life: 1.3, size: 0.13, look: 'spark', color: [1, 0.9, 0.5], alpha: 1, glow: 1 });
    }

    this.motes.forEach((m, i) => {
      if (!m.on) { this.lights.setMatrixAt(i, hidden); return; }
      m.age += dt; m.v.y -= 15 * dt;
      const d = m.p.distanceTo(player);
      if (m.age > 0.7 && d < 9) m.v.lerp(v.subVectors(player, m.p).setLength(13), damp(7, dt));
      m.p.addScaledVector(m.v, dt);
      const floor = Math.max(terrainHeight(m.p.x, m.p.z), this.waves.sample(m.p.x, m.p.z).y) + 0.5;
      if (m.p.y < floor) { m.p.y = floor; m.v.set(m.v.x * 0.7, Math.abs(m.v.y) * 0.45, m.v.z * 0.7); }
      if (m.age > 0.5 && d < 1.2) { m.on = false; for (const f of this.onMote) f(m.kind, m.p); } else if (m.age > 22) m.on = false;
      if (Math.random() < 0.4) this.particles.emit({ at: m.p, count: 1, scatter: 0.3, life: 0.6, size: 0.4, color: m.kind === 'heal' ? [0.4, 1, 0.55] : [0.5, 0.95, 1], alpha: 0.6, glow: 0.8 });
      this.lights.setMatrixAt(i, m4.identity().setPosition(m.p)); this.lights.setColorAt(i, m.kind === 'heal' ? HEAL : SPARK);
    });
    this.lights.visible = this.motes.some((m) => m.on);
    this.lights.instanceMatrix.needsUpdate = true; if (this.lights.instanceColor) this.lights.instanceColor.needsUpdate = true;
  }
}
const hidden = new Matrix4().makeScale(0, 0, 0), m4 = new Matrix4(), q = new Quaternion(), scale = new Vector3(), v = new Vector3(), pull = new Vector3(), UP = new Vector3(0, 1, 0), rise = new Vector3(0, 1.9, 0), HEAL = new Color(0.45, 1, 0.6), SPARK = new Color(0.55, 0.95, 1);
