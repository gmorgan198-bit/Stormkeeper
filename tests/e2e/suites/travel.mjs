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
  await g.page.evaluate(() => { const G = window.game; G.restart(); G.adventure.foes.calm = true; G.adventure.populate = () => {}; });
  // Every path, by way of its bends.
  const way = [
    ['Heartstone Court', 2, 52, 3], ['', 4, 37, 5], ['', -10, 31, 3], ['', -22, 26, 3], ['the Old Ring', -40, 18, 4], ['', -24, 27, 3], ['', -14, 40, 4], ['Ember Hollow', -28, 47, 4],
    ['', -10, 38, 4], ['', -6, 22, 4], ['', -7, 8, 3], ['', -25, -6, 3], ['', -45, -20, 3], ['', -49, -40, 3], ['', -33, -56, 3], ['', -12, -60, 3], ['', 5, -51, 3], ['', 1, -42, 3], ['Skyreach', -9, -38, 4],
  ];
  const legs = [['from the beach to the summit', way],
    ['round to the cove', [['', -45, -20, 3], ['', -58, -12, 3], ['Quiet Cove', -63, -19, 3]], [-38, -14]],
    ['down to the falls', [['', 8, -5, 3], ['Mirror Falls', 17, -18, 3]], [-6, 8]],
    ['to the headland', [['', 26, 29, 3], ['', 42, 25, 3], ['', 39, 38, 3], ['', 48, 46, 3], ['Lantern Head', 54, 41, 3]], [11, 29]],
    ['over the bridge to the pines', [['', 50, 21, 3], ['Gull Bridge', 50, 8, 3], ['', 50, -6, 3], ['', 51, -24, 3], ['', 44, -46, 3], ['Whisper Pines', 34, -57, 4]], [44, 25]]];
  for (const [name, stops, from] of legs) {
    if (from) await g.page.evaluate(([x, z]) => { const G = window.game, p = G.player; p.place(p.position.clone().set(x, 40, z)); for (let i = 0; i < 300 && p.motion !== 'ground'; i++) G.update(1 / 60); }, from);
    let t = 0, bad = null;
    for (const [stop, x, z, near] of stops) { const r = await go(x, z, near); t += r.t; if (r.left > near) { bad = `stopped ${r.left} m from ${stop || `${x}, ${z}`}`; break; } }
    check(`a way on foot ${name}`, !bad, bad ?? `${t.toFixed(0)} s`);
  }
  const found = await g.page.evaluate(() => [...window.game.adventure.journal.places]);
  check('walking them finds all nine places on the island', found.length === 9, found.join(' '));
  for (const [name, x, z] of [['Tide Rest', 124, -54], ['Stormwatch', -106, 68]]) {
    await g.page.evaluate((west) => { const p = window.game.player; p.place(p.position.clone().set(west ? -60 : 78, 3, west ? 62 : -24)); }, x < 0);
    const r = await go(x, z, 6);
    check(`reaches ${name} over the sea`, r.left <= 6 && r.t < 20, JSON.stringify(r));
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
