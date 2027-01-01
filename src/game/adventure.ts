import { Vector3 } from 'three';
import type { PowerId } from '../core/input';
import { damp, lerp } from '../core/math';
import type { Game } from '../game';
import { FOOT } from '../player';
import { buzz } from '../core/touch';
import { reaches, type Hit, type Mark } from '../powers/powers';
import { ALTARS, CINDER, CINDER_BEACH, HEART, KILN, MAIN, PLACES, STORM, TOWARDS, lavaAt, placeOf, terrainHeight } from '../world/layout';
import type { Texture } from 'three';
import { LIT } from '../world/clock';
import { WALKABLE } from '../world/living';
import { env } from '../world/sky';
import { Finds } from './finds';
import { Foes, type Foe } from './foes';
import { Saves, type Save } from './saves';
import { ALTAR_NAME, CAMPS, CHESTS, CHEST_SHARDS, Journal, type Goal } from './journal';

/** Clear ground to stand on in each place. */
const ARRIVE: Record<string, [number, number]> = { court: [3.5, 40], ring: [-39, 18.5], hollow: [-25, 45.5], sky: [-12, -37.5], falls: [18, -19], pines: [34, -57], bridge: [50, 24], head: [54, 41], cove: [-62, -18], tide: [123, -52], storm: [-108, 68], cinder: [CINDER_BEACH.x + 4, CINDER_BEACH.z + 3], kiln: [KILN.x + TOWARDS.x * 7, KILN.z + TOWARDS.z * 7] };
const HURT_PAUSE = 1.1, PEACE = 6;

/** Walking, finding and fighting: the whole of the game's progress. */
export class Adventure {
  journal: Journal;
  foes: Foes;
  finds: Finds;
  health = 8;
  target: Foe | null = null;
  /** Wind and rain, 0 to 1. */
  weather = 0.15;
  /** Holds the weather still, for tests. */
  fixedWeather: number | null = null;
  goal: Goal;
  fallen = 0;
  private safe = 0;
  private sinceHurt = 99;
  private mend = 0;
  private roam = 12;
  private clock = 0;
  private look = 0;
  private hinted = '';
  private dirty = 0;
  private seals: { mark: Mark; kind: PowerId; id: string }[];

  constructor(private g: Game, grain: Texture) {
    this.opened = this.saves.read('auto');
    this.journal = Journal.from(this.opened?.journal); this.health = this.journal.maxHealth; this.goal = this.journal.goal(g.player.position);
    this.foes = new Foes(g.scene, g.waves, g.particles, g.fx, g.player);
    this.finds = new Finds(g.scene, g.physics, g.waves, g.particles, grain);
    const { powers, hud, landmarks: l } = g, spot = (id: string) => this.finds.boxes.find((b) => b.chest.id === id)!.at;
    this.seals = [
      { id: 'ring', kind: 'bolt', mark: { position: l.rods.ring, radius: 1.3 } }, { id: 'turbine', kind: 'gale', mark: { position: l.turbineAt, radius: 2.4 } },
      { id: 'lamp', kind: 'bolt', mark: { position: l.lampAt, radius: 1.5 } }, { id: 'cove', kind: 'surge', mark: { position: spot('cove').clone().setY(spot('cove').y + 0.6), radius: 1.4 } },
      ...ALTARS.map((a, i) => ({ id: a.id, kind: a.kind, mark: { position: g.cinder.marks[i]!, radius: 1.3 } })),
    ];
    g.cinder.settle(this.journal.altars.every(Boolean));
    powers.marks = () => this.marks();
    powers.aimables.push(() => this.aimables());
    powers.onHit.push((h) => this.hit(h));

    const { foes, finds } = this;
    foes.wind = (p, out) => { let best = 0; for (const t of powers.whirlwinds.live()) { const k = powers.whirlwinds.flow(t, p, air); if (k > best) { best = k; out.copy(air); } } for (const h of [powers.hole, powers.maw]) { const pull = h.flow(p, air); if (pull > best) { best = pull; out.copy(air); } } const held = powers.shaping.flow(p, air); if (held > best) { best = held; out.copy(air); } return best; };
    foes.burns = (p) => (g.living.fireAt(p.x, p.z) > 0.35 || g.earth.meltAt(p.x, p.z) > 0.45) && p.y - terrainHeight(p.x, p.z) < 2.6;
    foes.live = (p) => g.living.charged(p.x, p.z) || terrainHeight(p.x, p.z) < 0;
    foes.smite = (at) => { powers.lightning.smite(at); g.audio?.play('zap', at); };
    foes.strike = (n, from) => this.hurt(n, from);
    foes.onSound.push((s, at) => { g.audio?.play(s === 'burst' ? 'flare' : s, at); if (s === 'slam') g.camera.shake = Math.max(g.camera.shake, 0.5 - g.player.position.distanceTo(at) * 0.02); });
    foes.onHurt.push((f, _d, big) => { if (big || Math.random() < 0.3) g.audio?.play('hitfoe', f.position); if (big) g.hitStop = Math.max(g.hitStop, 0.045); });
    foes.onWake.push((f) => { if (f.breed.boss) { g.audio?.play('roar', f.position); hud.banner(f.breed.name, f.kind === 'murkmaw' ? 'Dodge its charge. Jump the rings of fire.' : f.kind === 'wyrm' ? 'Make it strike the stone, then hit it while it is stuck. It hates water.' : 'Dodge as the circles fill. Wind returns its orbs.'); } });
    foes.onDaze.push((f) => { g.audio?.play('stagger', f.position); g.hitStop = Math.max(g.hitStop, 0.09); if (f.breed.boss) { this.finds.drop(f.position, 1, 'heal'); hud.toast('Staggered! Strike now', 1.8); } });
    foes.onDeath.push((f) => this.slain(f));
    finds.onShard.push((_, at) => { g.audio?.play('shard', at); g.particles.emit({ at, count: 12, scatter: 3, life: 0.7, size: 0.16, look: 'spark', color: [0.55, 1, 0.95], alpha: 1, glow: 1 }); this.dirty = 1; this.grew(); });
    finds.onMote.push((kind, at) => { if (kind === 'heal') this.heal(1); g.audio?.play('shard', at); });
    this.known = this.journal.level;
  }
  /** Power level that the player has been told about. */
  private known: number;

  /** Foes, and whatever the element in hand could wake. */
  *marks(): Iterable<Mark> { yield* this.foes.living(); for (const s of this.seals) if (s.kind === this.g.powers.current && !this.journal.solved.has(s.id)) yield s.mark; }
  private *aimables() { for (const f of this.foes.living()) yield { position: f.position, priority: f.breed.boss ? -0.9 : -0.7 }; for (const s of this.seals) if (s.kind === 'bolt' && !this.journal.solved.has(s.id)) yield { position: s.mark.position, priority: -0.6 }; }

  readonly saves = new Saves();
  /** The journey to go on with when play begins. */
  private opened: Save | null = null;
  /** Everything worth keeping, as it stands. */
  snapshot(): Save {
    const { g } = this, p = g.player.position, dry = terrainHeight(p.x, p.z) > 0.5 && lavaAt(p.x, p.z) === null;
    if (dry && !this.fallen && g.playing) this.stood = [Math.round(p.x * 10) / 10, Math.round(p.z * 10) / 10];
    return { journal: this.journal.toJSON(), at: this.stood, hour: g.sky.hour, element: g.powers.current, when: Date.now() };
  }
  /** The last firm ground. */
  private stood: [number, number] | null = null;
  private sinceSaved = 0;
  /** Writes the journey down as you go. */
  save() { this.dirty = this.sinceSaved = 0; if (!this.journal.empty) this.saves.write('auto', this.snapshot()); }
  /** Puts a kept journey in place of this one. The world must be as new. */
  open(s: Save) {
    this.startOver(Journal.from(s.journal)); this.opened = s; this.settle();
  }
  /** Stands the keeper where the journey left off. */
  settle() {
    const { g, opened: s } = this;
    this.opened = null;
    if (!s) return;
    if (s.hour !== null) g.sky.hour = s.hour;
    g.choose(s.element, true);
    const at = s.at;
    if (at && terrainHeight(at[0], at[1]) > 0.5 && lavaAt(at[0], at[1]) === null) {
      // High enough to stand on whatever was built there.
      const top = 60, hit = g.physics.ray(new Vector3(at[0], top, at[1]), new Vector3(0, -1, 0), top + 5, 'terrain', 'solid');
      g.player.place(new Vector3(at[0], top - (hit ?? top - terrainHeight(at[0], at[1])) + FOOT + 0.1, at[1]));
      g.camera.snap(g.player.position, Math.atan2(at[0], at[1])); g.player.facing = g.camera.yaw + Math.PI; this.stood = at; this.target = null; this.arrived = true;
    } else this.arrive(this.journal.places.has('court') ? 'court' : [...this.journal.places].find((id) => id in ARRIVE) ?? 'court');
  }

  begin() {
    const fresh = this.journal.empty;
    this.health = this.journal.maxHealth; this.safe = 2;
    if (fresh) this.g.hud.lessons();
  }
  startOver(journal = new Journal()) {
    this.journal = journal; this.known = journal.level; this.stood = null; this.opened = null; this.sinceSaved = 0; this.safe = 2; this.health = this.journal.maxHealth; this.fallen = 0; this.target = null; this.hinted = ''; this.finds.restore(); this.g.cinder.settle(journal.altars.every(Boolean));
    this.foes.clear(); this.foes.calm = false; this.finds.clearMotes();
  }

  private grew() {
    if (this.journal.level <= this.known) return;
    this.known = this.journal.level;
    const { g } = this;
    g.hud.banner(`Power ${this.journal.level}`, 'Your elements strike harder. Choose a boon.'); g.audio?.play('found');
    g.fx.ring(g.player.position, 6, 0x9af7ff, 0.9); g.sky.flash(0.35);
  }

  /** Second wind has been used in this fight. */
  private spared = false;
  /** Takes one of the boons on offer. */
  choose(id: string) {
    const { journal, g } = this;
    if (!journal.take(id)) return false;
    if (id === 'heart') this.health = journal.maxHealth;
    this.save(); g.audio?.play('found'); g.fx.ring(g.player.position, 6, 0xffe9a0, 0.9); g.sky.flash(0.25); g.creature.cheer = true; this.cheer = 1.6;
    return true;
  }
  /** Close enough to the Heartstone, and safe enough, to sleep until the light changes. */
  get canRest() { const p = this.g.player.position; return this.canTravel && Math.hypot(p.x - HEART.x, p.z - HEART.z) < 14; }
  rest() {
    if (!this.canRest) return false;
    const { g } = this, day = env.uNight.value < 0.5;
    g.sky.hour = day ? LIT + 0.035 : 0.05; this.health = this.journal.maxHealth; g.audio?.play('found');
    g.hud.banner(day ? 'Night falls' : 'A new morning', day ? 'The gloom walks more boldly in the dark.' : 'You feel whole again.');
    return true;
  }

  heal(n: number) { this.health = Math.min(this.journal.maxHealth, this.health + n); }

  /** Returns whether the blow landed. */
  hurt(n: number, from: Vector3) {
    const { g } = this;
    if (this.fallen > 0 || !g.playing) return false;
    if (g.player.slippery) { g.slipped(); return false; }
    if (this.safe > 0) return false;
    if (n >= this.health && this.journal.boons.has('wind') && !this.spared) { this.spared = true; n = this.health - 1; g.hud.flash('Second wind'); g.audio?.play('found'); g.fx.ring(g.player.position, 5, 0xfff0c0, 0.7); }
    this.health = Math.max(0, this.health - n); this.safe = HURT_PAUSE; this.sinceHurt = 0;
    const p = g.player;
    p.impulse.add(away.subVectors(p.position, from).setY(0).normalize().multiplyScalar(7 + Math.min(n, 2) * 2));
    if (p.motion === 'ground') p.launch(4.5 + Math.min(n, 2));
    g.creature.hurt(); g.hud.hurt(); g.audio?.play('hurt'); g.camera.shake = Math.max(g.camera.shake, 0.35 + n * 0.12);
    buzz(n > 1 ? 60 : 30);
    if (this.health <= 0) { this.fallen = 2; this.foes.calm = true; this.target = null; g.hud.fade(true, 'The storm carries you back'); }
    return true;
  }

  /** Puts the keeper somewhere known. */
  arrive(id: string) {
    const at = ARRIVE[id]!, { g } = this, p = placeOf(id);
    g.player.place(new Vector3(at[0], Math.max(0.4, terrainHeight(at[0], at[1])) + FOOT + 0.1, at[1]));
    g.player.facing = Math.atan2(p.x - at[0], p.z - at[1]); g.camera.snap(g.player.position, g.player.facing + Math.PI);
    this.target = null; this.arrived = true; this.finds.clearMotes();
  }
  get canTravel() { return !this.foes.fighting && !this.fallen; }
  travel(id: string) {
    if (!this.canTravel || !this.journal.places.has(id)) return false;
    this.foes.clear(); this.arrive(id); return true;
  }

  private slain(f: Foe) {
    const { g, journal } = this;
    if (this.target === f) this.target = null;
    g.audio?.play('pop', f.position);
    this.finds.drop(f.position, (f.breed.boss ? 6 : f.breed.heft > 0.5 ? 2 : this.health < journal.maxHealth && Math.random() < 0.45 ? 1 : 0) || (journal.boons.has('mending') ? 1 : 0));
    if (!f.camp) return;
    if (f.breed.boss) for (const o of this.foes.living()) if (o.camp === f.camp) this.foes.kill(o);
    if (this.foes.count(f.camp) || journal.camps.has(f.camp)) return;
    journal.camps.add(f.camp); this.save();
    g.hud.banner(f.breed.boss ? `${f.breed.name} is beaten` : `${placeOf(f.camp).name} is free`, CHESTS.some((c) => c.place === f.camp && c.seal === 'guard') ? 'A seal has broken nearby.' : 'The gloom lifts.');
    g.audio?.play('found'); g.creature.cheer = true; this.cheer = 2.4;
  }
  private cheer = 0;
  private flicker = 4;
  private arrived = true;

  private solve(id: string, at: Vector3) {
    const { g, journal } = this;
    if (journal.solved.has(id)) return;
    journal.solved.add(id); this.save();
    g.audio?.play('found'); g.fx.ring(at, 7, 0xffe9a0, 0.8); g.sky.flash(0.3);
    g.particles.emit({ at, count: 50, spread: 0.6, velocity: up, scatter: 5, gravity: 4, life: 1.6, size: 0.2, look: 'spark', color: [1, 0.92, 0.6], alpha: 1, glow: 1 });
    const altar = ALTARS.find((a) => a.id === id);
    if (!altar) { g.hud.toast('A seal has broken', 2.5); return; }
    const n = journal.altars.filter(Boolean).length;
    if (n < ALTARS.length) g.hud.banner(`The altar of ${ALTAR_NAME[altar.kind]} wakes`, `${n} of ${ALTARS.length}`);
    else { g.hud.banner('The gate of the Kiln opens', 'Something in the lava has heard.'); g.audio?.play('roar', at); g.camera.shake = Math.max(g.camera.shake, 0.6); }
  }
  private hit(h: Hit) {
    for (const s of this.seals) {
      if (s.kind !== h.kind || this.journal.solved.has(s.id) || !reaches(h, s.mark.position, s.mark.radius + 0.6)) continue;
      if (h.kind === 'gale') { this.g.landmarks.gust(h.damage * 0.32); if (this.g.landmarks.spinning < 9) continue; }
      this.solve(s.id, s.mark.position);
    }
    this.foes.hit(h);
  }

  private nearestFoe(reach: number, ahead = true) {
    const { player, camera } = this.g, f = camera.forward(dir);
    let best: Foe | null = null, least = Infinity;
    for (const o of this.foes.living()) {
      const dx = o.position.x - player.position.x, dz = o.position.z - player.position.z, d = Math.hypot(dx, dz), cos = (dx * f.x + dz * f.z) / (d || 1);
      if (d > reach || (ahead && cos < 0.2 && d > 7)) continue;
      const score = d * (1.8 - cos);
      if (score < least) { least = score; best = o; }
    }
    return best;
  }
  toggleLock() { this.target = this.target ? null : this.nearestFoe(32) ?? this.nearestFoe(32, false); this.g.audio?.play('select'); }

  /** Whoever stands nearest a spot on the glass, in pixels. */
  under(x: number, y: number, reach = 64): Foe | null {
    const cam = this.g.camera.camera; let best: Foe | null = null, near = reach;
    for (const f of this.foes.living()) { air.copy(f.position).project(cam); if (air.z > 1 || f.position.distanceTo(this.g.player.position) > 45) continue; const d = Math.hypot((air.x * 0.5 + 0.5) * innerWidth - x, (0.5 - air.y * 0.5) * innerHeight - y); if (d < near) { near = d; best = f; } }
    return best;
  }

  /** Foes appear as you come near and are forgotten once you are far away. */
  private populate(dt: number) {
    const p = this.g.player.position, { foes, journal } = this;
    for (const c of CAMPS) {
      if (journal.camps.has(c.id) || (c.id === 'kiln' && !journal.altars.every(Boolean))) continue;
      const at = placeOf(c.id), d = Math.hypot(at.x - p.x, at.z - p.z), n = foes.count(c.id);
      // Never out of thin air in front of you, unless you arrived out of thin air yourself.
      if (!n && d < 72 && (d > 27 || this.arrived)) {
        let i = 0;
        const total = c.foes.reduce((s, [, k]) => s + k, 0);
        for (const [kind, k] of c.foes) for (let j = 0; j < k; j++, i++) { const a = (i / total) * Math.PI * 2 + 0.6, r = total > 1 ? 5.5 : 4.5; foes.spawn(kind, at.x + Math.cos(a) * r, at.z + Math.sin(a) * r, c.id); }
      } else if (n && d > 95) for (const f of foes.list) if (f.alive && f.camp === c.id) f.alive = false;
    }
    this.arrived = false;
    for (const f of foes.list) if (f.alive && !f.camp && f.position.distanceTo(p) > 70) f.alive = false;
    // Strays wander the main island between the camps.
    if (foes.calm || foes.fighting || (this.roam -= dt) > 0) return;
    this.roam = (20 + Math.random() * 14) * (1 - 0.45 * env.uNight.value);
    if (Math.hypot(p.x, p.z) > MAIN.r || Math.hypot(p.x - HEART.x, p.z - HEART.z) < 24 || foes.count('') > 2) return;
    const a = Math.random() * 6.28, x = p.x + Math.cos(a) * 25, z = p.z + Math.sin(a) * 25;
    if (terrainHeight(x, z) < 1 || Math.hypot(x - HEART.x, z - HEART.z) < 18) return;
    for (let i = journal.camps.size > 2 ? 0 : 1; i < 3; i++) foes.spawn(i === 0 ? 'hexer' : 'wisp', x + i * 2, z + (i % 2) * 2);
  }

  update(dt: number) {
    const { g, journal, foes, finds } = this, p = g.player.position, { hud } = g;
    this.clock += dt; this.safe -= dt; this.sinceHurt += dt;
    if (this.fallen > 0) {
      const before = this.fallen;
      this.fallen -= dt;
      if (before > 0.7 && this.fallen <= 0.7) {
        const home = PLACES.filter((x) => journal.places.has(x.id) && !(CAMPS.some((c) => c.id === x.id) && !journal.camps.has(x.id))).sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z))[0];
        foes.clear(); g.powers.reset();
        if (home) this.arrive(home.id); else { g.player.place(g.spawnPoint()); g.camera.snap(p, 0.35); }
        this.health = journal.maxHealth; this.safe = 3;
      }
      if (this.fallen <= 0) { this.fallen = 0; foes.calm = false; hud.fade(false); }
    }
    if (g.playing) {
      this.populate(dt);
      for (const pl of PLACES) if (Math.hypot(pl.x - p.x, pl.z - p.z) < pl.r && journal.discover(pl.id)) { hud.banner(pl.name, pl.note); g.audio?.play('found'); this.save(); }
      // Health comes back after a quiet spell, quickly beside the Heartstone.
      const near = Math.hypot(p.x - HEART.x, p.z - HEART.z) < 9;
      this.mend += dt * (near ? 3 : this.sinceHurt > PEACE && !foes.fighting ? 0.5 : 0);
      if (this.mend > 1) { this.mend = 0; if (this.health < journal.maxHealth && !this.fallen) { this.heal(1); if (near) g.particles.emit({ at: p, count: 6, spread: 0.6, velocity: up, scatter: 0.8, life: 1, size: 0.18, look: 'spark', color: [0.5, 1, 0.8], alpha: 1, glow: 1 }); } }
    }
    if (!foes.fighting && this.sinceHurt > PEACE) this.spared = false;
    g.powers.gifts = journal.boons; foes.brittle = journal.boons.has('brittle'); foes.cinders = journal.boons.has('cinders'); finds.magnet = journal.boons.has('lodestone');
    this.lava(p); this.altars(p);
    g.cinder.update(dt, this.clock, p, journal.altars);
    foes.update(dt);
    finds.update(dt, this.clock, p, journal);
    this.chests(p);
    for (const b of this.finds.boxes) {
      const { id, seal } = b.chest;
      if (journal.solved.has(id) || (seal !== 'sea' && seal !== 'stone') || p.distanceTo(b.at) > 45) continue;
      if (seal === 'sea' ? g.waves.sample(b.at.x, b.at.z).y < b.at.y + 1 : g.earth.offset(b.at.x, b.at.z) < -1.1) this.solve(id, b.at);
    }
    if (!journal.solved.has('tide') && g.living.iceAt(g.landmarks.buoy.position.x, g.landmarks.buoy.position.z) > 0.45 && p.distanceTo(g.landmarks.buoy.position) < 40) this.solve('tide', g.landmarks.buoy.position);
    const { lit } = g.landmarks;
    lit.ring = +journal.solved.has('ring'); lit.turbine = +journal.solved.has('turbine'); lit.lamp = +journal.solved.has('lamp'); lit.tide = +journal.solved.has('tide');
    if (this.cheer > 0 && (this.cheer -= dt) <= 0) g.creature.cheer = false;
    if (this.dirty > 0 && (this.dirty -= dt) <= 0) this.save();
    else if (g.playing && !foes.fighting && !this.fallen && (this.sinceSaved += dt) > 20) this.save();

    const storm = journal.camps.has('storm') ? 0 : 1 - Math.min(1, Math.max(0, Math.hypot(p.x - STORM.x, p.z - STORM.z) - 30) / 55), calm = 0.16 + 0.14 * Math.sin(this.clock * 0.021);
    this.weather = this.fixedWeather ?? lerp(this.weather, Math.max(calm, storm * 0.9), damp(0.35, dt));
    g.waves.storm = g.sky.target = this.weather;
    if (this.weather > 0.6 && (this.flicker -= dt) < 0) { this.flicker = 5 + Math.random() * 8; g.sky.flash(0.5); g.audio?.play('thunder'); }

    const t = this.target;
    if (t && (!t.alive || t.position.distanceTo(p) > 42)) this.target = t.alive || !foes.fighting ? null : this.nearestFoe(20);
    g.powers.locked = this.target; g.powers.might = journal.might * (g.focus > 0 && journal.boons.has('moment') ? 1.5 : 1); hud.boons(journal.owed > 0 && !foes.fighting && !this.fallen);
    if ((this.look -= dt) < 0) { this.look = 0.4; this.goal = journal.goal(p); this.near = this.nearestFoe(30) ?? this.nearestFoe(14, false); }
    if (this.near && !this.near.alive) this.near = null;
    hud.health(this.health, journal.maxHealth); hud.wealth(journal.wealth, journal.toNext, journal.level);
    hud.goal(this.goal.text); hud.foe(this.target, this.target ?? (this.near && this.near.awake ? this.near : null), !!this.near, foes.boss);
    const goalFar = this.goal.kind === 'done' ? 0 : Math.hypot(this.goal.x - p.x, this.goal.z - p.z);
    hud.point(goalFar > 7 && !foes.fighting ? spot.set(this.goal.x, Math.max(0, terrainHeight(this.goal.x, this.goal.z)) + 3, this.goal.z) : null, goalFar);
  }
  /** Lava throws you out again, singed. */
  private lava(p: Vector3) {
    const { g } = this, pl = g.player;
    if (this.fallen || !g.playing || Math.hypot(p.x - CINDER.x, p.z - CINDER.z) > CINDER.r + 4) return;
    const y = lavaAt(p.x, p.z);
    if (y === null || p.y - FOOT > y + 0.12 || g.living.iceAt(p.x, p.z) >= WALKABLE) return;
    this.hurt(1, air.copy(p).addScaledVector(pl.velocity, 0.2));
    pl.launch(12.5); g.audio?.play('steam', p); g.particles.emit({ at: p, count: 26, spread: 0.4, velocity: fountain, scatter: 4, gravity: 10, life: 0.9, size: 0.8, grow: 0.3, look: 'flame', color: [1, 0.45, 0.1], alpha: 0.95, glow: 0.8 });
    if (!this.warned) { this.warned = true; g.hud.toast('Ice turns lava to stone.', 4); }
  }
  private warned = false;
  private beside = '';
  /** A word about each altar, once per visit. */
  private altars(p: Vector3) {
    const a = ALTARS.find((x) => !this.journal.solved.has(x.id) && Math.hypot(x.x - p.x, x.z - p.z) < 11);
    if (a && this.beside !== a.id) { this.beside = a.id; this.g.hud.toast(`An altar of ${ALTAR_NAME[a.kind]} sleeps here. Show it what it is made of.`, 4); } else if (!a) this.beside = '';
  }
  private near: Foe | null = null;
  /** Something the keeper would turn its head for. */
  get interest() { return this.near && this.near.position.distanceTo(this.g.player.position) < 16 ? this.near.position : null; }

  private chests(p: Vector3) {
    const { g, journal } = this;
    let close = '';
    for (const b of this.finds.boxes) {
      const d = b.at.distanceTo(p), c = b.chest;
      if (d > 7 || journal.chests.has(c.id)) continue;
      close = c.id;
      if (journal.sealed(c)) { if (this.hinted !== c.id && d < 6) { this.hinted = c.id; g.hud.toast(c.hint, 4); } continue; }
      if (d > 2.5) continue;
      if (!journal.open(c)) continue;
      this.save(); g.audio?.play('chest', b.at); g.creature.cheer = true; this.cheer = 1.8;
      g.particles.emit({ at: spot.copy(b.at).setY(b.at.y + 0.8), count: 46, spread: 0.3, velocity: fountain, scatter: 3, gravity: 9, life: 1.6, size: 0.18, look: 'spark', color: c.heart ? [1, 0.55, 0.6] : [0.55, 1, 0.95], alpha: 1, glow: 1 });
      this.finds.drop(spot, 3, c.heart ? 'heal' : 'spark');
      if (c.heart) { this.health = journal.maxHealth; g.hud.banner('A new heart', `Chest ${journal.chests.size} of ${CHESTS.length}`); } else { g.hud.banner(`${CHEST_SHARDS} storm shards`, `Chest ${journal.chests.size} of ${CHESTS.length}`); this.grew(); }
      if (journal.finished) setTimeout(() => g.hud.banner('Keeper of every storm', 'You have found everything. The islands are yours.'), 5000);
    }
    if (!close) this.hinted = '';
  }
}
const air = new Vector3(), away = new Vector3(), dir = new Vector3(), spot = new Vector3(), up = new Vector3(0, 2, 0), fountain = new Vector3(0, 6, 0);
