import { clamp } from './math';
import { Twirl, readSwipe, type Dot, type Swipe } from './swipe';

export type PowerId = 'surge' | 'gale' | 'frost' | 'bolt' | 'ember' | 'star' | 'stone';
export const POWER_IDS: PowerId[] = ['surge', 'gale', 'frost', 'bolt', 'ember', 'star', 'stone'];

/** Analogue stick value from a drag, with a dead zone and a unit-circle clamp. */
export function stickValue(dx: number, dy: number, radius: number, dead = 0.12) {
  const len = Math.hypot(dx, dy);
  const m = clamp((len / radius - dead) / (1 - dead), 0, 1);
  return len < 1e-6 ? { x: 0, y: 0 } : { x: (dx / len) * m, y: (dy / len) * m };
}

/** The element one step round the wheel. */
export const stepElement = (id: PowerId, step: number): PowerId => POWER_IDS[(POWER_IDS.indexOf(id) + step + POWER_IDS.length) % POWER_IDS.length]!;

/** Standard gamepad button numbers. */
const PAD = { a: 0, b: 1, x: 2, y: 3, lb: 4, rb: 5, lt: 6, rt: 7, start: 9, r3: 11, up: 12, down: 13, left: 14, right: 15 };
const STICK_RADIUS = 56;
/** A press this short and still counts as a tap; two taps this close recentre the view. */
const TAP = 0.22, DOUBLE_TAP = 0.35;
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
  /** The open hand is down: take hold of the world. */
  shapeHeld = false;
  /** When the open hand went down. A tap takes something up, or throws it. */
  private handAt = -1;
  private handTap = false;
  /** Where the thing in hand is on the glass, in pixels, so that a finger can take hold of it. */
  zone: { x: number; y: number; r: number } | null = null;
  /** Something is in the air: a flick up or down on the view is meant for it. */
  flight = false;
  private grabId = -1;
  private grabAt = { x: 0, y: 0 };
  private dots: Dot[] = [];
  private seen: Dot[] = [];
  private twirl = new Twirl();
  private wound = 0;
  private rest = 0;
  private squeezeId = -1;
  private squeezeAt = { x: 0, y: 0 };
  private squeezed = 1;
  private swipe: Swipe | null = null;
  private flicked: 'up' | 'down' | null = null;
  private tapped: { x: number; y: number } | null = null;
  private cut = false;
  private back = false;
  private mixIn = false;
  /** When the left trigger went down, to tell a tap from a hold. */
  private gripAt = -1;
  /** An element chosen from the keyboard, waiting to be taken. */
  private chosen: PowerId | null = null;
  private burstAt = -1;
  private burst: 'tap' | 'big' | null = null;
  private lock = false;
  /** Seconds left in which a dodge pressed a little early still counts. */
  private dodge = 0;
  /** How fast the view follows the finger. */
  lookSpeed = 1;
  /** Up and down swapped. */
  invert = false;
  /** Above 1, the stick reaches full speed with less travel. */
  stickSense = 1;
  private pinchId = -1;
  private pinchAt = { x: 0, y: 0 };
  private pinched = 1;
  private tap = { at: 0, x: 0, y: 0 };
  private tappedAt = -1;
  private centre = false;
  private step = 0;
  private padMove = { x: 0, y: 0 };
  private padWas: boolean[] = [];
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
    surface.addEventListener('wheel', (e) => { if (!this.enabled) return; if (this.zone) this.squeezed *= Math.exp(-e.deltaY * 0.0012); else this.pinched *= Math.exp(e.deltaY * 0.0008); }, { passive: true });
    document.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('keydown', (e) => {
      if (e.repeat || !this.enabled) return;
      this.keys.add(e.code);
      if (e.code === 'Space') { this.pressJump(true); e.preventDefault(); }
      const n = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7'].indexOf(e.code);
      if (n >= 0) this.chosen = POWER_IDS[n]!;
      if (e.code === 'KeyF') this.pressCast(true);
      if (e.code === 'KeyE') this.pressBurst(true);
      if (e.code === 'KeyG') this.pressShape(true);
      if (e.code === 'KeyC') this.pressCut();
      if (e.code === 'KeyZ') this.pressBack();
      if (e.code === 'ShiftLeft' || e.code === 'ShiftRight' || e.code === 'KeyQ') this.pressDodge();
      if (e.code === 'KeyR' || e.code === 'Tab') { this.pressLock(); e.preventDefault(); }
    });
    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      if (e.code === 'Space') this.pressJump(false);
      if (e.code === 'KeyF') this.pressCast(false);
      if (e.code === 'KeyE') this.pressBurst(false);
      if (e.code === 'KeyG') this.pressShape(false);
    });
    window.addEventListener('blur', () => this.reset());
  }

  reset() {
    this.keys.clear();
    this.stickId = this.lookId = this.pinchId = this.grabId = this.squeezeId = -1; this.squeezed = 1; this.wound = 0; this.swipe = this.flicked = this.tapped = null; this.cut = this.back = this.mixIn = this.handTap = false; this.handAt = -1; this.dots.length = this.seen.length = 0;
    this.padMove.x = this.padMove.y = 0; this.pinched = 1; this.step = 0; this.centre = false; this.tappedAt = -1;
    this.touch.x = this.touch.y = 0;
    this.jumpHeld = this.jumpQueued = false;
    this.castHeld = this.shapeHeld = this.lock = false; this.gripAt = -1; this.dodge = 0; this.burstAt = -1; this.burst = this.chosen = null;
    this.stickEl.classList.remove('active');
  }

  private down(e: PointerEvent, surface: HTMLElement) {
    if (!this.enabled) return;
    try { surface.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
    const mouse = e.pointerType === 'mouse', z = this.zone;
    if (z && this.grabId < 0 && Math.hypot(e.clientX - z.x, e.clientY - z.y) < z.r) {
      this.grabId = e.pointerId; this.grabAt = { x: e.clientX, y: e.clientY }; this.dots = [{ x: e.clientX, y: e.clientY, t: e.timeStamp / 1000 }]; this.twirl.start(e.clientX, e.clientY); this.rest = 0;
    } else if (!mouse && z && this.grabId >= 0 && this.squeezeId < 0 && e.pointerId !== this.stickId && Math.hypot(e.clientX - this.grabAt.x, e.clientY - this.grabAt.y) < z.r * 3) {
      this.squeezeId = e.pointerId; this.squeezeAt = { x: e.clientX, y: e.clientY };
    } else if (!mouse && e.clientX < innerWidth * 0.45 && this.stickId < 0) {
      this.stickId = e.pointerId;
      this.origin = { x: e.clientX, y: e.clientY };
      this.stickEl.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`;
      this.stickEl.classList.add('active');
      this.setStick(0, 0);
    } else if (this.lookId < 0) {
      this.lookId = e.pointerId;
      this.last = { x: e.clientX, y: e.clientY };
      this.tap = { at: this.clock, x: e.clientX, y: e.clientY }; this.seen = [{ x: e.clientX, y: e.clientY, t: e.timeStamp / 1000 }];
    } else if (!mouse && this.pinchId < 0) {
      this.pinchId = e.pointerId;
      this.pinchAt = { x: e.clientX, y: e.clientY };
      this.tappedAt = -1; this.tap.at = -1;
    }
  }

  private moved(e: PointerEvent) {
    if (e.pointerId === this.grabId || e.pointerId === this.squeezeId) { this.handle(e); return; }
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
    } else if (this.pinchId >= 0 && (e.pointerId === this.lookId || e.pointerId === this.pinchId)) {
      // Two fingers on the view side zoom instead of turning.
      const before = Math.hypot(this.last.x - this.pinchAt.x, this.last.y - this.pinchAt.y);
      const at = e.pointerId === this.lookId ? this.last : this.pinchAt;
      at.x = e.clientX; at.y = e.clientY;
      const after = Math.hypot(this.last.x - this.pinchAt.x, this.last.y - this.pinchAt.y);
      if (before > 20 && after > 20) this.pinched *= before / after;
    } else if (e.pointerId === this.lookId) {
      this.lookX += e.clientX - this.last.x;
      this.lookY += e.clientY - this.last.y;
      this.last = { x: e.clientX, y: e.clientY };
      this.lookIdle = 0;
      if (this.flight) { this.seen.push({ x: e.clientX, y: e.clientY, t: e.timeStamp / 1000 }); if (this.seen.length > 40) this.seen.shift(); }
    }
  }

  /** A finger has hold of the thing in hand: it drags it, winds it up, or squeezes it with a second one. */
  private handle(e: PointerEvent) {
    const a = this.grabAt, b = this.squeezeAt, apart = () => Math.hypot(a.x - b.x, a.y - b.y), before = apart();
    if (e.pointerId === this.squeezeId) { b.x = e.clientX; b.y = e.clientY; }
    else {
      if (Math.hypot(e.clientX - a.x, e.clientY - a.y) > 3) this.rest = 0;
      a.x = e.clientX; a.y = e.clientY;
      // The browser hands over several positions at once on a fast screen, and a curve needs them all.
      const all = e.getCoalescedEvents?.() ?? [];
      for (const p of all.length ? all : [e]) { this.dots.push({ x: p.clientX, y: p.clientY, t: p.timeStamp / 1000 }); if (this.squeezeId < 0) this.wound += this.twirl.move(p.clientX, p.clientY); }
      if (this.dots.length > 90) this.dots.splice(0, this.dots.length - 90);
    }
    if (this.squeezeId >= 0 && before > 20 && apart() > 20) { this.squeezed *= apart() / before; this.rest = 0; }
  }

  private up(e: PointerEvent) {
    if (e.pointerId === this.squeezeId) { this.squeezeId = -1; this.dots.length = 0; return; }
    if (e.pointerId === this.grabId) {
      // Two fingers were shaping it, not throwing it.
      const s = this.squeezeId < 0 && e.type === 'pointerup' ? readSwipe(this.dots, Math.min(innerWidth, innerHeight), e.timeStamp / 1000) : null;
      this.grabId = this.squeezeId = -1; this.dots.length = 0;
      if (s?.flick && this.enabled) this.swipe = s;
      return;
    }
    if (e.pointerId === this.stickId) {
      this.stickId = -1;
      this.setStick(0, 0);
      this.stickEl.classList.remove('active');
    } else if (e.pointerId === this.pinchId) this.pinchId = -1;
    else if (e.pointerId === this.lookId) {
      if (this.pinchId >= 0) {
        // The other finger carries on looking.
        this.lookId = this.pinchId; this.pinchId = -1; this.last = { ...this.pinchAt }; this.tap.at = -1;
        return;
      }
      this.lookId = -1;
      if (this.flight && e.type === 'pointerup') { const s = readSwipe(this.seen, Math.min(innerWidth, innerHeight), e.timeStamp / 1000); if (s.flick && s.speed > 1.4 && Math.abs(s.y) > 0.8) this.flicked = s.y < 0 ? 'up' : 'down'; }
      const short = e.type === 'pointerup' && this.tap.at >= 0 && this.clock - this.tap.at < TAP && Math.hypot(e.clientX - this.tap.x, e.clientY - this.tap.y) < 14;
      if (short) this.tapped = { x: e.clientX, y: e.clientY };
      if (!short) this.tappedAt = -1;
      else if (this.tappedAt >= 0 && this.clock - this.tappedAt < DOUBLE_TAP) { this.centre = true; this.tappedAt = -1; }
      else this.tappedAt = this.clock;
    }
  }

  private setStick(dx: number, dy: number) {
    const v = stickValue(dx, dy, STICK_RADIUS / this.stickSense);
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
  /** A tap takes something up, and throws it. Held, it takes hold of the world. */
  pressShape(down: boolean) {
    if (!this.enabled) return;
    if (down) this.handAt = this.clock;
    else { if (this.handAt >= 0 && !this.shapeHeld) this.handTap = true; this.handAt = -1; this.shapeHeld = false; }
  }
  pressCut() { if (this.enabled) this.cut = true; }
  pressBack() { if (this.enabled) this.back = true; }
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
    if (this.handAt >= 0 && this.clock - this.handAt >= TAP * 0.8) { this.handAt = -1; this.shapeHeld = true; }
    if (this.grabId >= 0) this.rest += dt;
    if (this.burstAt >= 0 && this.clock - this.burstAt >= HOLD) { this.burstAt = -1; this.burst = 'big'; }
    const k = (a: string, b: string) => (this.keys.has(a) || this.keys.has(b) ? 1 : 0);
    let x = k('KeyD', 'ArrowRight') - k('KeyA', 'ArrowLeft') + this.touch.x + this.padMove.x;
    let y = k('KeyW', 'ArrowUp') - k('KeyS', 'ArrowDown') + this.touch.y + this.padMove.y;
    const len = Math.hypot(x, y);
    if (len > 1) { x /= len; y /= len; }
    this.move.x = x; this.move.y = y;
  }
  /**
   * Reads a controller. Call every frame, paused or not, so that Start can close the menu.
   * Returns the presses that mean something outside play.
   */
  gamepad(dt: number, pad: Gamepad | null | undefined = navigator.getGamepads?.().find((p) => p?.connected && p.mapping === 'standard')) {
    const now = pad ? pad.buttons.map((b) => b.pressed) : [], was = this.padWas;
    this.padWas = now;
    const changed = (...ids: number[]) => {
      const a = ids.some((i) => now[i]);
      return a === ids.some((i) => was[i]) ? null : a;
    };
    const out = { menu: changed(PAD.start) === true, confirm: changed(PAD.a) === true };
    this.padMove.x = this.padMove.y = 0;
    if (!this.enabled) return out;
    const jump = changed(PAD.a), cast = changed(PAD.x, PAD.rt), burst = changed(PAD.y);
    if (jump !== null) this.pressJump(jump);
    if (cast !== null) this.pressCast(cast);
    if (burst !== null) this.pressBurst(burst);
    if (changed(PAD.b)) this.pressDodge();
    // A tap locks on. Held, it is the open hand.
    const grip = changed(PAD.lt);
    if (grip) this.gripAt = this.clock;
    if (grip === false) { if (this.gripAt >= 0) this.pressLock(); else this.pressShape(false); this.gripAt = -1; }
    if (this.gripAt >= 0 && this.clock - this.gripAt > TAP) { this.gripAt = -1; this.shapeHeld = true; }
    const hand = changed(PAD.up);
    if (hand !== null) this.pressShape(hand);
    if (changed(PAD.right)) this.cut = true;
    if (changed(PAD.left)) this.back = true;
    if (changed(PAD.down)) this.mixIn = true;
    if (changed(PAD.r3)) this.centre = true;
    if (changed(PAD.lb)) this.step = -1;
    if (changed(PAD.rb)) this.step = 1;
    if (pad) {
      const move = stickValue(pad.axes[0] ?? 0, pad.axes[1] ?? 0, 1, 0.16), look = stickValue(pad.axes[2] ?? 0, pad.axes[3] ?? 0, 1, 0.16);
      this.padMove.x = move.x; this.padMove.y = -move.y;
      if (look.x || look.y) this.drag(look.x * 560 * dt, look.y * 380 * dt);
    }
    return out;
  }
  takeHand() { const v = this.handTap; this.handTap = false; return v; }
  takeCut() { const v = this.cut; this.cut = false; return v; }
  takeBack() { const v = this.back; this.back = false; return v; }
  /** Work the element in hand into what is held. */
  takeMix() { const v = this.mixIn; this.mixIn = false; return v; }
  takeSwipe() { const v = this.swipe; this.swipe = null; return v; }
  takeFlick() { const v = this.flicked; this.flicked = null; return v; }
  /** A short touch on the view, in pixels. */
  takeTap() { const v = this.tapped; this.tapped = null; return v; }
  /** Circles drawn since last asked. */
  takeWind() { const v = this.wound; this.wound = 0; return v; }
  /** Above 1, two fingers drew apart. */
  takeSqueeze() { const v = this.squeezed; this.squeezed = 1; return v; }
  /** The finger on the thing in hand, or null. still: seconds since it moved. */
  get grab() { return this.grabId < 0 ? null : { ...this.grabAt, still: this.squeezeId < 0 ? this.rest : 0, path: this.dots as readonly Dot[] }; }
  takeStep() { const v = this.step; this.step = 0; return v; }
  takeRecentre() { const v = this.centre; this.centre = false; return v; }
  /** Above 1 moves the view further away. */
  takePinch() { const v = this.pinched; this.pinched = 1; return v; }
  takeLook() { const v = { x: this.lookX * this.lookSpeed, y: this.lookY * this.lookSpeed * (this.invert ? -1 : 1) }; this.lookX = this.lookY = 0; return v; }
  takeJump() { const v = this.jumpQueued; this.jumpQueued = false; return v; }
  takeBurst() { const v = this.burst; this.burst = null; return v; }
  takeChoice() { const v = this.chosen; this.chosen = null; return v; }
  get wantsDodge() { return this.dodge > 0; }
  dodged() { this.dodge = 0; }
  takeLock() { const v = this.lock; this.lock = false; return v; }
}
