import getStroke from 'perfect-freehand';
import { Vector3, type PerspectiveCamera } from 'three';
import type { Boon } from '../game/boons';
import type { Foe } from '../game/foes';
import type { Slot } from '../game/saves';
import { canSplit, offers, title, type Matter } from '../powers/matter';
import { MOVES } from '../powers/powers';
import type { Input, PowerId } from './input';
import { POWER_IDS } from './input';
import { MAP_PLACES, drawMap, mapSpot } from './map';
import { clamp } from './math';
import type { Settings } from './settings';
import type { Dot } from './swipe';
import { buzz } from './touch';

const el = (tag: string, cls: string, parent: HTMLElement, text = '') => {
  const n = document.createElement(tag);
  n.className = cls;
  if (text) n.textContent = text;
  parent.append(n);
  return n;
};

const ICONS: Record<PowerId | 'burst' | 'split' | 'join' | 'throw' | 'back' | 'shape' | 'jump' | 'dodge' | 'lock' | 'menu' | 'map' | 'body', string> = {
  surge: '<path d="M12 3c3.6 4.6 6 7.6 6 11a6 6 0 0 1-12 0c0-3.4 2.4-6.4 6-11z"/><path d="M9 14.5a3 3 0 0 0 3 3"/>',
  gale: '<path d="M3 9h11a3 3 0 1 0-3-3M3 13h15a3 3 0 1 1-3 3M3 17h7a2.5 2.5 0 1 1-2.5 2.5"/>',
  frost: '<path d="M12 2v20M3.5 7l17 10M20.5 7l-17 10M12 6l-2.5-2M12 6l2.5-2M12 18l-2.5 2M12 18l2.5 2"/>',
  bolt: '<path d="M13 2 5 13h6l-1 9 9-12h-7z"/>',
  ember: '<path d="M12 2.5c1 3.6 5.8 5.6 5.8 11.2a5.8 5.8 0 0 1-11.6 0c0-2.6 1.4-4 2.2-5.8.9 1 1.4 1.8 1.7 2.9 1.6-2 2.3-4.8 1.9-8.3z"/><path d="M12 19.5c-1.7 0-2.7-1.2-2.7-2.7 0-1.5 1.5-2.3 2.7-4 1.2 1.7 2.7 2.5 2.7 4 0 1.5-1 2.7-2.7 2.7z"/>',
  star: '<circle cx="12" cy="12" r="4.2"/><path d="M15.9 9.6c3.6-.8 6-.7 6.3.3.5 1.6-4 4.3-9.8 6-5.9 1.7-11 1.9-11.5.3-.3-1 1.4-2.5 4.4-4M19 3v3M17.5 4.5h3"/>',
  stone: '<path d="M4 15.5 7 8l5-3.5 6 3 2.5 6L17 19H7z"/><path d="M7 8l5 3.5 6-4M12 11.5 10.5 19"/>',
  shape: '<path d="M7 12.5V6.6a1.4 1.4 0 0 1 2.8 0V11M9.8 10.5V4.4a1.4 1.4 0 0 1 2.8 0v6M12.6 10.5V5.2a1.4 1.4 0 0 1 2.8 0V11.5M15.4 11V8a1.4 1.4 0 0 1 2.8 0v6.2c0 4-2.2 6.8-5.8 6.8-2.8 0-4.300-1.2-5.5-3.4L4.300 13.4a1.35 1.35 0 0 1 2.300-1.4L7 12.5"/>',
  dodge: '<path d="M13 5l7 7-7 7M6.5 8l4 4-4 4M2 10.5l1.5 1.5L2 13.5"/>',
  burst: '<path d="M12 2v5M12 17v5M2 12h5M17 12h5M5 5l3.4 3.4M15.6 15.6 19 19M19 5l-3.4 3.4M8.4 15.6 5 19"/><circle cx="12" cy="12" r="2"/>',
  jump: '<path d="M5 13l7-7 7 7M5 20l7-7 7 7"/>',
  lock: '<path d="M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4"/><circle cx="12" cy="12" r="2.5"/>',
  split: '<path d="M12 2.5 9 9l-6.500 1 4.500 4-1 7 6-3.500M14 3.500l1.500 5 6 1.500-4.500 4.500 1 6-4.500-2.500M12 9v6"/>',
  join: '<path d="M4 4l5.500 5.500M9.500 5v4.500H5M20 20l-5.500-5.500M14.500 19v-4.500H19M20 4l-5.500 5.500M14.500 5v4.500H19M4 20l5.500-5.500M9.500 19v-4.500H5"/>',
  throw: '<path d="M4 19c1.500-8 6-12 14.500-12.500M14 2.500l5 4-4 5"/><circle cx="4.500" cy="19.500" r="2"/>',
  back: '<path d="M9 5 4 10l5 5M4.500 10H14a5.500 5.500 0 0 1 0 11h-3"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  body: '<path d="M12 2.5l2.4 6.6 7 .3-5.5 4.300 1.9 6.8L12 16.6l-5.8 3.9 1.9-6.8L2.6 9.4l7-.3z"/>',
  map: '<path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14M15 6v14"/>',
};
const svg = (id: keyof typeof ICONS) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[id]}</svg>`;
/** Where each element sits on the wheel, as the way a finger slides to reach it. */
const PETALS: Record<PowerId, [number, number]> = { surge: [0, -1], bolt: [0.78, -0.62], ember: [0.97, 0.22], stone: [0.43, 0.9], frost: [-0.43, 0.9], star: [-0.97, 0.22], gale: [-0.78, -0.62] };

/** What the menu needs to know when it opens. */
export interface MapView { places: Set<string>; cleared: Set<string>; x: number; z: number; facing: number; goal: { x: number; z: number } | null; canTravel: boolean; stats: [string, string][]; offer: Boon[]; held: Boon[]; owed: number; rest: string | null; shards: { x: number; z: number }[] }
export interface HudHandlers {
  start(): void;
  pause(open: boolean): void;
  startOver(): void;
  saves(): { slot: Slot; line: string; when: string }[];
  save(slot: Slot): boolean;
  load(slot: Slot): boolean;
  forget(slot: Slot): void;
  settings(s: Settings): void;
  view(): MapView;
  travel(id: string): boolean;
  take(id: string): boolean;
  rest(): boolean;
}

/** All overlay UI, built from DOM so that text stays sharp at any pixel ratio. */
export class Hud {
  stick: HTMLElement;
  knob: HTMLElement;
  /** The wheel is open; the world slows down for it. */
  choosing = false;
  camera: PerspectiveCamera | null = null;
  input!: Input;
  private e: Record<string, HTMLElement> = {};
  private play: HTMLButtonElement;
  private mapBox!: HTMLElement;
  private petals = new Map<PowerId, HTMLElement>();
  private pips: HTMLElement[] = [];
  private taught = new Set<PowerId>();
  private current: PowerId | null = null;
  private previous: PowerId | null = null;
  private queue: [string, number][] = [];
  private busy = 0;
  private bannerTimer = 0;
  private was: Record<string, string | number | boolean> = {};

  constructor(readonly root: HTMLElement, private settings: Settings, private on: HudHandlers) {
    const e = this.e;
    this.stick = el('div', 'stick', root);
    this.knob = el('div', 'knob', this.stick);
    el('span', '', el('div', 'stick-hint', root));
    e.veil = el('div', 'veil', root);

    // Top left: how you are
    const vitals = el('div', 'vitals', root);
    e.hearts = el('div', 'hearts', vitals); e.hearts.setAttribute('role', 'img');
    const purse = el('div', 'purse', vitals);
    purse.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2l6 10-6 10-6-10z"/></svg>';
    e.shards = el('b', '', purse, '0'); e.level = el('span', '', purse, 'Power 1'); e.bar = el('i', '', purse);
    e.fps = el('div', 'fps', vitals);

    // Top middle: where you are going, or who you are fighting
    const top = el('div', 'top', root);
    const goal = el('button', 'goal', top); e.goal = goal;
    goal.innerHTML = '<svg viewBox="0 0 24 24" class="needle" aria-hidden="true"><path d="M12 3l6 17-6-4-6 4z"/></svg>';
    e.needle = goal.firstElementChild as HTMLElement; e.goalText = el('span', '', goal); e.goalFar = el('em', '', goal);
    goal.addEventListener('click', () => this.openMenu('map'));
    const gift = el('button', 'gift', top); e.gift = gift; gift.innerHTML = `${svg('body')}<span>Choose a boon</span>`; gift.hidden = true;
    gift.addEventListener('click', () => this.openMenu('boons'));
    e.boss = el('div', 'boss', top); e.bossName = el('b', '', e.boss); e.bossBar = el('i', '', el('div', 'track', e.boss)); e.bossGhost = el('u', '', e.bossBar.parentElement!); e.boss.hidden = true;
    e.toast = el('div', 'toast', top); e.toast.setAttribute('role', 'status');
    e.flash = el('div', 'flash', root);
    e.banner = el('div', 'banner', root); e.bannerName = el('b', '', e.banner); e.bannerNote = el('span', '', e.banner);

    const gear = el('button', 'gear', root); gear.innerHTML = svg('menu'); gear.setAttribute('aria-label', 'Menu');
    gear.addEventListener('click', () => this.openMenu('map'));

    e.pin = el('div', 'pin', root); e.pin.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l8 9-8 9-8-9z"/></svg>';
    e.tag = el('div', 'tag', root); e.tagName = el('b', '', e.tag); e.tagBar = el('i', '', el('div', 'track', e.tag)); e.aim = el('div', 'aim', root); e.aim.innerHTML = svg('lock');
    e.pin.hidden = e.tag.hidden = e.aim.hidden = true;

    this.controls(root);
    this.menu(root);

    const title = (e.title = el('div', 'title', root));
    el('h1', '', title, 'Stormkeeper');
    el('p', '', title, 'Seven elements. Four islands. Something stirring on each of them.');
    this.play = this.button(title, 'Loading', 'primary', () => on.start()); this.play.disabled = true;
    e.playNote = el('p', 'since', title); e.playNote.hidden = true;
    const more = (e.more = el('div', 'more', title)); more.hidden = true;
    this.twice(this.button(more, 'New journey', 'quiet', () => {}), 'Begin again?', () => on.startOver());
    this.button(more, 'Load', 'quiet', () => { title.classList.add('loading'); this.journeys(e.shelf!, true); });
    e.shelf = el('div', 'shelf', title);
    this.applySettings();
  }

  private controls(root: HTMLElement) {
    const e = this.e, pad = (e.pad = el('div', 'pad', root)), make = (id: string, label: string, icon: keyof typeof ICONS) => { const b = (e[id] = el('button', id, pad)); b.innerHTML = svg(icon) + (id === 'burst' || id === 'dodge' || id === 'shape' ? '<i></i>' : ''); b.setAttribute('aria-label', label); return b; };
    /** Press and release, with any drag in between turning the view. */
    const press = (b: HTMLElement, go: (down: boolean) => void) => {
      let id = -1, x = 0, y = 0;
      b.addEventListener('pointerdown', (ev) => { ev.preventDefault(); if (id >= 0) return; id = ev.pointerId; x = ev.clientX; y = ev.clientY; try { b.setPointerCapture(id); } catch { /* synthetic pointer */ } b.classList.add('down'); buzz(8); go(true); });
      b.addEventListener('pointermove', (ev) => { if (ev.pointerId !== id) return; this.input.drag(ev.clientX - x, ev.clientY - y); x = ev.clientX; y = ev.clientY; });
      const up = (ev: PointerEvent) => { if (ev.pointerId !== id) return; id = -1; b.classList.remove('down'); go(false); };
      for (const t of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) b.addEventListener(t, up);
    };
    press(make('cast', 'Hold to pour the element', 'surge'), (d) => this.input.pressCast(d));
    press(make('burst', 'Tap for a burst, hold for a great power', 'burst'), (d) => this.input.pressBurst(d));
    press(make('shape', 'Hold to take hold of the world', 'shape'), (d) => this.input.pressShape(d));
    press(make('jump', 'Jump. Hold to glide', 'jump'), (d) => this.input.pressJump(d));
    press(make('dodge', 'Dodge', 'dodge'), (d) => { if (d) this.input.pressDodge(); });
    make('lock', 'Lock on', 'lock').addEventListener('pointerdown', (ev) => { ev.preventDefault(); this.input.pressLock(); });

    // What is in hand: its name, the changes worth making, and a mark round it on the glass.
    e.orbit = el('div', 'orbit', root); e.orbit.hidden = true; e.orbitText = el('span', '', e.orbit);
    e.stroke = el('div', 'stroke', root); e.stroke.innerHTML = '<svg><path/></svg>'; e.strokePath = e.stroke.querySelector('path') as unknown as HTMLElement;
    const forge = (e.forge = el('div', 'forge', root)); forge.hidden = true; e.forgeName = el('b', 'name', forge); e.forgeName.setAttribute('role', 'status'); e.chips = el('div', 'chips', forge);

    // The wheel: press, slide and let go, or tap it open and tap a petal.
    const pick = make('pick', 'Choose an element', 'surge'), wheel = (e.wheel = el('div', 'wheel', pad));
    for (const id of POWER_IDS) {
      const [x, y] = PETALS[id], p = el('button', `petal ${id}`, wheel);
      p.innerHTML = `${svg(id)}<b>${MOVES[id].name}</b>`; p.style.setProperty('--x', `${x}`); p.style.setProperty('--y', `${y}`);
      p.addEventListener('pointerdown', (ev) => { ev.preventDefault(); ev.stopPropagation(); this.input.choose(id); this.open(false); });
      this.petals.set(id, p);
    }
    let from: { id: number; x: number; y: number; over: PowerId | null; had: boolean; at: number } | null = null;
    const over = (dx: number, dy: number) => (Math.hypot(dx, dy) < 24 ? null : POWER_IDS.reduce((a, b) => (PETALS[b][0] * dx + PETALS[b][1] * dy > PETALS[a][0] * dx + PETALS[a][1] * dy ? b : a)));
    pick.addEventListener('pointerdown', (ev) => { ev.preventDefault(); if (from) return; from = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, over: null, had: this.choosing, at: performance.now() }; try { pick.setPointerCapture(ev.pointerId); } catch { /* synthetic pointer */ } this.open(true); });
    pick.addEventListener('pointermove', (ev) => { if (ev.pointerId !== from?.id) return; const now = over(ev.clientX - from.x, ev.clientY - from.y); if (now && now !== from.over) buzz(6); from.over = now; for (const [id, p] of this.petals) p.classList.toggle('over', id === from.over); });
    const done = (ev: PointerEvent) => { if (ev.pointerId !== from?.id) return; const f = from; from = null; if (f.over) { this.input.choose(f.over); this.open(false); } else if (f.had) this.open(false);
      // A quick tap swaps back to the element used before. Holding leaves the wheel open.
      else if (ev.type === 'pointerup' && this.previous && performance.now() - f.at < 220) { this.input.choose(this.previous); this.open(false); }
    };
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) pick.addEventListener(t, done);
    document.addEventListener('pointerdown', (ev) => { if (this.choosing && !pad.contains(ev.target as Node)) this.open(false); });
  }
  private open(on: boolean) { this.choosing = on; this.e.wheel!.classList.toggle('open', on); for (const p of this.petals.values()) p.classList.remove('over'); }

  private menu(root: HTMLElement) {
    const e = this.e, { settings, on } = this, sheet = (e.menu = el('div', 'sheet', root)), box = el('div', 'box', sheet);
    sheet.hidden = true;
    const head = el('div', 'head', box), tabs = el('div', 'tabs', head), pages: Record<string, HTMLElement> = {};
    for (const [id, text] of [['map', 'Map'], ['moves', 'Powers'], ['boons', 'Boons'], ['journeys', 'Saves'], ['options', 'Settings']] as const) {
      const t = (e[`tab-${id}`] = el('button', 'tab', tabs, text)); pages[id] = e[`page-${id}`] = el('div', `page ${id}`, box);
      t.addEventListener('click', () => this.turn(id));
    }
    this.button(head, 'Resume', 'primary', () => this.closeMenu());

    this.mapBox = el('div', 'chart', pages.map!);
    const side = el('div', 'side', pages.map!);
    e.stats = el('dl', 'stats', side); e.mapNote = el('p', 'note', side);
    e.rest = this.button(side, '', '', () => { if (on.rest()) this.closeMenu(); });

    for (const id of POWER_IDS) {
      const m = MOVES[id], card = el('section', `move ${id}`, pages.moves!);
      el('h3', '', card, m.name).insertAdjacentHTML('afterbegin', svg(id));
      const list = el('dl', '', card);
      el('p', '', card, m.how);
      for (const [k, v] of [['Hold', m.hold], ['Burst', m.tap], ['Hold burst', m.big], ['Jump in the air', m.jump], ['Open hand', m.shape]] as const) { el('dt', '', list, k); el('dd', '', list, v); }
    }
    const craft = el('section', 'move craft', pages.moves!); el('h3', '', craft, 'In the hand').insertAdjacentHTML('afterbegin', svg('throw'));
    const ways = el('dl', '', craft);
    for (const [k, v] of [['Tap the hand', 'Take up the element you hold'], ['Flick it', 'Throw. Faster goes further, and a bent flick bends'], ['Draw circles on it', 'Wind it up for a harder throw'], ['Keep a finger on it', 'It grows. Two fingers size it'], ['Tap an element', 'Work it in: burn it, freeze it, charge it'], ['Shatter', 'Break it into forty'], ['Tap a foe', 'Aim at them'], ['While it flies', 'Look to steer. Flick up to hurry it, down to call it back, tap to burst it']] as const) { el('dt', '', ways, k); el('dd', '', ways, v); }
    el('p', 'note', pages.moves!, 'Dodge just as a blow lands and time slows for you. Hurt a guardian enough and it staggers. Soak a foe and lightning bites deeper. Freeze it solid and a burst will shatter it. Wind sends orbs back. Whirlwinds carry water, frost and fire.');

    this.toggle(pages.options!, 'Low quality', () => settings.quality === 'low', (v) => { settings.quality = v ? 'low' : 'high'; });
    this.toggle(pages.options!, 'Glow', () => settings.glow, (v) => { settings.glow = v; });
    this.toggle(pages.options!, 'Sound', () => settings.sound, (v) => { settings.sound = v; });
    this.toggle(pages.options!, 'Vibration', () => settings.haptics, (v) => { settings.haptics = v; });
    this.slider(pages.options!, 'Button size', [0.8, 1.25], () => settings.size, (v) => { settings.size = v; });
    this.slider(pages.options!, 'Look speed', [0.5, 2], () => settings.look, (v) => { settings.look = v; });
    this.slider(pages.options!, 'Stick sensitivity', [0.6, 1.6], () => settings.stick, (v) => { settings.stick = v; });
    this.slider(pages.options!, 'Camera distance', [0.7, 1.5], () => settings.distance, (v) => { settings.distance = v; });
    this.toggle(pages.options!, 'Camera follows you', () => settings.follow, (v) => { settings.follow = v; });
    this.toggle(pages.options!, 'Invert up and down', () => settings.invert, (v) => { settings.invert = v; });
    this.toggle(pages.options!, 'Show FPS', () => settings.showFps, (v) => { settings.showFps = v; });
    this.button(pages.options!, 'Full screen', '', () => {
      if (document.fullscreenElement) void document.exitFullscreen();
      else document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => {});
    });
  }
  private turn(id: string) { if (id === 'journeys') this.journeys(this.e['page-journeys']!, false); for (const t of ['map', 'moves', 'boons', 'journeys', 'options']) { this.e[`tab-${t}`]!.classList.toggle('on', t === id); this.e[`page-${t}`]!.hidden = t !== id; } }

  /** A button that asks once more before it does something that matters. */
  private twice(b: HTMLButtonElement, ask: string, go: () => void) {
    const text = b.textContent!; let timer = 0;
    const calm = () => { b.classList.remove('sure'); b.textContent = text; };
    b.addEventListener('click', () => { clearTimeout(timer); if (b.classList.contains('sure')) { calm(); go(); return; } b.classList.add('sure'); b.textContent = ask; timer = window.setTimeout(calm, 4000); });
    return b;
  }
  /** Every kept journey, with what can be done to it. */
  private journeys(page: HTMLElement, atTitle: boolean) {
    const { on } = this, again = () => this.journeys(page, atTitle), names: Record<Slot, string> = { auto: 'This journey', one: 'Slot 1', two: 'Slot 2', three: 'Slot 3', before: 'The one before' };
    page.replaceChildren();
    if (!atTitle) el('p', 'note', page, 'Your journey is written down as you play, on this phone only. Keep a copy in a slot to come back to this moment.');
    for (const { slot, line, when } of on.saves()) {
      const own = slot === 'one' || slot === 'two' || slot === 'three';
      if (!line && (!own || atTitle)) continue;
      const row = el('div', `save${line ? '' : ' empty'}`, page), words = el('p', '', row), keys = el('div', 'keys', row);
      el('b', '', words, names[slot]); el('span', '', words, line || 'Empty'); if (when) el('em', '', words, when);
      const save = () => { if (on.save(slot)) { buzz(15); again(); } else el('p', 'note', page, 'There is nothing to keep yet, or this browser will not store it.'); };
      if (own && !atTitle) { const b = this.button(keys, line ? 'Replace' : 'Save here', line ? '' : 'primary', line ? () => {} : save); if (line) this.twice(b, 'Sure?', save); }
      if (line && (slot !== 'auto' || atTitle)) this.button(keys, 'Load', own || atTitle ? 'primary' : '', () => { if (on.load(slot) && !atTitle) this.closeMenu(); });
      if (line && own && !atTitle) this.twice(this.button(keys, 'Delete', 'quiet', () => {}), 'Sure?', () => { on.forget(slot); again(); });
    }
    if (atTitle) this.button(page, 'Back', 'quiet', () => this.e.title!.classList.remove('loading'));
    else {
      const end = el('div', 'save end', page), words = el('p', '', end); el('b', '', words, 'Restart from the beginning'); el('span', '', words, 'Everything found is put back. This journey stays here as “The one before”.');
      this.twice(this.button(el('div', 'keys', end), 'Restart', 'quiet', () => {}), 'Begin again?', () => { this.closeMenu(); on.startOver(); });
    }
  }

  /** What is held or in the air, and where it is on the glass. path: the finger on it. */
  forge(m: Matter | null, state: 'none' | 'held' | 'flying' | 'back', spin: number, zone: { x: number; y: number; r: number } | null, path: readonly Dot[] | null) {
    const e = this.e, held = state === 'held' || state === 'back', up = !!m && state !== 'none';
    this.when('forge', up ? `${state} ${JSON.stringify({ ...m, size: Math.round(m!.size * 4) })}` : '', () => {
      e.forge!.hidden = !up; this.root.classList.toggle('holding', held); this.root.classList.toggle('aloft', state === 'flying');
      e.shape!.querySelector('svg')!.outerHTML = svg(held ? 'throw' : state === 'flying' ? 'throw' : 'shape'); e.shape!.setAttribute('aria-label', held ? 'Throw. Hold to make it bigger' : 'Tap to take it up. Hold to take hold of the world');
      if (!m || !up) return;
      e.forgeName!.textContent = title(m); e.chips!.replaceChildren();
      const chip = (icon: keyof typeof ICONS, cls: string, word: string, go: () => void) => { const b = el('button', `chip ${cls}`, e.chips!); b.innerHTML = `${svg(icon)}<span>${word}</span>`; b.addEventListener('pointerdown', (ev) => { ev.preventDefault(); ev.stopPropagation(); buzz(8); go(); }); };
      if (held) { if (canSplit(m)) chip(m.split ? 'join' : 'split', 'split', m.split ? 'Gather' : 'Shatter', () => this.input.pressCut()); for (const id of offers(m)) chip(id, id, verb(m, id), () => this.input.choose(id)); }
      else { if (!m.split) chip('split', 'split', m.base === 'void' ? 'Open' : 'Burst', () => this.input.pressCut()); chip('back', 'back', 'Call back', () => this.input.pressBack()); }
    });
    const o = e.orbit!; o.hidden = !zone;
    if (zone) {
      o.style.transform = `translate(${Math.round(zone.x)}px, ${Math.round(zone.y)}px)`;
      this.when('orbit', `${Math.round(zone.r)} ${spin.toFixed(2)} ${!!path}`, () => { o.style.setProperty('--r', `${Math.round(zone.r * 0.86)}px`); o.style.setProperty('--spin', spin.toFixed(2)); o.classList.toggle('gripped', !!path); });
      if (path) this.flicks = Math.min(this.flicks, 1);
      this.when('flicks', this.flicks > 0 ? (spin > 0.95 ? 2 : 1) : 0, () => { e.orbitText!.textContent = this.flicks > 0 ? 'Flick it to throw' : ''; });
    }
    if (state === 'flying' && this.was.was !== state) this.flicks--;
    this.was.was = state;
    // The line a finger leaves, thick where it was slow and thin where it was quick.
    const drawn = path ? path.slice(-26) : [];
    if (drawn.length > 2) { this.fading = 1; e.strokePath!.setAttribute('d', outline(getStroke(drawn.map((d) => [d.x, d.y]), { size: 20, thinning: 0.55, smoothing: 0.6, streamline: 0.35, start: { taper: 90 } }))); e.stroke!.style.opacity = '0.75'; }
    else if (this.fading > 0) { this.fading = Math.max(0, this.fading - 0.07); e.stroke!.style.opacity = `${0.75 * this.fading}`; if (!this.fading) e.strokePath!.setAttribute('d', ''); }
  }
  private fading = 0;
  /** Throws left before the hint goes away. */
  private flicks = 2;

  /** What you may choose now, and what you already carry. */
  private gifts(v: MapView) {
    const page = this.e['page-boons']!; page.replaceChildren();
    if (v.offer.length) {
      el('p', 'note', page, v.owed > 1 ? `Choose one. You have ${v.owed} choices to make.` : 'Choose one. The others may come round again.');
      const row = el('div', 'offers', page);
      for (const b of v.offer) { const c = el('button', `card ${b.kind}`, row); c.innerHTML = svg(b.kind); el('b', '', c, b.name); el('span', '', c, b.text); c.addEventListener('click', () => { if (!this.on.take(b.id)) return; buzz(20); const next = this.on.view(); if (next.owed) this.gifts(next); else this.closeMenu(); }); }
    } else el('p', 'note', page, 'Each time you grow in power, and for each guardian you beat, you may choose a boon.');
    if (v.held.length) { const list = el('div', 'held', page); for (const b of v.held) { const c = el('div', `boon ${b.kind}`, list); c.innerHTML = svg(b.kind); const t = el('p', '', c); el('b', '', t, b.name); t.append(` ${b.text}`); } }
  }
  /** There is a choice waiting. */
  boons(on: boolean) { this.when('gift', on, () => { this.e.gift!.hidden = !on; }); }

  private chart() {
    const v = this.on.view(), box = this.mapBox, e = this.e;
    this.gifts(v); e.rest!.hidden = !v.rest; e.rest!.textContent = v.rest ?? '';
    if (!box.firstChild) box.append(drawMap());
    for (const n of [...box.children].slice(1)) n.remove();
    const put = (cls: string, at: { left: number; top: number }, tag = 'i', text = '') => { const n = el(tag, cls, box, text); n.style.left = `${at.left}%`; n.style.top = `${at.top}%`; return n; };
    for (const s of v.shards) put('glint', mapSpot(s.x, s.z));
    for (const p of MAP_PLACES) {
      const known = v.places.has(p.id);
      if (!known) { put('spot unknown', p, 'i', '?'); continue; }
      const b = put(`spot${v.cleared.has(p.id) ? '' : ' danger'}${['sky', 'pines', 'court', 'kiln'].includes(p.id) ? ' above' : ''}`, p, 'button'); el('span', '', b, p.name); b.setAttribute('aria-label', `Travel to ${p.name}`);
      b.addEventListener('click', () => { if (this.on.travel(p.id)) this.closeMenu(); else e.mapNote!.textContent = 'You cannot travel in the middle of a fight.'; });
    }
    if (v.goal) put('mark', mapSpot(v.goal.x, v.goal.z));
    put('you', mapSpot(v.x, v.z)).style.rotate = `${Math.PI - v.facing}rad`;
    e.stats!.replaceChildren();
    for (const [k, t] of v.stats) { el('dt', '', e.stats!, k); el('dd', '', e.stats!, t); }
    e.mapNote!.textContent = !v.places.size ? 'Places you find will appear here.' : v.canTravel ? 'Tap a place you have found to travel there.' : 'You cannot travel in the middle of a fight.';
  }

  private button(parent: HTMLElement, text: string, cls: string, tap: () => void) {
    const b = el('button', `btn ${cls}`, parent, text) as HTMLButtonElement;
    b.addEventListener('click', tap);
    return b;
  }
  /** Shows settings that changed outside the menu: a pinch moves one, a slow phone another. */
  refresh() { for (const f of this.shown) f(); }
  private shown: (() => void)[] = [];
  private toggle(parent: HTMLElement, text: string, get: () => boolean, set: (v: boolean) => void) {
    const label = el('label', 'toggle', parent, text);
    const input = el('input', '', label) as HTMLInputElement;
    input.type = 'checkbox'; input.checked = get(); this.shown.push(() => { input.checked = get(); });
    input.addEventListener('change', () => { set(input.checked); this.applySettings(); this.on.settings(this.settings); });
  }
  private slider(parent: HTMLElement, text: string, [lo, hi]: [number, number], get: () => number, set: (v: number) => void) {
    const label = el('label', 'toggle', parent, text), input = el('input', '', label) as HTMLInputElement;
    input.type = 'range'; input.min = `${lo}`; input.max = `${hi}`; input.step = '0.05'; input.value = `${get()}`;
    this.shown.push(() => { input.value = `${get()}`; });
    input.addEventListener('input', () => { set(Number(input.value)); this.applySettings(); this.on.settings(this.settings); });
  }
  private applySettings() { this.e.fps!.hidden = !this.settings.showFps; this.root.style.setProperty('--size', `${this.settings.size}`); }

  openMenu(tab = 'map') { if (!this.e.title!.hidden || !this.e.menu!.hidden) return; this.open(false); this.turn(tab); this.chart(); this.refresh(); this.e.menu!.hidden = false; this.on.pause(true); }
  get menuOpen() { return !this.e.menu!.hidden; }
  closeMenu() { this.e.menu!.hidden = true; this.on.pause(false); }

  ready() {
    const last = this.on.saves(), auto = last.find((s) => s.slot === 'auto')!, e = this.e;
    this.play.textContent = auto.line ? 'Continue' : 'Play'; this.play.disabled = false;
    e.playNote!.hidden = !auto.line; e.playNote!.textContent = `${auto.line}. ${auto.when}.`;
    e.more!.hidden = !last.some((s) => s.line); (e.more!.firstElementChild as HTMLElement).hidden = !auto.line;
  }
  hideTitle() { this.e.title!.hidden = true; this.root.classList.add('playing'); }
  fps(text: string) { this.e.fps!.textContent = text; }

  /** Runs f only when the value differs from last time, so the page is not touched every frame. */
  private when(key: string, value: string | number | boolean, f: () => void) { if (this.was[key] === value) return; this.was[key] = value; f(); }

  choose(id: PowerId, quiet = false) {
    const e = this.e;
    this.root.dataset.element = id;
    if (this.current && this.current !== id) this.previous = this.current;
    this.current = id;
    for (const b of [e.cast!, e.pick!]) b.querySelector('svg')!.outerHTML = svg(id);
    for (const [p, n] of this.petals) n.classList.toggle('on', p === id);
    if (quiet || this.taught.has(id)) return;
    this.taught.add(id);
    const m = MOVES[id];
    this.toast(`${m.name}|${id}|${m.hold}|${m.tap}|${m.big}|${m.shape}`, 5);
  }
  /** A word in passing, low on the screen. */
  flash(text: string) { const f = this.e.flash!; f.textContent = text; f.classList.remove('show'); void f.offsetWidth; f.classList.add('show'); }

  /** quick, big and dodge: how nearly each is ready. charge: how long burst has been held. grip: strength left in the open hand. */
  ability(quick: number, big: number, charge: number, dodge: number, grip: number, holding: boolean) {
    this.when('grip', `${grip.toFixed(2)} ${holding}`, () => { const s = this.e.shape!; s.style.setProperty('--quick', grip.toFixed(2)); s.classList.toggle('full', grip >= 1); s.classList.toggle('on', holding); });
    this.when('dodge', dodge.toFixed(2), () => { const d = this.e.dodge!; d.style.setProperty('--quick', dodge.toFixed(2)); d.classList.toggle('waiting', dodge < 1); });
    this.when('ability', `${quick.toFixed(2)} ${big.toFixed(2)} ${charge.toFixed(2)}`, () => {
      const s = this.e.burst!; s.style.setProperty('--quick', quick.toFixed(2)); s.style.setProperty('--big', big.toFixed(2)); s.style.setProperty('--charge', charge.toFixed(2));
      s.classList.toggle('waiting', quick < 1); s.classList.toggle('great', big >= 1); s.classList.toggle('charging', charge > 0 && big >= 1);
    });
  }

  health(now: number, max: number) {
    this.when('health', now * 100 + max, () => {
      const box = this.e.hearts!;
      for (; this.pips.length < max / 2;) { const p = el('span', '', box); p.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21C5 15 2 12 2 8a5 5 0 0 1 10-1.5A5 5 0 0 1 22 8c0 4-3 7-10 13z"/></svg>'; this.pips.push(p); }
      const before = Number(this.was.hearts ?? now); this.was.hearts = now;
      this.pips.forEach((p, i) => { if (now < before && i * 2 < before && i * 2 + 2 > now) { p.classList.remove('lost'); void p.offsetWidth; p.classList.add('lost'); } p.hidden = i >= max / 2; p.style.setProperty('--full', `${clamp(now - i * 2, 0, 2) * 50}%`); });
      box.classList.toggle('low', now <= 2); box.setAttribute('aria-label', `${now / 2} of ${max / 2} hearts`);
    });
  }
  wealth(n: number, toNext: number, level: number) { this.when('wealth', n * 100 + level, () => { const e = this.e; e.shards!.textContent = `${n}`; e.level!.textContent = `Power ${level}`; e.bar!.style.transform = `scaleX(${toNext.toFixed(2)})`; }); }
  hurt() { const v = this.e.veil!; v.classList.remove('hurt'); void v.offsetWidth; v.classList.add('hurt'); }
  fade(on: boolean, text = '') { const v = this.e.veil!; v.classList.toggle('dark', on); if (on) v.dataset.text = text; }

  /** Named in full when it changes, then only the arrow and the distance stay. */
  goal(text: string) {
    this.when('goal', text, () => {
      const g = this.e.goal!; this.e.goalText!.textContent = text; g.classList.remove('small'); g.setAttribute('aria-label', `${text}. Open the map`);
      clearTimeout(this.goalTimer); this.goalTimer = window.setTimeout(() => g.classList.add('small'), 9000);
    });
  }
  private goalTimer = 0;
  /** Points the needle and the mark in the world at the goal. */
  point(at: Vector3 | null, far: number) {
    const e = this.e;
    this.when('goalFar', at ? Math.round(far) : -1, () => { e.goalFar!.textContent = at ? `${far.toFixed(0)} m` : ''; e.needle!.classList.toggle('off', !at); });
    const s = at && this.project(at);
    e.pin!.hidden = !s || s.behind || Math.abs(s.x) > 1 || Math.abs(s.y) > 1 || far < 12;
    if (!at || !this.camera || !s) return;
    if (!e.pin!.hidden) e.pin!.style.transform = `translate(${s.px}px, ${s.py}px)`;
    view.copy(at).applyMatrix4(this.camera.matrixWorldInverse);
    e.needle!.style.rotate = `${Math.atan2(view.x, -view.z).toFixed(2)}rad`;
  }
  private project(at: Vector3) {
    if (!this.camera) return null;
    view.copy(at).applyMatrix4(this.camera.matrixWorldInverse);
    const behind = view.z > -0.1;
    view.applyMatrix4(this.camera.projectionMatrix);
    return { x: view.x, y: view.y, behind, px: Math.round((view.x * 0.5 + 0.5) * innerWidth), py: Math.round((0.5 - view.y * 0.5) * innerHeight) };
  }
  /** target: locked on. shown: whose name and health to show. near: whether there is anyone to lock on to. */
  foe(target: Foe | null, shown: Foe | null, near: boolean, boss: Foe | null) {
    const e = this.e;
    this.when('lock', `${!!target} ${near || !!target}`, () => { e.lock!.hidden = !(near || target); e.lock!.classList.toggle('on', !!target); });
    this.when('boss', boss ? `${boss.kind}${boss.health.toFixed(3)}` : '', () => { e.boss!.hidden = !boss; e.goal!.hidden = !!boss; if (boss) { e.bossName!.textContent = boss.breed.name; e.bossBar!.style.transform = e.bossGhost!.style.transform = `scaleX(${clamp(boss.health, 0, 1)})`; } });
    this.when('reel', !!boss && boss.daze > 0, () => { e.boss!.classList.toggle('reeling', !!boss && boss.daze > 0); });
    const small = shown && shown !== boss ? shown : null, s = small && this.project(top.copy(small.position).setY(small.position.y + small.radius + 0.5)), seen = !!s && !s.behind && Math.abs(s.x) < 1 && Math.abs(s.y) < 1;
    e.tag!.hidden = !seen;
    if (seen && small) { e.tag!.style.transform = `translate(${s!.px}px, ${s!.py}px)`; this.when('tag', `${small.kind}${small.health.toFixed(2)}`, () => { e.tagName!.textContent = small.breed.name; e.tagBar!.style.transform = `scaleX(${clamp(small.health, 0, 1)})`; }); }
    const a = target && this.project(target.position), on = !!a && !a.behind;
    e.aim!.hidden = !on;
    if (on && target && this.camera) { const size = clamp((target.radius * innerHeight * 1.5) / (this.camera.position.distanceTo(target.position) + 1), 34, 190); e.aim!.style.transform = `translate(${a!.px}px, ${a!.py}px) scale(${(size / 48).toFixed(2)})`; }
  }

  banner(name: string, note = '') {
    const e = this.e;
    e.bannerName!.textContent = name; e.bannerNote!.textContent = note;
    e.banner!.classList.remove('show'); void e.banner!.offsetWidth; e.banner!.classList.add('show');
    clearTimeout(this.bannerTimer); this.bannerTimer = window.setTimeout(() => e.banner!.classList.remove('show'), 4200);
  }
  toast(text: string, seconds: number) { if (this.queue.length < 5 && !this.queue.some((q) => q[0] === text)) this.queue.push([text, seconds]); if (!this.busy) this.next(); }
  private next() {
    const q = this.queue.shift(), t = this.e.toast!;
    t.classList.toggle('show', !!q); this.busy = 0;
    if (!q) return;
    // Moves of an element are shown beside the buttons that make them.
    const [name, id, hold, tap, big, shape] = q[0].split('|');
    if (big) { t.replaceChildren(); el('b', id!, t, name!); for (const [cls, move] of [['hold', hold!], ['tap', tap!], ['tap held', big], ['open', shape!]] as const) { const k = el('span', '', t); k.innerHTML = cls === 'hold' ? `<i class="key hold ${id}"></i>` : `<i class="key ${cls} ${id}">${svg(cls === 'open' ? 'shape' : 'burst')}</i>`; k.append(move); } } else t.textContent = q[0];
    this.busy = window.setTimeout(() => { t.classList.remove('show'); this.busy = window.setTimeout(() => this.next(), 250); }, q[1] * 1000);
  }
  /** Shown once, on a first visit. */
  lessons() {
    this.taught.add('surge');
    this.toast('Left thumb moves. Right thumb looks around.', 4.5);
    this.toast('Hold the big button to pour water. Slide on it to aim.', 5);
    this.toast('Tap the star for a quick burst. Hold it for a great power.', 5);
    this.toast('Hold the open hand to take hold of the world. Look about to steer it, then let go.', 6);
    this.toast('Tap the open hand to pick something up. Flick it to throw: faster goes further.', 6);
    this.toast('Press the small drop and slide to change element. Tap it to swap back.', 5);
    this.toast('Double tap the view to look ahead. Pinch to zoom.', 5);
    this.toast('The double arrow dodges. Nothing can touch you in the middle of one.', 5);
  }
}
const view = new Vector3(), top = new Vector3();
/** One short word for working an element into something. */
function verb(m: Matter, id: PowerId) {
  if (m.base === 'void') return id === 'star' ? 'Grow' : id === 'ember' ? 'Ignite' : id === 'bolt' ? 'Charge' : 'Feed';
  switch (id) {
    case 'ember': return m.base === 'ice' ? 'Melt' : m.base === 'rock' ? (m.heat === 1 ? 'Melt' : m.heat ? 'Grow' : 'Ignite') : m.base === 'fire' ? 'Grow' : m.base === 'water' ? 'Boil' : 'Ignite';
    case 'frost': return m.base === 'ice' ? 'Grow' : m.base === 'fire' ? 'Chill' : 'Freeze';
    case 'surge': return m.base === 'rock' && m.heat ? 'Quench' : m.base === 'rock' ? 'Soak' : 'Water';
    case 'bolt': return m.base === 'spark' ? 'Grow' : 'Charge';
    case 'gale': return 'Wind';
    case 'star': return 'Lighten';
    case 'stone': return 'To rock';
  }
}
/** An outline as an SVG path, rounded through the middle of each pair of points. */
const outline = (p: number[][]) => (p.length < 3 ? '' : `M${p.map(([x, y], i) => { const [a, b] = p[(i + 1) % p.length]!; return `${i ? '' : `${x!.toFixed(1)},${y!.toFixed(1)} Q`}${x!.toFixed(1)},${y!.toFixed(1)} ${((x! + a!) / 2).toFixed(1)},${((y! + b!) / 2).toFixed(1)}`; }).join(' ')}Z`);
