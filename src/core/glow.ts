import { BlendFunction, BloomEffect, Effect, EffectComposer, EffectPass, RenderPass, ToneMappingEffect, ToneMappingMode, VignetteEffect } from 'postprocessing';
import { HalfFloatType, NeutralToneMapping, NoToneMapping, type Camera, type Scene, type WebGLRenderer } from 'three';
import { lerp } from './math';

/**
 * A pixel whose sum went wrong is not a number, and blurring spreads it over the whole view as a black block that no later step can undo.
 * The bits are read as well as the value, as some phone drivers assume that such numbers never occur.
 */
const SOUND = `bool sound(vec3 c) { highp vec3 h = c; uvec3 e = floatBitsToUint(h) & 0x7f800000u;
  return all(notEqual(e, uvec3(0x7f800000u))) && h.r >= 0.0 && h.g >= 0.0 && h.b >= 0.0 && max(h.r, max(h.g, h.b)) < 1000.0; }`;

/** Fills such a pixel from those around it. */
class Mend extends Effect {
  constructor() {
    super('Mend', `${SOUND}
      void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
        outputColor = inputColor;
        if (!sound(inputColor.rgb)) { vec3 sum = vec3(0.0); float n = 0.0;
          for (int i = 0; i < 8; i++) { float a = float(i) * 0.7854; vec3 c = texture2D(inputBuffer, uv + vec2(cos(a), sin(a)) * texelSize * 2.5).rgb; if (sound(c)) { sum += c; n += 1.0; } }
          outputColor = vec4(sum / max(n, 1.0), 1.0); }
      }`, { blendFunction: BlendFunction.SRC });
  }
}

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
    const bright = this.bloom.luminanceMaterial, read = 'vec4 texel=texture2D(inputBuffer,vUv);';
    if (!bright.fragmentShader.includes(read)) throw new Error('The glow shader has changed: its guard no longer fits.');
    bright.fragmentShader = bright.fragmentShader.replace('varying vec2 vUv;', `varying vec2 vUv;\n${SOUND}\n`).replace(read, `${read}if(!sound(texel.rgb))texel=vec4(0.0,0.0,0.0,1.0);`);
    c.addPass(new RenderPass(this.scene, this.camera));
    c.addPass(new EffectPass(this.camera, new Mend(), this.bloom, new VignetteEffect({ offset: 0.28, darkness: 0.42 }), new ToneMappingEffect({ mode: ToneMappingMode.NEUTRAL })));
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
