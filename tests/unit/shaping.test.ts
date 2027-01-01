import { Vector3 } from 'three';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Physics } from '../../src/physics';
import { Earth } from '../../src/world/earth';
import { Swell } from '../../src/world/swell';
import { HEART, KILN, heights, natural, naturalHeight, terrainHeight } from '../../src/world/layout';

const earth = new Earth({ actors: new Set() } as unknown as Physics), far = new Vector3(500, 0, 500);
beforeEach(() => { earth.reset(); earth.flush(); });

describe('the ground', () => {
  it('keeps a crater, with a rim, and lays its soil bare', () => {
    const x = -6, z = 56, was = terrainHeight(x, z);
    earth.crater(x, z, 4, 2.5, 0); earth.flush();
    expect(terrainHeight(x, z)).toBeLessThan(was - 2); expect(earth.soilAt(x, z)).toBeGreaterThan(0.6);
    let rim = 0; for (let d = 3; d < 7; d += 0.5) rim = Math.max(rim, earth.offset(x + d, z)); expect(rim).toBeGreaterThan(0.15);
    for (let i = 0; i < 60 * 20; i++) earth.update(1 / 60, far);
    expect(terrainHeight(x, z)).toBeLessThan(was - 1.8);
  });
  it('mends in the end, while nobody is near', () => {
    earth.crater(-6, 56, 4, 2.5, 1); for (let i = 0; i < 60 * 400; i++) earth.update(1 / 60, far);
    expect(Math.abs(earth.offset(-6, 56))).toBeLessThan(0.05); expect(earth.meltAt(-6, 56)).toBeLessThan(0.02);
  });
  it('never mends under the feet of someone in the hole', () => {
    earth.crater(-6, 56, 4, 2.5, 0); const deep = earth.offset(-6, 56);
    for (let i = 0; i < 60 * 300; i++) earth.update(1 / 60, new Vector3(-6, 0, 56));
    expect(earth.offset(-6, 56)).toBeCloseTo(deep, 1);
  });
  it('is firm under what was built', () => {
    for (const p of [HEART, KILN]) { const was = terrainHeight(p.x, p.z); earth.crater(p.x, p.z, 4, 3, 1); expect(terrainHeight(p.x, p.z)).toBeCloseTo(was, 2); }
  });
  it('has a deepest and a highest, however long it is dug', () => {
    for (let i = 0; i < 400; i++) { earth.mould(-6, 56, 3, 0.5, (_d, was) => was - 3); earth.mould(20, 50, 3, 0.5, (_d, was) => was + 3); }
    expect(earth.offset(-6, 56)).toBeGreaterThanOrEqual(-7.6); expect(earth.offset(20, 50)).toBeLessThanOrEqual(15.1); expect(heights.every(Number.isFinite)).toBe(true);
  });
  it('is all put back when the game starts over', () => { earth.crater(-6, 56, 4, 3, 1); earth.reset(); expect(heights).toEqual(natural); expect(terrainHeight(-6, 56)).toBeCloseTo(naturalHeight(-6, 56)); });
});

describe('the sea in hand', () => {
  const open = (s: Swell, n = 90) => { for (let i = 0; i < n; i++) { s.part(6, 90, 6, 125, 4.6, 0.2); s.step(1 / 60); } };
  it('parts down to its bed, and stands on either side', () => {
    const s = new Swell(); s.keeper = { x: 6, z: 92 }; open(s);
    for (const z of [100, 108, 118]) expect(s.at(6, z)).toBeLessThan(terrainHeight(6, z) + 0.05);
    expect(s.at(13, 108)).toBeGreaterThan(-1.5);
  });
  it('comes back by itself, and then lies still at no cost', () => {
    const s = new Swell(); s.keeper = { x: 6, z: 92 }; open(s);
    let t = 0; while (s.active && t < 90) { s.step(1 / 60); t += 1 / 60; if (t > 6) expect(Math.abs(s.at(6, 108))).toBeLessThan(2.5); }
    expect(t).toBeLessThan(40); expect(s.at(6, 108)).toBe(0);
  });
  it('never blows up, however hard it is struck', () => {
    const s = new Swell(); s.keeper = { x: 6, z: 110 }; let most = 0;
    for (let i = 0; i < 600; i++) { if (i < 300 && i % 5 === 0) s.kick(6 + (i % 7), 112, 3, i % 2 ? 24 : -24); s.step(1 / 60); const h = Math.abs(s.at(6, 112)); expect(Number.isFinite(h)).toBe(true); most = Math.max(most, h); }
    expect(most).toBeLessThan(41); expect(Math.abs(s.at(6, 112))).toBeLessThan(3);
  });
});
