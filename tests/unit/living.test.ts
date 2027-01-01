import { beforeEach, describe, expect, it } from 'vitest';
import { terrainHeight } from '../../src/world/layout';
import { Living, WALKABLE, iceRise } from '../../src/world/living';

const run = (l: Living, seconds: number) => { for (let t = 0; t < seconds; t += 1 / 60) l.step(1 / 60); };
const SEA = [0, 104] as const, LAND = [22, 48] as const;

describe('living ground', () => {
  let l: Living;
  beforeEach(() => { l = new Living(); });

  it('has sea and grass where the tests expect them', () => {
    expect(terrainHeight(...SEA)).toBeLessThan(-1);
    expect(terrainHeight(...LAND)).toBeGreaterThan(2.3);
  });

  it('freezes, carries weight for a good while, then melts from the rim', () => {
    for (let i = 0; i < 20; i++) l.freeze(...SEA, 10, 0.1, (near) => 2.9 * near + 0.1);
    expect(l.footing(...SEA, 0)).toBeCloseTo(iceRise(1), 2);
    run(l, 14);
    expect(l.iceAt(...SEA)).toBeGreaterThan(0.95);
    expect(l.iceAt(SEA[0] + 8, SEA[1])).toBeLessThan(WALKABLE);
    run(l, 22);
    expect(l.footing(...SEA, 0)).toBeNull();
  });

  it('leaves thawed land wet, and wet land dries', () => {
    l.freeze(...LAND, 6, 1, () => 1);
    run(l, 9);
    expect(l.wetAt(...LAND)).toBeGreaterThan(0.3);
    run(l, 25);
    expect(l.wetAt(...LAND)).toBe(0);
  });

  it('burns dry grass but not wet or frozen grass', () => {
    expect(l.ignite(...LAND, 2)).toBe(true);
    l.soak(...LAND, 6, 1);
    run(l, 0.2);
    expect(l.fires).toBe(0);
    expect(l.ignite(...LAND, 2)).toBe(false);
    expect(l.ignite(...SEA, 2)).toBe(false);
  });

  it('never burns without end', () => {
    l.ignite(...LAND, 3);
    run(l, 60);
    expect(l.fires).toBe(0);
  });

  it('carries current through wet ground only, and only as far as asked', () => {
    expect(l.electrify(...LAND, 15)).toBe(0);
    l.soak(...LAND, 9, 1);
    expect(l.electrify(...LAND, 5)).toBeGreaterThan(10);
    expect(l.charged(...LAND)).toBe(true);
    expect(l.charged(LAND[0] - 8, LAND[1])).toBe(false);
  });

  it('forgets everything on reset', () => {
    l.freeze(...SEA, 8, 1); l.soak(...LAND, 8, 1);
    l.reset();
    expect(l.iceAt(...SEA) + l.wetAt(...LAND)).toBe(0);
  });
});
