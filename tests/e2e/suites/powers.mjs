export default async function powers({ g, check }) {
  // Stand on the south beach, facing the sea, with loose bodies in reach.
  const setup = (props) => g.page.evaluate((props) => {
    const G = window.game, p = G.player, V = p.position.constructor;
    G.restart(); G.powers.reset(); G.waves.surges.length = 0;
    const z = 47;
    p.place(new V(0, Math.max(1, G.waves.sample(0, z).y) + 1, z));
    G.camera.snap(p.position, Math.PI);
    const list = [...G.floaters.all()];
    props.forEach(([x, z], i) => G.physics.teleport(list[i], new V(x, G.waves.sample(x, z).y + 0.3, z)));
  }, props);
  const bodies = (n) => g.page.evaluate((n) => [...window.game.floaters.all()].slice(0, n).map((a) => a.position.toArray()), n);
  // Taps the real button, so the whole input path is covered.
  const tap = async (cls) => { await g.page.locator(`.power.${cls}`).dispatchEvent('pointerdown'); await g.step(1 / 30); };

  await setup([[1, 53], [-1, 62]]);
  await g.step(0.3);
  let before = await bodies(2);
  await tap('gale'); await g.step(0.25); await g.shot('power-gale');
  check('gale lifts the caster', await g.page.evaluate(() => window.game.player.position.y > 2.5));
  await g.step(0.5);
  let after = await bodies(2);
  check('gale blows bodies away', after[0][2] - before[0][2] > 2, `${before[0][2]} -> ${after[0][2]}`);

  await setup([[0, 78]]);
  await g.step(0.3);
  before = await bodies(1);
  await tap('surge'); await g.step(0.9); await g.shot('power-surge');
  const amp = await g.page.evaluate(() => { let m = 0; for (let z = 45; z < 85; z += 0.5) m = Math.max(m, window.game.waves.sample(0, z).y); return m; });
  await g.step(1.6);
  after = await bodies(1);
  check('surge raises a wave that carries bodies', amp > 1.8 && after[0][2] - before[0][2] > 4, `crest ${amp.toFixed(2)}, body ${before[0][2].toFixed(1)} -> ${after[0][2].toFixed(1)}`);

  await setup([]);
  await g.page.evaluate(() => { const G = window.game; G.player.place(G.player.position.clone().set(0, 2, 60)); });
  await tap('frost'); await g.step(1.2);
  await g.page.evaluate(() => { const G = window.game, i = G.waves.ices[0]; G.player.place(G.player.position.clone().set(i.x, 4, i.z)); });
  await g.step(1.5); await g.shot('power-frost');
  const ice = await g.page.evaluate(() => ({ motion: window.game.player.motion, y: window.game.player.position.y }));
  check('frost makes ice you can stand on', ice.motion === 'ground' && ice.y > 0.8, JSON.stringify(ice));

  await setup([[0, 62], [4, 66]]);
  await g.step(0.4);
  await tap('bolt'); await g.step(0.06); await g.shot('power-bolt');
  const flung = await g.page.evaluate(() => [...window.game.floaters.all()].slice(0, 2).map((a) => a.body.linvel().y));
  check('bolt blasts its target and conducts through water', flung.every((v) => v > 1), flung.map((v) => v.toFixed(1)).join(' '));
  check('cooldown blocks an instant repeat', await g.page.evaluate(() => window.game.powers.cast('bolt', { x: 0, z: 0 }) === false));
  await g.page.evaluate(() => window.game.restart());
  await g.step(1);
}
