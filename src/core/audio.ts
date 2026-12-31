import type { Vector3 } from 'three';
import type { Game } from '../game';
import { clamp, damp, lerp } from './math';

export type Sound = 'surge' | 'gale' | 'frost' | 'bolt' | 'jump' | 'land' | 'splash' | 'stone' | 'pop' | 'bump' | 'lit' | 'horn' | 'crash' | 'win' | 'lose' | 'thunder';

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
    this.beds = [this.bed('lowpass', 420, 0.6), this.bed('bandpass', 700, 1.4)];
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
      case 'surge': this.hiss(0, 1.3, 260, 1500, 0.8, 'lowpass', 0.8, 0.18); this.tone(0, 0.7, 70, 130, 0.35); break;
      case 'gale': this.hiss(0, 0.9, 500, 2600, 0.7, 'bandpass', 1.6, 0.08); this.hiss(0.08, 0.7, 1800, 600, 0.3, 'bandpass', 3); break;
      case 'frost': this.hiss(0, 0.5, 6000, 3000, 0.35, 'highpass'); [1870, 2490, 3320, 4150].forEach((f, i) => this.tone(i * 0.05, 0.5, f, f * 0.98, 0.09, 'triangle')); break;
      case 'bolt': this.hiss(0, 0.16, 7000, 1500, 1, 'highpass', 0.5, 0.002); this.hiss(0.04, 1.4, 900, 60, 1, 'lowpass', 0.7, 0.01); this.tone(0, 0.5, 120, 38, 0.6, 'triangle'); break;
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
    const s = g.director.challenge.storm, p = g.player, near = clamp(1.25 - Math.max(0, p.position.y) / 14, 0.35, 1), rush = clamp(p.speed / 18, 0, 1);
    const [sea, wind] = this.beds as [typeof this.beds[0], typeof this.beds[0]];
    const swell = 0.75 + 0.25 * Math.sin(g.physics.time * 0.7), k = damp(4, dt);
    const ease = (a: AudioParam, v: number) => { a.value = lerp(a.value, v, k); };
    ease(sea.gain.gain, (0.16 + 0.3 * s) * near * swell + (p.motion === 'skim' ? 0.2 : 0));
    ease(sea.filter.frequency, 380 + 500 * s + (p.motion === 'skim' ? 900 : 0));
    ease(wind.gain.gain, 0.04 + 0.2 * s + 0.14 * rush + (p.motion === 'glide' ? 0.12 : 0));
    ease(wind.filter.frequency, 450 + 450 * s + 500 * rush);
  }
}
