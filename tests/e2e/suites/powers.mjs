export default async function powers({ g, check }) {
  // Stand on the south beach, facing the sea, with loose bodies in reach.
  const setup = (props) => g.page.evaluate((props) => {
    const G = window.game, p = G.player, V = p.position.constructor;
    G.restart(); G.adventure.populate = () => {}; G.powers.reset(); G.waves.surges.length = 0;
    const z = 80;
    p.place(new V(0, 3, z));
    G.camera.snap(p.position, Math.PI);
    const list = [...G.floaters.all()];
    props.forEach(([x, z], i) => G.physics.teleport(list[i], new V(x, G.waves.sample(x, z).y + 0.3, z)));
  }, props);
  const bodies = (n) => g.page.evaluate((n) => [...window.game.floaters.all()].slice(0, n).map((a) => a.position.toArray()), n);
  // Chooses on the wheel, then holds the burst button until its ring fills, so the whole input path is covered.
  const press = (sel, type = 'pointerdown') => g.page.locator(sel).dispatchEvent(type, { pointerId: 7 });
  const tap = async (cls) => {
    await press('.pick'); await press('.pick', 'pointerup'); await press(`.petal.${cls}`); await g.step(1 / 30);
    await press('.burst'); await g.step(0.5); await press('.burst', 'pointerup');
  };

  const read = (f) => g.page.evaluate(f);

  // Wind
  await setup([[1, 90], [-1, 96]]);
  await g.step(0.3);
  await tap('gale');
  check('gale does not fire in one frame', await read(() => [...window.game.powers.whirlwinds.live()].length === 0));
  await g.step(1.5); await g.shot('power-gale');
  check('gale lifts the caster', await read(() => window.game.player.position.y > 2.5));
  let high = 0;
  for (let i = 0; i < 12; i++) { await g.step(0.4); high = Math.max(high, ...(await bodies(2)).map((b) => b[1])); }
  check('the whirlwind lifts loose bodies', high > 3, `highest ${high.toFixed(1)}`);
  await g.step(3);
  check('the whirlwind dies out', await read(() => [...window.game.powers.whirlwinds.live()].length === 0));

  // Water
  await setup([[0, 111]]);
  await g.step(0.3);
  let before = await bodies(1);
  await tap('surge'); await g.step(0.6);
  check('surge gathers before it goes', await read(() => window.game.waves.surges.length === 0));
  await g.step(2.4); await g.shot('power-surge');
  const amp = await read(() => { let m = 0; for (let z = 78; z < 118; z += 0.5) m = Math.max(m, window.game.waves.sample(0, z).y); return m; });
  await g.step(2.5);
  let after = await bodies(1);
  check('surge raises a wave that carries bodies', amp > 1.8 && after[0][2] - before[0][2] > 4, `crest ${amp.toFixed(2)}, body ${before[0][2].toFixed(1)} -> ${after[0][2].toFixed(1)}`);

  // Ice, met the way a player meets it: from the water.
  await setup([]);
  await read(() => { const G = window.game; G.player.place(G.player.position.clone().set(0, 0.5, 111)); });
  await g.step(1.2);
  const frozen = () => read(() => { const G = window.game; let n = 0; for (let x = -16; x <= 16; x++) for (let z = 97; z <= 137; z++) if (G.living.iceAt(x, z) > 0.35) n++; return n; });
  const state = () => read(() => { const { player: p, waves, living } = window.game, { x, y, z } = p.position; return { motion: p.motion, slip: p.slip, z: +z.toFixed(1), above: +(y - waves.sample(x, z).y).toFixed(2), ice: +living.iceAt(x, z).toFixed(2) }; });
  const swam = (await state()).motion;
  await tap('frost'); await g.step(1.1);
  const some = await frozen();
  await g.step(2.4);
  const all = await frozen(), raised = await state();
  check('ice creeps outward', some > 0 && some < all * 0.7 && all > 200, `${some} then ${all} square metres`);
  check('ice lifts out a swimmer', swam === 'swim' && raised.motion === 'ground' && raised.above > 0.9 && raised.slip, `${swam}, then ${JSON.stringify(raised)}`);
  await g.shot('power-frost');
  await read(() => { const G = window.game; G.player.place(G.player.position.clone().set(0, 0.3, 103.5)); });
  await g.step(0.3);
  const outside = await state(), steps = [];
  await g.page.keyboard.down('w');
  for (let i = 0; i < 9; i++) { await g.step(0.25); steps.push(await state()); }
  await g.page.keyboard.up('w');
  const walked = steps.filter((s) => s.ice > 0.5);
  check('a swimmer can climb onto the ice and run across it', outside.motion === 'swim' && walked.length > 3 && walked.slice(1).every((s) => s.motion === 'ground' && s.above > 0.9), JSON.stringify(steps.map((s) => [s.z, s.motion, s.above])));
  await read(() => { const G = window.game; G.player.place(G.player.position.clone().set(0, 3, 119)); });
  await g.step(9);
  const later = await state();
  check('the ice lasts', later.motion === 'ground' && later.ice > 0.9, JSON.stringify(later));
  await g.step(17);
  check('ice melts away', (await frozen()) < all * 0.1 && await read(() => window.game.player.motion === 'swim' && window.game.waves.ices.length === 0), `${await frozen()} left`);

  // Lightning
  await setup([[0, 95], [4, 99]]);
  await g.step(0.4);
  await tap('bolt'); await g.step(0.75);
  const still = await read(() => [...window.game.floaters.all()][0].body.linvel().y);
  await g.step(0.62); await g.shot('power-bolt');
  const flung = await read(() => [...window.game.floaters.all()].slice(0, 2).map((a) => a.body.linvel().y));
  check('bolt charges, then blasts its target and conducts through water', still < 2.5 && flung.every((v) => v > 1), `${still.toFixed(1)}, then ${flung.map((v) => v.toFixed(1)).join(' ')}`);
  check('cooldown blocks an instant repeat', await read(() => window.game.powers.cast('bolt', { x: 0, z: 0 }) === false));
  await read(() => window.game.restart());
  await g.step(1);
}
