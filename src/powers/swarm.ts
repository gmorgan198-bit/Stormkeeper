import { Color, DynamicDrawUsage, IcosahedronGeometry, InstancedMesh, Matrix4, MeshLambertMaterial, Quaternion, Scene, Vector3 } from 'three';
import { clamp, damp, smoothstep } from '../core/math';
import { PIECES, girth, weight, type Matter } from './matter';

const STUCK = 2.4;
type Mode = 'off' | 'circling' | 'waiting' | 'flying' | 'back' | 'stuck';
export interface Piece { mode: Mode; p: Vector3; v: Vector3; way: Vector3; lane: number; phase: number; size: number; age: number; wait: number; aim: Vector3; matter: Matter; part: number; power: number; id: number; speed: number; lead: number }

/** What was whole, in pieces: they circle the hand, stream away, and come back when called. One draw for all of them. */
export class Swarm {
  readonly pieces: Piece[] = Array.from({ length: PIECES }, (_, i) => ({ mode: 'off', p: new Vector3(), v: new Vector3(), way: new Vector3(0, 0, 1), lane: i % 4, phase: 0, size: 1, age: 0, wait: 0, aim: new Vector3(), matter: null!, part: 1, power: 0.5, id: 0, speed: 30, lead: 0 }));
  private mesh: InstancedMesh;
  constructor(scene: Scene) {
    const chip = new IcosahedronGeometry(1, 0); chip.scale(0.36, 0.36, 1);
    const mat = new MeshLambertMaterial({ flatShading: true });
    // Colours brighter than white glow by themselves.
    mat.onBeforeCompile = (s) => { s.fragmentShader = s.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\nfloat own = step(1.0, max(vColor.r, max(vColor.g, vColor.b))); diffuseColor.rgb *= 1.0 - 0.8 * own;').replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vColor.rgb * mix(0.1, 0.62, own);'); };
    this.mesh = new InstancedMesh(chip, mat, PIECES); this.mesh.instanceMatrix.setUsage(DynamicDrawUsage); this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.castShadow = true;
    for (let i = 0; i < PIECES; i++) { this.mesh.setMatrixAt(i, none); this.mesh.setColorAt(i, WHITE); }
    scene.add(this.mesh);
  }
  count(...modes: Mode[]) { let n = 0; for (const s of this.pieces) if (modes.includes(s.mode)) n++; return n; }
  reset() { for (const s of this.pieces) s.mode = 'off'; }
  /** Lets go of whatever still circles. */
  drop() { for (const s of this.pieces) if (s.mode === 'circling' || s.mode === 'back') s.mode = 'off'; }

  /** Breaks m into pieces round a point, or brings the circling ones into line with what they have become. */
  gather(m: Matter, at: Vector3) {
    const have = this.pieces.filter((s) => s.mode === 'circling' || s.mode === 'back');
    while (have.length > m.split) have.pop()!.mode = 'off';
    for (const s of [...this.pieces].sort((a, b) => Number(b.mode === 'off') - Number(a.mode === 'off') || b.age - a.age)) {
      if (have.length >= m.split) break;
      if (have.includes(s)) continue;
      s.mode = 'circling'; s.age = 0; s.p.copy(at).add(v.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(girth(m))); s.v.subVectors(s.p, at).multiplyScalar(14);
      have.push(s);
    }
    have.forEach((s, i) => { s.matter = m; s.part = 1 / m.split; s.lane = i % 4; s.phase = (Math.floor(i / 4) / Math.ceil(m.split / 4)) * Math.PI * 2 + s.lane * 0.4; s.size = (0.2 + 0.13 * m.size) * (0.75 + 0.5 * ((i * 0.618) % 1)); this.paint(s); });
  }
  private paint(s: Piece) {
    const m = s.matter, i = this.pieces.indexOf(s), k = 0.8 + 0.4 * ((i * 0.618) % 1);
    color.copy(m.base === 'fire' ? (m.rime ? COLD : FIRE) : m.base === 'spark' ? SPARK : m.base === 'wind' ? WIND : m.heat === 2 ? MAGMA : m.heat ? (m.base === 'water' ? SCALD : LIT) : m.glass ? GLASS : m.base === 'ice' ? ICE : m.base === 'water' ? WATER : ROCK).multiplyScalar(k);
    if (m.rime && m.base === 'rock') color.lerp(RIME, 0.6);
    if (m.charge && m.base !== 'spark') color.add(LIVE);
    if (m.light) color.add(DRIFT);
    this.mesh.setColorAt(i, color); this.mesh.instanceColor!.needsUpdate = true;
  }

  /** Sends the circling ones off, one after another, each towards its own spot. */
  loose(aim: (i: number, n: number) => Vector3, speed: number, power: number, id: number, over: number, lead = 0) {
    const go = this.pieces.filter((s) => s.mode === 'circling' || s.mode === 'back');
    go.forEach((s, i) => { s.mode = 'waiting'; s.wait = (i / go.length) * over; s.aim.copy(aim(i, go.length)); s.power = power; s.id = id + i / 1000; s.age = 0; s.v.setScalar(0); s.lead = lead; s.speed = speed * (0.92 + Math.random() * 0.16); });
  }
  recall() { for (const s of this.pieces) if (s.mode === 'flying' || s.mode === 'waiting') { s.mode = 'back'; s.age = 0; } }

  /**
   * spin: how fast they circle. steer: moves one that is flying, and returns true once it has hit something.
   * home: one came back to the hand.
   */
  update(dt: number, hand: Vector3, spread: number, spin: number, steer: (s: Piece, dt: number) => boolean, home: (s: Piece) => void) {
    let any = false;
    this.pieces.forEach((s, i) => {
      if (s.mode === 'off') { if (this.mesh.visible) this.mesh.setMatrixAt(i, none); return; }
      any = true; s.age += dt;
      let size = s.size;
      if (s.mode === 'circling' || s.mode === 'waiting' || s.mode === 'back') {
        s.phase += dt * (1.5 + spin * 8) * (s.lane % 2 ? -1 : 1);
        // Four tilted rings, like the lanes of a small planet.
        const r = spread * (1 + s.lane * 0.13), tilt = 0.5 + s.lane * 0.72, c = Math.cos(s.phase) * r, d = Math.sin(s.phase) * r;
        to.set(c, d * Math.sin(tilt), d * Math.cos(tilt)).applyAxisAngle(UP, s.lane * 1.1).add(hand);
        if (s.mode === 'back') { const far = v.subVectors(to, s.p).length(); s.v.lerp(v.multiplyScalar(34 / Math.max(far, 0.5)), damp(7, dt)); s.p.addScaledVector(s.v, dt); if (far < 1.3) { s.mode = 'circling'; home(s); } }
        else { s.v.addScaledVector(v.subVectors(to, s.p), 130 * dt).multiplyScalar(Math.exp(-15 * dt)); s.p.addScaledVector(s.v, dt); s.p.lerp(to, damp(5, dt)); }
        if (s.mode === 'circling') s.way.lerp(v.subVectors(s.p, hand).cross(UP).multiplyScalar(s.lane % 2 ? 1 : -1), damp(8, dt)); else if (s.mode === 'back') s.way.copy(s.v);
        if (s.mode === 'waiting' && (s.wait -= dt) <= 0) { const t = s.p.distanceTo(s.aim) / s.speed; s.mode = 'flying'; s.age = 0; s.v.subVectors(s.aim, s.p).divideScalar(Math.max(t, 0.05)); s.v.applyAxisAngle(UP, s.lead).y += weight(s.matter) * t * 0.5; s.way.copy(s.v); }
      } else if (s.mode === 'flying') {
        s.v.y -= weight(s.matter) * dt;
        if (steer(s, dt)) { const solid = ['rock', 'ice'].includes(s.matter.base); s.mode = solid ? 'stuck' : 'off'; s.age = 0; if (!solid) return; } else s.p.addScaledVector(s.v, dt);
        s.way.copy(s.v); if (s.age > 4) s.mode = 'off';
      } else { size *= 1 - smoothstep(STUCK - 0.7, STUCK, s.age); if (s.age > STUCK) { s.mode = 'off'; return; } }
      if (s.mode === 'waiting') v.subVectors(s.aim, s.p); else v.copy(s.way);
      if (v.lengthSq() < 1e-6) v.set(0, 0, 1);
      const thin = s.matter.base === 'ice' || s.matter.glass ? 0.72 : 1, long = clamp(1 + s.v.length() * 0.012, 1, 1.5) * (thin < 1 ? 1.5 : 1);
      this.mesh.setMatrixAt(i, m4.compose(s.p, q.setFromUnitVectors(AHEAD, v.normalize()).multiply(q2.setFromAxisAngle(AHEAD, s.phase * 3)), sz.set(size * thin, size * thin, size * long)));
    });
    this.mesh.visible = any;
    if (any) this.mesh.instanceMatrix.needsUpdate = true;
  }
}
const ROCK = new Color(0.34, 0.31, 0.27), GLASS = new Color(0.05, 0.055, 0.1), LIT = new Color(1.5, 0.34, 0.03), MAGMA = new Color(2.6, 0.85, 0.1), ICE = new Color(0.42, 0.68, 0.8), RIME = new Color(0.55, 0.72, 0.8), WATER = new Color(0.12, 0.62, 0.78), SCALD = new Color(0.78, 0.6, 0.52), FIRE = new Color(3.2, 1.3, 0.25), COLD = new Color(0.4, 1.6, 3.2), SPARK = new Color(2.6, 2.4, 1.5), WIND = new Color(0.9, 1.25, 1.05), LIVE = new Color(0.35, 0.4, 0.9), DRIFT = new Color(0.2, 0.06, 0.4), WHITE = new Color(1, 1, 1);
const color = new Color(), none = new Matrix4().makeScale(0, 0, 0), m4 = new Matrix4(), q = new Quaternion(), q2 = new Quaternion(), sz = new Vector3(), v = new Vector3(), to = new Vector3(), UP = new Vector3(0, 1, 0), AHEAD = new Vector3(0, 0, 1);
