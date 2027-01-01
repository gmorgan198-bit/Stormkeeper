import { beforeAll, describe, expect, it } from 'vitest';
import { DataTexture, Scene, Vector3 } from 'three';
import { Physics } from '../../src/physics';
import { fractureShape } from '../../src/world/fracture';
import { Particles } from '../../src/world/particles';
import { SIZE, ruinPlan, unsupported, type Shape } from '../../src/world/ruinPlan';
import { Ruins } from '../../src/world/ruins';

describe('fracture', () => {
  it('cuts every shape into pieces that add up to the whole', () => {
    for (const s of Object.keys(SIZE) as Shape[]) {
      const f = fractureShape(s, 5), [w, h, d] = SIZE[s];
      const area = s === 'drum' ? 6 * (w / 2) ** 2 * Math.sin(Math.PI / 6) : w * d;
      expect(f.pieces.length).toBeGreaterThan(4);
      expect(f.pieces.reduce((n, p) => n + p.volume, 0)).toBeCloseTo(area * h, 2);
    }
  });
});

describe('structures', () => {
  const plan = ruinPlan();
  it('stand on their own', () => {
    expect(plan.filter((b) => !b.grounded && !b.supports.length)).toEqual([]);
    expect(unsupported(plan, () => false)).toEqual([]);
  });
  it('drop what a missing column held up', () => {
    const lintel = plan.findIndex((b) => b.shape === 'lintel');
    expect(plan[lintel]!.supports.length).toBe(2);
    expect(unsupported(plan, (i) => i === plan[lintel]!.supports[0])).toContain(lintel);
  });
});

describe('ruins in physics', () => {
  let physics: Physics, ruins: Ruins;
  beforeAll(async () => {
    physics = await Physics.create();
    const scene = new Scene();
    ruins = new Ruins(scene, physics, new Particles(scene, new DataTexture()), new DataTexture());
  });
  const strike = () => {
    const b = ruins.blocks.find((x) => x.state === 'standing')!;
    ruins.hit({ id: 1, kind: 'bolt', at: b.position.clone(), radius: 4.2, dir: new Vector3(1, 0, 0), cos: -1, conducted: false, damage: 95, weight: 'big' });
  };
  const run = (seconds: number) => { for (let t = 0; t < seconds; t += 1 / 60) { physics.update(1 / 60 + 1e-6); ruins.update(1 / 60); } };

  it('break, stay within the debris budget, clean up and rebuild', () => {
    const total = ruins.standing, idle = physics.actors.length;
    ruins.limit = 28;
    for (let i = 0; i < 12; i++) { strike(); run(0.1); expect(ruins.debrisCount).toBeLessThanOrEqual(28); }
    expect(ruins.standing).toBeLessThan(total - 25);
    run(14);
    expect(ruins.debrisCount).toBe(0);
    ruins.reset();
    expect(ruins.standing).toBe(total);
    expect(physics.actors.length).toBe(idle);
  });
});
