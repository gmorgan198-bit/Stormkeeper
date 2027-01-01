import { describe, expect, it } from 'vitest';
import { Spring } from '../../src/creature/spring';
import { CAMPS, CHESTS, Journal, PER_LEVEL, SHARDS } from '../../src/game/journal';
import { PLACES } from '../../src/world/layout';

const origin = { x: 0, z: 0 };
describe('journal', () => {
  it('sends you to the nearest unseen place, then camps, then chests, then says so', () => {
    const j = new Journal(), seen: string[] = [];
    for (let i = 0; i < 60; i++) {
      const g = j.goal(origin);
      if (g.kind === 'done') break;
      if (!seen.includes(g.kind)) seen.push(g.kind);
      if (g.kind === 'place') j.discover(g.id); else if (g.kind === 'camp') { j.discover(g.id); j.camps.add(g.id); } else { j.solved.add(g.id); expect(j.open(CHESTS.find((c) => c.id === g.id)!)).toBe(true); }
    }
    expect(seen).toEqual(['place', 'camp', 'chest']);
    expect(j.goal(origin).kind).toBe('done'); expect(j.finished).toBe(true);
    expect([j.places.size, j.camps.size, j.chests.size]).toEqual([PLACES.length, CAMPS.length, CHESTS.length]);
  });
  it('keeps chests shut until their seal is gone', () => {
    const j = new Journal(), ring = CHESTS.find((c) => c.id === 'ring')!, pines = CHESTS.find((c) => c.id === 'pines')!;
    expect(j.open(ring)).toBe(false); j.solved.add('ring'); expect(j.open(ring)).toBe(true); expect(j.open(ring)).toBe(false);
    expect(j.open(pines)).toBe(false); j.camps.add('pines'); expect(j.open(pines)).toBe(true); expect(j.maxHealth).toBe(10);
  });
  it('grows in power with shards', () => {
    const j = new Journal();
    for (let i = 0; i < PER_LEVEL; i++) j.shards.add(i);
    expect(j.level).toBe(2); expect(j.might).toBeCloseTo(1.15);
  });
  it('comes back from a save, and shrugs off a damaged one', () => {
    const j = new Journal(); j.discover('ring'); j.shards.add(3); j.camps.add('hollow'); j.chests.add('falls');
    expect(JSON.stringify(Journal.from(JSON.parse(JSON.stringify(j))))).toBe(JSON.stringify(j));
    for (const bad of [null, 7, 'x', { places: 'ring', shards: [-1, 1.5, 9999, 'a'], chests: [{}] }]) expect(Journal.from(bad).empty).toBe(true);
    expect(SHARDS.length).toBeGreaterThan(50);
  });
});
describe('spring', () => {
  it('overshoots, settles, and stays steady at a low frame rate', () => {
    for (const dt of [1 / 60, 1 / 10]) {
      const s = new Spring(13.5, 0.34); let low = 0;
      s.kick(6);
      for (let t = 0; t < 3; t += dt) { s.update(dt); low = Math.min(low, s.value); expect(Math.abs(s.value)).toBeLessThan(1); }
      expect(low).toBeLessThan(-0.03); expect(Math.abs(s.value)).toBeLessThan(0.01);
    }
  });
});
