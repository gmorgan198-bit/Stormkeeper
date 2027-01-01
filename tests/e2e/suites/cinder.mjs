/** Cinder Isle from the beach to the last blow, and the sky above it. */
export default async function cinder({ g, check }) {
  const run = (f, arg) => g.page.evaluate(f, arg), text = (sel) => g.page.locator(sel).textContent();
  await run(() => {
    const G = window.game, V = G.player.position.constructor; window.V = V; window.A = G.adventure; G.restart(); A.foes.calm = true; A.fixedWeather = 0.1;
    window.out = (turn, d) => { const c = Math.cos(turn), s = Math.sin(turn); return [-118 + (0.8 * c - 0.6 * s) * d, -88 + (0.6 * c + 0.8 * s) * d]; };
    window.put = (x, z, tx = -118, tz = -88) => { const r = G.physics.ray(new V(x, 60, z), new V(0, -1, 0), 90, 'terrain'); G.player.place(new V(x, 61 - r, z)); G.player.facing = Math.atan2(tx - x, tz - z); G.camera.snap(G.player.position, G.player.facing + Math.PI); };
  });
  const key = async (k, hold) => { await g.page.keyboard.press(k); await g.step(0.6); await g.page.keyboard.down('f'); await g.step(hold); await g.page.keyboard.up('f'); await g.step(0.3); };

  // The gate is shut until all three altars wake, each to its own element through the real keys
  await run(() => window.put(...window.out(0, 24))); await g.step(0.3);
  const wall = () => run(() => { const G = window.game, a = window.out(0, 24), d = new window.V(-0.8, 0, -0.6); return G.physics.ray(new window.V(a[0], 9, a[1]), d, 9, 'solid') !== null; });
  check('the gate of the Kiln is shut', await wall());
  for (const [name, turn, k, hold] of [['fire', 1.35, '5', 1], ['stars', Math.PI, '6', 1], ['water', -1.35, '1', 1]]) {
    await run(([t]) => window.put(...window.out(t, 37.5), ...window.out(t, 28.5)), [turn]); await g.step(0.2);
    await key(name === 'fire' ? '3' : '5', 0.8);
    const wrong = await run(() => window.A.journal.altars.filter(Boolean).length);
    await key(k, hold);
    const now = await run(() => window.A.journal.altars.filter(Boolean).length);
    check(`the altar of ${name} wakes to its own element only`, now === wrong + 1, `${wrong} -> ${now}`); await g.shot(`altar-${name}`);
  }
  await g.step(3.6);
  check('the gate opens once all three are awake', !(await wall()));

  // Lava burns, and cold makes it a floor
  const burn = await run(() => { const G = window.game, [x, z] = window.out(-1.35, 24.5); window.A.safe = 0; window.A.health = 8; G.player.place(new window.V(x, 4.5, z)); let top = 0; for (let i = 0; i < 90; i++) { G.update(1 / 60); top = Math.max(top, G.player.position.y); } return { hp: window.A.health, top: +top.toFixed(1) }; });
  check('lava singes and throws you out', burn.hp < 8 && burn.top > 5, JSON.stringify(burn));
  const crust = await run(() => { const G = window.game, [x, z] = window.out(-1.35, 24.5); window.A.safe = 0; window.A.health = 8; G.living.freeze(x, z, 4, 2); G.player.place(new window.V(x, 4, z)); for (let i = 0; i < 90; i++) G.update(1 / 60); return { hp: window.A.health, motion: G.player.motion, y: +G.player.position.y.toFixed(2), slip: G.player.slip }; });
  check('frozen lava carries you, and is not slippery', crust.hp === 8 && crust.motion === 'ground' && !crust.slip, JSON.stringify(crust));
  await run(() => window.game.camera.snap(window.game.player.position, 1)); await g.step(0.2); await g.shot('lava-crust');

  // Up the path on foot, through the gate
  const walk = await run(() => { const G = window.game, p = G.player, proto = Object.getPrototypeOf(p); window.put(...window.out(0, 33)); let t = 0; for (const d of [18.6, 12, 4]) { const [x, z] = window.out(0, d); p.setIntent = function (a, b, c, h) { const dx = x - p.position.x, dz = z - p.position.z, m = Math.hypot(dx, dz); proto.setIntent.call(this, dx / m, dz / m, false, h); }; for (let i = 0; i < 480 && Math.hypot(x - p.position.x, z - p.position.z) > 2; i++, t++) G.update(1 / 60); } delete p.setIntent; return { left: +Math.hypot(p.position.x + 118, p.position.z + 88).toFixed(1), s: +(t / 60).toFixed(1), y: +p.position.y.toFixed(1) }; });
  check('the path leads from the beach into the arena', walk.left < 7 && walk.y > 7, JSON.stringify(walk));

  // Scoria
  await run(() => { window.A.foes.clear(); window.A.arrived = true; window.A.safe = 1e9; window.A.foes.calm = false; }); await g.step(0.5);
  const met = await run(() => { const f = [...window.A.foes.living()].find((x) => x.kind === 'wyrm'); window.w = f; return f && { mood: f.mood, buried: f.buried, hp: f.hp }; });
  check('Scoria waits in the lava until you come', !!met && met.buried, JSON.stringify(met)); await g.shot('scoria-waits');
  check('nothing reaches it down there', await run(() => { const was = window.w.hp; window.game.powers.emit('surge', window.w.position.clone(), 4, new window.V(1, 0, 0), 40); return window.w.hp === was; }));
  const acts = await run(() => { const G = window.game, W = window.A.foes.wyrm, seen = [], high = { spit: 0 }; for (let i = 0; i < 60 * 24; i++) { G.update(1 / 60); if (seen[seen.length - 1] !== W.act) seen.push(W.act); if (window.A.foes.orbs.some((o) => o.on && o.hot)) high.spit = 1; } return { seen, high }; });
  check('it rises, spits, strikes and lies stuck', ['rise', 'spit', 'aim', 'strike', 'stuck', 'back', 'sink'].every((a) => acts.seen.includes(a)) && acts.high.spit === 1, acts.seen.join(' '));
  const reach = (act) => run((act) => { const G = window.game, W = window.A.foes.wyrm; for (let i = 0; i < 60 * 30 && W.act !== act; i++) G.update(1 / 60); return W.act === act; }, act);
  await reach('stuck'); await g.step(0.2); await g.shot('scoria-stuck');
  const stuck = await run(() => { const f = window.w, p = f.position, was = f.hp; const d = Math.hypot(p.x + 118, p.z + 88); const hit = (k) => { const h = f.hp; f.frozen = 0; window.game.powers.emit(k, p.clone(), 2, new window.V(1, 0, 0), 20, -1, false, undefined, 'burst'); return h - f.hp; }; return { d: +d.toFixed(1), water: hit('surge'), fire: hit('ember'), was }; });
  check('it strikes inside the arena, and water bites where fire does not', stuck.d < 11 && stuck.water > stuck.fire * 3, JSON.stringify(stuck));
  const hit = await run(() => { const G = window.game, W = window.A.foes.wyrm; window.A.safe = 0; window.A.health = 8; let least = 8; for (let i = 0; i < 60 * 20; i++) { G.update(1 / 60); least = Math.min(least, window.A.health); if (least < 8) break; } window.A.safe = 1e9; window.A.health = 8; return least; });
  check('standing still gets you hurt', hit < 8, `${hit}`);
  await run(() => { window.w.hp = window.w.breed.hp * 0.3; }); const brood = await run(() => { const G = window.game; for (let i = 0; i < 60 * 25; i++) { G.update(1 / 60); if (window.A.foes.count('kiln') > 1) return true; } return false; });
  check('hurt enough, it calls a brood', brood); await g.shot('scoria-brood');
  check('later it makes the floor erupt', await reach('rain')); await g.step(1.4); await g.shot('scoria-rain');
  const home = await run(() => { const G = window.game; window.put(...window.out(0, 40)); for (let i = 0; i < 240; i++) G.update(1 / 60); return { mood: window.w.mood, full: window.w.hp === window.w.breed.hp }; });
  check('leave, and it sinks back and mends', home.full && home.mood === 'rest', JSON.stringify(home));
  await run(() => { window.put(...window.out(0, 4)); window.A.foes.kill(window.w); }); await g.step(0.4);
  check('beating it clears the Kiln and its brood', await run(() => window.A.journal.camps.has('kiln') && window.A.foes.count('kiln') === 0) && (await text('.banner b')).includes('beaten'));
  check('the wyrm is gone from sight', await run(() => window.A.foes.wyrm.body.mesh.count === 0));

  // Cinderlings: their blast hurts you and each other
  const blast = await run(() => { const G = window.game, F = window.A.foes; F.clear(); window.put(...window.out(0, 30)); const [x, z] = window.out(0.1, 26); window.A.safe = 0; window.A.health = 8; F.spawn('cinder', x, z); let hp = 8, left = 1; for (let i = 0; i < 420; i++) { G.update(1 / 60); hp = Math.min(hp, window.A.health); left = [...F.living()].filter((f) => f.kind === 'cinder').length; if (!left) break; } return { hp, left }; });
  check('a cinderling runs at you and goes off', blast.hp < 8 && blast.left === 0, JSON.stringify(blast));
  const chain = await run(() => { const G = window.game, F = window.A.foes; F.clear(); window.A.safe = 1e9; F.calm = true; const [x, z] = window.out(0, 30); const c = [0, 2, 4].map((i) => F.spawn('cinder', x + i, z)); F.kill(c[0]); for (let i = 0; i < 40; i++) G.update(1 / 60); return c.filter((f) => f.alive).length; });
  check('one sets off the next', chain === 0, `${chain} left`);

  // The sky, and resting
  await run(() => { window.game.sky.hour = 0.82; window.put(4, 60, 2, 30); }); await g.step(0.4); await g.shot('night');
  const night = await run(() => ({ flies: window.game.fireflies.points.visible, hour: window.game.sky.hour }));
  await run(() => { window.game.sky.hour = 0.3; window.A.foes.clear(); window.put(2, 40); }); await g.step(0.3);
  const noon = await run(() => window.game.fireflies.points.visible);
  check('fireflies come out at night only', night.flies && !noon);
  await g.page.tap('.gear'); await g.page.locator('.btn', { hasText: 'Rest until nightfall' }).click(); await g.step(0.3);
  check('resting at the Heartstone brings the night', await run(() => window.game.sky.hour > 0.66 && window.A.health === window.A.journal.maxHealth && !window.game.paused));
  check('a day goes by on its own', await run(() => { const G = window.game, h = G.sky.hour; G.sky.haste = 60; for (let i = 0; i < 60; i++) G.update(1 / 60); G.sky.haste = 1; return Math.abs(G.sky.hour - h - 60 / 720) < 0.01; }));
}
