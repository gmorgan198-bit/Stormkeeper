import { clamp } from './math';

/** Trades sharpness for frame rate. Feed it one frame-rate reading per half second. */
export class ResolutionScaler {
  scale = 1;
  private slow = 0;
  private fast = 0;
  /** Readings to wait before sharpening again; doubles whenever sharpening proved too much. */
  private patience = 10;
  private sinceRaise = 99;

  /** Returns true when scale changed. */
  reading(fps: number) {
    this.sinceRaise++;
    this.slow = fps < 45 ? this.slow + 1 : 0;
    this.fast = fps > 56 ? this.fast + 1 : 0;
    if (this.slow >= 3 && this.scale > 0.55) {
      if (this.sinceRaise < 12) this.patience = Math.min(160, this.patience * 2);
      this.scale = clamp(this.scale * (fps < 30 ? 0.75 : 0.87), 0.55, 1);
      this.slow = this.fast = 0;
      return true;
    }
    if (this.fast >= this.patience && this.scale < 1) {
      this.scale = Math.min(1, this.scale * 1.12);
      this.fast = 0; this.sinceRaise = 0;
      return true;
    }
    return false;
  }
  /** Still slow with nothing left to give. */
  get exhausted() { return this.scale <= 0.551 && this.slow >= 6; }
  reset() { this.scale = 1; this.slow = this.fast = 0; this.patience = 10; this.sinceRaise = 99; }
}
