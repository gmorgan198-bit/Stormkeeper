import { PerspectiveCamera, Vector3 } from 'three';
import type { Physics } from '../physics';
import { terrainHeight } from '../world/layout';
import type { Sea } from '../world/sea';
import { angleDelta, clamp, damp, lerp, smoothstep } from './math';

/** Third-person camera: drag to look, drifts behind the player when left alone. */
export class FollowCamera {
  camera = new PerspectiveCamera(62, 1, 0.1, 1200);
  yaw = 0;
  pitch = 0.26;
  shake = 0;
  private distance = 7;
  private focus = new Vector3();
  private dir = new Vector3();
  private clock = 0;
  private fov = 62;
  private lift = 8;
  /** How far the view has stepped aside to show what leaves the hand. */
  private side = 0;
  /** Drifts round behind you when the view is left alone. */
  follow = true;
  /** How far back the view sits: 1 is normal. */
  zoom = 1;
  /** Steps back to take in more of the world. */
  private back = 1;
  private turnTo: number | null = null;

  constructor(private physics: Physics, private sea: Sea) {}

  resize(w: number, h: number) {
    this.camera.aspect = w / h;
    // Portrait screens need a taller lens to keep the same sense of space.
    this.fov = w < h ? 72 : 60;
    this.camera.updateProjectionMatrix();
  }

  snap(target: Vector3, yaw: number) { this.focus.copy(target); this.yaw = yaw; this.pitch = 0.26; this.turnTo = null; }

  /** Swings round behind a body facing this way. */
  recentre(facing: number) { this.turnTo = facing + Math.PI; }

  /** Rotates screen-space stick input into world space. */
  toWorld(x: number, y: number) {
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw);
    return { x: -s * y + c * x, z: -c * y - s * x };
  }
  /** Horizontal view direction. */
  forward(out: Vector3) { return out.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)); }

  update(dt: number, position: Vector3, velocity: Vector3, look: { x: number; y: number }, lookIdle: number, airborne = false, target: Vector3 | null = null, dip = 0, aiming = false, wide = false) {
    this.clock += dt;
    this.yaw -= look.x * 0.0052;
    this.pitch = clamp(this.pitch + look.y * 0.0042, -0.35, 1.15);
    const speed = Math.hypot(velocity.x, velocity.z);
    if (look.x || look.y || target) this.turnTo = null;
    if (this.turnTo !== null) {
      const d = angleDelta(this.yaw, this.turnTo);
      this.yaw += d * damp(11, dt);
      this.pitch = lerp(this.pitch, 0.26, damp(8, dt));
      if (Math.abs(d) < 0.02) this.turnTo = null;
    } else if (target) {
      // Keeps what you are fighting ahead, gently enough that a thumb can overrule it.
      const dx = target.x - position.x, dz = target.z - position.z, d = Math.hypot(dx, dz);
      if (d > 2 && lookIdle > 0.25) { this.yaw += angleDelta(this.yaw, Math.atan2(-dx, -dz)) * damp(2.8, dt); this.pitch = lerp(this.pitch, clamp(0.3 - (target.y - position.y) / (d + 6), 0, 0.5), damp(1.6, dt)); }
    } else if (this.follow && lookIdle > 0.6 && speed > 2) {
      const behind = Math.atan2(-velocity.x, -velocity.z), d = angleDelta(this.yaw, behind);
      // Running at the camera should not spin it, so the pull vanishes near 180 degrees.
      this.yaw += Math.sin(d) * Math.min(1, speed / 12) * 2.1 * dt;
      this.pitch = lerp(this.pitch, 0.24, damp(0.7, dt));
    }
    this.focus.x = lerp(this.focus.x, position.x, damp(16, dt));
    this.focus.z = lerp(this.focus.z, position.z, damp(16, dt));
    // In the air the view follows the height lazily, so a hop reads as a hop. A long fall catches it up.
    const want0 = position.y + 0.95 - Math.max(0, dip) * 0.35, gap = Math.abs(want0 - this.focus.y);
    this.lift = lerp(this.lift, airborne ? lerp(2.6, 9, smoothstep(1.2, 3.6, gap)) : 7.5, damp(7, dt));
    this.focus.y = lerp(this.focus.y, want0, damp(this.lift, dt));

    const cp = Math.cos(this.pitch);
    this.dir.set(Math.sin(this.yaw) * cp, Math.sin(this.pitch), Math.cos(this.yaw) * cp);
    this.back = lerp(this.back, wide ? 1.3 : 1, damp(wide ? 2.5 : 1.6, dt));
    const want = ((target ? 7.8 : 6.8) + speed * 0.09) * this.zoom * this.back;
    const hit = this.physics.ray(this.focus, this.dir, want + 0.4, 'terrain', 'solid');
    const free = hit === null ? want : Math.max(1.2, hit - 0.35);
    this.distance = free < this.distance ? lerp(this.distance, free, damp(24, dt)) : lerp(this.distance, free, damp(3, dt));

    const cam = this.camera;
    cam.position.copy(this.focus).addScaledVector(this.dir, this.distance);
    const floor = Math.max(terrainHeight(cam.position.x, cam.position.z) + 0.4, this.sea.sample(cam.position.x, cam.position.z).y + 0.7);
    if (cam.position.y < floor) cam.position.y = floor;
    this.side = lerp(this.side, aiming ? 1.35 : 0, damp(aiming ? 5 : 3, dt));
    right.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw)).multiplyScalar(this.side * Math.min(1, this.distance / 5));
    cam.position.add(right);
    // Looks over the keeper's head at the work in hand.
    const over = (this.back - 1) / 0.3, free2 = Math.min(1, this.distance / 5) * over;
    cam.position.y += 1.5 * free2;
    cam.lookAt(look0.copy(this.focus).add(right).addScaledVector(ahead.set(-Math.sin(this.yaw), 0.05, -Math.cos(this.yaw)), 5 * free2));
    this.shake = Math.max(0, this.shake - dt * 1.6);
    if (this.shake > 0) {
      const a = this.shake * this.shake * 0.35, t = this.clock * 38;
      cam.position.x += Math.sin(t) * a; cam.position.y += Math.sin(t * 1.31 + 2) * a;
      cam.rotateZ(Math.sin(t * 0.83) * a * 0.06);
    }
    const fov = this.fov + clamp(speed - 8, 0, 14) * 0.7;
    if (Math.abs(cam.fov - fov) > 0.02) { cam.fov = lerp(cam.fov, fov, damp(4, dt)); cam.updateProjectionMatrix(); }
  }
}
const ahead = new Vector3(), right = new Vector3(), look0 = new Vector3();
