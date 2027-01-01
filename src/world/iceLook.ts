/**
 * How solid ice looks: depth below the surface, trapped fractures, frost on top, cold sky reflections.
 * Needs uFerns, uDetail and the sky functions to be declared already.
 */
export const ICE_GLSL = /* glsl */ `
vec3 iceColor(vec3 n, vec3 v, vec2 uv, float edge, float cracked, out float shine) {
  // Two fracture layers seen through the surface, shifted by view angle to read as depth.
  vec2 slip = v.xz / max(v.y, 0.25);
  float deep = texture2D(uDetail, uv * 0.10 - slip * 0.055).b, mid = texture2D(uDetail, uv * 0.19 - slip * 0.02 + 0.4).b;
  float cloud = texture2D(uDetail, uv * 0.045 - slip * 0.03).a;
  vec3 fern = texture2D(uFerns, uv * 0.16).rgb;
  float up = smoothstep(0.35, 0.9, n.y);
  vec3 c = mix(vec3(0.015, 0.17, 0.29), vec3(0.10, 0.47, 0.60), smoothstep(0.3, 0.7, cloud));
  c += vec3(0.20, 0.50, 0.58) * pow(max(deep, 0.0), 3.0) * 0.55 + vec3(0.5, 0.78, 0.85) * pow(max(mid, 0.0), 5.0) * 0.7;
  float rime = up * (fern.r * 0.5 + smoothstep(0.52, 0.72, cloud + (fern.b - 0.5) * 0.35) * 0.4) + edge * 0.85;
  c = mix(c, vec3(0.80, 0.93, 0.98), clamp(rime, 0.0, 0.92));
  c += vec3(0.35, 0.85, 1.0) * cracked * (pow(max(mid, 0.0), 2.0) * 1.2 + edge * 0.5);
  float f = 0.04 + 0.75 * pow(max(1.0 - max(dot(n, v), 0.0), 0.0), 4.0);
  vec3 r = reflect(-v, n); r.y = abs(r.y);
  shine = f * (1.0 - rime * 0.7);
  float glint = step(0.93, texture2D(uFerns, uv * 1.7).b + 0.32 * pow(max(dot(normalize(v + uSunDir), n), 0.0), 8.0));
  return mix(c, skyColor(normalize(r)), shine) + vec3(1.0, 0.95, 0.85) * glint * up * 0.55 * (1.0 - uStorm * 0.6);
}`;
