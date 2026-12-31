import { PerspectiveCamera, Vector3 } from 'three';
import type { Physics } from '../physics';
import { terrainHeight } from '../world/layout';
import type { Sea } from '../world/sea';
import { angleDelta, clamp, damp, lerp } from './math';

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

  constructor(private physics: Physics, private sea: Sea) {}

  resize(w: number, h: number) {
    this.camera.aspect = w / h;
    // Portrait screens need a taller lens to keep the same sense of space.
    this.fov = w < h ? 72 : 60;
    this.camera.updateProjectionMatrix();
  }

  snap(target: Vector3, yaw: number) { this.focus.copy(target); this.yaw = yaw; this.pitch = 0.26; }

  /** Rotates screen-space stick input into world space. */
  toWorld(x: number, y: number) {
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw);
    return { x: -s * y + c * x, z: -c * y - s * x };
  }
  /** Horizontal view direction. */
  forward(out: Vector3) { return out.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)); }

  update(dt: number, target: Vector3, velocity: Vector3, look: { x: number; y: number }, lookIdle: number) {
    this.clock += dt;
    this.yaw -= look.x * 0.0052;
    this.pitch = clamp(this.pitch + look.y * 0.0042, -0.35, 1.15);
    const speed = Math.hypot(velocity.x, velocity.z);
    if (lookIdle > 0.9 && speed > 2) {
      const behind = Math.atan2(-velocity.x, -velocity.z), d = angleDelta(this.yaw, behind);
      // Running at the camera should not spin it, so the pull vanishes near 180 degrees.
      this.yaw += Math.sin(d) * Math.min(1, speed / 12) * 1.5 * dt;
      this.pitch = lerp(this.pitch, 0.24, damp(0.7, dt));
    }
    this.focus.x = lerp(this.focus.x, target.x, damp(16, dt));
    this.focus.z = lerp(this.focus.z, target.z, damp(16, dt));
    this.focus.y = lerp(this.focus.y, target.y + 0.95, damp(8, dt));

    const cp = Math.cos(this.pitch);
    this.dir.set(Math.sin(this.yaw) * cp, Math.sin(this.pitch), Math.cos(this.yaw) * cp);
    const want = 6.6 + speed * 0.09;
    const hit = this.physics.ray(this.focus, this.dir, want + 0.4, 'terrain', 'solid');
    const free = hit === null ? want : Math.max(1.2, hit - 0.35);
    this.distance = free < this.distance ? lerp(this.distance, free, damp(24, dt)) : lerp(this.distance, free, damp(3, dt));

    const cam = this.camera;
    cam.position.copy(this.focus).addScaledVector(this.dir, this.distance);
    const floor = Math.max(terrainHeight(cam.position.x, cam.position.z) + 0.4, this.sea.sample(cam.position.x, cam.position.z).y + 0.7);
    if (cam.position.y < floor) cam.position.y = floor;
    cam.lookAt(this.focus);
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
