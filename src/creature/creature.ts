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
const CAST_TIME: Record<PowerId, number> = { surge: 1.9, gale: 1.4, frost: 1.9, bolt: 2.3, ember: 1.6, star: 1.35, stone: 1.9 }, QUICK_TIME: Record<PowerId, number> = { surge: 0.62, gale: 0.6, frost: 0.66, bolt: 0.6, ember: 0.66, star: 0.62, stone: 0.68 };
/** Seconds a tumble takes: on land, in the air, and through water. */
const TUMBLE = 0.46, BARREL = 0.55;
const FIDGETS = ['look', 'stretch', 'shake', 'bounce'] as const;

export interface CreatureInput {
  position: Vector3; facing: number; velocity: Vector3; motion: Motion; ground: number;
  /** Surface slope to lean with while on water. */
  slopeX: number; slopeZ: number;
  /** The element being held, and how far up or down it points. */
  stream: PowerId | null; pitch: number;
  /** The element with which it has hold of the world. */
  shape: PowerId | 'carry' | null;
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
  private grasp = 0;
  private graspFor = 0;
  private graspId: PowerId | 'carry' = 'surge';
  /** Seconds since something was thrown. */
  private threw = 9;
  throw() { this.threw = 0; this.cast = null; if (this.motion === 'ground') this.bounce.kick(2.4); }
  /** One full turn of the whole body: how far through, how long, and about which of its own axes. */
  private flip = 1;
  private flipTime = 0.56;
  private flipAxis = new Vector3(1, 0, 0);
  private dodging: 'roll' | 'dive' | null = null;
  private brace = 0;
  private prone = 0;
  private stroke = 0;
  private gliding = 0;
  /** A foot came down: which side, and how hard from 0 to 1. */
  onStep: (side: number, hard: number) => void = () => {};
  /** A hand entered the water. */
  onStroke: (at: Vector3) => void = () => {};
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
  play(id: PowerId, quick = false) {
    this.cast = { id, quick, age: 0 }; this.turned = 0;
    // A small dip first, to push off from.
    if (this.motion === 'ground') this.bounce.kick(quick ? 2.6 : 1.6);
  }
  private turned = 0;
  /** Throws itself towards yaw. forward: the body turns to face that way; otherwise it keeps facing and goes over sideways or back. */
  dodge(yaw: number, forward: boolean, water: boolean) {
    const rel = forward ? 0 : angleDelta(this.yaw, yaw);
    this.dodging = water ? 'dive' : 'roll'; this.flip = 0; this.flipTime = water ? BARREL : TUMBLE; this.cast = null;
    if (water) this.flipAxis.set(0, 0, 1); else this.flipAxis.set(Math.cos(rel), 0, -Math.sin(rel));
    for (const b of BONES) this.from[b] = [...this.shown[b]];
    this.blend = 0;
  }
  part(b: BoneName, out: Vector3) { return this.byName.get(b)!.getWorldPosition(out); }
  grip(left: boolean, out: Vector3) { return this.byName.get(left ? 'foreL' : 'foreR')!.localToWorld(out.set(0, -0.36, 0)); }
  land(speed: number) {
    this.bounce.kick(Math.min(speed, 19) * 0.44);
    // The upper body keeps falling for a moment after the feet have stopped.
    this.springs.chest[0]!.kick(speed * 0.35); this.springs.head[0]!.kick(speed * 0.5);
    for (const [arm, , , s] of ARMS) this.springs[arm][2]!.kick(s * speed * 0.32);
  }
  /** count: 1 from the ground, more in the air. */
  jump(count: number) { this.bounce.kick(-2.4); if (count > 1) { this.flip = 0; this.flipTime = 0.56; this.flipAxis.set(1, 0, 0); this.dodging = null; } }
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

    const whirling = this.cast?.quick && this.cast.id === 'ember', dYaw = whirling ? 0 : angleDelta(this.yaw, o.facing) * damp(this.dodging ? 34 : 15, dt);
    this.yaw += dYaw;
    this.yawRate = lerp(this.yawRate, clamp(dYaw / dt, -9, 9), damp(10, dt));
    // Acceleration seen from the body: x to its left, z ahead.
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw), k = damp(14, dt), ax = clamp((o.velocity.x - this.last.x) / dt, -90, 90), az = clamp((o.velocity.z - this.last.z) / dt, -90, 90);
    this.last.copy(o.velocity);
    this.push.x = lerp(this.push.x, ax * c - az * s, k); this.push.z = lerp(this.push.z, ax * s + az * c, k);

    const p = this.pose, ground = o.motion === 'ground' && !this.dodging;
    this.brace = lerp(this.brace, this.held > 0.3 || this.grasp > 0.3 || this.cast ? 1 : 0, damp(11, dt)); this.gliding = o.motion === 'glide' ? this.gliding + dt : 0;
    for (const b of BONES) p[b][0] = p[b][1] = p[b][2] = 0;
    let hipY = HIP_HEIGHT, hipX = 0;
    if (this.dodging) hipY = this.tumble();
    else if (ground) [hipY, hipX] = this.stand(t, dt, speed, o);
    else if (o.motion === 'skim') this.skate(speed, dt, o);
    else if (o.motion === 'swim') hipY = this.swim(t, speed, dt);
    else if (o.motion === 'glide') this.glide(t, o);
    else this.air(o.velocity.y, t);
    this.tail(t, speed, o);
    this.watch(o);
    this.stream(dt, o, t); this.hold(dt, o, t); this.lob(dt);
    this.casting(dt);

    for (const b of BONES) if (!LEG_BONES.has(b)) for (let i = 0; i < 3; i++) this.shown[b][i] = this.springs[b][i]!.update(dt, p[b][i]!);
    const hips = this.byName.get('hips')!, sag = this.bounce.update(dt), crouch = clamp(sag, 0, 0.5);
    hips.position.x = this.hipX.update(dt, hipX);
    if (ground) {
      hips.position.y = this.hipY.update(dt, hipY) - crouch;
      this.plant(hips.position);
    } else {
      // Folded legs bring the hips down with them while skating; in the air the body hangs free.
      if (o.motion === 'skim' && !this.dodging) {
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
    this.flip = Math.min(1, this.flip + dt / this.flipTime);
    if (this.flip >= 1 && this.dodging) {
      // Out of it on the balls of the feet, with the weight still arriving.
      for (const b of BONES) this.from[b] = [...this.shown[b]];
      this.blend = 0; if (this.dodging === 'roll' && o.motion === 'ground') this.bounce.kick(3.4);
      this.dodging = null;
    }
    const root = this.model.mesh, spin = (this.dodging ? lerp(this.flip, smoothstep(0, 1, this.flip), 0.6) : smoothstep(0, 1, this.flip)) * Math.PI * 2;
    root.quaternion.copy(this.tilt).multiply(q1.setFromEuler(eu.set(pitch, this.yaw, roll)));
    root.position.set(o.position.x, o.position.y - FOOT, o.position.z);
    if (this.flip < 1) {
      // A somersault turns about the middle of the body, not the feet.
      root.position.add(v.set(0, 0.95, 0).applyQuaternion(root.quaternion));
      root.quaternion.multiply(q1.setFromAxisAngle(this.flipAxis, spin));
      root.position.sub(v.set(0, 0.95, 0).applyQuaternion(root.quaternion));
      if (this.dodging === 'roll') root.position.y += o.motion === 'ground' || o.motion === 'skim' ? 0.16 * Math.sin(Math.PI * Math.min(1, this.flip * 2.4)) - 0.3 * smoothstep(0.15, 0.5, this.flip) * (1 - smoothstep(0.72, 1, this.flip)) : 0;
    }
    // Squash and stretch keep the volume the same.
    const long = clamp(1 - sag * 0.42 + (ground ? 0 : clamp(Math.abs(o.velocity.y) - 3, 0, 14) * 0.0035), 0.84, 1.12), wide = 1 / Math.sqrt(long);
    root.scale.set(wide, long, wide);
    root.updateMatrixWorld(true);
    this.model.outline.position.copy(root.position); this.model.outline.quaternion.copy(root.quaternion); this.model.outline.scale.copy(root.scale); this.model.outline.updateMatrixWorld(true);

    this.hurtTime = Math.max(0, this.hurtTime - dt);
    const casting = this.cast ? 1.6 : Math.max(this.held * 1.2, this.grasp * 1.9);
    this.model.uGlow.value = lerp(this.model.uGlow.value, 0.85 + 0.12 * Math.sin(t * 2.2) + env.uStorm.value * 0.4 + env.uNight.value * 0.45 + casting + (this.hurtTime > 0 ? 2 * Math.abs(Math.sin(t * 40)) : 0), damp(12, dt));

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
    // Braced: one foot forward, one back, and the weight low between them.
    const wide = this.brace * still;
    rest[0].z += 0.27 * wide; rest[0].x += 0.03 * wide; rest[1].z -= 0.25 * wide; rest[1].x -= 0.05 * wide; rest[1].pitch += 0.22 * wide; hipY -= 0.085 * wide; p.hips[1] -= 0.3 * wide; p.chest[1] += 0.3 * wide; hipX *= 1 - wide;
    if (still > 0.05 && Math.abs(terrainHeight(o.position.x, o.position.z) - lie) < 0.4) { for (const f of rest) f.y = lay(f.x, f.z); hipY += Math.min(rest[0].y, rest[1].y, 0); }
    if (this.cheer && still > 0.9) this.victory(t);
    else this.fidgets(dt, still > 0.95 && !this.cast && this.held < 0.05 && !o.watch, rest);

    // Moving: each foot is set down ahead, stays where it is while the body passes over, then swings through.
    const duty = lerp(0.62, 0.3, k), cycle = lerp(1.5, 4.9, smoothstep(1.5, 13, speed)), half = (cycle * duty) / 2, beat = (speed / cycle) * Math.PI * 2;
    const before = this.phase;
    this.phase = (this.phase + (speed / cycle) * dt) % 1;
    if (go > 0.5) for (const [i, side] of [[0, 1], [0.5, -1]] as const) if ((before + i) % 1 > (this.phase + i) % 1) { this.bounce.kick(lerp(0.12, 0.62, k)); this.springs.chest[2]!.kick(side * 0.5 * k); this.onStep(side, k); }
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
    p.hips[0] += (0.05 + 0.25 * k) * go; p.spine[0] += (0.03 + 0.15 * k) * go; p.chest[0] += (0.02 + 0.12 * k) * go;
    p.neck[0] -= 0.16 * k; p.head[0] -= (0.04 + 0.33 * k) * go;
    p.hips[1] += clamp(way, -0.7, 0.7) * go * 0.7 - body * face * lerp(0.13, 0.25, k); p.chest[1] += body * face * lerp(0.2, 0.46, k) - clamp(way, -0.7, 0.7) * go * 0.45; p.head[1] -= body * face * 0.14 + clamp(way, -0.7, 0.7) * go * 0.25;
    p.hips[2] += Math.sin(this.phase * Math.PI * 2) * 0.06 * go; p.spine[2] -= Math.sin(this.phase * Math.PI * 2) * 0.05 * go;
    for (const [arm, fore, hand, s] of ARMS) {
      const a = arms * s * face;
      p[arm][0] += (lerp(0.06, 0.48, k) + a * lerp(0.5, 1.12, k)) * (go > 0 ? 1 : 0) * go; p[arm][2] += s * lerp(0.13, 0.26, k) * go; p[arm][1] -= s * 0.12 * go;
      p[fore][0] += (lerp(-0.45, -1.22, k) + a * lerp(0.3, 0.48, k)) * go; p[arm][1] -= s * Math.max(0, -a) * 0.3 * k; p[hand][0] += (0.2 - a * 0.22) * k;
    }
    // Pulling up: the hips drop back, the heels dig in and the arms come up for balance.
    const brake = clamp((-this.push.z - 14) / 34, 0, 1) * smoothstep(1.5, 6, speed);
    if (brake > 0.01) {
      p.hips[0] -= 0.42 * brake; p.spine[0] -= 0.1 * brake; p.head[0] += 0.3 * brake; hipX *= 1 - brake;
      for (const [arm, fore, , s] of ARMS) { p[arm][0] = lerp(p[arm][0], -0.75, brake); p[arm][2] = lerp(p[arm][2], s * 0.75, brake); p[fore][0] = lerp(p[fore][0], -0.5, brake); }
      for (const f of this.feet) { f.z += 0.24 * brake; f.pitch -= 0.32 * brake; }
    }
    // Lowest in the middle of each step when running, highest when walking.
    hipY = lerp(hipY, lerp(0.95, 0.9, k) - lerp(-0.014, 0.062, k) * Math.cos((this.phase - duty / 2) * Math.PI * 4 + springLag(beat * 2, 34, 0.9)), go);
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

  private skate(speed: number, dt: number, o: CreatureInput) {
    const p = this.pose, rate = lerp(3.2, 5.4, smoothstep(7, 17, speed));
    this.phase = (this.phase + (dt * rate) / (Math.PI * 2)) % 1;
    const f = this.phase * Math.PI * 2, w = Math.sin(f), a = Math.max(0, w), b = Math.max(0, -w), u = Math.sin(f + springLag(rate, 22, 0.75)), arms = Math.sin(f + springLag(rate, ...ARM));
    p.hips[0] = 0.24; p.hips[2] = u * 0.12; p.hips[1] = u * 0.16; p.spine[0] = 0.24; p.chest[0] = 0.18; p.chest[1] = -u * 0.28; p.chest[2] = -u * 0.08; p.neck[0] = -0.2; p.head[0] = -0.32; p.head[1] = u * 0.12;
    p.legL[0] = -0.95 + b * 1.0; p.shinL[0] = 1.05 - b * 0.45; p.legL[2] = 0.12 + b * 0.32; p.footL[0] = -0.3 + b * 0.5;
    p.legR[0] = -0.95 + a * 1.0; p.shinR[0] = 1.05 - a * 0.45; p.legR[2] = -0.12 - a * 0.32; p.footR[0] = -0.3 + a * 0.5;
    for (const [arm, fore, , s] of ARMS) { p[arm][0] = 0.55 + arms * s * 0.6; p[arm][2] = s * 0.5; p[fore][0] = -0.45 + arms * s * 0.2; }
    // In a hard turn the inside hand reaches down to the water.
    const carve = clamp(this.push.x * 0.016, -1, 1) * smoothstep(8, 14, Math.hypot(o.velocity.x, o.velocity.z));
    for (const [arm, fore, , s] of ARMS) { const down = Math.max(0, carve * s), up = Math.max(0, -carve * s); p[arm][2] += s * (0.55 * down + 0.8 * up); p[arm][0] = lerp(p[arm][0], 0.1, Math.max(down, up)); p[fore][0] = lerp(p[fore][0], -0.1, down); }
  }

  /** Treads water upright, or stretches out into a front crawl that rolls from side to side. Returns the hips' height. */
  private swim(t: number, speed: number, dt: number) {
    const p = this.pose, k = smoothstep(0.6, 2.9, speed), rate = lerp(0.7, 1.25, smoothstep(2, 6, speed)), old = this.stroke;
    this.stroke = (this.stroke + dt * rate) % 1;
    const roll = -Math.sin(this.stroke * Math.PI * 2) * 0.5 * k;
    p.hips[0] = lerp(0.1 + Math.sin(t * 1.3) * 0.04, 1.42, k); p.hips[1] = roll; p.hips[2] = Math.sin(t * 1.1) * 0.05 * (1 - k);
    p.spine[0] = 0.06 * k; p.spine[1] = roll * 0.25; p.chest[1] = roll * 0.35; p.chest[0] = 0.04 * k; p.neck[0] = -0.34 * k; p.head[0] = lerp(-0.08, -0.84, k);
    // The face stays level, and turns out for a breath every other stroke.
    p.head[1] = -roll * 1.3 + Math.max(0, Math.sin(this.stroke * Math.PI * 2 - 0.5)) * 0.5 * k;
    LEGS.forEach(([leg, shin, foot, s], i) => {
      const egg = t * 4.4 + i * Math.PI, kick = t * 13 + i * Math.PI;
      p[leg][0] = lerp(-0.62 + Math.sin(egg) * 0.34, 0.02 + Math.sin(kick) * 0.24, k); p[leg][2] = s * lerp(0.28 + Math.cos(egg) * 0.16, 0.03, k);
      p[shin][0] = lerp(0.95 + Math.cos(egg) * 0.4, 0.16 + Math.max(0, Math.sin(kick - 1.1)) * 0.34, k); p[foot][0] = lerp(0.35, 0.85 + Math.sin(kick - 0.6) * 0.2, k);
    });
    for (const [arm, fore, hand, s] of ARMS) {
      const c = (this.stroke + (s > 0 ? 0 : 0.5)) % 1, was = (old + (s > 0 ? 0 : 0.5)) % 1, scull = t * 3.4;
      // First half: catch and pull under the body. Second half: elbow high, over the water, and reach.
      const pull = smoothstep(0.03, 0.5, c), back = smoothstep(0.5, 0.97, c), lift = Math.sin(Math.PI * clamp((c - 0.5) * 2, 0, 1)), dig = Math.sin(Math.PI * clamp(c * 2, 0, 1));
      p[arm][0] = lerp(-0.72 + Math.sin(scull) * 0.1, lerp(lerp(-2.95, 0.12, pull), -2.95, back), k); p[arm][2] = s * lerp(0.72 + Math.sin(scull + s) * 0.34, 0.12 + lift * 0.85 - dig * 0.12, k);
      p[fore][0] = lerp(-0.55 - Math.cos(scull) * 0.15, -0.1 - lift * 1.15 - dig * 0.6, k); p[hand][0] = lerp(0.1 + Math.cos(scull) * 0.3, -0.15 + back * 0.3, k);
      if (k > 0.5 && c < was) this.onStroke(this.grip(s > 0, palm));
    }
    return HIP_HEIGHT + 0.34 * k;
  }

  /** Laid out on the air: a flare as it catches, then long small corrections, one shoulder dipping into each turn. */
  private glide(t: number, o: CreatureInput) {
    const p = this.pose, fast = smoothstep(3, 12, Math.hypot(o.velocity.x, o.velocity.z)), flare = 1 - smoothstep(0, 0.4, this.gliding), gust = Math.sin(t * 2.1) * 0.5 + Math.sin(t * 3.7 + 1) * 0.3 + Math.sin(t * 9) * 0.12, bank = clamp(this.push.x * 0.016 + this.yawRate * 0.08, -0.5, 0.5), flat = lerp(0.62, 1.12, fast) - flare * 0.5;
    p.hips[0] = flat + gust * 0.03; p.hips[1] = bank * 0.25; p.spine[0] = -0.06 - flare * 0.2; p.chest[0] = -0.1; p.chest[1] = bank * 0.2; p.spine[2] = Math.sin(t * 1.4) * 0.04; p.neck[0] = -0.3; p.head[0] = -flat * 0.52; p.head[1] = bank * 0.5;
    for (const [arm, fore, hand, s] of ARMS) {
      const dip = bank * s;
      p[arm][2] = s * (1.42 + gust * 0.06 + flare * 0.4 - dip * 0.55); p[arm][0] = 0.16 - dip * 0.25 - flare * 0.5; p[arm][1] = s * 0.1; p[fore][0] = -0.16 - Math.max(0, dip) * 0.4; p[fore][2] = s * (0.08 + gust * 0.07); p[hand][2] = s * (0.1 + gust * 0.22); p[hand][0] = -0.12 + gust * 0.1;
    }
    LEGS.forEach(([leg, shin, foot, s]) => { const drift = Math.sin(t * 2.3 + s) * 0.07; p[leg][0] = 0.04 + drift + flare * 0.3; p[leg][2] = s * (0.07 + Math.abs(bank) * 0.12); p[shin][0] = 0.22 - drift + flare * 0.4; p[foot][0] = 0.9; });
  }

  /** Dodging: dive, curl, open out. In water: arms to a point and a whip of both legs. Returns the hips' height. */
  private tumble() {
    const p = this.pose, f = this.flip;
    if (this.dodging === 'dive') {
      const whip = Math.sin(f * Math.PI * 3);
      p.hips[0] = 1.3 + whip * 0.16; p.spine[0] = -whip * 0.14; p.chest[0] = -whip * 0.1; p.head[0] = -0.35;
      for (const [arm, fore, , s] of ARMS) { p[arm][0] = -3.02; p[arm][2] = -s * 0.1; p[fore][0] = -0.05; }
      for (const [leg, shin, foot] of LEGS) { p[leg][0] = whip * 0.34; p[shin][0] = 0.16 + Math.max(0, -whip) * 0.5; p[foot][0] = 1; }
      return HIP_HEIGHT + 0.32;
    }
    const curl = smoothstep(0.08, 0.34, f) * (1 - smoothstep(0.66, 0.98, f)), reach = 1 - smoothstep(0.05, 0.3, f), open = smoothstep(0.66, 1, f);
    p.hips[0] = 0.25 * reach + 0.35 * curl; p.spine[0] = 0.15 + 0.6 * curl; p.chest[0] = 0.1 + 0.42 * curl; p.neck[0] = 0.25 * curl; p.head[0] = -0.3 * reach + 0.45 * curl;
    for (const [arm, fore, hand, s] of ARMS) { p[arm][0] = -2.2 * reach - 1.15 * curl - 0.45 * open; p[arm][2] = s * (0.2 * reach + 0.12 * curl + 0.8 * open); p[fore][0] = -0.25 * reach - 1.75 * curl - 0.6 * open; p[hand][0] = -0.3 * reach; }
    LEGS.forEach(([leg, shin, foot, s]) => { p[leg][0] = (s > 0 ? -0.5 : 0.55) * reach - 2.05 * curl + (s > 0 ? -0.95 : -0.1) * open; p[shin][0] = 0.5 * reach + 2.2 * curl + (s > 0 ? 0.95 : 0.65) * open; p[foot][0] = 0.5 * (1 - open); });
    return HIP_HEIGHT;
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
    // Lying flat, it streams out behind the legs instead of standing up from the back.
    this.prone = o.motion === 'glide' || this.dodging === 'dive' ? 1 : o.motion === 'swim' ? smoothstep(0.6, 2.9, speed) : 0;
    const run = smoothstep(2, 13, speed), swim = o.motion === 'swim' ? 1 : 0, drag = clamp(this.yawRate * 0.045, -0.3, 0.3), lift = clamp(-o.velocity.y * 0.016, -0.14, 0.2) * (o.motion === 'ground' ? 0 : 1) + clamp(-this.push.z * 0.0016, -0.08, 0.08);
    TAILS.forEach((b, i) => {
      const reach = 0.55 + i * 0.14;
      this.pose[b][1] = Math.sin(t * lerp(1.7, 7, Math.max(run, swim * 0.6)) - i * 0.6) * lerp(0.12, 0.1, run) * reach + drag * reach - (i === 0 ? this.pose.hips[1] * 0.7 : 0);
      // Undo the forward lean of the hips so that the tail balances the body.
      this.pose[b][0] = 0.1 * run * (o.motion === 'swim' ? 0.4 : 1) + Math.sin(t * 1.2 - i * 0.4) * 0.03 + lift * reach + (i === 0 ? this.pose.hips[0] * 0.8 * (1 - this.prone) : 0) - this.prone * ([0.5, 0.3, 0.14][i] ?? 0);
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
      // One palm out, the other hand holding that wrist steady against the push.
      case 'ember': set('armR', -1.62 - lean + aim + kick * 1.6, 0.18, 0.06); set('foreR', -0.1, 0, 0); set('handR', -1.1, 0, 0); set('armL', -1.28 - lean + aim + kick, -0.75, -0.25); set('foreL', -0.85, 0, 0); set('chest', 0.16, 0.24, 0); this.pose.spine[0] += 0.1 * this.held; break;
      // An archer's line: one arm along the beam, the other drawn back.
      case 'star': set('armR', -1.62 - lean + aim + kick * 0.4, 0.3, 0.05); set('foreR', -0.03, 0, 0); set('armL', -1.1 - lean, 0.5, 1.15); set('foreL', -2.0 + kick, 0, 0); set('chest', -0.04, 0.62, 0); this.pose.head[1] -= 0.4 * this.held; break;
      // Jabs, one fist and then the other.
      case 'stone': for (const [arm, fore, , s] of ARMS) { const j = Math.max(0, Math.sin(t * 21 + (s > 0 ? 0 : Math.PI))); set(arm, -1.25 - lean + aim - j * 0.35, 0, s * 0.1); set(fore, -1.1 + j * 1.05, 0, 0); } set('chest', 0.12, Math.sin(t * 21) * 0.2, 0); break;
      case 'bolt': set('armR', -1.66 - lean + aim + kick * 2, 0.2, 0.08); set('foreR', -0.05 + kick, 0, 0); set('armL', 0.55, 0, 0.75); set('foreL', -1.3, 0, 0); set('chest', 0.02, 0.4, 0); break;
    }
  }

  /** Hands on the world: slow, wide and heavy, as if what they hold had weight. */
  private hold(dt: number, o: CreatureInput, t: number) {
    if (o.shape) { if (this.graspId !== o.shape || this.grasp < 0.05) this.graspFor = 0; this.graspId = o.shape; }
    this.grasp = lerp(this.grasp, o.shape ? 1 : 0, damp(o.shape ? 9 : 7, dt)); this.graspFor += dt;
    if (this.grasp < 0.01) return;
    const set = this.setter(this.grasp), lean = this.pose.hips[0] + this.pose.spine[0] * 0.5, strain = Math.sin(t * 23) * 0.025, slow = Math.sin(t * 2.2), go = smoothstep(0.05, 0.75, this.graspFor);
    switch (this.graspId) {
      // Palms together, then pushed apart as the walls are.
      case 'surge': for (const [arm, fore, hand, s] of ARMS) { set(arm, lerp(-1.55, -1.0, go) - lean + strain, 0, s * lerp(-0.1, 1.28, go)); set(fore, lerp(-0.9, -0.28, go) + strain, 0, 0); set(hand, lerp(0, -0.35, go), 0, s * 0.4 * go); } set('chest', lerp(0.3, -0.16, go), 0, 0); set('head', -0.08, 0, 0); break;
      // One palm up under whatever hangs there, the other arm out for balance. The legs go on as they were.
      case 'carry': set('armR', -2.35 - lean * 0.5 + slow * 0.07, 0, -0.32 + slow * 0.04); set('foreR', -0.42 - slow * 0.08, 0, 0); set('handR', 1.05, 0, 0); set('armL', -0.25, 0, 0.62 + slow * 0.05); set('foreL', -0.75, 0, 0); set('chest', -0.1, 0.2, 0.05); set('head', -0.2, -0.12, 0); break;
      // Lifting from the knees, the load on both palms.
      case 'stone': for (const [arm, fore, hand, s] of ARMS) { set(arm, lerp(-0.55, -2.15, go) - lean * 0.6 + strain, 0, s * 0.42); set(fore, lerp(-0.25, -0.75, go) + strain, 0, 0); set(hand, 0.7, 0, 0); } set('spine', lerp(0.5, -0.05, go), 0, 0); set('chest', lerp(0.35, -0.14, go), 0, 0); set('head', lerp(0.2, -0.32, go), 0, 0); this.bounce.value = Math.max(this.bounce.value, 0.2 * (1 - go)); break;
      // Stirring the sky, one hand after the other.
      case 'gale': for (const [arm, fore, hand, s] of ARMS) { const a = t * 6 + (s > 0 ? 0 : Math.PI); set(arm, -2.2 + Math.sin(a) * 0.42, 0, s * (0.6 + Math.cos(a) * 0.32)); set(fore, -0.5 + Math.cos(a) * 0.3, 0, 0); set(hand, -0.3, 0, 0); } set('chest', -0.1, Math.sin(t * 6) * 0.22, 0); set('head', -0.2, 0, 0); break;
      // One palm draws the wave onward, the other trails behind like a skater's.
      case 'frost': set('armR', -1.55 - lean + slow * 0.12, 0.3, 0.1); set('foreR', -0.12, 0, 0); set('handR', -0.9, 0, 0); set('armL', 0.5, 0, 0.95 + slow * 0.08); set('foreL', -0.35, 0, 0); set('handL', -0.5, 0, 0); set('chest', 0.12, 0.36, 0); break;
      // One arm to the cloud, one to where it falls.
      case 'bolt': set('armR', -2.95 + strain * 2, 0, -0.06); set('foreR', -0.08 + strain * 2, 0, 0); set('armL', -1.5 - lean + strain * 2, -0.1, 0.05); set('foreL', -0.08, 0, 0); set('chest', -0.12, -0.3, 0); set('head', -0.1, 0, 0); break;
      // Pressing down on something that pushes back.
      case 'ember': for (const [arm, fore, hand, s] of ARMS) { set(arm, lerp(-2.2, -1.15, go) - lean + strain * 1.6, 0, s * 0.26); set(fore, lerp(-0.8, -0.3, go) + strain * 1.5, 0, 0); set(hand, -1.1, 0, 0); } set('spine', 0.22 * go, 0, 0); set('chest', lerp(-0.2, 0.3, go), 0, 0); set('head', -0.2, 0, 0); break;
      // Weight leaves it too: arms drift up and open.
      case 'star': for (const [arm, fore, hand, s] of ARMS) { set(arm, lerp(-0.9, -2.0, go) + slow * 0.12, 0, s * (0.85 + slow * 0.1)); set(fore, -0.5 - slow * 0.1, 0, 0); set(hand, 0.55, 0, 0); } set('chest', -0.2 + slow * 0.04, 0, 0); set('head', -0.3, 0, 0); break;
    }
  }

  /** An overarm throw: the whole side of the body goes with it. */
  private lob(dt: number) {
    if (this.threw > 0.62) return;
    this.threw += dt;
    const t = this.threw, go = smoothstep(0, 0.13, t), past = smoothstep(0.1, 0.3, t), set = this.setter(1 - smoothstep(0.34, 0.6, t));
    set('armR', lerp(lerp(-3.05, -1.5, go), -0.35, past), 0.1, lerp(-0.25, 0.35, past)); set('foreR', lerp(-0.9, -0.05, go), 0, 0); set('handR', lerp(-0.6, 0.5, go), 0, 0);
    set('armL', lerp(-1.3, 0.75, go), 0, lerp(0.3, 0.7, go)); set('foreL', -0.6, 0, 0);
    set('chest', lerp(-0.25, 0.42, go), lerp(-0.6, 0.55, go), 0); set('spine', lerp(-0.1, 0.25, go), lerp(-0.2, 0.25, go), 0); set('head', lerp(0, -0.35, go), lerp(0.4, -0.45, go), 0);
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
      case 'ember': { // Gathers low, raises the fire overhead on open arms, then throws the bird forward.
        const rise = smoothstep(0.08, 0.8, t), go = smoothstep(0.92, 1.1, t), beat = Math.sin(t * 9) * 0.14 * rise * (1 - go);
        for (const [arm, fore, hand, s] of ARMS) { set(arm, lerp(lerp(0.35, -2.55, rise), -1.5, go), 0, s * (lerp(lerp(0.3, 1.0, rise), 0.12, go) + beat)); set(fore, lerp(lerp(-1.3, -0.35, rise), -0.05, go), 0, 0); set(hand, lerp(0, -0.9, go), 0, 0); }
        set('chest', lerp(lerp(0.45, -0.34, rise), 0.34, go), 0, 0); set('spine', lerp(lerp(0.3, -0.16, rise), 0.3, go), 0, 0); set('head', lerp(lerp(0.3, -0.5, rise), -0.2, go), 0, 0);
        if (t - dt < 0.95 && t >= 0.95) this.bounce.kick(3); break;
      }
      case 'star': { // Holds the sky between two palms, squeezes it small, and pushes it away.
        const press = smoothstep(0.1, 0.62, t), wind = smoothstep(0.55, 0.7, t) * (1 - smoothstep(0.72, 0.82, t)), go = smoothstep(0.72, 0.86, t), shake = Math.sin(t * 60) * 0.03 * press * (1 - go);
        for (const [arm, fore, hand, s] of ARMS) { set(arm, lerp(lerp(-1.2, -0.95, press) + wind * 0.5, -1.58, go) + shake, 0, s * lerp(lerp(0.95, 0.02, press), 0.08, go)); set(fore, lerp(lerp(-0.5, -1.15, press), -0.04, go), 0, 0); set(hand, lerp(-0.3, -1.1, go), 0, 0); }
        set('chest', lerp(0.25 * press - wind * 0.2, 0.3, go), 0, 0); set('spine', lerp(0.12, 0.28, go), 0, 0); set('head', lerp(0.15, -0.15, go), 0, 0);
        if (t - dt < 0.75 && t >= 0.75) this.bounce.kick(3.4); break;
      }
      case 'stone': { // Both fists overhead, then down through the ground, and a slow heave back up.
        const up = smoothstep(0.02, 0.26, t), down = smoothstep(0.28, 0.4, t), rise = smoothstep(0.6, 1.3, t);
        if (t - dt < 0.34 && t >= 0.34) this.bounce.kick(6);
        for (const [arm, fore, , s] of ARMS) { set(arm, lerp(lerp(-0.6, -2.95, up), lerp(-0.75, -1.9, rise), down), 0, s * lerp(0.1, 0.5, rise)); set(fore, lerp(-0.7, lerp(-0.1, -0.7, rise), down), 0, 0); }
        set('spine', lerp(-0.2, lerp(0.75, 0, rise), down), 0, 0); set('chest', lerp(-0.25, lerp(0.5, -0.1, rise), down), 0, 0); set('head', lerp(-0.3, lerp(-0.45, -0.1, rise), down), 0, 0);
        if (down > 0.5) this.bounce.value = Math.max(this.bounce.value, 0.34 * (1 - rise));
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
      case 'ember': { // Spins on the spot, arms flung wide.
        const spun = smoothstep(0.04, 0.62, a) * Math.PI * 2; this.yaw += spun - this.turned; this.turned = spun;
        for (const [arm, fore, , s] of ARMS) { set(arm, lerp(-1.3, -0.25, snap), 0, s * lerp(-0.35, 1.45, snap)); set(fore, lerp(-1.9, -0.12, snap), 0, 0); } set('chest', lerp(0.4, -0.22, snap), 0, 0); set('head', lerp(0.35, -0.2, snap), 0, 0); break;
      }
      case 'star': set('armR', lerp(-3.0, -1.45, smoothstep(0.42, 0.56, a)), lerp(-0.3, 0.2, snap), -0.05 + Math.sin(a * 16) * 0.18 * (1 - smoothstep(0.4, 0.5, a))); set('foreR', lerp(-0.5, -0.04, snap), 0, 0); set('armL', -0.2, 0, 0.85); set('foreL', -0.9, 0, 0); set('chest', lerp(-0.24, 0.16, smoothstep(0.42, 0.56, a)), lerp(-0.3, 0.3, snap), 0); set('head', lerp(-0.4, -0.05, smoothstep(0.4, 0.55, a)), 0, 0); break;
      case 'stone': for (const [arm, fore, hand, s] of ARMS) { set(arm, lerp(0.2, -2.35, snap), 0, s * lerp(0.25, 0.6, snap)); set(fore, lerp(-0.3, -0.7, snap), 0, 0); set(hand, 0.6 * snap, 0, 0); } set('spine', lerp(0.55, -0.1, snap), 0, 0); set('chest', lerp(0.35, -0.2, snap), 0, 0); break;
      case 'bolt': set('armR', lerp(-2.9, -1.3, snap), 0, -0.1); set('foreR', -0.05, 0, 0); set('armL', 0.7, 0, 0.7); set('foreL', -1.1, 0, 0); set('chest', lerp(-0.25, 0.28, snap), lerp(-0.5, 0.3, snap), 0); break;
    }
  }
}
const UP = new Vector3(0, 1, 0);
const palm = new Vector3(), v = new Vector3(), v2 = new Vector3(), n = new Vector3(), back = new Vector3(), anchor = new Vector3(), core = new Vector3(), q1 = new Quaternion(), q2 = new Quaternion(), eu = new Euler(0, 0, 0, 'YXZ'), eu2 = new Euler();
