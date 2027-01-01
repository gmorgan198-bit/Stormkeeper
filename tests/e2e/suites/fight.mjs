// Every element against every kind of foe, and what they do back.
export default async function fight({ g, check }) {
  const run = (f, arg) => g.page.evaluate(f, arg);
  await run(() => {
    const G = window.game, A = G.adventure, V = G.player.position.constructor;
    A.populate = () => {};
    /** On the meadow above the beach, looking at whoever is there. */
    window.ring = (foes, safe = 1e9) => { G.restart(); A.safe = safe; G.player.place(new V(10, 7, 66)); G.camera.snap(G.player.position, Math.PI / 2); return foes.map(([k, x, z]) => A.foes.spawn(k, x, z)); };
    window.foe = (i = 0) => A.foes.list.filter((f) => f.spawned)[i];
  });
  for (const [id, n] of [['surge', 1], ['gale', 2], ['frost', 3], ['bolt', 4], ['ember', 5], ['star', 6], ['stone', 7]]) {
    await run(() => { window.f = window.ring([['hexer', 2, 66]])[0]; });
    await g.page.keyboard.press(`${n}`); await g.step(0.8);
    await g.page.keyboard.down('f'); await g.step(0.7);
    const mid = await run(() => ({ hp: window.f.hp, chill: window.f.chill, frozen: window.f.frozen, on: window.game.powers.streaming }));
    await g.shot(`stream-${id}`); await g.step(2.6);
    await g.page.keyboard.up('f');
    check(`holding ${id} wears a foe down`, mid.on === id && mid.hp < 44 && (await run(() => !window.f.alive || window.f.hp < 20)), JSON.stringify(mid));
    await run(() => { window.fs = window.ring([['wisp', 7, 66], ['wisp', 12, 69]]); }); await g.step(0.3);
    await g.page.keyboard.press('e'); await g.step(0.9); await g.shot(`burst-${id}`);
    check(`a ${id} burst hits what stands close`, await run(() => window.fs.every((f) => f.hp < 30)), await run(() => window.fs.map((f) => f.hp.toFixed(0)).join(' ')));
  }

  // Lightning jumps
  await run(() => { window.fs = window.ring([['brute', 1, 66], ['brute', -1, 71], ['brute', -4, 75]]); }); await g.page.keyboard.press('4'); await g.step(0.5);
  await g.page.keyboard.down('f'); await g.step(1); await g.page.keyboard.up('f');
  check('chain lightning reaches the ones behind', await run(() => window.fs.filter((f) => f.hp < 130).length === 3));
  // Ice, then a blow
  await run(() => { window.f = window.ring([['brute', 3, 66]])[0]; window.f.chill = 1.2; window.game.powers.emit('frost', window.f.position.clone(), 2, window.game.player.position.clone(), 1); window.was = window.f.hp; });
  const held = await run(() => window.f.frozen);
  await run(() => { window.game.powers.emit('surge', window.f.position.clone(), 2, window.game.player.position.clone().set(1, 0, 0), 30, -1, false, undefined, 'burst'); });
  check('a burst shatters a frozen foe for double', held > 1 && await run(() => window.f.frozen <= 0 && window.was - window.f.hp >= 60), `${await run(() => window.was - window.f.hp)} damage`);
  // Wind returns an orb
  await run(() => { window.f = window.ring([['hexer', -3, 66]])[0]; }); await g.page.keyboard.press('2');
  const back = await run(() => { const G = window.game, F = G.adventure.foes; for (let i = 0; i < 400; i++) { G.update(1 / 60); const o = F.orbs.find((x) => x.on && !x.ours); if (o && o.p.distanceTo(G.player.position) < 5) { G.powers.burst('gale'); for (let k = 0; k < 12; k++) G.update(1 / 60); return F.orbs.some((x) => x.ours) || !window.f.alive || window.f.hp < 44; } } return 'no orb'; });
  check('wind sends an orb back', back === true, `${back}`);

  // Lock on, with the button that appears
  await run(() => { window.ring([['hexer', 2, 66]]); }); await g.step(1);
  check('a lock button appears near a foe', await g.page.locator('.lock').isVisible());
  await g.page.locator('.lock').dispatchEvent('pointerdown'); await run(() => { window.game.input.drag(260, 0); }); await g.step(1.6);
  check('locking on keeps the foe in view', await run(() => { const G = window.game, t = G.adventure.target; if (!t) return false; const v = t.position.clone().project(G.camera.camera); return Math.abs(v.x) < 0.5 && v.z < 1; }));

  // They hit back
  for (const [kind, seconds] of [['wisp', 6], ['hexer', 8], ['brute', 8]]) {
    await run((k) => { window.ring([[k, 4, 66]], 0); }, kind); await g.step(seconds);
    check(`a ${kind} hurts a keeper who stands still`, await run(() => window.game.adventure.health < 8 || window.game.adventure.fallen > 0));
  }
  await run(() => { window.ring([['brute', 5, 66]], 0); });
  const dodged = await run(() => { const G = window.game, V = G.player.position.constructor, f = [...G.adventure.foes.living()][0]; let slams = 0; G.adventure.foes.onSound.push((s) => { if (s === 'slam') slams++; }); for (let i = 0; i < 600 && !slams; i++) { G.update(1 / 60); if (f.mood === 'wind' && f.clock < 0.5) G.player.place(new V(f.position.x + 7, f.position.y + 1, f.position.z)); } return slams === 1 && G.adventure.health === 8; });
  check('a marked slam can be stepped out of', dodged);

  // Fire keeps burning, and a guardian reels when it has taken enough
  await run(() => { window.f = window.ring([['brute', 3, 66]])[0]; }); await g.page.keyboard.press('5'); await g.step(0.3);
  await g.page.keyboard.press('e'); await g.step(0.4);
  const lit = await run(() => [window.f.burn, window.f.hp]); await g.step(1.6);
  check('fire keeps burning what it touched', lit[0] > 2 && await run((hp) => window.f.hp <= hp - 8, lit[1]), JSON.stringify(lit));
  await run(() => { const G = window.game; window.f = window.ring([['murkmaw', 0, 64]])[0]; window.n = 0; G.adventure.foes.onDaze.push(() => window.n++); for (let i = 0; i < 4; i++) G.powers.emit('bolt', window.f.position.clone(), 2, window.f.position, 34); });
  await g.step(0.5);
  check('enough harm staggers a guardian', await run(() => window.n === 1 && window.f.daze > 2 && window.f.mood === 'spent'));

  // The great powers of fire and space, through the real keys
  for (const [id, key, wait] of [['ember', '5', 3.2], ['star', '6', 4.9], ['stone', '7', 3.2]]) {
    await run(() => { window.fs = window.ring([['hexer', -1, 65], ['hexer', -3, 68], ['hexer', -3, 62]]); window.game.adventure.foes.calm = true; }); await g.page.keyboard.press(key); await g.step(0.4);
    await g.page.keyboard.down('e'); await g.step(0.5); await g.page.keyboard.up('e'); await g.step(1.6);
    const before = await run(() => window.fs.map((f) => f.hp).join(' ')); await g.shot(`great-${id}`); await g.step(wait - 1.6);
    check(`the great power of ${id} fells a group`, await run(() => window.fs.filter((f) => !f.alive).length >= 2), `${before}, then ${await run(() => window.fs.map((f) => f.hp.toFixed(0)).join(' '))}`);
    await run(() => { window.game.adventure.foes.calm = false; });
  }

  // A dodge lets a blow through, and a well-timed one slows time
  await run(() => { window.ring([], 0); }); await g.step(0.8);
  const slip = await run(() => { const G = window.game, A = G.adventure, at = G.player.position.clone(); G.powers.quick.surge = 0; G.player.dodge(1, 0); G.update(1 / 60); const hit = A.hurt(2, at), focus = G.focus, quick = G.powers.quick.surge, health = A.health; for (let i = 0; i < 60; i++) G.update(1 / 60); return { hit, focus, quick, health, later: A.hurt(2, at) }; });
  check('a dodge lets a blow pass, slows time and readies the burst', !slip.hit && slip.health === 8 && slip.focus > 0.5 && slip.quick === 1 && slip.later, JSON.stringify(slip));

  // Guardians
  for (const [kind, x, z] of [['murkmaw', -4, 64], ['warden', -4, 64]]) {
    await run(([k, x, z]) => { window.f = window.ring([[k, x, z]])[0]; }, [kind, x, z]);
    const seen = await run(() => { const G = window.game, f = window.f, moves = new Set(); for (let i = 0; i < 1500; i++) { G.update(1 / 60); if (f.mood === 'act') moves.add(f.move); if (i === 700) f.hp = f.breed.hp * 0.3; } return { moves: [...moves], calls: f.calls, alive: f.alive }; });
    await g.shot(`boss-${kind}`);
    check(`${kind} fights with ${seen.moves.length} moves and calls for help`, seen.moves.length >= 2 && seen.calls >= 1, JSON.stringify(seen));
  }
  await run(() => window.game.restart());
}
