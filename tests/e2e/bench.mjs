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
await measure('storm, wave, 12 foes', 'G.adventure.fixedWeather = 0.9; G.giantWave(0, 10); G.adventure.safe = 1e9; for (let i = 0; i < 12; i++) G.adventure.foes.spawn(i % 3 ? "wisp" : "hexer", i * 2 - 8, 50);');
await measure('torrent at a crowd', 'G.adventure.fixedWeather = null; G.choose("surge", true); G.input.castHeld = true;');
await measure('chain lightning', 'G.choose("bolt", true);');
await measure('flame and black hole', 'G.choose("ember", true); G.powers.ready.star = 1; G.powers.cast("star", { x: 0, z: 0 });');
await measure('ruins collapsing', 'G.input.castHeld = false; G.adventure.foes.clear(); G.player.place(new V(-120, 5, 92)); G.camera.snap(G.player.position, 0); G.powers.cast("bolt", { x: 0, z: -1 });');
await measure('all four powers', 'G.player.place(new V(0, 3, 80)); G.camera.snap(G.player.position, Math.PI); for (const p of ["frost", "surge", "gale", "bolt"]) { G.powers.ready[p] = 1; G.powers.cast(p, { x: 0, z: 1 }); }');
await measure('grass fire, two winds', 'G.player.place(new V(26, 7, 54)); G.living.ignite(20, 44, 4); G.living.ignite(32, 48, 4); for (let i = 0; i < 300; i++) G.living.step(1 / 60); for (let i = 0; i < 2; i++) { G.powers.ready.gale = 1; G.powers.cast("gale", { x: -0.5, z: -0.85 }); for (let k = 0; k < 90; k++) G.update(1 / 60); }');
await measure('parting the sea', 'G.restart(); G.adventure.safe = 1e9; G.player.place(new V(4, 2, 84)); G.camera.snap(G.player.position, Math.PI); G.choose("surge", true); G.input.shapeHeld = true;');
await measure('digging and a volcano', 'G.input.shapeHeld = false; G.player.place(new V(20, 8, 40)); G.camera.snap(G.player.position, Math.PI); G.choose("ember", true); for (let i = 0; i < 30; i++) G.update(1 / 60); G.input.shapeHeld = true; for (let i = 0; i < 120; i++) G.update(1 / 60); G.input.shapeHeld = false;');
await measure('a giant black hole', 'G.restart(); G.adventure.safe = 1e9; G.player.place(new V(4, 9, 62)); G.camera.snap(G.player.position, Math.PI); G.powers.shaping.grip = 1; const c = G.powers.conjure; c.take("star", 3); for (let i = 0; i < 20; i++) G.update(1 / 60); c.throw();');
await measure('forty burning shards', 'G.restart(); G.adventure.safe = 1e9; G.player.place(new V(4, 9, 62)); G.camera.snap(G.player.position, Math.PI); G.powers.shaping.grip = 1; const c = G.powers.conjure; c.take("stone"); c.infuse("ember"); c.split(); for (let i = 0; i < 20; i++) G.update(1 / 60); c.throw();');
await measure('Scoria at night', 'G.restart(); for (const a of ["altar-ember", "altar-star", "altar-tide"]) G.adventure.journal.solved.add(a); G.sky.hour = 0.82; G.adventure.safe = 1e9; G.player.place(new V(-113, 9, -84)); for (let i = 0; i < 200; i++) G.update(1 / 60); G.input.castHeld = true;');
await g.close();
