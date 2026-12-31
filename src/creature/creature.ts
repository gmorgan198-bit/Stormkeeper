import { Euler, Quaternion, Scene, Vector3, type Bone } from 'three';
import type { PowerId } from '../core/input';
import { angleDelta, clamp, damp, lerp, smoothstep } from '../core/math';
import { FOOT, type Motion } from '../player';
import { env } from '../world/sky';
import { BONES, HIP_HEIGHT, SHIN, THIGH, buildCreature, type BoneName } from './model';
import { Scarf } from './scarf';

type Pose = Record<BoneName, [number, number, number]>;
const freshPose = () => Object.fromEntries(BONES.map((b) => [b, [0, 0, 0]])) as unknown as Pose;
const ARMS: [BoneName, BoneName, number][] = [['armL', 'foreL', 1], ['armR', 'foreR', -1]];
const LEGS: [BoneName, BoneName, BoneName, number][] = [['legL', 'shinL', 'footL', 0], ['legR', 'shinR', 'footR', Math.PI]];
const TAILS = BONES.filter((b) => b.startsWith('tail'));
const CAST_TIME: Record<PowerId, number> = { surge: 1.9, gale: 1.4, frost: 1.9, bolt: 2.3 };

export interface CreatureInput {
  position: Vector3; facing: number; velocity: Vector3; motion: Motion; ground: number;
  /** Surface slope to lean with while on water. */
  slopeX: number; slopeZ: number;
}

/**
 * The Stormkeeper. Every frame computes a full target pose from what the player is doing; changes of motion
 * cross-fade from the pose that was showing, so no transition needs its own clip.
 */
export class Creature {
  private model = buildCreature();
  private scarf: Scarf;
  private byName = new Map<BoneName, Bone>();
  private pose = freshPose();
  private from = freshPose();
  private shown = freshPose();
  private blend = 1;
  private motion: Motion = 'ground';
  private band = 0;
  private phase = 0;
  private time = 0;
  private yaw = 0;
  private turn = 0;
  private squash = 0;
  private cast: PowerId | null = null;
  private castAge = 0;
  private drop = 0;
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
  play(id: PowerId) { this.cast = id; this.castAge = 0; }
  land(speed: number) { this.squash = Math.max(this.squash, clamp(speed / 26, 0.1, 0.5)); }
  hurt() { this.hurtTime = 0.4; }
  /** World position of the core, for effects. */
  get chest() { return this.byName.get('chest')!.getWorldPosition(v); }

  /** World position of the raised hand. */
  get hand() { return this.byName.get('foreR')!.localToWorld(palm.set(0, -0.36, 0)); }

  update(dt: number, o: CreatureInput) {
    this.time += dt;
    const speed = Math.hypot(o.velocity.x, o.velocity.z), t = this.time;
    const band = o.motion === 'ground' ? (speed < 0.6 ? 0 : 1) : o.motion === 'swim' ? (speed < 1 ? 0 : 1) : o.velocity.y > 0 ? 0 : 1;
    if (o.motion !== this.motion || (band !== this.band && o.motion !== 'skim')) {
      for (const b of BONES) this.from[b] = [...this.shown[b]];
      this.blend = 0; this.motion = o.motion; this.band = band;
    }
    this.blend = Math.min(1, this.blend + dt / 0.17);

    const dYaw = angleDelta(this.yaw, o.facing);
    this.yaw += dYaw * damp(18, dt);
    this.turn = lerp(this.turn, clamp((dYaw * 18) / 4, -1, 1), damp(8, dt));
    this.squash *= Math.exp(-9 * dt);

    const p = this.pose;
    for (const b of BONES) p[b][0] = p[b][1] = p[b][2] = 0;
    if (o.motion === 'ground') { if (band) this.run(speed, dt); else if (this.cheer) this.victory(t); else this.idle(t); }
    else if (o.motion === 'skim') this.skate(speed, dt);
    else if (o.motion === 'swim') this.swim(t, speed);
    else if (o.motion === 'glide') this.glide(t);
    else this.air(o.velocity.y, t);
    this.tail(t, speed, o.motion);
    this.casting(dt);

    const e = smoothstep(0, 1, this.blend);
    for (const b of BONES) {
      const s = this.shown[b], f = this.from[b], q = p[b];
      for (let i = 0; i < 3; i++) s[i] = lerp(f[i]!, q[i]!, e);
      this.byName.get(b)!.rotation.set(s[0], s[1], s[2]);
    }
    // Plant the lower foot: the hips drop by however much the legs are folded.
    const reach = (thigh: number, shin: number) => THIGH * Math.cos(thigh) + SHIN * Math.cos(thigh + shin);
    const planted = o.motion === 'ground' || o.motion === 'skim';
    const lean = this.shown.hips[0];
    const longest = Math.max(reach(this.shown.legL[0] + lean, this.shown.shinL[0]), reach(this.shown.legR[0] + lean, this.shown.shinR[0]));
    this.drop = lerp(this.drop, planted ? THIGH + SHIN - longest : 0, damp(planted ? 40 : 10, dt));
    const hop = o.motion === 'ground' && band ? Math.abs(Math.sin(this.phase)) * 0.05 * smoothstep(5, 13, speed) : 0;
    this.byName.get('hips')!.position.y = HIP_HEIGHT - this.drop + hop - this.squash * 0.45;

    // Lean into turns; on water, follow the surface.
    const water = o.motion === 'skim' ? 0.6 : o.motion === 'swim' ? 0.35 : 0;
    n.set(o.slopeX * water, 1, o.slopeZ * water).normalize();
    this.tilt.slerp(q1.setFromUnitVectors(UP, n), damp(9, dt));
    const root = this.model.mesh;
    root.position.set(o.position.x, o.position.y - FOOT, o.position.z);
    root.quaternion.copy(this.tilt).multiply(q1.setFromEuler(eu.set(0, this.yaw, -this.turn * 0.32 * smoothstep(3, 12, speed))));
    root.updateMatrixWorld(true);
    this.model.outline.position.copy(root.position); this.model.outline.quaternion.copy(root.quaternion); this.model.outline.updateMatrixWorld(true);

    this.hurtTime = Math.max(0, this.hurtTime - dt);
    const casting = this.cast ? 1.6 : 0;
    this.model.uGlow.value = lerp(this.model.uGlow.value, 0.85 + 0.12 * Math.sin(t * 2.2) + env.uStorm.value * 0.4 + casting + (this.hurtTime > 0 ? 2 * Math.abs(Math.sin(t * 40)) : 0), damp(12, dt));

    back.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    this.byName.get('neck')!.getWorldPosition(anchor).addScaledVector(back, 0.11);
    this.byName.get('spine')!.getWorldPosition(core);
    this.scarf.update(dt, t, anchor, back, core, o.ground);
  }

  // Rotation signs: +x folds a hanging limb backwards and tips an upright one forwards.

  private idle(t: number) {
    const p = this.pose, b = Math.sin(t * 1.9);
    p.spine[0] = 0.04 + b * 0.015; p.chest[0] = 0.02 - b * 0.03;
    p.head[0] = -0.05 + b * 0.02; p.head[1] = Math.sin(t * 0.43) * 0.35 * smoothstep(0.2, 0.8, Math.sin(t * 0.29)); p.head[2] = Math.sin(t * 0.7) * 0.03;
    for (const [arm, fore, s] of ARMS) { p[arm][0] = 0.12 + b * 0.02; p[arm][2] = s * (0.2 + b * 0.02); p[fore][0] = -0.45; }
    p.legL[0] = -0.2; p.legL[2] = 0.1; p.shinL[0] = 0.34; p.footL[0] = -0.14;
    p.legR[0] = -0.06; p.legR[2] = -0.12; p.shinR[0] = 0.26; p.footR[0] = -0.2;
    p.hips[1] = 0.12; p.chest[1] = -0.12;
  }

  private run(speed: number, dt: number) {
    const p = this.pose, k = smoothstep(2, 12, speed), stride = lerp(1.5, 4.6, k);
    this.phase += (speed / stride) * Math.PI * 2 * dt;
    const f = this.phase, swing = lerp(0.5, 1.0, k);
    p.hips[0] = 0.1 + 0.16 * k; p.spine[0] = 0.06 + 0.16 * k; p.chest[0] = 0.05 + 0.12 * k;
    p.neck[0] = -0.12 * k; p.head[0] = -0.08 - 0.3 * k;
    p.hips[1] = Math.sin(f) * 0.12; p.chest[1] = -Math.sin(f) * 0.24;
    for (const [leg, shin, foot, off] of LEGS) {
      const s = Math.sin(f + off), c = Math.cos(f + off);
      p[leg][0] = -0.24 - 0.12 * k - s * swing;
      p[shin][0] = 0.24 + Math.max(0, c + 0.15) ** 1.4 * lerp(0.8, 1.55, k);
      p[foot][0] = 0.1 - s * 0.25 + Math.max(0, -c) * 0.25;
    }
    for (const [arm, fore, s] of ARMS) {
      const c = Math.sin(f + (s > 0 ? Math.PI : 0));
      // Jogging arms pump; at full speed they sweep back.
      p[arm][0] = lerp(-c * 0.7 + 0.1, 1.05 - c * 0.16, k); p[arm][2] = s * lerp(0.14, 0.34, k); p[arm][1] = s * -0.1;
      p[fore][0] = lerp(-1.1, -0.28, k);
    }
  }

  private skate(speed: number, dt: number) {
    const p = this.pose;
    this.phase += dt * lerp(3.2, 5.4, smoothstep(7, 17, speed));
    const w = Math.sin(this.phase), a = Math.max(0, w), b = Math.max(0, -w);
    p.hips[0] = 0.24; p.hips[2] = w * 0.1; p.hips[1] = w * 0.14; p.spine[0] = 0.24; p.chest[0] = 0.18; p.chest[1] = -w * 0.22; p.neck[0] = -0.2; p.head[0] = -0.32;
    p.legL[0] = -0.95 + b * 1.0; p.shinL[0] = 1.05 - b * 0.45; p.legL[2] = 0.12 + b * 0.32; p.footL[0] = -0.3 + b * 0.5;
    p.legR[0] = -0.95 + a * 1.0; p.shinR[0] = 1.05 - a * 0.45; p.legR[2] = -0.12 - a * 0.32; p.footR[0] = -0.3 + a * 0.5;
    for (const [arm, fore, s] of ARMS) { p[arm][0] = 0.75 + w * s * 0.35; p[arm][2] = s * 0.5; p[fore][0] = -0.35; }
  }

  private swim(t: number, speed: number) {
    const p = this.pose, k = smoothstep(1, 5, speed), f = t * 5;
    p.hips[0] = 0.12 + k * 0.7; p.spine[0] = 0.1; p.neck[0] = -0.15 * k; p.head[0] = -0.1 - k * 0.45;
    for (const [leg, shin, foot, off] of LEGS) { p[leg][0] = -0.25 + Math.sin(f + off) * 0.4; p[shin][0] = 0.5 + Math.cos(f + off) * 0.3; p[foot][0] = 0.6; }
    for (const [arm, fore, s] of ARMS) {
      const c = t * 3.2 + (s > 0 ? 0 : Math.PI);
      p[arm][0] = lerp(-0.7, -1.6 + Math.sin(c) * 0.9, k); p[arm][2] = s * lerp(0.75 + Math.sin(t * 2.6) * 0.25, 0.35 + Math.cos(c) * 0.25, k); p[fore][0] = -0.35;
    }
  }

  private glide(t: number) {
    const p = this.pose, w = Math.sin(t * 6) * 0.05;
    p.hips[0] = 0.55; p.spine[0] = 0.12; p.neck[0] = -0.2; p.head[0] = -0.4;
    for (const [arm, fore, s] of ARMS) { p[arm][2] = s * (1.35 + w); p[arm][0] = 0.3; p[fore][0] = -0.15; p[fore][2] = s * 0.12; }
    p.legL[0] = 0.12 + w; p.shinL[0] = 0.4; p.footL[0] = 0.7; p.legR[0] = 0.3 - w; p.shinR[0] = 0.55; p.footR[0] = 0.7;
  }

  private air(vy: number, t: number) {
    const p = this.pose, up = smoothstep(-4, 6, vy), w = Math.sin(t * 13) * 0.05 * (1 - up);
    p.hips[0] = 0.12; p.spine[0] = lerp(0.02, 0.16, up); p.head[0] = lerp(0.12, -0.25, up);
    p.legL[0] = lerp(-0.55, -1.15, up); p.shinL[0] = lerp(0.75, 1.5, up); p.footL[0] = 0.35;
    p.legR[0] = lerp(-0.15, 0.3, up); p.shinR[0] = lerp(0.5, 0.45, up); p.footR[0] = 0.5;
    for (const [arm, fore, s] of ARMS) { p[arm][2] = s * lerp(1.05 + w, 0.45, up); p[arm][0] = lerp(-0.25, 0.85, up); p[fore][0] = -0.5; }
  }

  private victory(t: number) {
    const p = this.pose, b = Math.sin(t * 3);
    this.idle(t);
    p.armR[0] = -2.75 + b * 0.05; p.armR[2] = -0.25; p.foreR[0] = -0.2; p.armL[0] = 0.35; p.armL[2] = 0.6; p.foreL[0] = -1.5;
    p.chest[0] = -0.14; p.head[0] = -0.25; p.head[1] = -0.15;
  }

  private tail(t: number, speed: number, motion: Motion) {
    const run = smoothstep(4, 13, speed), lift = motion === 'swim' ? 0.05 : motion === 'glide' ? -0.02 : 0.09 * run;
    TAILS.forEach((b, i) => {
      this.pose[b][1] = Math.sin(t * lerp(1.7, 8, run) - i * 0.62) * lerp(0.11, 0.08, run) * (0.5 + i * 0.13) + this.turn * 0.1;
      // Undo the forward lean of the hips so that the tail balances the body.
      this.pose[b][0] = lift + Math.sin(t * 1.2 - i * 0.4) * 0.025 + (i === 0 ? this.pose.hips[0] * 0.8 : 0);
    });
  }

  private casting(dt: number) {
    if (!this.cast) return;
    this.castAge += dt / CAST_TIME[this.cast];
    if (this.castAge >= 1) { this.cast = null; return; }
    // a runs 0..1 over the pose; t is in seconds, to meet the effect's own timing.
    const a = this.castAge, t = a * CAST_TIME[this.cast], w = smoothstep(0, 0.12, a) * (1 - smoothstep(0.74, 1, a));
    const set = (b: BoneName, x: number, y: number, z: number) => { const q = this.pose[b]; q[0] = lerp(q[0], x, w); q[1] = lerp(q[1], y, w); q[2] = lerp(q[2], z, w); };
    switch (this.cast) {
      case 'surge': { // Draw the water up in a slow scoop, then drive it out with both palms.
        const draw = smoothstep(0.05, 0.95, t), go = smoothstep(0.98, 1.2, t), sway = Math.sin(t * 6) * 0.12 * (1 - go);
        for (const [arm, fore, s] of ARMS) { set(arm, lerp(lerp(0.5, -2.5, draw), -1.55, go) + sway * s, 0, s * lerp(lerp(0.9, 0.5, draw), 0.14, go)); set(fore, lerp(-0.7, -0.06, go), 0, 0); }
        set('chest', lerp(lerp(0.4, -0.3, draw), 0.3, go), 0, 0); set('spine', lerp(lerp(0.2, -0.1, draw), 0.24, go), 0, 0); break;
      }
      case 'gale': { // Turns, slowly then fast, arms opening as the wind takes hold.
        const open = smoothstep(0.1, 0.7, t);
        for (const [arm, fore, s] of ARMS) { set(arm, -0.3 * open, 0, s * lerp(0.5, 1.6, open)); set(fore, lerp(-1.3, -0.1, open), 0, 0); }
        this.pose.hips[1] += smoothstep(0, 1, a) ** 1.3 * Math.PI * 6; break;
      }
      case 'frost': { // A palm planted on the ground, and held there while the frost runs.
        const slam = smoothstep(0.24, 0.4, t);
        set('spine', 0.6 * slam, 0, 0); set('chest', lerp(-0.25, 0.45, slam), 0.3, 0); set('armR', lerp(-2.8, -0.85, slam), 0, -0.15); set('foreR', -0.12, 0, 0);
        set('armL', lerp(0.2, 1, slam), 0, 0.6); set('head', -0.5 * slam, 0, 0);
        for (const [leg, shin, foot] of LEGS) { set(leg, -1.15 * slam, 0, 0); set(shin, 1.7 * slam, 0, 0); set(foot, -0.5 * slam, 0, 0); }
        break;
      }
      case 'bolt': { // Reach for the cloud, shaking with the charge, then bring the arm down with the stroke.
        const down = smoothstep(1.3, 1.42, t), shake = Math.sin(t * 70) * 0.04 * smoothstep(0.2, 1.2, t) * (1 - down);
        set('armR', lerp(-2.95, -1.5, down) + shake, 0, -0.08 + shake); set('foreR', -0.06, 0, 0); set('armL', 0.5, 0, 0.55); set('foreL', -1.2, 0, 0);
        set('chest', lerp(-0.22, 0.25, down), lerp(-0.35, 0.15, down), 0); set('head', lerp(-0.45, -0.1, down), 0, 0); break;
      }
    }
  }
}
const UP = new Vector3(0, 1, 0);
const palm = new Vector3(), v = new Vector3(), n = new Vector3(), back = new Vector3(), anchor = new Vector3(), core = new Vector3(), q1 = new Quaternion(), eu = new Euler(0, 0, 0, 'YXZ');
