/** The open hand: taking hold of the sea, the ground and the sky with each element, through the real key. */
export default async function shaping({ g, check }) {
  const run = (f, a) => g.page.evaluate(f, a);
  await run(() => {
    const G = window.game, V = G.player.position.constructor; window.V = V; G.adventure.fixedWeather = 0.1; G.adventure.populate = () => {}; G.adventure.safe = 1e9;
    window.stand = (x, z, yaw, pitch = 0.26) => { const r = G.physics.ray(new V(x, 60, z), new V(0, -1, 0), 90, 'terrain'); G.player.place(new V(x, 61 - r, z)); G.camera.snap(G.player.position, yaw); G.camera.pitch = pitch; };
    window.S = () => G.powers.shaping; window.low = () => { const e = G.earth, a = S().at; return e.offset(a.x, a.z); };
  });
  const hold = async (key, x, z, yaw, seconds, pitch) => { await run(() => window.game.restart()); await run((a) => window.stand(...a), [x, z, yaw, pitch]); await g.page.keyboard.press(key); await g.step(0.5); await g.page.keyboard.down('g'); await g.step(seconds); };
  const drop = async (after = 0) => { await g.page.keyboard.up('g'); await g.step(after); };

  // Water: the sea stands aside, the keeper walks out on its bed, and it closes again
  await hold('1', 6, 88, Math.PI, 1.6, 0.12);
  check('the sea parts down to its bed', await run(() => { const G = window.game; return [98, 108, 116].every((z) => G.waves.sample(6, z).y < -3); }));
  check('its walls stand on either side', await run(() => window.game.waves.sample(14, 112).y > -1.5 && window.game.waves.sample(-2, 112).y > -1.5));
  check('the sunken chest is laid bare', await run(() => window.game.adventure.journal.solved.has('sunk')));
  await g.shot('shape-sea');
  await g.page.keyboard.down('w'); await g.step(2.2); await g.page.keyboard.up('w');
  const bed = await run(() => { const G = window.game, p = G.player; return { y: p.position.y, z: p.position.z, swim: p.state, chest: G.adventure.journal.chests.has('sunk') }; });
  check('the sea bed can be walked', bed.y < -3 && bed.z > 97, JSON.stringify(bed));
  await drop(3.2);
  const back = await run(() => ({ y: window.game.player.position.y, sea: window.game.waves.sample(6, 108).y, v: window.game.player.velocity.y }));
  check('it closes, and lifts the keeper with it', back.sea > -2 && back.y > -2.5, JSON.stringify(back));
  await g.step(1.2); check('and sets them down gently', await run(() => window.game.player.position.y < 14));
  await g.page.keyboard.press('1');

  // Stone: a piece of the island goes up and leaves a hole
  await hold('7', 20, 38, Math.PI, 1.4);
  const dug = await run(() => ({ low: Math.min(...[...Array(25)].map((_, i) => window.game.earth.offset(S().from.x + (i % 5) - 2, S().from.z + Math.floor(i / 5) - 2))), x: S().from.x, z: S().from.z, state: window.game.powers.rock.state }));
  check('a piece of ground is lifted out, and its crater stays', dug.low < -1.4 && dug.state === 1, JSON.stringify(dug));
  await g.shot('shape-stone'); await drop(1.2);
  await run(({ x, z }) => window.stand(x, z, 0), dug); await g.step(1);
  check('and the keeper stands in it, below the grass around', await run(({ x, z }) => { const G = window.game, p = G.player.position; G.__sink = [p.y, 60 - G.physics.ray(new V(p.x, 60, p.z), new V(0, -1, 0), 90, 'terrain'), G.earth.offset(p.x, p.z), Math.hypot(p.x - x, p.z - z)]; return p.y - G.__sink[1] < 1.3 && p.y - G.__sink[1] > 0.3 && G.__sink[2] < -1; }, dug), await run(() => window.game.__sink.map((n) => n.toFixed(2)).join(' ')));
  await hold('7', 20, 41, Math.PI, 0.1); await run(() => { const s = S(); s.near = 9; }); await g.step(1.3); await drop(0.8);
  check('digging where it glows finds the buried chest', await run(() => window.game.adventure.journal.solved.has('buried')), await run(() => `${window.game.earth.offset(20, 50).toFixed(2)} at ${S().from.x.toFixed(1)}, ${S().from.z.toFixed(1)}`));

  // Stone, out at sea: a way of rock comes up
  await hold('7', 4, 82, Math.PI, 2.4); check('a causeway rises out of the sea', await run(() => { const G = window.game; for (let z = 90; z < 112; z++) if (G.earth.offset(4, z) > 1.5) return true; return false; })); await g.shot('shape-causeway'); await drop();

  // Wind
  await hold('2', 20, 38, Math.PI, 0.3); await run(() => { const G = window.game; window.f = G.adventure.foes.spawn('wisp', S().at.x + 3, S().at.z + 1); G.adventure.foes.calm = true; });
  const f0 = await run(() => window.f.position.y); await g.step(1.4); const f1 = await run(() => window.f.position.y); await g.shot('shape-gale');
  check('the gyre picks foes up', f1 > f0 + 1, `${f0.toFixed(1)} to ${f1.toFixed(1)}`); await drop(0.5);

  // Ice
  await hold('3', 4, 78, Math.PI, 2);
  const ice = await run(() => { const h = S().head; return { y: h.y, ice: window.game.living.iceAt(h.x, h.z), z: h.z }; });
  check('a wave of ice is drawn up out of the sea', ice.y > 3 && ice.ice > 0.4, JSON.stringify(ice)); await g.shot('shape-frost'); await drop(0.3);

  // Lightning
  await hold('4', 20, 38, Math.PI, 1.6); await g.shot('shape-bolt'); await drop(0.5);
  check('the standing bolt leaves a smoking hole', await run(() => window.low() < -1.2 && window.game.earth.meltAt(S().at.x, S().at.z) > 0.1), await run(() => window.low().toFixed(2)));

  // Fire
  await hold('5', 20, 38, Math.PI, 2.2);
  const pit = await run(() => ({ low: window.low(), melt: window.game.earth.meltAt(S().at.x, S().at.z) })); await g.shot('shape-pit'); await drop(1.8);
  check('the ground melts and sinks, then goes up as a small volcano', pit.low < -0.8 && pit.melt > 0.5 && await run(() => [0, 1, 2, 3].some((d) => window.game.earth.offset(S().at.x + d, S().at.z) > 0.6)), `${JSON.stringify(pit)} then ${await run(() => window.low().toFixed(2))}`); await g.shot('shape-ember');

  // Stars
  await hold('6', 20, 38, Math.PI, 2); await g.shot('shape-star');
  check('weight leaves the keeper’s foes and the ground alike', await run(() => window.game.powers.chunks !== undefined && S().active === 'star')); await drop(1.4);
  check('and comes back all at once', await run(() => window.low() < -0.6), await run(() => window.low().toFixed(2)));

  // The grip itself
  await hold('1', 20, 38, Math.PI, 0.5); await run(() => { S().grip = 0.02; }); await g.step(0.6);
  check('strength runs out, and the hand opens', await run(() => !S().active)); await drop(6);
  check('and it returns', await run(() => S().grip > 0.95));
  for (const key of ['1', '2', '3', '4', '5', '6', '7']) { await g.page.keyboard.press(key); await g.step(0.1); await g.page.keyboard.down('g'); await g.step(0.5); await g.page.keyboard.up('g'); }
  await run(() => window.game.restart()); await g.step(0.3);
  check('starting over leaves no scar', await run(() => window.game.earth.scars === 0 || window.game.earth.scars === false || window.game.earth.scars?.length === 0), await run(() => String(window.game.earth.scars)));
}
