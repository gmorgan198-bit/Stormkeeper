export type Quality = 'high' | 'low';

export interface Settings { quality: Quality; sound: boolean; showFps: boolean }

const KEY = 'stormkeeper.settings';
const DEFAULTS: Settings = { quality: 'high', sound: true, showFps: true };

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
  return s;
}

export function saveSettings(s: Settings) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* storage blocked */ }
}
