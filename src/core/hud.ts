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
    el('small', '', this.title, 'Left thumb moves. Right thumb looks. Hold jump to glide.');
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
  hideTitle() { this.title.hidden = true; this.root.classList.add('playing'); }

  fps(text: string) { this.fpsEl.textContent = text; }
  /** ready: 0 just used, 1 available. */
  cooldown(id: PowerId, ready: number) {
    const b = this.powerEls.get(id);
    if (!b) return;
    b.style.setProperty('--ready', ready.toFixed(2));
    b.classList.toggle('waiting', ready < 1);
  }
}
