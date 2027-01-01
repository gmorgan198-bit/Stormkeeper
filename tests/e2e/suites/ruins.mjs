export default async function ruins({ g, check }) {
  await g.page.evaluate(() => {
    const G = window.game, V = G.player.position.constructor;
    G.restart(); G.adventure.populate = () => {}; G.powers.marks = () => [];
    G.player.place(new V(-120, 5, 88));
    G.camera.snap(G.player.position, 0);
  });
  await g.step(0.5); await g.shot('ruins-before');
  const total = await g.page.evaluate(() => window.game.ruins.standing);
  await g.page.keyboard.press('4'); await g.step(0.1);
  await g.page.keyboard.down('e'); await g.step(0.5); await g.page.keyboard.up('e');
  await g.step(1.9); await g.shot('ruins-breaking');
  const s = await g.page.evaluate(() => ({ standing: window.game.ruins.standing, debris: window.game.ruins.debrisCount }));
  check('bolt shatters ruins into physics debris', s.standing < total && s.debris > 4, JSON.stringify({ total, ...s }));
  await g.step(1.5); await g.shot('ruins-after');
  await g.page.evaluate(() => window.game.restart());
  check('restart rebuilds the ruins', await g.page.evaluate((t) => window.game.ruins.standing === t, total));
  await g.step(1);
}
