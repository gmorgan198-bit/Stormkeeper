import { BloomEffect, EffectComposer, EffectPass, RenderPass, ToneMappingEffect, ToneMappingMode, VignetteEffect } from 'postprocessing';
import { HalfFloatType, NeutralToneMapping, NoToneMapping, type Camera, type Scene, type WebGLRenderer } from 'three';
import { lerp } from './math';

/** Draws the scene in high range, lets what is brighter than white spill into its surroundings, then maps it to the screen. */
export class Glow {
  on = false;
  private composer: EffectComposer | null = null;
  private bloom!: BloomEffect;
  private width = 1;
  private height = 1;

  constructor(private renderer: WebGLRenderer, private scene: Scene, private camera: Camera) { renderer.info.autoReset = false; }

  /** Phones that cannot draw into a high range texture go without. */
  get able() { return this.renderer.extensions.has('EXT_color_buffer_half_float') || this.renderer.extensions.has('EXT_color_buffer_float'); }

  enable(on: boolean) {
    on &&= this.able;
    if (on === this.on) return;
    this.on = on;
    this.renderer.toneMapping = on ? NoToneMapping : NeutralToneMapping;
    if (!on) { this.composer?.dispose(); this.composer = null; return; }
    const c = this.composer = new EffectComposer(this.renderer, { frameBufferType: HalfFloatType, multisampling: 4, stencilBuffer: false });
    this.bloom = new BloomEffect({ mipmapBlur: true, levels: 6, radius: 0.72, luminanceThreshold: 1, luminanceSmoothing: 0.35, intensity: 0.9 });
    c.addPass(new RenderPass(this.scene, this.camera));
    c.addPass(new EffectPass(this.camera, this.bloom, new VignetteEffect({ offset: 0.28, darkness: 0.42 }), new ToneMappingEffect({ mode: ToneMappingMode.NEUTRAL })));
    c.setSize(this.width, this.height, false);
  }
  resize(w: number, h: number) { this.width = w; this.height = h; this.composer?.setSize(w, h, false); }

  /** night: in the dark, dimmer things are allowed to shine. */
  draw(night: number) {
    this.renderer.info.reset();
    if (!this.composer) { this.renderer.render(this.scene, this.camera); return; }
    this.bloom.intensity = lerp(0.75, 1.05, night); this.bloom.luminanceMaterial.threshold = lerp(1.12, 0.62, night);
    this.composer.render();
  }
}
