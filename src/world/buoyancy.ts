import { Vector3 } from 'three';
import { clamp } from '../core/math';
import type { Actor } from '../physics';
import { iceRise, type Living } from './living';
import type { Sea } from './sea';

const GRAVITY = 18;
const p = new Vector3(), arm = new Vector3(), impulse = new Vector3();

/**
 * Pushes an actor up at each of its float points according to how deep that point sits below the same wave
 * surface that is drawn. Offset points give righting torque, so bodies tilt with the waves on their own.
 */
export function applyBuoyancy(actor: Actor, sea: Sea, dt: number, living?: Living) {
  const { body, floats } = actor, n = floats.length;
  if (!n) return;
  const t = body.translation(), q = body.rotation(), v = body.linvel(), w = body.angvel(), m = body.mass();
  const ice = living?.iceAt(t.x, t.z) ?? 0;
  if (ice > 0.35) {
    // On top of ice it rests and slides; caught in it, it is held fast.
    const top = sea.sample(t.x, t.z).y + iceRise(ice), sunk = top - (t.y - actor.draft * 0.45);
    if (t.y > top + 0.05) {
      if (sunk > 0) {
        const drag = Math.min(1, 1.2 * dt);
        body.applyImpulse({ x: -v.x * m * drag, y: m * dt * Math.min(180, sunk * 260 - Math.min(0, v.y) * 22), z: -v.z * m * drag }, true);
        body.setAngularDamping(3);
      }
      actor.wet = 0;
      return;
    }
    const hold = Math.min(1, 7 * ice * dt);
    body.applyImpulse({ x: -v.x * m * hold, y: 0, z: -v.z * m * hold }, true);
    body.applyTorqueImpulse({ x: -w.x * m * 0.15 * hold, y: -w.y * m * 0.15 * hold, z: -w.z * m * 0.15 * hold }, true);
  }
  let wet = 0;
  for (const f of floats) {
    arm.copy(f).applyQuaternion(q as never);
    p.set(t.x + arm.x, t.y + arm.y, t.z + arm.z);
    const s = sea.sample(p.x, p.z);
    const sub = clamp((s.y - p.y) / actor.draft + 0.5, 0, 1);
    if (sub <= 0) continue;
    wet += sub / n;
    const vx = v.x + w.y * arm.z - w.z * arm.y, vy = v.y + w.z * arm.x - w.x * arm.z, vz = v.z + w.x * arm.y - w.y * arm.x;
    const lift = GRAVITY * actor.buoyancy * sub, k = (m / n) * dt;
    // Water resists motion relative to itself, so surges carry bodies along.
    impulse.set(
      (lift * s.nx * 0.45 + (s.pushX - vx) * 2.1 * sub) * k,
      (lift - vy * 3.4 * sub) * k,
      (lift * s.nz * 0.45 + (s.pushZ - vz) * 2.1 * sub) * k);
    body.applyImpulseAtPoint(impulse, p, true);
  }
  actor.wet = wet;
  body.setAngularDamping(0.4 + wet * 1.6);
}
