import { FloatType, Mesh, NearestFilter, OrthographicCamera, PlaneGeometry, Scene, ShaderMaterial, WebGLRenderTarget, type WebGLRenderer } from 'three';
import { WAVE_GLSL, type WaveField } from './waves';

/** Test aid: evaluates the wave shader on the GPU and returns its largest difference from the physics version. */
export function waveParity(renderer: WebGLRenderer, field: WaveField, size = 48, span = 260) {
  const target = new WebGLRenderTarget(size, size, { type: FloatType, minFilter: NearestFilter, magFilter: NearestFilter, depthBuffer: false });
  const uniforms = Object.fromEntries(Object.entries(field.gpu).map(([k, value]) => [k, { value }]));
  const quad = new Mesh(new PlaneGeometry(2, 2), new ShaderMaterial({
    uniforms, toneMapped: false,
    vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `precision highp float; ${WAVE_GLSL}
      void main() {
        vec2 p = (gl_FragCoord.xy / ${size.toFixed(1)} - 0.5) * ${span.toFixed(1)};
        vec3 d; vec2 s; float k; vec2 g; stormWave(p.x, p.y, 0.0, d, s, k, g);
        gl_FragColor = vec4(d, s.x);
      }`,
  }));
  const scene = new Scene();
  scene.add(quad);
  renderer.setRenderTarget(target);
  renderer.render(scene, new OrthographicCamera(-1, 1, 1, -1, 0, 1));
  const px = new Float32Array(size * size * 4);
  renderer.readRenderTargetPixels(target, 0, 0, size, size, px);
  renderer.setRenderTarget(null);
  let error = 0, highest = -Infinity, lowest = Infinity;
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const o = field.raw(((i + 0.5) / size - 0.5) * span, ((j + 0.5) / size - 0.5) * span, field.gpu), k = (j * size + i) * 4;
    for (let c = 0; c < 4; c++) error = Math.max(error, Math.abs(px[k + c]! - o[c]!));
    highest = Math.max(highest, px[k + 1]!); lowest = Math.min(lowest, px[k + 1]!);
  }
  target.dispose();
  return { error, highest, lowest };
}
