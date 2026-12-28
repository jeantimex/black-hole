var V=Object.defineProperty;var O=(f,r,e)=>r in f?V(f,r,{enumerable:!0,configurable:!0,writable:!0,value:e}):f[r]=e;var o=(f,r,e)=>O(f,typeof r!="symbol"?r+"":r,e);import"./modulepreload-polyfill-B5Qt9EMX.js";import{M as q,U as z,S as H,O as W}from"./orbit_panel-DHXczFSo.js";const Y=`// WGSL translation of the Black Hole Ray Tracing shader\r
//\r
// =====================================================================================\r
// PHYSICS & MATHEMATICS BACKGROUND OF THE BLACK HOLE RAYTRACER\r
// =====================================================================================\r
//\r
// 1. SCHWARZSCHILD GEOMETRY & COORDINATES\r
// -------------------------------------------------------------------------------------\r
// This shader simulates the ray tracing of light in the vicinity of a static, uncharged\r
// spherically symmetric black hole of mass M, described by the Schwarzschild metric:\r
//\r
//   ds² = -(1 - r_s / r) c² dt² + (1 - r_s / r)⁻¹ dr² + r² (dθ² + sin²θ dφ²)\r
//\r
// where:\r
//   - r_s = 2GM/c² is the Schwarzschild radius (normalized to 1.0 in this shader).\r
//   - (t, r, θ, φ) are Schwarzschild coordinates.\r
//\r
// 2. PHOTON GEODESIC EQUATIONS (LIGHT PROPAGATION)\r
// -------------------------------------------------------------------------------------\r
// Light travels along null geodesics (ds² = 0). Using the Euler-Lagrange equations, we\r
// find two constants of motion due to time-translation symmetry and rotational symmetry:\r
//   - Relativistic Energy:          E = (1 - r_s / r) dt/dλ\r
//   - Relativistic Angular Momentum: L = r² dφ/dλ (assuming equatorial plane θ = π/2)\r
//\r
// Defining the dimensionless inverse radius u = r_s / r, the geodesic equation is:\r
//\r
//   (du/dφ)² + u²(1 - u) = (r_s / b)² ≡ e²\r
//\r
// where:\r
//   - b = L/E is the impact parameter (perpendicular distance of the light ray to BH at infinity).\r
//   - e² is the inverse squared impact parameter (normalized by r_s²).\r
//\r
// 3. PHOTON CAPTURE & CRITICAL ORBIT\r
// -------------------------------------------------------------------------------------\r
// The effective potential has a maximum at r_crit = 1.5 * r_s = 3M (the photon sphere).\r
// The critical impact parameter for photon capture is:\r
//\r
//   b_crit = 3√3 / 2 * r_s ≈ 2.598 * r_s  =>  e²_crit = 4/27 ≈ 0.148148 (kMu in code)\r
//\r
//   - If e² > 4/27 (b < b_crit): The light ray crosses the photon sphere and falls\r
//     into the event horizon (u -> 1).\r
//   - If e² < 4/27 (b > b_crit): The light ray reaches a point of closest approach\r
//     (periapsis, where du/dφ = 0) and escapes back to infinity.\r
//\r
// 4. PRECOMPUTED LOOKUP FIELDS (O(1) RUNTIME INTERPOLATION)\r
// -------------------------------------------------------------------------------------\r
// Integrating the geodesic equation du/dφ at runtime for every pixel is too expensive.\r
// Instead, we precompute the integrals and store them in two lookup textures:\r
//   - ray_deflection_texture: Maps (e², u) to the total deflection angle Δφ.\r
//   - ray_inverse_radius_texture: Maps (e², φ) to the current inverse radius u.\r
//\r
// This shader decodes these coordinates, samples the textures, and reconstructs\r
// the warped geodesics instantaneously.\r
//\r
// 5. RELATIVISTIC DOPPLER EFFECT & GRAVITATIONAL REDSHIFT\r
// -------------------------------------------------------------------------------------\r
// The frequency ratio g = ν_observed / ν_emitted is given by the general relativistic\r
// projection of the photon's four-momentum p_μ onto the observer's and emitter's four-velocities:\r
//\r
//   g = (p_μ U^μ)_receiver / (p_μ U^μ)_emitter\r
//\r
//   - Gravitational Redshift: Relates to the metric coefficient √(-g_tt) = √(1 - r_s/r).\r
//   - Kinematic Doppler Shift: Relates to the relative velocity of the accretion disk gas\r
//     moving at circular Keplerian speed v = 1 / √(2r - 3) in the static frame.\r
//   - Relativistic Beaming (Aberration): Concentrates light in the direction of motion.\r
//\r
// 6. ACCRETION DISK TEMPERATURE PROFILE (SHAKURA-SUNYAEV / NOVIKOV-THORNE)\r
// -------------------------------------------------------------------------------------\r
// The accretion disk temperature profile for a thin disk in general relativity is:\r
//\r
//   T(r) ∝ r⁻³/⁴ (1 - √(3/r))¹/⁴\r
//\r
// where r = 3 (or 6M in physical units) is the Innermost Stable Circular Orbit (ISCO).\r
// Gas inside the ISCO falls rapidly into the black hole and emits negligible radiation.\r
//\r
// =====================================================================================\r
\r
struct Uniforms {\r
  camera_position: vec4<f32>,   // Observer's coordinate state: (t, r, world_theta, world_phi)\r
  p: vec3<f32>,                 // Relativistic momentum vector of the observer (3-momentum)\r
  k_s: vec4<f32>,               // Four-velocity coefficients / constants of motion of observer\r
  e_tau: vec3<f32>,             // Local observer tetrad axis: time-like direction\r
  e_w: vec3<f32>,               // Local observer tetrad axis: radial/yaw direction\r
  e_h: vec3<f32>,               // Local observer tetrad axis: pitch direction\r
  e_d: vec3<f32>,               // Local observer tetrad axis: roll/forward direction\r
  stars_orientation0: vec4<f32>, // Columns of rotation matrix for stars background orientation\r
  stars_orientation1: vec4<f32>,\r
  stars_orientation2: vec4<f32>,\r
  camera_size: vec3<f32>,       // Width, Height, Focal Length of the viewport\r
  disc_params: vec3<f32>,       // Accretion disk settings: (density, opacity, temperature)\r
  _pad: f32,\r
  exposure: f32,                // Camera exposure multiplier\r
  bloom: f32,                   // Bloom intensity factor\r
  min_stars_lod: f32,           // Minimum level-of-detail for stars mapping\r
  lensing: u32,                 // Toggle boolean for Gravitational Lensing (0 or 1)\r
  doppler: u32,                 // Toggle boolean for Relativistic Doppler effect (0 or 1)\r
  grid: u32,                    // Toggle boolean for coordinate Grid rendering (0 or 1)\r
  stars: u32,                   // Toggle boolean for background Stars rendering (0 or 1)\r
  high_contrast: u32,           // Toggle boolean for ACES Film tone mapping (0 or 1)\r
  fovY: f32,                    // Field of view in Y direction\r
  disc_particles: array<vec4<f32>, 12>, // Accretion disk density perturbation orbits\r
};\r
\r
@group(0) @binding(0) var<uniform> u_uniforms: Uniforms;\r
@group(0) @binding(1) var linear_sampler: sampler;\r
@group(0) @binding(2) var ray_deflection_texture: texture_2d<f32>;\r
@group(0) @binding(3) var ray_inverse_radius_texture: texture_2d<f32>;\r
@group(0) @binding(4) var galaxy_cube_texture: texture_cube<f32>;\r
@group(0) @binding(5) var star_cube_texture: texture_cube<f32>;\r
@group(0) @binding(6) var star_cube_texture2: texture_cube<f32>;\r
@group(0) @binding(7) var black_body_texture: texture_2d<f32>;\r
@group(0) @binding(8) var doppler_texture: texture_3d<f32>;\r
@group(0) @binding(9) var noise_texture: texture_2d<f32>;\r
@group(0) @binding(10) var nearest_sampler: sampler;\r
\r
const pi: f32 = 3.14159265359;\r
const rad: f32 = 1.0;\r
const kMu: f32 = 0.14814814814; // Critical orbit parameter e² = 4/27\r
\r
const RAY_DEFLECTION_TEXTURE_WIDTH = 512;\r
const RAY_DEFLECTION_TEXTURE_HEIGHT = 512;\r
const RAY_INVERSE_RADIUS_TEXTURE_WIDTH = 64;\r
const RAY_INVERSE_RADIUS_TEXTURE_HEIGHT = 32;\r
\r
const INNER_DISC_R = 3.0;  // Innermost stable circular orbit (ISCO) boundary (3 * r_s)\r
const OUTER_DISC_R = 12.0; // Outer physical boundary of the accretion disk\r
const NUM_DISC_PARTICLES = 12;\r
\r
struct VertexOutput {\r
  @builtin(position) Position: vec4<f32>,\r
  @location(0) view_dir: vec3<f32>,\r
};\r
\r
// Generates screen-aligned quad vertices and sets the initial direction of rays\r
// ejected from the camera lens into the relativistic observer's local coordinate frame (tetrad).\r
@vertex\r
fn vert_main(@builtin(vertex_index) VertexIndex: u32) -> VertexOutput {\r
  var out: VertexOutput;\r
  var pos = vec2<f32>(\r
    f32((VertexIndex << 1u) & 2u) - 1.0,\r
    f32(VertexIndex & 2u) - 1.0\r
  );\r
  out.Position = vec4<f32>(pos, 0.0, 1.0);\r
  out.view_dir = vec3<f32>(pos * u_uniforms.camera_size.xy, -u_uniforms.camera_size.z);\r
  return out;\r
}\r
\r
fn modulo(x: f32, y: f32) -> f32 {\r
  return x - y * floor(x / y);\r
}\r
\r
fn modulo2(x: vec2<f32>, y: vec2<f32>) -> vec2<f32> {\r
  return x - y * floor(x / y);\r
}\r
\r
// Maps the orbit parameter e² (inverse squared impact parameter) to the U-coordinate\r
// of the deflection lookup texture. Uses logarithmic mapping to allocate more texels\r
// near the critical threshold e² ≈ 4/27 (photon sphere limit) where deflection changes rapidly.\r
fn GetRayDeflectionTextureUFromEsquare(e_square: f32) -> f32 {\r
  if (e_square < kMu) {\r
    return 0.5 - sqrt(-log(1.0 - e_square / kMu) * (1.0 / 50.0));\r
  } else {\r
    return 0.5 + sqrt(-log(1.0 - kMu / e_square) * (1.0 / 50.0));\r
  }\r
}\r
\r
// Computes the Schwarzschild coordinate u of the periapsis (closest approach)\r
// for a light ray with parameter e² < 4/27. Obtained by solving du/dφ = 0,\r
// which is the root of the cubic equation u²(1 - u) = e².\r
fn GetUapsisFromEsquare(e_square: f32) -> f32 {\r
  let x = (2.0 / kMu) * e_square - 1.0;\r
  return 1.0 / 3.0 + (2.0 / 3.0) * sin(asin(x) * (1.0 / 3.0));\r
}\r
\r
// Maps the current Schwarzschild coordinate u and parameter e² to the V-coordinate\r
// of the deflection lookup texture. Handles unstable orbits (e² > 4/27) and stable\r
// orbits (e² < 4/27) differently to ensure maximum texture density in key regions.\r
fn GetRayDeflectionTextureVFromEsquareAndU(e_square: f32, u: f32) -> f32 {\r
  if (e_square > kMu) {\r
    let x = select(sqrt(u - 2.0 / 3.0), -sqrt(2.0 / 3.0 - u), u < 2.0 / 3.0);\r
    return (sqrt(2.0 / 3.0) + x) / (sqrt(2.0 / 3.0) + sqrt(1.0 / 3.0));\r
  } else {\r
    return 1.0 - sqrt(max(1.0 - u / GetUapsisFromEsquare(e_square), 0.0));\r
  }\r
}\r
\r
// Converts a normalized range coordinate [0, 1] to texel coordinates,\r
// avoiding edge artifacts and clamp clamping by offsetting by half a texel.\r
fn GetTextureCoordFromUnitRange(x: f32, texture_size: i32) -> f32 {\r
  return 0.5 / f32(texture_size) + x * (1.0 - 1.0 / f32(texture_size));\r
}\r
\r
struct DeflectionResult {\r
  deflection: vec2<f32>, // (total deflection angle, travel time integral)\r
  apsis: vec2<f32>,      // (deflection at closest approach, travel time at closest approach)\r
}\r
\r
// Looks up the deflection and travel time integrals for a light ray from the lookup texture.\r
fn LookupRayDeflection(e_square: f32, u: f32) -> DeflectionResult {\r
  var res: DeflectionResult;\r
  let tex_u = GetTextureCoordFromUnitRange(\r
    GetRayDeflectionTextureUFromEsquare(e_square),\r
    RAY_DEFLECTION_TEXTURE_WIDTH\r
  );\r
  let tex_v = GetTextureCoordFromUnitRange(\r
    GetRayDeflectionTextureVFromEsquareAndU(e_square, u),\r
    RAY_DEFLECTION_TEXTURE_HEIGHT\r
  );\r
  let tex_v_apsis = GetTextureCoordFromUnitRange(1.0, RAY_DEFLECTION_TEXTURE_HEIGHT);\r
  res.apsis = textureSampleLevel(ray_deflection_texture, linear_sampler, vec2<f32>(tex_u, tex_v_apsis), 0.0).rg;\r
  res.deflection = textureSampleLevel(ray_deflection_texture, linear_sampler, vec2<f32>(tex_u, tex_v), 0.0).rg;\r
  return res;\r
}\r
\r
// Computes the maximum angular path φ limit for an unstable ray (e² > 4/27)\r
// before it crosses the event horizon. Used to map the parameter domain.\r
fn GetPhiUbFromEsquare(e_square: f32) -> f32 {\r
  return (1.0 + e_square) / (1.0 / 3.0 + 2.0 * e_square * sqrt(e_square)) * rad;\r
}\r
\r
// Maps e² to the U-coordinate of the inverse radius (1/r) lookup texture.\r
fn GetRayInverseRadiusTextureUFromEsquare(e_square: f32) -> f32 {\r
  return 1.0 / (1.0 + 6.0 * e_square);\r
}\r
\r
// Reconstructs the inverse radius u (meaning 1/r) of a light ray at a specific deflection angle φ.\r
fn LookupRayInverseRadius(e_square: f32, phi: f32) -> vec2<f32> {\r
  let tex_u = GetTextureCoordFromUnitRange(\r
    GetRayInverseRadiusTextureUFromEsquare(e_square),\r
    RAY_INVERSE_RADIUS_TEXTURE_WIDTH\r
  );\r
  let tex_v = GetTextureCoordFromUnitRange(phi / GetPhiUbFromEsquare(e_square), RAY_INVERSE_RADIUS_TEXTURE_HEIGHT);\r
  return textureSampleLevel(ray_inverse_radius_texture, linear_sampler, vec2<f32>(tex_u, tex_v), 0.0).rg;\r
}\r
\r
// Utility function to compute a smooth analytical pulse. Used to anti-alias accretion disk boundaries.\r
fn FilteredPulse(edge0: f32, edge1: f32, x: f32, fw_in: f32) -> f32 {\r
  var fw = max(fw_in, 1e-6);\r
  let x0 = x - fw * 0.5;\r
  let x1 = x0 + fw;\r
  return max(0.0, (min(x1, edge1) - max(x0, edge0)) / fw);\r
}\r
\r
struct EuclideanResult {\r
  deflection: f32,\r
  u0: f32,\r
  phi0: f32,\r
  t0: f32,\r
  u1: f32,\r
  phi1: f32,\r
  t1: f32,\r
}\r
\r
// Baseline Euclidean trace calculation (gravitational lensing disabled).\r
// Solves light propagation in straight lines to provide a comparison.\r
fn TraceRayEuclidean(p_r: f32, delta: f32, alpha: f32, u_ic: f32, u_oc: f32) -> EuclideanResult {\r
  var res: EuclideanResult;\r
  let cos_delta = cos(delta);\r
  let sin_delta = sin(delta);\r
  let tan_alpha = tan(alpha);\r
  let det = 1.0 - p_r * p_r * sin_delta * sin_delta;\r
  res.deflection = select(0.0, -1.0, det > 0.0 && cos_delta < 0.0);\r
  res.u0 = -1.0;\r
  res.u1 = -1.0;\r
  res.phi0 = 0.0;\r
  res.t0 = 0.0;\r
  res.phi1 = 0.0;\r
  res.t1 = 0.0;\r
  let t = p_r / (sin_delta / tan_alpha - cos_delta);\r
  let r = length(vec2<f32>(p_r + t * cos_delta, t * sin_delta));\r
  if (t >= 0.0 && r * u_oc <= 1.0 && r * u_ic >= 1.0 && (res.deflection == 0.0 || t < p_r)) {\r
    res.u0 = 1.0 / r;\r
    res.phi0 = alpha;\r
    res.t0 = t;\r
  }\r
  return res;\r
}\r
\r
struct TraceResult {\r
  deflection: f32, // Overall angular deflection of the ray\r
  u0: f32,         // First intersection point inverse radius (1/r)\r
  phi0: f32,       // First intersection point angle\r
  t0: f32,         // First intersection point coordinate time\r
  alpha0: f32,     // Anti-aliasing factor for first intersection\r
  u1: f32,         // Second intersection point inverse radius (1/r) (for looped ray paths)\r
  phi1: f32,       // Second intersection point angle\r
  t1: f32,         // Second intersection point coordinate time\r
  alpha1: f32,     // Anti-aliasing factor for second intersection\r
}\r
\r
// Integrates geodesic propagation of the ray, determining if it collides with\r
// the accretion disk, loops around the black hole, or escapes to the cosmic background.\r
fn TraceRay(u: f32, u_dot: f32, e_square: f32, delta: f32, alpha: f32, u_ic: f32, u_oc: f32, fwidth_e_square: f32) -> TraceResult {\r
  var res: TraceResult;\r
  res.u0 = -1.0;\r
  res.u1 = -1.0;\r
  res.phi0 = 0.0;\r
  res.t0 = 0.0;\r
  res.alpha0 = 0.0;\r
  res.phi1 = 0.0;\r
  res.t1 = 0.0;\r
  res.alpha1 = 0.0;\r
\r
  if (u_uniforms.lensing == 1u) {\r
    // If the ray crosses the event horizon threshold, it is swallowed by the black hole.\r
    if (e_square < kMu && u > 2.0 / 3.0) {\r
      res.deflection = -1.0;\r
      return res;\r
    }\r
    let deflection_lookup = LookupRayDeflection(e_square, u);\r
    var ray_deflection = deflection_lookup.deflection.x;\r
    if (u_dot > 0.0) {\r
      // Reconstruct ray deflection angle using symmetry: if traveling outwards, we subtract from total periapsis deflection.\r
      ray_deflection = select(-1.0 * rad, 2.0 * deflection_lookup.apsis.x - ray_deflection, e_square < kMu);\r
    }\r
    res.deflection = ray_deflection;\r
\r
    let s = sign(u_dot);\r
    var phi = deflection_lookup.deflection.x + select(delta, pi - delta, s == 1.0) + s * alpha;\r
    let phi_apsis = deflection_lookup.apsis.x + pi / 2.0;\r
    res.phi0 = modulo(modulo(phi, pi) + pi, pi);\r
    let ui0 = LookupRayInverseRadius(e_square, res.phi0);\r
    if (res.phi0 < phi_apsis) {\r
      let side = s * (ui0.x - u);\r
      if (side > 1e-3 || (side > -1e-3 && alpha < delta)) {\r
        res.u0 = ui0.x;\r
        res.phi0 = alpha + phi - res.phi0;\r
        res.t0 = s * (ui0.y - deflection_lookup.deflection.y);\r
      }\r
    }\r
    // Calculate secondary intersection (for rays that orbit around the back of the black hole)\r
    phi = 2.0 * phi_apsis - phi;\r
    res.phi1 = modulo(modulo(phi, pi) + pi, pi);\r
    let ui1 = LookupRayInverseRadius(e_square, res.phi1);\r
    if (e_square < kMu && s == 1.0 && res.phi1 < phi_apsis) {\r
      res.u1 = ui1.x;\r
      res.phi1 = alpha + phi - res.phi1;\r
      res.t1 = 2.0 * deflection_lookup.apsis.y - ui1.y - deflection_lookup.deflection.y;\r
    }\r
\r
    let fw0 = 0.01;\r
    let fw1 = 0.01;\r
    res.alpha0 = FilteredPulse(u_oc, u_ic, res.u0, fw0);\r
    res.alpha1 = FilteredPulse(u_oc, u_ic, res.u1, fw1);\r
\r
    // Apply special filtering at the critical boundary to prevent pixelated noise at the Einstein ring.\r
    if (s == 1.0 && abs(e_square - kMu) < min(fwidth_e_square, kMu)) {\r
      if (res.alpha0 < 0.99) { res.u0 = 2.0 / (1.0 / u_ic + 1.0 / u_oc); }\r
      if (res.alpha1 < 0.99) { res.u1 = 2.0 / (1.0 / u_ic + 1.0 / u_oc); }\r
    }\r
  } else {\r
    // Non-relativistic straight-line ray projection\r
    res.alpha0 = 1.0;\r
    res.alpha1 = 1.0;\r
    let eucl = TraceRayEuclidean(1.0 / u, delta, alpha, u_ic, u_oc);\r
    res.deflection = eucl.deflection;\r
    res.u0 = eucl.u0;\r
    res.phi0 = eucl.phi0;\r
    res.t0 = eucl.t0;\r
    res.u1 = eucl.u1;\r
    res.phi1 = eucl.phi1;\r
    res.t1 = eucl.t1;\r
  }\r
  return res;\r
}\r
\r
fn RayTrace(u: f32, u_dot: f32, e_square: f32, delta: f32, alpha: f32, u_ic: f32, u_oc: f32, fwidth_e_square: f32) -> TraceResult {\r
  return TraceRay(u, u_dot, e_square, delta, alpha, u_ic, u_oc, fwidth_e_square);\r
}\r
\r
fn getStarsOrientation() -> mat3x3<f32> {\r
  return mat3x3<f32>(\r
    u_uniforms.stars_orientation0.xyz,\r
    u_uniforms.stars_orientation1.xyz,\r
    u_uniforms.stars_orientation2.xyz\r
  );\r
}\r
\r
// Samples the background cosmic galaxy cubemap. If coordinate grid mode is active,\r
// returns the red channel as a grid overlay, otherwise scales down the galaxy brightness.\r
fn GalaxyColor(dir_in: vec3<f32>, ddx: vec3<f32>, ddy: vec3<f32>) -> vec3<f32> {\r
  let dir = getStarsOrientation() * dir_in;\r
  let ddx_rot = getStarsOrientation() * ddx;\r
  let ddy_rot = getStarsOrientation() * ddy;\r
  if (u_uniforms.grid == 1u) {\r
    return textureSampleGrad(galaxy_cube_texture, linear_sampler, dir, ddx_rot, ddy_rot).rrr;\r
  } else {\r
    return textureSampleGrad(galaxy_cube_texture, linear_sampler, dir, ddx_rot, ddy_rot).rgb * 6.78494e-5;\r
  }\r
}\r
\r
// Samples the low-resolution background star map when drawing coarse levels of detail.\r
fn StarTextureColor(dir: vec3<f32>, lod: f32) -> vec3<f32> {\r
  if (u_uniforms.grid == 1u) {\r
    return vec3<f32>(0.8);\r
  } else {\r
    let level = max(0.0, lod - (6.0 + 1.0)); // MAX_STAR_TEXTURE_LOD is 6\r
    return textureSampleLevel(star_cube_texture2, linear_sampler, dir, level).rgb;\r
  }\r
}\r
\r
struct StarColorResult {\r
  color: vec3<f32>,\r
  sub_position: vec2<f32>,\r
}\r
\r
// Samples individual star metadata from the high-resolution texture. Each texel represents\r
// a star catalog entry containing sub-pixel coordinates for anti-aliased sub-pixel rendering.\r
fn StarTextureColorLod(dir: vec3<f32>, lod: f32) -> StarColorResult {\r
  var res: StarColorResult;\r
  if (u_uniforms.grid == 1u) {\r
    res.sub_position = vec2<f32>(0.0);\r
    res.color = vec3<f32>(100.0);\r
  } else {\r
    let color = textureSampleLevel(star_cube_texture, nearest_sampler, dir, lod).rgb;\r
    let bits_r = i32(bitcast<u32>(color.r));\r
    let bits_b = i32(bitcast<u32>(color.b));\r
    let sub_x = f32((bits_r >> 8) % 257) / 257.0 - 0.5;\r
    let sub_y = f32((bits_b >> 8) % 257) / 257.0 - 0.5;\r
    res.sub_position = vec2<f32>(sub_x, sub_y);\r
    res.color = color;\r
  }\r
  return res;\r
}\r
\r
fn inverseMat2(m: mat2x2<f32>) -> mat2x2<f32> {\r
  let det = m[0][0] * m[1][1] - m[0][1] * m[1][0];\r
  let invDet = 1.0 / det;\r
  return mat2x2<f32>(\r
    vec2<f32>(m[1][1] * invDet, -m[0][1] * invDet),\r
    vec2<f32>(-m[1][0] * invDet, m[0][0] * invDet)\r
  );\r
}\r
\r
// Computes background star antialiased colors. Applies anisotropic filtering\r
// using coordinate projection matrices. Gravitational lensing dramatically magnifies\r
// background star intensities; the amplification factor is scaled and applied here.\r
fn DefaultStarColor(dir_in: vec3<f32>, dx_dir_in: vec3<f32>, dy_dir_in: vec3<f32>, lensing_amplification_factor: f32, min_lod: f32) -> vec3<f32> {\r
  var dir = dir_in;\r
  var dx_dir = dx_dir_in;\r
  var dy_dir = dy_dir_in;\r
\r
  let abs_dir = abs(dir);\r
  let max_abs_dir_comp = max(abs_dir.x, max(abs_dir.y, abs_dir.z));\r
  if (max_abs_dir_comp == abs_dir.x) {\r
    dir = dir.zyx;\r
    dx_dir = dx_dir.zyx;\r
    dy_dir = dy_dir.zyx;\r
  } else if (max_abs_dir_comp == abs_dir.y) {\r
    dir = dir.xzy;\r
    dx_dir = dx_dir.xzy;\r
    dy_dir = dy_dir.xzy;\r
  }\r
\r
  let inv_dir_z = 1.0 / dir.z;\r
  let uv = dir.xy * inv_dir_z;\r
  let dx_uv = (dx_dir.xy - uv * dx_dir.z) * inv_dir_z;\r
  let dy_uv = (dy_dir.xy - uv * dy_dir.z) * inv_dir_z;\r
\r
  let stars_cube_map_size = select(2048.0, 128.0, u_uniforms.grid == 1u);\r
  let max_footprint_lod = select(6.0, 0.0, u_uniforms.grid == 1u);\r
\r
  let d_uv = max(abs(dx_uv + dy_uv), abs(dx_uv - dy_uv));\r
  let fwidth_val = (0.5 * stars_cube_map_size / 4.0) * d_uv;\r
  let lod = max(ceil(max(log2(fwidth_val.x), log2(fwidth_val.y))), min_lod);\r
  let lod_width = (0.5 * stars_cube_map_size) / pow(2.0, lod);\r
  if (lod > max_footprint_lod) {\r
    return StarTextureColor(dir, lod);\r
  }\r
\r
  let to_screen_pixel_coords = inverseMat2(mat2x2<f32>(dx_uv, dy_uv));\r
  let ij0 = vec2<i32>(floor((uv - d_uv) * lod_width));\r
  let ij1 = vec2<i32>(floor((uv + d_uv) * lod_width));\r
  var color_sum = vec3<f32>(0.0);\r
\r
  for (var j = ij0.y; j <= ij1.y; j++) {\r
    for (var i = ij0.x; i <= ij1.x; i++) {\r
      let texel_uv = (vec2<f32>(f32(i), f32(j)) + vec2<f32>(0.5)) / lod_width;\r
      var texel_dir = vec3<f32>(texel_uv * dir.z, dir.z);\r
      if (max_abs_dir_comp == abs_dir.x) {\r
        texel_dir = texel_dir.zyx;\r
      } else if (max_abs_dir_comp == abs_dir.y) {\r
        texel_dir = texel_dir.xzy;\r
      }\r
      let star_lookup = StarTextureColorLod(texel_dir, lod);\r
      let star_uv = uv - texel_uv + star_lookup.sub_position / lod_width;\r
      let star_pixel_coords = to_screen_pixel_coords * star_uv;\r
      let overlap = max(vec2<f32>(1.0) - abs(star_pixel_coords), vec2<f32>(0.0));\r
      color_sum += star_lookup.color * overlap.x * overlap.y;\r
    }\r
  }\r
  return color_sum * lensing_amplification_factor;\r
}\r
\r
fn StarColor(dir_in: vec3<f32>, dx_dir: vec3<f32>, dy_dir: vec3<f32>, lensing_amplification_factor: f32) -> vec3<f32> {\r
  if (u_uniforms.stars == 1u) {\r
    let dir = getStarsOrientation() * dir_in;\r
    let dx = getStarsOrientation() * dx_dir;\r
    let dy = getStarsOrientation() * dy_dir;\r
    return DefaultStarColor(dir, dx, dy, lensing_amplification_factor, u_uniforms.min_stars_lod);\r
  } else {\r
    return vec3<f32>(0.0);\r
  }\r
}\r
\r
// Shifts the incoming color spectrum based on the relativistic Doppler factor.\r
// Looks up color modifications from a precalculated spectral shift texture\r
// which maps original RGB components to their blue-shifted/red-shifted values.\r
fn DefaultDoppler(rgb: vec3<f32>, doppler_factor: f32) -> vec3<f32> {\r
  let sum = rgb.r + rgb.g + rgb.b;\r
  if (sum == 0.0) {\r
    return vec3<f32>(0.0);\r
  }\r
  var tex_coord: vec3<f32>;\r
  tex_coord.x = rgb.r / sum;\r
  tex_coord.y = 2.0 * rgb.g / sum;\r
  tex_coord.z = (1.0 / 3.0) * atan((1.0 / 0.21) * log(doppler_factor)) + 0.5;\r
  return sum * textureSampleLevel(doppler_texture, linear_sampler, tex_coord, 0.0).rgb;\r
}\r
\r
fn Doppler(rgb: vec3<f32>, doppler_factor: f32) -> vec3<f32> {\r
  if (u_uniforms.doppler == 1u) {\r
    return DefaultDoppler(rgb, doppler_factor);\r
  } else {\r
    return rgb;\r
  }\r
}\r
\r
// Samples blackbody thermal radiation emission spectra at a specific temperature.\r
fn BlackBodyColor(temperature: f32) -> vec3<f32> {\r
  let tex_u = (1.0 / 6.0) * log(temperature * (1.0 / 100.0));\r
  return textureSampleLevel(black_body_texture, linear_sampler, vec2<f32>(tex_u, 0.5), 0.0).rgb;\r
}\r
\r
fn Noise(uv: vec2<f32>) -> f32 {\r
  return 3.0 * (textureSampleLevel(noise_texture, linear_sampler, uv, 0.0).r - 0.5) + 1.0;\r
}\r
\r
// Computes the color emission and density of a thin, turbulent accretion disk.\r
// Uses the Shakura-Sunyaev temperature profile:\r
//   T_disk(r) ∝ r⁻³/⁴ (1 - √(3/r))¹/⁴\r
// where the ISCO (Innermost Stable Circular Orbit) is located at r = 3 (since r_s = 1).\r
fn DefaultDiscColor(p: vec2<f32>, p_t: f32, top_side: bool, doppler_factor: f32, disc_temperature: f32) -> vec4<f32> {\r
  let p_r = length(p);\r
  let p_phi = atan2(p.y, p.x);\r
\r
  // Accumulate density from Keplerian orbiting gaseous dust particle paths\r
  var density = 0.0;\r
  for (var i = 0; i < NUM_DISC_PARTICLES; i++) {\r
    let params = u_uniforms.disc_particles[i];\r
    let u1 = params.x;\r
    let u2 = params.y;\r
    let phi0 = params.z;\r
    let dtheta_dphi = params.w;\r
    let u_avg = (u1 + u2) * 0.5;\r
    let dphi_dt = u_avg * sqrt(0.5 * u_avg); // Keplerian angular frequency dφ/dt = √(GM/r³)\r
    let phi = dphi_dt * p_t + phi0;\r
    let a = modulo(p_phi - phi, 2.0 * pi);\r
    let s = sin(dtheta_dphi * (a + phi));\r
    let r = 1.0 / (u1 + (u2 - u1) * s * s);\r
    let d = vec2<f32>(a - pi, r - p_r) * vec2<f32>(1.0 / pi, 0.5);\r
    let noise = Noise(modulo2(d * vec2<f32>(p_r / OUTER_DISC_R, 1.0), vec2<f32>(1.0)));\r
    density += smoothstep(1.0, 0.0, length(d)) * noise;\r
  }\r
\r
  // Shakura-Sunyaev Black Hole accretion disk thermal profile calculations\r
  let r_max = 49.0 / 12.0; // Point of peak temperature profile\r
  let temperature_profile_max = pow((1.0 - sqrt(3.0 / r_max)) / (r_max * r_max * r_max), 0.25);\r
  let temperature_profile = pow((1.0 - sqrt(3.0 / p_r)) / (p_r * p_r * p_r), 0.25);\r
  let temperature = disc_temperature * temperature_profile * (1.0 / temperature_profile_max);\r
\r
  // Blackbody emission modulated by Doppler factor (gravitational redshift + kinematic shift)\r
  let color = max(density, 0.0) * BlackBodyColor(temperature * doppler_factor);\r
  \r
  // Boundary alpha smoothing (smoothly fades out at outer edge and inside ISCO boundary)\r
  let alpha = smoothstep(INNER_DISC_R, INNER_DISC_R * 1.2, p_r) * smoothstep(OUTER_DISC_R, OUTER_DISC_R / 1.2, p_r);\r
  return vec4<f32>(color * alpha, alpha);\r
}\r
\r
// Renders a grid pattern over the accretion disk for coordinate visualization.\r
fn GridDiscColor(p: vec2<f32>, t: f32, top_side: bool, doppler_factor: f32, temperature: f32) -> vec4<f32> {\r
  let p_r = length(p);\r
  if (p_r <= INNER_DISC_R || p_r >= OUTER_DISC_R) {\r
    return vec4<f32>(0.0);\r
  }\r
  let u_avg = 1.0 / 6.0;\r
  let dphi_dt = u_avg * sqrt(0.5 * u_avg) / (2.0 * pi);\r
  let p_phi = atan2(p.y, p.x) - t * dphi_dt;\r
  let value_phi = select(1.0, 0.0, modulo(p_phi / pi * 16.0, 1.0) < 0.2);\r
  let value_r = select(1.0, 0.0, modulo(p_r / 2.0, 1.0) < 0.2);\r
  let color = BlackBodyColor(temperature * doppler_factor);\r
  let pattern = 0.2 + 0.8 * value_phi * value_r;\r
  return vec4<f32>(color * select(1.2 - pattern, pattern, top_side), 1.0);\r
}\r
\r
fn DiscColor(p: vec2<f32>, t: f32, top_side: bool, doppler_factor_in: f32) -> vec4<f32> {\r
  let density = u_uniforms.disc_params.x;\r
  let opacity = u_uniforms.disc_params.y;\r
  let temperature = u_uniforms.disc_params.z;\r
  let doppler_factor = select(doppler_factor_in, 1.0, u_uniforms.doppler == 0u);\r
  \r
  var color: vec4<f32>;\r
  if (u_uniforms.grid == 1u) {\r
    color = GridDiscColor(p, t, top_side, doppler_factor, temperature);\r
  } else {\r
    color = DefaultDiscColor(p, t, top_side, doppler_factor, temperature);\r
  }\r
  return vec4<f32>(density * color.rgb, opacity * color.a);\r
}\r
\r
// =====================================================================================\r
// MAIN RELATIVISTIC RAYTRACER (SCENE RENDERING)\r
// =====================================================================================\r
// Orchestrates the ray tracing and PBR composition of the black hole, accretion disk,\r
// lensed background stars, and cosmic dust.\r
//\r
// Relativistic momentum vector projections are calculated to determine the initial\r
// light ray angles. We trace geodesics using our lookup-textures, then compute\r
// gravitational redshift / kinematic Doppler factors to blend background light\r
// and accretion disk gas emissions realistically.\r
// =====================================================================================\r
fn SceneColor(camera_position: vec4<f32>, p: vec3<f32>, k_s: vec4<f32>, e_tau: vec3<f32>, e_w: vec3<f32>, e_h: vec3<f32>, e_d: vec3<f32>, view_dir: vec3<f32>) -> vec3<f32> {\r
  let q = normalize(view_dir);\r
  let q_dx = dpdx(q);\r
  let q_dy = dpdy(q);\r
  let d = -e_tau + q.x * e_w + q.y * e_h + q.z * e_d;\r
\r
  let e_x_prime = normalize(p);\r
  let e_z_prime = normalize(cross(e_x_prime, d));\r
  let e_y_prime = normalize(cross(e_z_prime, e_x_prime));\r
\r
  let e_z = vec3<f32>(0.0, 0.0, 1.0);\r
  var t_vec = normalize(cross(e_z, e_z_prime));\r
  if (dot(t_vec, e_y_prime) < 0.0) {\r
    t_vec = -t_vec;\r
  }\r
\r
  // Calculate coordinates in the local orbital plane\r
  let alpha = acos(clamp(dot(e_x_prime, t_vec), -1.0, 1.0));\r
  let delta = acos(clamp(dot(e_x_prime, normalize(d)), -1.0, 1.0));\r
\r
  let u = 1.0 / camera_position[1];\r
  let u_dot = -u / tan(delta);\r
  let e_square = u_dot * u_dot + u * u * (1.0 - u);\r
  let e = -sqrt(e_square);\r
\r
  let U_IC = 1.0 / INNER_DISC_R;\r
  let U_OC = 1.0 / OUTER_DISC_R;\r
  \r
  let fwidth_e_square = fwidth(e_square);\r
  let deflection_res = RayTrace(u, u_dot, e_square, delta, alpha, U_IC, U_OC, fwidth_e_square);\r
  let u0 = deflection_res.u0;\r
  let phi0 = deflection_res.phi0;\r
  let t0 = deflection_res.t0;\r
  let alpha0 = deflection_res.alpha0;\r
  let u1 = deflection_res.u1;\r
  let phi1 = deflection_res.phi1;\r
  let t1 = deflection_res.t1;\r
  let alpha1 = deflection_res.alpha1;\r
  let deflection = deflection_res.deflection;\r
\r
  // Relativistic projection of photon momentum (four-momentum integration)\r
  let l = vec4<f32>(e / (1.0 - u), -u_dot, 0.0, u * u);\r
  let g_k_l_receiver = k_s.x * l.x * (1.0 - u) - k_s.y * l.y / (1.0 - u) - u * dot(e_tau, e_y_prime) * l.w / (u * u);\r
\r
  let delta_prime = delta + max(deflection, 0.0);\r
  let d_prime = cos(delta_prime) * e_x_prime + sin(delta_prime) * e_y_prime;\r
  let d_prime_dx = dpdx(d_prime);\r
  let d_prime_dy = dpdy(d_prime);\r
\r
  var color = vec3<f32>(0.0);\r
  if (deflection >= 0.0) {\r
    let g_k_l_source = e;\r
    let doppler_factor = g_k_l_receiver / g_k_l_source;\r
\r
    // Calculate lensing amplification by evaluating pixel footprint divergence:\r
    //   Amplification = Area_Observer / Area_Source\r
    let omega = length(cross(q_dx, q_dy));\r
    let omega_prime = length(cross(d_prime_dx, d_prime_dy));\r
\r
    var lensing_amplification_factor = omega / omega_prime;\r
    lensing_amplification_factor = min(lensing_amplification_factor, 1e6);\r
\r
    let pixel_area = max(omega * (1024.0 * 1024.0), 1.0);\r
\r
    color += GalaxyColor(d_prime, d_prime_dx, d_prime_dy);\r
    color += StarColor(d_prime, d_prime_dx, d_prime_dy, lensing_amplification_factor / pixel_area);\r
    color = Doppler(color, doppler_factor);\r
  }\r
  \r
  // Composite accretion disk intersections (under side / far side loop intersection)\r
  if (u1 >= 0.0 && alpha1 > 0.0) {\r
    let g_k_l_source = e * sqrt(2.0 / (2.0 - 3.0 * u1)) - u1 * sqrt(u1 / (2.0 - 3.0 * u1)) * dot(e_z, e_z_prime);\r
    let doppler_factor = g_k_l_receiver / g_k_l_source;\r
    let top_side = (modulo(abs(phi1 - alpha), 2.0 * pi) < 1e-3) == (e_x_prime.z > 0.0);\r
\r
    let i1 = (e_x_prime * cos(phi1) + e_y_prime * sin(phi1)) / u1;\r
    let disc_color = DiscColor(i1.xy, camera_position[0] - t1, top_side, doppler_factor);\r
    color = color * (1.0 - disc_color.a) + alpha1 * disc_color.rgb;\r
  }\r
  \r
  // Composite accretion disk intersections (top side / near side direct intersection)\r
  if (u0 >= 0.0 && alpha0 > 0.0) {\r
    let g_k_l_source = e * sqrt(2.0 / (2.0 - 3.0 * u0)) - u0 * sqrt(u0 / (2.0 - 3.0 * u0)) * dot(e_z, e_z_prime);\r
    let doppler_factor = g_k_l_receiver / g_k_l_source;\r
    let top_side = (modulo(abs(phi0 - alpha), 2.0 * pi) < 1e-3) == (e_x_prime.z > 0.0);\r
\r
    let i0 = (e_x_prime * cos(phi0) + e_y_prime * sin(phi0)) / u0;\r
    let disc_color = DiscColor(i0.xy, camera_position[0] - t0, top_side, doppler_factor);\r
    color = color * (1.0 - disc_color.a) + alpha0 * disc_color.rgb;\r
  }\r
  return color;\r
}\r
\r
@fragment\r
fn frag_main(@location(0) view_dir: vec3<f32>) -> @location(0) vec4<f32> {\r
  let color = SceneColor(\r
    u_uniforms.camera_position,\r
    u_uniforms.p,\r
    u_uniforms.k_s,\r
    u_uniforms.e_tau,\r
    u_uniforms.e_w,\r
    u_uniforms.e_h,\r
    u_uniforms.e_d,\r
    view_dir\r
  );\r
  return vec4<f32>(color, 1.0);\r
}\r
`,X=`// =====================================================================================\r
// PHYSICALLY BASED RENDERING (PBR) & COOK-TORRANCE SHADING MODEL\r
// =====================================================================================\r
//\r
// This shader implements a complete microfacet Cook-Torrance BRDF (Bidirectional\r
// Reflectance Distribution Function) for rendering the spacecraft model.\r
//\r
// 1. SPECULAR MICROFACET SHADING MODEL\r
// -------------------------------------------------------------------------------------\r
// The specular component of the BRDF is modeled as:\r
//\r
//   f_specular = D * F * V\r
//\r
// where:\r
//   - D: Microfacet Distribution Function (GGX / Trowbridge-Reitz NDF)\r
//   - F: Fresnel Reflection Coefficient (Schlick's approximation)\r
//   - V: Geometric Visibility Factor (correlated Smith shadow-masking function)\r
//\r
// 2. FRESNEL REFLECTION - SCHLICK'S APPROXIMATION\r
// -------------------------------------------------------------------------------------\r
// Reflectance increases dramatically at grazing angles:\r
//\r
//   F(F0, v_dot_h) = F0 + (1 - F0) * (1 - v_dot_h)⁵\r
//\r
// where F0 is the base reflectance at normal incidence (0.04 for dielectrics).\r
//\r
// 3. MICROFACET DISTRIBUTION - GGX (TROWBRIDGE-REITZ NDF)\r
// -------------------------------------------------------------------------------------\r
// Describes the statistical distribution of microfacet normal orientations relative to half vector h:\r
//\r
//   D(n_dot_h) = α² / (π * [ (n_dot_h)² * (α² - 1) + 1 ]²)\r
//\r
// where α = roughness² (visual roughness squared to ensure linear control).\r
//\r
// 4. GEOMETRIC MASKING & SHADOWING - CORRELATED SMITH GGX\r
// -------------------------------------------------------------------------------------\r
// Accounts for occlusion between neighboring microfacets. Using height-correlated Smith:\r
//\r
//   V(n_dot_l, n_dot_v) = 0.5 / ( n_dot_l * √(n_dot_v² * (1 - α²) + α²) + n_dot_v * √(n_dot_l² * (1 - α²) + α²) )\r
//\r
// 5. IMAGE-BASED LIGHTING (IBL) & MONTE CARLO INTEGRATION\r
// -------------------------------------------------------------------------------------\r
// Instead of simple point lights, the rocket is illuminated by the surrounding environment\r
// map. The incoming radiance is integrated over the hemisphere using Monte Carlo sampling.\r
//\r
// For high-roughness surfaces:\r
//   - Integrates the hemisphere uniformly using N_Z * N_PHI = 24 samples.\r
//   - To prevent aliasing, the MIPMAP level is calculated analytically based on sample solid angle:\r
//       LOD = 0.5 * log2(Ω_sample / Ω_texel)\r
//\r
// For low-roughness surfaces (roughness² < 0.0625):\r
//   - Uniform sampling gets noisy. Instead, we use Importance Sampling.\r
//   - We generate random coordinates using the Van der Corput low-discrepancy sequence.\r
//   - Half vectors h are sampled from the GGX PDF using the inverse CDF mapping:\r
//       cos(θ) = √[ (1 - u) / ((α² - 1)*u + 1) ]\r
//   - The sample ray l is obtained by reflecting view vector v about h: l = reflect(-v, h).\r
//   - The resulting sample is weighted by its Probability Density Function (PDF):\r
//       PDF = D * (n_dot_h) / (4 * (v_dot_h))\r
//\r
// =====================================================================================\r
\r
const PI: f32 = 3.141592653589793;\r
\r
// Van der Corput low-discrepancy sequence for quasi-random Monte Carlo sampling\r
const VAN_DER_CORPUT = array<f32, 32>(\r
  0.00000, 0.50000, 0.25000, 0.75000, 0.12500, 0.62500, 0.37500, 0.87500,\r
  0.06250, 0.56250, 0.31250, 0.81250, 0.18750, 0.68750, 0.43750, 0.93750,\r
  0.03125, 0.53125, 0.28125, 0.78125, 0.15625, 0.65625, 0.40625, 0.90625,\r
  0.09375, 0.59375, 0.34375, 0.84375, 0.21875, 0.71875, 0.46875, 0.96875\r
);\r
\r
struct RocketUniforms {\r
  model_view_proj_matrix: mat4x4<f32>,\r
  camera: vec3<f32>,\r
};\r
\r
@group(0) @binding(0) var<uniform> u_uniforms: RocketUniforms;\r
@group(0) @binding(1) var linear_sampler: sampler;\r
@group(0) @binding(2) var base_color_texture: texture_2d<f32>;\r
@group(0) @binding(3) var occlusion_roughness_metallic_texture: texture_2d<f32>;\r
@group(0) @binding(4) var normal_map_texture: texture_2d<f32>;\r
@group(0) @binding(5) var env_map_texture: texture_cube<f32>;\r
\r
struct VertexInput {\r
  @location(0) position_attribute: vec3<f32>,\r
  @location(1) normal_attribute: vec3<f32>,\r
  @location(2) tangent_attribute: vec4<f32>,\r
  @location(3) uv_attribute: vec2<f32>,\r
  @location(4) ambient_occlusion_attribute: f32,\r
};\r
\r
struct VertexOutput {\r
  @builtin(position) Position: vec4<f32>,\r
  @location(0) position: vec3<f32>,\r
  @location(1) normal: vec3<f32>,\r
  @location(2) tangent: vec3<f32>,\r
  @location(3) uv: vec2<f32>,\r
  @location(4) ambient_occlusion: f32,\r
};\r
\r
@vertex\r
fn vert_main(in: VertexInput) -> VertexOutput {\r
  var out: VertexOutput;\r
  out.position = in.position_attribute;\r
  out.normal = in.normal_attribute;\r
  out.tangent = in.tangent_attribute.xyz;\r
  out.uv = in.uv_attribute;\r
  out.ambient_occlusion = in.ambient_occlusion_attribute;\r
  out.Position = u_uniforms.model_view_proj_matrix * vec4<f32>(in.position_attribute, 1.0);\r
  return out;\r
}\r
\r
struct Surface {\r
  n: vec3<f32>,       // Normal vector in tangent space\r
  tx: vec3<f32>,      // Tangent vector\r
  ty: vec3<f32>,      // Bitangent vector\r
  occlusion: f32,    // Ambient occlusion factor\r
  alpha_sq: f32,     // α² parameter (roughness⁴)\r
  albedo: vec3<f32>,  // Diffuse color component\r
  f0: vec3<f32>,      // Specular reflectance at normal incidence\r
};\r
\r
// Computes perturbed normals in tangent space using normal map samples.\r
fn ComputeNormal(uv: vec2<f32>, normal_in: vec3<f32>, tangent_in: vec3<f32>) -> vec3<f32> {\r
  let n = textureSample(normal_map_texture, linear_sampler, uv).xyz * 2.0 - vec3<f32>(1.0);\r
  let ez = normalize(normal_in);\r
  let ex = normalize(tangent_in);\r
  let ey = cross(ez, ex);\r
  return normalize(n.x * ex + n.y * ey + n.z * ez);\r
}\r
\r
// Extracts PBR surface properties (albedo, roughness, metallic, normal, occlusion)\r
// from the material textures.\r
fn ComputeSurface(uv: vec2<f32>, normal_in: vec3<f32>, tangent_in: vec3<f32>, ambient_occlusion_in: f32) -> Surface {\r
  var surface: Surface;\r
  surface.n = ComputeNormal(uv, normal_in, tangent_in);\r
  surface.ty = normalize(cross(surface.n, tangent_in));\r
  surface.tx = cross(surface.ty, surface.n);\r
\r
  let occlusion_roughness_metallic = textureSample(occlusion_roughness_metallic_texture, linear_sampler, uv).rgb;\r
  surface.occlusion = occlusion_roughness_metallic.r * ambient_occlusion_in;\r
  let roughness = occlusion_roughness_metallic.g;\r
  let metallic = occlusion_roughness_metallic.b;\r
  let alpha = roughness * roughness;\r
  surface.alpha_sq = alpha * alpha; // α²\r
\r
  let DIELECTRIC_F0 = 0.04;\r
  let METAL_ALBEDO = vec3<f32>(0.0);\r
  let color = textureSample(base_color_texture, linear_sampler, uv).rgb;\r
  // Non-metals use dielectric color, metals discard diffuse and use color as f0 specular.\r
  surface.albedo = mix(color * (1.0 - DIELECTRIC_F0), METAL_ALBEDO, metallic);\r
  surface.f0 = mix(vec3<f32>(DIELECTRIC_F0), color, metallic);\r
  \r
  return surface;\r
}\r
\r
// Reconstructs a direction vector from spherical angles (theta, phi) relative to the surface normal.\r
fn GetVector(surface: Surface, cos_theta: f32, sin_theta: f32, phi: f32) -> vec3<f32> {\r
  let vx = sin_theta * cos(phi);\r
  let vy = sin_theta * sin(phi);\r
  let vz = cos_theta;\r
  return vx * surface.tx + vy * surface.ty + vz * surface.n;\r
}\r
\r
// Schlick's approximation of the Fresnel reflection coefficient.\r
fn Fresnel(f0: vec3<f32>, v_dot_h: f32) -> vec3<f32> {\r
  return f0 + (vec3<f32>(1.0) - f0) * pow(1.0 - v_dot_h, 5.0);\r
}\r
\r
// GGX height-correlated Smith shadow-masking function: V = G / (4 * (n·l) * (n·v))\r
fn MicroFacetVisibility(alpha_sq: f32, n_dot_l: f32, n_dot_v: f32) -> f32 {\r
  let a = n_dot_l * sqrt(n_dot_v * n_dot_v * (1.0 - alpha_sq) + alpha_sq);\r
  let b = n_dot_v * sqrt(n_dot_l * n_dot_l * (1.0 - alpha_sq) + alpha_sq);\r
  return 0.5 / (a + b);\r
}\r
\r
// Trowbridge-Reitz / GGX Microfacet Normal Distribution Function (NDF)\r
fn MicroFacetDistribution(alpha_sq: f32, n_dot_h: f32) -> f32 {\r
  let a = n_dot_h * n_dot_h * (alpha_sq - 1.0) + 1.0;\r
  return alpha_sq / (PI * a * a);\r
}\r
\r
const ENV_MAP_SIZE: f32 = 64.0;\r
\r
// Performs hemispherical numerical integration over the environmental map\r
// to shade the spacecraft based on material roughness and metallic inputs.\r
fn ImageBasedLighting(surface: Surface, v: vec3<f32>) -> vec3<f32> {\r
  let N_Z = 3;\r
  const N_PHI = 8;\r
  let OMEGA_SAMPLE = 2.0 * PI / f32(N_Z * N_PHI);\r
  let OMEGA_TEXEL = 4.0 * PI / (6.0 * ENV_MAP_SIZE * ENV_MAP_SIZE);\r
  let LOD = 0.5 * log2(OMEGA_SAMPLE / OMEGA_TEXEL);\r
  let n_dot_v = clamp(dot(surface.n, v), 0.0, 1.0);\r
  var diffuse = vec3<f32>(0.0);\r
  var specular = vec3<f32>(0.0);\r
  \r
  // Numerical hemispherical integration for diffuse and coarse specular highlights\r
  for (var i = 0; i < N_Z; i++) {\r
    let cos_theta = (f32(i) + 0.5) / f32(N_Z);\r
    let sin_theta = sqrt(1.0 - cos_theta * cos_theta);\r
    for (var j = 0; j < N_PHI; j++) {\r
      let phi = f32(j) * (2.0 * PI / f32(N_PHI));\r
      let l = GetVector(surface, cos_theta, sin_theta, phi);\r
      let L = textureSampleLevel(env_map_texture, linear_sampler, l, LOD).rgb;\r
\r
      let h = normalize(v + l);\r
      let n_dot_l = cos_theta;\r
      let n_dot_h = clamp(dot(surface.n, h), 0.0, 1.0);\r
      let v_dot_h = clamp(dot(v, h), 0.0, 1.0);\r
      let F = Fresnel(surface.f0, v_dot_h);\r
      let V = MicroFacetVisibility(surface.alpha_sq, n_dot_l, n_dot_v);\r
      let D = MicroFacetDistribution(surface.alpha_sq, n_dot_h);\r
\r
      diffuse += surface.albedo * L * (vec3<f32>(1.0) - F) * n_dot_l;\r
      specular += L * F * (V * D * n_dot_l);\r
    }\r
  }\r
  diffuse *= OMEGA_SAMPLE / PI;\r
  specular *= OMEGA_SAMPLE;\r
\r
  // Monte Carlo Importance Sampling for smooth, low-roughness specular reflections (shiny surfaces)\r
  let SAMPLE_COUNT = 24;\r
  var importance_specular = vec3<f32>(0.0);\r
  for (var i = 0; i < SAMPLE_COUNT; i++) {\r
    let vdc = VAN_DER_CORPUT[i];\r
    // Inverse CDF mapping for GGX microfacet distribution\r
    let z_sq = (1.0 - vdc) / ((surface.alpha_sq - 1.0) * vdc + 1.0);\r
    let cos_theta = sqrt(z_sq);\r
    let sin_theta = sqrt(1.0 - z_sq);\r
    let phi = f32(i) * (2.0 * PI / f32(SAMPLE_COUNT));\r
    let h = GetVector(surface, cos_theta, sin_theta, phi);\r
\r
    let l = reflect(-v, h);\r
    let n_dot_l = dot(surface.n, l);\r
    if (n_dot_l <= 0.0) { continue; }\r
\r
    let n_dot_h = clamp(dot(surface.n, h), 0.0, 1.0);\r
    let v_dot_h = clamp(dot(v, h), 0.0, 1.0);\r
    let F = Fresnel(surface.f0, v_dot_h);\r
    let V = MicroFacetVisibility(surface.alpha_sq, n_dot_l, n_dot_v);\r
    let D = MicroFacetDistribution(surface.alpha_sq, n_dot_h);\r
\r
    // Probability Density Function:\r
    let pdf = D * n_dot_h / (4.0 * v_dot_h);\r
    let omega_sample_inverse = pdf * f32(SAMPLE_COUNT);\r
    // Dynamic LOD selection based on PDF to sample envmap smoothly\r
    let lod = -0.5 * log2(omega_sample_inverse * OMEGA_TEXEL);\r
    let L = textureSampleLevel(env_map_texture, linear_sampler, l, lod).rgb;\r
\r
    importance_specular += L * F * (V * D * n_dot_l / pdf);\r
  }\r
  importance_specular *= (1.0 / f32(SAMPLE_COUNT));\r
\r
  return diffuse + select(specular, importance_specular, surface.alpha_sq < 0.0625);\r
}\r
\r
@fragment\r
fn frag_main(in: VertexOutput) -> @location(0) vec4<f32> {\r
  let surface = ComputeSurface(in.uv, in.normal, in.tangent, in.ambient_occlusion);\r
  let v = normalize(u_uniforms.camera - in.position);\r
  return vec4<f32>(ImageBasedLighting(surface, v) * surface.occlusion, 1.0);\r
}\r
`,j=`// =====================================================================================\r
// ROCKET PLUME VOLUMETRIC EXHAUST SHADER\r
// =====================================================================================\r
//\r
// 1. PLUME GEOMETRY & BOUNDS\r
// -------------------------------------------------------------------------------------\r
// The rocket engine plume is modeled mathematically as a finite cylinder of radius R \r
// aligned with the local Z-axis of the rocket body, extending from Z_MIN to Z_MAX:\r
//\r
//   Cylinder space: x² + y² ≤ R²   and   Z_MIN ≤ z ≤ Z_MAX\r
//\r
// 2. RAY-CYLINDER INTERSECTION\r
// -------------------------------------------------------------------------------------\r
// For each pixel fragment, a ray is projected from the camera point C in direction d:\r
//\r
//   P(t) = C + t * d\r
//\r
// Substituting the ray equation into the 2D projection of the cylinder (XY plane):\r
//\r
//   (C_x + t*d_x)² + (C_y + t*d_y)² = R²\r
//\r
// Expanding and rearranging as a quadratic equation in t:\r
//\r
//   a*t² + 2b*t + c = 0\r
//\r
// where:\r
//   - a = d_x² + d_y² ≡ dot(d_xy, d_xy)\r
//   - b = C_x*d_x + C_y*d_y ≡ dot(C_xy, d_xy)\r
//   - c = C_x² + C_y² - R² ≡ dot(C_xy, C_xy) - R²\r
//\r
// The discriminant is:\r
//\r
//   D = b² - a*(c - R²)\r
//\r
//   - If D < 0: The ray misses the cylinder.\r
//   - If D ≥ 0: The ray intersects the cylinder at entry/exit distances:\r
//\r
//       t_entry = (-b - √D) / a\r
//       t_exit  = (-b + √D) / a\r
//\r
// 3. Z-BOUND CLIPPING\r
// -------------------------------------------------------------------------------------\r
// The infinite cylinder intersection segment [t_entry, t_exit] is clipped by the Z boundaries:\r
//\r
//   z_ray(t) = C_z + t * d_z\r
//\r
// We solve for t where z_ray(t) = Z_MIN and z_ray(t) = Z_MAX, then intersect these intervals.\r
//\r
// 4. VOLUMETRIC RAYMARCHING INTEGRATION\r
// -------------------------------------------------------------------------------------\r
// Once the segment [t_min, t_max] inside the physical plume is determined, we numerically\r
// integrate the gas emission along the ray using N = 16 steps.\r
// At each sample position P(t), the emission intensity drops off:\r
//   - Radially: decays exponentially with r² (where r² = x² + y²)\r
//   - Along the length: decays exponentially with distance from the engine nozzle (Z_MAX)\r
//\r
//   I(r, z) = e^(-k_r * r² - k_z * (Z_MAX - z))\r
//\r
// =====================================================================================\r
\r
struct ExhaustUniforms {\r
  model_view_proj_matrix: mat4x4<f32>,\r
  camera: vec3<f32>, // Camera position relative to the rocket local coordinate space\r
  _pad1: f32,\r
  intensity: vec3<f32>, // Emission color intensity scalar\r
  _pad2: f32,\r
  k_r: vec3<f32>, // Radial density decay coefficient\r
  _pad3: f32,\r
  k_z: vec3<f32>, // Longitudinal density decay coefficient\r
};\r
\r
@group(0) @binding(0) var<uniform> u_uniforms: ExhaustUniforms;\r
\r
struct VertexInput {\r
  @location(0) position_attribute: vec3<f32>,\r
};\r
\r
struct VertexOutput {\r
  @builtin(position) Position: vec4<f32>,\r
  @location(0) position: vec3<f32>,\r
};\r
\r
@vertex\r
fn vert_main(in: VertexInput) -> VertexOutput {\r
  var out: VertexOutput;\r
  out.position = in.position_attribute;\r
  out.Position = u_uniforms.model_view_proj_matrix * vec4<f32>(in.position_attribute, 1.0);\r
  return out;\r
}\r
\r
const RADIUS: f32 = 0.514;\r
const Z_MIN: f32 = -20.0;\r
const Z_MAX: f32 = -2.1;\r
\r
@fragment\r
fn frag_main(in: VertexOutput) -> @location(0) vec4<f32> {\r
  // Normalize the viewing ray direction vector\r
  let dir = normalize(in.position - u_uniforms.camera);\r
  \r
  // Set up quadratic coefficients for infinite cylinder intersection in 2D\r
  let a = dot(dir.xy, dir.xy);\r
  let b = dot(u_uniforms.camera.xy, dir.xy);\r
  let c = dot(u_uniforms.camera.xy, u_uniforms.camera.xy);\r
  let discriminant = b * b - a * (c - RADIUS * RADIUS);\r
  \r
  if (discriminant >= 0.0) {\r
    var t_min = max((-b - sqrt(discriminant)) / a, 0.0);\r
    var t_max = (-b + sqrt(discriminant)) / a;\r
    \r
    // Clip the entry and exit t parameters using the finite Z boundary limits [Z_MIN, Z_MAX]\r
    if (dir.z > 0.0) {\r
      t_min = max(t_min, (Z_MIN - u_uniforms.camera.z) / dir.z);\r
      t_max = min(t_max, (Z_MAX - u_uniforms.camera.z) / dir.z);\r
    } else {\r
      t_min = max(t_min, (Z_MAX - u_uniforms.camera.z) / dir.z);\r
      t_max = min(t_max, (Z_MIN - u_uniforms.camera.z) / dir.z);\r
    }\r
    \r
    // Perform volume raymarching integration if the ray segment is inside the plume\r
    if (t_min < t_max) {\r
      const N = 16;\r
      var emitted = vec3<f32>(0.0);\r
      let dt = (t_max - t_min) / f32(N);\r
      var t = t_min + 0.5 * dt;\r
      for (var i = 0; i < N; i++) {\r
        // Calculate squared radial distance: r² = x² + y² = a*t² + 2b*t + c\r
        let r2 = ((a * t + 2.0 * b) * t) + c;\r
        let z = u_uniforms.camera.z + t * dir.z;\r
        // Integrate exponential density decay: radial decay (k_r) + longitudinal decay (k_z)\r
        emitted += exp(- u_uniforms.k_r * r2 - u_uniforms.k_z * (Z_MAX - z));\r
        t += dt;\r
      }\r
      return vec4<f32>(u_uniforms.intensity * emitted * dt, 0.0);\r
    }\r
  }\r
  return vec4<f32>(0.0);\r
}\r
`,D=9,Z=`
struct VertexOutput {
  @builtin(position) Position: vec4<f32>,
};

@vertex
fn vert_main(@builtin(vertex_index) VertexIndex: u32) -> VertexOutput {
  var out: VertexOutput;
  // Generate a full-screen triangle quad from a single vertex index.
  var pos = vec2<f32>(
    f32((VertexIndex << 1u) & 2u) - 1.0,
    f32(VertexIndex & 2u) - 1.0
  );
  out.Position = vec4<f32>(pos, 0.0, 1.0);
  return out;
}

@group(0) @binding(0) var source_texture: texture_2d<f32>;
@group(0) @binding(1) var linear_sampler: sampler;

struct DownsampleUniforms {
  source_delta_uv: vec2<f32>,
};
@group(0) @binding(2) var<uniform> u_downsample: DownsampleUniforms;

// Binomial filter coefficients for a 4x4 downsample kernel [1, 3, 3, 1] / 8.
const WEIGHTS = vec4<f32>(1.0, 3.0, 3.0, 1.0) / 8.0;

/**
 * Downsample shader using a 4x4 binomial sample grid.
 * Offsets sample centers by 1.5 texels to perform box-filtered downsampling using bilinear interpolation.
 */
@fragment
fn downsample_main(in: VertexOutput) -> @location(0) vec4<f32> {
  let ij = floor(in.Position.xy);
  // Shift by 1.5 texels to align sample points with the higher resolution pixels.
  let source_ij = ij * 2.0 - vec2<f32>(1.5);
  let source_uv = source_ij * u_downsample.source_delta_uv;
  var color = vec3<f32>(0.0);
  
  // Convolve the 4x4 grid of texels.
  for (var i = 0; i < 4; i++) {
    let wi = WEIGHTS[i];
    for (var j = 0; j < 4; j++) {
      let wj = WEIGHTS[j];
      let delta_uv = vec2<f32>(f32(i), f32(j)) * u_downsample.source_delta_uv;
      color += wi * wj * textureSampleLevel(source_texture, linear_sampler, source_uv + delta_uv, 0.0).rgb;
    }
  }
  // Clamp intensity to float16 maximum (6.55e4) to prevent numerical overflow in rgba16float textures.
  return vec4<f32>(min(color, vec3<f32>(6.55e4)), 1.0);
}

struct BloomUniforms {
  source_delta_uv: vec2<f32>,
  _pad: vec2<f32>,
  // Offsets (xy) and weights (z) for a 5x5 Gaussian/bloom filter kernel.
  source_samples_uvw: array<vec4<f32>, 25>,
};
@group(0) @binding(2) var<uniform> u_bloom: BloomUniforms;

/**
 * Applies a 5x5 convolution filter using weights packed into uniforms.
 * Isolates and broadens light spots across intermediate mipmap resolutions.
 */
@fragment
fn bloom_main(in: VertexOutput) -> @location(0) vec4<f32> {
  let source_uv = (in.Position.xy + vec2<f32>(1.0)) * u_bloom.source_delta_uv;
  var color = vec3<f32>(0.0);
  for (var i = 0; i < 25; i++) {
    let uvw = u_bloom.source_samples_uvw[i];
    color += uvw.z * textureSampleLevel(source_texture, linear_sampler, source_uv + uvw.xy, 0.0).rgb;
  }
  return vec4<f32>(min(color, vec3<f32>(6.55e4)), 1.0);
}

// Weights representing a 2x2 tent upsampling filter grid.
const UPSAMPLE_WEIGHTS = array<vec4<f32>, 4>(
  vec4<f32>(1.0, 3.0, 3.0, 9.0) / 16.0,
  vec4<f32>(3.0, 1.0, 9.0, 3.0) / 16.0,
  vec4<f32>(3.0, 9.0, 1.0, 3.0) / 16.0,
  vec4<f32>(9.0, 3.0, 3.0, 1.0) / 16.0
);

/**
 * Upsamples a lower-resolution texture by interpolating pixel values.
 * Uses pixel coordinate parity (modulo 2) to select specific tent-filter weights.
 */
@fragment
fn upsample_main(in: VertexOutput) -> @location(0) vec4<f32> {
  let ij = floor(in.Position.xy);
  // Compute coordinate centers in the lower-resolution source.
  let source_ij = floor((ij - vec2<f32>(1.0)) * 0.5) + vec2<f32>(0.5);
  let source_uv = source_ij * u_downsample.source_delta_uv;
  
  // Sample a 2x2 block of source pixels.
  let c0 = textureSampleLevel(source_texture, linear_sampler, source_uv, 0.0).rgb;
  let c1 = textureSampleLevel(source_texture, linear_sampler, source_uv + vec2<f32>(u_downsample.source_delta_uv.x, 0.0), 0.0).rgb;
  let c2 = textureSampleLevel(source_texture, linear_sampler, source_uv + vec2<f32>(0.0, u_downsample.source_delta_uv.y), 0.0).rgb;
  let c3 = textureSampleLevel(source_texture, linear_sampler, source_uv + u_downsample.source_delta_uv, 0.0).rgb;
  
  // Resolve index based on pixel location parity (x-mod-2, y-mod-2).
  let mx = u32(ij.x % 2.0);
  let my = u32(ij.y % 2.0);
  let idx = mx + 2u * my;
  let weight = UPSAMPLE_WEIGHTS[idx];
  
  let color = weight.x * c0 + weight.y * c1 + weight.z * c2 + weight.w * c3;
  return vec4<f32>(min(color, vec3<f32>(6.55e4)), 1.0);
}

struct RenderUniforms {
  source_delta_uv: vec2<f32>,
  bloom_delta_uv: vec2<f32>,
  intensity: f32,
  exposure: f32,
  high_contrast: u32,
  _pad: u32,
  source_samples_uvw: array<vec4<f32>, 25>,
};
@group(0) @binding(2) var<uniform> u_render: RenderUniforms;
@group(0) @binding(3) var bloom_texture: texture_2d<f32>;

/**
 * Standard exponential tonemapping curve: V = pow(1 - exp(-C), 1/2.2)
 * Smoothly compresses high dynamic values and applies a 2.2 gamma correction.
 */
fn toneMap(color: vec3<f32>) -> vec3<f32> {
  return pow(vec3<f32>(1.0) - exp(-color), vec3<f32>(1.0 / 2.2));
}

/**
 * ACES Filmic tonemapping curve.
 * Approximates professional cinematographic film contrast curves.
 */
fn toneMapACES(color_in: vec3<f32>) -> vec3<f32> {
  var color = color_in;
  const A = 2.51;
  const B = 0.03;
  const C = 2.43;
  const D = 0.59;
  const E = 0.14;
  color = (color * (A * color + B)) / (color * (C * color + D) + E);
  return pow(color, vec3<f32>(1.0 / 2.2));
}

/**
 * Composites the final output frame.
 * Samples the original rendering and blends it with the blurred bloom glow texture.
 * Applies exposure scaling, intensity blending, brightness clamping, and final tonemapping.
 */
@fragment
fn render_main(in: VertexOutput) -> @location(0) vec4<f32> {
  let source_uv = (in.Position.xy + vec2<f32>(1.0)) * u_render.source_delta_uv;
  var color = textureSampleLevel(bloom_texture, linear_sampler, 0.5 * in.Position.xy * u_render.bloom_delta_uv, 0.0).rgb;
  
  // Extract high frequency components from source.
  for (var i = 0; i < 25; i++) {
    let uvw = u_render.source_samples_uvw[i];
    color += uvw.z * textureSampleLevel(source_texture, linear_sampler, source_uv + uvw.xy, 0.0).rgb;
  }
  
  let source_color = textureSampleLevel(source_texture, linear_sampler, source_uv, 0.0).rgb;
  // Blend source and bloom textures.
  var final_color = mix(source_color, color, u_render.intensity) * u_render.exposure;
  final_color = min(final_color, vec3<f32>(10.0)); // Clamp maximum brightness to 10.0.
  
  // Apply the selected tonemapping algorithm.
  if (u_render.high_contrast == 1u) {
    final_color = toneMapACES(final_color);
  } else {
    final_color = toneMap(final_color);
  }
  return vec4<f32>(final_color, 1.0);
}
`,S=[600,[[.537425,.0200663,.00720805,.00159719,907315e-9,275641e-9],[.102792,.0185013,.00291111,519003e-9,519003e-9,519003e-9],[.0704669,.0181097,.00232751,.00232751,.0015737,.0015737],[.0117432,.0117432,.00226476,.00154524,.00116041,.00116041],[.00746695,.00746695,.00171226,.00104832,766638e-9,766638e-9],[.00478257,.00478257,.00100513,818812e-9,397319e-9,397319e-9],[.0037712,.0037712,490892e-9,490892e-9,490892e-9,490892e-9],[.00108603,.00108603,924505e-9,924505e-9,141375e-9,0],[604275e-9,604275e-9,604275e-9,604275e-9,604275e-9,604275e-9]],800,[[.368483,.0216534,.00816305,.00188928,.00108659,3135e-7],[.136249,.0234538,.0044714,35596e-8,35596e-8,35596e-8],[.115467,.0273797,.00361202,.00361202,.0024381,.0024381],[.0185586,.0185586,.00364918,.00244913,.00186549,.00186549],[.0120676,.0120676,.00279834,.00169769,.00125113,.00125113],[.00782081,.00782081,.00165563,.00133947,653398e-9,653398e-9],[.00620986,.00620986,8107e-7,8107e-7,8107e-7,8107e-7],[.0017856,.0017856,.00153169,.00153169,231589e-9,0],[999842e-9,999842e-9,999842e-9,999842e-9,999842e-9,999842e-9]],1e3,[[.256172,.0203539,.00797156,.00192098,.00111651,302982e-9],[.153181,.0252457,.0056879,524724e-10,524724e-10,524724e-10],[.154089,.0348566,.00470551,.00470551,.00317819,.00317819],[.0246407,.0246407,.00494194,.00326092,.00251954,.00251954],[.0163845,.0163845,.00384115,.00230972,.00171517,.00171517],[.010743,.010743,.00229079,.00184054,902617e-9,902617e-9],[.00858938,.00858938,.00112463,.00112463,.00112463,.00112463],[.00246603,.00246603,.0021316,.0021316,318642e-9,0],[.00138965,.00138965,.00138965,.00138965,.00138965,.00138965]],1200,[[.183275,.0181576,.00737853,.00184847,.00110057,302961e-9],[.155444,.026573,.00631122,0,0,0],[.175386,.0406837,.00558637,.00558637,.00379344,.00379344],[.0298822,.0298822,.00611926,.00396558,.00310871,.00310871],[.0203221,.0203221,.00481554,.00287054,.00214781,.00214781],[.0134794,.0134794,.00289524,.00230992,.00113896,.00113896],[.0108519,.0108519,.00142504,.00142504,.00142504,.00142504],[.00311065,.00311065,.0027096,.0027096,400402e-9,0],[.00176416,.00176416,.00176416,.00176416,.00176416,.00176416]],1400,[[.13507,.015829,.00665188,.0017314,.00105678,303019e-9],[.150222,.0270593,.00654101,0,0,0],[.188342,.0450054,.00639373,.0062499,.00430739,.00430739],[.034393,.034393,.00718937,.00457886,.00363942,.00363942],[.0239205,.0239205,.00572745,.00338534,.00255211,.00255211],[.016048,.016048,.00347179,.00275076,.00136368,.00136368],[.013009,.013009,.00171332,.00171332,.00171332,.00171332],[.00372297,.00372297,.00326808,.00326808,477361e-9,0],[.00212503,.00212503,.00212503,.00212503,.00212503,.00212503]],1600,[[.102246,.013671,.00592138,.00159768,.00100127,299669e-9],[.14157,.026801,.00657111,0,0,0],[.19617,.0482116,.00708177,.0067665,.00473424,.00473424],[.0382986,.0382986,.00816852,.00511466,.00412131,.00412131],[.0272343,.0272343,.00658764,.00386174,.00293299,.00293299],[.0184784,.0184784,.00402643,.00316811,.00157908,.00157908],[.0150825,.0150825,.00199223,.00199223,.00199223,.00199223],[.00430923,.00430923,.00381212,.00381212,55036e-8,0],[.00247558,.00247558,.00247558,.00247558,.00247558,.00247558]]];class ${constructor(r,e,t,n){o(this,"device");o(this,"canvasFormat");o(this,"width");o(this,"height");o(this,"numLevels");o(this,"linearSampler");o(this,"shaderModule");o(this,"downsampleUniformBuffers",[]);o(this,"bloomUniformBuffers",[]);o(this,"upsampleUniformBuffers",[]);o(this,"renderUniformBuffer");o(this,"downsampleBindGroupLayout");o(this,"bloomBindGroupLayout");o(this,"upsampleBindGroupLayout");o(this,"renderBindGroupLayout");o(this,"downsamplePipeline");o(this,"bloomPipeline");o(this,"upsamplePipeline");o(this,"renderPipeline");o(this,"downsampleBindGroups",[]);o(this,"bloomBindGroups",[]);o(this,"upsampleBindGroups",[]);o(this,"bloomFilters",[]);o(this,"mipmapTextures",[]);o(this,"filterTextures",[]);o(this,"depthTexture",null);this.device=r,this.canvasFormat=e,this.width=t,this.height=n,this.numLevels=0,this.linearSampler=r.createSampler({addressModeU:"clamp-to-edge",addressModeV:"clamp-to-edge",minFilter:"linear",magFilter:"linear"}),this.shaderModule=r.createShaderModule({label:"BloomShaders",code:Z}),this.downsampleUniformBuffers=[],this.bloomUniformBuffers=[],this.upsampleUniformBuffers=[];for(let i=0;i<D;++i)this.downsampleUniformBuffers.push(r.createBuffer({size:16,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST})),this.bloomUniformBuffers.push(r.createBuffer({size:416,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST})),this.upsampleUniformBuffers.push(r.createBuffer({size:16,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST}));this.renderUniformBuffer=r.createBuffer({size:432,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST}),this.downsampleBindGroupLayout=r.createBindGroupLayout({label:"BloomDownsampleBindGroupLayout",entries:[{binding:0,visibility:GPUShaderStage.FRAGMENT,texture:{sampleType:"float",viewDimension:"2d"}},{binding:1,visibility:GPUShaderStage.FRAGMENT,sampler:{type:"filtering"}},{binding:2,visibility:GPUShaderStage.FRAGMENT,buffer:{type:"uniform"}}]}),this.bloomBindGroupLayout=r.createBindGroupLayout({label:"BloomFilterBindGroupLayout",entries:[{binding:0,visibility:GPUShaderStage.FRAGMENT,texture:{sampleType:"float",viewDimension:"2d"}},{binding:1,visibility:GPUShaderStage.FRAGMENT,sampler:{type:"filtering"}},{binding:2,visibility:GPUShaderStage.FRAGMENT,buffer:{type:"uniform"}}]}),this.upsampleBindGroupLayout=r.createBindGroupLayout({label:"BloomUpsampleBindGroupLayout",entries:[{binding:0,visibility:GPUShaderStage.FRAGMENT,texture:{sampleType:"float",viewDimension:"2d"}},{binding:1,visibility:GPUShaderStage.FRAGMENT,sampler:{type:"filtering"}},{binding:2,visibility:GPUShaderStage.FRAGMENT,buffer:{type:"uniform"}}]}),this.renderBindGroupLayout=r.createBindGroupLayout({label:"BloomRenderBindGroupLayout",entries:[{binding:0,visibility:GPUShaderStage.FRAGMENT,texture:{sampleType:"float",viewDimension:"2d"}},{binding:1,visibility:GPUShaderStage.FRAGMENT,sampler:{type:"filtering"}},{binding:2,visibility:GPUShaderStage.FRAGMENT,buffer:{type:"uniform"}},{binding:3,visibility:GPUShaderStage.FRAGMENT,texture:{sampleType:"float",viewDimension:"2d"}}]});const a=i=>r.createPipelineLayout({bindGroupLayouts:[i]});this.downsamplePipeline=r.createRenderPipeline({label:"BloomDownsamplePipeline",layout:a(this.downsampleBindGroupLayout),vertex:{module:this.shaderModule,entryPoint:"vert_main"},fragment:{module:this.shaderModule,entryPoint:"downsample_main",targets:[{format:"rgba16float"}]},primitive:{topology:"triangle-strip"}}),this.bloomPipeline=r.createRenderPipeline({label:"BloomFilterPipeline",layout:a(this.bloomBindGroupLayout),vertex:{module:this.shaderModule,entryPoint:"vert_main"},fragment:{module:this.shaderModule,entryPoint:"bloom_main",targets:[{format:"rgba16float"}]},primitive:{topology:"triangle-strip"}}),this.upsamplePipeline=r.createRenderPipeline({label:"BloomUpsamplePipeline",layout:a(this.upsampleBindGroupLayout),vertex:{module:this.shaderModule,entryPoint:"vert_main"},fragment:{module:this.shaderModule,entryPoint:"upsample_main",targets:[{format:"rgba16float",blend:{color:{srcFactor:"one",dstFactor:"one",operation:"add"},alpha:{srcFactor:"one",dstFactor:"one",operation:"add"}}}]},primitive:{topology:"triangle-strip"}}),this.renderPipeline=r.createRenderPipeline({label:"BloomRenderPipeline",layout:a(this.renderBindGroupLayout),vertex:{module:this.shaderModule,entryPoint:"vert_main"},fragment:{module:this.shaderModule,entryPoint:"render_main",targets:[{format:this.canvasFormat}]},primitive:{topology:"triangle-strip"}}),this.mipmapTextures=[],this.filterTextures=[],this.depthTexture=null,this.resize(t,n)}resize(r,e){if(this.width=r,this.height=e,this.mipmapTextures.length>0){for(let s of this.mipmapTextures)s&&s.destroy();for(let s of this.filterTextures)s&&s.destroy();this.depthTexture&&this.depthTexture.destroy()}this.mipmapTextures=[],this.filterTextures=[];let t=0,n=r,a=e;for(;a>2&&t<D;){const s=n+2,d=a+2,l=this.device.createTexture({label:`BloomMipmapTexture_Level${t}`,size:[s,d,1],format:"rgba16float",usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.RENDER_ATTACHMENT});if(this.mipmapTextures.push(l),t>0){const v=this.device.createTexture({label:`BloomFilterTexture_Level${t}`,size:[n,a,1],format:"rgba16float",usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.RENDER_ATTACHMENT});this.filterTextures.push(v)}else this.filterTextures.push(null);t+=1,n=Math.ceil(n/2),a=Math.ceil(a/2)}this.numLevels=t,this.depthTexture=this.device.createTexture({label:"BloomDepthTexture",size:[this.mipmapTextures[0].width,this.mipmapTextures[0].height,1],format:"depth24plus",usage:GPUTextureUsage.RENDER_ATTACHMENT}),this.bloomFilters=[];let i=0,p=S[i];for(let s=2;s<S.length;s+=2){const d=S[s];Math.abs(d-e)<Math.abs(p-e)&&(i=s,p=d)}const c=S[i+1];for(let s=0;s<this.numLevels;++s){const d=[],l=this.mipmapTextures[s].width,v=this.mipmapTextures[s].height;for(let _=-2;_<=2;++_){const x=Math.abs(_);for(let u=-2;u<=2;++u){const h=Math.abs(u),m=h<x?x*(x+1)/2+h:h*(h+1)/2+x,g=c[s][m];d.push(u/l,_/v,g,0)}}this.bloomFilters.push(new Float32Array(d))}this.createBindGroups()}createBindGroups(){this.downsampleBindGroups=[],this.bloomBindGroups=[],this.upsampleBindGroups=[];for(let r=1;r<this.numLevels;++r){const e=this.device.createBindGroup({layout:this.downsampleBindGroupLayout,entries:[{binding:0,resource:this.mipmapTextures[r-1].createView()},{binding:1,resource:this.linearSampler},{binding:2,resource:{buffer:this.downsampleUniformBuffers[r]}}]});this.downsampleBindGroups[r]=e}for(let r=1;r<this.numLevels;++r){const e=this.device.createBindGroup({layout:this.bloomBindGroupLayout,entries:[{binding:0,resource:this.mipmapTextures[r].createView()},{binding:1,resource:this.linearSampler},{binding:2,resource:{buffer:this.bloomUniformBuffers[r]}}]});this.bloomBindGroups[r]=e}for(let r=1;r<this.numLevels-1;++r){const e=this.filterTextures[r+1];if(!e)continue;const t=this.device.createBindGroup({layout:this.upsampleBindGroupLayout,entries:[{binding:0,resource:e.createView()},{binding:1,resource:this.linearSampler},{binding:2,resource:{buffer:this.upsampleUniformBuffers[r]}}]});this.upsampleBindGroups[r]=t}}begin(){return this.mipmapTextures[0].createView()}end(r,e,t,n,a){for(let u=1;u<this.numLevels;++u){const h=this.mipmapTextures[u-1].width,m=this.mipmapTextures[u-1].height,g=new Float32Array([1/h,1/m,0,0]);this.device.queue.writeBuffer(this.downsampleUniformBuffers[u],0,g)}for(let u=1;u<this.numLevels;++u){const h=this.mipmapTextures[u].width,m=this.mipmapTextures[u].height,g=new Float32Array(104);g[0]=1/h,g[1]=1/m,g.set(this.bloomFilters[u],4),this.device.queue.writeBuffer(this.bloomUniformBuffers[u],0,g)}for(let u=this.numLevels-2;u>=1;--u){const h=this.filterTextures[u+1];if(!h)continue;const m=h.width,g=h.height,b=new Float32Array([1/m,1/g,0,0]);this.device.queue.writeBuffer(this.upsampleUniformBuffers[u],0,b)}const i=this.mipmapTextures[0].width,p=this.mipmapTextures[0].height,c=this.filterTextures[1];if(!c)return;const s=c.width,d=c.height,l=new Float32Array(108);l[0]=1/i,l[1]=1/p,l[2]=1/s,l[3]=1/d,l[4]=t,l[5]=n;const v=new Uint32Array(l.buffer);v[6]=a?1:0,v[7]=0,this.numLevels>0&&l.set(this.bloomFilters[0],8),this.device.queue.writeBuffer(this.renderUniformBuffer,0,l);for(let u=1;u<this.numLevels;++u){const h=this.mipmapTextures[u].width-2,m=this.mipmapTextures[u].height-2,g=r.beginRenderPass({label:`BloomDownsamplePass_Level${u}`,colorAttachments:[{view:this.mipmapTextures[u].createView(),loadOp:"clear",clearValue:{r:0,g:0,b:0,a:1},storeOp:"store"}]});g.setPipeline(this.downsamplePipeline),g.setBindGroup(0,this.downsampleBindGroups[u]),g.setViewport(1,1,h,m,0,1),g.draw(4,1,0,0),g.end()}for(let u=1;u<this.numLevels;++u){const h=this.filterTextures[u];if(!h)continue;const m=h.width,g=h.height,b=r.beginRenderPass({label:`BloomFilterPass_Level${u}`,colorAttachments:[{view:h.createView(),loadOp:"clear",clearValue:{r:0,g:0,b:0,a:1},storeOp:"store"}]});b.setPipeline(this.bloomPipeline),b.setBindGroup(0,this.bloomBindGroups[u]),b.setViewport(0,0,m,g,0,1),b.draw(4,1,0,0),b.end()}for(let u=this.numLevels-2;u>=1;--u){const h=this.filterTextures[u];if(!h)continue;const m=h.width,g=h.height,b=r.beginRenderPass({label:`BloomUpsamplePass_Level${u}`,colorAttachments:[{view:h.createView(),loadOp:"load",storeOp:"store"}]});b.setPipeline(this.upsamplePipeline),b.setBindGroup(0,this.upsampleBindGroups[u]),b.setViewport(0,0,m,g,0,1),b.draw(4,1,0,0),b.end()}const _=this.device.createBindGroup({label:"BloomCompositeBindGroup",layout:this.renderBindGroupLayout,entries:[{binding:0,resource:this.mipmapTextures[0].createView()},{binding:1,resource:this.linearSampler},{binding:2,resource:{buffer:this.renderUniformBuffer}},{binding:3,resource:c.createView()}]}),x=r.beginRenderPass({label:"BloomCompositePass",colorAttachments:[{view:e,loadOp:"clear",clearValue:{r:0,g:0,b:0,a:1},storeOp:"store"}]});x.setPipeline(this.renderPipeline),x.setBindGroup(0,_),x.setViewport(0,0,this.width,this.height,0,1),x.draw(4,1,0,0),x.end()}}const w=6,F=function(f){return f.startsWith("http://")||f.startsWith("https://")?f:"/black-hole/"+f},P=function(f,r){const e=new XMLHttpRequest;e.open("GET",F(f)),e.responseType="arraybuffer",e.onload=()=>{if(e.status!==200){console.error("XHR Failed to load Float data:",f,"status:",e.status);return}try{const t=new DataView(e.response),n=new Float32Array(t.byteLength/Float32Array.BYTES_PER_ELEMENT);for(let a=0;a<n.length;++a)n[a]=t.getFloat32(a*Float32Array.BYTES_PER_ELEMENT,!0);r(n)}catch(t){console.error("Error parsing Float data:",f,t)}},e.onerror=t=>{console.error("XHR Network Error loading:",f,t)},e.send()},K=function(f,r){const e=new XMLHttpRequest;e.open("GET",F(f)),e.responseType="arraybuffer",e.onload=()=>{if(e.status!==200){console.error("XHR Failed to load Int data:",f,"status:",e.status);return}try{const t=new DataView(e.response),n=new Uint32Array(t.byteLength/Uint32Array.BYTES_PER_ELEMENT);for(let a=0;a<n.length;++a)n[a]=t.getUint32(a*Uint32Array.BYTES_PER_ELEMENT,!0);r(n)}catch(t){console.error("Error parsing Int data:",f,t)}},e.onerror=t=>{console.error("XHR Network Error loading:",f,t)},e.send()},R=function(f,r,e,t,n,a,i,p,c){const s=a*c;if(s%256===0||i<=1)f.queue.writeTexture({texture:r,mipLevel:e,origin:t},n,{bytesPerRow:s,rowsPerImage:i},[a,i,p]);else{const d=Math.ceil(s/256)*256,l=d/n.BYTES_PER_ELEMENT,v=s/n.BYTES_PER_ELEMENT,_=l*i*p,x=new n.constructor(_);for(let u=0;u<p;++u)for(let h=0;h<i;++h){const m=u*v*i+h*v,g=u*l*i+h*l;x.set(n.subarray(m,m+v),g)}f.queue.writeTexture({texture:r,mipLevel:e,origin:t},x,{bytesPerRow:d,rowsPerImage:i},[a,i,p])}};class Q{constructor(r,e){o(this,"loadingPanel");o(this,"loadingBar");o(this,"device");o(this,"rayDeflectionTexture",null);o(this,"rayInverseRadiusTexture",null);o(this,"blackbodyTexture",null);o(this,"dopplerTexture",null);o(this,"gridTexture",null);o(this,"galaxyTexture",null);o(this,"starTexture",null);o(this,"starTexture2",null);o(this,"noiseTexture",null);o(this,"linearSampler");o(this,"nearestSampler");o(this,"tilesQueue",[]);o(this,"numTilesLoaded",0);o(this,"numTilesLoadedPerLevel",[0,0,0,0,0]);o(this,"numPendingRequests",0);const t=r.querySelector("#cv_loading_panel"),n=r.querySelector("#cv_loading_bar");if(!t)throw new Error("cv_loading_panel not found");if(!n)throw new Error("cv_loading_bar not found");this.loadingPanel=t,this.loadingBar=n,this.device=e,this.linearSampler=e.createSampler({label:"TextureManagerLinearSampler",addressModeU:"clamp-to-edge",addressModeV:"clamp-to-edge",minFilter:"linear",magFilter:"linear",mipmapFilter:"linear"}),this.nearestSampler=e.createSampler({label:"TextureManagerNearestSampler",addressModeU:"clamp-to-edge",addressModeV:"clamp-to-edge",minFilter:"nearest",magFilter:"nearest"}),this.loadTextures(),this.loadStarTextures(),this.loadNoiseTexture("noise_texture.png"),document.body.addEventListener("keypress",a=>this.onKeyPress(a))}loadTextures(){const r=this.device;P("deflection.dat",e=>{const t=Math.round(e[0]),n=Math.round(e[1]);this.rayDeflectionTexture=r.createTexture({size:[t,n,1],format:"rg32float",usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST}),r.queue.writeTexture({texture:this.rayDeflectionTexture},e.subarray(2),{bytesPerRow:t*8,rowsPerImage:n},[t,n,1])}),P("inverse_radius.dat",e=>{const t=Math.round(e[0]),n=Math.round(e[1]);this.rayInverseRadiusTexture=r.createTexture({size:[t,n,1],format:"rg32float",usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST}),r.queue.writeTexture({texture:this.rayInverseRadiusTexture},e.subarray(2),{bytesPerRow:t*8,rowsPerImage:n},[t,n,1])}),this.dopplerTexture=r.createTexture({size:[64,32,64],dimension:"3d",format:"rgba32float",usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST}),P("doppler.dat",e=>{const t=new Float32Array(524288);for(let n=0;n<2048*64;++n)t[n*4]=e[n*3],t[n*4+1]=e[n*3+1],t[n*4+2]=e[n*3+2],t[n*4+3]=1;r.queue.writeTexture({texture:this.dopplerTexture},t,{bytesPerRow:1024,rowsPerImage:32},[64,32,64])}),this.blackbodyTexture=r.createTexture({size:[128,1,1],format:"rgba32float",usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST}),P("black_body.dat",e=>{const t=new Float32Array(512);for(let n=0;n<128;++n)t[n*4]=e[n*3],t[n*4+1]=e[n*3+1],t[n*4+2]=e[n*3+2],t[n*4+3]=1;r.queue.writeTexture({texture:this.blackbodyTexture},t,{bytesPerRow:2048,rowsPerImage:1},[128,1,1])}),this.gridTexture=r.createTexture({size:[512,512,6],mipLevelCount:10,format:"r8unorm",usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST});for(let e=0;e<10;++e){const t=512>>e,n=new Uint8Array(t*t),a=t/512;for(let i=0;i<t;++i){const p=Math.floor((i/a+2)%32);for(let c=0;c<t;++c){const s=Math.floor((c/a+2)%32);n[c+i*t]=s<4||p<4?255:0}}for(let i=0;i<6;++i)R(r,this.gridTexture,e,{x:0,y:0,z:i},n,t,t,1,1)}}loadStarTextures(){const r=this.device;this.galaxyTexture=r.createTexture({size:[2048,2048,6],mipLevelCount:12,format:"rgb9e5ufloat",usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST}),this.starTexture=r.createTexture({size:[2048,2048,6],mipLevelCount:w+1,format:"rgb9e5ufloat",usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST});const e=2048/(1<<w+1);this.starTexture2=r.createTexture({size:[e,e,6],mipLevelCount:11-w,format:"rgb9e5ufloat",usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST});const t="gaia_sky_map",n=["pos-x","neg-x","pos-y","neg-y","pos-z","neg-z"];for(let a=0;a<=4;++a){const i=2048/(1<<a),p=Math.min(256,i),c=i/p;for(let s=0;s<6;++s)for(let d=0;d<c;++d)for(let l=0;l<c;++l){const v=`${t}/${n[s]}-${a}-${l}-${d}.dat`;this.tilesQueue.push({l:a,ti:l,tj:d,i:s,url:v})}}this.updateLoadingBar(),this.loadStarTextureTiles()}loadStarTextureTiles(){for(;this.tilesQueue.length>0&&this.numPendingRequests<6;){const r=this.tilesQueue.pop();r&&this.loadStarTextureTile(r.l,r.ti,r.tj,r.i,r.url)}}loadStarTextureTile(r,e,t,n,a){const i=this.device,p=2048/(1<<r);K(a,c=>{let s=0,d=r,l=Math.min(256,p);for(;s<c.length;)R(i,this.galaxyTexture,d,{x:e*l,y:t*l,z:n},c.subarray(s,s+l*l),l,l,1,4),s+=l*l,d<=w?R(i,this.starTexture,d,{x:e*l,y:t*l,z:n},c.subarray(s,s+l*l),l,l,1,4):R(i,this.starTexture2,d-(w+1),{x:e*l,y:t*l,z:n},c.subarray(s,s+l*l),l,l,1,4),s+=l*l,d+=1,l/=2;this.numTilesLoaded+=1,r<=w&&(this.numTilesLoadedPerLevel[r]+=1),this.numPendingRequests-=1,this.updateLoadingBar(),this.loadStarTextureTiles()}),this.numPendingRequests+=1}loadNoiseTexture(r){const e=this.device,t=new Image;t.addEventListener("load",async()=>{const n=await createImageBitmap(t);this.noiseTexture=e.createTexture({size:[n.width,n.height,1],format:"rgba8unorm",usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST|GPUTextureUsage.RENDER_ATTACHMENT}),e.queue.copyExternalImageToTexture({source:n},{texture:this.noiseTexture},[n.width,n.height])}),t.src="/black-hole/"+r}updateLoadingBar(){this.loadingBar.style.width=`${this.numTilesLoaded/516*100}%`,this.numTilesLoaded==516&&this.loadingPanel.classList.toggle("cv-loaded",!0)}getMinLoadedStarTextureLod(){return this.numTilesLoadedPerLevel[0]==384?0:this.numTilesLoadedPerLevel[1]==96?1:this.numTilesLoadedPerLevel[2]==24?2:this.numTilesLoadedPerLevel[3]==6?3:4}onKeyPress(r){r.key==" "&&this.loadingPanel.classList.toggle("cv-hidden")}}class J{constructor(r,e,t){o(this,"textureManager");o(this,"device");o(this,"shaderModule",null);this.textureManager=e,this.device=t,this.shaderModule=null}getProgram(){if(!this.textureManager.rayDeflectionTexture||!this.textureManager.rayInverseRadiusTexture)return null;if(!this.shaderModule){const r=document.querySelector("#black_hole_shader");if(!r)return console.error("ShaderManager: #black_hole_shader element not found in DOM!"),null;const e=r.textContent||"";this.shaderModule=this.device.createShaderModule({label:"BlackHoleShader",code:e}),this.shaderModule.getCompilationInfo().then(t=>{if(t.messages.length>0){const n=t.messages.filter(a=>a.type==="error");if(n.length>0){console.error("ShaderManager WGSL compile error: "+n[0].message);const a=document.querySelector("#cv_error_panel");a&&(a.innerHTML="WGSL Compile Error: "+n[0].message+" at line "+n[0].lineNum,a.classList.toggle("cv-hidden",!1))}}})}return this.shaderModule}}const G=.1,U=100,L=7,E=1<<L-1,B=.514,A=-20,N=-2.1,ee=`
struct VertexOutput {
  @builtin(position) Position: vec4<f32>,
  @location(0) uv: vec2<f32>,
};

@vertex
fn vert_main(@builtin(vertex_index) VertexIndex: u32) -> VertexOutput {
  var out: VertexOutput;
  // Generate a full-screen quad from a single triangle index.
  var pos = vec2<f32>(
    f32((VertexIndex << 1u) & 2u) - 1.0,
    f32(VertexIndex & 2u) - 1.0
  );
  out.Position = vec4<f32>(pos, 0.0, 1.0);
  out.uv = pos * 0.5 + 0.5;
  out.uv.y = 1.0 - out.uv.y; // Invert Y for texture coordinates
  return out;
}

@group(0) @binding(0) var src_tex: texture_2d<f32>;
@group(0) @binding(1) var linear_sampler: sampler;

@fragment
fn frag_main(in: VertexOutput) -> @location(0) vec4<f32> {
  return textureSample(src_tex, linear_sampler, in.uv);
}
`,re=function(f,r){const e=new XMLHttpRequest;e.open("GET","/black-hole/"+f),e.responseType="arraybuffer",e.onload=()=>{if(e.status!==200){console.error("Failed to load rocket mesh binary:",f,"status:",e.status);return}const t=new DataView(e.response),n=t.getUint32(0,!0),a=t.getUint32(Uint32Array.BYTES_PER_ELEMENT,!0);let i=2*Uint32Array.BYTES_PER_ELEMENT;const p=new Float32Array(n);for(let s=0;s<n;++s)p[s]=t.getFloat32(s*Float32Array.BYTES_PER_ELEMENT+i,!0);i+=n*Float32Array.BYTES_PER_ELEMENT;const c=new Uint32Array(a);for(let s=0;s<a;++s)c[s]=t.getUint32(s*Uint32Array.BYTES_PER_ELEMENT+i,!0);r(p,c)},e.send()},k=function(f,r){const e=f.createTexture({size:[1,1,1],format:"rgba8unorm",usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST}),t=new Uint8Array([255,255,255,255]);f.queue.writeTexture({texture:e},t,{bytesPerRow:4},[1,1,1]);const n={texture:e},a=new Image;return a.addEventListener("load",async()=>{try{const i=await createImageBitmap(a),p=Math.floor(Math.log2(Math.max(i.width,i.height)))+1,c=f.createTexture({label:r,size:[i.width,i.height,1],mipLevelCount:p,format:"rgba8unorm",usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST|GPUTextureUsage.RENDER_ATTACHMENT}),s=document.createElement("canvas"),d=s.getContext("2d");if(!d)throw new Error("Could not get 2D context");let l=i.width,v=i.height,_=0;for(;l>=1&&v>=1;){s.width=l,s.height=v,d.drawImage(i,0,0,l,v);const x=await createImageBitmap(s);if(f.queue.copyExternalImageToTexture({source:x},{texture:c,mipLevel:_},[l,v]),l===1&&v===1)break;l=Math.max(1,Math.floor(l/2)),v=Math.max(1,Math.floor(v/2)),_++}n.texture=c}catch(i){console.error("Failed to load/generate mipmaps for rocket texture:",r,i)}}),a.src="/black-hole/"+r,n};class te{constructor(r,e){o(this,"model");o(this,"cameraView");o(this,"device");o(this,"rocketUniformBuffer");o(this,"exhaustUniformBuffer");o(this,"envMapUniformBuffers",[]);o(this,"baseColorTextureWrapper");o(this,"occlusionRoughnessMetallicTextureWrapper");o(this,"normalMapTextureWrapper");o(this,"envMapBindGroups",null);o(this,"cachedEnvMapSkyTexture",null);o(this,"rocketVertexBuffer",null);o(this,"rocketIndexBuffer",null);o(this,"rocketIndexCount",0);o(this,"exhaustVertexBuffer",null);o(this,"exhaustIndexBuffer",null);o(this,"exhaustIndexCount",0);o(this,"envMapTexture");o(this,"rocketBindGroupLayout");o(this,"rocketPipeline");o(this,"exhaustBindGroupLayout");o(this,"exhaustPipelineFront");o(this,"exhaustPipelineBack");o(this,"mipmapBindGroupLayout");o(this,"mipmapPipeline");o(this,"exhaustBindGroup");o(this,"rocketBindGroup",null);o(this,"cachedBaseColor",null);o(this,"cachedMetallic",null);o(this,"cachedNormal",null);this.model=r,this.cameraView=e,this.device=e.device,this.rocketUniformBuffer=this.device.createBuffer({size:80,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST}),this.exhaustUniformBuffer=this.device.createBuffer({size:128,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST}),this.envMapUniformBuffers=[];for(let t=0;t<6;++t)this.envMapUniformBuffers.push(this.device.createBuffer({size:432,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST}));this.baseColorTextureWrapper=k(this.device,"rocket_base_color.png"),this.occlusionRoughnessMetallicTextureWrapper=k(this.device,"rocket_occlusion_roughness_metallic.png"),this.normalMapTextureWrapper=k(this.device,"rocket_normal.png"),this.envMapBindGroups=null,this.cachedEnvMapSkyTexture=null,this.rocketVertexBuffer=null,this.rocketIndexBuffer=null,this.rocketIndexCount=0,this.exhaustVertexBuffer=null,this.exhaustIndexBuffer=null,this.exhaustIndexCount=0,this.createEnvMapTexture(),this.createRocketPipeline(),this.createExhaustPipeline(),this.createMipmapPipeline(),re("rocket.dat",(t,n)=>this.createRocketBuffers(t,n)),this.createExhaustBuffers()}createEnvMapTexture(){this.envMapTexture=this.device.createTexture({label:"RocketEnvMapCubeTexture",size:[E,E,6],mipLevelCount:L,format:"rgba16float",usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.RENDER_ATTACHMENT})}createRocketPipeline(){this.rocketBindGroupLayout=this.device.createBindGroupLayout({label:"RocketBindGroupLayout",entries:[{binding:0,visibility:GPUShaderStage.VERTEX|GPUShaderStage.FRAGMENT,buffer:{type:"uniform"}},{binding:1,visibility:GPUShaderStage.FRAGMENT,sampler:{type:"filtering"}},{binding:2,visibility:GPUShaderStage.FRAGMENT,texture:{sampleType:"float",viewDimension:"2d"}},{binding:3,visibility:GPUShaderStage.FRAGMENT,texture:{sampleType:"float",viewDimension:"2d"}},{binding:4,visibility:GPUShaderStage.FRAGMENT,texture:{sampleType:"float",viewDimension:"2d"}},{binding:5,visibility:GPUShaderStage.FRAGMENT,texture:{sampleType:"float",viewDimension:"cube"}}]});const r=document.querySelector("#rocket_shader");if(!r)throw new Error("rocket_shader script element not found");const e=this.device.createShaderModule({label:"RocketShader",code:r.textContent||""});this.rocketPipeline=this.device.createRenderPipeline({label:"RocketPipeline",layout:this.device.createPipelineLayout({bindGroupLayouts:[this.rocketBindGroupLayout]}),vertex:{module:e,entryPoint:"vert_main",buffers:[{arrayStride:52,attributes:[{shaderLocation:0,offset:0,format:"float32x3"},{shaderLocation:1,offset:12,format:"float32x3"},{shaderLocation:2,offset:24,format:"float32x4"},{shaderLocation:3,offset:40,format:"float32x2"},{shaderLocation:4,offset:48,format:"float32"}]}]},fragment:{module:e,entryPoint:"frag_main",targets:[{format:"rgba16float"}]},primitive:{topology:"triangle-list",frontFace:"ccw",cullMode:"back"},depthStencil:{format:"depth24plus",depthWriteEnabled:!0,depthCompare:"less"}})}createExhaustPipeline(){this.exhaustBindGroupLayout=this.device.createBindGroupLayout({label:"ExhaustBindGroupLayout",entries:[{binding:0,visibility:GPUShaderStage.VERTEX|GPUShaderStage.FRAGMENT,buffer:{type:"uniform"}}]});const r=document.querySelector("#exhaust_shader");if(!r)throw new Error("exhaust_shader script element not found");const e=this.device.createShaderModule({label:"ExhaustShader",code:r.textContent||""}),t=this.device.createPipelineLayout({bindGroupLayouts:[this.exhaustBindGroupLayout]}),n=a=>({label:`ExhaustPipeline_${a}`,layout:t,vertex:{module:e,entryPoint:"vert_main",buffers:[{arrayStride:12,attributes:[{shaderLocation:0,offset:0,format:"float32x3"}]}]},fragment:{module:e,entryPoint:"frag_main",targets:[{format:"rgba16float",blend:{color:{srcFactor:"one",dstFactor:"one",operation:"add"},alpha:{srcFactor:"one",dstFactor:"one",operation:"add"}}}]},primitive:{topology:"triangle-list",frontFace:"ccw",cullMode:a},depthStencil:{format:"depth24plus",depthWriteEnabled:!1,depthCompare:"less"}});this.exhaustPipelineFront=this.device.createRenderPipeline(n("front")),this.exhaustPipelineBack=this.device.createRenderPipeline(n("back")),this.exhaustBindGroup=this.device.createBindGroup({label:"ExhaustBindGroup",layout:this.exhaustBindGroupLayout,entries:[{binding:0,resource:{buffer:this.exhaustUniformBuffer}}]})}createMipmapPipeline(){this.mipmapBindGroupLayout=this.device.createBindGroupLayout({label:"MipmapDownsampleBindGroupLayout",entries:[{binding:0,visibility:GPUShaderStage.FRAGMENT,texture:{sampleType:"float",viewDimension:"2d"}},{binding:1,visibility:GPUShaderStage.FRAGMENT,sampler:{type:"filtering"}}]});const r=this.device.createShaderModule({label:"MipmapShader",code:ee});this.mipmapPipeline=this.device.createRenderPipeline({label:"MipmapPipeline",layout:this.device.createPipelineLayout({bindGroupLayouts:[this.mipmapBindGroupLayout]}),vertex:{module:r,entryPoint:"vert_main"},fragment:{module:r,entryPoint:"frag_main",targets:[{format:"rgba16float"}]},primitive:{topology:"triangle-strip"}})}createRocketBuffers(r,e){this.rocketVertexBuffer=this.device.createBuffer({label:"RocketVertexBuffer",size:r.byteLength,usage:GPUBufferUsage.VERTEX|GPUBufferUsage.COPY_DST}),this.device.queue.writeBuffer(this.rocketVertexBuffer,0,r),this.rocketIndexBuffer=this.device.createBuffer({label:"RocketIndexBuffer",size:e.byteLength,usage:GPUBufferUsage.INDEX|GPUBufferUsage.COPY_DST}),this.device.queue.writeBuffer(this.rocketIndexBuffer,0,e),this.rocketIndexCount=e.length}createExhaustBuffers(){const e=new Float32Array(198);for(let n=0;n<=32;++n){const a=n==0?0:B,i=2*Math.PI*n/32;e[6*n]=a*Math.cos(i),e[6*n+1]=a*Math.sin(i),e[6*n+2]=A,e[6*n+3]=a*Math.cos(i),e[6*n+4]=a*Math.sin(i),e[6*n+5]=N}this.exhaustVertexBuffer=this.device.createBuffer({label:"ExhaustVertexBuffer",size:e.byteLength,usage:GPUBufferUsage.VERTEX|GPUBufferUsage.COPY_DST}),this.device.queue.writeBuffer(this.exhaustVertexBuffer,0,e);const t=new Uint32Array(384);for(let n=1;n<=32;++n){const a=n%32+1;t[12*n-12]=0,t[12*n-11]=2*a,t[12*n-10]=2*n,t[12*n-9]=2*n,t[12*n-8]=2*a,t[12*n-7]=2*a+1,t[12*n-6]=2*a+1,t[12*n-5]=2*n+1,t[12*n-4]=2*n,t[12*n-3]=1,t[12*n-2]=2*n+1,t[12*n-1]=2*a+1}this.exhaustIndexBuffer=this.device.createBuffer({label:"ExhaustIndexBuffer",size:t.byteLength,usage:GPUBufferUsage.INDEX|GPUBufferUsage.COPY_DST}),this.device.queue.writeBuffer(this.exhaustIndexBuffer,0,t),this.exhaustIndexCount=t.length}getRocketBindGroup(){const r=this.cameraView.textureManager,e=this.baseColorTextureWrapper.texture,t=this.occlusionRoughnessMetallicTextureWrapper.texture,n=this.normalMapTextureWrapper.texture;return this.rocketBindGroup&&this.cachedBaseColor===e&&this.cachedMetallic===t&&this.cachedNormal===n?this.rocketBindGroup:(this.cachedBaseColor=e,this.cachedMetallic=t,this.cachedNormal=n,this.rocketBindGroup=this.device.createBindGroup({label:"RocketBindGroup",layout:this.rocketBindGroupLayout,entries:[{binding:0,resource:{buffer:this.rocketUniformBuffer}},{binding:1,resource:r.linearSampler},{binding:2,resource:e.createView()},{binding:3,resource:t.createView()},{binding:4,resource:n.createView()},{binding:5,resource:this.envMapTexture.createView({dimension:"cube"})}]}),this.rocketBindGroup)}getEnvMapBindGroups(){const r=this.cameraView.textureManager,e=this.model.grid.getValue()?r.gridTexture:r.galaxyTexture;if(!e||!r.starTexture||!r.starTexture2||!r.blackbodyTexture||!r.dopplerTexture||!r.noiseTexture)return null;if(this.envMapBindGroups&&this.cachedEnvMapSkyTexture===e)return this.envMapBindGroups;this.cachedEnvMapSkyTexture=e,this.envMapBindGroups=[];for(let t=0;t<6;++t){const n=this.device.createBindGroup({label:`RocketEnvMapBindGroup_Face${t}`,layout:this.cameraView.bindGroupLayout,entries:[{binding:0,resource:{buffer:this.envMapUniformBuffers[t]}},{binding:1,resource:r.linearSampler},{binding:2,resource:r.rayDeflectionTexture.createView()},{binding:3,resource:r.rayInverseRadiusTexture.createView()},{binding:4,resource:e.createView({dimension:"cube"})},{binding:5,resource:r.starTexture.createView({dimension:"cube"})},{binding:6,resource:r.starTexture2.createView({dimension:"cube"})},{binding:7,resource:r.blackbodyTexture.createView()},{binding:8,resource:r.dopplerTexture.createView()},{binding:9,resource:r.noiseTexture.createView()},{binding:10,resource:r.nearestSampler}]});this.envMapBindGroups.push(n)}return this.envMapBindGroups}updateEnvMapUniforms(r,e,t,n){const a=this.model,i=new Float32Array(108);i[0]=a.t,i[1]=a.r,i[2]=a.worldTheta,i[3]=a.worldPhi,i[4]=a.p[0],i[5]=a.p[1],i[6]=a.p[2],i[7]=0,i[8]=a.kS[0],i[9]=a.kS[1],i[10]=a.kS[2],i[11]=a.kS[3],i[12]=a.rocketTau[1],i[13]=a.rocketTau[2],i[14]=a.rocketTau[3],i[15]=0,i[16]=e[0],i[17]=e[1],i[18]=e[2],i[19]=0,i[20]=t[0],i[21]=t[1],i[22]=t[2],i[23]=0,i[24]=n[0],i[25]=n[1],i[26]=n[2],i[27]=0,i[28]=a.starsMatrix[0],i[29]=a.starsMatrix[3],i[30]=a.starsMatrix[6],i[31]=0,i[32]=a.starsMatrix[1],i[33]=a.starsMatrix[4],i[34]=a.starsMatrix[7],i[35]=0,i[36]=a.starsMatrix[2],i[37]=a.starsMatrix[5],i[38]=a.starsMatrix[8],i[39]=0,i[40]=32,i[41]=32,i[42]=32,i[43]=0,i[44]=a.discDensity.getValue(),i[45]=a.discOpacity.getValue(),i[46]=a.discTemperature.getValue(),i[47]=0,i[48]=a.exposure.getValue(),i[49]=a.bloom.getValue();const p=a.grid.getValue()?0:this.cameraView.textureManager.getMinLoadedStarTextureLod();i[50]=p;const c=new Uint32Array(i.buffer);c[51]=a.lensing.getValue()?1:0,c[52]=a.doppler.getValue()?1:0,c[53]=a.grid.getValue()?1:0,c[54]=a.stars.getValue()?1:0,c[55]=a.highContrast.getValue()?1:0,i[56]=a.fovY,i[57]=0,i[58]=0,i[59]=0,i.set(this.cameraView.discParticles,60),this.device.queue.writeBuffer(this.envMapUniformBuffers[r],0,i)}setCameraUniforms(r,e){const t=this.model.cameraYaw.getValue()+this.model.cameraYawOffset-this.model.rocketYaw,n=this.model.rocketDistance.getValue()/2,a=.4*n,i=-a*Math.sin(this.model.rocketYaw),p=a*Math.cos(this.model.rocketYaw),c=Math.cos(t),s=Math.sin(t),d=Math.cos(this.model.cameraPitch.getValue()),l=Math.sin(this.model.cameraPitch.getValue()),v=[[c,0,-s,c*i-s*p],[-s*l,d,-c*l,-s*l*i-c*l*p],[s*d,l,c*d,-n+s*d*i+c*d*p],[0,0,0,1]],_=1/Math.tan(this.model.fovY/2),x=this.cameraView.canvas.width/this.cameraView.canvas.height,u=-100.1/(U-G),h=-2*U*G/(U-G),m=[[_/x,0,0,0],[0,_,0,0],[0,0,u,h],[0,0,-1,0]],g=new Float32Array(16);for(let T=0;T<4;++T)for(let y=0;y<4;++y){let C=0;for(let M=0;M<4;++M)C+=m[T][M]*v[M][y];g[y*4+T]=C}r.set(g);const b=[0,0,0];for(let T=0;T<3;++T)for(let y=0;y<3;++y)b[T]-=v[y][T]*v[y][3];e[0]=b[0],e[1]=b[1],e[2]=b[2]}renderEnvMap(r){const e=this.model,t=this.getEnvMapBindGroups();if(!t)return;const n=[{eW:[-e.rocketD[1],-e.rocketD[2],-e.rocketD[3]],eH:[-e.rocketH[1],-e.rocketH[2],-e.rocketH[3]],eD:[-e.rocketW[1],-e.rocketW[2],-e.rocketW[3]]},{eW:[e.rocketD[1],e.rocketD[2],e.rocketD[3]],eH:[-e.rocketH[1],-e.rocketH[2],-e.rocketH[3]],eD:[e.rocketW[1],e.rocketW[2],e.rocketW[3]]},{eW:[e.rocketW[1],e.rocketW[2],e.rocketW[3]],eH:[e.rocketD[1],e.rocketD[2],e.rocketD[3]],eD:[-e.rocketH[1],-e.rocketH[2],-e.rocketH[3]]},{eW:[e.rocketW[1],e.rocketW[2],e.rocketW[3]],eH:[-e.rocketD[1],-e.rocketD[2],-e.rocketD[3]],eD:[e.rocketH[1],e.rocketH[2],e.rocketH[3]]},{eW:[e.rocketW[1],e.rocketW[2],e.rocketW[3]],eH:[-e.rocketH[1],-e.rocketH[2],-e.rocketH[3]],eD:[-e.rocketD[1],-e.rocketD[2],-e.rocketD[3]]},{eW:[-e.rocketW[1],-e.rocketW[2],-e.rocketW[3]],eH:[-e.rocketH[1],-e.rocketH[2],-e.rocketH[3]],eD:[e.rocketD[1],e.rocketD[2],e.rocketD[3]]}];for(let a=0;a<6;++a){this.updateEnvMapUniforms(a,n[a].eW,n[a].eH,n[a].eD);const i=r.beginRenderPass({label:`RocketEnvMapPass_Face${a}`,colorAttachments:[{view:this.envMapTexture.createView({dimension:"2d",baseMipLevel:0,mipLevelCount:1,baseArrayLayer:a,arrayLayerCount:1}),loadOp:"clear",clearValue:{r:0,g:0,b:0,a:1},storeOp:"store"}]});i.setPipeline(this.cameraView.pipeline),i.setBindGroup(0,t[a]),i.setViewport(0,0,E,E,0,1),i.draw(4,1,0,0),i.end()}for(let a=1;a<L;++a){const i=E>>a;for(let p=0;p<6;++p){const c=this.device.createBindGroup({layout:this.mipmapBindGroupLayout,entries:[{binding:0,resource:this.envMapTexture.createView({dimension:"2d",baseMipLevel:a-1,mipLevelCount:1,baseArrayLayer:p,arrayLayerCount:1})},{binding:1,resource:this.cameraView.textureManager.linearSampler}]}),s=r.beginRenderPass({label:`RocketEnvMapMipmapPass_Level${a}_Face${p}`,colorAttachments:[{view:this.envMapTexture.createView({dimension:"2d",baseMipLevel:a,mipLevelCount:1,baseArrayLayer:p,arrayLayerCount:1}),loadOp:"clear",clearValue:{r:0,g:0,b:0,a:1},storeOp:"store"}]});s.setPipeline(this.mipmapPipeline),s.setBindGroup(0,c),s.setViewport(0,0,i,i,0,1),s.draw(4,1,0,0),s.end()}}}drawRocket(r){if(!this.rocketVertexBuffer||this.rocketIndexCount===0)return;const e=this.getRocketBindGroup();if(!e)return;const t=new Float32Array(20);this.setCameraUniforms(t.subarray(0,16),t.subarray(16,19)),this.device.queue.writeBuffer(this.rocketUniformBuffer,0,t),r.setPipeline(this.rocketPipeline),r.setBindGroup(0,e),r.setVertexBuffer(0,this.rocketVertexBuffer),r.setIndexBuffer(this.rocketIndexBuffer,"uint32"),r.drawIndexed(this.rocketIndexCount,1,0,0,0)}drawExhaust(r,e,t){if(!this.exhaustVertexBuffer||this.exhaustIndexCount===0)return;const n=.1*Math.pow(t,.75),a=[46/255*n,176/255*n,n],i=e*100,p=6.75+.5*Math.cos(i),c=5.75+.5*Math.cos((i+1)/Math.sqrt(2)),s=4.75+.5*Math.cos((i+2)/Math.sqrt(3)),d=B*B,l=[p/d,c/d,s/d],v=27+2*Math.cos((i+1)/Math.sqrt(2)),_=23+2*Math.cos((i+2)/Math.sqrt(3)),x=19+2*Math.cos(i),u=N-A,h=[v/u,_/u,x/u],m=new Float32Array(32);this.setCameraUniforms(m.subarray(0,16),m.subarray(16,19)),m[20]=a[0],m[21]=a[1],m[22]=a[2],m[24]=l[0],m[25]=l[1],m[26]=l[2],m[28]=h[0],m[29]=h[1],m[30]=h[2],this.device.queue.writeBuffer(this.exhaustUniformBuffer,0,m),r.setVertexBuffer(0,this.exhaustVertexBuffer),r.setIndexBuffer(this.exhaustIndexBuffer,"uint32"),r.setBindGroup(0,this.exhaustBindGroup),r.setPipeline(this.exhaustPipelineBack),r.drawIndexed(this.exhaustIndexCount,1,0,0,0),r.setPipeline(this.exhaustPipelineFront),r.drawIndexed(this.exhaustIndexCount,1,0,0,0)}}class ne{constructor(r,e,t){o(this,"model");o(this,"rootElement");o(this,"device");o(this,"devicePixelRatio");o(this,"canvas");o(this,"errorPanel");o(this,"errorPanelShown");o(this,"context");o(this,"canvasFormat");o(this,"uniformBuffer");o(this,"bindGroupLayout");o(this,"pipelineLayout");o(this,"pipeline",null);o(this,"bindGroup",null);o(this,"cachedSkyTexture",null);o(this,"textureManager");o(this,"shaderManager");o(this,"rocketManager");o(this,"bloom");o(this,"lastTauSeconds");o(this,"lastFrameTime");o(this,"numFrames",0);o(this,"drag",!1);o(this,"previousMouseX");o(this,"previousMouseY");o(this,"hidden",!1);o(this,"discParticles");this.model=r,this.rootElement=e,this.device=t,this.devicePixelRatio=this.getDevicePixelRatio();const n=e.querySelector("#camera_view"),a=e.querySelector("#cv_error_panel");if(!n)throw new Error("camera_view canvas not found");if(!a)throw new Error("cv_error_panel not found");this.canvas=n,this.canvas.style.width=`${e.clientWidth}px`,this.canvas.style.height=`${e.clientHeight}px`,this.canvas.width=e.clientWidth*this.devicePixelRatio,this.canvas.height=e.clientHeight*this.devicePixelRatio,this.errorPanel=a,this.errorPanelShown=!1;const i=this.canvas.getContext("webgpu");if(!i)throw new Error("Could not get WebGPU context");this.context=i,this.canvasFormat=navigator.gpu.getPreferredCanvasFormat(),this.context.configure({device:this.device,format:this.canvasFormat,alphaMode:"opaque"}),this.uniformBuffer=this.device.createBuffer({size:432,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST}),this.bindGroupLayout=this.device.createBindGroupLayout({entries:[{binding:0,visibility:GPUShaderStage.VERTEX|GPUShaderStage.FRAGMENT,buffer:{type:"uniform"}},{binding:1,visibility:GPUShaderStage.FRAGMENT,sampler:{type:"filtering"}},{binding:2,visibility:GPUShaderStage.FRAGMENT,texture:{sampleType:"float",viewDimension:"2d"}},{binding:3,visibility:GPUShaderStage.FRAGMENT,texture:{sampleType:"float",viewDimension:"2d"}},{binding:4,visibility:GPUShaderStage.FRAGMENT,texture:{sampleType:"float",viewDimension:"cube"}},{binding:5,visibility:GPUShaderStage.FRAGMENT,texture:{sampleType:"float",viewDimension:"cube"}},{binding:6,visibility:GPUShaderStage.FRAGMENT,texture:{sampleType:"float",viewDimension:"cube"}},{binding:7,visibility:GPUShaderStage.FRAGMENT,texture:{sampleType:"float",viewDimension:"2d"}},{binding:8,visibility:GPUShaderStage.FRAGMENT,texture:{sampleType:"float",viewDimension:"3d"}},{binding:9,visibility:GPUShaderStage.FRAGMENT,texture:{sampleType:"float",viewDimension:"2d"}},{binding:10,visibility:GPUShaderStage.FRAGMENT,sampler:{type:"non-filtering"}}]}),this.pipelineLayout=this.device.createPipelineLayout({bindGroupLayouts:[this.bindGroupLayout]}),this.textureManager=new Q(e,this.device),this.shaderManager=new J(r,this.textureManager,this.device),this.rocketManager=new te(r,this),this.bloom=new $(this.device,this.canvasFormat,this.canvas.width,this.canvas.height),this.lastTauSeconds=Date.now()/1e3,this.lastFrameTime=void 0,this.numFrames=0,this.drag=!1,this.previousMouseX=void 0,this.previousMouseY=void 0,this.hidden=!1;const p=3,c=12,s=function(_,x,u){const h=(x-_)/(u-_),m=1e4;let g=0;for(let b=0;b<m;++b){const T=1/m,y=(b+.5)/m;g+=T/Math.sqrt((1-y*y)*(1-h*y*y))}return Math.PI*Math.sqrt(u-_)/(4*g)};this.discParticles=new Float32Array(48);let d=0,l=42;const v=()=>{let _=Math.sin(l++)*1e4;return _-Math.floor(_)};for(let _=p;_<c;_+=.75){const x=.1*v(),h=1/(_*(1+x)/(1-x)),m=1/_,g=1-h-m,b=2*Math.PI*v(),T=s(h,m,g);this.discParticles[d++]=h,this.discParticles[d++]=m,this.discParticles[d++]=b,this.discParticles[d++]=T}window.addEventListener("mousedown",_=>this.onMouseDown(_)),window.addEventListener("mousemove",_=>this.onMouseMove(_)),window.addEventListener("mouseup",()=>this.onMouseUp()),window.addEventListener("resize",()=>this.onResize()),document.addEventListener("visibilitychange",()=>{this.hidden=document.hidden,this.hidden||(this.lastFrameTime=void 0)}),requestAnimationFrame(()=>this.onRender())}getBindGroup(){const r=this.textureManager,e=r.rayDeflectionTexture,t=r.rayInverseRadiusTexture,n=r.noiseTexture,a=r.starTexture,i=r.starTexture2,p=r.blackbodyTexture,c=r.dopplerTexture;if(!e||!t||!n||!a||!i||!p||!c)return null;const s=this.model.grid.getValue()?this.textureManager.gridTexture:this.textureManager.galaxyTexture;return s?this.bindGroup&&this.cachedSkyTexture===s?this.bindGroup:(this.cachedSkyTexture=s,this.bindGroup=this.device.createBindGroup({layout:this.bindGroupLayout,entries:[{binding:0,resource:{buffer:this.uniformBuffer}},{binding:1,resource:this.textureManager.linearSampler},{binding:2,resource:e.createView()},{binding:3,resource:t.createView()},{binding:4,resource:s.createView({dimension:"cube"})},{binding:5,resource:a.createView({dimension:"cube"})},{binding:6,resource:i.createView({dimension:"cube"})},{binding:7,resource:p.createView()},{binding:8,resource:c.createView()},{binding:9,resource:n.createView()},{binding:10,resource:this.textureManager.nearestSampler}]}),this.bindGroup):null}updateUniforms(){const r=this.model,e=new Float32Array(108);e[0]=r.t,e[1]=r.r,e[2]=r.worldTheta,e[3]=r.worldPhi,e[4]=r.p[0],e[5]=r.p[1],e[6]=r.p[2],e[7]=0,e[8]=r.kS[0],e[9]=r.kS[1],e[10]=r.kS[2],e[11]=r.kS[3],e[12]=r.eTau[1],e[13]=r.eTau[2],e[14]=r.eTau[3],e[15]=0,e[16]=r.eW[1],e[17]=r.eW[2],e[18]=r.eW[3],e[19]=0,e[20]=r.eH[1],e[21]=r.eH[2],e[22]=r.eH[3],e[23]=0,e[24]=r.eD[1],e[25]=r.eD[2],e[26]=r.eD[3],e[27]=0,e[28]=r.starsMatrix[0],e[29]=r.starsMatrix[3],e[30]=r.starsMatrix[6],e[31]=0,e[32]=r.starsMatrix[1],e[33]=r.starsMatrix[4],e[34]=r.starsMatrix[7],e[35]=0,e[36]=r.starsMatrix[2],e[37]=r.starsMatrix[5],e[38]=r.starsMatrix[8],e[39]=0;const t=Math.tan(r.fovY/2),n=this.canvas.height/(2*t);e[40]=this.canvas.width/2,e[41]=this.canvas.height/2,e[42]=n,e[43]=0,e[44]=r.discDensity.getValue(),e[45]=r.discOpacity.getValue(),e[46]=r.discTemperature.getValue(),e[47]=0,e[48]=r.exposure.getValue(),e[49]=r.bloom.getValue();const a=r.grid.getValue()?0:this.textureManager.getMinLoadedStarTextureLod();e[50]=a;const i=new Uint32Array(e.buffer);i[51]=r.lensing.getValue()?1:0,i[52]=r.doppler.getValue()?1:0,i[53]=r.grid.getValue()?1:0,i[54]=r.stars.getValue()?1:0,i[55]=r.highContrast.getValue()?1:0,e[56]=r.fovY,e[57]=0,e[58]=0,e[59]=0,e.set(this.discParticles,60),this.device.queue.writeBuffer(this.uniformBuffer,0,e)}onRender(){if(this.hidden)return;const r=this.shaderManager.getProgram();if(!r){requestAnimationFrame(()=>this.onRender());return}this.pipeline||(this.pipeline=this.device.createRenderPipeline({label:"BlackHoleRenderPipeline",layout:this.pipelineLayout,vertex:{module:r,entryPoint:"vert_main"},fragment:{module:r,entryPoint:"frag_main",targets:[{format:"rgba16float"}]},primitive:{topology:"triangle-strip"}}));const e=this.getBindGroup();if(!e){requestAnimationFrame(()=>this.onRender());return}const t=Date.now()/1e3,n=t-this.lastTauSeconds;this.lastTauSeconds=t,this.updateUniforms();const a=this.device.createCommandEncoder(),i=this.context.getCurrentTexture().createView();this.model.rocket.getValue()&&this.rocketManager.renderEnvMap(a);const p=this.bloom.begin(),c={colorAttachments:[{view:p,clearValue:{r:0,g:0,b:0,a:1},loadOp:"clear",storeOp:"store"}]},s=a.beginRenderPass(c);if(s.setPipeline(this.pipeline),s.setBindGroup(0,e),s.setViewport(1,1,this.canvas.width,this.canvas.height,0,1),s.draw(4,1,0,0),s.end(),this.model.rocket.getValue()){const d={colorAttachments:[{view:p,loadOp:"load",storeOp:"store"}],depthStencilAttachment:{view:this.bloom.depthTexture.createView(),depthClearValue:1,depthLoadOp:"clear",depthStoreOp:"discard"}},l=a.beginRenderPass(d);l.setViewport(1,1,this.canvas.width,this.canvas.height,0,1),this.rocketManager.drawRocket(l),this.model.gForce>0&&this.rocketManager.drawExhaust(l,t,this.model.gForce),l.end()}this.bloom.end(a,i,this.model.bloom.getValue(),this.model.exposure.getValue(),this.model.highContrast.getValue()),this.device.queue.submit([a.finish()]),this.model.updateOrbit(n),requestAnimationFrame(()=>this.onRender()),this.checkFrameRate()}checkFrameRate(){const r=Date.now();this.lastFrameTime||(this.lastFrameTime=r,this.numFrames=0),this.numFrames+=1,r>this.lastFrameTime+1e3&&(this.numFrames<=10&&this.model.stars.getValue()&&!this.errorPanelShown&&(this.model.stars.setValue(!1),this.errorPanel.innerHTML="Stars have been automatically disabled to improve performance. You can re-enable them from the left hand side panel.",this.errorPanel.classList.toggle("cv-hidden",!1),this.errorPanel.classList.toggle("cv-warning",!0),this.errorPanelShown=!0),this.lastFrameTime=r,this.numFrames=0)}onMouseDown(r){this.previousMouseX=r.screenX,this.previousMouseY=r.screenY;const e=r.target;this.drag=e.tagName!="INPUT"&&!r.ctrlKey}onMouseMove(r){const e=r.screenX,t=r.screenY;if(this.drag){let a=this.model.cameraYaw.getValue(),i=this.model.cameraPitch.getValue();const p=this.previousMouseX??e,c=this.previousMouseY??t;a+=(p-e)/500,i-=(c-t)/500,this.model.cameraYaw.setValue(a-2*Math.PI*Math.floor(a/(2*Math.PI))),this.model.cameraPitch.setValue(i)}this.previousMouseX=e,this.previousMouseY=t}onMouseUp(){this.drag=!1}onResize(){const r=this.rootElement;this.devicePixelRatio=this.getDevicePixelRatio(),this.canvas.style.width=`${r.clientWidth}px`,this.canvas.style.height=`${r.clientHeight}px`,this.canvas.width=r.clientWidth*this.devicePixelRatio,this.canvas.height=r.clientHeight*this.devicePixelRatio,this.bloom.resize(this.canvas.width,this.canvas.height)}getDevicePixelRatio(){return this.model.highDefinition.getValue()?window.devicePixelRatio:1}}function I(f,r,e){let t=document.getElementById(f);t||(t=document.createElement("script"),t.id=f,t.setAttribute("type",r),document.body.appendChild(t)),t.textContent=e}I("black_hole_shader","text/wgsl",Y);I("rocket_shader","text/wgsl",X);I("exhaust_shader","text/wgsl",j);window.addEventListener("DOMContentLoaded",async()=>{if(!navigator.gpu){const s=document.querySelector("#cv_error_panel");s&&(s.innerHTML="WebGPU is not supported in this browser. Please use a WebGPU-enabled browser (like Chrome or Edge).",s.classList.toggle("cv-hidden",!1));return}const f=await navigator.gpu.requestAdapter();if(!f){const s=document.querySelector("#cv_error_panel");s&&(s.innerHTML="Failed to request WebGPU adapter.",s.classList.toggle("cv-hidden",!1));return}const r=[];f.features.has("float32-filterable")&&r.push("float32-filterable");const e=await f.requestDevice({requiredFeatures:r}),t=new q;new z(t);const n=new URLSearchParams(window.location.search),a=n.has("hide_menu")&&n.get("hide_menu")!=="false"&&n.get("hide_menu")!=="0",i=n.has("hide_orbit")&&n.get("hide_orbit")!=="false"&&n.get("hide_orbit")!=="0",p=document.body.querySelector("#settings_panel");p&&new H(p,t,a);const c=document.body.querySelector("#orbit_panel");c&&new W(c,t,i),window.addEventListener("error",s=>{const d=document.querySelector("#cv_error_panel");d&&(d.innerHTML="JS Error: "+s.message,d.classList.toggle("cv-hidden",!1))}),window.addEventListener("unhandledrejection",s=>{const d=document.querySelector("#cv_error_panel");d&&(d.innerHTML="Promise Error: "+s.reason,d.classList.toggle("cv-hidden",!1))}),new ne(t,document.body,e)});
