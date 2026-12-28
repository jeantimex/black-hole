var H=Object.defineProperty;var K=(o,t,e)=>t in o?H(o,t,{enumerable:!0,configurable:!0,writable:!0,value:e}):o[t]=e;var f=(o,t,e)=>K(o,typeof t!="symbol"?t+"":t,e);import"./modulepreload-polyfill-B5Qt9EMX.js";const V=`#version 300 es\r
void main() {\r
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);\r
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);\r
}\r
`,Y=`#version 300 es\r
/**\r
 * Traces one light ray per pixel backwards from a free-falling camera, inside or outside\r
 * the horizon. Units: horizon radius = 1, G = c = 1, u = 1/r.\r
 *\r
 * In a Schwarzschild geometry every ray stays in a plane through the hole, and in that\r
 * plane it obeys  u'' = -u + 3/2 u²,  where ' is the derivative with respect to the angle\r
 * swept around the hole. This equation has no singularity at the horizon. The disk and\r
 * the ray's plane meet every half turn, at angles that are known in advance, so each disk\r
 * image (direct, secondary, photon rings...) is found exactly rather than by marching.\r
 */\r
precision highp float;\r
precision highp sampler2D;\r
\r
uniform vec2 resolution;\r
uniform vec2 jitter;\r
uniform int projection;       // 0: equirectangular crop, 1: all-sky oval, 2: narrow lens\r
uniform float half_height;    // half of the vertical field of view, radians\r
uniform float pitch;          // height of the window's centre, radians above the direction of travel\r
\r
uniform vec2 look;            // free look: yaw to the right and pitch up, radians\r
\r
uniform float camera_r;\r
uniform float camera_phi;\r
uniform float camera_v;\r
uniform vec3 photon_energy;\r
uniform vec3 photon_radial;\r
uniform vec3 photon_tangential;\r
\r
uniform sampler2D sky_map;\r
uniform sampler2D disk_noise;\r
uniform float sky_gain;\r
uniform float sky_beaming;\r
uniform float sky_exposure;\r
uniform float disk_contrast;\r
uniform float disk_beaming;\r
\r
layout(location = 0) out vec4 frag_color;\r
\r
const float PI = 3.14159265358979;\r
const float U_SKY = 1.0 / 512.0;   // the star sphere sits 512 horizon radii away\r
const float DISK_INNER = 3.0;      // innermost stable circular orbit\r
const float DISK_OUTER = 12.5;     // 156 million km\r
const int MAX_HITS = 5;\r
const vec3 OVAL_BACKGROUND = vec3(19.5) / 255.0;\r
\r
float acceleration(float u) { return u * (1.5 * u - 1.0); }\r
\r
float hermite(float a, float da, float b, float db, float t) {\r
  float t2 = t * t;\r
  float t3 = t2 * t;\r
  return (2.0 * t3 - 3.0 * t2 + 1.0) * a + (t3 - 2.0 * t2 + t) * da +\r
      (3.0 * t2 - 2.0 * t3) * b + (t3 - t2) * db;\r
}\r
\r
/** Eddington-Finkelstein time elapsed per radian swept. beta = 1 / impact parameter. */\r
float timeRate(float u, float w, float beta) {\r
  return w < 0.0 ? 1.0 / (beta - w) : (beta + w) / max((1.0 - u) * u * u, 1e-6);\r
}\r
\r
/**\r
 * Heat ramp for the gas, against a logarithmic brightness level: 0 is black, 1 is white.\r
 * Sampled from NASA's rendering, where level is the mean of the three channels.\r
 */\r
vec3 gasColor(float level) {\r
  const vec3 RAMP[14] = vec3[14](\r
      vec3(0, 0, 0), vec3(48, 6, 6), vec3(105, 5, 5), vec3(163, 9, 4), vec3(207, 34, 6),\r
      vec3(246, 73, 8), vec3(255, 117, 14), vec3(255, 159, 28), vec3(255, 189, 56),\r
      vec3(255, 212, 90), vec3(255, 232, 126), vec3(255, 249, 164), vec3(255, 255, 206),\r
      vec3(255, 255, 255));\r
  float x = clamp(level, 0.0, 1.0) * 13.0;\r
  int i = min(int(x), 12);\r
  return mix(RAMP[i], RAMP[i + 1], x - float(i)) / 255.0;\r
}\r
\r
/** Brightness level of the gas at radius r, for a camera that sees no frequency shift. */\r
float gasLevel(float r) {\r
  const float LEVEL[20] = float[20](\r
      0.04, 0.44, 0.59, 0.62, 0.61, 0.58, 0.54, 0.50, 0.46, 0.41, 0.35, 0.27, 0.20, 0.15,\r
      0.115, 0.08, 0.055, 0.04, 0.02, 0.0);\r
  float x = clamp((r - DISK_INNER) * 2.0, 0.0, 18.999);\r
  int i = int(x);\r
  return mix(LEVEL[i], LEVEL[i + 1], x - float(i));\r
}\r
\r
/** Colour (premultiplied) and opacity of the disk where a ray crosses it. */\r
vec4 diskColor(float r, float phi, float t, float shift, vec2 footprint) {\r
  if (r <= DISK_INNER || r >= DISK_OUTER) return vec4(0.0);\r
  // The gas moves on circular geodesics, so the pattern shears. Two patterns, each\r
  // sheared for a limited time, cross-fade so that it never winds up indefinitely.\r
  const float LIFETIME = 56.0;\r
  float omega = inversesqrt(2.0 * r * r * r);\r
  float y = (r - DISK_INNER) / (DISK_OUTER - DISK_INNER);\r
  // Filaments thinner than a pixel must be averaged after colouring, not before: take a\r
  // few taps across the pixel, and spread their levels by the contrast that filtering lost.\r
  vec2 texels = footprint * vec2(2048.0 / (2.0 * PI), 1024.0 / (DISK_OUTER - DISK_INNER));\r
  float lod = clamp(log2(max(texels.y, texels.x * 0.25)) - 0.5, 0.0, 7.0);\r
  float value = 0.0;\r
  for (int k = 0; k < 2; ++k) {\r
    float cycle = t / LIFETIME + 0.5 * float(k);\r
    float age = fract(cycle);\r
    float turn = (floor(cycle) * 0.381966 + float(k) * 0.27);\r
    float x = (phi - omega * (age - 0.5) * LIFETIME) / (2.0 * PI) + turn;\r
    vec4 n = textureLod(disk_noise, vec2(x, y), lod);\r
    value += (k == 0 ? n.r : n.g) * (1.0 - abs(2.0 * age - 1.0));\r
  }\r
  float detail = value - 0.5;\r
  // The gas gets smoother and thinner outwards. Dark lanes are deeper than bright ones.\r
  float contrast = disk_contrast * mix(1.0, 0.12, smoothstep(4.0, 9.0, r)) *\r
      mix(0.55, 1.0, smoothstep(3.1, 4.0, r));\r
  detail *= detail < 0.0 ? 1.25 : 0.8;\r
  float level = gasLevel(r) + contrast * detail + disk_beaming * (log(max(shift, 0.8)) + 0.28 * log(min(shift / 0.8, 1.0))) - 0.04;\r
  level += mix(-0.1, 0.16, smoothstep(10.5, 5.5, r)) * log(max(shift / 1.4, 1.0));\r
  float base = level - gasLevel(r);\r
  float lost = contrast * 0.16 * smoothstep(0.0, 5.0, lod);\r
  vec4 sum = vec4(0.0);\r
  for (int j = -2; j <= 2; ++j) {\r
    float rj = r + 0.22 * float(j) * footprint.y;\r
    float spread = lost * (float((j * 2 + 9) % 5) - 2.0) * 0.8;\r
    float alpha = smoothstep(DISK_INNER, 3.25, rj) * smoothstep(DISK_OUTER, 10.8, rj);\r
    sum += vec4(gasColor(gasLevel(rj) + base + spread) * alpha, alpha);\r
  }\r
  return sum / 5.0;\r
}\r
\r
vec3 skyColor(vec3 p, float shift, float footprint) {\r
  // Disk plane = celestial equator of NASA's Deep Star Maps.\r
  vec3 d = p * vec3(-1.0, 1.0, -1.0);\r
  float lon = atan(d.y, d.x);\r
  float lat = asin(clamp(d.z, -1.0, 1.0));\r
  float size = float(textureSize(sky_map, 0).x);\r
  float lod = max(log2(footprint * size / (2.0 * PI)) - 0.35, 0.0);\r
  vec3 c = textureLod(sky_map, vec2(0.5 - lon / (2.0 * PI), 0.5 - lat / PI), lod).rgb;\r
  c *= c * sky_gain * pow(shift, sky_beaming);\r
  // Display curve fitted to the film.\r
  c = 2.6 * pow(c, vec3(0.65));\r
  return max(c / (1.0 + 0.5 * c) - 0.018, 0.0);\r
}\r
\r
/** Turns a view direction (x forward, y right, z up) by the viewer's free look. */\r
vec3 turn(vec3 n) {\r
  vec2 c = cos(look);\r
  vec2 s = sin(look);\r
  n = vec3(n.x * c.y - n.z * s.y, n.y, n.x * s.y + n.z * c.y);\r
  return vec3(n.x * c.x - n.y * s.x, n.x * s.x + n.y * c.x, n.z);\r
}\r
\r
void main() {\r
  frag_color = vec4(0.0, 0.0, 0.0, 1.0);\r
  vec2 q = (gl_FragCoord.xy + jitter) / resolution * 2.0 - 1.0;\r
  float aspect = resolution.x / resolution.y;\r
  bool visible = true;\r
\r
  // View direction: x forward, y right, z up.\r
  vec3 n;\r
  if (projection == 1) {\r
    float c = sqrt(max(1.0 - q.y * q.y, 1e-9));\r
    if (abs(q.x) >= c) {\r
      frag_color.rgb = OVAL_BACKGROUND;\r
      visible = false;\r
    }\r
    float lon = PI * clamp(q.x / c, -1.0, 1.0);\r
    n = turn(vec3(c * cos(lon), c * sin(lon), q.y));\r
  } else if (projection == 2) {\r
    // The film's close-up is a square window stretched to 16:9, whose height closes in as\r
    // it rises, following the sky as it shrinks.\r
    float cp = cos(pitch);\r
    float sp = sin(pitch);\r
    n = turn(normalize(vec3(1.0, q * vec2(1.0, cp) * tan(half_height))));\r
    n = vec3(n.x * cp - n.z * sp, n.y, n.x * sp + n.z * cp);\r
  } else {\r
    float lon = q.x * aspect * half_height;\r
    // As in the film, the window slides over the flat map: raising it is not a rotation.\r
    float lat = pitch + q.y * half_height;\r
    n = turn(vec3(cos(lat) * cos(lon), cos(lat) * sin(lon), sin(lat)));\r
  }\r
  // Photon arriving from direction n (see cameraFrame in trajectory.ts).\r
  float energy = photon_energy.x + dot(n.xz, photon_energy.yz);\r
  float radial = photon_radial.x - dot(n.xz, photon_radial.yz);\r
  // Direction in which the ray goes around the hole, traced backwards.\r
  vec2 around = vec2(dot(n.xz, photon_tangential.yz) - photon_tangential.x, n.y * camera_r);\r
  float l = max(length(around), 1e-6);\r
  around /= l;\r
\r
  float cphi = cos(camera_phi);\r
  float sphi = sin(camera_phi);\r
  vec3 radial_dir = vec3(cphi, 0.0, sphi);\r
  vec3 around_dir = vec3(-sphi * around.x, around.y, cphi * around.x);\r
  float beta = energy / l;\r
  float momentum_z = -l * around.y * cphi;\r
\r
  float u = 1.0 / camera_r;\r
  float w = radial / l;\r
  float psi = 0.0;\r
  float delay = 0.0;\r
  float next_hit = mod(atan(-sphi, cphi * around.x), PI);\r
  float hit_r[MAX_HITS];\r
  float hit_psi[MAX_HITS];\r
  float hit_delay[MAX_HITS];\r
  int hits = 0;\r
  for (int k = 0; k < MAX_HITS; ++k) { hit_r[k] = 0.0; hit_psi[k] = 0.0; hit_delay[k] = 0.0; }\r
  bool escaped = false;\r
  float sky_psi = 0.0;\r
\r
  // Rays with no energy at infinity never came from our universe: black.\r
  if (visible && energy > 0.0) {\r
    for (int i = 0; i < 260; ++i) {\r
      float h = min(0.11, 0.22 * inversesqrt(1.0 + u));\r
      float k1 = w;                  float l1 = acceleration(u);\r
      float k2 = w + 0.5 * h * l1;   float l2 = acceleration(u + 0.5 * h * k1);\r
      float k3 = w + 0.5 * h * l2;   float l3 = acceleration(u + 0.5 * h * k2);\r
      float k4 = w + h * l3;         float l4 = acceleration(u + h * k3);\r
      float un = u + h / 6.0 * (k1 + 2.0 * k2 + 2.0 * k3 + k4);\r
      float wn = w + h / 6.0 * (l1 + 2.0 * l2 + 2.0 * l3 + l4);\r
      // Inside the horizon u'² = 1/b² - u² + u³ is dominated by u³, and rounding would\r
      // swamp the 1/b² that decides the ray's fate. Recompute u' from the invariant.\r
      if (un > 1.0 && wn < 0.0) wn = -sqrt(beta * beta + un * un * (un - 1.0));\r
      float dv0 = timeRate(u, w, beta);\r
      float dv1 = timeRate(max(un, U_SKY), wn, beta);\r
\r
      if (next_hit < psi + h) {\r
        float f = (next_hit - psi) / h;\r
        float uh = hermite(u, h * w, un, h * wn, f);\r
        if (uh > U_SKY && uh < 1.0 && hits < MAX_HITS) {\r
          hit_r[hits] = 1.0 / uh;\r
          hit_psi[hits] = next_hit;\r
          hit_delay[hits] = delay + h * f * mix(dv0, dv1, 0.5 * f);\r
          hits++;\r
        }\r
        next_hit += PI;\r
      }\r
      if (un < U_SKY && wn < 0.0) {\r
        float f = (u - U_SKY) / (u - un);\r
        for (int j = 0; j < 3; ++j) {\r
          float e = 1e-3;\r
          float y = hermite(u, h * w, un, h * wn, f) - U_SKY;\r
          float dy = (hermite(u, h * w, un, h * wn, f + e) - U_SKY - y) / e;\r
          f = clamp(f - y / dy, 0.0, 1.0);\r
        }\r
        sky_psi = psi + f * h;\r
        escaped = true;\r
        break;\r
      }\r
      if (un > 1.0 && wn > 0.0) break;\r
      delay += 0.5 * h * (dv0 + dv1);\r
      u = un;\r
      w = wn;\r
      psi += h;\r
    }\r
  }\r
\r
  vec3 color = vec3(0.0);\r
  float transparency = 1.0;\r
  for (int k = 0; k < MAX_HITS; ++k) {\r
    float r = hit_r[k];\r
    vec3 p = radial_dir * cos(hit_psi[k]) + around_dir * sin(hit_psi[k]);\r
    vec2 a = vec2(dFdx(r), dFdy(r));\r
    vec4 dp = vec4(dFdx(p.xy), dFdy(p.xy));\r
    if (k >= hits || r <= DISK_INNER || r >= DISK_OUTER) continue;\r
    vec2 footprint = vec2(max(length(dp.xy), length(dp.zw)), max(abs(a.x), abs(a.y)));\r
    if (footprint.y > 6.0) footprint = vec2(0.05, 0.3);\r
\r
    // Emitted / received frequency for gas on a circular geodesic.\r
    float ui = 1.0 / r;\r
    float omega = ui * sqrt(0.5 * ui);\r
    float emitted = (energy - omega * momentum_z) / sqrt(1.0 - 1.5 * ui);\r
    float t = camera_v - hit_delay[k] - r - log(r - 1.0);\r
    vec4 gas = diskColor(r, atan(p.y, p.x), t, 1.0 / max(emitted, 1e-3), footprint);\r
    color += transparency * gas.rgb;\r
    transparency *= 1.0 - gas.a;\r
  }\r
\r
  vec3 s = radial_dir * cos(sky_psi) + around_dir * sin(sky_psi);\r
  float spread = max(length(dFdx(s)), length(dFdy(s)));\r
  if (escaped && transparency > 0.0) {\r
    color += transparency * skyColor(s, sky_exposure / energy, clamp(spread, 1e-5, 0.4));\r
  }\r
  if (visible) frag_color.rgb = color;\r
}\r
`,W=`#version 300 es\r
// Bakes the disk's gas filaments once at start-up. x = azimuth (periodic), y = radius.\r
// Two independent patterns, in the red and green channels.\r
precision highp float;\r
uniform vec2 size;\r
out vec4 color;\r
\r
float hash(ivec2 p, int seed) {\r
  uvec3 v = uvec3(p.x, p.y, seed) * uvec3(1664525u, 22695477u, 1103515245u) + 1013904223u;\r
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;\r
  v ^= v >> 16u;\r
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;\r
  return float(v.x >> 8u) / 16777215.0;\r
}\r
\r
float noise(vec2 p, int period, int seed) {\r
  vec2 f = fract(p);\r
  ivec2 i = ivec2(floor(p));\r
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);\r
  int x0 = ((i.x % period) + period) % period;\r
  int x1 = (x0 + 1) % period;\r
  return mix(mix(hash(ivec2(x0, i.y), seed), hash(ivec2(x1, i.y), seed), f.x),\r
             mix(hash(ivec2(x0, i.y + 1), seed), hash(ivec2(x1, i.y + 1), seed), f.x), f.y);\r
}\r
\r
float filaments(vec2 uv, int seed) {\r
  float sum = 0.0;\r
  float weight = 0.0;\r
  // Filaments are long in azimuth and thin in radius; each octave is finer and longer.\r
  int nx[7] = int[7](5, 7, 10, 13, 17, 22, 28);\r
  float ny[7] = float[7](5.0, 11.0, 24.0, 50.0, 100.0, 190.0, 340.0);\r
  float a[7] = float[7](0.45, 0.65, 0.9, 1.0, 1.0, 0.8, 0.5);\r
  for (int k = 0; k < 7; ++k) {\r
    // A slight warp keeps filaments from being perfect circles.\r
    float warp = (noise(vec2(uv.x * 7.0, uv.y * 6.0), 7, seed + 90 + k) - 0.5) * 0.05;\r
    float n = noise(vec2(uv.x * float(nx[k]), (uv.y + warp) * ny[k]), nx[k], seed + k);\r
    sum += a[k] * (n - 0.5);\r
    weight += a[k] * a[k];\r
  }\r
  return clamp(0.5 + sum / sqrt(weight) * 0.95, 0.0, 1.0);\r
}\r
\r
void main() {\r
  vec2 uv = gl_FragCoord.xy / size;\r
  color = vec4(filaments(uv, 11), filaments(uv, 211), 0.0, 1.0);\r
}\r
`,Q=`#version 300 es\r
// Averages the accumulated samples, applies fades, and dithers to hide banding.\r
precision highp float;\r
uniform sampler2D accumulated;\r
uniform float brightness;\r
uniform vec3 inset;            // centre in -1..1 and relative size, zero when unused\r
uniform sampler2D inset_accumulated;\r
out vec4 color;\r
\r
/** Wide blur from the mip chain; the tent of taps hides its blocks. */\r
vec3 blurred(sampler2D image, vec2 uv, float level) {\r
  vec2 texel = exp2(level) / vec2(textureSize(image, 0));\r
  vec4 sum = vec4(0.0);\r
  for (int y = -2; y <= 2; ++y) {\r
    for (int x = -2; x <= 2; ++x) {\r
      vec2 p = vec2(x, y);\r
      sum += exp(-0.5 * dot(p, p)) * textureLod(image, uv + p * texel, level);\r
    }\r
  }\r
  return sum.rgb / max(sum.a, 1e-6);\r
}\r
\r
/** Picture plus lens glow, as fitted to the light that spills into the shadow in the film. */\r
vec3 developed(sampler2D image, vec2 uv) {\r
  vec4 a = textureLod(image, uv, 0.0);\r
  // Levels are given for a picture 1080 pixels high.\r
  float shift = log2(float(textureSize(image, 0).y) / 1080.0);\r
  return a.rgb / max(a.a, 1.0) + 0.03 * blurred(image, uv, max(3.0 + shift, 0.0)) +\r
      0.05 * blurred(image, uv, max(4.5 + shift, 0.0)) +\r
      0.06 * blurred(image, uv, max(5.5 + shift, 0.0));\r
}\r
\r
void main() {\r
  vec2 uv = gl_FragCoord.xy / vec2(textureSize(accumulated, 0));\r
  vec3 c = vec3(0.0);\r
  vec2 q = uv * 2.0 - 1.0 - inset.xy;\r
  if (max(abs(q.x), abs(q.y)) < inset.z) {\r
    c = developed(inset_accumulated, q / inset.z * 0.5 + 0.5);\r
  } else {\r
    c = developed(accumulated, uv);\r
  }\r
  float d = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));\r
  color = vec4(c * brightness + (d - 0.5) / 255.0, 1.0);\r
}\r
`,J=2600,Z=5,tt=[9.39048,9.38157,9.37257,9.3635,9.35435,9.34511,9.33578,9.32636,9.31686,9.30726,9.29758,9.28779,9.27791,9.26794,9.25786,9.24768,9.23739,9.227,9.2165,9.20588,9.19515,9.18431,9.17335,9.16226,9.15106,9.13972,9.12825,9.11666,9.10492,9.09305,9.08103,9.06887,9.05656,9.04409,9.03147,9.01868,9.00573,8.99261,8.97932,8.96584,8.95219,8.93834,8.9243,8.91006,8.89561,8.88095,8.86608,8.85097,8.83564,8.82007,8.80425,8.78818,8.77184,8.75524,8.73835,8.72118,8.7037,8.68591,8.6678,8.64936,8.63057,8.61142,8.59189,8.57198,8.55166,8.53092,8.50974,8.48811,8.46599,8.44338,8.42024,8.39655,8.37229,8.34743,8.32193,8.29576,8.26889,8.24128,8.21289,8.18366,8.15356,8.12252,8.09049,8.05739,8.02317,7.98773,7.95099,7.91284,7.87319,7.83189,7.78882,7.74381,7.69668,7.64721,7.59517,7.54027,7.48218,7.42051,7.35479,7.28444,7.20876,7.12688,7.0377,7.01377,6.99934,6.985,6.97075,6.9566,6.94254,6.92857,6.91469,6.9009,6.8872,6.87358,6.86004,6.84658,6.8332,6.81989,6.80666,6.79349,6.7804,6.76736,6.75438,6.74146,6.7286,6.71578,6.70301,6.69028,6.67758,6.66493,6.6523,6.63969,6.62711,6.61454,6.60199,6.58944,6.5769,6.56435,6.5518,6.53924,6.52667,6.51407,6.50145,6.4888,6.47611,6.46339,6.45062,6.4378,6.42493,6.41199,6.39899,6.38593,6.37278,6.35956,6.34625,6.33285,6.31936,6.30576,6.29205,6.27824,6.2643,6.25024,6.23604,6.22172,6.20725,6.19263,6.17785,6.16292,6.14781,6.13253,6.11707,6.10142,6.08557,6.06952,6.05326,6.03678,6.02007,6.00312,5.98593,5.96848,5.95077,5.93279,5.91452,5.89595,5.87708,5.85789,5.83837,5.8185,5.79828,5.7777,5.75679,5.73555,5.71397,5.69205,5.66976,5.6471,5.62405,5.6006,5.57674,5.55244,5.52771,5.50252,5.47685,5.44805,5.42134,5.39411,5.36633,5.338,5.30909,5.27959,5.24947,5.21872,5.18731,5.15523,5.12246,5.08897,5.05474,5.01974,4.98396,4.94737,4.90995,4.87167,4.8325,4.79242,4.7514,4.70942,4.66645,4.62246,4.57743,4.53132,4.48411,4.43577,4.38628,4.33559,4.28369,4.23055,4.17613,4.12042,4.06338,4.00499,3.94522,3.88405,3.82145,3.7574,3.69187,3.62486,3.55633,3.48627,3.41466,3.34149,3.26674,3.1904,3.11247,3.03293,2.95178,2.86901,2.78463,2.69863,2.61103,2.52181,2.431,2.33859,2.24461,2.14906,2.05198,1.95335,1.85322,1.7516,1.64852,1.544,1.43806,1.33073,1.22207,1.11205,1.00074,.88818,.7744,.65938,.54325,.42599,.30756,.18814,.06766,-.05382,-.17626,-.29948,-.42373,-.54887,-.67472,-.8014,-.92887,-1.05728,-1.18613,-1.31565,-1.44604,-1.57697,-1.70815,-1.84011,-1.97256,-2.1062,-2.23961,-2.37301,-2.50838,-2.65641,-2.79198,-2.92807,-3.06401,-3.20153,-3.33822,-3.47377,-3.6134,-3.74692,-3.88044,-4.01397,-4.14749,-4.28101,-4.41453,-4.54806,-4.68158,-4.8151,-4.94862,-5.08214,-5.21567,-5.34919,-5.48271,-5.61623,-5.74976,-5.88328,-6.0168,-6.15032,-6.28385,-6.41737,-6.55089,-6.68441,-6.81794,-6.95146,-7.08498,-7.2185,-7.35202,-7.48555,-7.61907,-7.75259,-7.88611,-8.01964,-8.15316,-8.28668,-8.4202,-8.55373,-8.68725],y=1,x=1.9983968,R=42.6412,N=11729.2641,et=-3455.636,rt=2.42*Math.PI/180,A=60,nt=1e-5,k=6e4;class it{constructor(){f(this,"tau",new Float64Array(k));f(this,"r",new Float64Array(k));f(this,"phi",new Float64Array(k));f(this,"v",new Float64Array(k));const t=Math.log(A),e=(Math.log(nt)-t)/k;let r=0,n=rt,i=A+Math.log(A-1),a=A;for(let s=0;s<k;++s){const l=Math.exp(t+(s+1)*e),h=1/Math.exp(t+(s+.5)*e),c=P(h),m=(a-l)/c;r+=m,n+=x*h*h*m,i+=(1+x*x*h*h)/(y+c)*m,this.tau[s]=r,this.r[s]=l,this.phi[s]=n,this.v[s]=i,a=l}for(let s=0;s<k;++s)this.tau[s]=N-(r-this.tau[s])*R}at(t){let e=0,r=k-1;for(t=Math.max(this.tau[0],Math.min(t,this.tau[r]));r-e>1;){const c=e+r>>1;this.tau[c]<=t?e=c:r=c}const n=this.tau[r]-this.tau[e],i=n>0?(t-this.tau[e])/n:1,a=c=>c[e]+(c[r]-c[e])*i,s=a(this.r),l=a(this.v),h=s>1?l-s-Math.log(s-1):0;return{tau:t,r:s,v:l,phi:a(this.phi),external:s>1?h*R+et:null}}}function P(o){return Math.sqrt(Math.max(y*y-(1-o)*(1+x*x*o*o),1e-14))}function U(o){const t=tt,e=Math.max(0,Math.min((o-J)/Z,t.length-1)),r=Math.min(Math.floor(e),t.length-2),n=e-r,i=u=>t[u+1]-t[u],a=u=>{if(u<=0)return i(0);if(u>=t.length-1)return i(t.length-2);const p=i(u-1),g=i(u);return p*g<=0?0:2*p*g/(p+g)},s=a(r),l=a(r+1),h=n*n,c=h*n,m=(2*c-3*h+1)*t[r]+(c-2*h+n)*s+(3*h-2*c)*t[r+1]+(c-h)*l;return N-Math.exp(m)}function O(o){const t=1/o,e=(p,g)=>-(1-t)*p[0]*g[0]+p[0]*g[1]+p[1]*g[0]+o*o*p[2]*g[2],r=P(t),n=[(1+x*x*t*t)/(y+r),-r,x*t*t],i=[1,0,0],a=Math.sqrt(y*y-(1-t)),s=n.map((p,g)=>(y*p-i[g])/a),l=[0,1,0],h=e(l,n),c=e(l,s),m=l.map((p,g)=>p+h*n[g]-c*s[g]),u=Math.sqrt(e(m,m));for(let p=0;p<3;++p)m[p]/=u;return{energy:[y,e(i,s),e(i,m)],radial:[n[1],s[1],m[1]],tangential:[o*o*n[2],o*o*s[2],o*o*m[2]]}}function at(o){const t=O(o),e=a=>{const s=Math.cos(a),l=Math.sin(a),h=t.energy[0]+s*t.energy[1]+l*t.energy[2];if(h<=0)return!0;const c=t.radial[0]-s*t.radial[1]-l*t.radial[2],m=t.tangential[0]-s*t.tangential[1]-l*t.tangential[2],u=m*m>6.75*h*h;return o>1.5?c>0&&!u:c>0||u};let r=Math.PI/2;for(;e(r)&&r<Math.PI;)r+=.01;let n=r;for(;!e(n)&&n>-Math.PI;)n-=.005;let i=n+.005;for(let a=0;a<40;++a){const s=(n+i)/2;e(s)?n=s:i=s}return n}const M={EQUIRECTANGULAR:0,OVAL:1,NARROW:2},S={skyGain:1,skyBeaming:1.2,diskContrast:.7,diskBeaming:.38};class F{constructor(t,e){f(this,"handle");f(this,"locations",new Map);this.gl=t,this.handle=t.createProgram();for(const[r,n]of[[t.VERTEX_SHADER,V],[t.FRAGMENT_SHADER,e]]){const i=t.createShader(r);if(t.shaderSource(i,n),t.compileShader(i),t.attachShader(this.handle,i),!t.getShaderParameter(i,t.COMPILE_STATUS)&&!t.isContextLost())throw new Error("Shader error: "+t.getShaderInfoLog(i))}if(t.linkProgram(this.handle),!t.getProgramParameter(this.handle,t.LINK_STATUS)&&!t.isContextLost())throw new Error("Shader link error: "+t.getProgramInfoLog(this.handle))}at(t){return this.locations.has(t)||this.locations.set(t,this.gl.getUniformLocation(this.handle,t)),this.locations.get(t)}}function st(o){return[(.5+o*.7548776662)%1-.5,(.5+o*.569840291)%1-.5]}function ot(o){return o>1.11?Math.sqrt(1-1/o):.295*Math.pow(o,.65)}class lt{constructor(t){f(this,"diskDrift",0);f(this,"gl");f(this,"plunge");f(this,"present");f(this,"noise");f(this,"sky");f(this,"main");f(this,"inset");f(this,"width",0);f(this,"height",0);this.canvas=t;const e=t.getContext("webgl2",{alpha:!1,antialias:!1,powerPreference:"high-performance"});if(!e)throw new Error("This page needs WebGL 2, which this browser does not provide.");if(!e.getExtension("EXT_color_buffer_float"))throw new Error("This page needs floating-point render targets, which this GPU does not provide.");this.gl=e,e.bindVertexArray(e.createVertexArray()),this.plunge=new F(e,Y),this.present=new F(e,Q),this.noise=this.bakeNoise(),this.sky=e.createTexture(),e.bindTexture(e.TEXTURE_2D,this.sky),e.texImage2D(e.TEXTURE_2D,0,e.RGB8,1,1,0,e.RGB,e.UNSIGNED_BYTE,new Uint8Array(3))}get maxTextureSize(){return this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE)}setSky(t){const e=this.gl;e.bindTexture(e.TEXTURE_2D,this.sky),e.texImage2D(e.TEXTURE_2D,0,e.RGB8,e.RGB,e.UNSIGNED_BYTE,t),e.generateMipmap(e.TEXTURE_2D),this.sampling(e.REPEAT,e.LINEAR_MIPMAP_LINEAR)}resize(t,e){if(t===this.width&&e===this.height)return;const r=this.gl;this.width=this.canvas.width=t,this.height=this.canvas.height=e;for(const i of[this.main,this.inset])i&&(r.deleteTexture(i.texture),r.deleteFramebuffer(i.framebuffer));const n=Math.floor(Math.log2(Math.max(t,e)))+1;this.main=this.createTarget(t,e,r.RGBA16F,n),this.inset=this.createTarget(t,e,r.RGBA16F,n)}reset(){this.main.samples=0,this.inset.samples=0}get samples(){return Math.max(this.main.samples,this.inset.samples)}render(t,e,r,n){const i=this.gl;t&&n>0&&((!e||e.scale<1)&&this.accumulate(this.main,t,r),e&&this.accumulate(this.inset,e.view,r)),i.bindFramebuffer(i.FRAMEBUFFER,null),i.viewport(0,0,this.width,this.height);const a=this.present;i.useProgram(a.handle),this.bind(a,"accumulated",0,this.main.texture),this.bind(a,"inset_accumulated",1,this.inset.texture),i.uniform1f(a.at("brightness"),t?n:0),i.uniform3f(a.at("inset"),0,e?e.y:0,e?e.scale:0),i.drawArrays(i.TRIANGLES,0,3)}accumulate(t,e,r){const n=this.gl,i=this.plunge;n.bindFramebuffer(n.FRAMEBUFFER,t.framebuffer),n.viewport(0,0,this.width,this.height),t.samples===0&&(n.clearColor(0,0,0,0),n.clear(n.COLOR_BUFFER_BIT)),n.useProgram(i.handle),this.bind(i,"sky_map",0,this.sky),this.bind(i,"disk_noise",1,this.noise);const a=O(e.camera.r);n.uniform2f(i.at("resolution"),this.width,this.height),n.uniform1i(i.at("projection"),e.projection),n.uniform1f(i.at("half_height"),e.halfHeight),n.uniform1f(i.at("pitch"),e.pitch),n.uniform2fv(i.at("look"),e.look),n.uniform1f(i.at("camera_r"),e.camera.r),n.uniform1f(i.at("camera_phi"),e.camera.phi%(2*Math.PI)),n.uniform1f(i.at("camera_v"),e.camera.v+this.diskDrift),n.uniform3fv(i.at("photon_energy"),a.energy),n.uniform3fv(i.at("photon_radial"),a.radial),n.uniform3fv(i.at("photon_tangential"),a.tangential),n.uniform1f(i.at("sky_gain"),S.skyGain),n.uniform1f(i.at("sky_beaming"),S.skyBeaming),n.uniform1f(i.at("sky_exposure"),ot(e.camera.r)),n.uniform1f(i.at("disk_contrast"),S.diskContrast),n.uniform1f(i.at("disk_beaming"),S.diskBeaming),n.enable(n.BLEND),n.blendFunc(n.ONE,n.ONE);for(let s=0;s<r;++s)n.uniform2fv(i.at("jitter"),st(t.samples++)),n.drawArrays(n.TRIANGLES,0,3);n.disable(n.BLEND),n.bindTexture(n.TEXTURE_2D,t.texture),n.generateMipmap(n.TEXTURE_2D)}bakeNoise(){const t=this.gl,e=2048,r=1024,n=this.createTarget(e,r,t.RGBA8,Math.floor(Math.log2(e))+1),i=new F(t,W);return t.bindFramebuffer(t.FRAMEBUFFER,n.framebuffer),t.viewport(0,0,e,r),t.useProgram(i.handle),t.uniform2f(i.at("size"),e,r),t.drawArrays(t.TRIANGLES,0,3),t.deleteFramebuffer(n.framebuffer),t.deleteProgram(i.handle),t.bindTexture(t.TEXTURE_2D,n.texture),t.generateMipmap(t.TEXTURE_2D),this.sampling(t.REPEAT,t.LINEAR_MIPMAP_LINEAR),n.texture}createTarget(t,e,r,n=1){const i=this.gl,a=i.createTexture();i.bindTexture(i.TEXTURE_2D,a),i.texStorage2D(i.TEXTURE_2D,n,r,t,e),this.sampling(i.CLAMP_TO_EDGE,n>1?i.LINEAR_MIPMAP_LINEAR:i.LINEAR);const s=i.createFramebuffer();return i.bindFramebuffer(i.FRAMEBUFFER,s),i.framebufferTexture2D(i.FRAMEBUFFER,i.COLOR_ATTACHMENT0,i.TEXTURE_2D,a,0),{texture:a,framebuffer:s,samples:0}}sampling(t,e){const r=this.gl;r.texParameteri(r.TEXTURE_2D,r.TEXTURE_WRAP_S,t),r.texParameteri(r.TEXTURE_2D,r.TEXTURE_WRAP_T,r.CLAMP_TO_EDGE),r.texParameteri(r.TEXTURE_2D,r.TEXTURE_MIN_FILTER,e),r.texParameteri(r.TEXTURE_2D,r.TEXTURE_MAG_FILTER,r.LINEAR)}bind(t,e,r,n){const i=this.gl;i.activeTexture(i.TEXTURE0+r),i.bindTexture(i.TEXTURE_2D,n),i.uniform1i(t.at(e),r)}}const L=3e4/1001,w=259.5,T=[{start:0,title:"The plunge"},{start:66.6,title:"What is happening?"},{start:87.2,title:"The entire sky"},{start:144.8,title:"Photon rings up close"},{start:196,title:"The plunge, wide view"}],ht=3900,ct=25,D=[{first:250,last:1974,fadeIn:[252,336],fadeOut:[1952,1972],offset:2363,projection:M.EQUIRECTANGULAR,zoom:1.92,tilt:[0,.66,1.99,3.82,5.9,8.66,11.67,14.71,17.86,20.98,24.07,26.77,28.79,30.59,32]},{first:2612,last:4334,fadeIn:[2612,2650],fadeOut:[4314,4334],offset:0,projection:M.OVAL,zoom:1},{first:4430,last:5845,fadeIn:[4430,4458],fadeOut:[5806,5842],offset:-1585,projection:M.EQUIRECTANGULAR,zoom:1.2},{first:5882,last:7608,fadeIn:[5882,5960],fadeOut:[7576,7606],offset:-3264,projection:M.EQUIRECTANGULAR,zoom:1.6,tilt:[0,.57,1.65,2.98,4.55,6.7,9.02,11.46,13.95,16.36,18.75,20.83,22.38,23.67,24.8]}],B=[4692.5,4725],ft=Math.atan(Math.tan(5*Math.PI/180)*9/16),b=(o,t,e,...r)=>({start:o,end:t,lines:r,x:960,y:e,size:53,leading:76,card:!0}),v=(o,t,e,r,...n)=>({start:o,end:t,lines:n,x:e,y:r,size:31.5,leading:42}),dt=[b(1,7.6,500,"Have you ever *wondered* what it would","look like to fly into a *black hole*?"),b(67,70.9,500,"So, *what* is happening here?"),b(71.3,78,500,"This is a *simulation* of a flight into","a *supermassive* black hole surrounded","by a hot, glowing *disk* of gas."),b(78.7,86.3,500,"The thin inner circle is called the *photon ring*.","It’s an image produced by *light* that has orbited","the *black hole* one or more times before escaping."),{...v(87.9,92.3,960,116,"This oval, centered on the camera’s direction","of travel, shows the entire simulated sky."),size:40,leading:56},v(94.4,102,316,888,"For the camera, time slows compared","to that of a faraway observer."),v(94.4,102,1658,820,"Camera position and orientation","relative to the black hole"),v(102.5,108,960,120,"The camera is aiming at the photon ring’s","far side. It’s now moving so fast that","the simulation slows for a better view."),v(110.8,116,960,896,"The camera’s speed causes light sources","directly ahead to brighten greatly."),v(117,123,960,896,"The camera begins its 10-minute plunge","to the event horizon."),v(126.7,131.6,960,896,"The camera hits the event horizon ..."),{...v(129.75,131.6,960,938,"NOW."),size:44},v(132,137.6,960,896,"Light from the outside universe","still shines in, but can never leave."),v(139,144.2,960,896,"The camera is destroyed.","Microseconds later, it reaches the singularity."),{...v(145.7,150.7,960,279,"A closer view shows just how layered","and intricate the photon ring is."),size:40,leading:52},v(164.9,170,960,898,"Each band is a distorted image of the gas disk","layered between the background sky."),v(170.9,176.1,960,898,"Successive bands are thinner, produced by","photons that have taken an additional trip around","the black hole before reaching the camera."),v(186.9,194.3,960,898,"Due to the camera’s speed, the entire sky appears to shift","progressively forward. The sky is shrinking before our eyes."),v(205.8,210.6,960,120,"On a typical laptop, computing NASA’s original","would have taken more than a decade."),v(210.9,216.6,960,120,"The Discover supercomputer at","NASA’s Goddard Space Flight Center","performed the feat in 5 days ..."),v(217.4,221.8,960,896,"... using only 0.3% of its processing power."),{...b(254.6,259.3,440,"Recreated in real time from the *geodesic equations*","after “Plunge Into a Black Hole”","NASA’s Goddard Space Flight Center / J. Schnittman and B. Powell"),size:40}],ut=1.35,mt=1/Math.sqrt(2*5**3);function pt(o,t){const e=U(o+.5)-U(o-.5),r=x/(t*t);return(ut+r/mt)*e*L/R}const z=(o,[t,e])=>Math.max(0,Math.min((o-t)/(e-t),1)),G=o=>o*o*(3-2*o);function gt(o,t){if(!o.tilt)return 0;const e=Math.max(0,Math.min((t-ht)/ct,o.tilt.length-1.001)),r=Math.floor(e);return(o.tilt[r]+(o.tilt[r+1]-o.tilt[r])*(e-r))*Math.PI/180}function vt(o,t){const e=o*L,r=D.find(l=>e>=l.first&&e<l.last);if(!r)return{view:null,inset:null,brightness:0,annotated:!1,gasRate:0};const n=e+r.offset,i=t.at(U(n)),a={projection:r.projection,halfHeight:Math.PI/r.zoom*9/16,pitch:gt(r,e+r.offset),look:[0,0],camera:i};let s=null;if(r===D[2]&&e>B[0]){const l=at(i.r),h=z(e,B);s={view:{projection:M.NARROW,halfHeight:ft,pitch:l,look:[0,0],camera:i},scale:h,y:l/a.halfHeight*(1-h)}}return{view:a,inset:s,brightness:G(z(e,r.fadeIn))*(1-G(z(e,r.fadeOut))),annotated:r===D[1],gasRate:pt(n,i.r)}}const I='Outfit, "Segoe UI", sans-serif',q=.55,_={x:1725,y:933,left:1467,top:812,width:453,height:241},yt=[[103,5.25],[103.5,5.75],[104,6.25],[104.5,7.5],[105,9.5],[105.5,12.75],[106,18],[106.5,27.5],[107,42.25],[107.5,52.5],[108,52.75]],E=o=>Math.max(0,Math.min(o,1));function xt(o){if(o===null||o>=359999)return"99:99:99.9999";const t=Math.max(o,0),e=n=>Math.floor(n).toString().padStart(2,"0"),r=Math.min(Math.floor(t%60*1e4)/1e4,59.9999);return`${e(t/3600)}:${e(t/60%60)}:${r.toFixed(4).padStart(7," ")}`}class wt{constructor(t,e){f(this,"context");f(this,"path",[]);this.canvas=t,this.context=t.getContext("2d");let r=e.at(-1e9).tau;const n=e.at(1e9).tau;for(;r<n-.001;){const i=e.at(r);this.path.push({tau:r,x:i.r*Math.cos(i.phi),y:i.r*Math.sin(i.phi)});const a=Math.hypot(P(1/i.r),x/i.r);r+=R*Math.min(.0375*Math.max(i.r/2,.2),i.r*.25)/a}}resize(t,e){(this.canvas.width!==t||this.canvas.height!==e)&&(this.canvas.width=t,this.canvas.height=e)}draw(t,e,r){const n=this.context;if(n.setTransform(1,0,0,1,0,0),n.clearRect(0,0,this.canvas.width,this.canvas.height),n.scale(this.canvas.width/1920,this.canvas.height/1080),!!r){if(e.annotated&&e.view){const i=E((t-94.2)/.7)*e.brightness;i>0&&(this.drawClocks(e,i),this.drawMap(t,e,i))}for(const i of dt)t>i.start&&t<i.end&&this.drawCaption(i,t)}}drawCaption(t,e){const r=this.context,{start:n,end:i,card:a}=t;if(r.save(),r.globalAlpha=Math.min(E((e-n)/q),E((i-e)/q)),r.fillStyle="#fff",r.textBaseline="middle",r.textAlign="left",a||(r.shadowColor="rgba(0, 0, 0, 0.9)",r.shadowBlur=6,r.shadowOffsetX=r.shadowOffsetY=2*this.canvas.width/1920),r.translate(t.x,t.y),a){r.letterSpacing="1.6px";const s=1+.045*(e-n)/(i-n);r.scale(s,s)}t.lines.forEach((s,l)=>{const h=s.split("*").map((u,p)=>({text:u,font:p%2?`700 ${t.size*1.2}px ${I}`:`${a?400:500} ${t.size}px ${I}`}));let c=0;for(const u of h)r.font=u.font,c+=r.measureText(u.text).width;let m=-c/2;for(const u of h)r.font=u.font,r.fillText(u.text,m,l*t.leading),m+=r.measureText(u.text).width}),r.restore()}drawClocks(t,e){const r=this.context,n=t.view.camera;r.save(),r.globalAlpha=e,r.textBaseline="middle",r.textAlign="left",[["Camera time",n.tau],["External time",n.external]].forEach(([i,a],s)=>{const l=982+42*s;r.font=`300 26px ${I}`,r.fillStyle="#e8e8e8",r.fillText(i,68,l),r.fillStyle="#a4a4a4";let h=s?234:230;for(const c of xt(a)){const m=c===":"||c==="."?7:14.6;r.fillText(c,h+(m-r.measureText(c).width)/2,l+1),h+=m}}),r.restore()}drawMap(t,e,r){const n=this.context,i=e.view.camera,a=kt(t);n.save(),n.globalAlpha=r,n.save(),n.beginPath(),n.rect(_.left,_.top,_.width,_.height),n.clip(),n.translate(_.x,_.y),n.fillStyle="#ff8c1a",n.shadowColor="#ff6a00",n.shadowBlur=5;for(const u of[-1,1]){const p=u*3*a;n.fillRect(p,-1.6,u*9.5*a,3.2)}n.shadowBlur=0,n.strokeStyle="#fff4c2",n.lineWidth=a>20?2.4:1.2,n.beginPath(),n.arc(0,0,2*a,0,2*Math.PI),n.stroke(),n.strokeStyle="#fff",n.lineWidth=.9,n.beginPath(),n.arc(0,0,a,0,2*Math.PI),n.stroke(),n.fillStyle="rgba(255, 255, 255, 0.75)";for(const u of this.path){if(u.tau>i.tau)break;const p=u.x*a,g=-u.y*a;p>-260&&p<200&&Math.abs(g)<125&&n.fillRect(p-.55,g-.55,1.1,1.1)}n.restore(),n.translate(_.x,_.y);const s=Math.min(E((t-107.7)/.6),E((115.4-t)/.6));s>0&&(n.globalAlpha=r*s,n.fillStyle="#fff0b8",this.arcText("Photon ring",2*a+14,!1),n.globalAlpha=r*s*E((t-108.6)/.6),n.fillStyle="#fff",this.arcText("Event horizon",a+21,!0),n.globalAlpha=r);const l=-P(1/i.r),h=x/i.r,c=Math.cos(i.phi),m=Math.sin(i.phi);n.translate(i.r*c*a,-i.r*m*a),n.rotate(-Math.atan2(l*m+h*c,l*c-h*m)),n.fillStyle="#fff",n.fillRect(-15,-5,24,10),n.beginPath(),n.moveTo(9,-1.5),n.lineTo(15,-5),n.lineTo(15,5),n.lineTo(9,1.5),n.fill(),n.restore()}arcText(t,e,r){const n=this.context;n.save(),n.font=`300 27px ${I}`,n.textAlign="center",n.textBaseline="middle";const i=[...t].map(s=>n.measureText(s).width);let a=-i.reduce((s,l)=>s+l,0)/2/e;[...t].forEach((s,l)=>{a+=i[l]/2/e,n.save(),n.rotate(r?-a:a),n.fillText(s,0,r?e:-e),n.restore(),a+=i[l]/2/e}),n.restore()}}function kt(o){const t=yt;if(o<=t[0][0])return t[0][1];for(let e=1;e<t.length;++e)if(o<t[e][0]){const r=(o-t[e-1][0])/(t[e][0]-t[e-1][0]);return t[e-1][1]*Math.pow(t[e][1]/t[e-1][1],r)}return t[t.length-1][1]}const _t=299792.458,Et=64,Tt=52,bt=4,C=4,d=o=>document.getElementById(o);function X(o){d("message").textContent=o,d("message").hidden=!1,d("loading").hidden=!0}class Mt{constructor(){f(this,"trajectory",new it);f(this,"renderer",new lt(d("picture")));f(this,"overlay",new wt(d("overlay"),this.trajectory));f(this,"time",0);f(this,"playing",!1);f(this,"intro",!0);f(this,"captions",!0);f(this,"swirl",!matchMedia("(prefers-reduced-motion: reduce)").matches);f(this,"homing",null);f(this,"look",{wide:[0,0],close:[0,0]});f(this,"dirty",!0);f(this,"lastTick",0);f(this,"samples",2);f(this,"scale",1);f(this,"pace",1e3/60);f(this,"lastChange",0);f(this,"idleTimer",0);const t=parseFloat(new URLSearchParams(location.search).get("t")??"");t>=0&&(this.time=Math.min(t,w),this.intro=!1),this.bindControls(),new ResizeObserver(()=>{this.dirty=!0}).observe(d("stage"))}async load(){const t=this.renderer.maxTextureSize<8192||matchMedia("(max-width: 720px)").matches,[e]=await Promise.all([fetch(`/black-hole/plunge/sky_${t?4:8}k.webp`).then(async r=>{if(!r.ok)throw new Error(`The sky map could not be loaded (HTTP ${r.status}).`);return createImageBitmap(await r.blob(),{colorSpaceConversion:"none"})}),this.loadFont()]);this.renderer.setSky(e),e.close(),d("loading").hidden=!0,d("intro").hidden=!this.intro,this.dirty=!0,requestAnimationFrame(r=>this.tick(r))}async loadFont(){try{const t="/black-hole/plunge/outfit.woff2",e=new FontFace("Outfit",`url(${t})`,{weight:"100 900"});document.fonts.add(await e.load())}catch{}}leaveIntro(){this.intro=!1,d("intro").hidden=!0}setPlaying(t){this.leaveIntro(),t&&this.time>=w-.05&&(this.time=0),this.playing=t,this.dirty=!0,this.lastChange=performance.now(),d("play").textContent=t?"Pause":"Play",d("play").setAttribute("aria-label",t?"Pause":"Play"),this.wake()}seek(t){this.leaveIntro(),this.renderer.diskDrift=0,this.time=Math.max(0,Math.min(t,w)),this.dirty=!0}moment(t){const e=vt(t,this.trajectory);return e.view&&(e.view.look=this.look.wide),e.inset&&(e.inset.view.look=this.look.close),e}turn(t,e){const{view:r,inset:n}=this.moment(this.time);if(!r)return;this.homing=null;const i=n!==null&&n.scale>.5,a=i?this.look.close:this.look.wide,s=2*(i?n.view.halfHeight:r.halfHeight),l=a[0]+t*s*(i?1:16/9);a[0]=Math.atan2(Math.sin(l),Math.cos(l)),a[1]=Math.max(-Math.PI/2,Math.min(a[1]+e*s,Math.PI/2)),this.lookChanged()}lookAhead(){if(this.homing)return;const{wide:t,close:e}=this.look,r=Math.max(Math.hypot(...t),Math.hypot(...e));if(r===0)return;const i=matchMedia("(prefers-reduced-motion: reduce)").matches?0:Math.min(500+350*r,1400);this.homing={wide:[...t],close:[...e],duration:i,progress:0},this.lookChanged()}swingBack(t){const e=this.homing;if(!e)return;e.progress=e.duration>0?Math.min(e.progress+t/e.duration,1):1;const r=e.progress,n=1-r*r*r*(r*(6*r-15)+10);for(const i of["wide","close"])for(const a of[0,1])this.look[i][a]=r<1?e[i][a]*n:0;r===1&&(this.homing=null),this.lookChanged()}lookChanged(){d("recenter").hidden=this.homing!==null||[...this.look.wide,...this.look.close].every(t=>t===0),this.dirty=!0}bindLook(t){const e=d("stage");let r=null,n=0;e.addEventListener("pointerdown",i=>{i.button!==0||r||(r=i,n=0,e.setPointerCapture(i.pointerId))}),e.addEventListener("pointermove",i=>{if(!r||i.pointerId!==r.pointerId)return;const a=i.clientX-r.clientX,s=i.clientY-r.clientY;if(n<C){if(n=Math.hypot(a,s),n<C)return;e.classList.add("dragging")}const l=e.getBoundingClientRect();this.turn(-a/l.width,s/l.height),r=i});for(const i of["pointerup","pointercancel"])e.addEventListener(i,a=>{!r||a.pointerId!==r.pointerId||(r=null,e.classList.remove("dragging"),i==="pointerup"&&n<C&&t())})}tick(t){const e=t-this.lastTick;this.lastTick=t,this.playing&&(this.time+=Math.min(e,100)/1e3,this.dirty=!0,this.time>=w&&(this.time=w,this.setPlaying(!1)));const r=!this.playing&&this.swirl;if(r){const i=this.intro?bt:this.moment(this.time).gasRate;this.renderer.diskDrift+=Math.min(e,100)/1e3*i}const n=this.playing||r||this.homing!==null;this.swingBack(Math.min(e,100)),n&&this.adapt(e,t),this.draw(n?this.samples:2,n?this.scale:1,r),requestAnimationFrame(i=>this.tick(i))}adapt(t,e){if(!(t>250)&&(this.pace+=(t-this.pace)*.08,!(e-this.lastChange<900))){if(this.pace>24)if(this.samples>1)this.samples=Math.ceil(this.samples/2);else if(this.scale>.5)this.scale=Math.max(this.scale*.8,.5);else return;else if(this.pace<17.6)if(this.scale<1)this.scale=Math.min(this.scale*1.25,1);else if(this.samples<6)this.samples+=1;else return;else return;this.lastChange=e}}draw(t,e,r){var l;const n=d("stage").getBoundingClientRect(),i=Math.max(Math.round(n.width*devicePixelRatio),16),a=Math.max(Math.round(n.height*devicePixelRatio),9),s=this.moment(this.intro?Tt:this.time);if(this.dirty)this.renderer.resize(Math.round(i*e),Math.round(a*e)),this.renderer.reset(),this.overlay.resize(i,a),this.overlay.draw(this.time,s,this.captions&&!this.intro),this.updatePanel(((l=s.view)==null?void 0:l.camera)??null),this.dirty=!1;else if(s.view){if(r)this.renderer.resize(Math.round(i*e),Math.round(a*e)),this.renderer.reset();else if(this.renderer.samples>=Et)return}else return;this.renderer.render(s.view,s.inset,t,s.brightness)}updatePanel(t){const e=r=>`${Math.floor(r/60)}:${Math.floor(r%60).toString().padStart(2,"0")}`;d("scrub").value=this.time.toString(),d("scrub").setAttribute("aria-valuetext",e(this.time)),d("time").textContent=`${e(this.time)} / ${e(w)}`,T.forEach((r,n)=>{var s;const i=((s=T[n+1])==null?void 0:s.start)??w,a=Math.max(0,Math.min((this.time-r.start)/(i-r.start),1));d("chapters").children[n].style.setProperty("--fill",`${a*100}%`),this.time>=r.start&&(d("chapter").textContent=r.title)}),d("readout").hidden||this.updateReadout(t)}updateReadout(t){const e=(l,h)=>{d(l).textContent=h};if(!t){for(const l of["radius","speed","dilation","blueshift","left"])e(`ro_${l}`,"–");return}const{r}=t,n=r*R*_t;e("ro_radius",n>1e6?`${(n/1e6).toFixed(1)} million km`:`${Math.round(n/1e3)} thousand km`);const i=r>1;e("ro_speed",i?`${(100*Math.sqrt(1-(1-1/r)/(y*y))).toFixed(1)}% of light`:"inside the horizon"),e("ro_dilation",i?`${(y/(1-1/r)).toFixed(2)} ×`:"∞");const{energy:a}=O(r);e("ro_blueshift",`${(1/(a[0]-Math.hypot(a[1],a[2]))).toFixed(2)} ×`);const s=N-t.tau;e("ro_left",s>90?`${(s/60).toFixed(1)} min`:`${s.toFixed(s>1?1:4)} s`)}bindControls(){const t=d("scrub");t.max=w.toString(),t.addEventListener("input",()=>this.seek(parseFloat(t.value))),T.forEach((l,h)=>{var m;const c=document.createElement("div");c.style.flex=`${(((m=T[h+1])==null?void 0:m.start)??w)-l.start}`,d("chapters").append(c)});const e=()=>this.setPlaying(!this.playing),r=()=>{this.captions=!this.captions,d("captions").setAttribute("aria-pressed",`${this.captions}`),this.dirty=!0},n=()=>{d("readout").hidden=!d("readout").hidden,d("data").setAttribute("aria-pressed",`${!d("readout").hidden}`),this.dirty=!0},i=()=>d("swirl").setAttribute("aria-pressed",`${this.swirl}`),a=()=>{this.swirl=!this.swirl,i(),this.dirty=!0};i();const s=()=>{var l,h;document.fullscreenElement?document.exitFullscreen():(h=(l=document.documentElement).requestFullscreen)==null||h.call(l).catch(()=>{})};d("play").addEventListener("click",e),d("begin").addEventListener("click",e),this.bindLook(e),d("recenter").addEventListener("click",()=>this.lookAhead()),d("captions").addEventListener("click",r),d("swirl").addEventListener("click",a),d("data").addEventListener("click",n),d("fullscreen").addEventListener("click",s),window.addEventListener("keydown",l=>{var p,g;if(l.ctrlKey||l.metaKey||l.altKey)return;const h=(g=(p=l.target).closest)==null?void 0:g.call(p,"button, summary, a"),c={r:()=>this.lookAhead()," ":e,k:e,c:r,g:a,i:n,f:s,ArrowLeft:()=>this.seek(this.time-5),ArrowRight:()=>this.seek(this.time+5),",":()=>this.step(-1),".":()=>this.step(1),Home:()=>this.seek(0),End:()=>this.seek(w)};T.forEach(($,j)=>{c[`${j+1}`]=()=>this.seek($.start)});const m={ArrowLeft:()=>this.turn(-.03,0),ArrowRight:()=>this.turn(.03,0),ArrowUp:()=>this.turn(0,.05),ArrowDown:()=>this.turn(0,-.05)},u=l.shiftKey&&m[l.key]||c[l.key];!u||l.key===" "&&h||(l.preventDefault(),u(),this.wake())});for(const l of["pointermove","pointerdown","focusin"])window.addEventListener(l,()=>this.wake())}step(t){this.setPlaying(!1),this.seek((Math.round(this.time*L)+t)/L)}wake(){document.body.classList.remove("idle"),clearTimeout(this.idleTimer),this.idleTimer=window.setTimeout(()=>{this.intro||document.body.classList.add("idle")},2600)}still(t,e,r,n,i){this.setPlaying(!1),this.time=t,this.renderer.diskDrift=0;const a=this.moment(t);this.renderer.resize(e,r),this.renderer.reset(),this.renderer.render(a.view,a.inset,n,a.brightness),this.overlay.resize(e,r),this.overlay.draw(t,a,i)}}try{new Mt().load().catch(t=>X(t.message))}catch(o){X(o.message)}
