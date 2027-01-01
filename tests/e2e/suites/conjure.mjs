/** What is taken up into the hand: changed, broken up, thrown with a real finger, steered and called back. Then the kept journeys. */
export default async function conjure({ g, check }) {
  const run = (f, a) => g.page.evaluate(f, a);
  await run(() => {
    const G = window.game, V = G.player.position.constructor; window.V = V; window.C = G.powers.conjure; G.adventure.fixedWeather = 0.1; G.adventure.populate = () => {}; G.adventure.safe = 1e9;
    window.stand = (x, z, yaw) => { const r = G.physics.ray(new V(x, 60, z), new V(0, -1, 0), 90, 'terrain'); G.player.place(new V(x, 61 - r, z)); G.camera.snap(G.player.position, yaw); };
    window.hand = (id) => { C.reset(); G.choose(id, true); G.powers.shaping.grip = 1; G.input.takeHand(); };
  });
  const S = () => run(() => ({ state: C.state, name: C.name, spin: +C.spin.toFixed(2), size: C.matter?.size, split: C.matter?.split, x: +C.at.x.toFixed(1), y: +C.at.y.toFixed(1), z: +C.at.z.toFixed(1), base: C.matter?.base, zone: window.game.input.zone }));
  const up = async (id, wait = 0.9) => { await run((i) => window.hand(i), id); await g.page.keyboard.press('g'); await g.step(wait); };
  const chip = async (word) => { await g.page.locator('.chip', { hasText: word }).dispatchEvent('pointerdown'); await g.step(0.1); };
  // A finger on the held thing. to: steps across the glass in pixels; each takes about a thirtieth of a second.
  const finger = async (to, rest = 0, lift = true, each = 1 / 30) => {
    const { zone } = await S(); let { x, y } = zone; await g.touch('touchStart', [{ x, y }]); await g.step(0.05 + rest);
    for (const [dx, dy] of to) { x += dx; y += dy; await g.touch('touchMove', [{ x, y }]); if (each) await g.step(each); }
    if (lift) { await g.touch('touchEnd', []); await g.step(1 / 30); }
  };
  await run(() => { window.stand(4, 62, Math.PI); }); await g.step(0.4);

  // Taking up, and working elements in
  await up('stone'); let s = await S();
  check('a tap on the open hand lifts a boulder', s.state === 'held' && s.base === 'rock' && s.y > 3, JSON.stringify(s));
  check('the ground it came from keeps a hole', await run(() => { const e = window.game.earth, p = window.game.player.position; let low = 0; for (let i = -3; i <= 3; i++) for (let k = 2; k < 9; k++) low = Math.min(low, e.offset(p.x + i, p.z + k)); return low < -0.5; }));
  await chip('Ignite'); check('fire sets it alight', (await S()).name === 'Burning boulder', (await S()).name);
  check('and the element in use stays the same', await run(() => window.game.powers.current) === 'stone');
  await chip('Shatter'); s = await S(); check('it breaks into forty burning shards', s.split === 40 && /burning/i.test(s.name) && await run(() => C.swarm.count('circling')) === 40, s.name);
  await chip('Gather'); check('and is drawn together again', !(await S()).split);
  await g.step(0.2); await g.page.keyboard.press('g'); await g.step(0.15);
  check('the hand throws it', (await S()).state === 'flying'); await g.step(3);
  check('and it comes down and is spent', (await S()).state === 'none');
  await up('surge'); await chip('Freeze'); s = await S(); check('water freezes in the hand', s.base === 'ice', s.name);
  const was = s.size; await g.page.keyboard.down('g'); await g.step(1); await g.page.keyboard.up('g'); await g.step(0.05); s = await S();
  check('holding the hand makes it bigger', s.size > was + 0.4 && s.state === 'held', `${was} -> ${s.size}`);
  const before = await run(() => window.game.player.position.z); await g.page.keyboard.down('w'); await g.step(0.8); await g.page.keyboard.up('w'); const carried = await S();
  check('it can be carried along', carried.state === 'held' && await run(() => window.game.player.position.z) > before + 2 && Math.abs(carried.z - s.z) > 2);
  await g.page.keyboard.press('z'); await g.step(0.1); check('and let go of', (await S()).state === 'none');

  // Thrown with a finger
  const land = async (to) => {
    await run(() => window.stand(4, 62, Math.PI)); await up('stone');
    await finger(to, 0, true, 0); const t = await run(() => ({ state: C.state, far: Math.hypot(C.aim.x - window.game.player.position.x, C.aim.z - window.game.player.position.z), side: window.game.player.position.x - C.aim.x, bend: C.bend, power: C.power }));
    await g.step(0.1); return t;
  };
  const slow = await land([[0, -28], [0, -28], [0, -28], [0, -28]]), fast = await land([[0, -60], [0, -60], [0, -60], [0, -60]]);
  check('a flick throws, and a faster one goes further', slow.state === 'flying' && fast.state === 'flying' && fast.far > slow.far + 5, `${slow.far.toFixed(1)} m, ${fast.far.toFixed(1)} m`);
  const right = await land([[16, -24], [16, -24], [16, -24]]), left = await land([[-16, -24], [-16, -24], [-16, -24]]);
  check('it goes the way it was flicked', right.side > 3 && left.side < -3, `${right.side.toFixed(1)}, ${left.side.toFixed(1)}`);
  const bent = await land([[0, -36], [3, -34], [18, -28], [32, -14]]), other = await land([[0, -36], [-3, -34], [-18, -28], [-32, -14]]);
  check('a bent flick curves, either way', bent.bend * other.bend < 0 && Math.abs(bent.bend) > 0.3, `${bent.bend.toFixed(2)}, ${other.bend.toFixed(2)}`);
  await up('stone'); await finger([...Array(15)].map((_, i) => [Math.cos(i * 0.7) * 22, Math.sin(i * 0.7) * 22])); s = await S();
  check('drawing circles winds it up', s.spin > 0.2, JSON.stringify(s.spin));
  if (s.state === 'held') await g.page.keyboard.press('z');
  await up('stone'); const small = (await S()).size; await finger([], 1.3); s = await S();
  check('resting a finger on it makes it grow, and lifting does not throw', s.state === 'held' && s.size > small + 0.4, JSON.stringify(s)); await g.shot('held-stone');
  await finger([[90, -10], [60, 0]], 0, false); await g.step(0.4); const moved = await S(); await g.step(0.2); await g.touch('touchEnd', []);
  check('a slow finger only moves it about', Math.hypot(moved.x - s.x, moved.z - s.z) > 1, `${s.x} -> ${moved.x}`); await run(() => C.reset()); await g.step(0.2);

  // In the air
  await run(() => window.stand(4, 62, Math.PI)); await up('stone'); await run(() => C.throw({ flick: true, speed: 4, x: 0, y: -1, curve: 0 })); await g.step(0.3);
  const going = await S(); await run(() => { window.game.input.look.x += 60; }).catch(() => {}); await g.page.keyboard.press('z'); await g.step(0.05);
  check('it can be called back', (await S()).state === 'back'); await g.step(1.6); check('and is caught', (await S()).state === 'held', `${going.z}`);
  await run(() => C.throw({ flick: true, speed: 4, x: 0, y: -1, curve: 0 })); await g.step(0.3); await g.page.keyboard.press('c'); await g.step(0.1);
  check('a second tap bursts it in the air', await run(() => C.swarm.count('flying', 'waiting') > 20)); await g.step(3); await run(() => C.reset());
  await run(() => window.stand(4, 82, Math.PI)); await up('stone'); await run(() => C.throw({ flick: true, speed: 4.4, x: 0, y: -1, curve: 0 }));
  let skips = 0; for (let i = 0; i < 40; i++) { await g.step(0.05); skips = Math.max(skips, await run(() => C.skips)); } check('a flat stone skips on the sea', skips > 0, `${skips}`);
  const foe = await run(() => { const G = window.game, A = G.adventure; C.reset(); A.foes.clear(); window.stand(4, 62, Math.PI); A.foes.calm = true; A.foes.spawn('hexer', 7, 78); window.f = [...A.foes.living()][0]; return window.f.health; });
  await up('frost'); await g.page.keyboard.press('c'); await g.step(0.3); await run(() => C.throw({ flick: true, speed: 3, x: 0, y: -1, curve: 0 })); await g.step(1.4);
  const left2 = await run(() => window.f.health); check('shards find a foe near where they were thrown', left2 < foe, `${foe} -> ${left2}`);
  await run(() => window.game.adventure.foes.clear());

  // Black holes
  const pull = async (times) => {
    await run(() => { window.game.restart(); window.stand(4, 62, Math.PI); }); await g.step(0.3); await up('star');
    await run((n) => { for (let i = 0; i < n; i++) { window.game.powers.shaping.grip = 1; C.grow(0.5); } }, times); await g.step(0.3);
    const size = (await S()).size; await run(() => { window.maw = C.maw; C.throw(); }); let reach = 0, feast = 0; await g.step(1.2); reach = await run(() => window.maw.reach);
    feast = await run(() => window.game.powers.chunks?.count ?? 0); await g.shot(`hole-${times}`); await g.step(5); return { size, reach, feast, open: await run(() => window.maw.life) };
  };
  const mini = await pull(0), giant = await pull(5);
  check('black holes come in sizes, and a bigger one reaches further', giant.size > mini.size + 1.5 && giant.reach > mini.reach * 1.5, JSON.stringify([mini, giant]));
  check('a giant one tears up the ground', await run(() => { const e = window.game.earth, p = window.game.player.position; let low = 0; for (let i = -14; i <= 14; i += 2) for (let k = 4; k < 30; k += 2) low = Math.min(low, e.offset(p.x + i, p.z + k)); return low < -0.5; }));

  // On the glass, both ways up
  for (const [width, height] of [[844, 390], [390, 800], [740, 340], [360, 640]]) {
    await g.page.setViewportSize({ width, height }); await g.step(0.2); await up('surge'); await g.page.waitForTimeout(400);
    const clash = await run(() => {
      const box = (e) => e.getBoundingClientRect(), seen = (e) => e.offsetParent !== null, out = [], chips = [...document.querySelectorAll('.chip')].filter((c) => c.offsetParent), name = document.querySelector('.forge .name');
      const others = [...document.querySelectorAll('#ui button:not(.chip)')].filter((e) => seen(e) && !e.closest('.sheet, .title, .wheel') && getComputedStyle(e).visibility !== 'hidden' && getComputedStyle(e).opacity !== '0');
      for (const c of [...chips, name]) { const a = box(c); if (a.left < 0 || a.top < 0 || a.right > innerWidth || a.bottom > innerHeight) out.push(`${c.textContent} off`); for (const o of others) { const b = box(o); if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) out.push(`${c.textContent} on ${o.getAttribute('aria-label') ?? o.textContent}`); } }
      return { n: chips.length, small: chips.some((c) => box(c).height < 40), out };
    });
    check(`the choices fit at ${width}x${height}`, clash.n > 2 && !clash.small && !clash.out.length, JSON.stringify(clash));
  }
  await g.page.setViewportSize({ width: 844, height: 390 }); await run(() => { C.reset(); }); await g.step(0.2);

  // Kept journeys
  const J = () => run(() => JSON.stringify(window.game.adventure.journal));
  const saves = async () => { await g.page.tap('.gear'); await g.page.locator('.tab', { hasText: 'Saves' }).click(); };
  const row = (n) => g.page.locator('.page.journeys .save').filter({ hasText: n });
  await run(() => { const G = window.game, j = G.adventure.journal; for (const p of ['court', 'ring', 'falls']) j.discover(p); window.stand(20, 38, 1); G.adventure.stood = null; }); await g.step(0.5);
  const first = await J(), stood = await run(() => window.game.player.position.x);
  await saves(); await row('Slot 1').locator('.btn', { hasText: 'Save here' }).click(); await g.shot('saves');
  check('a journey is kept in a slot', /3 places/.test(await row('Slot 1').textContent()), await row('Slot 1').textContent());
  await row('Restart').locator('.btn').click(); check('starting again asks first', await J() === first); await row('Restart').locator('.btn').click(); await g.step(0.4);
  check('then begins from the beginning', await run(() => { const G = window.game; return G.adventure.journal.places.size < 2 && G.player.position.z > 60 && !G.paused; }));
  await saves(); check('the journey left behind is set aside', /3 places/.test(await row('The one beforePower').textContent()));
  await row('Slot 1').locator('.btn', { hasText: 'Load' }).click(); await g.step(0.4);
  check('a slot can be gone back to, where you stood', await J() === first && Math.abs(await run(() => window.game.player.position.x) - stood) < 4, `${stood}`);
  await saves(); const del = row('Slot 1').locator('.btn.quiet'); await del.click(); await del.click(); check('a slot can be emptied', /Empty/.test(await row('Slot 1').textContent()));
  await row('Slot 2').locator('.btn').click();
  await run(() => window.game.adventure.save());
  await g.page.reload(); await g.page.waitForFunction(() => window.game?.playing === false && !document.querySelector('.title .btn')?.disabled, null, { timeout: 120000 });
  check('the title offers to go on', (await g.page.locator('.title .btn').first().textContent()) === 'Continue' && /3 places/.test(await g.page.locator('.since').textContent()));
  await g.shot('title'); await g.page.locator('.more .btn', { hasText: 'Load' }).click(); await g.shot('title-load');
  await g.page.locator('.shelf .save', { hasText: 'Slot 2' }).locator('.btn').click(); await g.manual(); await g.step(0.4);
  check('and loads from there', await run(() => window.game.playing) && await J() === first);
}
