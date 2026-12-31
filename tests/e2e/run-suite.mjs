import { open } from './harness.mjs';

const name = process.argv[2];
const { default: suite } = await import(`./suites/${name}.mjs`);
const g = await open();
const check = (what, ok, info = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what} ${info}`); if (!ok) process.exitCode = 1; };
const state = () => g.page.evaluate(() => {
  const p = window.game.player;
  return { x: p.position.x, y: p.position.y, z: p.position.z, speed: p.speed, motion: p.motion, yaw: window.game.camera.yaw };
});
try {
  await g.page.tap('.title .btn');
  await g.manual();
  await g.step(0.5);
  await suite({ g, check, state });
  check('no console errors or warnings', !g.problems.length, g.problems.join('\n'));
} catch (e) { check('run', false, e.message); }
await g.close();
