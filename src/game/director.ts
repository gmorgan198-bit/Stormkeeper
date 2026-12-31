import { Vector3 } from 'three';
import type { Game } from '../game';
import type { PowerId } from '../core/input';
import { reaches, type Hit } from '../powers/powers';
import { HEART, STORM_BEACON, terrainHeight } from '../world/layout';
import { WaveField, type Surge } from '../world/waves';
import { Beacons } from './beacons';
import { BEACON_IDS, Challenge, WAVE_POWER, clock, rankFor, type BeaconId, type GameEvent } from './challenge';
import { Gloomlings } from './gloomlings';
import type { Texture } from 'three';

const NAMES: Record<BeaconId, string> = { storm: 'Storm beacon', tide: 'Tide beacon', wind: 'Wind beacon' };
const NEEDS: Record<BeaconId, PowerId> = { storm: 'bolt', tide: 'frost', wind: 'gale' };
/** Wall blocks that may stand before lightning can get through. */
const SEAL = 38;
const START_Z = 190, SHORE_Z = 45, GIANT_AMP = 10, GIANT_SPEED = 8.5;
const BEST = 'stormkeeper.best';

/** Connects the challenge rules to the world: enemies, beacons, the giant wave, weather and messages. */
export class Director {
  challenge = new Challenge();
  beacons: Beacons;
  gloom: Gloomlings;
  giant: Surge | null = null;
  private spawnIn = 6;
  private met = new Set<object>();
  private bestTime = 0;
  private endIn = 0;
  private sealedNote = 0;
  private flicker = 6;
  private lastGale = 0;

  constructor(private g: Game, grain: Texture) {
    this.beacons = new Beacons(g.scene, g.physics, grain);
    this.gloom = new Gloomlings(g.scene, g.waves, g.particles, g.fx, g.player);
    this.gloom.onBump.push(() => { g.creature.hurt(); g.camera.shake = 0.5; g.audio?.play('bump'); buzz(60); });
    this.gloom.onDeath.push((at) => g.audio?.play('pop', at));
    g.powers.onHit.push((h) => this.hit(h));
    g.powers.aimables.unshift(() => this.gloom.aimables(), () => this.openTargets());
    const { whirlwinds } = g.powers, self = this;
    this.gloom.wind = (p, out) => { let best = 0; for (const t of whirlwinds.live()) { const k = whirlwinds.flow(t, p, flow); if (k > best) { best = k; out.copy(flow); } } return best; };
    this.gloom.live = (p) => g.living.charged(p.x, p.z);
    this.gloom.burns = (p) => { if (g.living.fireAt(p.x, p.z) > 0.3) return true; for (const t of whirlwinds.live()) if (t.hot > 0.5 && Math.hypot(t.at.x - p.x, t.at.z - p.z) < 5) return true; return false; };
    whirlwinds.lures = function* () { if (!self.challenge.lit.has('wind')) yield self.beacons.at.wind; for (const a of self.gloom.aimables()) yield a.position; };
    try { this.bestTime = Number(localStorage.getItem(BEST)) || 0; } catch { /* storage blocked */ }
  }

  private get sealed() { return this.g.ruins.blocks.filter((b) => b.plan.shape === 'block' && b.state === 'standing').length > SEAL; }

  private *openTargets() {
    if (!this.challenge.lit.has('storm') && !this.sealed) yield { position: this.beacons.at.storm, priority: 0.5 };
  }

  start() {
    this.challenge = new Challenge();
    this.gloom.clear(); this.beacons.reset();
    this.giant = null; this.met.clear(); this.spawnIn = 9; this.endIn = 0;
    this.g.creature.cheer = false;
    this.g.hud.result(null);
    this.g.hud.toast('A storm is waking. Light the three beacons.', 5);
  }

  private hit(h: Hit) {
    const c = this.challenge;
    this.gloom.hit(h);
    if (h.kind === 'gale' && h.id !== this.lastGale && reaches(h, this.beacons.at.wind, 4)) {
      this.lastGale = h.id;
      this.beacons.gust(); c.gale(); }
    if (h.kind === 'bolt' && !h.conducted && Math.hypot(h.at.x - STORM_BEACON.x, h.at.z - STORM_BEACON.z) < 5.5) c.bolt(this.sealed);
  }

  /** The tide beacon counts as steady once ice holds the water around it. */
  private get tideFrozen() { const p = this.beacons.buoy.position; return this.g.powers.ice.covers(p.x, p.z); }

  private handle(e: GameEvent) {
    const { hud, sky, camera, audio, fx, particles } = this.g;
    switch (e.type) {
      case 'lit':
        hud.toast(e.remaining ? `${NAMES[e.id]} lit. ${e.remaining} to go.` : `${NAMES[e.id]} lit. The Heartstone is awake.`, 3.5);
        sky.flash(0.7); audio?.play('lit');
        fx.ring(this.beacons.at[e.id], 14, 0x9ff5ff, 1.1);
        particles.emit({ at: this.beacons.at[e.id], count: 60, spread: 0.5, velocity: up, scatter: 6, life: 1.6, size: 0.22, color: [0.6, 1, 0.95], alpha: 1, glow: 1 });
        break;
      case 'sealed': if (this.sealedNote <= 0) { hud.toast('The wall soaks up the lightning. Break more of it.', 3); this.sealedNote = 6; } break;
      case 'gathering': hud.toast(this.challenge.waves ? 'It is drawing back for another try.' : 'A giant wave is rising in the south. Get to the beach.', 4.5); audio?.play('horn'); break;
      case 'wave':
        hud.toast('Here it comes. Send your Surge straight into it.', 4.5); audio?.play('horn');
        this.giant = this.g.waves.addSurge({ x: 0, z: START_Z, dx: 0, dz: -1, speed: GIANT_SPEED, amp: GIANT_AMP * (0.3 + 0.7 * (this.challenge.wavePower / WAVE_POWER)), width: 15, half: 130, rise: 3, life: 30 });
        this.met.clear();
        break;
      case 'clash':
        if (this.giant) this.giant.amp = GIANT_AMP * (0.3 + 0.7 * (e.left / WAVE_POWER));
        camera.shake = 0.9; audio?.play('crash'); buzz(90);
        if (e.left) hud.toast(e.left > 1 ? 'It is weakening. Again.' : 'Almost broken. One more.', 2.5);
        break;
      case 'impact': {
        hud.toast('The wave hit the island. Hold on.', 3.5);
        camera.shake = 1.2; audio?.play('crash'); buzz(180);
        this.g.ruins.flood(new Vector3(HEART.x, 4, HEART.z), 13, new Vector3(0, 0, -1));
        for (let i = -4; i <= 4; i++) particles.emit({ at: v.set(i * 5, 2.5, SHORE_Z - 6), count: 22, spread: 2.5, velocity: v2.set(0, 7, -9), scatter: 3.5, gravity: 11, life: 1.8, size: 0.7, color: [0.8, 0.94, 1], alpha: 0.7 });
        if (this.g.player.position.z > 8 && this.g.player.position.y < 7) { this.g.player.impulse.z -= 18; this.g.player.launch(9); }
        if (this.giant) this.giant.life = this.g.physics.time - this.giant.born + 2.5;
        this.giant = null;
        break;
      }
      case 'won':
        if (this.giant) {
          const z = START_Z - WaveField.surgeFront(this.giant, this.g.physics.time);
          for (let i = -5; i <= 5; i++) particles.emit({ at: v.set(i * 6, 4, z), count: 30, spread: 3, velocity: v2.set(0, 11, 0), scatter: 5, gravity: 10, life: 2.4, size: 0.7, color: [0.75, 1, 1], alpha: 0.8, glow: 0.35 });
          this.giant.life = this.g.physics.time - this.giant.born + 2;
          this.giant = null;
        }
        sky.flash(1.4); audio?.play('win');
        this.g.creature.cheer = true;
        for (const x of this.gloom.list) x.alive = false;
        if (!this.bestTime || e.time < this.bestTime) { this.bestTime = e.time; try { localStorage.setItem(BEST, String(e.time)); } catch { /* storage blocked */ } }
        this.endIn = 4.5;
        break;
      case 'lost': audio?.play('lose'); camera.shake = 1; this.endIn = 2.5; break;
    }
  }

  private finish() {
    const c = this.challenge;
    this.g.hud.result(c.phase === 'won'
      ? { title: 'The islands are safe', lines: [`Time ${clock(c.time)}, rank ${rankFor(c.time)}`, `Heartstone ${Math.ceil(c.heart)}%, ${this.gloom.defeated} gloomlings cleared`, `Best ${clock(this.bestTime)}`], button: 'Play again' }
      : { title: 'The Heartstone went dark', lines: [`You held for ${clock(c.time)}.`, 'Gloomlings feed on it, so check its bar between beacons.'], button: 'Try again' });
  }

  update(dt: number) {
    const { waves, sky, hud, player } = this.g, c = this.challenge, now = this.g.physics.time;
    if (this.g.playing) {
      c.update(dt, this.tideFrozen);
      if (c.active) {
        if ((this.spawnIn -= dt) <= 0) {
          this.spawnIn = c.phase === 'beacons' ? c.spawnGap : c.spawnGap * 1.8;
          // From the open sides, away from the other two islands.
          if (this.gloom.count < 3 + c.lit.size) this.gloom.spawn(Math.random() * Math.PI * 2, 62 + Math.random() * 14);
        }
        c.hurt(this.gloom.draining * 0.35 * dt);
      }
      this.gloom.update(dt);
      this.giantMeets(now);
      for (let e = c.events.shift(); e; e = c.events.shift()) this.handle(e);
      if (this.endIn > 0 && (this.endIn -= dt) <= 0) this.finish();
    }
    this.sealedNote -= dt;
    waves.storm = sky.target = c.storm;
    if (c.storm > 0.6 && (this.flicker -= dt) <= 0) { this.flicker = 4 + Math.random() * 7; sky.flash(0.55); this.g.audio?.play('thunder'); }
    this.beacons.update(dt, now, c.charge, c.lit, c.heart);

    // Interface
    const near = BEACON_IDS.filter((b) => !c.lit.has(b)).sort((a, b) => this.beacons.at[a].distanceTo(player.position) - this.beacons.at[b].distanceTo(player.position))[0];
    let goal = '';
    if (c.phase === 'beacons' && near) goal = near === 'storm' ? (this.sealed ? 'Storm beacon: break its stone wall with Bolt' : 'Storm beacon: strike the crystal with Bolt')
      : near === 'tide' ? 'Tide beacon: freeze the sea around it with Frost' : 'Wind beacon: spin the turbine with Gale';
    else if (c.phase === 'gathering') goal = `Giant wave in ${Math.ceil(c.countdown)}. Wait on the south beach`;
    else if (c.phase === 'wave') goal = `Surge into the giant wave: ${Math.ceil(c.wavePower)} hits to break it`;
    hud.goal(goal);
    hud.heart(c.heart, this.gloom.draining > 0 || (c.active && c.heart < 25));
    for (const id of BEACON_IDS) {
      hud.beacon(id, c.charge[id], c.lit.has(id));
      hud.marker(id, c.phase === 'beacons' && !c.lit.has(id) ? this.beacons.at[id] : null, player.position, NEEDS[id]);
    }
    hud.marker('heart', c.active && this.gloom.draining ? v.copy(this.beacons.heartAt).setY(this.beacons.heartAt.y + 1.4) : null, player.position);
    hud.marker('wave', c.phase === 'gathering' ? v.set(0, terrainHeight(0, 46) + 2, 46) : this.giant ? v.set(0, 9, START_Z - WaveField.surgeFront(this.giant, now)) : null, player.position, 'surge');
  }

  /** Player surges and ice in its path wear the giant wave down; the shore ends it. */
  private giantMeets(now: number) {
    const giant = this.giant;
    if (!giant || this.challenge.phase !== 'wave') return;
    const z = START_Z - WaveField.surgeFront(giant, now);
    for (const s of this.g.waves.surges) {
      if (s === giant || s.dz < 0.35 || this.met.has(s) || WaveField.surgeAmp(s, now) < 0.8) continue;
      const f = WaveField.surgeFront(s, now), sx = s.x + s.dx * f, sz = s.z + s.dz * f;
      // Only surges sent from the island side count, once their fronts meet.
      if (s.z > START_Z - GIANT_SPEED * (s.born - giant.born) || sz < z - 7) continue;
      this.met.add(s);
      s.life = now - s.born + 0.7;
      this.g.particles.emit({ at: v.set(sx, 5, z), count: 80, spread: 6, velocity: v2.set(0, 10, 0), scatter: 5, gravity: 11, life: 1.8, size: 0.6, color: [0.8, 0.97, 1], alpha: 0.8 });
      this.challenge.clash(1);
    }
    for (const i of this.g.waves.ices) {
      if (this.met.has(i) || Math.abs(i.z - z) > 5) continue;
      this.met.add(i);
      this.challenge.clash(0.5);
    }
    if (this.giant && z <= SHORE_Z) this.challenge.impact();
  }
}
const flow = new Vector3(), v = new Vector3(), v2 = new Vector3(), up = new Vector3(0, 4, 0);
const buzz = (ms: number) => { try { navigator.vibrate?.(ms); } catch { /* not allowed */ } };
