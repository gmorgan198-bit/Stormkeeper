export default async function water({ g, check, state }) {
  await g.page.evaluate(() => { window.game.adventure.fixedWeather = 0.9; window.game.giantWave(0, 9); });
  await g.step(7);
  const parity = await g.page.evaluate(() => window.waveParity());
  check('GPU and physics waves agree', parity.error < 0.02 && parity.highest > 6, JSON.stringify(parity));

  // Run out to sea: the player should skim, then swim when stopped.
  await g.page.evaluate(() => { const p = window.game.player; p.place(p.position.clone().set(0, 3, 108)); });
  await g.shot('giant-wave');
  await g.page.evaluate(() => { window.game.player.setIntent = function (x, z, j, h) { Object.getPrototypeOf(this).setIntent.call(this, 0.3, 0.95, j, h); }; });
  await g.step(1.6);
  const a = await state();
  check('player skims at speed', a.motion === 'skim' || a.motion === 'air', JSON.stringify(a));
  await g.shot('skim');
  await g.page.evaluate(() => { delete window.game.player.setIntent; });
  await g.step(4);
  const b = await g.page.evaluate(() => { const p = window.game.player; return { motion: p.motion, gap: p.position.y - window.game.waves.sample(p.position.x, p.position.z).y }; });
  check('player floats when still', b.motion === 'swim' && Math.abs(b.gap) < 1.2, JSON.stringify(b));
  const drift = await g.page.evaluate(() => [...window.game.floaters.all()].map((f) => f.position.y - window.game.waves.sample(f.position.x, f.position.z).y));
  check('floaters stay at the surface', drift.filter((d) => Math.abs(d) < 1).length > drift.length * 0.8, drift.map((d) => d.toFixed(1)).join(' '));
  await g.page.evaluate(() => { const g = window.game; g.adventure.fixedWeather = null; g.restart(); });
  await g.step(1);
}
