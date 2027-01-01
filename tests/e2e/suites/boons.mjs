/** Being offered a boon, taking one, and what each of them does. Then the same world with glow on. */
export default async function boons({ g, check }) {
  const run = (f, arg) => g.page.evaluate(f, arg);
  await run(() => { const G = window.game; window.A = G.adventure; window.V = G.player.position.constructor; G.restart(); A.populate = () => {}; A.safe = 1e9; A.fixedWeather = 0.1;
    window.only = (...ids) => { G.restart(); A.safe = 1e9; for (const i of ids) A.journal.boons.add(i); G.player.place(new V(10, 7, 66)); G.camera.snap(G.player.position, Math.PI / 2); for (let i = 0; i < 20; i++) G.update(1 / 60); };
    window.foe = (k, x, z) => A.foes.spawn(k, x, z); });
  await g.step(0.3);
  check('no boon is offered at the start', !(await g.page.locator('.gift').isVisible()));
  await run(() => { for (let i = 0; i < 40; i++) window.A.journal.shards.add(i); window.A.grew(); }); await g.step(0.3);
  check('growing in power offers one', await g.page.locator('.gift').isVisible()); await g.shot('boon-waiting');
  await g.page.tap('.gift'); await g.shot('boon-choice');
  check('three cards, and the game waits', await g.page.locator('.card').count() === 3 && await run(() => window.game.paused));
  await g.page.locator('.card').first().click();
  check('with two owed, it deals again', await g.page.locator('.card').count() === 3 && await run(() => window.A.journal.boons.size === 1));
  await g.page.locator('.card').nth(1).click(); await g.step(0.3);
  check('after the last it lets you go', await run(() => !window.game.paused && window.A.journal.boons.size === 2) && !(await g.page.locator('.gift').isVisible()));
  await g.page.tap('.gear'); await g.page.locator('.tab', { hasText: 'Boons' }).click(); await g.shot('boons-held');
  check('the ones you hold are listed', await g.page.locator('.boon').count() === 2); await g.page.tap('.sheet .head .btn.primary');

  const pair = async (name, id, f, better) => { const [a, b] = [await run(f, null), await run(f, id)]; check(name, better(a, b), `${a} -> ${b}`); };
  await pair('Twin Tides strikes twice', 'tides', (id) => { window.only(...(id ? [id] : [])); const G = window.game, f = window.foe('brute', 7, 66); window.A.foes.calm = true; let n = 0, last = f.hp; G.powers.burst('surge'); for (let i = 0; i < 60; i++) { G.update(1 / 60); if (f.hp < last) n++; last = f.hp; } return n; }, (a, b) => a === 1 && b === 2);
  await pair('Long Chain reaches further', 'longchain', (id) => { window.only(...(id ? [id] : [])); const G = window.game; window.A.foes.calm = true; const fs = [0, 1, 2, 3, 4].map((i) => window.foe('wisp', 3 - i * 4, 66 + (i % 2) * 2)); G.choose('bolt', true); G.input.castHeld = true; for (let i = 0; i < 34; i++) G.update(1 / 60); G.input.castHeld = false; return fs.filter((f) => f.hp < f.breed.hp).length; }, (a, b) => b > a);
  await pair('Starfall comes twice', 'starfall', (id) => { window.only(...(id ? [id] : [])); const G = window.game, f = window.foe('brute', 3, 66); window.A.foes.calm = true; G.powers.burst('star'); let n = 0, was = f.hp; for (let i = 0; i < 200; i++) { G.update(1 / 60); n += Math.max(0, was - f.hp); was = f.hp; } return Math.round(n); }, (a, b) => b > a * 1.5);
  await pair('Quick Hands and Deep Breath refill sooner', 'hands', (id) => { window.only(...(id ? [id, 'breath'] : [])); const G = window.game; G.powers.quick.surge = 0; G.powers.ready.surge = 0; for (let i = 0; i < 48; i++) G.update(1 / 60); return +(G.powers.quick.surge + G.powers.ready.surge).toFixed(2); }, (a, b) => Math.abs(b / a - 1.5) < 0.05);
  await pair('Tailwind runs faster', 'tailwind', (id) => { window.only(...(id ? [id] : [])); const G = window.game, p = G.player, proto = Object.getPrototypeOf(p); p.setIntent = function () { proto.setIntent.call(this, 0, 1, false, false); }; G.player.place(new window.V(4, 5, 58)); for (let i = 0; i < 50; i++) G.update(1 / 60); delete p.setIntent; return +p.speed.toFixed(1); }, (a, b) => b / a > 1.12);
  await pair('Brittle throws ice at the others', 'brittle', (id) => { window.only(...(id ? [id] : [])); const G = window.game, F = window.A.foes; F.calm = true; const a = window.foe('brute', 3, 66), b = window.foe('brute', 3, 70); a.frozen = 2; G.powers.emit('surge', a.position.clone(), 0.5, new window.V(1, 0, 0), 10, -1, false, undefined, 'burst'); for (let i = 0; i < 20; i++) G.update(1 / 60); return Math.round(b.breed.hp - b.hp); }, (a, b) => a === 0 && b >= 25);
  await pair('Dying Embers spread', 'cinders', (id) => { window.only(...(id ? [id] : [])); const G = window.game, F = window.A.foes; F.calm = true; const a = window.foe('wisp', 3, 66), b = window.foe('brute', 3, 69); a.burn = 3; F.kill(a); for (let i = 0; i < 20; i++) G.update(1 / 60); return Math.round(b.breed.hp - b.hp); }, (a, b) => a < 12 && b >= 25);
  await pair('Ghost Step strikes in passing', 'ghost', (id) => { window.only(...(id ? [id] : [])); const G = window.game, f = window.foe('brute', 7.5, 66); window.A.foes.calm = true; const p = G.player; p.dodge(-1, 0); G.stepping = G.powers.stepId; let n = 0, was = f.hp; for (let i = 0; i < 30; i++) { G.update(1 / 60); n += Math.max(0, was - f.hp); was = f.hp; } return Math.round(n); }, (a, b) => a === 0 && b > 10 && b < 40);
  await pair('Long Moment lasts', 'moment', (id) => { window.only(...(id ? [id] : [])); const G = window.game; G.focus = 0; G.slipped(); const f = G.focus; G.update(1 / 60); return +(f + G.powers.might).toFixed(2); }, (a, b) => b > a + 1);
  await pair('Gloom Eater leaves a light', 'mending', (id) => { window.only(...(id ? [id] : [])); window.A.health = window.A.journal.maxHealth; window.A.foes.kill(window.foe('wisp', -10, 66)); return window.A.finds.motes.filter((m) => m.on).length; }, (a, b) => a === 0 && b === 1);
  await pair('Lodestone draws shards', 'lodestone', (id) => { window.only(...(id ? [id] : [])); const G = window.game, s = window.A.finds.spot(0); G.player.place(new window.V(s.x + 5, s.y + 1, s.z)); for (let i = 0; i < 90; i++) G.update(1 / 60); return window.A.journal.shards.size; }, (a, b) => b > a);
  await pair('Second Wind holds once', 'wind', (id) => { window.only(...(id ? [id] : [])); const at = window.game.player.position.clone(); window.A.safe = 0; window.A.hurt(99, at); return window.A.health; }, (a, b) => a === 0 && b === 1);
  check('and not twice in one fight', await run(() => { window.A.safe = 0; window.A.hurt(99, window.game.player.position.clone()); return window.A.health === 0; }));
  await run(() => window.only()); await g.step(3);

  // Glow
  await g.page.tap('.gear'); await g.page.locator('.tab', { hasText: 'Settings' }).click();
  await g.page.locator('.toggle', { hasText: 'Low quality' }).locator('input').click();
  check('glow comes on with high quality', await run(() => window.game.glow.on && !!window.game.glow.composer));
  await run(() => window.game.draw()); const calls = await run(() => window.game.renderer.info.render.calls);
  // One pixel that is not a number, as a phone may produce, used to black out most of the view.
  const dark = await run(() => { const G = window.game, gl = G.renderer.getContext(); let shader, ball;
    G.scene.traverse((o) => { if (o.isMesh && !o.isInstancedMesh && !o.isSkinnedMesh) { if (o.material.isShaderMaterial) shader ??= o; if (o.geometry.type === 'SphereGeometry') ball ??= o; } });
    const black = () => { G.draw(); const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, a = new Uint8Array(w * h * 4); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, a); let n = 0; for (let i = 0; i < a.length; i += 4) if (a[i] + a[i + 1] + a[i + 2] < 6) n++; return n / (w * h); };
    const before = black(), m = new shader.material.constructor({ uniforms: { z: { value: 0 } }, vertexShader: 'void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }', fragmentShader: 'uniform float z; void main() { gl_FragColor = vec4(vec3(z / z), 1.0); }' });
    const speck = new ball.constructor(ball.geometry, m); m.depthTest = false; speck.renderOrder = 99; speck.scale.setScalar(0.04); speck.frustumCulled = false;
    speck.position.copy(G.camera.camera.position).add(G.camera.camera.getWorldDirection(G.player.position.clone()).multiplyScalar(6)); G.scene.add(speck);
    const after = black(); G.scene.remove(speck); m.dispose(); return { before, after }; });
  check('a broken pixel does not spread through the glow', dark.after < dark.before + 0.01, JSON.stringify(dark));
  await g.page.locator('.toggle', { hasText: 'Glow' }).locator('input').click();
  check('and off by its own switch', await run(() => !window.game.glow.on && !window.game.glow.composer && window.game.renderer.toneMapping !== 0));
  await g.page.locator('.toggle', { hasText: 'Glow' }).locator('input').click();
  await g.page.setViewportSize({ width: 390, height: 844 }); await g.page.waitForTimeout(200); await g.shot('glow-portrait');
  check('it follows the screen round', await run(() => { const c = window.game.glow.composer.inputBuffer, r = window.game.renderer.domElement; return c.width === r.width && c.height === r.height; }), `${calls} draws`);
}
