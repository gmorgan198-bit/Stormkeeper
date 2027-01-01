export default async function controls({ g, check, state }) {
  const a = await state();
  check('player rests on the island', a.motion === 'ground', JSON.stringify(a));

  // Real multi-touch: joystick with one finger, look and jump with another.
  await g.touch('touchStart', [{ x: 120, y: 280, id: 1 }]);
  await g.touch('touchMove', [{ x: 120, y: 215, id: 1 }]);
  await g.step(0.4);
  const b = await state();
  check('joystick moves the player', Math.hypot(b.x - a.x, b.z - a.z) > 1.5 && b.speed > 9);
  await g.touch('touchStart', [{ x: 120, y: 215, id: 1 }, { x: 520, y: 170, id: 2 }]);
  await g.touch('touchMove', [{ x: 120, y: 215, id: 1 }, { x: 620, y: 170, id: 2 }]);
  await g.step(0.1);
  const c = await state();
  check('second finger turns the camera while moving', Math.abs(c.yaw - b.yaw) > 0.3 && c.speed > 8, `${b.yaw} -> ${c.yaw}`);
  await g.touch('touchEnd', []);
  await g.step(0.6);
  check('releasing the stick stops the player', (await state()).speed < 1);
  const box = await g.page.locator('.jump').boundingBox();
  await g.touch('touchStart', [{ x: box.x + 40, y: box.y + 40, id: 3 }]);
  await g.step(0.25);
  const d = await state();
  check('jump button jumps', d.motion === 'air' && d.y > c.y + 0.5);
  await g.touch('touchEnd', []);
  await g.step(1.5);
  await g.shot('play');

  // Hold to pour, and slide on the same button to aim.
  const press = (sel, type = 'pointerdown', at = {}) => g.page.locator(sel).dispatchEvent(type, { pointerId: 9, clientX: 760, clientY: 330, ...at });
  await press('.cast'); await g.step(0.4);
  const yaw = (await state()).yaw;
  check('holding the big button pours water', await g.page.evaluate(() => window.game.powers.streaming === 'surge'));
  await press('.cast', 'pointermove', { clientX: 700 }); await g.step(0.1);
  check('sliding on it turns the view', Math.abs((await state()).yaw - yaw) > 0.2);
  await press('.cast', 'pointerup'); await g.step(0.2);
  check('letting go stops it', await g.page.evaluate(() => window.game.powers.streaming === null));

  // The wheel: one slide, and the other way round by tapping.
  await press('.pick'); await g.step(0.3);
  check('the wheel slows the world', await g.page.evaluate(() => window.game.hud.choosing && window.game.slow < 0.5));
  await g.shot('wheel');
  await press('.pick', 'pointermove', { clientX: 815, clientY: 298 }); await press('.pick', 'pointerup', { clientX: 815, clientY: 298 }); await g.step(0.1);
  check('sliding up and right chooses lightning', await g.page.evaluate(() => window.game.powers.current === 'bolt' && !window.game.hud.choosing));
  await press('.pick'); await g.page.waitForTimeout(300); await press('.pick', 'pointerup'); await press('.petal.frost'); await g.step(0.3);
  check('tapping a petal chooses ice', await g.page.evaluate(() => window.game.powers.current === 'frost' && !window.game.hud.choosing));
  await press('.burst'); await g.step(0.1); await press('.burst', 'pointerup'); await g.step(0.05);
  check('a tap on burst is the quick move', await g.page.evaluate(() => window.game.powers.quick.frost < 1 && window.game.powers.ready.frost === 1));

  // Seven petals, each reached by sliding its own way.
  const reached = [];
  for (const [id, x, y] of [['surge', 0, -60], ['bolt', 47, -37], ['ember', 58, 13], ['stone', 26, 54], ['frost', -26, 54], ['star', -58, 13], ['gale', -47, -37]]) {
    await press('.pick'); await press('.pick', 'pointermove', { clientX: 760 + x, clientY: 330 + y }); await press('.pick', 'pointerup', { clientX: 760 + x, clientY: 330 + y }); await g.step(0.05);
    if (await g.page.evaluate((id) => window.game.powers.current === id, id)) reached.push(id);
  }
  check('all seven elements can be reached by sliding', reached.length === 7, reached.join(' '));

  // Dodge, with the real button
  await g.step(0.6);
  const from = await state();
  await press('.dodge'); await press('.dodge', 'pointerup'); await g.step(0.1);
  const mid = await g.page.evaluate(() => window.game.player.slippery);
  await g.step(0.6);
  const to = await state(), far = Math.hypot(to.x - from.x, to.z - from.z);
  check('the dodge button throws it clear', mid && far > 4 && far < 11, `${far.toFixed(1)} m`);
  await g.step(0.4); await press('.dodge'); await press('.dodge', 'pointerup'); await g.step(0.05); await press('.dodge'); await g.step(0.5);
  check('dodges cannot be chained without a pause', await g.page.evaluate(() => window.game.player.rolling === 0 && window.game.player.dodgeWait > 0));
  const spots = await g.page.evaluate(() => ['cast', 'burst', 'jump', 'dodge', 'pick'].map((c) => { const r = document.querySelector(`.pad .${c}`).getBoundingClientRect(); return [c, r.x + r.width / 2, r.y + r.height / 2, r.width / 2]; }));
  check('no two buttons overlap', spots.every(([, x, y, r], i) => spots.slice(i + 1).every(([, a, b, s]) => Math.hypot(x - a, y - b) > r + s)));

  await g.page.tap('.gear');
  await g.shot('menu');
  check('the map opens with the menu', await g.page.locator('.chart canvas').isVisible());
  check('menu pauses', await g.page.evaluate(() => window.game.paused));
  await g.page.locator('.tab', { hasText: 'Settings' }).click();
  await g.page.locator('.toggle input').first().click();
  check('quality toggle switches at once', await g.page.evaluate(() => window.game.settings.quality === 'high' && window.game.renderer.shadowMap.enabled));
  await g.page.locator('.toggle input[type=range]').first().fill('1.2');
  check('button size follows its slider', await g.page.evaluate(() => window.game.settings.size === 1.2 && document.querySelector('.pad .cast').getBoundingClientRect().width > 110));
  await g.shot('settings');
  await g.page.tap('.sheet .head .btn.primary');
  check('resume continues', await g.page.evaluate(() => !window.game.paused && window.game.input.enabled));
  check('pixel ratio stays within the cap', await g.page.evaluate(() => window.game.renderer.getPixelRatio() <= 1.5));
  await g.page.evaluate(() => { setTimeout(() => { throw new Error('test failure'); }, 0); });
  await g.page.waitForSelector('#errors:not([hidden])');
  check('errors appear on screen', (await g.page.locator('#errors pre').textContent()).includes('test failure'));
  await g.shot('error');
  g.problems.splice(0, g.problems.length, ...g.problems.filter((p) => !p.includes('test failure')));
}
