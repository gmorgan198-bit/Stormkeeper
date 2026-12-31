import { Vector3, type PerspectiveCamera } from 'three';
import { clamp } from './math';
import type { PowerId } from './input';
import type { Settings } from './settings';

const el = (tag: string, cls: string, parent: HTMLElement, text = '') => {
  const n = document.createElement(tag);
  n.className = cls;
  if (text) n.textContent = text;
  parent.append(n);
  return n;
};

const ICONS: Record<PowerId, string> = {
  surge: '<path d="M3 15c3 0 3-2 6-2s3 2 6 2 3-2 6-2M3 20c3 0 3-2 6-2s3 2 6 2 3-2 6-2M4 10c1-5 6-7 10-5 3 1 3 5 0 5-2 0-2-2-1-2.6"/>',
  gale: '<path d="M3 9h11a3 3 0 1 0-3-3M3 13h15a3 3 0 1 1-3 3M3 17h7a2.5 2.5 0 1 1-2.5 2.5"/>',
  frost: '<path d="M12 2v20M3.5 7l17 10M20.5 7l-17 10M12 6l-2.5-2M12 6l2.5-2M12 18l-2.5 2M12 18l2.5 2"/>',
  bolt: '<path d="M13 2 5 13h6l-1 9 9-12h-7z"/>',
};
const LABEL: Record<PowerId, string> = { surge: 'Surge', gale: 'Gale', frost: 'Frost', bolt: 'Bolt' };

export interface HudHandlers {
  power(id: PowerId): void;
  jump(down: boolean): void;
  start(): void;
  pause(open: boolean): void;
  restart(): void;
  settings(s: Settings): void;
}

/** All overlay UI, built from DOM so that text stays sharp at any pixel ratio. */
export class Hud {
  root: HTMLElement;
  stick: HTMLElement;
  knob: HTMLElement;
  private fpsEl: HTMLElement;
  private title: HTMLElement;
  private menu: HTMLElement;
  private play: HTMLButtonElement;
  private powerEls = new Map<PowerId, HTMLElement>();
  private goalEl: HTMLElement;
  private toastEl: HTMLElement;
  private heartEl: HTMLElement;
  private endEl: HTMLElement;
  private beaconEls = new Map<string, HTMLElement>();
  private markers = new Map<string, { el: HTMLElement; text: HTMLElement; icon: string }>();
  private toastTimer = 0;
  private clearTop = 150;
  private markerLayer: HTMLElement;
  camera: PerspectiveCamera | null = null;

  constructor(root: HTMLElement, powers: PowerId[], private settings: Settings, private on: HudHandlers) {
    this.root = root;
    this.stick = el('div', 'stick', root);
    this.knob = el('div', 'knob', this.stick);
    const hint = el('div', 'stick-hint', root);
    el('span', '', hint);

    const pad = el('div', 'pad', root);
    for (const id of powers) {
      const b = el('button', `power ${id}`, pad);
      b.setAttribute('aria-label', LABEL[id]);
      b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[id]}</svg><i></i><b>${LABEL[id]}</b>`;
      b.addEventListener('pointerdown', (e) => { e.preventDefault(); on.power(id); });
      this.powerEls.set(id, b);
    }
    const jump = el('button', 'jump', pad, 'Jump');
    jump.addEventListener('pointerdown', (e) => { e.preventDefault(); jump.setPointerCapture?.(e.pointerId); on.jump(true); jump.classList.add('down'); });
    for (const t of ['pointerup', 'pointercancel']) jump.addEventListener(t, () => { on.jump(false); jump.classList.remove('down'); });

    this.fpsEl = el('div', 'fps', root);
    const gear = el('button', 'gear', root, 'II');
    gear.setAttribute('aria-label', 'Pause and settings');
    gear.addEventListener('click', () => this.openMenu());

    const status = el('div', 'status', root);
    const bar = el('div', 'heart', status);
    bar.setAttribute('aria-label', 'Heartstone');
    this.heartEl = el('i', '', bar);
    el('span', '', bar, 'Heartstone');
    const row = el('div', 'beacons', status);
    for (const id of ['storm', 'tide', 'wind']) this.beaconEls.set(id, el('i', id, row));
    this.goalEl = el('div', 'goal', status);
    this.toastEl = el('div', 'toast', status);
    this.toastEl.setAttribute('role', 'status');
    this.markerLayer = el('div', 'markers', root);
    this.endEl = el('div', 'sheet end', root);
    this.endEl.hidden = true;

    this.menu = el('div', 'sheet', root);
    this.menu.hidden = true;
    const box = el('div', 'box', this.menu);
    el('h2', '', box, 'Paused');
    this.toggle(box, 'Low quality', () => settings.quality === 'low', (v) => { settings.quality = v ? 'low' : 'high'; });
    this.toggle(box, 'Sound', () => settings.sound, (v) => { settings.sound = v; });
    this.toggle(box, 'Show FPS', () => settings.showFps, (v) => { settings.showFps = v; });
    this.button(box, 'Resume', 'primary', () => this.closeMenu());
    this.button(box, 'Restart', '', () => { this.closeMenu(); on.restart(); });
    this.button(box, 'Full screen', '', () => {
      if (document.fullscreenElement) void document.exitFullscreen();
      else document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => {});
    });

    this.title = el('div', 'title', root);
    el('h1', '', this.title, 'Stormkeeper');
    el('p', '', this.title, 'Water, wind, ice and lightning answer to you.');
    this.play = this.button(this.title, 'Loading', 'primary', () => on.start()) as HTMLButtonElement;
    this.play.disabled = true;
    el('small', '', this.title, 'Left thumb moves. Right thumb looks. Hold jump to glide. Powers mix with each other.');
    this.applySettings();
  }

  private button(parent: HTMLElement, text: string, cls: string, tap: () => void) {
    const b = el('button', `btn ${cls}`, parent, text);
    b.addEventListener('click', tap);
    return b;
  }
  private toggle(parent: HTMLElement, text: string, get: () => boolean, set: (v: boolean) => void) {
    const label = el('label', 'toggle', parent, text);
    const input = el('input', '', label) as HTMLInputElement;
    input.type = 'checkbox'; input.checked = get();
    input.addEventListener('change', () => { set(input.checked); this.applySettings(); this.on.settings(this.settings); });
  }
  private applySettings() { this.fpsEl.hidden = !this.settings.showFps; }

  openMenu() { if (!this.title.hidden) return; this.menu.hidden = false; this.on.pause(true); }
  closeMenu() { this.menu.hidden = true; this.on.pause(false); }

  loading(text: string) { this.play.textContent = text; }
  ready() { this.play.textContent = 'Play'; this.play.disabled = false; }
  hideTitle() { this.title.hidden = true; this.root.classList.add('playing'); this.measure(); }

  fps(text: string) { this.fpsEl.textContent = text; }
  /** ready: 0 just used, 1 available. */
  cooldown(id: PowerId, ready: number) {
    const b = this.powerEls.get(id);
    if (!b) return;
    b.style.setProperty('--ready', ready.toFixed(2));
    b.classList.toggle('waiting', ready < 1);
  }

  /** Markers stay below whatever the top bar is showing. */
  private measure() { const r = this.goalEl.parentElement!.getBoundingClientRect(); this.clearTop = r.bottom + 46; }
  goal(text: string) { if (this.goalEl.textContent === text) return; this.goalEl.textContent = text; this.measure(); }
  toast(text: string, seconds: number) {
    this.toastEl.textContent = text;
    this.toastEl.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => { this.toastEl.classList.remove('show'); this.measure(); }, seconds * 1000);
    this.measure();
  }
  heart(value: number, alarm: boolean) {
    this.heartEl.style.transform = `scaleX(${(value / 100).toFixed(3)})`;
    this.heartEl.parentElement!.classList.toggle('alarm', alarm);
  }
  beacon(id: string, charge: number, lit: boolean) {
    const e = this.beaconEls.get(id)!;
    e.style.setProperty('--charge', charge.toFixed(2));
    e.classList.toggle('lit', lit);
  }

  /** Points at a place in the world; clings to the screen edge while the place is out of view. */
  marker(id: string, at: Vector3 | null, from: Vector3, icon?: PowerId) {
    let m = this.markers.get(id);
    if (!m) {
      const e = el('div', `marker ${icon ?? id}`, this.markerLayer), pic = el('div', 'pin', e);
      pic.innerHTML = icon ? `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[icon]}</svg>` : '!';
      m = { el: e, text: el('span', '', e), icon: icon ?? id };
      this.markers.set(id, m);
    }
    m.el.hidden = !at || !this.camera;
    if (!at || !this.camera) return;
    const far = at.distanceTo(from);
    view.copy(at).applyMatrix4(this.camera.matrixWorldInverse);
    const behind = view.z > -0.1;
    if (behind) view.z = -0.1;
    view.applyMatrix4(this.camera.projectionMatrix);
    let x = view.x, y = view.y;
    if (behind) { x = Math.sign(x || 1) * 2; y = 0; }
    const w = innerWidth, h = innerHeight;
    // Kept clear of the thumb controls and the top bar.
    const px = clamp((x * 0.5 + 0.5) * w, 44, w - 112), py = clamp((0.5 - y * 0.5) * h, this.clearTop, Math.max(this.clearTop, h * 0.46));
    m.el.style.transform = `translate(${px.toFixed(1)}px, ${py.toFixed(1)}px)`;
    const label = `${far.toFixed(0)} m`;
    if (m.text.textContent !== label) m.text.textContent = label;
    m.el.style.opacity = far < 9 ? '0.35' : '1';
  }

  result(r: { title: string; lines: string[]; button: string } | null) {
    this.endEl.hidden = !r;
    if (!r) return;
    this.endEl.replaceChildren();
    const box = el('div', 'box', this.endEl);
    el('h2', '', box, r.title);
    for (const l of r.lines) el('p', '', box, l);
    this.button(box, r.button, 'primary', () => this.on.restart());
  }
}
const view = new Vector3();
