import { describe, expect, it } from 'vitest';
import { stepElement, stickValue } from '../../src/core/input';
import { ResolutionScaler } from '../../src/core/resolution';
import { FpsMeter } from '../../src/core/fps';
import { angleDelta } from '../../src/core/math';
import { CAMPS, CHESTS } from '../../src/game/journal';
import { HEAD, HEART, ISLES, RING, SPAWN, STORM_BEACON, SUMMIT, TIDE_BEACON, placeOf, terrainHeight, terrainNormalY } from '../../src/world/layout';

describe('joystick', () => {
  it('ignores tiny drags and clamps long ones', () => {
    expect(stickValue(3, 2, 56)).toEqual({ x: 0, y: 0 });
    const v = stickValue(300, 400, 56);
    expect(Math.hypot(v.x, v.y)).toBeCloseTo(1);
    expect(v.x / v.y).toBeCloseTo(0.75);
  });
});

describe('fps meter', () => {
  it('reports the average rate and the worst frame', () => {
    const m = new FpsMeter();
    let ready = false;
    for (let i = 0; i < 25; i++) ready = m.tick(i === 5 ? 0.05 : 0.02) || ready;
    expect(ready).toBe(true);
    expect(m.fps).toBeGreaterThan(45);
    expect(m.worst).toBeCloseTo(50);
  });
});

it('takes the short way round a circle', () => {
  expect(angleDelta(3, -3)).toBeCloseTo(Math.PI * 2 - 6);
});

describe('island layout', () => {
  it('puts important places on walkable dry land', () => {
    for (const p of [HEART, SUMMIT, RING, HEAD, SPAWN, STORM_BEACON, ...CHESTS.filter((c) => c.seal !== 'sea'), ...CAMPS.map((c) => placeOf(c.id))]) expect(terrainHeight(p.x, p.z), JSON.stringify(p)).toBeGreaterThan(0.6);
    for (const p of [HEART, SUMMIT, RING, SPAWN, STORM_BEACON]) expect(terrainNormalY(p.x, p.z)).toBeGreaterThan(0.9);
  });
  it('gives the main island real height', () => expect(terrainHeight(SUMMIT.x, SUMMIT.z)).toBeGreaterThan(28));
  it('puts the tide float in open water', () => expect(terrainHeight(TIDE_BEACON.x, TIDE_BEACON.z)).toBeLessThan(-3));
  it('surrounds every island with sea', () => {
    for (const i of ISLES) for (let a = 0; a < 6.28; a += 0.3) expect(terrainHeight(i.x + Math.cos(a) * i.r * 1.2, i.z + Math.sin(a) * i.r * 1.2)).toBeLessThan(0);
  });
});

describe('resolution scaler', () => {
  const feed = (r: ResolutionScaler, fps: number, n: number) => { for (let i = 0; i < n; i++) r.reading(fps); };
  it('drops when slow, stops at a floor, and recovers', () => {
    const r = new ResolutionScaler();
    feed(r, 35, 3); expect(r.scale).toBeCloseTo(0.87);
    feed(r, 20, 40); expect(r.scale).toBe(0.55); expect(r.exhausted).toBe(true);
    feed(r, 60, 200); expect(r.scale).toBe(1);
  });
  it('waits longer after sharpening too early', () => {
    const r = new ResolutionScaler();
    feed(r, 40, 3);
    let raises = 0;
    // A device that only holds 60 below full sharpness.
    for (let i = 0; i < 300; i++) { const before = r.scale; r.reading(r.scale > 0.9 ? 40 : 60); if (r.scale > before) raises++; }
    expect(raises).toBeLessThan(8);
  });
});

describe('element stepping', () => {
  it('goes round the wheel both ways', () => {
    expect(stepElement('surge', -1)).toBe('stone');
    expect(stepElement('stone', 1)).toBe('surge');
  });
});
