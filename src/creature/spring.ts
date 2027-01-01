/** A weight on a spring. Overshoots when damping is below 1, which is what makes a movement feel alive. */
export class Spring {
  value = 0;
  speed = 0;
  /** rate: how quickly it answers, in radians per second. damping: 1 settles without overshoot. */
  constructor(private rate: number, private damping: number) {}
  kick(v: number) { this.speed += v; }
  reset(v = 0) { this.value = v; this.speed = 0; }
  update(dt: number, target = 0) {
    // Small steps keep stiff springs steady at low frame rates.
    const n = Math.ceil((dt * this.rate) / 0.35), h = dt / Math.max(1, n);
    for (let i = 0; i < n; i++) {
      this.speed += ((target - this.value) * this.rate * this.rate - this.speed * 2 * this.damping * this.rate) * h;
      this.value += this.speed * h;
    }
    return this.value;
  }
}

/** How far a spring trails a steady swing of the given rate, in radians. Swings start early by this much. */
export const springLag = (swing: number, rate: number, damping: number) => { const r = swing / rate; return Math.atan2(2 * damping * r, 1 - r * r); };
