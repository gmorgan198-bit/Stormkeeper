import { clamp } from './math';

export type PowerId = 'surge' | 'gale' | 'frost' | 'bolt';
export const POWER_IDS: PowerId[] = ['surge', 'gale', 'frost', 'bolt'];

/** Analogue stick value from a drag, with a dead zone and a unit-circle clamp. */
export function stickValue(dx: number, dy: number, radius: number, dead = 0.12) {
  const len = Math.hypot(dx, dy);
  const m = clamp((len / radius - dead) / (1 - dead), 0, 1);
  return len < 1e-6 ? { x: 0, y: 0 } : { x: (dx / len) * m, y: (dy / len) * m };
}

const STICK_RADIUS = 56;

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
  private powers: PowerId[] = [];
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
      const n = ['Digit1', 'Digit2', 'Digit3', 'Digit4'].indexOf(e.code);
      if (n >= 0) this.pressPower(POWER_IDS[n]!);
    });
    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      if (e.code === 'Space') this.pressJump(false);
    });
    window.addEventListener('blur', () => this.reset());
  }

  reset() {
    this.keys.clear();
    this.stickId = this.lookId = -1;
    this.touch.x = this.touch.y = 0;
    this.jumpHeld = this.jumpQueued = false;
    this.powers.length = 0;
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
  pressPower(p: PowerId) { if (this.enabled && this.powers.length < 2) this.powers.push(p); }

  /** Call once per frame before reading move. */
  poll(dt: number) {
    this.lookIdle += dt;
    const k = (a: string, b: string) => (this.keys.has(a) || this.keys.has(b) ? 1 : 0);
    let x = k('KeyD', 'ArrowRight') - k('KeyA', 'ArrowLeft') + this.touch.x;
    let y = k('KeyW', 'ArrowUp') - k('KeyS', 'ArrowDown') + this.touch.y;
    const len = Math.hypot(x, y);
    if (len > 1) { x /= len; y /= len; }
    this.move.x = x; this.move.y = y;
  }
  takeLook() { const v = { x: this.lookX, y: this.lookY }; this.lookX = this.lookY = 0; return v; }
  takeJump() { const v = this.jumpQueued; this.jumpQueued = false; return v; }
  takePower() { return this.powers.shift(); }
}
