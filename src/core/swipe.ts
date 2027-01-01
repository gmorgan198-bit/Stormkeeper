import { clamp } from './math';

/** Where a finger was, and when in seconds. */
export interface Dot { x: number; y: number; t: number }
export interface Swipe {
  /** It was still moving fast when it left the glass. */
  flick: boolean;
  /** Short sides of the screen per second. */
  speed: number;
  /** The way it set off, one unit long. Down is positive. */
  x: number; y: number;
  /** How far it bent on the way, from -1 for hard left to 1 for hard right. */
  curve: number;
}
const WINDOW = 0.22, FLICK = 0.75;
export const angle = (ax: number, ay: number, bx: number, by: number) => Math.atan2(ax * by - ay * bx, ax * bx + ay * by);

/** Reads the last moments of a finger's path. short: the short side of the screen in pixels. */
export function readSwipe(dots: readonly Dot[], short: number, now = dots.at(-1)?.t ?? 0): Swipe {
  const still: Swipe = { flick: false, speed: 0, x: 0, y: -1, curve: 0 }, end = dots.at(-1);
  // A finger that stopped before it lifted threw nothing.
  if (!end || now - end.t > 0.09) return still;
  const last = dots.filter((d) => end.t - d.t <= WINDOW), from = last[0]!;
  if (last.length < 2) return still;
  let far = 0;
  for (let i = 1; i < last.length; i++) far += Math.hypot(last[i]!.x - last[i - 1]!.x, last[i]!.y - last[i - 1]!.y);
  const speed = far / short / Math.max(0.03, end.t - from.t), mid = last.reduce((a, d) => (Math.abs(d.t - (from.t + end.t) / 2) < Math.abs(a.t - (from.t + end.t) / 2) ? d : a), last[Math.min(1, last.length - 1)]!);
  let x = mid.x - from.x, y = mid.y - from.y;
  const on = { x: end.x - mid.x, y: end.y - mid.y };
  if (Math.hypot(x, y) < 3) { x = end.x - from.x; y = end.y - from.y; }
  const len = Math.hypot(x, y);
  if (len < 3) return still;
  const bend = Math.hypot(on.x, on.y) < 3 ? 0 : angle(x, y, on.x, on.y);
  return { flick: speed > FLICK && far > short * 0.05, speed, x: x / len, y: y / len, curve: Math.abs(bend) < 0.12 ? 0 : clamp(bend / 0.9, -1, 1) };
}

/** How many turns a path has made, as it is drawn. Counts only movement big enough to have a direction. */
export class Twirl {
  /** Full circles. Clockwise is positive. */
  turns = 0;
  private at: { x: number; y: number } | null = null;
  private way: { x: number; y: number } | null = null;
  start(x: number, y: number) { this.turns = 0; this.at = { x, y }; this.way = null; }
  /** Returns how much this move added. */
  move(x: number, y: number) {
    if (!this.at) return 0;
    const dx = x - this.at.x, dy = y - this.at.y;
    if (Math.hypot(dx, dy) < 7) return 0;
    const turn = this.way ? angle(this.way.x, this.way.y, dx, dy) : 0;
    this.at = { x, y }; this.way = { x: dx, y: dy };
    // Straight back the other way is a shake, not a turn.
    if (Math.abs(turn) > 2.2) return 0;
    this.turns += turn / (Math.PI * 2);
    return turn / (Math.PI * 2);
  }
}
/** How strong a throw a swipe makes, 0 to 1. */
export const strength = (speed: number) => clamp((speed - 0.6) / 4.9, 0, 1) ** 0.8;
