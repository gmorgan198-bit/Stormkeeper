import { describe, expect, it } from 'vitest';
import { stickValue } from '../../src/core/input';
import { FpsMeter } from '../../src/core/fps';
import { angleDelta } from '../../src/core/math';
import { HEART, HILL, ISLES, SPAWN, STORM_BEACON, TIDE_BEACON, terrainHeight, terrainNormalY } from '../../src/world/layout';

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
    for (const p of [HEART, HILL, SPAWN, STORM_BEACON]) {
      expect(terrainHeight(p.x, p.z)).toBeGreaterThan(1.2);
      expect(terrainNormalY(p.x, p.z)).toBeGreaterThan(0.9);
    }
  });
  it('puts the tide beacon in open water', () => expect(terrainHeight(TIDE_BEACON.x, TIDE_BEACON.z)).toBeLessThan(-3));
  it('surrounds every island with sea', () => {
    for (const i of ISLES) for (let a = 0; a < 6.28; a += 0.3) {
      expect(terrainHeight(i.x + Math.cos(a) * i.r * 1.2, i.z + Math.sin(a) * i.r * 1.2)).toBeLessThan(0);
    }
  });
});
