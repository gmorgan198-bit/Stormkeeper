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

  const read = (f) => g.page.evaluate(f);

  // Wind
  await setup([[1, 56], [-1, 62]]);
  await g.step(0.3);
  await tap('gale');
  check('gale does not fire in one frame', await read(() => [...window.game.powers.whirlwinds.live()].length === 0));
  await g.step(1.1); await g.shot('power-gale');
  check('gale lifts the caster', await read(() => window.game.player.position.y > 2.5));
  let high = 0;
  for (let i = 0; i < 12; i++) { await g.step(0.4); high = Math.max(high, ...(await bodies(2)).map((b) => b[1])); }
  check('the whirlwind lifts loose bodies', high > 3, `highest ${high.toFixed(1)}`);
  await g.step(3);
  check('the whirlwind dies out', await read(() => [...window.game.powers.whirlwinds.live()].length === 0));

  // Water
  await setup([[0, 78]]);
  await g.step(0.3);
  let before = await bodies(1);
  await tap('surge'); await g.step(0.6);
  check('surge gathers before it goes', await read(() => window.game.waves.surges.length === 0));
  await g.step(2.4); await g.shot('power-surge');
  const amp = await read(() => { let m = 0; for (let z = 45; z < 85; z += 0.5) m = Math.max(m, window.game.waves.sample(0, z).y); return m; });
  await g.step(2.5);
  let after = await bodies(1);
  check('surge raises a wave that carries bodies', amp > 1.8 && after[0][2] - before[0][2] > 4, `crest ${amp.toFixed(2)}, body ${before[0][2].toFixed(1)} -> ${after[0][2].toFixed(1)}`);

  // Ice
  const plates = () => read(() => window.game.physics.actors.filter((a) => a.body.isKinematic()).length);
  const solid = await plates();
  await setup([]);
  await g.page.evaluate(() => { const G = window.game; G.player.place(G.player.position.clone().set(0, 2, 56)); });
  await tap('frost'); await g.step(1.1);
  const some = (await plates()) - solid;
  await g.step(2.4);
  const all = (await plates()) - solid;
  check('ice creeps outward', some > 0 && some < all * 0.7 && all > 12, `${some} then ${all} plates`);
  await g.page.evaluate(() => { const G = window.game, i = G.waves.ices[0]; G.player.place(G.player.position.clone().set(i.x, 4, i.z)); });
  await g.step(1.5); await g.shot('power-frost');
  const ice = await read(() => ({ motion: window.game.player.motion, y: window.game.player.position.y, slip: window.game.player.slip }));
  check('ice holds the player and is slippery', ice.motion === 'ground' && ice.y > 0.8 && ice.slip, JSON.stringify(ice));
  await g.step(10.5);
  const loose = await read(() => window.game.physics.actors.filter((a) => a.body.isDynamic() && a.draft > 0.7 && a.draft < 0.72).map((a) => a.position.y));
  check('ice breaks into plates that float', loose.length > 12 && loose.filter((y) => y > -1.2).length > loose.length * 0.9, `${loose.length} plates, lowest ${Math.min(...loose).toFixed(2)}`);
  await g.step(9);
  check('ice melts away', (await plates()) === solid && await read(() => window.game.waves.ices.length === 0));

  // Lightning
  await setup([[0, 62], [4, 66]]);
  await g.step(0.4);
  await tap('bolt'); await g.step(0.8);
  const still = await read(() => [...window.game.floaters.all()][0].body.linvel().y);
  await g.step(0.62); await g.shot('power-bolt');
  const flung = await read(() => [...window.game.floaters.all()].slice(0, 2).map((a) => a.body.linvel().y));
  check('bolt charges, then blasts its target and conducts through water', still < 2.5 && flung.every((v) => v > 1), `${still.toFixed(1)}, then ${flung.map((v) => v.toFixed(1)).join(' ')}`);
  check('cooldown blocks an instant repeat', await read(() => window.game.powers.cast('bolt', { x: 0, z: 0 }) === false));
  await read(() => window.game.restart());
  await g.step(1);
}
