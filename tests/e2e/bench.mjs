// CPU cost of one game update, without drawing. Slows the processor to stand in for a phone.
// node tests/e2e/bench.mjs [slowdown]
import { open } from './harness.mjs';

const slowdown = Number(process.argv[2] ?? 4);
const g = await open({ quality: 'high' });
await g.page.tap('.title .btn');
await g.manual();
const cdp = await g.page.context().newCDPSession(g.page);
await cdp.send('Emulation.setCPUThrottlingRate', { rate: slowdown });
const measure = (label, setup) => g.page.evaluate(([label, setup]) => {
  const G = window.game, V = G.player.position.constructor;
  new Function('G', 'V', setup)(G, V);
  for (let i = 0; i < 30; i++) G.update(1 / 60);
  const t = [];
  for (let i = 0; i < 180; i++) { const a = performance.now(); G.update(1 / 60); t.push(performance.now() - a); }
  t.sort((a, b) => a - b);
  return `${label.padEnd(22)} median ${t[90].toFixed(2)} ms   95th ${t[171].toFixed(2)} ms   worst ${t[179].toFixed(2)} ms`;
}, [label, setup]).then((r) => console.log(r));
console.log(`CPU slowed ${slowdown}x`);
await measure('idle on the island', '');
await measure('storm, giant wave', 'G.director.challenge.lit.add("tide").add("wind"); G.director.challenge.gale(); G.giantWave(0, 10); for (let i = 0; i < 6; i++) G.director.gloom.spawn(i);');
await measure('ruins collapsing', 'G.player.place(new V(-84, 5, 60)); G.camera.snap(G.player.position, 0); G.powers.cast("bolt", { x: 0, z: -1 });');
await measure('all four powers', 'G.player.place(new V(0, 3, 46)); G.camera.snap(G.player.position, Math.PI); for (const p of ["frost", "surge", "gale", "bolt"]) { G.powers.ready[p] = 1; G.powers.cast(p, { x: 0, z: 1 }); }');
await measure('grass fire, two winds', 'G.player.place(new V(14, 6, 34)); G.living.ignite(8, 24, 4); G.living.ignite(20, 28, 4); for (let i = 0; i < 300; i++) G.living.step(1 / 60); for (let i = 0; i < 2; i++) { G.powers.ready.gale = 1; G.powers.cast("gale", { x: -0.5, z: -0.85 }); for (let k = 0; k < 90; k++) G.update(1 / 60); }');
await g.close();
