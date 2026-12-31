export default async function ruins({ g, check }) {
  await g.page.evaluate(() => {
    const G = window.game, V = G.player.position.constructor;
    G.restart();
    G.player.place(new V(-84, 5, 58));
    G.camera.snap(G.player.position, 0);
  });
  await g.step(0.5); await g.shot('ruins-before');
  const total = await g.page.evaluate(() => window.game.ruins.standing);
  await g.page.locator('.power.bolt').dispatchEvent('pointerdown');
  await g.step(0.35); await g.shot('ruins-breaking');
  const s = await g.page.evaluate(() => ({ standing: window.game.ruins.standing, debris: window.game.ruins.debrisCount }));
  check('bolt shatters ruins into physics debris', s.standing < total && s.debris > 4, JSON.stringify({ total, ...s }));
  await g.step(1.5); await g.shot('ruins-after');
  await g.page.evaluate(() => window.game.restart());
  check('restart rebuilds the ruins', await g.page.evaluate((t) => window.game.ruins.standing === t, total));
  await g.step(1);
}
