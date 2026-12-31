// Developer aid: node tests/e2e/look.mjs name "js to run in the page" [seconds] [high|low] [WxH]
import { open } from './harness.mjs';
const [name = 'look', code = '', seconds = '1', quality = 'high', size = '844x390'] = process.argv.slice(2);
const [width, height] = size.split('x').map(Number);
const g = await open({ quality, width, height });
await g.page.tap('.title .btn');
await g.manual();
await g.page.evaluate(`(() => { const g = window.game, V = g.player.position.constructor; const cam = (x, y, z, tx, ty, tz) => { const u = g.camera.update; g.camera.update = () => { g.camera.camera.position.set(x, y, z); g.camera.camera.lookAt(tx, ty, tz); }; }; ${code} })()`);
await g.step(Number(seconds));
await g.shot(name);
if (g.problems.length) console.log(g.problems.join('\n'));
await g.close();
