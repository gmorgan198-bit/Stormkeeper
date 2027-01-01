import {
  NeutralToneMapping, PCFShadowMap, Scene, Vector3, WebGLRenderer, type Object3D,
} from 'three';
import { FollowCamera } from './core/camera';
import { errorText, showError } from './core/errors';
import { FpsMeter } from './core/fps';
import { Glow } from './core/glow';
import { Audio } from './core/audio';
import { Hud } from './core/hud';
import { Input, stepElement, type PowerId } from './core/input';
import { buzz } from './core/touch';
import { clamp, damp, lerp } from './core/math';
import { ResolutionScaler } from './core/resolution';
import { PROFILES, loadSettings, saveSettings } from './core/settings';
import { Adventure } from './game/adventure';
import { BOONS } from './game/boons';
import { CAMPS, CHESTS, SHARDS } from './game/journal';
import { SLOTS, ago, summary, type Slot } from './game/saves';
import { Creature } from './creature/creature';
import { Physics } from './physics';
import { Player, type AirJump } from './player';
import { Fx } from './powers/fx';
import { GROW } from './powers/conjure';
import { Powers } from './powers/powers';
import { DODGE, DODGE_WAIT } from './player';
import { Wings } from './creature/wings';
import { Cinder } from './world/cinder';
import { Landmarks } from './world/landmarks';
import { PLACES, SPAWN, gridX, terrainHeight } from './world/layout';
import { Fireflies } from './world/fireflies';
import { Floaters } from './world/floaters';
import { Particles } from './world/particles';
import { Rain } from './world/rain';
import { Ruins } from './world/ruins';
import { Living } from './world/living';
import { Sky, env } from './world/sky';
import { Earth } from './world/earth';
import { Terrain } from './world/terrain';
import { frostFerns, groundGrain, waterDetail } from './world/textures';
import { Water } from './world/water';
import { WaveField } from './world/waves';

/** What the second jump becomes in each element. */
const AIR: Record<PowerId, AirJump> = { surge: { up: 1.1, dash: 0, count: 1 }, gale: { up: 1.28, dash: 0, count: 1 }, frost: { up: 0.95, dash: 0, count: 2 }, bolt: { up: 0.8, dash: 10, count: 1 }, ember: { up: 1.2, dash: 5, count: 1 }, star: { up: 0.62, dash: 19, count: 1 }, stone: { up: 1.14, dash: 0, count: 1 } };
/** Each element's own light, 0 to 1. */
const TINT: Record<PowerId, [number, number, number]> = { surge: [0.45, 0.8, 1], gale: [0.7, 1, 0.82], frost: [0.76, 0.95, 1], bolt: [1, 0.9, 0.5], ember: [1, 0.55, 0.2], star: [0.7, 0.48, 1], stone: [0.85, 0.68, 0.48] };

export class Game {
  settings = loadSettings();
  renderer: WebGLRenderer;
  scene = new Scene();
  hud: Hud;
  input: Input;
  physics!: Physics;
  player!: Player;
  creature!: Creature;
  camera!: FollowCamera;
  sky!: Sky;
  terrain!: Terrain;
  earth!: Earth;
  living!: Living;
  waves!: WaveField;
  water!: Water;
  particles!: Particles;
  floaters!: Floaters;
  fx!: Fx;
  powers!: Powers;
  ruins!: Ruins;
  landmarks!: Landmarks;
  cinder!: Cinder;
  adventure!: Adventure;
  rain!: Rain;
  glow!: Glow;
  fireflies!: Fireflies;
  wings!: Wings;
  audio?: Audio;
  /** Seconds that a heavy blow holds the world still. */
  hitStop = 0;
  /** Seconds of slowed time earned by a well-timed dodge. */
  focus = 0;
  paused = false;
  playing = false;
  private fps = new FpsMeter();
  private last = 0;
  private waterSegments = 0;
  private rogue = 50;
  private slow = 1;
  private spray = 0;
  private resolution = new ResolutionScaler();
  /** Fixed sharpness while testing, so that a slow machine does not blur screenshots. */
  private adaptive = !new URLSearchParams(location.search).has('test');
  private advised = false;
  private titleClock = 0;

  constructor(canvas: HTMLCanvasElement, ui: HTMLElement) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.toneMapping = NeutralToneMapping;
    this.renderer.shadowMap.type = PCFShadowMap;
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); showError('The graphics context was lost. Reload to continue.'); });
    this.hud = new Hud(ui, this.settings, {
      start: () => this.start(),
      pause: (open) => { this.paused = open; this.input.enabled = !open; this.input.reset(); if (open) this.audio?.suspend(); else this.audio?.unlock(); },
      startOver: () => { this.restart(); if (!this.playing) this.start(); },
      saves: () => (['auto', ...SLOTS, 'before'] as const).map((slot) => { const s = this.adventure.saves.read(slot); return { slot, line: s ? summary(s) : '', when: s ? ago(s.when) : '' }; }),
      save: (slot) => { void navigator.storage?.persist?.().catch(() => false); return !this.adventure.journal.empty && this.adventure.saves.write(slot, this.adventure.snapshot()); },
      load: (slot) => this.open(slot),
      forget: (slot) => this.adventure.saves.clear(slot),
      settings: () => this.applySettings(),
      view: () => {
        const { journal, goal, canTravel } = this.adventure, { position: p, facing } = this.player;
        return {
          places: journal.places, cleared: new Set([...PLACES.map((x) => x.id)].filter((id) => !CAMPS.some((c) => c.id === id) || journal.camps.has(id))), x: p.x, z: p.z, facing, canTravel, goal: goal.kind === 'done' ? null : goal,
          offer: journal.offer, held: BOONS.filter((b) => journal.boons.has(b.id)), owed: journal.owed, rest: this.adventure.canRest ? (env.uNight.value < 0.5 ? 'Rest until nightfall' : 'Rest until morning') : null,
          shards: journal.boons.has('lodestone') ? SHARDS.filter((_, i) => !journal.shards.has(i)) : [],
          stats: [['Places', `${journal.places.size} of ${PLACES.length}`], ['Camps cleared', `${journal.camps.size} of ${CAMPS.length}`], ['Chests', `${journal.chests.size} of ${CHESTS.length}`], ['Shards', `${journal.shards.size} of ${SHARDS.length}`], ['Power', `${journal.level}`]],
        };
      },
      travel: (id) => this.adventure.travel(id),
      take: (id) => this.adventure.choose(id),
      rest: () => this.adventure.rest(),
    });
    this.input = new Input(canvas, this.hud.stick, this.hud.knob);
    this.hud.input = this.input;
    window.addEventListener('resize', () => this.resize());
    document.addEventListener('visibilitychange', () => { if (document.hidden && this.playing) { this.adventure.save(); this.hud.openMenu(); } });
  }

  get profile() { return PROFILES[this.settings.quality]; }

  async load() {
    this.physics = await Physics.create();
    const detail = waterDetail(), ferns = frostFerns();
    this.sky = new Sky(this.scene, detail, this.profile.shadows);
    const grain = groundGrain();
    this.living = new Living();
    this.physics.onStep.push((dt) => this.living.step(dt));
    this.earth = new Earth(this.physics);
    this.terrain = new Terrain(this.scene, this.physics, this.earth, grain, ferns);
    this.waves = new WaveField(); this.waves.swell.living = this.living; const first = new Set<number>(); this.physics.world.colliders.forEach((c) => first.add(c.handle));
    this.earth.onShape.push((b) => { this.living.reshape(gridX(b.i0), gridX(b.j0), gridX(b.i1), gridX(b.j1), (x, z) => this.earth.soilAt(x, z)); this.waves.swell.resound(); });
    this.physics.onStep.push((dt) => this.waves.advance(dt, this.physics.time));
    this.waterSegments = this.profile.waterSegments;
    this.water = new Water(this.scene, this.waves, detail, ferns, this.profile.waterSegments);
    this.particles = new Particles(this.scene, detail);
    this.floaters = new Floaters(this.scene, this.physics, this.waves, this.living, grain);
    this.player = new Player(this.physics, this.waves, this.living, this.spawnPoint());
    this.camera = new FollowCamera(this.physics, this.waves);
    this.glow = new Glow(this.renderer, this.scene, this.camera.camera);
    this.fireflies = new Fireflies(this.scene, this.water.uniforms.uShore);
    this.fx = new Fx(this.scene);
    this.landmarks = new Landmarks(this.scene, this.physics, this.particles, grain);
    this.cinder = new Cinder(this.scene, this.physics, this.particles, grain);
    this.landmarks.onBounce.push((at) => { this.audio?.play('boing', at); this.creature.jump(1); });
    this.creature = new Creature(this.scene); this.wings = new Wings(this.scene);
    this.powers = new Powers(this, { ferns, detail, grain });
    this.powers.shaping.onSound = (s, at) => this.audio?.play(s, at);
    const { conjure } = this.powers;
    conjure.onSound = (s, at) => this.audio?.play(s, at);
    conjure.onThrow = () => { this.creature.throw(); buzz(18); };
    conjure.onChange = (did) => { if (did) { this.hud.flash(did); buzz(10); } };
    this.powers.onPluck = (x, z, r) => { if (this.terrain.pluck(x, z, r)) this.audio?.play('rip', this.powers.conjure.at); };
    this.powers.onGulp = (at, r) => this.terrain.gulp(at, r);
    this.powers.onCrack = (at) => this.audio?.play('stone', at);
    this.ruins = new Ruins(this.scene, this.physics, this.particles, grain);
    this.powers.onHit.push((h) => this.ruins.hit(h));
    this.powers.aimables.push(() => this.looseBodies(), () => this.ruins.aimables());
    this.powers.onCast.push((id) => this.creature.play(id));
    this.powers.onBurst.push((id) => { this.creature.play(id, true); this.audio?.play(({ surge: 'splashring', gale: 'updraft', frost: 'crystal', bolt: 'zap', ember: 'flare', star: 'starfall', stone: 'rip' } as const)[id]); });
    this.rain = new Rain(this.scene);
    this.audio = new Audio();
    this.adventure = new Adventure(this, grain);
    // Whatever was built stands on firm ground.
    this.waves.swell.keeper = this.player.position;
    this.physics.world.colliders.forEach((c) => {
      if (first.has(c.handle) || c.parent()?.isDynamic() || c.handle === this.player.collider.handle) return;
      const p = c.translation(), h = c.shape as { halfExtents?: { x: number; z: number }; radius?: number };
      const over = p.y - terrainHeight(p.x, p.z);
      if (over > 0 && over < 4) this.earth.protect(p.x, p.z, clamp(h.halfExtents ? Math.hypot(h.halfExtents.x, h.halfExtents.z) : h.radius ?? 1, 0.3, 4) + 0.6, 2.2);
    });
    this.hud.camera = this.camera.camera;
    this.choose('surge', true);
    this.powers.onCast.push((id) => this.audio?.play(id === 'stone' ? 'quake' : id));
    this.powers.onBoom = (at) => { this.audio?.play('boom', at); this.sky.flash(0.25); buzz(40); };
    this.creature.onStep = (side, hard) => { this.audio?.play('step'); this.footfall(side, hard); };
    this.creature.onStroke = (at) => this.particles.emit({ at: tmp.copy(at).setY(this.waves.sample(at.x, at.z).y + 0.05), count: 9, spread: 0.12, velocity: tmp2.copy(this.player.velocity).multiplyScalar(0.3).setY(1.9), scatter: 1.1, gravity: 10, life: 0.5, size: 0.14, look: 'drop', color: [0.86, 0.98, 1], alpha: 0.9 });
    this.powers.lightning.onStroke.push((at, first) => this.audio?.play(first ? 'strike' : 'restrike', at));
    this.powers.ice.onCreak.push((at, force) => this.audio?.play(force > 0.9 ? 'icebreak' : 'creak', at));
    this.powers.whirlwinds.onTear.push((t) => this.ruins.tear(t.at, 4.5));
    this.ruins.onBreak.push((at) => this.audio?.play('stone', at));
    this.powers.onMix.push((name, at, first) => { this.audio?.play('mix', at); if (first && this.playing) this.hud.toast(name, 2.2); });
    this.powers.onZap.push((at) => this.audio?.play('zap', at));
    this.living.onSteam.push((at) => { this.audio?.play('steam', at); this.particles.emit({ at: tmp.copy(at).setY(at.y + 0.6), count: 16, spread: 2.6, velocity: tmp2.set(0, 2.6, 0), scatter: 1, life: 2.4, size: 1.6, grow: 1.8, look: 'mist', color: [0.95, 0.98, 1], alpha: 0.45 }); });
    this.living.onIgnite.push((at) => this.audio?.play('ignite', at));
    this.ruins.rehearse();
    this.player.place(this.spawnPoint());
    this.applySettings();
    this.camera.snap(this.player.position, 0.5);
    this.warmUp();
    this.hud.ready();
    this.last = performance.now();
    this.renderer.setAnimationLoop((t) => this.frame(t));
  }

  /** Draws everything once behind the title, so no shader compiles in the middle of play. */
  private warmUp() {
    const hidden: Object3D[] = [];
    this.scene.traverse((o) => { if (!o.visible) { hidden.push(o); o.visible = true; } });
    this.draw();
    for (const o of hidden) o.visible = false;
  }

  draw() { this.terrain.cull(this.camera.camera); this.glow.draw(env.uNight.value); }

  /** A slow flight around the island while the title shows. */
  private titleView(dt: number) {
    this.titleClock += dt;
    const a = 0.75 + this.titleClock * 0.045, cam = this.camera.camera;
    cam.position.set(Math.sin(a) * 112, 24 + Math.sin(this.titleClock * 0.3) * 2, Math.cos(a) * 112);
    cam.lookAt(0, 9, 0);
  }

  spawnPoint() { return new Vector3(SPAWN.x, terrainHeight(SPAWN.x, SPAWN.z) + 1.2, SPAWN.z); }

  start() {
    this.audio?.unlock(); this.adventure.begin(); this.camera.snap(this.player.position, 0); this.adventure.settle();
    this.playing = true; this.input.enabled = true; this.hud.hideTitle();
  }
  /** Undoes everything that was done to the world. */
  private renew() {
    this.player.place(this.spawnPoint()); this.waves.surges.length = 0; this.waves.ices.length = 0; this.powers.reset(); this.earth.reset(); this.earth.flush(); this.terrain.reset(); this.waves.swell.reset(); this.living.reset(); this.ruins.reset(); this.landmarks.reset();
  }
  /** Keeps the journey that is running, in case leaving it was a mistake. */
  private setAside() { const { journal, saves } = this.adventure; if (!journal.empty) saves.write('before', this.playing ? this.adventure.snapshot() : saves.read('auto') ?? this.adventure.snapshot()); }
  /** Forgets everything and begins again on the beach. */
  restart() {
    this.setAside(); this.renew();
    this.adventure.startOver(); this.adventure.saves.clear('auto'); this.choose('surge', true); this.camera.snap(this.player.position, 0);
  }
  /** Goes back to a kept journey. */
  open(slot: Slot) {
    const s = this.adventure.saves.read(slot);
    if (!s) return false;
    if (slot !== 'auto') this.setAside();
    this.renew(); this.adventure.open(s); this.adventure.saves.write('auto', s);
    if (!this.playing) this.start();
    return true;
  }
  choose(id: PowerId, quiet = false) { this.powers.current = id; this.player.airJump = AIR[id]; this.hud.choose(id, quiet); if (!quiet) this.audio?.play('select'); }
  get weather() { return this.adventure.weather; }

  private applySettings() {
    saveSettings(this.settings); buzz.on = this.settings.haptics; this.input.lookSpeed = this.settings.look;
    this.input.invert = this.settings.invert; this.input.stickSense = this.settings.stick;
    if (this.camera) { this.camera.follow = this.settings.follow; this.camera.zoom = this.settings.distance; }
    this.audio?.enable(this.settings.sound);
    this.glow.enable(this.settings.glow && this.settings.quality === 'high');
    this.creature.setOutline(this.profile.shadows);
    this.renderer.shadowMap.enabled = this.profile.shadows;
    this.sky.setShadows(this.profile.shadows);
    this.terrain.setGrass(this.profile.grass);
    this.particles.setLimit(this.profile.particles);
    this.ruins.limit = this.profile.debris;
    this.rain.density = this.settings.quality === 'low' ? 0.5 : 1;
    this.resolution.reset();
    if (this.waterSegments !== this.profile.waterSegments) this.water.setSegments((this.waterSegments = this.profile.waterSegments));
    this.resize();
  }

  private resize() {
    const w = innerWidth, h = innerHeight;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, this.profile.maxPixelRatio) * this.resolution.scale);
    this.renderer.setSize(w, h, false);
    this.glow?.resize(w, h); this.camera?.resize(w, h);
  }

  private frame(now: number) {
    const raw = Math.max(0, (now - this.last) / 1000);
    this.last = now;
    if (this.fps.tick(raw)) {
      const i = this.renderer.info.render;
      this.hud.fps(`${this.fps.fps.toFixed(0)} fps  ${this.fps.worst.toFixed(0)} ms  ${i.calls} draws ${(i.triangles / 1000).toFixed(0)}k tris`);
      if (this.adaptive && this.playing && !this.paused) {
        // Glow is the first thing a slow phone gives up, before any sharpness.
        if (this.resolution.reading(this.fps.fps)) {
          if (this.glow.on && this.resolution.scale < 1) { this.settings.glow = false; this.hud.refresh(); this.applySettings(); this.hud.toast('Glow is off, to keep things smooth.', 3); }
          this.resize();
        }
        if (this.resolution.exhausted && !this.advised && this.settings.quality === 'high') {
          this.advised = true;
          this.hud.toast('Running slowly. The pause menu has a low quality mode.', 5);
        }
      }
    }
    try {
      const press = this.input.gamepad(Math.min(raw, 0.1));
      if (!this.playing) { if (press.confirm || press.menu) this.start(); }
      else if (press.menu) { if (this.hud.menuOpen) this.hud.closeMenu(); else this.hud.openMenu(); }
      if (!this.paused) this.update(Math.min(raw, 0.1));
      this.draw();
    } catch (e) { showError(errorText(e)); }
  }

  /** Advances the whole game. Public so that tests can step it without a display. */
  update(dt: number) {
    this.input.poll(dt);
    const w = this.camera.toWorld(this.input.move.x, this.input.move.y);
    // Time thickens while you choose an element, and stops for a beat when something heavy lands.
    this.hitStop -= dt; this.focus -= dt;
    this.slow = lerp(this.slow, this.hud.choosing ? 0.3 : this.focus > 0 ? 0.38 : 1, damp(14, dt));
    const real = dt; dt *= this.hitStop > 0 ? 0.12 : this.slow;
    this.player.setIntent(w.x, w.z, this.input.takeJump(), this.input.jumpHeld);
    const pick = this.input.takeChoice(), burst = this.input.takeBurst(), { powers, adventure } = this;
    const look = this.input.takeLook();
    powers.steer.x = powers.conjure.flying ? look.x * 0.0052 : 0; powers.steer.y = powers.conjure.flying ? -look.y * 0.0042 : 0;
    this.conjuring(real, pick);
    if (pick && pick !== powers.current && !powers.conjure.held) this.choose(pick);
    const step = this.input.takeStep(), pinch = this.input.takePinch();
    if (step) this.choose(stepElement(powers.current, step));
    if (pinch !== 1) { this.settings.distance = this.camera.zoom = clamp(this.settings.distance * pinch, 0.7, 1.5); saveSettings(this.settings); }
    if (this.input.takeRecentre()) this.camera.recentre(this.player.facing);
    if (this.input.takeLock()) adventure.toggleLock();
    if (adventure.fallen) this.player.setIntent(0, 0, false, false);
    if (this.input.wantsDodge && !adventure.fallen && this.tryDodge(w)) this.input.dodged();
    powers.hold(this.input.castHeld && !adventure.fallen); powers.shape(this.input.shapeHeld && !adventure.fallen && powers.conjure.state === 'none');
    // A great power that is still gathering answers with the quick one instead.
    if (burst && !adventure.fallen && !(burst === 'big' && powers.cast(powers.current, w))) powers.burst();
    this.powers.update(dt);
    this.player.speedScale = (powers.streaming ? 0.72 : powers.shaping.active ? 0.86 : 1 - powers.conjure.burden) * (adventure.journal.boons.has('tailwind') ? 1.17 : 1);
    if (this.player.rolling > 0 && adventure.journal.boons.has('ghost')) powers.pass(this.player.position, this.stepping);
    this.hud.ability(powers.quick[powers.current], powers.ready[powers.current], this.input.charge, 1 - Math.max(0, this.player.dodgeWait) / DODGE_WAIT, powers.shaping.grip, !!powers.shaping.active);
    this.physics.update(dt);
    this.player.interpolate();
    const { position, facing, velocity, motion } = this.player, slope = this.waves.sample(position.x, position.z);
    this.creature.update(dt, { position, facing, velocity, motion, ground: Math.max(terrainHeight(position.x, position.z), slope.y, this.living.footing(position.x, position.z, slope.y) ?? -99), slopeX: slope.nx, slopeZ: slope.nz, stream: powers.streaming, shape: powers.shaping.active ?? (powers.conjure.held ? 'carry' : null), pitch: powers.pitch, watch: adventure.target?.position ?? adventure.interest });
    this.wings.update(dt, motion === 'glide', this.creature, TINT[powers.current], velocity);
    this.camera.update(real, this.player.position, this.player.velocity, look, this.input.lookIdle, motion === 'air' || motion === 'glide', adventure.target?.position ?? null, this.creature.dip, !!powers.streaming || powers.conjure.held, !!powers.shaping.active || (powers.conjure.held && powers.conjure.radius > 1.3));
    this.hold();
    this.earth.update(dt, position); this.terrain.update(dt, this.waves.swell.active);
    this.floaters.update();
    this.ruins.update(dt);
    this.wake(dt);
    this.rogueWaves(dt);
    this.landmarks.update(dt, this.physics.displayTime, this.player, adventure.journal.places.has('court'));
    this.adventure.update(dt);
    this.audio?.update(dt, this);
    this.powers.draw(dt);
    this.living.rain = Math.max(0, (this.weather - 0.4) * 1.6);
    this.living.draw(dt, this.particles);
    this.fx.update(dt);
    this.particles.setViewport(this.renderer.domElement.height, this.camera.camera.fov);
    this.particles.update(dt);
    this.water.uniforms.uStander.value.set(position.x, position.z, Math.max(0, 1 - Math.max(0, position.y - slope.y - 1) / 4));
    this.water.update(dt, this.physics.displayTime, this.camera.camera.position);
    if (!this.playing) this.titleView(dt);
    this.rain.update(this.camera.camera.position); this.fireflies.update(this.camera.camera.position, this.renderer.domElement.height);
    this.sky.update(dt, this.physics.displayTime, this.player.position, this.camera.camera.position);
  }

  /** Fingers and buttons, for whatever is in the hand or in the air. */
  private conjuring(dt: number, pick: PowerId | null) {
    const { input, powers, adventure, hud } = this, c = powers.conjure, hand = input.takeHand(), cut = input.takeCut(), back = input.takeBack(), mix = input.takeMix(), swipe = input.takeSwipe(), wind = input.takeWind(), squeeze = input.takeSqueeze(), flick = input.takeFlick(), tap = input.takeTap(), grab = input.grab;
    const foe = tap && this.playing ? adventure.under(tap.x, tap.y) : null;
    if (adventure.fallen) { if (c.held) c.drop(); return; }
    if (c.flying) {
      // Once it has left the hand: flick up to hurry it, down to call it back, tap to burst it, or tap somebody to send it after them.
      if (hand || flick === 'up') c.boost(); else if (back || flick === 'down') c.recall(); else if (foe) { adventure.target = foe; c.seek(foe); } else if (cut || tap) c.split();
      return;
    }
    if (foe) { adventure.target = foe; this.audio?.play('select'); buzz(8); }
    if (!c.held) { if (hand && !powers.shaping.active && !c.take(powers.current)) hud.flash('The hand is tired'); return; }
    if (pick) c.infuse(pick); else if (mix) c.infuse(powers.current);
    if (cut) c.split();
    if (back) { c.drop(); return; }
    if (wind) { const was = c.spin; c.wind(wind); if (was < 1 && c.spin >= 1) { buzz(30); this.audio?.play('updraft'); } }
    if (squeeze !== 1) c.grow((squeeze - 1) * 2);
    // Keeping still on it, or holding the hand button, makes it grow.
    if (input.shapeHeld || (grab && grab.still > 0.3)) c.grow(GROW * dt);
    c.drag(grab ? { x: (grab.x / innerWidth) * 2 - 1, y: 1 - (grab.y / innerHeight) * 2 } : null);
    if (swipe) c.throw(swipe); else if (hand) c.throw();
  }
  /** Tells the glass where the held thing is, so a finger can find it. */
  private hold() {
    const c = this.powers.conjure, cam = this.camera.camera, { input } = this;
    input.flight = c.flying; input.zone = null;
    if (c.held && c.state === 'held') {
      tmp.copy(c.at).project(cam);
      const r = (c.radius / Math.max(1, c.at.distanceTo(cam.position))) * innerHeight / (2 * Math.tan((cam.fov * Math.PI) / 360));
      if (tmp.z < 1) input.zone = { x: (tmp.x * 0.5 + 0.5) * innerWidth, y: (0.5 - tmp.y * 0.5) * innerHeight, r: clamp(r * 1.35, 62, 190) };
    }
    this.hud.forge(c.matter, c.state, c.spin, input.zone, input.grab?.path ?? null);
  }

  /** Away from trouble: where the stick points, or a hop backwards. */
  private tryDodge(w: { x: number; z: number }) {
    const p = this.player, m = Math.hypot(w.x, w.z), x = m > 0.2 ? w.x / m : -Math.sin(p.facing), z = m > 0.2 ? w.z / m : -Math.cos(p.facing), from = p.motion;
    if (!p.dodge(x, z)) return false;
    if (m > 0.2 && p.aim === null) p.facing = Math.atan2(x, z);
    this.creature.dodge(Math.atan2(x, z), m > 0.2 && p.aim === null, from === 'swim'); this.audio?.play(from === 'swim' || from === 'skim' ? 'splash' : 'dodge'); buzz(12);
    this.trail = DODGE; this.stepping = this.powers.stepId;
    return true;
  }
  private trail = 0;
  private stepping = 0;
  /** A blow passed through empty air. Time draws breath, and the element in hand with it. */
  slipped() {
    if (this.focus > 0) return;
    this.focus = this.adventure.journal.boons.has('moment') ? 1.5 : 0.75; this.powers.quick[this.powers.current] = 1; this.powers.ready[this.powers.current] = Math.min(1, this.powers.ready[this.powers.current] + 0.3);
    this.audio?.play('slip'); this.hud.flash('Perfect dodge'); buzz(25);
    this.fx.ring(this.player.position, 3.2, 0xffffff, 0.5);
  }
  private footfall(side: number, hard: number) {
    const p = this.player;
    if (p.slip || hard < 0.35 || this.settings.quality === 'low') return;
    const c = Math.cos(p.facing), s = Math.sin(p.facing);
    this.particles.emit({ at: tmp.set(p.position.x + c * side * 0.12, p.position.y - 0.84, p.position.z - s * side * 0.12), count: 2, spread: 0.08, velocity: tmp2.set(-s * 1.2, 0.7, -c * 1.2), scatter: 0.5, life: 0.45, size: 0.26 + hard * 0.12, grow: 1.3, look: 'mist', color: [0.84, 0.82, 0.68], alpha: 0.26 * hard });
  }

  /** The element in hand gives the second jump its push. */
  private airBurst() {
    const p = this.player, at = tmp.copy(p.position).setY(p.position.y - 0.8), pt = this.particles;
    switch (this.powers.current) {
      case 'surge': pt.emit({ at, count: 46, spread: 0.25, velocity: tmp2.set(0, -6, 0), scatter: 2.6, gravity: 9, life: 0.8, size: 0.16, look: 'drop', color: [0.8, 0.97, 1], alpha: 0.95 }); pt.emit({ at, count: 8, spread: 0.4, velocity: tmp2.set(0, -3, 0), scatter: 1.4, life: 0.9, size: 0.9, grow: 1.5, look: 'mist', color: [0.9, 0.99, 1], alpha: 0.4 }); break;
      case 'gale': for (let i = 0; i < 20; i++) { const a = i * 0.63; pt.emit({ at, count: 1, spread: 0.2, velocity: tmp2.set(Math.cos(a) * 5, -2.5, Math.sin(a) * 5), scatter: 0.6, life: 0.8, size: 0.7, grow: 1.5, look: 'mist', color: [0.9, 1, 0.94], alpha: 0.35 }); } this.fx.ring(at, 3, 0xc9ffe0, 0.45); break;
      case 'frost': pt.emit({ at, count: 30, spread: 0.45, velocity: tmp2.set(0, -1, 0), scatter: 3, gravity: 7, life: 0.9, size: 0.17, look: 'spark', color: [0.78, 0.96, 1], alpha: 1, glow: 0.9 }); this.fx.ring(at, 1.6, 0xbdefff, 0.5); break;
      case 'ember': pt.emit({ at, count: 26, spread: 0.3, velocity: tmp2.set(0, -4, 0), scatter: 2.6, gravity: -3, life: 0.7, size: 0.95, grow: 0.4, look: 'flame', color: [1, 0.52, 0.15], alpha: 0.95, glow: 0.75 }); this.fx.ring(at, 2.4, 0xff9a4a, 0.4); break;
      case 'star': pt.emit({ at, count: 34, spread: 0.4, scatter: 4, life: 0.7, size: 0.18, look: 'spark', color: [0.8, 0.62, 1], alpha: 1, glow: 1 }); pt.emit({ at, count: 4, spread: 0.2, scatter: 0.4, life: 0.45, size: 2, grow: -0.6, color: [0.4, 0.15, 0.95], alpha: 0.6, glow: 1 }); this.fx.ring(at, 2.6, 0xb58cff, 0.4); this.trail = 0.3; break;
      case 'stone': for (let i = 0; i < 4; i++) this.powers.chunks.toss('earth', tmp2.set(at.x + (i % 2 ? 0.35 : -0.35), at.y - 0.2, at.z + (i > 1 ? 0.35 : -0.35)).clone(), new Vector3((i % 2 ? 1.5 : -1.5), -5, (i > 1 ? 1.5 : -1.5)), 0.34); pt.emit({ at, count: 26, spread: 0.4, velocity: tmp2.set(0, -3, 0), scatter: 3, gravity: 12, life: 0.7, size: 0.16, look: 'dot', color: [0.5, 0.4, 0.28], alpha: 1 }); this.fx.ring(at, 2, 0xd9b183, 0.4); break;
      case 'bolt': pt.emit({ at, count: 30, spread: 0.3, velocity: tmp2.copy(p.velocity).multiplyScalar(-0.35), scatter: 5, gravity: 5, life: 0.5, size: 0.17, look: 'spark', color: [0.75, 0.9, 1], alpha: 1, glow: 1 }); this.fx.ring(at, 2.2, 0xffe89a, 0.35); break;
    }
  }

  private *looseBodies() { for (const a of this.floaters.all()) yield { position: a.position, priority: 0 }; }

  /** Every so often a giant wave crosses the open sea. */
  private rogueWaves(dt: number) {
    if (!this.playing || (this.rogue -= dt) > 0) return;
    this.rogue = 70;
    this.giantWave(Math.random() * 1.2 - 0.6, 7.5);
  }

  /** Sends a giant wave towards the main island. Heading 0 comes from the open south. */
  giantWave(heading: number, amp: number) {
    const dx = Math.sin(heading), dz = -Math.cos(heading);
    return this.waves.addSurge({ x: -dx * 190, z: -dz * 190, dx, dz, speed: 15, amp, width: 15, half: 130, rise: 4, life: 27 });
  }

  /** Spray and splashes around the player. */
  private wake(dt: number) {
    const p = this.player, e = p.events;
    if (this.trail > 0) {
      this.trail -= dt;
      const color = TINT[this.powers.current], wet = p.onWater;
      this.particles.emit({ at: tmp.copy(p.position), count: 2, spread: 0.45, velocity: tmp2.copy(p.velocity).multiplyScalar(0.15), scatter: 0.6, life: 0.4, size: 0.6, grow: 0.4, look: 'mist', color, alpha: 0.32, glow: 0.5 });
      this.particles.emit({ at: tmp, count: 2, spread: 0.5, velocity: tmp2, scatter: 1, life: 0.5, size: 0.13, look: 'spark', color, alpha: 1, glow: 1 });
      if (p.motion === 'ground' && !p.slip || wet) this.particles.emit({ at: tmp.setY(tmp.y - 0.75), count: 2, spread: 0.3, velocity: tmp2.setY(wet ? 3 : 0.8), scatter: 1, gravity: wet ? 11 : 0, life: 0.6, size: wet ? 0.24 : 0.6, grow: 1.2, look: wet ? 'dot' : 'mist', color: wet ? [0.88, 0.97, 1] : [0.86, 0.81, 0.68], alpha: wet ? 0.8 : 0.35 });
    }
    if (e.jumped) { this.creature.jump(e.jumped); if (e.jumped > 1) this.airBurst(); }
    const sea = this.waves.sample(p.position.x, p.position.z).y;
    if (e.splashed > 2) {
      this.particles.emit({ at: tmp.set(p.position.x, sea, p.position.z), count: 10 + e.splashed * 2, spread: 0.5, velocity: tmp2.set(0, 2 + e.splashed * 0.25, 0), scatter: 2.4, gravity: 12, life: 0.8, size: 0.3, color: [0.85, 0.95, 1] });
    }
    if (p.motion === 'skim') {
      this.spray += dt * 46;
      const n = Math.floor(this.spray);
      this.spray -= n;
      if (n) this.particles.emit({ at: tmp.set(p.position.x, sea + 0.1, p.position.z), count: n, spread: 0.3, velocity: tmp2.copy(p.velocity).multiplyScalar(0.25).setY(2.4), scatter: 1.5, gravity: 11, life: 0.7, size: 0.26, grow: 1.4, alpha: 0.65, color: [0.85, 0.96, 1] });
      if (n && Math.random() < 0.6) this.particles.emit({ at: tmp.set(p.position.x, sea + 0.3, p.position.z), count: 1, spread: 0.25, scatter: 0.3, life: 1.1, size: 0.42, grow: 1.2, alpha: 0.3, color: [0.9, 0.98, 1] });
    }
    if (e.jumped) this.audio?.play('jump');
    if (e.splashed > 3) this.audio?.play('splash');
    if (e.landed > 3) {
      this.creature.land(e.landed); this.audio?.play('land');
      if (e.landed > 8 && !p.slip) this.particles.emit({ at: tmp.copy(p.position).setY(p.position.y - 0.85), count: Math.round(e.landed * 0.7), spread: 0.35, velocity: tmp2.set(0, 0.7, 0), scatter: 2.6, life: 0.7, size: 0.55, grow: 1.3, look: 'mist', color: [0.86, 0.81, 0.68], alpha: 0.4 });
    }
    e.jumped = 0; e.landed = 0; e.splashed = 0;
  }
}
const tmp = new Vector3(), tmp2 = new Vector3();
