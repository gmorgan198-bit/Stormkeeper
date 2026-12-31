import {
  ACESFilmicToneMapping, CapsuleGeometry, Mesh, MeshLambertMaterial, PCFShadowMap, PlaneGeometry, Scene, Vector3, WebGLRenderer,
} from 'three';
import { FollowCamera } from './core/camera';
import { errorText, showError } from './core/errors';
import { FpsMeter } from './core/fps';
import { Hud } from './core/hud';
import { Input } from './core/input';
import { PROFILES, loadSettings, saveSettings } from './core/settings';
import { Physics } from './physics';
import { Player } from './player';
import { SPAWN, terrainHeight } from './world/layout';
import { Sky } from './world/sky';
import { Terrain } from './world/terrain';
import { groundGrain, waterDetail } from './world/textures';

export class Game {
  settings = loadSettings();
  renderer: WebGLRenderer;
  scene = new Scene();
  hud: Hud;
  input: Input;
  physics!: Physics;
  player!: Player;
  camera!: FollowCamera;
  sky!: Sky;
  terrain!: Terrain;
  paused = false;
  playing = false;
  private fps = new FpsMeter();
  private last = 0;
  private avatar!: Mesh;

  constructor(canvas: HTMLCanvasElement, ui: HTMLElement) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.shadowMap.type = PCFShadowMap;
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); showError('The graphics context was lost. Reload to continue.'); });
    this.hud = new Hud(ui, [], this.settings, {
      power: () => {}, jump: (d) => this.input.pressJump(d), start: () => this.start(),
      pause: (open) => { this.paused = open; this.input.enabled = !open; this.input.reset(); },
      restart: () => this.restart(),
      settings: () => this.applySettings(),
    });
    this.input = new Input(canvas, this.hud.stick, this.hud.knob);
    window.addEventListener('resize', () => this.resize());
    document.addEventListener('visibilitychange', () => { if (document.hidden && this.playing) this.hud.openMenu(); });
  }

  get profile() { return PROFILES[this.settings.quality]; }

  async load() {
    this.physics = await Physics.create();
    const detail = waterDetail();
    this.sky = new Sky(this.scene, detail, this.profile.shadows);
    this.terrain = new Terrain(this.scene, this.physics, groundGrain());
    const flat = { y: 0, nx: 0, nz: 0, pushX: 0, pushZ: 0 };
    const sea = { sample: () => flat };
    const plane = new Mesh(new PlaneGeometry(1200, 1200).rotateX(-Math.PI / 2), new MeshLambertMaterial({ color: 0x1f7f9c }));
    this.scene.add(plane);
    this.player = new Player(this.physics, sea, this.spawnPoint());
    this.camera = new FollowCamera(this.physics, sea);
    this.avatar = new Mesh(new CapsuleGeometry(0.35, 1.1), new MeshLambertMaterial({ color: 0x2b4f9c }));
    this.avatar.castShadow = true;
    this.scene.add(this.avatar);
    this.applySettings();
    this.camera.snap(this.player.position, 0.5);
    this.hud.ready();
    this.last = performance.now();
    this.renderer.setAnimationLoop((t) => this.frame(t));
  }

  private spawnPoint() { return new Vector3(SPAWN.x, terrainHeight(SPAWN.x, SPAWN.z) + 1.2, SPAWN.z); }

  start() { this.playing = true; this.input.enabled = true; this.hud.hideTitle(); }
  restart() { this.player.place(this.spawnPoint()); }

  private applySettings() {
    saveSettings(this.settings);
    this.renderer.shadowMap.enabled = this.profile.shadows;
    this.sky.setShadows(this.profile.shadows);
    this.terrain.setGrass(this.profile.grass);
    this.resize();
  }

  private resize() {
    const w = innerWidth, h = innerHeight;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, this.profile.maxPixelRatio));
    this.renderer.setSize(w, h, false);
    this.camera?.resize(w, h);
  }

  private frame(now: number) {
    const raw = Math.max(0, (now - this.last) / 1000);
    this.last = now;
    if (this.fps.tick(raw)) {
      const i = this.renderer.info.render;
      this.hud.fps(`${this.fps.fps.toFixed(0)} fps  ${this.fps.worst.toFixed(0)} ms\n${i.calls} draws ${(i.triangles / 1000).toFixed(0)}k tris`);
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
    this.physics.update(dt);
    this.player.interpolate();
    this.avatar.position.copy(this.player.position);
    this.avatar.rotation.y = this.player.facing;
    this.camera.update(dt, this.player.position, this.player.velocity, this.input.takeLook(), this.input.lookIdle);
    this.sky.update(dt, this.physics.displayTime, this.player.position, this.camera.camera.position);
  }
}
