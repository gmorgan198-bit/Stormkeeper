import { clamp, smoothstep } from '../core/math';

/** Seconds from one sunrise to the next, and how much of that is day. */
export const DAY = 720, LIT = 0.64;

export interface Light {
  /** Towards the sun by day and the moon by night. */
  x: number; y: number; z: number;
  /** 0 by day, 1 by night. */
  night: number;
  /** 1 while the sun is near the horizon. */
  dusk: number;
  /** How strongly sun or moon shines. Falls to nothing as one hands over to the other. */
  strength: number;
}

/** Where the lights of the sky stand at a time of day: 0 is sunrise, LIT is sunset, 1 is sunrise again. */
export function lightAt(time: number): Light {
  const t = ((time % 1) + 1) % 1, day = t < LIT, u = day ? t / LIT : (t - LIT) / (1 - LIT), a = u * Math.PI;
  const x = Math.cos(a) * (day ? 1 : 0.8), y = Math.sin(a) * (day ? 0.68 : 0.8) + 0.015, z = day ? 0.62 : 0.5, l = Math.hypot(x, y, z);
  const edge = Math.min(Math.abs(t - LIT), t, 1 - t);
  return {
    x: x / l, y: y / l, z: z / l,
    night: day ? 0.5 * (1 - smoothstep(0, 0.05, edge)) : 0.5 + 0.5 * smoothstep(0, 0.05, edge),
    dusk: day ? 1 - smoothstep(0.02, 0.17, edge) : 0.9 * (1 - smoothstep(0, 0.05, edge)),
    strength: clamp(edge / 0.03, 0, 1),
  };
}
