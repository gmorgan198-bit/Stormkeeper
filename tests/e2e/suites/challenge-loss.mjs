// Left alone, the island falls.
export default async function loss({ g, check }) {
  const phase = () => g.page.evaluate(() => ({ phase: window.game.director.challenge.phase, lit: [...window.game.director.challenge.lit], heart: window.game.director.challenge.heart, left: window.game.director.challenge.wavePower, time: window.game.director.challenge.time }));
  await g.page.evaluate(() => { const G = window.game, V = G.player.position.constructor; G.player.place(new V(98, 6, -36)); });
  for (let i = 0; i < 60 && (await phase()).phase === 'beacons'; i++) await g.step(6);
  const s = await phase();
  check('that takes between one and four minutes', s.time > 60 && s.time < 240, `${s.time.toFixed(0)} s`);
  check('an undefended Heartstone is lost', s.phase === 'lost', JSON.stringify(s));
}
