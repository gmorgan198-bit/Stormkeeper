// Plays the challenge from start to finish with the real powers, travelling by teleport.
export default async function challenge({ g, check }) {
  const phase = () => g.page.evaluate(() => ({ phase: window.game.director.challenge.phase, lit: [...window.game.director.challenge.lit], heart: window.game.director.challenge.heart, left: window.game.director.challenge.wavePower, time: window.game.director.challenge.time }));
  /** Stands at (x, z), looks towards (tx, tz) and casts whenever ready. */
  const post = async (power, x, z, tx, tz, seconds, done) => {
    await g.page.evaluate(([x, z, tx, tz]) => {
      const G = window.game, V = G.player.position.constructor;
      G.player.place(new V(x, Math.max(2, G.waves.sample(x, z).y) + 6, z));
      G.camera.snap(G.player.position, Math.atan2(x - tx, z - tz));
    }, [x, z, tx, tz]);
    await g.step(0.8);
    for (let t = 0; t < seconds; t += 0.5) {
      await g.page.evaluate((p) => { const G = window.game; G.camera.snap(G.player.position, G.camera.yaw); G.input.pressPower(p); }, power);
      await g.step(0.5);
      if (done(await phase())) return true;
    }
    return false;
  };
  await g.page.evaluate(() => window.game.restart());
  await g.step(0.5);
  await g.shot('challenge-start');
  check('storm beacon lights once the wall is down', await post('bolt', -84, 60, -84, 46, 30, (s) => s.lit.includes('storm')));
  await g.shot('challenge-storm');
  check('tide beacon lights when frozen', await post('frost', 82, 6, 82, -4, 14, (s) => s.lit.includes('tide')));
  await g.shot('challenge-tide');
  check('wind beacon lights when spun', await post('gale', -11, -10, -11, -20, 14, (s) => s.lit.includes('wind')));
  await g.shot('challenge-wind');
  await g.page.evaluate(() => { const G = window.game, V = G.player.position.constructor; G.player.place(new V(0, 4, 43)); G.camera.snap(G.player.position, Math.PI); });
  let s = await phase();
  for (let i = 0; i < 40 && s.phase !== 'wave'; i++) { await g.step(0.5); s = await phase(); }
  check('a giant wave follows', s.phase === 'wave', JSON.stringify(s));
  await g.step(3); await g.shot('challenge-wave');
  const won = await post('surge', 0, 43, 0, 100, 60, (x) => x.phase === 'won');
  await g.step(0.4); await g.shot('challenge-won');
  check('surges break the wave and win', won, JSON.stringify(await phase()));
  await g.step(6); await g.shot('challenge-result');
  check('results appear', await g.page.locator('.end .btn').isVisible());
  await g.page.tap('.end .btn');
  s = await phase();
  check('play again starts over', s.phase === 'beacons' && !s.lit.length && s.heart === 100);
}
