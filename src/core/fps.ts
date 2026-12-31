/** Averages frame time over half-second windows and reports it. */
export class FpsMeter {
  fps = 0;
  worst = 0;
  private frames = 0;
  private elapsed = 0;
  private peak = 0;

  /** Returns true when a new reading is ready. */
  tick(dt: number) {
    this.frames++; this.elapsed += dt; this.peak = Math.max(this.peak, dt);
    if (this.elapsed < 0.5) return false;
    this.fps = this.frames / this.elapsed;
    this.worst = this.peak * 1000;
    this.frames = 0; this.elapsed = 0; this.peak = 0;
    return true;
  }
}
