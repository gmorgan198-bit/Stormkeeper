import { describe, expect, it } from 'vitest';
import { LIT, lightAt } from '../../src/world/clock';
import { ALTARS, CINDER_BEACH, GATE, KILN, lavaAt, terrainHeight } from '../../src/world/layout';
import { SHARDS } from '../../src/game/journal';

describe('day and night', () => {
  it('never jumps, and darkens the light before the sun hands over to the moon', () => {
    let last = lightAt(0);
    for (let i = 1; i <= 4000; i++) {
      const l = lightAt(i / 4000), turn = Math.acos(Math.min(1, l.x * last.x + l.y * last.y + l.z * last.z));
      expect(Math.hypot(l.x, l.y, l.z)).toBeCloseTo(1); expect(l.y).toBeGreaterThan(0);
      for (const k of ['night', 'dusk', 'strength'] as const) expect(Math.abs(l[k] - last[k])).toBeLessThan(0.11);
      if (turn > 0.05) expect(Math.max(l.strength, last.strength)).toBeLessThan(0.02);
      last = l;
    }
    expect(lightAt(LIT / 2).night).toBe(0); expect(lightAt((1 + LIT) / 2).night).toBe(1); expect(lightAt(1.3).y).toBeCloseTo(lightAt(0.3).y);
  });
});
describe('Cinder Isle', () => {
  it('keeps altars, gate and arena clear of the lava around them', () => {
    for (const a of ALTARS) {
      expect(lavaAt(a.x, a.z)).toBeNull(); let pool = 0;
      for (let i = 0; i < 24; i++) { const t = (i / 24) * 6.283; if (lavaAt(a.x + Math.cos(t) * 4.2, a.z + Math.sin(t) * 4.2) !== null) pool++; }
      expect(pool).toBe(24);
    }
    expect(lavaAt(KILN.x, KILN.z)).toBeNull(); expect(lavaAt(CINDER_BEACH.x, CINDER_BEACH.z)).toBeNull();
    // One dry way over the moat, from the gate to the middle
    let last = terrainHeight(CINDER_BEACH.x, CINDER_BEACH.z);
    for (let i = 0; i <= 60; i++) { const x = CINDER_BEACH.x + ((KILN.x - CINDER_BEACH.x) * i) / 60, z = CINDER_BEACH.z + ((KILN.z - CINDER_BEACH.z) * i) / 60, h = terrainHeight(x, z); expect(lavaAt(x, z)).toBeNull(); expect(Math.abs(h - last)).toBeLessThan(0.55); last = h; }
    expect(terrainHeight(GATE.x, GATE.z)).toBeGreaterThan(5);
    for (let i = 0, moat = 0; i < 40; i++) { const t = (i / 40) * 6.283; if (lavaAt(KILN.x + Math.cos(t) * 13.4, KILN.z + Math.sin(t) * 13.4) !== null) moat++; if (i === 39) expect(moat).toBeGreaterThan(30); }
    for (const s of SHARDS) expect(lavaAt(s.x, s.z)).toBeNull();
  });
});
