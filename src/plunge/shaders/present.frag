#version 300 es
// Averages the accumulated samples, applies fades, and dithers to hide banding.
precision highp float;
uniform sampler2D accumulated;
uniform float brightness;
uniform vec3 inset;            // centre in -1..1 and relative size, zero when unused
uniform sampler2D inset_accumulated;
out vec4 color;

/** Wide blur from the mip chain; the tent of taps hides its blocks. */
vec3 blurred(sampler2D image, vec2 uv, float level) {
  vec2 texel = exp2(level) / vec2(textureSize(image, 0));
  vec4 sum = vec4(0.0);
  for (int y = -2; y <= 2; ++y) {
    for (int x = -2; x <= 2; ++x) {
      vec2 p = vec2(x, y);
      sum += exp(-0.5 * dot(p, p)) * textureLod(image, uv + p * texel, level);
    }
  }
  return sum.rgb / max(sum.a, 1e-6);
}

/** Picture plus lens glow, as fitted to the light that spills into the shadow in the film. */
vec3 developed(sampler2D image, vec2 uv) {
  vec4 a = textureLod(image, uv, 0.0);
  // Levels are given for a picture 1080 pixels high.
  float shift = log2(float(textureSize(image, 0).y) / 1080.0);
  return a.rgb / max(a.a, 1.0) + 0.03 * blurred(image, uv, max(3.0 + shift, 0.0)) +
      0.05 * blurred(image, uv, max(4.5 + shift, 0.0)) +
      0.06 * blurred(image, uv, max(5.5 + shift, 0.0));
}

void main() {
  vec2 uv = gl_FragCoord.xy / vec2(textureSize(accumulated, 0));
  vec3 c = vec3(0.0);
  vec2 q = uv * 2.0 - 1.0 - inset.xy;
  if (max(abs(q.x), abs(q.y)) < inset.z) {
    c = developed(inset_accumulated, q / inset.z * 0.5 + 0.5);
  } else {
    c = developed(accumulated, uv);
  }
  float d = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  color = vec4(c * brightness + (d - 0.5) / 255.0, 1.0);
}
