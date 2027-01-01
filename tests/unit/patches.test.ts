import { BoxGeometry, Matrix4, MeshBasicMaterial, PerspectiveCamera, Scene } from 'three';
import { describe, expect, it } from 'vitest';
import { Patches, Sight } from '../../src/world/patches';

describe('Patches', () => {
  const all: Matrix4[] = [];
  for (let x = -60; x <= 60; x += 4) for (let z = -60; z <= 60; z += 4) all.push(new Matrix4().makeTranslation(x, 0, z));
  const make = () => new Patches(new Scene(), new BoxGeometry(), new MeshBasicMaterial(), all, 12, false);
  const look = (yaw: number) => {
    const cam = new PerspectiveCamera(60, 2, 0.1, 500), s = new Sight();
    cam.position.set(0, 2, 0); cam.rotation.y = yaw; cam.updateMatrixWorld(); s.look(cam); return s;
  };
  const drawn = (p: Patches) => { const m = new Matrix4(); return Array.from({ length: p.mesh.count }, (_, i) => { p.mesh.getMatrixAt(i, m); return [m.elements[12]!, m.elements[14]!] as const; }); };

  it('draws everything in view, and leaves out most of what is behind', () => {
    const p = make(); p.cull(look(0));
    const seen = drawn(p);
    expect(seen.length).toBeLessThan(all.length * 0.6);
    // Straight ahead is down the negative z axis.
    for (let z = -60; z <= -4; z += 4) expect(seen.some(([a, b]) => a === 0 && b === z)).toBe(true);
    expect(seen.some(([, b]) => b > 30)).toBe(false);
  });
  it('follows the eye round', () => {
    const p = make(); p.cull(look(0)); p.cull(look(Math.PI));
    const seen = drawn(p);
    expect(seen.some(([a, b]) => a === 0 && b === 60)).toBe(true); expect(seen.some(([, b]) => b < -30)).toBe(false);
  });
  it('keeps a change made to something that was out of view', () => {
    const p = make(), i = all.findIndex((m) => m.elements[12] === 0 && m.elements[14] === 40), m = new Matrix4();
    p.cull(look(0)); p.set(i, new Matrix4().makeTranslation(0, 3, 40)); p.cull(look(Math.PI));
    p.get(i, m); expect(m.elements[13]).toBe(3);
    const n = new Matrix4(); expect(Array.from({ length: p.mesh.count }, (_, k) => { p.mesh.getMatrixAt(k, n); return n.elements[13]; })).toContain(3);
  });
});
