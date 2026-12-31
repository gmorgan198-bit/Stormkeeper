/** Crosses the map under the player's own power, then lets the real frame loop run. */
export default async function travel({ g, check }) {
  const go = (x, z, near) => g.page.evaluate(([x, z, near]) => {
    const G = window.game, p = G.player, proto = Object.getPrototypeOf(p);
    let stuck = 0;
    p.setIntent = function (_x, _z, _j, held) {
      const dx = x - p.position.x, dz = z - p.position.z, d = Math.hypot(dx, dz);
      // Hop when something blocks the way, as a person would.
      stuck = p.speed < 4 ? stuck + 1 : 0;
      proto.setIntent.call(this, dx / d, dz / d, stuck > 12 && stuck % 12 === 0, held);
    };
    let t = 0;
    for (; t < 40 && Math.hypot(x - p.position.x, z - p.position.z) > near; t += 1 / 60) G.update(1 / 60);
    delete p.setIntent;
    return { t: +t.toFixed(1), left: +Math.hypot(x - p.position.x, z - p.position.z).toFixed(1) };
  }, [x, z, near]);
  for (const [name, x, z, near] of [['wind beacon', -11, -20, 7], ['storm beacon', -84, 46, 11], ['south beach', 0, 43, 4], ['tide beacon', 82, -4, 9], ['Heartstone', 0, 14, 6]]) {
    const r = await go(x, z, near);
    check(`reaches the ${name} on foot`, r.left <= near && r.t < 20, JSON.stringify(r));
  }

  const before = await g.page.evaluate(() => { const G = window.game; const n = [G.renderer.info.memory.geometries, G.physics.world.bodies.len(), G.physics.world.colliders.len()]; for (let i = 0; i < 5; i++) { for (const p of ['bolt', 'frost', 'gale', 'surge']) G.powers.cast(p, { x: 0, z: -1 }); for (let k = 0; k < 100; k++) G.update(1 / 60); G.restart(); } return n; });
  const after = await g.page.evaluate(() => { const G = window.game; return [G.renderer.info.memory.geometries, G.physics.world.bodies.len(), G.physics.world.colliders.len()]; });
  check('restarting does not leak bodies or meshes', JSON.stringify(before) === JSON.stringify(after), `${before} -> ${after}`);

  await g.page.evaluate(() => { const G = window.game; G.last = performance.now(); G.renderer.setAnimationLoop((t) => G.frame(t)); });
  const t0 = await g.page.evaluate(() => window.game.physics.time);
  await g.page.waitForTimeout(3000);
  const t1 = await g.page.evaluate(() => window.game.physics.time);
  check('the live loop runs', t1 - t0 > 0.5, `${(t1 - t0).toFixed(2)} s simulated in 3 s`);
  await g.manual();
}
