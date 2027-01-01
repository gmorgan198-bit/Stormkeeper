import { describe, expect, it } from 'vitest';
import { POWER_IDS } from '../../src/core/input';
import { Twirl, readSwipe, strength, type Dot } from '../../src/core/swipe';
import { GIANT, PIECES, SMALL, blend, burden, conjure, elements, offers, shatter, sized, title, weight } from '../../src/powers/matter';
import { Saves, ago, readSave, summary } from '../../src/game/saves';
import { Journal } from '../../src/game/journal';

const path = (n: number, f: (k: number) => [number, number], seconds = 0.2): Dot[] => Array.from({ length: n }, (_, i) => { const [x, y] = f(i / (n - 1)); return { x, y, t: (i / (n - 1)) * seconds }; });

describe('a swipe', () => {
  it('throws further the faster it is', () => {
    const slow = readSwipe(path(8, (k) => [200, 400 - 90 * k]), 390), fast = readSwipe(path(8, (k) => [200, 400 - 300 * k]), 390);
    expect(slow.flick && fast.flick).toBe(true);
    expect(strength(fast.speed)).toBeGreaterThan(strength(slow.speed) + 0.3);
    expect(fast.y).toBeCloseTo(-1); expect(fast.curve).toBe(0);
  });
  it('is nothing when the finger stops before it lifts, or hardly moves', () => {
    const dots = path(8, (k) => [200, 400 - 300 * k]);
    expect(readSwipe(dots, 390, 0.5).flick).toBe(false);
    expect(readSwipe(path(8, (k) => [200, 400 - 6 * k]), 390).flick).toBe(false);
    expect(readSwipe([], 390).flick).toBe(false); expect(readSwipe([{ x: 1, y: 1, t: 0 }], 390).flick).toBe(false);
  });
  it('bends the way it was drawn', () => {
    const right = readSwipe(path(12, (k) => [200 + 160 * k * k, 400 - 200 * k]), 390), left = readSwipe(path(12, (k) => [200 - 160 * k * k, 400 - 200 * k]), 390);
    expect(right.curve).toBeGreaterThan(0.3); expect(left.curve).toBeCloseTo(-right.curve, 5);
  });
  it('counts circles, and which way they went', () => {
    const t = new Twirl();
    t.start(260, 200);
    for (let a = 0; a <= Math.PI * 4; a += 0.2) t.move(200 + Math.cos(a) * 60, 200 + Math.sin(a) * 60);
    expect(t.turns).toBeGreaterThan(1.7); expect(t.turns).toBeLessThan(2.1);
    t.start(0, 0); for (let i = 0; i < 20; i++) t.move(i % 2 ? 30 : 0, 0);
    expect(Math.abs(t.turns)).toBeLessThan(0.01);
  });
});

describe('what the hand holds', () => {
  it('breaks a boulder into forty pieces, and puts them back', () => {
    const shards = shatter(conjure('stone'));
    expect(shards.split).toBe(40); expect(title(shards)).toBe('40 rock shards');
    expect(shatter(shards).split).toBe(0); expect(shatter(conjure('star')).split).toBe(0);
  });
  it('sets rock alight, melts it, and quenches it to glass', () => {
    const lit = blend(conjure('stone'), 'ember').matter, magma = blend(lit, 'ember').matter, glass = blend(magma, 'surge').matter;
    expect([title(lit), title(magma), title(glass)]).toEqual(['Burning boulder', 'Magma boulder', 'Obsidian boulder']);
    expect(elements(magma).map(([id]) => id)).toEqual(['stone', 'ember']);
  });
  it('freezes water, and melts it again', () => {
    const ice = blend(conjure('surge'), 'frost').matter;
    expect(title(shatter(ice))).toBe('40 ice spears'); expect(blend(ice, 'ember').matter.base).toBe('water');
  });
  it('always answers, and never leaves its bounds, whatever is added in whatever order', () => {
    for (const a of POWER_IDS) for (const b of POWER_IDS) for (const c of POWER_IDS) for (const d of POWER_IDS) {
      let m = conjure(a);
      for (const id of [b, c, d]) { const r = blend(m, id); expect(r.did).not.toBe(''); if (m.size < GIANT) expect(r.matter).not.toEqual(m); m = r.matter; }
      expect(m.size).toBeGreaterThanOrEqual(SMALL); expect(m.size).toBeLessThanOrEqual(GIANT);
      expect(title(m)).not.toMatch(/undefined|  /); expect(offers(m).length).toBeGreaterThan(0); expect(weight(m)).toBeGreaterThanOrEqual(0);
      if (m.base !== 'void') expect(elements(m).length).toBeGreaterThan(0);
    }
  });
  it('makes black holes from a pocketful to a giant', () => {
    let m = sized(conjure('star'), 0);
    expect(title(m)).toBe('Pocket black hole');
    for (let i = 0; i < 9; i++) m = blend(m, 'star').matter;
    expect(m.size).toBe(GIANT); expect(title(m)).toBe('Giant black hole'); expect(burden(m)).toBeGreaterThan(burden(conjure('star')));
    expect(sized(shatter(conjure('stone')), 99).split).toBeLessThanOrEqual(PIECES);
  });
});

describe('saves', () => {
  const shelf = () => { const m = new Map<string, string>(); return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } }; };
  const journal = new Journal(); journal.discover('court'); journal.discover('ring');
  it('come back as they were kept', () => {
    const s = new Saves(shelf()), kept = { journal: journal.toJSON(), at: [12, -4] as [number, number], hour: 0.4, element: 'stone' as const, when: 1000 };
    expect(s.read('one')).toBeNull(); expect(s.write('one', kept)).toBe(true); expect(s.read('one')).toEqual(kept); expect(s.read('two')).toBeNull();
    expect(summary(kept)).toBe('Power 1, 2 places, 0 camps cleared');
    s.clear('one'); expect(s.read('one')).toBeNull();
  });
  it('from before there were slots still open', () => { expect(readSave(JSON.parse(JSON.stringify(journal)))).toMatchObject({ at: null, element: 'surge', journal: { places: ['court', 'ring'] } }); });
  it('survive damage, and storage that refuses', () => {
    const shelfed = shelf(), s = new Saves(shelfed); shelfed.m.set('stormkeeper.slot.1', '{oh no');
    expect(s.read('one')).toBeNull();
    expect(readSave({ places: ['court', 7], at: ['x', 1e9], hour: NaN, element: 'cheese', when: -5 })).toMatchObject({ at: null, hour: null, element: 'surge', when: 0 });
    const shut = new Saves({ getItem() { throw new Error('no'); }, setItem() { throw new Error('full'); }, removeItem() { throw new Error('no'); } });
    expect(shut.read('auto')).toBeNull(); expect(shut.write('auto', readSave(journal.toJSON())!)).toBe(false); shut.clear('auto');
  });
  it('say when', () => { expect(ago(0)).toBe('Some time ago'); expect(ago(1e9, 1e9 + 5000)).toBe('Just now'); expect(ago(1e9, 1e9 + 3 * 36e5)).toBe('3 h ago'); });
});
