// What the powers do to land and sea, and to each other.
export default async function mixing({ g, check }) {
  await g.page.evaluate(() => {
    window.mixes = [];
    window.game.powers.onMix.push((n) => window.mixes.push(n));
    // A clean island, nobody about, and nothing for Bolt to prefer unless asked for.
    window.begin = (x, y, z, yaw) => {
      const G = window.game, V = G.player.position.constructor;
      G.restart(); G.adventure.populate = () => {}; G.powers.marks = () => []; G.waves.surges.length = 0; window.mixes.length = 0;
      window.aims ??= [...G.powers.aimables]; G.powers.aimables.length = 0; G.powers.aimables.push(() => G.powers.mixable());
      G.player.place(new V(x, y, z)); G.camera.snap(G.player.position, yaw);
    };
    window.cast = (p, x, z) => { const G = window.game; G.powers.ready[p] = 1; return G.powers.cast(p, { x, z }); };
  });
  const run = (f, arg) => g.page.evaluate(f, arg), mixes = () => run(() => window.mixes.join(', '));

  // Whirlwind over the sea
  await run(() => { window.begin(0, 3, 83, Math.PI); window.cast('gale', 0, 1); });
  await g.step(4.5);
  const spout = await run(() => {
    const G = window.game, t = [...G.powers.whirlwinds.live()][0], parity = window.waveParity();
    return { load: t.load, rise: G.waves.sample(t.at.x, t.at.z).y - G.waves.sample(t.at.x + 9, t.at.z).y, error: parity.error };
  });
  check('a whirlwind raises the sea and drinks from it', spout.load > 0.8 && spout.rise > 1 && spout.error < 0.02 && (await mixes()).includes('Waterspout'), JSON.stringify(spout));
  await g.shot('mix-waterspout');
  await run(() => { const G = window.game, t = [...G.powers.whirlwinds.live()][0]; t.at.set(22, 5, 44); });
  await g.step(1);
  check('it rains that water on land', await run(() => { const L = window.game.living; let m = 0; for (let x = 10; x < 36; x++) for (let z = 32; z < 56; z++) m = Math.max(m, L.wetAt(x, z)); return m > 0.4; }));

  // Whirlwind over ice
  await run(() => { window.begin(0, 3, 83, Math.PI); window.cast('frost', 0, 1); });
  await g.step(3.2);
  await run(() => window.cast('gale', 0, 1));
  await g.step(4.5);
  check('a whirlwind over ice turns to a blizzard and tears out chunks', await run(() => { const G = window.game, t = [...G.powers.whirlwinds.live()][0]; return t.cold > 0.7 && G.powers.chunks.list.some((c) => c.actor && c.actor.position.y > 2); }), await mixes());
  await g.shot('mix-blizzard');

  // Bolt through ice
  await run(() => { window.begin(0, 3, 83, Math.PI); window.cast('frost', 0, 1); });
  await g.step(3.2);
  const hole = await run(() => {
    const G = window.game, V = G.player.position.constructor, p = new V(0, 0, 93), before = G.living.iceAt(0, 93);
    G.powers.aimables.push(() => [{ position: p, priority: 1 }]); window.cast('bolt', 0, 1); return before;
  });
  await g.step(1.7);
  check('bolt breaks a hole in the ice', hole > 0.9 && await run(() => window.game.living.iceAt(0, 93) < 0.3) && (await mixes()).includes('Shatter'), await mixes());

  // Fire
  await run(() => { window.begin(26, 7, 54, 0.6); window.cast('bolt', -0.5, -0.85); });
  await g.step(2.2);
  const lit = await run(() => window.game.living.fires);
  await g.step(3);
  const grown = await run(() => window.game.living.fires);
  check('bolt sets dry grass alight and it spreads', lit > 0 && grown > lit, `${lit} then ${grown} patches`);
  await run(() => window.cast('gale', -0.5, -0.85));
  await g.step(4.5); await g.shot('mix-firestorm');
  check('a whirlwind through fire becomes a firestorm', (await mixes()).includes('Firestorm') && await run(() => [...window.game.powers.whirlwinds.live()][0].hot > 0.5), await mixes());
  const burning = await run(() => window.game.living.fires);
  await run(() => { const L = window.game.living, b = L.blaze; L.soak(b.x, b.z, 30, 1); });
  await g.step(0.3);
  check('water puts fire out', burning > 5 && await run(() => window.game.living.fires) < burning * 0.2, `${burning} patches before`);
  await run(() => { window.begin(26, 7, 54, 0.6); window.cast('bolt', -0.5, -0.85); });
  await g.step(38);
  check('a fire left alone burns itself out and leaves ash', await run(() => { const L = window.game.living; let ash = 0; for (let x = -20; x < 60; x++) for (let z = 10; z < 70; z++) if (L.scorchAt(x, z) > 0.2) ash++; return L.fires === 0 && ash > 10; }), `${await run(() => window.game.living.fires)} patches left`);

  // Current over wet land
  await run(() => { window.begin(26, 7, 54, 0.6); window.cast('surge', -0.5, -0.85); });
  await g.step(3.8);
  await run(() => { const G = window.game; window.far = 0; G.powers.onHit.push((h) => { if (h.conducted) window.far = h.radius; }); window.cast('bolt', -0.5, -0.85); });
  await g.step(2.2);
  check('wet ground carries lightning', (await mixes()).includes('Live ground') && await run(() => window.far === 15), await mixes());

  // Bolt into a whirlwind, and into a wave
  await run(() => { window.begin(0, 3, 83, Math.PI); window.cast('gale', 0, 1); });
  await g.step(2.6);
  await run(() => { window.zaps = 0; window.game.powers.onZap.push(() => window.zaps++); window.cast('bolt', 0, 1); });
  await g.step(4);
  check('bolt charges a whirlwind, which lashes out', (await mixes()).includes('Thunder twister') && await run(() => window.zaps > 2), await mixes());
  await run(() => { window.begin(0, 3, 83, Math.PI); window.cast('surge', 0, 1); });
  await g.step(1.1);
  await run(() => window.cast('bolt', 0, 1));
  await g.step(1.7); await g.shot('mix-live-wave');
  check('bolt charges a wave', (await mixes()).includes('Live wave') && await run(() => window.game.powers.sweeps.some((s) => s.volt)), await mixes());

  // Surge through ice
  await run(() => { window.begin(0, 3, 83, Math.PI); window.cast('frost', 0, 1); });
  await g.step(3.2);
  await run(() => window.cast('surge', 0, 1));
  await g.step(3.2);
  check('a wave carries broken ice', (await mixes()).includes('Ice tide') && await run(() => window.game.powers.sweeps.some((s) => s.cold)), await mixes());

  await run(() => { const G = window.game; G.powers.aimables.splice(0, 99, ...window.aims); G.restart(); });
  await g.step(1);
  check('a restart clears the land', await run(() => { const L = window.game.living; return L.fires === 0 && L.iceAt(0, 93) === 0 && L.active.length === 0; }));
}
