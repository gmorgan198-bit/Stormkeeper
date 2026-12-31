import {
  NeutralToneMapping, PCFShadowMap, Scene, Vector3, WebGLRenderer, type Object3D,
} from 'three';
import { FollowCamera } from './core/camera';
import { errorText, showError } from './core/errors';
import { FpsMeter } from './core/fps';
import { Audio } from './core/audio';
import { Hud } from './core/hud';
import { Input, POWER_IDS } from './core/input';
import { ResolutionScaler } from './core/resolution';
import { PROFILES, loadSettings, saveSettings } from './core/settings';
import { Director } from './game/director';
import { Creature } from './creature/creature';
import { Physics } from './physics';
import { Player } from './player';
import { Fx } from './powers/fx';
import { Powers } from './powers/powers';
import { SPAWN, terrainHeight } from './world/layout';
import { Floaters } from './world/floaters';
import { Particles } from './world/particles';
import { Rain } from './world/rain';
import { Ruins } from './world/ruins';
import { Living } from './world/living';
import { Sky } from './world/sky';
import { Terrain } from './world/terrain';
import { frostFerns, groundGrain, waterDetail } from './world/textures';
import { Water } from './world/water';
import { WaveField } from './world/waves';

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
  living!: Living;
  waves!: WaveField;
  water!: Water;
  particles!: Particles;
  floaters!: Floaters;
  fx!: Fx;
  powers!: Powers;
  ruins!: Ruins;
  director!: Director;
  rain!: Rain;
  audio?: Audio;
  paused = false;
  playing = false;
  private fps = new FpsMeter();
  private last = 0;
  private waterSegments = 0;
  private rogue = 14;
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
    this.hud = new Hud(ui, POWER_IDS, this.settings, {
      power: (id) => this.input.pressPower(id), jump: (d) => this.input.pressJump(d), start: () => this.start(),
      pause: (open) => { this.paused = open; this.input.enabled = !open; this.input.reset(); if (open) this.audio?.suspend(); else this.audio?.unlock(); },
      restart: () => this.restart(),
      settings: () => this.applySettings(),
    });
    this.input = new Input(canvas, this.hud.stick, this.hud.knob);
    window.addEventListener('resize', () => this.resize());
    document.addEventListener('visibilitychange', () => { if (document.hidden && this.playing) { this.hud.openMenu(); } });
  }

  get profile() { return PROFILES[this.settings.quality]; }

  async load() {
    this.physics = await Physics.create();
    const detail = waterDetail(), ferns = frostFerns();
    this.sky = new Sky(this.scene, detail, this.profile.shadows);
    const grain = groundGrain();
    this.living = new Living();
    this.physics.onStep.push((dt) => this.living.step(dt));
    this.terrain = new Terrain(this.scene, this.physics, grain, ferns);
    this.waves = new WaveField();
    this.physics.onStep.push((dt) => this.waves.advance(dt, this.physics.time));
    this.waterSegments = this.profile.waterSegments;
    this.water = new Water(this.scene, this.waves, detail, ferns, this.profile.waterSegments);
    this.particles = new Particles(this.scene, detail);
    this.floaters = new Floaters(this.scene, this.physics, this.waves, this.living, grain);
    this.player = new Player(this.physics, this.waves, this.living, this.spawnPoint());
    this.camera = new FollowCamera(this.physics, this.waves);
    this.fx = new Fx(this.scene);
    this.creature = new Creature(this.scene);
    this.powers = new Powers(this, { ferns, detail });
    this.ruins = new Ruins(this.scene, this.physics, this.particles, grain);
    this.powers.onHit.push((h) => this.ruins.hit(h));
    this.powers.aimables.push(() => this.looseBodies(), () => this.ruins.aimables());
    this.powers.onCast.push((id) => this.creature.play(id));
    this.rain = new Rain(this.scene);
    this.director = new Director(this, grain);
    this.hud.camera = this.camera.camera;
    this.audio = new Audio();
    this.powers.onCast.push((id) => this.audio?.play(id));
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
    this.renderer.compile(this.scene, this.camera.camera);
    this.renderer.render(this.scene, this.camera.camera);
    for (const o of hidden) o.visible = false;
  }

  /** A slow flight around the island while the title shows. */
  private titleView(dt: number) {
    this.titleClock += dt;
    const a = 0.75 + this.titleClock * 0.045, cam = this.camera.camera;
    cam.position.set(Math.sin(a) * 58, 9 + Math.sin(this.titleClock * 0.3), Math.cos(a) * 58);
    cam.lookAt(0, 6, 0);
  }

  private spawnPoint() { return new Vector3(SPAWN.x, terrainHeight(SPAWN.x, SPAWN.z) + 1.2, SPAWN.z); }

  start() { this.audio?.unlock(); this.director.start(); this.camera.snap(this.player.position, 0.35); this.playing = true; this.input.enabled = true; this.hud.hideTitle(); }
  restart() { this.player.place(this.spawnPoint()); this.waves.surges.length = 0; this.waves.ices.length = 0; this.powers.reset(); this.living.reset(); this.ruins.reset(); this.director.start(); }

  private applySettings() {
    saveSettings(this.settings);
    this.audio?.enable(this.settings.sound);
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
    this.camera?.resize(w, h);
  }

  private frame(now: number) {
    const raw = Math.max(0, (now - this.last) / 1000);
    this.last = now;
    if (this.fps.tick(raw)) {
      const i = this.renderer.info.render;
      this.hud.fps(`${this.fps.fps.toFixed(0)} fps  ${this.fps.worst.toFixed(0)} ms\n${i.calls} draws ${(i.triangles / 1000).toFixed(0)}k tris`);
      if (this.adaptive && this.playing && !this.paused) {
        if (this.resolution.reading(this.fps.fps)) this.resize();
        if (this.resolution.exhausted && !this.advised && this.settings.quality === 'high') {
          this.advised = true;
          this.hud.toast('Running slowly. The pause menu has a low quality mode.', 5);
        }
      }
    }
    try {
      if (!this.paused) this.update(Math.min(raw, 0.1));
      this.renderer.render(this.scene, this.camera.camera);
    } catch (e) { showError(errorText(e)); }
  }

  /** Advances the whole game. Public so that tests can step it without a display. */
  update(dt: number) {
    this.input.poll(dt);
    const w = this.camera.toWorld(this.input.move.x, this.input.move.y);
    this.player.setIntent(w.x, w.z, this.input.takeJump(), this.input.jumpHeld);
    for (let id = this.input.takePower(); id; id = this.input.takePower()) this.powers.cast(id, w);
    this.powers.update(dt);
    for (const id of POWER_IDS) this.hud.cooldown(id, this.powers.ready[id]);
    this.physics.update(dt);
    this.player.interpolate();
    const { position, facing, velocity, motion } = this.player, slope = this.waves.sample(position.x, position.z);
    this.creature.update(dt, { position, facing, velocity, motion, ground: Math.max(terrainHeight(position.x, position.z), slope.y, this.living.footing(position.x, position.z, slope.y) ?? -99), slopeX: slope.nx, slopeZ: slope.nz });
    this.camera.update(dt, this.player.position, this.player.velocity, this.input.takeLook(), this.input.lookIdle);
    this.floaters.update();
    this.ruins.update(dt);
    this.wake(dt);
    this.rogueWaves(dt);
    this.director.update(dt);
    this.audio?.update(dt, this);
    this.powers.draw(dt);
    this.living.rain = Math.max(0, (this.director.challenge.storm - 0.4) * 1.6);
    this.living.draw(dt, this.particles);
    this.fx.update(dt);
    this.particles.setViewport(this.renderer.domElement.height, this.camera.camera.fov);
    this.particles.update(dt);
    this.water.uniforms.uStander.value.set(position.x, position.z, Math.max(0, 1 - Math.max(0, position.y - slope.y - 1) / 4));
    this.water.update(dt, this.physics.displayTime, this.camera.camera.position);
    if (!this.playing) this.titleView(dt);
    this.rain.update(this.camera.camera.position);
    this.sky.update(dt, this.physics.displayTime, this.player.position, this.camera.camera.position);
  }

  private *looseBodies() { for (const a of this.floaters.all()) yield { position: a.position, priority: 0 }; }

  /** Every so often a giant wave crosses the open sea. */
  private rogueWaves(dt: number) {
    if (this.director.challenge.phase !== 'beacons' || (this.rogue -= dt) > 0) return;
    this.rogue = 34;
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
    if (e.landed > 3) { this.creature.land(e.landed); this.audio?.play('land'); }
    e.jumped = false; e.landed = 0; e.splashed = 0;
  }
}
const tmp = new Vector3(), tmp2 = new Vector3();
