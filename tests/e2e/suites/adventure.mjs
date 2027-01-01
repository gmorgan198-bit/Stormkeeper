// Finding, opening, clearing, falling, travelling and remembering.
export default async function adventure({ g, check }) {
  const run = (f, arg) => g.page.evaluate(f, arg), text = (sel) => g.page.locator(sel).textContent();
  await run(() => { const G = window.game; G.restart(); window.put = (x, z, y = 1) => { const V = G.player.position.constructor, r = G.physics.ray(new V(x, 60, z), new V(0, -1, 0), 90, 'terrain'); G.player.place(new V(x, 60 - r + y, z)); }; window.A = G.adventure; });
  await g.step(0.5);
  check('the goal names somewhere to go', (await text('.goal')).includes('Find '), await text('.goal'));
  await run(() => window.put(2, 40)); await g.step(0.4); await g.shot('court');
  check('walking into a place finds it', await run(() => window.A.journal.places.has('court')) && (await text('.banner b')) === 'Heartstone Court');
  await run(() => { window.A.safe = 0; window.A.hurt(3, window.game.player.position.clone()); });
  const low = await run(() => window.A.health); await run(() => window.put(3.9, 30, 1.5)); await g.step(2);
  check('the Heartstone heals', low === 5 && await run(() => window.A.health === 8));

  // Seals, each undone by its own element through the real keys
  const seal = async (id, x, z, y, key, hold, yaw) => {
    await run(([x, z, y, yaw]) => { const G = window.game; window.A.foes.clear(); window.A.foes.calm = true; window.put(x, z, y); G.camera.snap(G.player.position, yaw); }, [x, z, y, yaw]);
    await g.page.keyboard.press(key); await g.step(0.7);
    await g.page.keyboard.down('f'); await g.step(hold); await g.page.keyboard.up('f');
    check(`the seal at ${id} breaks`, await run((id) => window.A.journal.solved.has(id), id)); await g.shot(`seal-${id}`);
  };
  check('chests start sealed', await run(() => window.A.finds.boxes.filter((b) => window.A.journal.sealed(b.chest)).length === 13));
  await seal('ring', -42, 14, 1, '4', 0.8, Math.PI / 2);
  await seal('cove', -58, -25, 1, '1', 0.8, Math.PI / 2);
  await seal('turbine', -13, -30, 1, '2', 5, 0.2);
  await seal('lamp', 54, 45, 1, '4', 1, -0.4);
  await seal('tide', 112, -45, 1, '3', 4, 2.82);
  await run(() => window.put(-46.4, 17)); await g.step(0.8);
  check('an unsealed chest opens when you reach it', await run(() => window.A.journal.chests.has('ring')));
  await run(() => { const c = window.A.finds.boxes.find((b) => b.chest.id === 'falls').at, p = { x: 21.5, z: -31 }; window.put(p.x + (c.x - p.x) * 0.45, p.z + (c.z - p.z) * 0.45); }); await g.step(0.8); await g.shot('niche');
  check('the alcove behind the waterfall holds a heart', await run(() => window.A.journal.chests.has('falls') && window.A.journal.maxHealth === 10));
  check('nothing left a chest out of reach', await run(() => window.A.finds.boxes.every((b) => b.chest.seal === 'sea' || b.at.y > 0.3)));

  // Shards
  await run(() => { for (const i of [0, 1, 2, 3]) { const s = window.A.finds.spot(i); window.put(s.x, s.z); window.game.update(1 / 30); } });
  check('shards are picked up', await run(() => window.A.journal.shards.size >= 4));

  // A camp, cleared
  await run(() => { window.A.foes.calm = false; window.A.foes.clear(); window.put(-15, 24); }); await g.step(0.3);
  const n = await run(() => window.A.foes.count('ring'));
  check('a camp waits at the Old Ring', n === 4, `${n}`);
  await run(() => { for (const f of [...window.A.foes.living()]) if (f.camp === 'ring') window.A.foes.kill(f); }); await g.step(0.2);
  check('clearing it is remembered', await run(() => window.A.journal.camps.has('ring')) && (await text('.banner b')).includes('free'));
  await g.step(20);
  check('a cleared camp stays clear', await run(() => window.A.foes.count('ring') === 0));
  await run(() => window.A.journal.camps.delete('ring'));

  // Falling
  await run(() => { window.A.foes.clear(); window.A.safe = 0; window.A.fallen = 0; window.A.hurt(99, window.game.player.position.clone()); }); await g.step(0.6);
  await g.shot('fallen'); await g.step(2.4);
  const back = await run(() => { const p = window.game.player.position; return { health: window.A.health, max: window.A.journal.maxHealth, fallen: window.A.fallen, d: Math.hypot(p.x, p.z - 30), shards: window.A.journal.shards.size }; });
  check('falling costs nothing but the walk', back.health === back.max && back.fallen === 0 && back.d < 15 && back.shards >= 4, JSON.stringify(back));

  // The map
  await run(() => { window.A.journal.discover('sky'); window.A.foes.clear(); });
  await g.page.tap('.gear'); await g.shot('map');
  await g.page.locator('.spot[aria-label="Travel to Skyreach"]').click(); await g.step(1);
  check('the map carries you to a place you know', await run(() => !window.game.paused && window.game.player.position.y > 27));
  for (const id of ['court', 'ring', 'hollow', 'sky', 'falls', 'pines', 'bridge', 'head', 'cove', 'tide', 'storm', 'cinder', 'kiln']) {
    const r = await run((id) => { const G = window.game, V = G.player.position.constructor; window.A.foes.clear(); window.A.foes.calm = true; window.A.journal.discover(id); window.A.travel(id); for (let i = 0; i < 40; i++) G.update(1 / 60); const p = G.player; return { motion: p.motion, y: +p.position.y.toFixed(1), d: +Math.hypot(p.position.x - window.A.finds.boxes[0].at.x).toFixed(0), stuck: !!G.physics.ray(p.position.clone().setY(p.position.y + 0.5), new V(0, 1, 0), 1.5, 'solid') }; }, id);
    if (r.motion !== 'ground' || r.stuck) check(`arriving at ${id} is on open ground`, false, JSON.stringify(r));
  }
  check('every arrival is on open ground', true);

  // Saving
  await run(() => window.A.save());
  const kept = await run(() => JSON.stringify(window.A.journal));
  await g.page.reload(); await g.page.waitForFunction(() => window.game?.playing === false && !document.querySelector('.title .btn')?.disabled, null, { timeout: 120000 });
  check('progress survives closing the page', await run(() => JSON.stringify(window.game.adventure.journal)) === kept);
  await g.page.tap('.title .btn'); await g.manual(); await g.step(0.3);
  await g.page.tap('.gear'); await g.page.locator('.tab', { hasText: 'Saves' }).click();
  const again = '.save.end .btn'; await g.page.locator(again).click(); const asked = await text(again); await g.page.locator(again).click(); await g.step(0.2);
  check('starting over asks first, then clears everything', asked.includes('Begin again') && await run(() => window.game.adventure.journal.chests.size === 0 && window.game.adventure.journal.shards.size < 2));
}
