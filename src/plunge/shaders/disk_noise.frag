#version 300 es
// Bakes the disk's gas filaments once at start-up. x = azimuth (periodic), y = radius.
// Two independent patterns, in the red and green channels.
precision highp float;
uniform vec2 size;
out vec4 color;

float hash(ivec2 p, int seed) {
  uvec3 v = uvec3(p.x, p.y, seed) * uvec3(1664525u, 22695477u, 1103515245u) + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return float(v.x >> 8u) / 16777215.0;
}

float noise(vec2 p, int period, int seed) {
  vec2 f = fract(p);
  ivec2 i = ivec2(floor(p));
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  int x0 = ((i.x % period) + period) % period;
  int x1 = (x0 + 1) % period;
  return mix(mix(hash(ivec2(x0, i.y), seed), hash(ivec2(x1, i.y), seed), f.x),
             mix(hash(ivec2(x0, i.y + 1), seed), hash(ivec2(x1, i.y + 1), seed), f.x), f.y);
}

float filaments(vec2 uv, int seed) {
  float sum = 0.0;
  float weight = 0.0;
  // Filaments are long in azimuth and thin in radius; each octave is finer and longer.
  int nx[7] = int[7](5, 7, 10, 13, 17, 22, 28);
  float ny[7] = float[7](5.0, 11.0, 24.0, 50.0, 100.0, 190.0, 340.0);
  float a[7] = float[7](0.45, 0.65, 0.9, 1.0, 1.0, 0.8, 0.5);
  for (int k = 0; k < 7; ++k) {
    // A slight warp keeps filaments from being perfect circles.
    float warp = (noise(vec2(uv.x * 7.0, uv.y * 6.0), 7, seed + 90 + k) - 0.5) * 0.05;
    float n = noise(vec2(uv.x * float(nx[k]), (uv.y + warp) * ny[k]), nx[k], seed + k);
    sum += a[k] * (n - 0.5);
    weight += a[k] * a[k];
  }
  return clamp(0.5 + sum / sqrt(weight) * 0.95, 0.0, 1.0);
}

void main() {
  vec2 uv = gl_FragCoord.xy / size;
  color = vec4(filaments(uv, 11), filaments(uv, 211), 0.0, 1.0);
}
