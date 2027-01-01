import type { Vector3 } from 'three';
import type { Game } from '../game';
import { clamp, damp, lerp } from './math';

export type Sound = 'surge' | 'gale' | 'frost' | 'bolt' | 'jump' | 'land' | 'splash' | 'stone' | 'pop' | 'bump' | 'lit' | 'horn' | 'crash' | 'win' | 'lose' | 'thunder' | 'strike' | 'restrike' | 'creak' | 'icebreak' | 'steam' | 'ignite' | 'mix' | 'zap' | 'splashring' | 'updraft' | 'crystal' | 'hitfoe' | 'hurt' | 'orb' | 'slam' | 'shard' | 'chest' | 'found' | 'boing' | 'select' | 'roar' | 'ember' | 'star' | 'flare' | 'starfall' | 'boom' | 'dodge' | 'slip' | 'stagger' | 'step' | 'rumble' | 'rip' | 'clap' | 'erupt' | 'fling' | 'freeze' | 'press' | 'quake';
export type Held = 'surge' | 'gale' | 'frost' | 'bolt' | 'ember' | 'star' | null;

/** Every sound is synthesised: filtered noise for the elements, a few oscillators for the rest. */
export class Audio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private noise!: AudioBuffer;
  private beds: { gain: GainNode; filter: BiquadFilterNode }[] = [];
  private on = true;
  private last = new Map<Sound, number>();
  private ear: Vector3 | null = null;

  /** Browsers only allow sound after a tap. */
  unlock() {
    if (this.ctx) { void this.ctx.resume(); return; }
    try { this.ctx = new AudioContext({ latencyHint: 'interactive' }); } catch { return; }
    const c = this.ctx, squeeze = c.createDynamicsCompressor();
    this.master = c.createGain(); this.master.gain.value = this.on ? 0.7 : 0;
    this.master.connect(squeeze).connect(c.destination);
    this.noise = c.createBuffer(1, c.sampleRate * 3, c.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0, b = 0; i < d.length; i++) { b = b * 0.6 + (Math.random() * 2 - 1) * 0.4; d[i] = b; }
    this.beds = [this.bed('lowpass', 420, 0.6), this.bed('bandpass', 700, 1.4), this.bed('bandpass', 900, 0.8)];
    void c.resume();
  }
  suspend() { void this.ctx?.suspend(); }
  enable(on: boolean) { this.on = on; if (this.ctx) this.master.gain.setTargetAtTime(on ? 0.7 : 0, this.ctx.currentTime, 0.05); }

  private bed(type: BiquadFilterType, freq: number, q: number) {
    const c = this.ctx!, s = c.createBufferSource(), filter = c.createBiquadFilter(), gain = c.createGain();
    s.buffer = this.noise; s.loop = true; filter.type = type; filter.frequency.value = freq; filter.Q.value = q; gain.gain.value = 0;
    s.connect(filter).connect(gain).connect(this.master); s.start(0, Math.random() * 2);
    return { gain, filter };
  }

  private hiss(at: number, length: number, from: number, to: number, volume: number, type: BiquadFilterType = 'bandpass', q = 0.9, attack = 0.02) {
    const c = this.ctx!, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(), t = c.currentTime + at;
    s.buffer = this.noise; s.loop = true; f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(from, t); f.frequency.exponentialRampToValueAtTime(to, t + length);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(volume, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + length);
    s.connect(f).connect(g).connect(this.master); s.start(t, Math.random() * 2); s.stop(t + length + 0.05);
  }
  private tone(at: number, length: number, from: number, to: number, volume: number, type: OscillatorType = 'sine', attack = 0.01) {
    const c = this.ctx!, o = c.createOscillator(), g = c.createGain(), t = c.currentTime + at;
    o.type = type; o.frequency.setValueAtTime(from, t); o.frequency.exponentialRampToValueAtTime(to, t + length);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(volume, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + length);
    o.connect(g).connect(this.master); o.start(t); o.stop(t + length + 0.05);
  }

  play(s: Sound, at?: Vector3) {
    if (!this.ctx || !this.on || this.ctx.state !== 'running') return;
    // Many stones can break in one frame; a few voices are enough.
    const now = this.ctx.currentTime;
    if (now - (this.last.get(s) ?? -1) < 0.06) return;
    this.last.set(s, now);
    const k = at && this.ear ? clamp(1 - at.distanceTo(this.ear) / 90, 0.08, 1) : 1;
    switch (s) {
      // Times below follow each power's own stages.
      case 'surge':
        this.hiss(0, 1.15, 300, 1300, 0.4, 'bandpass', 2.2, 0.8); for (let i = 0; i < 9; i++) this.tone(i * 0.11 + Math.random() * 0.05, 0.12, 300 + i * 40, 620 + i * 60, 0.06);
        this.hiss(1, 3, 220, 900, 0.75, 'lowpass', 0.8, 1.3); this.tone(1, 2.6, 48, 82, 0.35, 'sine', 1);
        this.hiss(3.5, 3, 2400, 260, 0.7, 'lowpass', 0.6, 0.12); break;
      case 'gale':
        this.hiss(0, 1.4, 260, 900, 0.4, 'bandpass', 2.5, 0.9);
        this.hiss(0.5, 7.2, 420, 330, 0.6, 'bandpass', 3.2, 1.8); this.hiss(0.9, 6.2, 1100, 700, 0.22, 'bandpass', 6, 2.4); this.tone(0.6, 6.8, 46, 38, 0.22, 'sine', 2); break;
      case 'frost':
        this.hiss(0.38, 0.3, 2600, 700, 0.3, 'bandpass', 0.8, 0.005); this.hiss(0.4, 2.8, 4200, 7000, 0.16, 'highpass', 0.8, 0.5);
        for (let i = 0; i < 26; i++) { const t = 0.45 + (i / 26) * 2.5 + Math.random() * 0.08, f = 1700 + Math.random() * 3600; this.tone(t, 0.05 + Math.random() * 0.12, f, f * 0.86, 0.045 + Math.random() * 0.05, 'triangle', 0.002); }
        [0.9, 1.7, 2.5].forEach((t) => this.tone(t, 0.6, 340 + Math.random() * 80, 120, 0.09, 'sine', 0.004)); break;
      case 'bolt':
        this.tone(0, 1.35, 55, 130, 0.16, 'sawtooth', 1.1); this.hiss(0, 1.35, 1800, 6500, 0.16, 'bandpass', 4, 1.2);
        for (let i = 0; i < 12; i++) this.hiss(0.1 + 1.2 * Math.sqrt(i / 12), 0.03, 6000, 3500, 0.12 + i * 0.015, 'highpass', 0.5, 0.002); break;
      case 'ember':
        this.hiss(0, 1.1, 300, 1100, 0.45, 'bandpass', 1, 0.8); this.tone(0.8, 0.9, 520, 1250, 0.13, 'triangle', 0.12); this.tone(0.95, 0.8, 780, 1500, 0.08, 'sine', 0.1);
        this.hiss(0.9, 2, 500, 900, 0.6, 'bandpass', 0.7, 0.2); for (let i = 0; i < 4; i++) this.hiss(1 + i * 0.35, 0.3, 200, 420, 0.4, 'lowpass', 0.8, 0.1); break;
      case 'star':
        [98, 147, 220].forEach((f, i) => this.tone(0, 0.85, f * 2, f, 0.13 - i * 0.02, 'sine', 0.5)); this.tone(0.7, 3.3, 62, 36, 0.5, 'sine', 0.3); this.hiss(0.7, 3.3, 200, 900, 0.28, 'bandpass', 5, 2.6);
        for (let i = 0; i < 10; i++) this.tone(0.8 + i * 0.27, 0.5, 2400 - i * 130, 500, 0.03, 'sine', 0.01); break;
      case 'flare': this.hiss(0, 0.9, 380, 1400, 0.7, 'bandpass', 0.6, 0.04); this.tone(0, 0.4, 130, 45, 0.45); break;
      case 'starfall': for (let i = 0; i < 7; i++) { const f = [1046, 1318, 1568, 2093][i % 4]!; this.tone(i * 0.045, 0.4, f, f * 1.02, 0.08, 'sine', 0.004); this.tone(0.4 + i * 0.05, 0.3, f * 1.5, f * 0.5, 0.05, 'triangle', 0.004); } break;
      case 'boom': this.tone(0, 1.1, 110, 26, 0.9 * k); this.hiss(0, 1.8, 1700, 70, 0.9 * k, 'lowpass', 0.7, 0.005); break;
      case 'dodge': this.hiss(0, 0.28, 500, 2100, 0.34, 'bandpass', 1.1, 0.04); this.hiss(0.1, 0.25, 1600, 400, 0.16, 'bandpass', 1, 0.05); break;
      case 'slip': this.tone(0, 0.9, 1174, 1188, 0.14, 'sine', 0.004); this.tone(0.06, 1, 1760, 1775, 0.1, 'sine', 0.004); this.hiss(0, 0.7, 3000, 300, 0.25, 'bandpass', 2, 0.01); break;
      case 'stagger': this.tone(0, 0.7, 220, 55, 0.5 * k, 'triangle', 0.004); this.tone(0.02, 0.9, 660, 640, 0.16 * k, 'triangle', 0.004); this.hiss(0, 0.5, 1200, 200, 0.5 * k, 'lowpass', 0.8, 0.005); break;
      case 'rumble': this.hiss(0, 2.2, 70, 210, 0.9, 'lowpass', 1.4, 0.5); this.tone(0, 2, 34, 52, 0.5, 'sine', 0.5); break;
      case 'rip': this.hiss(0, 1, 420, 90, 1, 'lowpass', 1.3, 0.01); this.tone(0, 0.7, 78, 30, 0.7, 'triangle', 0.005); for (let i = 0; i < 7; i++) this.hiss(0.04 + Math.random() * 0.6, 0.12, 900 + Math.random() * 900, 240, 0.4, 'bandpass', 1.2, 0.003); break;
      case 'quake': this.hiss(0, 0.5, 200, 600, 0.3, 'bandpass', 1, 0.3); this.tone(0.4, 1.3, 72, 24, 0.9, 'triangle', 0.005); this.hiss(0.4, 1.9, 900, 70, 1, 'lowpass', 0.8, 0.02); for (let i = 0; i < 12; i++) this.hiss(0.45 + i * 0.07, 0.16, 1200 + Math.random() * 600, 260, 0.34, 'bandpass', 1.1, 0.003); break;
      case 'clap': this.tone(0, 1.4, 88, 24, 1 * k, 'sine', 0.004); this.hiss(0, 3.2, 2600, 130, 1 * k, 'lowpass', 0.6, 0.01); this.hiss(0.35, 2.6, 4200, 1100, 0.3 * k, 'highpass', 0.6, 0.3); break;
      case 'erupt': this.tone(0, 1.2, 96, 25, 0.9 * k, 'triangle', 0.004); this.hiss(0, 2, 1300, 80, 1 * k, 'lowpass', 0.8, 0.008); for (let i = 0; i < 8; i++) this.hiss(0.3 + Math.random() * 1, 0.1, 1500, 400, 0.22 * k, 'bandpass', 1.4, 0.003); break;
      case 'fling': this.hiss(0, 0.6, 260, 2100, 0.6, 'bandpass', 1.1, 0.06); this.tone(0, 0.35, 90, 190, 0.25); break;
      case 'freeze': this.hiss(0, 1.3, 3600, 7400, 0.2, 'highpass', 0.8, 0.2); for (let i = 0; i < 12; i++) { const f = 1500 + Math.random() * 3000; this.tone(Math.random() * 1.1, 0.16, f, f * 0.9, 0.06, 'triangle', 0.002); } this.tone(0, 0.6, 300, 120, 0.14, 'triangle', 0.01); break;
      case 'press': [110, 165, 247].forEach((f, i) => this.tone(0, 1.4, f, f * 1.5, 0.12 - i * 0.02, 'sine', 0.4)); this.tone(0, 1.5, 38, 60, 0.4, 'sine', 0.5); break;
      case 'step': this.hiss(0, 0.07, 900 + Math.random() * 400, 260, 0.05, 'lowpass', 0.7, 0.004); break;
      case 'strike':
        this.hiss(0, 0.14, 8000, 1800, 1, 'highpass', 0.5, 0.002); this.tone(0, 0.6, 130, 34, 0.6, 'triangle', 0.003);
        this.hiss(0.05, 4.2, 1100, 55, 0.9 * k, 'lowpass', 0.7, 0.02); this.hiss(0.9, 3.4, 240, 45, 0.5, 'lowpass', 0.9, 0.5); break;
      case 'restrike': this.hiss(0, 0.1, 7000, 2200, 0.5 * k, 'highpass', 0.5, 0.002); this.hiss(0.02, 0.8, 700, 80, 0.4 * k, 'lowpass', 0.7, 0.01); break;
      case 'creak': { const f = 180 + Math.random() * 260; this.tone(0, 0.5, f, f * 0.45, 0.12 * k, 'triangle', 0.003); this.hiss(0, 0.06, 5000, 2600, 0.16 * k, 'bandpass', 1.5, 0.002); break; }
      case 'icebreak':
        this.hiss(0, 0.5, 3800, 500, 0.6 * k, 'bandpass', 0.7, 0.004); this.tone(0, 0.5, 210, 60, 0.35 * k, 'triangle', 0.003);
        for (let i = 0; i < 9; i++) { const f = 1400 + Math.random() * 2600; this.tone(0.04 + Math.random() * 0.5, 0.2, f, f * 0.9, 0.06 * k, 'triangle', 0.002); } break;
      case 'steam': this.hiss(0, 1.8, 5200, 2400, 0.32 * k, 'highpass', 0.6, 0.05); break;
      case 'ignite': this.hiss(0, 1.3, 260, 900, 0.5 * k, 'bandpass', 0.8, 0.25); this.hiss(0.2, 2.6, 1500, 700, 0.2 * k, 'bandpass', 1.5, 0.3); break;
      case 'mix': [523.3, 784, 1174.7].forEach((f, i) => this.tone(i * 0.06, 0.8, f, f * 1.01, 0.09, 'triangle')); this.tone(0, 0.7, 70, 140, 0.25, 'sine', 0.05); break;
      case 'zap': this.hiss(0, 0.09, 6500, 2500, 0.35 * k, 'highpass', 0.5, 0.002); this.tone(0, 0.08, 900, 200, 0.08 * k, 'sawtooth', 0.002); break;
      case 'splashring': this.hiss(0, 0.9, 500, 1900, 0.6, 'bandpass', 0.8, 0.05); this.hiss(0.15, 0.9, 2600, 400, 0.4, 'lowpass', 0.6, 0.05); this.tone(0, 0.3, 90, 50, 0.3); break;
      case 'updraft': this.hiss(0, 0.8, 300, 1700, 0.6, 'bandpass', 1.8, 0.12); this.tone(0, 0.5, 110, 240, 0.12); break;
      case 'crystal': this.hiss(0, 0.25, 5000, 1500, 0.3, 'bandpass', 0.8, 0.004); for (let i = 0; i < 12; i++) { const f = 1300 + i * 190 + Math.random() * 400; this.tone(0.06 + i * 0.022, 0.35, f, f * 0.94, 0.06, 'triangle', 0.002); } this.tone(0, 0.3, 170, 60, 0.3); break;
      case 'hitfoe': this.hiss(0, 0.1, 1500, 400, 0.35 * k, 'bandpass', 0.8, 0.003); this.tone(0, 0.12, 300, 130, 0.16 * k, 'triangle', 0.003); break;
      case 'hurt': this.tone(0, 0.3, 240, 80, 0.4, 'sawtooth', 0.005); this.hiss(0, 0.2, 900, 200, 0.4, 'lowpass', 0.8, 0.005); break;
      case 'orb': this.tone(0, 0.45, 190, 420, 0.16 * k, 'sawtooth', 0.05); this.tone(0, 0.45, 95, 210, 0.16 * k); break;
      case 'slam': this.tone(0, 0.6, 95, 28, 0.8 * k); this.hiss(0, 0.7, 700, 70, 0.8 * k, 'lowpass', 0.8, 0.004); break;
      case 'shard': { const f = 988 * 2 ** (Math.floor(Math.random() * 3) / 6); this.tone(0, 0.5, f, f, 0.12, 'triangle', 0.003); this.tone(0.07, 0.7, f * 1.5, f * 1.5, 0.1, 'triangle', 0.003); break; }
      case 'chest': this.hiss(0, 0.5, 300, 900, 0.3, 'bandpass', 1.5, 0.1); [523.3, 659.3, 784, 1046.5, 1318.5].forEach((f, i) => this.tone(0.3 + i * 0.1, 1.3, f, f, 0.13, 'triangle')); break;
      case 'found': [293.7, 440, 587.3, 740].forEach((f, i) => { this.tone(i * 0.16, 2, f, f, 0.1, 'triangle', 0.05); this.tone(i * 0.16, 2, f * 2, f * 2, 0.03, 'sine', 0.1); }); break;
      case 'boing': this.tone(0, 0.35, 160, 520, 0.28 * k, 'triangle', 0.005); this.tone(0.04, 0.3, 320, 900, 0.1 * k); break;
      case 'select': this.tone(0, 0.09, 660, 880, 0.1, 'triangle', 0.003); break;
      case 'roar': this.tone(0, 1.4, 110, 52, 0.45 * k, 'sawtooth', 0.15); this.tone(0, 1.5, 73, 40, 0.4 * k, 'square', 0.2); this.hiss(0, 1.4, 500, 160, 0.5 * k, 'bandpass', 1.2, 0.2); break;
      case 'thunder': this.hiss(0.5, 3, 260, 50, 0.6, 'lowpass', 0.8, 0.4); break;
      case 'jump': this.hiss(0, 0.2, 700, 1900, 0.16); this.tone(0, 0.16, 260, 480, 0.09); break;
      case 'land': this.tone(0, 0.14, 120, 55, 0.3); this.hiss(0, 0.12, 900, 300, 0.12); break;
      case 'splash': this.hiss(0, 0.5, 1800, 500, 0.35, 'bandpass', 0.7); break;
      case 'stone': this.hiss(0, 0.45, 800, 110, 0.75 * k, 'lowpass', 1.2, 0.005); this.tone(0, 0.2, 95, 45, 0.4 * k); break;
      case 'pop': this.tone(0, 0.28, 520, 130, 0.3 * k, 'triangle'); this.tone(0.05, 0.4, 880, 1320, 0.12 * k); break;
      case 'bump': this.tone(0, 0.25, 180, 60, 0.45, 'sawtooth'); break;
      case 'lit': [392, 523.3, 659.3, 784].forEach((f, i) => this.tone(i * 0.09, 1.4, f, f, 0.16, 'triangle')); break;
      case 'horn': this.tone(0, 2.2, 82, 78, 0.35, 'sawtooth', 0.3); this.tone(0, 2.2, 123, 117, 0.22, 'sawtooth', 0.4); break;
      case 'crash': this.hiss(0, 2.4, 1500, 90, 1, 'lowpass', 0.7, 0.03); this.tone(0, 0.9, 80, 30, 0.6); break;
      case 'win': [392, 493.9, 587.3, 784, 987.8].forEach((f, i) => { this.tone(i * 0.14, 1.9, f, f, 0.16, 'triangle'); this.tone(i * 0.14, 1.9, f / 2, f / 2, 0.1); }); break;
      case 'lose': [330, 277, 220, 165].forEach((f, i) => this.tone(i * 0.28, 1.2, f, f * 0.97, 0.18, 'triangle')); break;
    }
  }

  /** Surf and wind follow the weather and the player. */
  update(dt: number, g: Game) {
    this.ear = g.player.position;
    if (!this.ctx || !this.beds.length) return;
    const s = g.weather, p = g.player, near = clamp(1.25 - Math.max(0, p.position.y) / 14, 0.35, 1), rush = clamp(p.speed / 18, 0, 1);
    const [sea, wind, held] = this.beds as [typeof this.beds[0], typeof this.beds[0], typeof this.beds[0]];
    const swell = 0.75 + 0.25 * Math.sin(g.physics.time * 0.7), k = damp(4, dt);
    const ease = (a: AudioParam, v: number) => { a.value = lerp(a.value, v, k); };
    ease(sea.gain.gain, (0.16 + 0.3 * s) * near * swell + (p.motion === 'skim' ? 0.2 : 0));
    ease(sea.filter.frequency, 380 + 500 * s + (p.motion === 'skim' ? 900 : 0));
    ease(wind.gain.gain, 0.04 + 0.2 * s + 0.14 * rush + (p.motion === 'glide' ? 0.12 : 0));
    ease(wind.filter.frequency, 450 + 450 * s + 500 * rush);
    // The element being held has a voice of its own for as long as it lasts.
    const h = g.powers.streaming ?? g.powers.shaping.active, flutter = Math.random();
    held.gain.gain.value = lerp(held.gain.gain.value, h ? { surge: 0.42, gale: 0.5, frost: 0.3, bolt: 0.34 * (0.4 + flutter), ember: 0.5 * (0.7 + 0.3 * flutter), star: 0.2, stone: 0.6 * (0.5 + 0.5 * flutter) }[h] : 0, damp(h ? 16 : 9, dt));
    if (h) { ease(held.filter.frequency, { surge: 1100, gale: 620, frost: 4200, bolt: 2200 + 3000 * flutter, ember: 520 + 260 * flutter, star: 1500 + 500 * Math.sin(g.physics.time * 9), stone: 190 + 160 * flutter }[h]); ease(held.filter.Q, { surge: 0.5, gale: 1.6, frost: 0.7, bolt: 2.5, ember: 0.5, star: 9, stone: 1.2 }[h]); }
  }
}
