export type Quality = 'high' | 'low';

export interface Settings { quality: Quality; sound: boolean; showFps: boolean; haptics: boolean; glow: boolean;
  /** Size of the buttons, and speed of the view: 1 is normal. */
  size: number; look: number;
  /** Move stick sensitivity and camera distance, 1 is normal. */
  stick: number; distance: number;
  invert: boolean; follow: boolean }

const KEY = 'stormkeeper.settings';
const DEFAULTS: Settings = { quality: 'high', sound: true, showFps: true, haptics: true, glow: true, size: 1, look: 1, stick: 1, distance: 1, invert: false, follow: true };

export interface QualityProfile {
  maxPixelRatio: number; shadows: boolean; waterSegments: number; debris: number; particles: number; grass: number;
}

export const PROFILES: Record<Quality, QualityProfile> = {
  high: { maxPixelRatio: 1.5, shadows: true, waterSegments: 190, debris: 70, particles: 1600, grass: 6400 },
  low: { maxPixelRatio: 1, shadows: false, waterSegments: 110, debris: 28, particles: 700, grass: 1700 },
};

export function loadSettings(): Settings {
  let stored: Partial<Settings> = {};
  try { stored = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Settings>; } catch { /* storage blocked */ }
  const s = { ...DEFAULTS, ...stored };
  const forced = new URLSearchParams(location.search).get('quality');
  if (forced === 'low' || forced === 'high') s.quality = forced;
  if (s.quality !== 'low') s.quality = 'high';
  const within = (v: unknown, lo: number, hi: number) => (typeof v === 'number' && v >= lo && v <= hi ? v : 1);
  s.size = within(s.size, 0.8, 1.25); s.look = within(s.look, 0.5, 2);
  s.stick = within(s.stick, 0.6, 1.6); s.distance = within(s.distance, 0.7, 1.5);
  return s;
}

export function saveSettings(s: Settings) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* storage blocked */ }
}
