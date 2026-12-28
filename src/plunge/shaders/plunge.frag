#version 300 es
/**
 * Traces one light ray per pixel backwards from a free-falling camera, inside or outside
 * the horizon. Units: horizon radius = 1, G = c = 1, u = 1/r.
 *
 * In a Schwarzschild geometry every ray stays in a plane through the hole, and in that
 * plane it obeys  u'' = -u + 3/2 u²,  where ' is the derivative with respect to the angle
 * swept around the hole. This equation has no singularity at the horizon. The disk and
 * the ray's plane meet every half turn, at angles that are known in advance, so each disk
 * image (direct, secondary, photon rings...) is found exactly rather than by marching.
 */
precision highp float;
precision highp sampler2D;

uniform vec2 resolution;
uniform vec2 jitter;
uniform int projection;       // 0: equirectangular crop, 1: all-sky oval, 2: narrow lens
uniform float half_height;    // half of the vertical field of view, radians
uniform float pitch;          // height of the window's centre, radians above the direction of travel

uniform vec2 look;            // free look: yaw to the right and pitch up, radians

uniform float camera_r;
uniform float camera_phi;
uniform float camera_v;
uniform vec3 photon_energy;
uniform vec3 photon_radial;
uniform vec3 photon_tangential;

uniform sampler2D sky_map;
uniform sampler2D disk_noise;
uniform float sky_gain;
uniform float sky_beaming;
uniform float sky_exposure;
uniform float disk_contrast;
uniform float disk_beaming;

layout(location = 0) out vec4 frag_color;

const float PI = 3.14159265358979;
const float U_SKY = 1.0 / 512.0;   // the star sphere sits 512 horizon radii away
const float DISK_INNER = 3.0;      // innermost stable circular orbit
const float DISK_OUTER = 12.5;     // 156 million km
const int MAX_HITS = 5;
const vec3 OVAL_BACKGROUND = vec3(19.5) / 255.0;

float acceleration(float u) { return u * (1.5 * u - 1.0); }

float hermite(float a, float da, float b, float db, float t) {
  float t2 = t * t;
  float t3 = t2 * t;
  return (2.0 * t3 - 3.0 * t2 + 1.0) * a + (t3 - 2.0 * t2 + t) * da +
      (3.0 * t2 - 2.0 * t3) * b + (t3 - t2) * db;
}

/** Eddington-Finkelstein time elapsed per radian swept. beta = 1 / impact parameter. */
float timeRate(float u, float w, float beta) {
  return w < 0.0 ? 1.0 / (beta - w) : (beta + w) / max((1.0 - u) * u * u, 1e-6);
}

/**
 * Heat ramp for the gas, against a logarithmic brightness level: 0 is black, 1 is white.
 * Sampled from NASA's rendering, where level is the mean of the three channels.
 */
vec3 gasColor(float level) {
  const vec3 RAMP[14] = vec3[14](
      vec3(0, 0, 0), vec3(48, 6, 6), vec3(105, 5, 5), vec3(163, 9, 4), vec3(207, 34, 6),
      vec3(246, 73, 8), vec3(255, 117, 14), vec3(255, 159, 28), vec3(255, 189, 56),
      vec3(255, 212, 90), vec3(255, 232, 126), vec3(255, 249, 164), vec3(255, 255, 206),
      vec3(255, 255, 255));
  float x = clamp(level, 0.0, 1.0) * 13.0;
  int i = min(int(x), 12);
  return mix(RAMP[i], RAMP[i + 1], x - float(i)) / 255.0;
}

/** Brightness level of the gas at radius r, for a camera that sees no frequency shift. */
float gasLevel(float r) {
  const float LEVEL[20] = float[20](
      0.04, 0.44, 0.59, 0.62, 0.61, 0.58, 0.54, 0.50, 0.46, 0.41, 0.35, 0.27, 0.20, 0.15,
      0.115, 0.08, 0.055, 0.04, 0.02, 0.0);
  float x = clamp((r - DISK_INNER) * 2.0, 0.0, 18.999);
  int i = int(x);
  return mix(LEVEL[i], LEVEL[i + 1], x - float(i));
}

/** Colour (premultiplied) and opacity of the disk where a ray crosses it. */
vec4 diskColor(float r, float phi, float t, float shift, vec2 footprint) {
  if (r <= DISK_INNER || r >= DISK_OUTER) return vec4(0.0);
  // The gas moves on circular geodesics, so the pattern shears. Two patterns, each
  // sheared for a limited time, cross-fade so that it never winds up indefinitely.
  const float LIFETIME = 56.0;
  float omega = inversesqrt(2.0 * r * r * r);
  float y = (r - DISK_INNER) / (DISK_OUTER - DISK_INNER);
  // Filaments thinner than a pixel must be averaged after colouring, not before: take a
  // few taps across the pixel, and spread their levels by the contrast that filtering lost.
  vec2 texels = footprint * vec2(2048.0 / (2.0 * PI), 1024.0 / (DISK_OUTER - DISK_INNER));
  float lod = clamp(log2(max(texels.y, texels.x * 0.25)) - 0.5, 0.0, 7.0);
  float value = 0.0;
  for (int k = 0; k < 2; ++k) {
    float cycle = t / LIFETIME + 0.5 * float(k);
    float age = fract(cycle);
    float turn = (floor(cycle) * 0.381966 + float(k) * 0.27);
    float x = (phi - omega * (age - 0.5) * LIFETIME) / (2.0 * PI) + turn;
    vec4 n = textureLod(disk_noise, vec2(x, y), lod);
    value += (k == 0 ? n.r : n.g) * (1.0 - abs(2.0 * age - 1.0));
  }
  float detail = value - 0.5;
  // The gas gets smoother and thinner outwards. Dark lanes are deeper than bright ones.
  float contrast = disk_contrast * mix(1.0, 0.12, smoothstep(4.0, 9.0, r)) *
      mix(0.55, 1.0, smoothstep(3.1, 4.0, r));
  detail *= detail < 0.0 ? 1.25 : 0.8;
  float level = gasLevel(r) + contrast * detail + disk_beaming * (log(max(shift, 0.8)) + 0.28 * log(min(shift / 0.8, 1.0))) - 0.04;
  level += mix(-0.1, 0.16, smoothstep(10.5, 5.5, r)) * log(max(shift / 1.4, 1.0));
  float base = level - gasLevel(r);
  float lost = contrast * 0.16 * smoothstep(0.0, 5.0, lod);
  vec4 sum = vec4(0.0);
  for (int j = -2; j <= 2; ++j) {
    float rj = r + 0.22 * float(j) * footprint.y;
    float spread = lost * (float((j * 2 + 9) % 5) - 2.0) * 0.8;
    float alpha = smoothstep(DISK_INNER, 3.25, rj) * smoothstep(DISK_OUTER, 10.8, rj);
    sum += vec4(gasColor(gasLevel(rj) + base + spread) * alpha, alpha);
  }
  return sum / 5.0;
}

vec3 skyColor(vec3 p, float shift, float footprint) {
  // Disk plane = celestial equator of NASA's Deep Star Maps.
  vec3 d = p * vec3(-1.0, 1.0, -1.0);
  float lon = atan(d.y, d.x);
  float lat = asin(clamp(d.z, -1.0, 1.0));
  float size = float(textureSize(sky_map, 0).x);
  float lod = max(log2(footprint * size / (2.0 * PI)) - 0.35, 0.0);
  vec3 c = textureLod(sky_map, vec2(0.5 - lon / (2.0 * PI), 0.5 - lat / PI), lod).rgb;
  c *= c * sky_gain * pow(shift, sky_beaming);
  // Display curve fitted to the film.
  c = 2.6 * pow(c, vec3(0.65));
  return max(c / (1.0 + 0.5 * c) - 0.018, 0.0);
}

/** Turns a view direction (x forward, y right, z up) by the viewer's free look. */
vec3 turn(vec3 n) {
  vec2 c = cos(look);
  vec2 s = sin(look);
  n = vec3(n.x * c.y - n.z * s.y, n.y, n.x * s.y + n.z * c.y);
  return vec3(n.x * c.x - n.y * s.x, n.x * s.x + n.y * c.x, n.z);
}

void main() {
  frag_color = vec4(0.0, 0.0, 0.0, 1.0);
  vec2 q = (gl_FragCoord.xy + jitter) / resolution * 2.0 - 1.0;
  float aspect = resolution.x / resolution.y;
  bool visible = true;

  // View direction: x forward, y right, z up.
  vec3 n;
  if (projection == 1) {
    float c = sqrt(max(1.0 - q.y * q.y, 1e-9));
    if (abs(q.x) >= c) {
      frag_color.rgb = OVAL_BACKGROUND;
      visible = false;
    }
    float lon = PI * clamp(q.x / c, -1.0, 1.0);
    n = turn(vec3(c * cos(lon), c * sin(lon), q.y));
  } else if (projection == 2) {
    // The film's close-up is a square window stretched to 16:9, whose height closes in as
    // it rises, following the sky as it shrinks.
    float cp = cos(pitch);
    float sp = sin(pitch);
    n = turn(normalize(vec3(1.0, q * vec2(1.0, cp) * tan(half_height))));
    n = vec3(n.x * cp - n.z * sp, n.y, n.x * sp + n.z * cp);
  } else {
    float lon = q.x * aspect * half_height;
    // As in the film, the window slides over the flat map: raising it is not a rotation.
    float lat = pitch + q.y * half_height;
    n = turn(vec3(cos(lat) * cos(lon), cos(lat) * sin(lon), sin(lat)));
  }
  // Photon arriving from direction n (see cameraFrame in trajectory.ts).
  float energy = photon_energy.x + dot(n.xz, photon_energy.yz);
  float radial = photon_radial.x - dot(n.xz, photon_radial.yz);
  // Direction in which the ray goes around the hole, traced backwards.
  vec2 around = vec2(dot(n.xz, photon_tangential.yz) - photon_tangential.x, n.y * camera_r);
  float l = max(length(around), 1e-6);
  around /= l;

  float cphi = cos(camera_phi);
  float sphi = sin(camera_phi);
  vec3 radial_dir = vec3(cphi, 0.0, sphi);
  vec3 around_dir = vec3(-sphi * around.x, around.y, cphi * around.x);
  float beta = energy / l;
  float momentum_z = -l * around.y * cphi;

  float u = 1.0 / camera_r;
  float w = radial / l;
  float psi = 0.0;
  float delay = 0.0;
  float next_hit = mod(atan(-sphi, cphi * around.x), PI);
  float hit_r[MAX_HITS];
  float hit_psi[MAX_HITS];
  float hit_delay[MAX_HITS];
  int hits = 0;
  for (int k = 0; k < MAX_HITS; ++k) { hit_r[k] = 0.0; hit_psi[k] = 0.0; hit_delay[k] = 0.0; }
  bool escaped = false;
  float sky_psi = 0.0;

  // Rays with no energy at infinity never came from our universe: black.
  if (visible && energy > 0.0) {
    for (int i = 0; i < 260; ++i) {
      float h = min(0.11, 0.22 * inversesqrt(1.0 + u));
      float k1 = w;                  float l1 = acceleration(u);
      float k2 = w + 0.5 * h * l1;   float l2 = acceleration(u + 0.5 * h * k1);
      float k3 = w + 0.5 * h * l2;   float l3 = acceleration(u + 0.5 * h * k2);
      float k4 = w + h * l3;         float l4 = acceleration(u + h * k3);
      float un = u + h / 6.0 * (k1 + 2.0 * k2 + 2.0 * k3 + k4);
      float wn = w + h / 6.0 * (l1 + 2.0 * l2 + 2.0 * l3 + l4);
      // Inside the horizon u'² = 1/b² - u² + u³ is dominated by u³, and rounding would
      // swamp the 1/b² that decides the ray's fate. Recompute u' from the invariant.
      if (un > 1.0 && wn < 0.0) wn = -sqrt(beta * beta + un * un * (un - 1.0));
      float dv0 = timeRate(u, w, beta);
      float dv1 = timeRate(max(un, U_SKY), wn, beta);

      if (next_hit < psi + h) {
        float f = (next_hit - psi) / h;
        float uh = hermite(u, h * w, un, h * wn, f);
        if (uh > U_SKY && uh < 1.0 && hits < MAX_HITS) {
          hit_r[hits] = 1.0 / uh;
          hit_psi[hits] = next_hit;
          hit_delay[hits] = delay + h * f * mix(dv0, dv1, 0.5 * f);
          hits++;
        }
        next_hit += PI;
      }
      if (un < U_SKY && wn < 0.0) {
        float f = (u - U_SKY) / (u - un);
        for (int j = 0; j < 3; ++j) {
          float e = 1e-3;
          float y = hermite(u, h * w, un, h * wn, f) - U_SKY;
          float dy = (hermite(u, h * w, un, h * wn, f + e) - U_SKY - y) / e;
          f = clamp(f - y / dy, 0.0, 1.0);
        }
        sky_psi = psi + f * h;
        escaped = true;
        break;
      }
      if (un > 1.0 && wn > 0.0) break;
      delay += 0.5 * h * (dv0 + dv1);
      u = un;
      w = wn;
      psi += h;
    }
  }

  vec3 color = vec3(0.0);
  float transparency = 1.0;
  for (int k = 0; k < MAX_HITS; ++k) {
    float r = hit_r[k];
    vec3 p = radial_dir * cos(hit_psi[k]) + around_dir * sin(hit_psi[k]);
    vec2 a = vec2(dFdx(r), dFdy(r));
    vec4 dp = vec4(dFdx(p.xy), dFdy(p.xy));
    if (k >= hits || r <= DISK_INNER || r >= DISK_OUTER) continue;
    vec2 footprint = vec2(max(length(dp.xy), length(dp.zw)), max(abs(a.x), abs(a.y)));
    if (footprint.y > 6.0) footprint = vec2(0.05, 0.3);

    // Emitted / received frequency for gas on a circular geodesic.
    float ui = 1.0 / r;
    float omega = ui * sqrt(0.5 * ui);
    float emitted = (energy - omega * momentum_z) / sqrt(1.0 - 1.5 * ui);
    float t = camera_v - hit_delay[k] - r - log(r - 1.0);
    vec4 gas = diskColor(r, atan(p.y, p.x), t, 1.0 / max(emitted, 1e-3), footprint);
    color += transparency * gas.rgb;
    transparency *= 1.0 - gas.a;
  }

  vec3 s = radial_dir * cos(sky_psi) + around_dir * sin(sky_psi);
  float spread = max(length(dFdx(s)), length(dFdy(s)));
  if (escaped && transparency > 0.0) {
    color += transparency * skyColor(s, sky_exposure / energy, clamp(spread, 1e-5, 0.4));
  }
  if (visible) frag_color.rgb = color;
}
