import { describe, expect, it } from 'vitest';
import { Challenge, clock, rankFor } from '../../src/game/challenge';

const types = (c: Challenge) => c.events.splice(0).map((e) => e.type);
const run = (c: Challenge, seconds: number, frozen = false) => { for (let t = 0; t < seconds; t += 0.05) c.update(0.05, frozen); };

describe('challenge', () => {
  const lightAll = () => {
    const c = new Challenge();
    c.bolt(false); c.bolt(false); run(c, 3, true); c.gale(); c.gale(); c.gale();
    return c;
  };

  it('needs the wall broken before lightning counts', () => {
    const c = new Challenge();
    c.bolt(true);
    expect(types(c)).toEqual(['sealed']);
    expect(c.charge.storm).toBe(0);
    c.bolt(false); c.bolt(false);
    expect(types(c)).toEqual(['lit']);
  });

  it('needs the tide beacon held in ice, and gusts in quick succession', () => {
    const c = new Challenge();
    run(c, 1, true); run(c, 60);
    expect(c.charge.tide).toBe(0);
    c.gale(); run(c, 30); expect(c.charge.wind).toBe(0);
    run(c, 3, true); c.gale(); c.gale(); c.gale();
    expect([...c.lit].sort()).toEqual(['tide', 'wind']);
  });

  it('is won by breaking the wave', () => {
    const c = lightAll();
    expect(c.phase).toBe('gathering');
    run(c, 14); expect(c.phase).toBe('wave');
    c.clash(1); c.clash(1); expect(c.phase).toBe('wave');
    c.clash(1); expect(c.phase).toBe('won');
    const t = c.time; run(c, 5); expect(c.time).toBe(t);
  });

  it('sends another wave after an impact, and is lost when the heart runs out', () => {
    const c = lightAll();
    run(c, 14); c.clash(1); c.impact();
    expect(c.heart).toBe(72);
    expect(c.phase).toBe('gathering');
    run(c, 8); expect(c.wavePower).toBe(2);
    for (let i = 0; i < 3; i++) { c.impact(); run(c, 8); }
    expect(c.phase).toBe('lost');
    c.clash(3); expect(c.phase).toBe('lost');
  });

  it('formats results', () => {
    expect(clock(125.9)).toBe('2:05');
    expect([rankFor(100), rankFor(200), rankFor(999)]).toEqual(['Tempest', 'Gale', 'Breeze']);
  });
});
