import { Euler, Quaternion, Scene, Vector3, type Bone } from 'three';
import type { PowerId } from '../core/input';
import { angleDelta, clamp, damp, lerp, smoothstep } from '../core/math';
import { FOOT, type Motion } from '../player';
import { terrainHeight } from '../world/layout';
import { env } from '../world/sky';
import { BONES, HIP_HEIGHT, SHIN, THIGH, buildCreature, type BoneName } from './model';
import { Scarf } from './scarf';
import { Spring, springLag } from './spring';

type Pose = Record<BoneName, [number, number, number]>;
const freshPose = () => Object.fromEntries(BONES.map((b) => [b, [0, 0, 0]])) as unknown as Pose;
const ARMS: [BoneName, BoneName, BoneName, number][] = [['armL', 'foreL', 'handL', 1], ['armR', 'foreR', 'handR', -1]];
const LEGS: [BoneName, BoneName, BoneName, number][] = [['legL', 'shinL', 'footL', 1], ['legR', 'shinR', 'footR', -1]];
const LEG_BONES = new Set<BoneName>(LEGS.flatMap(([a, b, c]) => [a, b, c]));
const TAILS = BONES.filter((b) => b.startsWith('tail'));
/** How eagerly each bone follows the pose. Lighter, outer parts trail the ones that carry them. */
const FOLLOW = (b: BoneName): [rate: number, damping: number] => {
  if (b.startsWith('tail')) return [17 - Number(b[4]) * 1.3, 0.42];
  return ({ hips: [26, 0.8], spine: [22, 0.75], chest: [20, 0.7], neck: [20, 0.7], head: [16, 0.62] } as Record<string, [number, number]>)[b] ?? (b.startsWith('arm') ? [20, 0.62] : b.startsWith('fore') ? [18, 0.58] : [15, 0.5]);
};
const ARM = FOLLOW('armL');

/** Poses for the big powers, then the quick ones; seconds each takes. */
const CAST_TIME: Record<PowerId, number> = { surge: 1.9, gale: 1.4, frost: 1.9, bolt: 2.3 }, QUICK_TIME: Record<PowerId, number> = { surge: 0.62, gale: 0.6, frost: 0.66, bolt: 0.6 };
const FIDGETS = ['look', 'stretch', 'shake', 'bounce'] as const;

export interface CreatureInput {
  position: Vector3; facing: number; velocity: Vector3; motion: Motion; ground: number;
  /** Surface slope to lean with while on water. */
  slopeX: number; slopeZ: number;
  /** The element being held, and how far up or down it points. */
  stream: PowerId | null; pitch: number;
  /** Something that holds its attention. */
  watch: Vector3 | null;
}
interface Foot { x: number; y: number; z: number; pitch: number }

/**
 * The Stormkeeper. Each frame works out where the body wants to be; springs carry it there, so weight, overshoot and
 * follow-through come from the movement itself. On the ground the legs are solved backwards from planted feet.
 */
export class Creature {
  private model = buildCreature();
  private scarf: Scarf;
  private byName = new Map<BoneName, Bone>();
  private pose = freshPose();
  private from = freshPose();
  private shown = freshPose();
  private springs = Object.fromEntries(BONES.map((b) => [b, [0, 1, 2].map(() => new Spring(...FOLLOW(b)))])) as Record<BoneName, Spring[]>;
  private feet: [Foot, Foot] = [{ x: 0, y: 0, z: 0, pitch: 0 }, { x: 0, y: 0, z: 0, pitch: 0 }];
  private blend = 1;
  private motion: Motion = 'ground';
  private phase = 0;
  private time = 0;
  private yaw = 0;
  private yawRate = 0;
  private last = new Vector3();
  private push = new Vector3();
  /** Crouch from landing, in metres; negative stretches. Loose enough to bounce twice. */
  private bounce = new Spring(13.5, 0.34);
  private roll = new Spring(11, 0.5);
  private pitch = new Spring(10, 0.55);
  private hipY = new Spring(34, 0.9);
  private hipX = new Spring(14, 0.9);
  private cast: { id: PowerId; quick: boolean; age: number } | null = null;
  private held = 0;
  private heldId: PowerId = 'surge';
  private flip = 1;
  private idleFor = 0;
  private fidget: { kind: (typeof FIDGETS)[number]; age: number } | null = null;
  private tilt = new Quaternion();
  private hurtTime = 0;
  /** Plays the victory pose while true. */
  cheer = false;

  constructor(scene: Scene) {
    scene.add(this.model.mesh, this.model.outline);
    for (const b of this.model.bones) this.byName.set(b.name as BoneName, b);
    this.scarf = new Scarf(scene);
  }

  setOutline(on: boolean) { this.model.outline.visible = on; }
  play(id: PowerId, quick = false) { this.cast = { id, quick, age: 0 }; }
  land(speed: number) {
    this.bounce.kick(Math.min(speed, 19) * 0.44);
    // The upper body keeps falling for a moment after the feet have stopped.
    this.springs.chest[0]!.kick(speed * 0.35); this.springs.head[0]!.kick(speed * 0.5);
    for (const [arm, , , s] of ARMS) this.springs[arm][2]!.kick(s * speed * 0.32);
  }
  /** count: 1 from the ground, more in the air. */
  jump(count: number) { this.bounce.kick(-2.4); if (count > 1) this.flip = 0; }
  hurt() { this.hurtTime = 0.4; this.springs.chest[0]!.kick(-9); this.springs.head[0]!.kick(-12); this.bounce.kick(1.6); }
  /** How low the landing has pushed it, for the camera. */
  get dip() { return this.bounce.value; }
  /** World position of the core, for effects. */
  get chest() { return this.byName.get('chest')!.getWorldPosition(v); }
  /** World position of the casting hand. */
  get hand() { return this.byName.get('foreR')!.localToWorld(palm.set(0, -0.36, 0)); }

  update(dt: number, o: CreatureInput) {
    if (dt <= 0) return;
    this.time += dt;
    const speed = Math.hypot(o.velocity.x, o.velocity.z), t = this.time;
    if (o.motion !== this.motion) {
      for (const b of BONES) this.from[b] = [...this.shown[b]];
      this.blend = 0; this.motion = o.motion;
    }
    this.blend = Math.min(1, this.blend + dt / 0.16);

    const dYaw = angleDelta(this.yaw, o.facing) * damp(15, dt);
    this.yaw += dYaw;
    this.yawRate = lerp(this.yawRate, clamp(dYaw / dt, -9, 9), damp(10, dt));
    // Acceleration seen from the body: x to its left, z ahead.
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw), k = damp(14, dt), ax = clamp((o.velocity.x - this.last.x) / dt, -90, 90), az = clamp((o.velocity.z - this.last.z) / dt, -90, 90);
    this.last.copy(o.velocity);
    this.push.x = lerp(this.push.x, ax * c - az * s, k); this.push.z = lerp(this.push.z, ax * s + az * c, k);

    const p = this.pose, ground = o.motion === 'ground';
    for (const b of BONES) p[b][0] = p[b][1] = p[b][2] = 0;
    let hipY = HIP_HEIGHT, hipX = 0;
    if (ground) [hipY, hipX] = this.stand(t, dt, speed, o);
    else if (o.motion === 'skim') this.skate(speed, dt);
    else if (o.motion === 'swim') this.swim(t, speed);
    else if (o.motion === 'glide') this.glide(t);
    else this.air(o.velocity.y, t);
    this.tail(t, speed, o);
    this.watch(o);
    this.stream(dt, o, t);
    this.casting(dt);

    for (const b of BONES) if (!LEG_BONES.has(b)) for (let i = 0; i < 3; i++) this.shown[b][i] = this.springs[b][i]!.update(dt, p[b][i]!);
    const hips = this.byName.get('hips')!, sag = this.bounce.update(dt), crouch = clamp(sag, 0, 0.5);
    hips.position.x = this.hipX.update(dt, hipX);
    if (ground) {
      hips.position.y = this.hipY.update(dt, hipY) - crouch;
      this.plant(hips.position);
    } else {
      // Folded legs bring the hips down with them while skating; in the air the body hangs free.
      if (o.motion === 'skim') {
        const reach = (thigh: number, shin: number) => THIGH * Math.cos(thigh) + SHIN * Math.cos(thigh + shin), lean = this.shown.hips[0];
        hipY = HIP_HEIGHT - (THIGH + SHIN - Math.max(reach(p.legL[0] + lean, p.shinL[0]), reach(p.legR[0] + lean, p.shinR[0])));
      }
      hips.position.y = this.hipY.update(dt, hipY) - crouch * 0.6;
    }
    const e = smoothstep(0, 1, this.blend);
    for (const b of LEG_BONES) for (let i = 0; i < 3; i++) this.shown[b][i] = lerp(this.from[b][i]!, p[b][i]!, e);
    for (const b of BONES) this.byName.get(b)!.rotation.set(...this.shown[b]);

    // Lean into turns and into changes of pace; on water, follow the surface.
    const footing = ground ? 1 : o.motion === 'skim' ? 1.15 : o.motion === 'glide' ? 1.5 : o.motion === 'swim' ? 0.3 : 0.5;
    const roll = this.roll.update(dt, -clamp(this.push.x * 0.0105, -0.56, 0.56) * footing), pitch = this.pitch.update(dt, clamp(this.push.z * 0.0062, -0.3, 0.24) * Math.min(1, footing));
    const water = o.motion === 'skim' ? 0.6 : o.motion === 'swim' ? 0.35 : 0;
    n.set(o.slopeX * water, 1, o.slopeZ * water).normalize();
    this.tilt.slerp(q1.setFromUnitVectors(UP, n), damp(9, dt));
    this.flip = Math.min(1, this.flip + dt / 0.56);
    const root = this.model.mesh, spin = smoothstep(0, 1, this.flip) * Math.PI * 2;
    root.quaternion.copy(this.tilt).multiply(q1.setFromEuler(eu.set(pitch, this.yaw, roll)));
    root.position.set(o.position.x, o.position.y - FOOT, o.position.z);
    if (this.flip < 1) {
      // A somersault turns about the middle of the body, not the feet.
      root.position.add(v.set(0, 0.95, 0).applyQuaternion(root.quaternion));
      root.quaternion.multiply(q1.setFromAxisAngle(SIDE, spin));
      root.position.sub(v.set(0, 0.95, 0).applyQuaternion(root.quaternion));
    }
    // Squash and stretch keep the volume the same.
    const long = clamp(1 - sag * 0.42 + (ground ? 0 : clamp(Math.abs(o.velocity.y) - 3, 0, 14) * 0.0035), 0.84, 1.12), wide = 1 / Math.sqrt(long);
    root.scale.set(wide, long, wide);
    root.updateMatrixWorld(true);
    this.model.outline.position.copy(root.position); this.model.outline.quaternion.copy(root.quaternion); this.model.outline.scale.copy(root.scale); this.model.outline.updateMatrixWorld(true);

    this.hurtTime = Math.max(0, this.hurtTime - dt);
    const casting = this.cast ? 1.6 : this.held * 1.2;
    this.model.uGlow.value = lerp(this.model.uGlow.value, 0.85 + 0.12 * Math.sin(t * 2.2) + env.uStorm.value * 0.4 + casting + (this.hurtTime > 0 ? 2 * Math.abs(Math.sin(t * 40)) : 0), damp(12, dt));

    back.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    this.byName.get('neck')!.getWorldPosition(anchor).addScaledVector(back, 0.11);
    this.byName.get('spine')!.getWorldPosition(core);
    this.scarf.update(dt, t, anchor, back, core, o.ground);
  }

  // Rotation signs: +x folds a hanging limb backwards and tips an upright one forwards. The left side is at +x.

  /** Standing, walking and running are one movement at different strengths. Returns the hips' height and sway. */
  private stand(t: number, dt: number, speed: number, o: CreatureInput): [number, number] {
    const p = this.pose, go = smoothstep(0.25, 2.4, speed), k = smoothstep(3, 12.5, speed), b = Math.sin(t * 1.9);
    // Still: breathing, with the weight drifting from leg to leg.
    const shift = Math.sin(t * 0.55) + 0.3 * Math.sin(t * 1.27), still = 1 - go;
    p.spine[0] = (0.05 + b * 0.018) * still; p.chest[0] = (0.01 - b * 0.035) * still;
    p.hips[2] = shift * 0.045 * still; p.spine[2] = -shift * 0.05 * still; p.hips[1] = (0.14 + shift * 0.04) * still; p.chest[1] = -0.14 * still;
    p.head[0] = (-0.05 + b * 0.02) * still; p.head[2] = shift * 0.03 * still;
    for (const [arm, fore, hand, s] of ARMS) { p[arm][0] = (0.1 + b * 0.03) * still; p[arm][2] = s * (0.2 + b * 0.025) * still; p[fore][0] = (-0.42 - b * 0.03) * still; p[hand][0] = -0.12 * still; }
    let hipY = 0.962 - b * 0.006, hipX = shift * 0.035 * still;
    const lie = o.position.y - FOOT, lay = (x: number, z: number) => { const c = Math.cos(this.yaw), s = Math.sin(this.yaw); return clamp(terrainHeight(o.position.x + x * c + z * s, o.position.z - x * s + z * c) - lie, -0.3, 0.3) * still; };
    const rest: [Foot, Foot] = [{ x: 0.185, y: 0, z: 0.05, pitch: 0 }, { x: -0.175, y: 0, z: -0.07, pitch: 0 }];
    if (still > 0.05 && Math.abs(terrainHeight(o.position.x, o.position.z) - lie) < 0.4) { for (const f of rest) f.y = lay(f.x, f.z); hipY += Math.min(rest[0].y, rest[1].y, 0); }
    if (this.cheer && still > 0.9) this.victory(t);
    else this.fidgets(dt, still > 0.95 && !this.cast && this.held < 0.05 && !o.watch, rest);

    // Moving: each foot is set down ahead, stays where it is while the body passes over, then swings through.
    const duty = lerp(0.62, 0.3, k), cycle = lerp(1.5, 4.9, smoothstep(1.5, 13, speed)), half = (cycle * duty) / 2, beat = (speed / cycle) * Math.PI * 2;
    this.phase = (this.phase + (speed / cycle) * dt) % 1;
    const way = speed > 0.3 ? angleDelta(this.yaw, Math.atan2(o.velocity.x, o.velocity.z)) : 0, wx = Math.sin(way), wz = Math.cos(way);
    LEGS.forEach(([, , , side], i) => {
      const ph = (this.phase + (i ? 0.5 : 0)) % 1, f = this.feet[i as 0 | 1], r = rest[i as 0 | 1];
      let along: number, up: number, tip: number;
      if (ph < duty) {
        const s = ph / duty, off = smoothstep(0.5, 1, s);
        along = half * (1 - 2 * s); up = off * lerp(0.07, 0.13, k); tip = lerp(-0.28, 0, smoothstep(0, 0.25, s)) + off * lerp(0.5, 0.75, k);
      } else {
        const s = (ph - duty) / (1 - duty), high = Math.sin(Math.PI * s ** 0.72);
        along = -half * Math.cos(Math.PI * s) - high * 0.1 * k + Math.sin(Math.PI * s * s) * 0.14 * k;
        up = lerp(0.1, 0, s) * lerp(0.7, 1.3, k) + high * lerp(0.13, 0.46, k); tip = lerp(lerp(0.5, 0.75, k), -0.28, smoothstep(0.15, 0.9, s)) + high * 0.5 * k;
      }
      const narrow = lerp(0.13, 0.085, k) * side;
      f.x = lerp(r.x, narrow + wx * along, go); f.y = lerp(r.y, up, go); f.z = lerp(r.z, wz * along + 0.05 * k, go); f.pitch = lerp(r.pitch, tip, go);
    });
    // Springs answer late, so swings that ride on them start early.
    const swing = (lag: number) => Math.cos((this.phase + (0.5 - duty) * 0.5) * Math.PI * 2 + lag) * go, arms = swing(springLag(beat, ...ARM)), body = swing(springLag(beat, 22, 0.75)), face = wz;
    p.hips[0] += (0.05 + 0.2 * k) * go; p.spine[0] += (0.03 + 0.13 * k) * go; p.chest[0] += (0.02 + 0.1 * k) * go;
    p.neck[0] -= 0.12 * k; p.head[0] -= (0.04 + 0.27 * k) * go;
    p.hips[1] += clamp(way, -0.7, 0.7) * go * 0.7 - body * face * lerp(0.13, 0.22, k); p.chest[1] += body * face * lerp(0.2, 0.36, k) - clamp(way, -0.7, 0.7) * go * 0.45; p.head[1] -= body * face * 0.14 + clamp(way, -0.7, 0.7) * go * 0.25;
    p.hips[2] += Math.sin(this.phase * Math.PI * 2) * 0.06 * go; p.spine[2] -= Math.sin(this.phase * Math.PI * 2) * 0.05 * go;
    for (const [arm, fore, hand, s] of ARMS) {
      const a = arms * s * face;
      p[arm][0] += (lerp(0.06, 0.42, k) + a * lerp(0.5, 0.95, k)) * (go > 0 ? 1 : 0) * go; p[arm][2] += s * lerp(0.13, 0.26, k) * go; p[arm][1] -= s * 0.12 * go;
      p[fore][0] += (lerp(-0.45, -1.05, k) + a * 0.3) * go; p[hand][0] += 0.2 * k;
    }
    // Lowest in the middle of each step when running, highest when walking.
    hipY = lerp(hipY, lerp(0.95, 0.9, k) - lerp(-0.014, 0.055, k) * Math.cos((this.phase - duty / 2) * Math.PI * 4 + springLag(beat * 2, 34, 0.9)), go);
    return [hipY, hipX];
  }

  /** Bends thighs and shins so that each foot meets its mark. */
  private plant(hips: Vector3) {
    const h = this.shown.hips;
    q1.setFromEuler(eu2.set(h[0], h[1], h[2])); q2.copy(q1).invert();
    LEGS.forEach(([leg, shin, foot, side], i) => {
      const f = this.feet[i as 0 | 1];
      v.set(side * 0.115, -0.03, 0).applyQuaternion(q1).add(hips);
      v2.set(f.x, f.y + 0.14, f.z).sub(v).applyQuaternion(q2);
      const d = clamp(v2.length(), 0.3, THIGH + SHIN - 0.004), a = Math.atan2(-v2.z, -v2.y), bend = Math.acos(clamp((THIGH * THIGH + d * d - SHIN * SHIN) / (2 * THIGH * d), -1, 1)), knee = Math.PI - Math.acos(clamp((THIGH * THIGH + SHIN * SHIN - d * d) / (2 * THIGH * SHIN), -1, 1));
      const p = this.pose;
      p[leg][0] = a - bend; p[leg][1] = side * 0.1 - h[1] * 0.5; p[leg][2] = Math.asin(clamp(v2.x / d, -0.7, 0.7)); p[shin][0] = knee; p[foot][0] = clamp(f.pitch - (a - bend + knee + h[0]), -1, 1.1);
    });
  }

  /** Small things it does when nothing is happening. */
  private fidgets(dt: number, idle: boolean, feet: [Foot, Foot]) {
    if (!idle) { this.idleFor = 0; this.fidget = null; return; }
    this.idleFor += dt;
    if (!this.fidget && this.idleFor > 4.5) { this.fidget = { kind: FIDGETS[Math.floor(Math.random() * FIDGETS.length)]!, age: 0 }; this.idleFor = Math.random() * 2; }
    const f = this.fidget, p = this.pose;
    if (!f) return;
    const a = (f.age += dt) / 2.4, w = smoothstep(0, 0.18, a) * (1 - smoothstep(0.78, 1, a));
    if (a >= 1) { this.fidget = null; return; }
    if (f.kind === 'look') { const g = (smoothstep(0.1, 0.25, a) - 2 * smoothstep(0.42, 0.58, a) + smoothstep(0.8, 0.95, a)); p.head[1] += g * 0.85; p.chest[1] += g * 0.25; p.head[0] -= 0.12 * w; }
    else if (f.kind === 'stretch') { p.spine[0] -= 0.2 * w; p.chest[0] -= 0.26 * w; p.head[0] -= 0.3 * w; for (const [arm, fore, , s] of ARMS) { p[arm][0] += -2.5 * w; p[arm][2] += s * 0.35 * w; p[fore][0] += -0.5 * w; } for (const x of feet) x.pitch += 0.28 * w; }
    else if (f.kind === 'shake') { const j = Math.sin(a * 62) * w; p.head[2] += j * 0.28; p.chest[1] += j * 0.22; p.hips[1] -= j * 0.12; p.head[0] += 0.22 * w; }
    else if (f.age - dt < 0.3 && f.age >= 0.3 || f.age - dt < 0.85 && f.age >= 0.85) this.bounce.kick(1.7);
  }

  private skate(speed: number, dt: number) {
    const p = this.pose, rate = lerp(3.2, 5.4, smoothstep(7, 17, speed));
    this.phase = (this.phase + (dt * rate) / (Math.PI * 2)) % 1;
    const f = this.phase * Math.PI * 2, w = Math.sin(f), a = Math.max(0, w), b = Math.max(0, -w), u = Math.sin(f + springLag(rate, 22, 0.75)), arms = Math.sin(f + springLag(rate, ...ARM));
    p.hips[0] = 0.24; p.hips[2] = u * 0.12; p.hips[1] = u * 0.16; p.spine[0] = 0.24; p.chest[0] = 0.18; p.chest[1] = -u * 0.28; p.chest[2] = -u * 0.08; p.neck[0] = -0.2; p.head[0] = -0.32; p.head[1] = u * 0.12;
    p.legL[0] = -0.95 + b * 1.0; p.shinL[0] = 1.05 - b * 0.45; p.legL[2] = 0.12 + b * 0.32; p.footL[0] = -0.3 + b * 0.5;
    p.legR[0] = -0.95 + a * 1.0; p.shinR[0] = 1.05 - a * 0.45; p.legR[2] = -0.12 - a * 0.32; p.footR[0] = -0.3 + a * 0.5;
    for (const [arm, fore, , s] of ARMS) { p[arm][0] = 0.55 + arms * s * 0.6; p[arm][2] = s * 0.5; p[fore][0] = -0.45 + arms * s * 0.2; }
  }

  private swim(t: number, speed: number) {
    const p = this.pose, k = smoothstep(1, 5, speed), f = t * 5;
    p.hips[0] = 0.12 + k * 0.7; p.spine[0] = 0.1; p.neck[0] = -0.15 * k; p.head[0] = -0.1 - k * 0.45; p.chest[1] = Math.sin(t * 3.2) * 0.2 * k; p.hips[2] = Math.sin(t * 1.3) * 0.05;
    LEGS.forEach(([leg, shin, foot], i) => { const off = i * Math.PI; p[leg][0] = -0.25 + Math.sin(f + off) * 0.4; p[shin][0] = 0.5 + Math.cos(f + off) * 0.3; p[foot][0] = 0.6; });
    for (const [arm, fore, , s] of ARMS) {
      const c = t * 3.2 + (s > 0 ? 0 : Math.PI);
      p[arm][0] = lerp(-0.7, -1.6 + Math.sin(c) * 0.9, k); p[arm][2] = s * lerp(0.75 + Math.sin(t * 2.6) * 0.25, 0.35 + Math.cos(c) * 0.25, k); p[fore][0] = -0.35;
    }
  }

  private glide(t: number) {
    const p = this.pose, w = Math.sin(t * 6) * 0.05, bank = clamp(this.push.x * 0.012, -0.35, 0.35);
    p.hips[0] = 0.55; p.spine[0] = 0.12; p.neck[0] = -0.2; p.head[0] = -0.4; p.spine[2] = Math.sin(t * 1.4) * 0.05;
    for (const [arm, fore, hand, s] of ARMS) { p[arm][2] = s * (1.35 + w + Math.sin(t * 1.9 + s) * 0.08) + bank; p[arm][0] = 0.3; p[fore][0] = -0.15; p[fore][2] = s * 0.12; p[hand][2] = s * (0.15 + w * 2); }
    p.legL[0] = 0.12 + w + Math.sin(t * 2.3) * 0.08; p.shinL[0] = 0.4; p.footL[0] = 0.7; p.legR[0] = 0.3 - w - Math.sin(t * 2.3) * 0.08; p.shinR[0] = 0.55; p.footR[0] = 0.7;
  }

  /** Up with one knee leading, a loose tuck over the top, then legs reaching for the ground. */
  private air(vy: number, t: number) {
    const p = this.pose, up = smoothstep(1, 7, vy), down = smoothstep(-2, -9, vy), top = (1 - up) * (1 - down), kick = Math.sin(t * 6.5) * 0.16 * (1 - up), tuck = this.flip < 1 ? Math.sin(Math.PI * this.flip) : 0;
    const mix = (a: number, b: number, c: number) => a * up + b * top + c * down;
    p.hips[0] = mix(0.16, 0.1, 0.06) + tuck * 0.3; p.spine[0] = mix(-0.04, 0.16, 0.1) + tuck * 0.5; p.chest[0] = mix(-0.08, 0.1, 0.02) + tuck * 0.3; p.head[0] = mix(-0.28, 0.02, 0.24) + tuck * 0.3;
    p.chest[1] = mix(0.18, 0.05, -0.05);
    p.legL[0] = lerp(mix(-1.2, -0.85, -0.42) + kick, -1.9, tuck); p.shinL[0] = lerp(mix(1.45, 1.15, 0.42), 2.1, tuck); p.footL[0] = mix(0.5, 0.35, 0);
    p.legR[0] = lerp(mix(0.34, -0.35, -0.14) - kick, -1.9, tuck); p.shinR[0] = lerp(mix(0.5, 0.95, 0.34), 2.1, tuck); p.footR[0] = mix(0.8, 0.4, 0.05);
    const flap = Math.sin(t * 12) * 0.07 * down;
    for (const [arm, fore, hand, s] of ARMS) { p[arm][2] = lerp(s * (mix(0.35, 0.85, 1.25) + flap), s * 0.25, tuck); p[arm][0] = lerp(mix(s > 0 ? 0.75 : -1.1, -0.2, -0.35), -1.0, tuck); p[fore][0] = lerp(mix(-0.7, -0.6, -0.35), -1.5, tuck); p[hand][2] = s * 0.3 * down; }
  }

  private victory(t: number) {
    const p = this.pose, b = Math.sin(t * 3);
    p.armR[0] = -2.75 + b * 0.05; p.armR[2] = -0.25; p.foreR[0] = -0.2; p.armL[0] = 0.35; p.armL[2] = 0.6; p.foreL[0] = -1.5;
    p.chest[0] = -0.14; p.head[0] = -0.25; p.head[1] = -0.15;
  }

  /** A travelling wave, bent by turning, speeding up, rising and falling. */
  private tail(t: number, speed: number, o: CreatureInput) {
    const run = smoothstep(2, 13, speed), swim = o.motion === 'swim' ? 1 : 0, drag = clamp(this.yawRate * 0.045, -0.3, 0.3), lift = clamp(-o.velocity.y * 0.016, -0.14, 0.2) * (o.motion === 'ground' ? 0 : 1) + clamp(-this.push.z * 0.0016, -0.08, 0.08);
    TAILS.forEach((b, i) => {
      const reach = 0.55 + i * 0.14;
      this.pose[b][1] = Math.sin(t * lerp(1.7, 7, Math.max(run, swim * 0.6)) - i * 0.6) * lerp(0.12, 0.1, run) * reach + drag * reach - (i === 0 ? this.pose.hips[1] * 0.7 : 0);
      // Undo the forward lean of the hips so that the tail balances the body.
      this.pose[b][0] = 0.1 * run * (o.motion === 'swim' ? 0.4 : 1) + Math.sin(t * 1.2 - i * 0.4) * 0.03 + lift * reach + (i === 0 ? this.pose.hips[0] * 0.8 : 0);
    });
  }

  /** The head leads turns and follows whatever matters nearby. */
  private watch(o: CreatureInput) {
    const p = this.pose;
    let yaw = clamp(this.yawRate * 0.09, -0.55, 0.55), up = 0;
    if (o.watch) {
      const dx = o.watch.x - o.position.x, dz = o.watch.z - o.position.z, a = angleDelta(this.yaw, Math.atan2(dx, dz));
      if (Math.abs(a) < 1.9) { yaw = clamp(a, -1, 1); up = clamp(-(o.watch.y - o.position.y - 0.6) / (Math.hypot(dx, dz) + 1), -0.5, 0.4); }
    }
    p.head[1] += yaw * 0.7; p.chest[1] += yaw * 0.25; p.head[0] += up * 0.7; p.head[2] -= this.roll.value * 0.55; p.chest[2] += this.roll.value * 0.2;
  }

  private setter(w: number) { return (b: BoneName, x: number, y: number, z: number) => { const q = this.pose[b]; q[0] = lerp(q[0], x, w); q[1] = lerp(q[1], y, w); q[2] = lerp(q[2], z, w); }; }

  /** Holding an element: braced behind the hand, and shaken by what comes out of it. */
  private stream(dt: number, o: CreatureInput, t: number) {
    if (o.stream) this.heldId = o.stream;
    this.held = lerp(this.held, o.stream ? 1 : 0, damp(o.stream ? 18 : 9, dt));
    if (this.held < 0.01) return;
    const set = this.setter(this.held), aim = -o.pitch, lean = this.pose.hips[0] + this.pose.spine[0] * 0.5, kick = (Math.sin(t * 47) + Math.sin(t * 31)) * 0.02;
    switch (this.heldId) {
      case 'surge': set('armR', -1.62 - lean + aim + kick, 0.25, 0.12); set('foreR', -0.06, 0, 0); set('handR', -0.5, 0, 0); set('armL', -1.05 - lean + aim, -0.5, -0.3); set('foreL', -0.95, 0, 0); set('chest', 0.06, 0.22, 0); break;
      case 'gale': for (const [arm, fore, hand, s] of ARMS) { set(arm, -1.5 - lean + aim + kick * s, 0, s * 0.1); set(fore, -0.16, 0, 0); set(hand, -0.6, 0, 0); } set('chest', 0.1, 0, 0); break;
      case 'frost': for (const [arm, fore, hand, s] of ARMS) { set(arm, -1.25 - lean + aim + kick * 0.6, s * -0.2, s * -0.12); set(fore, -0.5, 0, 0); set(hand, -0.7, 0, 0); } set('chest', 0.2, 0, 0); this.pose.head[0] += 0.12 * this.held; break;
      case 'bolt': set('armR', -1.66 - lean + aim + kick * 2, 0.2, 0.08); set('foreR', -0.05 + kick, 0, 0); set('armL', 0.55, 0, 0.75); set('foreL', -1.3, 0, 0); set('chest', 0.02, 0.4, 0); break;
    }
  }

  private casting(dt: number) {
    const c = this.cast;
    if (!c) return;
    const length = (c.quick ? QUICK_TIME : CAST_TIME)[c.id];
    c.age += dt / length;
    if (c.age >= 1) { this.cast = null; return; }
    // a runs 0..1 over the pose; t is in seconds, to meet the effect's own timing.
    const a = c.age, t = a * length, set = this.setter(smoothstep(0, c.quick ? 0.08 : 0.12, a) * (1 - smoothstep(c.quick ? 0.6 : 0.74, 1, a)));
    if (c.quick) { this.quick(c.id, a, set); return; }
    switch (c.id) {
      case 'surge': { // Draw the water up in a slow scoop, then drive it out with both palms.
        const draw = smoothstep(0.05, 0.95, t), go = smoothstep(0.98, 1.2, t), sway = Math.sin(t * 6) * 0.12 * (1 - go);
        for (const [arm, fore, , s] of ARMS) { set(arm, lerp(lerp(0.5, -2.5, draw), -1.55, go) + sway * s, 0, s * lerp(lerp(0.9, 0.5, draw), 0.14, go)); set(fore, lerp(-0.7, -0.06, go), 0, 0); }
        set('chest', lerp(lerp(0.4, -0.3, draw), 0.3, go), 0, 0); set('spine', lerp(lerp(0.2, -0.1, draw), 0.24, go), 0, 0); break;
      }
      case 'gale': { // Turns, slowly then fast, arms opening as the wind takes hold.
        const open = smoothstep(0.1, 0.7, t);
        for (const [arm, fore, , s] of ARMS) { set(arm, -0.3 * open, 0, s * lerp(0.5, 1.6, open)); set(fore, lerp(-1.3, -0.1, open), 0, 0); }
        this.yaw += dt * 20 * smoothstep(0, 0.5, a) * (1 - smoothstep(0.55, 0.85, a)); break;
      }
      case 'frost': { // A palm planted on the ground, and held there while the frost runs.
        const slam = smoothstep(0.24, 0.4, t);
        if (t - dt < 0.3 && t >= 0.3) this.bounce.kick(4.5);
        set('spine', 0.6 * slam, 0, 0); set('chest', lerp(-0.25, 0.45, slam), 0.3, 0); set('armR', lerp(-2.8, -0.85, slam), 0, -0.15); set('foreR', -0.12, 0, 0);
        set('armL', lerp(0.2, 1, slam), 0, 0.6); set('head', -0.5 * slam, 0, 0);
        if (slam > 0.5) this.bounce.value = Math.max(this.bounce.value, lerp(0, 0.36, 1 - smoothstep(0.7, 0.95, a)));
        break;
      }
      case 'bolt': { // Reach for the cloud, shaking with the charge, then bring the arm down with the stroke.
        const down = smoothstep(1.3, 1.42, t), shake = Math.sin(t * 70) * 0.04 * smoothstep(0.2, 1.2, t) * (1 - down);
        set('armR', lerp(-2.95, -1.5, down) + shake, 0, -0.08 + shake); set('foreR', -0.06, 0, 0); set('armL', 0.5, 0, 0.55); set('foreL', -1.2, 0, 0);
        set('chest', lerp(-0.22, 0.25, down), lerp(-0.35, 0.15, down), 0); set('head', lerp(-0.45, -0.1, down), 0, 0); break;
      }
    }
  }

  /** Bursts: a wind-up of a few frames, a snap, and a loose recovery. */
  private quick(id: PowerId, a: number, set: (b: BoneName, x: number, y: number, z: number) => void) {
    const snap = smoothstep(0.1, 0.28, a);
    switch (id) {
      case 'surge': for (const [arm, fore, , s] of ARMS) { set(arm, lerp(-0.9, -0.35, snap), 0, s * lerp(-0.3, 1.5, snap)); set(fore, lerp(-1.6, -0.1, snap), 0, 0); } set('chest', lerp(0.35, -0.2, snap), 0, 0); set('head', lerp(0.3, -0.2, snap), 0, 0); break;
      case 'gale': for (const [arm, fore, , s] of ARMS) { set(arm, lerp(0.7, -2.7, snap), 0, s * 0.35); set(fore, lerp(-0.6, -0.15, snap), 0, 0); } set('chest', lerp(0.3, -0.28, snap), 0, 0); set('head', lerp(0.2, -0.4, snap), 0, 0); break;
      case 'frost': for (const [arm, fore, , s] of ARMS) { set(arm, lerp(-2.4, -0.5, snap), 0, s * lerp(0.3, 0.55, snap)); set(fore, lerp(-0.9, -0.2, snap), 0, 0); } set('spine', lerp(-0.1, 0.5, snap), 0, 0); set('chest', lerp(-0.2, 0.3, snap), 0, 0); break;
      case 'bolt': set('armR', lerp(-2.9, -1.3, snap), 0, -0.1); set('foreR', -0.05, 0, 0); set('armL', 0.7, 0, 0.7); set('foreL', -1.1, 0, 0); set('chest', lerp(-0.25, 0.28, snap), lerp(-0.5, 0.3, snap), 0); break;
    }
  }
}
const UP = new Vector3(0, 1, 0), SIDE = new Vector3(1, 0, 0);
const palm = new Vector3(), v = new Vector3(), v2 = new Vector3(), n = new Vector3(), back = new Vector3(), anchor = new Vector3(), core = new Vector3(), q1 = new Quaternion(), q2 = new Quaternion(), eu = new Euler(0, 0, 0, 'YXZ'), eu2 = new Euler();
