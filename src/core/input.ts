import { clamp } from './math';

export type PowerId = 'surge' | 'gale' | 'frost' | 'bolt' | 'ember' | 'star';
export const POWER_IDS: PowerId[] = ['surge', 'gale', 'frost', 'bolt', 'ember', 'star'];

/** Analogue stick value from a drag, with a dead zone and a unit-circle clamp. */
export function stickValue(dx: number, dy: number, radius: number, dead = 0.12) {
  const len = Math.hypot(dx, dy);
  const m = clamp((len / radius - dead) / (1 - dead), 0, 1);
  return len < 1e-6 ? { x: 0, y: 0 } : { x: (dx / len) * m, y: (dy / len) * m };
}

const STICK_RADIUS = 56;
/** Seconds the burst control must be held for the great power. */
export const HOLD = 0.45;

/** Touch, mouse and keyboard merged into one state that the game reads each frame. */
export class Input {
  /** x: right, y: forward. Length 0..1. */
  move = { x: 0, y: 0 };
  jumpHeld = false;
  lookIdle = 10;
  enabled = false;
  private lookX = 0;
  private lookY = 0;
  private jumpQueued = false;
  /** The cast control is down. */
  castHeld = false;
  /** An element chosen from the keyboard, waiting to be taken. */
  private chosen: PowerId | null = null;
  private burstAt = -1;
  private burst: 'tap' | 'big' | null = null;
  private lock = false;
  /** Seconds left in which a dodge pressed a little early still counts. */
  private dodge = 0;
  /** How fast the view follows the finger. */
  lookSpeed = 1;
  private clock = 0;
  private keys = new Set<string>();
  private stickId = -1;
  private lookId = -1;
  private origin = { x: 0, y: 0 };
  private last = { x: 0, y: 0 };
  private touch = { x: 0, y: 0 };

  constructor(surface: HTMLElement, private stickEl: HTMLElement, private knobEl: HTMLElement) {
    surface.addEventListener('pointerdown', (e) => this.down(e, surface));
    surface.addEventListener('pointermove', (e) => this.moved(e));
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
      surface.addEventListener(type, (e) => this.up(e));
    }
    document.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('keydown', (e) => {
      if (e.repeat || !this.enabled) return;
      this.keys.add(e.code);
      if (e.code === 'Space') { this.pressJump(true); e.preventDefault(); }
      const n = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6'].indexOf(e.code);
      if (n >= 0) this.chosen = POWER_IDS[n]!;
      if (e.code === 'KeyF') this.pressCast(true);
      if (e.code === 'KeyE') this.pressBurst(true);
      if (e.code === 'ShiftLeft' || e.code === 'ShiftRight' || e.code === 'KeyQ') this.pressDodge();
      if (e.code === 'KeyR' || e.code === 'Tab') { this.pressLock(); e.preventDefault(); }
    });
    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      if (e.code === 'Space') this.pressJump(false);
      if (e.code === 'KeyF') this.pressCast(false);
      if (e.code === 'KeyE') this.pressBurst(false);
    });
    window.addEventListener('blur', () => this.reset());
  }

  reset() {
    this.keys.clear();
    this.stickId = this.lookId = -1;
    this.touch.x = this.touch.y = 0;
    this.jumpHeld = this.jumpQueued = false;
    this.castHeld = this.lock = false; this.dodge = 0; this.burstAt = -1; this.burst = this.chosen = null;
    this.stickEl.classList.remove('active');
  }

  private down(e: PointerEvent, surface: HTMLElement) {
    if (!this.enabled) return;
    try { surface.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
    const mouse = e.pointerType === 'mouse';
    if (!mouse && e.clientX < innerWidth * 0.45 && this.stickId < 0) {
      this.stickId = e.pointerId;
      this.origin = { x: e.clientX, y: e.clientY };
      this.stickEl.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`;
      this.stickEl.classList.add('active');
      this.setStick(0, 0);
    } else if (this.lookId < 0) {
      this.lookId = e.pointerId;
      this.last = { x: e.clientX, y: e.clientY };
    }
  }

  private moved(e: PointerEvent) {
    if (e.pointerId === this.stickId) {
      let dx = e.clientX - this.origin.x, dy = e.clientY - this.origin.y;
      const len = Math.hypot(dx, dy);
      // The base trails a thumb that drifts past the rim, so direction changes stay quick.
      if (len > STICK_RADIUS * 1.35) {
        const pull = (len - STICK_RADIUS * 1.35) / len;
        this.origin.x += dx * pull; this.origin.y += dy * pull;
        dx = e.clientX - this.origin.x; dy = e.clientY - this.origin.y;
        this.stickEl.style.transform = `translate(${this.origin.x}px, ${this.origin.y}px)`;
      }
      this.setStick(dx, dy);
    } else if (e.pointerId === this.lookId) {
      this.lookX += e.clientX - this.last.x;
      this.lookY += e.clientY - this.last.y;
      this.last = { x: e.clientX, y: e.clientY };
      this.lookIdle = 0;
    }
  }

  private up(e: PointerEvent) {
    if (e.pointerId === this.stickId) {
      this.stickId = -1;
      this.setStick(0, 0);
      this.stickEl.classList.remove('active');
    } else if (e.pointerId === this.lookId) this.lookId = -1;
  }

  private setStick(dx: number, dy: number) {
    const v = stickValue(dx, dy, STICK_RADIUS);
    this.touch.x = v.x; this.touch.y = -v.y;
    const len = Math.hypot(dx, dy) || 1, k = Math.min(1, STICK_RADIUS / len);
    this.knobEl.style.transform = `translate(${dx * k}px, ${dy * k}px)`;
  }

  pressJump(down: boolean) {
    if (!this.enabled) return;
    this.jumpHeld = down;
    if (down) this.jumpQueued = true;
  }
  pressCast(down: boolean) { this.castHeld = down && this.enabled; }
  /** A tap is a burst. Held until the ring fills, it is the great power. */
  pressBurst(down: boolean) {
    if (!this.enabled) return;
    if (down) this.burstAt = this.clock; else if (this.burstAt >= 0) { this.burstAt = -1; this.burst = 'tap'; }
  }
  /** How full the ring is, 0 to 1. */
  get charge() { return this.burstAt < 0 ? 0 : clamp((this.clock - this.burstAt - 0.12) / (HOLD - 0.12), 0, 1); }
  pressLock() { if (this.enabled) this.lock = true; }
  pressDodge() { if (this.enabled) this.dodge = 0.16; }
  choose(id: PowerId) { if (this.enabled) this.chosen = id; }
  /** Looking about with a finger that started on a button. */
  drag(dx: number, dy: number) { this.lookX += dx; this.lookY += dy; this.lookIdle = 0; }

  /** Call once per frame before reading move. */
  poll(dt: number) {
    this.lookIdle += dt; this.clock += dt; this.dodge -= dt;
    if (this.burstAt >= 0 && this.clock - this.burstAt >= HOLD) { this.burstAt = -1; this.burst = 'big'; }
    const k = (a: string, b: string) => (this.keys.has(a) || this.keys.has(b) ? 1 : 0);
    let x = k('KeyD', 'ArrowRight') - k('KeyA', 'ArrowLeft') + this.touch.x;
    let y = k('KeyW', 'ArrowUp') - k('KeyS', 'ArrowDown') + this.touch.y;
    const len = Math.hypot(x, y);
    if (len > 1) { x /= len; y /= len; }
    this.move.x = x; this.move.y = y;
  }
  takeLook() { const v = { x: this.lookX * this.lookSpeed, y: this.lookY * this.lookSpeed }; this.lookX = this.lookY = 0; return v; }
  takeJump() { const v = this.jumpQueued; this.jumpQueued = false; return v; }
  takeBurst() { const v = this.burst; this.burst = null; return v; }
  takeChoice() { const v = this.chosen; this.chosen = null; return v; }
  get wantsDodge() { return this.dodge > 0; }
  dodged() { this.dodge = 0; }
  takeLock() { const v = this.lock; this.lock = false; return v; }
}
