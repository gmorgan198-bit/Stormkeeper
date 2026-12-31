import assert from 'node:assert/strict';
import { open } from './harness.mjs';
import powers from './smoke-powers.mjs';
import ruins from './smoke-ruins.mjs';
import water from './smoke-water.mjs';

const g = await open();
const state = () => g.page.evaluate(() => {
  const p = window.game.player;
  return { x: p.position.x, y: p.position.y, z: p.position.z, speed: p.speed, motion: p.motion, yaw: window.game.camera.yaw };
});
const check = (name, ok, info = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${info}`); if (!ok) process.exitCode = 1; };

try {
  await g.shot('title');
  await g.page.tap('.title .btn');
  await g.manual();
  await g.step(0.5);
  const a = await state();
  check('player rests on the island', a.motion === 'ground', JSON.stringify(a));

  // Real multi-touch: joystick with one finger, look and jump with another.
  await g.touch('touchStart', [{ x: 120, y: 280, id: 1 }]);
  await g.touch('touchMove', [{ x: 120, y: 215, id: 1 }]);
  await g.step(0.4);
  const b = await state();
  check('joystick moves the player', Math.hypot(b.x - a.x, b.z - a.z) > 1.5 && b.speed > 9, JSON.stringify(b));
  await g.touch('touchStart', [{ x: 120, y: 215, id: 1 }, { x: 520, y: 150, id: 2 }]);
  await g.touch('touchMove', [{ x: 120, y: 215, id: 1 }, { x: 620, y: 150, id: 2 }]);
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
  check('jump button jumps', d.motion === 'air' && d.y > c.y + 0.5, JSON.stringify(d));
  await g.touch('touchEnd', []);
  await g.step(1.5);
  await g.shot('play');
  await water({ g, check, state });
  await powers({ g, check });
  await ruins({ g, check });
  await g.page.tap('.gear');
  await g.shot('menu');
  await g.page.locator('.toggle input').first().click();
  await g.page.tap('.sheet .btn.primary');
  check('quality toggle switches', await g.page.evaluate(() => window.game.settings.quality === 'high'));
  assert.deepEqual(g.problems, [], 'no console errors or warnings');
  check('no errors in the console', true);
} catch (e) { check('run', false, e.message); }
await g.close();
