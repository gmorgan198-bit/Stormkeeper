import { Vector3 } from 'three';
import { angleDelta, clamp, damp } from './core/math';
import { RAPIER, groups, rayGroups, type Physics } from './physics';
import { lavaAt, keepInWorld, terrainHeight } from './world/layout';
import type { Living } from './world/living';
import type { Sea } from './world/sea';

export type Motion = 'ground' | 'air' | 'glide' | 'skim' | 'swim';

const HALF = 0.55, RADIUS = 0.35;
/** Body centre to foot sole. */
export const FOOT = HALF + RADIUS + 0.02;
const RUN = 13, SKIM = 17, SWIM = 5.2, SKIM_MIN = 6.5;
const JUMP = 9.6, FALL_CAP = 19;
/** Pull in m/s²: firm on the way up, light around the top, gentle on the way down. */
export const GRAVITY = 20;
const DESCENT = 16.5, APEX = 9, CUT = 30;

/** What the second jump does: how high, how hard it throws you forward, and how many you get. */
export interface AirJump { up: number; dash: number; count: number }

/** Seconds a dodge lasts, how long of that nothing can touch you, and how soon you can go again. */
export const DODGE = 0.44, SAFE = 0.34, DODGE_WAIT = 0.85;
const DODGE_SPEED = 20.5;

/** Kinematic character: runs, double-jumps, glides, and skims over water at speed. */
export class Player {
  position = new Vector3();
  velocity = new Vector3();
  facing = Math.PI;
  motion: Motion = 'air';
  /** Set for one frame after the matching event. */
  events = { jumped: 0, landed: 0, splashed: 0 };
  collider: RAPIER.Collider;
  body: RAPIER.RigidBody;
  /** Pushes from powers and waves; fades by itself. */
  impulse = new Vector3();
  speedScale = 1;
  /** Direction the body holds while it aims, or null to follow the feet. */
  aim: number | null = null;
  airJump: AirJump = { up: 1, dash: 0, count: 1 };
  /** Standing on ice: quick, and a little slow to turn or stop. */
  slip = false;
  /** Seconds left of a dodge, and until the next. */
  rolling = 0;
  dodgeWait = 0;
  private way = { x: 0, z: 0 };
  private airDodge = true;
  private control: RAPIER.KinematicCharacterController;
  private prev = new Vector3();
  private cur = new Vector3();
  private jumps = 0;
  private coyote = 0;
  /** Rising from something other than a jump, so letting go of the button does not cut it short. */
  private thrown = false;
  private buffer = 0;
  private lastSea = 0;
  private jumpHeld = false;
  private wish = { x: 0, z: 0, m: 0 };

  constructor(private physics: Physics, private sea: Sea, private living: Living, spawn: Vector3) {
    this.body = physics.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased());
    this.collider = physics.world.createCollider(
      RAPIER.ColliderDesc.capsule(HALF, RADIUS).setCollisionGroups(groups('player')).setFriction(0.2), this.body);
    this.control = physics.world.createCharacterController(0.02);
    this.control.enableAutostep(0.45, 0.2, false);
    this.control.enableSnapToGround(0.4);
    this.control.setMaxSlopeClimbAngle((52 * Math.PI) / 180);
    this.control.setMinSlopeSlideAngle((58 * Math.PI) / 180);
    this.control.setApplyImpulsesToDynamicBodies(true);
    this.control.setCharacterMass(2.5);
    this.place(spawn);
    physics.onStep.push((dt) => this.step(dt));
  }

  place(p: Vector3) {
    this.cur.copy(p); this.prev.copy(p); this.position.copy(p);
    this.velocity.set(0, 0, 0); this.impulse.set(0, 0, 0); this.rolling = this.dodgeWait = 0; this.airDodge = true;
    this.body.setTranslation(p, true);
  }

  /** Per-frame intent, in world space. */
  setIntent(x: number, z: number, jump: boolean, held: boolean) {
    this.wish.x = x; this.wish.z = z; this.wish.m = Math.hypot(x, z);
    if (jump) this.buffer = 0.14;
    this.jumpHeld = held;
  }

  /** Centre of the body in simulation space. */
  get center() { return this.cur; }
  get speed() { return Math.hypot(this.velocity.x, this.velocity.z); }
  get onWater() { return this.motion === 'skim' || this.motion === 'swim'; }

  /** Nothing can touch it in the first part of a dodge. */
  get slippery() { return this.rolling > DODGE - SAFE; }
  /** Throws itself out of the way, towards x, z (a unit vector). One in the air, then not again until it lands. */
  dodge(x: number, z: number) {
    const aloft = this.motion === 'air' || this.motion === 'glide';
    if (this.dodgeWait > 0 || (aloft && !this.airDodge)) return false;
    if (aloft) { this.airDodge = false; this.velocity.y = Math.max(this.velocity.y, 2.5); this.motion = 'air'; }
    this.rolling = DODGE; this.dodgeWait = DODGE_WAIT; this.way.x = x; this.way.z = z;
    return true;
  }

  launch(up: number) { this.velocity.y = Math.max(this.velocity.y, up); this.motion = 'air'; this.coyote = 0; this.jumps = 1; this.thrown = true; }

  private step(dt: number) {
    const v = this.velocity, p = this.cur;
    this.prev.copy(p);
    const s = this.sea.sample(p.x, p.z);
    const seaRise = clamp((s.y - this.lastSea) / dt, -14, 14);
    this.lastSea = s.y;
    const pushX = s.pushX, pushZ = s.pushZ, seaY = s.y;
    const foot = p.y - FOOT;
    const ice = this.living.footing(p.x, p.z, seaY), onIce = ice !== null && ice > terrainHeight(p.x, p.z);
    const overWater = !onIce && seaY > terrainHeight(p.x, p.z) + 0.25;
    const wasAir = this.motion === 'air' || this.motion === 'glide';
    const grounded = this.motion === 'ground';
    const touching = overWater && foot < seaY + (this.motion === 'skim' ? 0.35 : 0.05) && !(wasAir && v.y > seaRise + 1) && !grounded;
    const water = touching || (grounded && overWater && foot < seaY - 0.75);

    // Horizontal control
    const speed = this.speed;
    const wading = grounded && foot < seaY - 0.3;
    let max = RUN * this.speedScale, accel = 62;
    if (water) {
      const quick = speed > SKIM_MIN || (wasAir && speed > 4);
      max = quick ? SKIM * this.speedScale : SWIM + 3.5 * this.wish.m; accel = quick ? 30 : 16;
    } else if (!grounded) accel = 30;
    else if (wading) max *= 0.75;
    if (this.slip) { accel = 34; max *= 1.12; }
    // Squared response gives fine control near the centre of the stick.
    const m = this.wish.m, k = m > 0 ? (max * (0.35 * m + 0.65 * m * m)) / m : 0;
    const tx = this.wish.x * k, tz = this.wish.z * k;
    const dx = tx - v.x, dz = tz - v.z, d = Math.hypot(dx, dz);
    const a = (m > 0.05 ? accel : this.slip ? 11 : grounded ? 48 : water ? 10 : 8) * dt;
    if (d > 0) { const f = Math.min(1, a / d); v.x += dx * f; v.z += dz * f; }

    // A dodge sets its own pace: quick out, easing into a run.
    this.dodgeWait -= dt;
    if (grounded || water) this.airDodge = true;
    if (this.rolling > 0) {
      const k = 1 - this.rolling / DODGE, pace = (DODGE_SPEED + (RUN * 0.8 - DODGE_SPEED) * k * k) * (wading || this.motion === 'swim' ? 0.72 : 1);
      v.x = this.way.x * pace; v.z = this.way.z * pace; this.rolling = Math.max(0, this.rolling - dt);
    }

    // Vertical motion
    this.buffer -= dt; this.coyote -= dt;
    if (grounded || water) { this.coyote = 0.12; this.jumps = 0; }
    if (this.buffer > 0 && (this.coyote > 0 || this.jumps < 1 + this.airJump.count)) {
      const first = this.coyote > 0;
      this.jumps = first ? 1 : Math.max(2, this.jumps + 1);
      v.y = JUMP * (first ? 1 : this.airJump.up) + (water ? Math.max(0, seaRise * 0.5) : 0);
      this.buffer = 0; this.coyote = 0;
      this.motion = 'air'; this.events.jumped = this.jumps; this.thrown = false;
      if (!first && this.airJump.dash) { const on = this.wish.m > 0.1, a = on ? Math.atan2(this.wish.x, this.wish.z) : this.facing; this.impulse.x += Math.sin(a) * this.airJump.dash; this.impulse.z += Math.cos(a) * this.airJump.dash; }
    } else if (water) {
      const skim = speed > SKIM_MIN && !(this.rolling > 0 && this.motion === 'swim');
      if (wasAir) this.events.splashed = Math.max(this.events.splashed, Math.abs(v.y));
      if (skim) {
        v.y = seaRise + clamp((seaY - foot) * 11, -12, 16);
        this.motion = 'skim';
      } else {
        // Neutral depth leaves the shoulders above the surface.
        const depth = seaY - (p.y + 0.35);
        v.y += (Math.min(depth, 1.8) * 26 + (seaRise - v.y) * 7) * dt;
        this.motion = 'swim';
      }
    } else {
      const glide = this.jumpHeld && v.y < -1 && !grounded && this.rolling <= 0;
      const float = this.jumpHeld || this.thrown ? 1 - Math.min(1, Math.abs(v.y) / 3.2) : 0;
      const pull = this.rolling > 0 ? 7 : v.y > 0 ? (this.jumpHeld || this.thrown ? GRAVITY : CUT) : DESCENT;
      v.y -= (pull + (APEX - pull) * float) * dt;
      if (glide) v.y += (Math.max(v.y, -2.7) - v.y) * damp(9, dt);
      // The fall eases into its limit instead of hitting it.
      if (v.y < -FALL_CAP) v.y += (-FALL_CAP - v.y) * damp(6, dt);
      if (!grounded) this.motion = glide ? 'glide' : 'air';
    }

    // Waves carry whatever is on them; the world edge leans back.
    const drift = water ? (this.motion === 'swim' ? 1 : 0.45) : 0;
    const over = keepInWorld(p.x, p.z), len = Math.hypot(p.x, p.z) || 1;
    const move = scratch.set(
      (v.x + this.impulse.x + pushX * drift - (p.x / len) * over * 1.2) * dt,
      (v.y + this.impulse.y) * dt,
      (v.z + this.impulse.z + pushZ * drift - (p.z / len) * over * 1.2) * dt);
    this.impulse.multiplyScalar(Math.exp(-3.2 * dt));

    if (v.y > 0.5 || water) this.control.disableSnapToGround(); else this.control.enableSnapToGround(0.4);
    this.control.computeColliderMovement(this.collider, move, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, rayGroups('terrain', 'solid', 'prop'));
    const c = this.control.computedMovement();
    p.x += c.x; p.y += c.y; p.z += c.z;
    if (this.control.computedGrounded() && v.y <= 0.5 && !(water && foot < seaY - 0.75)) {
      if (wasAir) this.events.landed = Math.max(this.events.landed, -v.y);
      this.motion = 'ground'; v.y = -1.5;
    } else if (this.motion === 'ground') {
      this.motion = 'air';
      if (v.y < 0) v.y = 0;
    }
    // Ice carries weight like ground does, and lifts out whoever it forms around or who swims up to it.
    const under = this.living.footing(p.x, p.z, this.sea.sample(p.x, p.z).y);
    this.slip = false;
    if (under !== null && under > terrainHeight(p.x, p.z) && v.y <= 0.5) {
      const gap = p.y - FOOT - under;
      if (gap < (grounded ? 0.35 : 0.02)) {
        if (wasAir) this.events.landed = Math.max(this.events.landed, -v.y);
        p.y = gap < -0.4 ? Math.min(under + FOOT, p.y + 8 * dt) : under + FOOT;
        this.motion = 'ground'; v.y = -1.5; this.slip = lavaAt(p.x, p.z) === null;
      }
    } else if (this.motion === 'ground') this.slip = this.living.iceAt(p.x, p.z) > 0.6;
    if (v.y > 0 && c.y < move.y * 0.3) v.y = Math.min(v.y, 1);
    // Running into a wall sheds speed rather than storing it.
    if (Math.abs(c.x) < Math.abs(move.x) * 0.3) v.x *= 0.8;
    if (Math.abs(c.z) < Math.abs(move.z) * 0.3) v.z *= 0.8;

    const ground = terrainHeight(p.x, p.z);
    // Ground that rises takes along whoever stands on it.
    const sunk = ground + FOOT - p.y;
    if (sunk > 0.1 && sunk < 2.9) { p.y += Math.min(sunk, 14 * dt); if (v.y < 0) v.y = 0; }
    if (p.y < ground - 2 || !Number.isFinite(p.y)) { p.y = ground + 3; v.set(0, 0, 0); }
    this.body.setNextKinematicTranslation(p);
    if (this.aim !== null) this.facing += angleDelta(this.facing, this.aim) * damp(16, dt);
    else if (m > 0.1) this.facing += angleDelta(this.facing, Math.atan2(this.wish.x, this.wish.z)) * damp(11, dt);
  }

  /** Call after physics.update. */
  interpolate() { this.position.lerpVectors(this.prev, this.cur, this.physics.alpha); }
}
const scratch = new Vector3();
