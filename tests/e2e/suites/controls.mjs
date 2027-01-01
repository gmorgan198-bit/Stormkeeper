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
  await press('.pick', 'pointermove', { clientX: 815 }); await press('.pick', 'pointerup', { clientX: 815 }); await g.step(0.1);
  check('sliding right chooses lightning', await g.page.evaluate(() => window.game.powers.current === 'bolt' && !window.game.hud.choosing));
  await press('.pick'); await press('.pick', 'pointerup'); await press('.petal.frost'); await g.step(0.3);
  check('tapping a petal chooses ice', await g.page.evaluate(() => window.game.powers.current === 'frost' && !window.game.hud.choosing));
  await press('.burst'); await g.step(0.1); await press('.burst', 'pointerup'); await g.step(0.05);
  check('a tap on burst is the quick move', await g.page.evaluate(() => window.game.powers.quick.frost < 1 && window.game.powers.ready.frost === 1));

  await g.page.tap('.gear');
  await g.shot('menu');
  check('the map opens with the menu', await g.page.locator('.chart canvas').isVisible());
  check('menu pauses', await g.page.evaluate(() => window.game.paused));
  await g.page.locator('.tab').nth(2).click();
  await g.page.locator('.toggle input').first().click();
  check('quality toggle switches at once', await g.page.evaluate(() => window.game.settings.quality === 'high' && window.game.renderer.shadowMap.enabled));
  await g.page.tap('.sheet .head .btn.primary');
  check('resume continues', await g.page.evaluate(() => !window.game.paused && window.game.input.enabled));
  check('pixel ratio stays within the cap', await g.page.evaluate(() => window.game.renderer.getPixelRatio() <= 1.5));
  await g.page.evaluate(() => { setTimeout(() => { throw new Error('test failure'); }, 0); });
  await g.page.waitForSelector('#errors:not([hidden])');
  check('errors appear on screen', (await g.page.locator('#errors pre').textContent()).includes('test failure'));
  await g.shot('error');
  g.problems.splice(0, g.problems.length, ...g.problems.filter((p) => !p.includes('test failure')));
}
