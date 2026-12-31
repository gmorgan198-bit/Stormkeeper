import { beforeAll, describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { Physics, RAPIER, STEP } from '../../src/physics';
import { applyBuoyancy } from '../../src/world/buoyancy';
import { WaveField } from '../../src/world/waves';

const giant = { x: 0, z: 190, dx: 0, dz: -1, speed: 15, amp: 9, width: 15, half: 130, rise: 4, life: 27 };

describe('wave field', () => {
  it('finds the surface above a world position even in a storm with a giant wave', () => {
    const f = new WaveField();
    f.storm = 1;
    f.addSurge(giant);
    for (let t = 0; t < 6; t += STEP) f.advance(STEP, t);
    let worst = 0;
    for (let x = -60; x < 60; x += 3.7) for (let z = 60; z < 150; z += 3.1) {
      const s = f.sample(x, z), y = s.y;
      // Walk along the surface near the answer and find the drawn point closest to (x, z).
      let best = 9, bestY = 0;
      for (let i = -8; i <= 8; i += 0.5) for (let j = -8; j <= 8; j += 0.5) {
        const o = f.raw(x + i, z + j), d = Math.hypot(i + o[0]!, j + o[2]!);
        if (d < best) { best = d; bestY = o[1]!; }
      }
      worst = Math.max(worst, Math.abs(bestY - y) - best * 1.2);
    }
    expect(worst).toBeLessThan(0.25);
  });

  it('raises a giant wave and carries things along', () => {
    const f = new WaveField();
    f.addSurge(giant);
    f.advance(STEP, 6);
    const front = 190 - 6 * 15;
    const s = f.sample(0, front - 2);
    expect(s.y).toBeGreaterThan(6);
    expect(s.pushZ).toBeLessThan(-5);
  });

  it('goes still where the water is frozen', () => {
    const f = new WaveField();
    f.storm = 1;
    for (let t = 0; t < 10; t += 0.1) f.advance(0.1, t);
    f.addIce(120, 80, 7, 14);
    f.advance(0.1, 14);
    expect(Math.abs(f.sample(120, 80).y)).toBeLessThan(0.15);
  });
});

describe('buoyancy', () => {
  let physics: Physics;
  beforeAll(async () => { physics = await Physics.create(); });

  it('floats a crate at the drawn surface as waves pass', () => {
    const f = new WaveField();
    f.storm = 0.6;
    const body = physics.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(130, 6, 90).setCanSleep(false));
    physics.world.createCollider(RAPIER.ColliderDesc.cuboid(0.5, 0.5, 0.5).setDensity(0.6), body);
    const actor = physics.addActor(body, { floats: [[-0.4, -0.4], [0.4, -0.4], [-0.4, 0.4], [0.4, 0.4]].map(([x, z]) => new Vector3(x, 0, z)), buoyancy: 1.9, draft: 1.1 });
    physics.onStep.push((dt) => { f.advance(dt, physics.time); applyBuoyancy(actor, f, dt); });
    let worst = 0, high = -9, low = 9;
    for (let i = 0; i < 60 * 25; i++) {
      physics.update(STEP * 1.0001);
      if (i < 240) continue;
      const p = actor.curP;
      worst = Math.max(worst, Math.abs(p.y - f.sample(p.x, p.z).y));
      high = Math.max(high, p.y); low = Math.min(low, p.y);
    }
    expect(worst).toBeLessThan(0.75);
    expect(high - low).toBeGreaterThan(0.8);
  });
});
