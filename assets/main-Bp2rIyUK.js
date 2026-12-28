var V=Object.defineProperty;var H=(i,e,r)=>e in i?V(i,e,{enumerable:!0,configurable:!0,writable:!0,value:r}):i[e]=r;var l=(i,e,r)=>H(i,typeof e!="symbol"?e+"":e,r);import"./modulepreload-polyfill-B5Qt9EMX.js";import{M as W,U as j,S as Y,O as Z}from"./orbit_panel-DHXczFSo.js";const $=`/**\r
 * @file exhaust_vertex_shader.glsl\r
 * @brief Vertex shader for the rocket's volume-rendered engine exhaust.\r
 *\r
 * Architecture & Mathematics:\r
 * - This shader processes the vertices defining the outer shell (cylindrical bounds) of the rocket exhaust.\r
 * - It projects the vertices into clip space using the model-view-projection matrix for rasterization.\r
 * - Crucially, it passes the raw local object-space \`position\` attribute to the fragment shader.\r
 * - In the fragment shader, this local coordinate is used to compute the ray direction in object space\r
 *   (i.e., relative to the exhaust cylinder's local frame) to perform volume raymarching through the flame density field.\r
 */\r
\r
// Model-View-Projection matrix to transform vertices from object space to clip space\r
uniform mat4 model_view_proj_matrix;\r
\r
// Local object-space vertex coordinate input\r
layout(location = 0) in vec3 position_attribute;\r
\r
// Output local object-space coordinate to interpolate and pass to the fragment shader\r
out vec3 position;\r
\r
void main() {\r
  // Pass the raw local object space position directly. It is interpolated and used in the\r
  // fragment shader to determine the ray entry and exit coordinates for volume raymarching.\r
  position = position_attribute;\r
  \r
  // Transform the object space position into clip space for rendering\r
  gl_Position = model_view_proj_matrix * vec4(position, 1.0);\r
}\r
`,Q=`/**\r
 * @file exhaust_fragment_shader.glsl\r
 * @brief Volumetric raymarching fragment shader for rendering the rocket's engine exhaust plume.\r
 *\r
 * Physics & Mathematics:\r
 * - The exhaust plume is modeled as a hot, emitting gas contained within a finite cylinder.\r
 * - The cylinder is centered along the local z-axis, with radius R (\`RADIUS\`) and extending from\r
 *   z = Z_MIN to z = Z_MAX.\r
 * - The emission density profile \\rho at any local coordinate (x, y, z) is modeled using an exponential decay:\r
 *     \\rho(r, z) = \\exp(-k_r * r^2 - k_z * (Z_MAX - z))\r
 *   where:\r
 *     - r^2 = x^2 + y^2 is the squared radial distance from the cylinder's axis.\r
 *     - (Z_MAX - z) is the distance from the engine nozzle (which sits at Z_MAX).\r
 *     - k_r and k_z are extinction/density coefficients that can be varied per color channel\r
 *       (r, g, b) to simulate chromatic absorption/emission effects (e.g. cooler outer boundaries).\r
 *\r
 * Ray-Cylinder Intersection Derivation:\r
 * - A ray is parameterized in object space as:\r
 *     \\vec{p}(t) = \\vec{o} + t \\vec{d}\r
 *   where:\r
 *     - \\vec{o} is the camera position in object space (\`camera\`).\r
 *     - \\vec{d} is the normalized direction vector from the camera to the current fragment (\`dir\`).\r
 * - To find the intersection of the ray with the infinite cylinder boundary x^2 + y^2 = R^2:\r
 *     (o_x + t d_x)^2 + (o_y + t d_y)^2 = R^2\r
 *   Expanding and grouping in terms of t:\r
 *     (d_x^2 + d_y^2) t^2 + 2 (o_x d_x + o_y d_y) t + (o_x^2 + o_y^2 - R^2) = 0\r
 *   This is a quadratic equation a t^2 + 2b t + c = 0, where:\r
 *     - a = d_x^2 + d_y^2  (dot(dir.xy, dir.xy))\r
 *     - b = o_x d_x + o_y d_y  (dot(camera.xy, dir.xy))\r
 *     - c = o_x^2 + o_y^2 - R^2  (dot(camera.xy, camera.xy) - RADIUS^2)\r
 *   The discriminant is:\r
 *     D = b^2 - a * c = b^2 - a * (o_x^2 + o_y^2 - R^2)\r
 *   If D >= 0, the ray intersects the infinite cylinder at:\r
 *     t = (-b \\pm \\sqrt{D}) / a\r
 *\r
 * Volume Boundary Clipping:\r
 * - We find the cylinder shell intersection times t_min = (-b - \\sqrt{D})/a and t_max = (-b + \\sqrt{D})/a.\r
 * - Since we only render in front of the camera, we clamp t_min to >= 0.\r
 * - The ray path must also be clipped to the finite z-interval [Z_MIN, Z_MAX]:\r
 *     z(t) = o_z + t d_z\r
 *   - If d_z > 0:\r
 *       t_min = \\max(t_min, (Z_MIN - o_z) / d_z)\r
 *       t_max = \\min(t_max, (Z_MAX - o_z) / d_z)\r
 *   - If d_z < 0 (pointing backward along z):\r
 *       t_min = \\max(t_min, (Z_MAX - o_z) / d_z)\r
 *       t_max = \\min(t_max, (Z_MIN - o_z) / d_z)\r
 * - If t_min < t_max, the ray segment inside the finite cylinder is valid.\r
 *\r
 * Volumetric Integration (Riemann Sum):\r
 * - The integral of emitted light along the ray path within the volume is:\r
 *     I = \\int_{t_{min}}^{t_{max}} \\text{intensity} * \\exp(-k_r * r(t)^2 - k_z * (Z_MAX - z(t))) dt\r
 * - We approximate this integral numerically by sampling at N = 16 discrete points.\r
 * - The step size is dt = (t_max - t_min) / N.\r
 * - For each step i \\in [0, N-1], we sample at the midpoint:\r
 *     t = t_min + (i + 0.5) * dt\r
 *   And accumulate the local emissions multiplied by dt.\r
 */\r
\r
// Camera position in the rocket's local object space\r
uniform vec3 camera;\r
\r
// Global scale factor for emission intensity (RGB)\r
uniform vec3 intensity;\r
\r
// Radial decay coefficients (RGB) for the exponential density profile\r
uniform vec3 k_r;\r
\r
// Longitudinal decay coefficients (RGB) along the length of the plume\r
uniform vec3 k_z;\r
\r
// Interpolated local object-space coordinate of the fragment\r
in vec3 position;\r
\r
// Output fragment color\r
layout(location = 0) out vec4 frag_color;\r
\r
void main() {\r
  // Initialize output color as black/empty (no emission)\r
  frag_color = vec4(0.0);\r
\r
  // Compute the ray direction in local object space\r
  vec3 dir = normalize(position - camera);\r
  \r
  // Solve the quadratic equation for ray-cylinder intersection: a*t^2 + 2*b*t + (c - R^2) = 0\r
  float a = dot(dir.xy, dir.xy);\r
  float b = dot(camera.xy, dir.xy);\r
  float c = dot(camera.xy, camera.xy);\r
  float discriminant = b * b - a * (c - RADIUS * RADIUS);\r
  \r
  if (discriminant >= 0.0) {\r
    // Ray intersects the infinite cylinder. Find entry and exit times.\r
    float t_min = max((-b - sqrt(discriminant)) / a, 0.0);\r
    float t_max = (-b + sqrt(discriminant)) / a;\r
    \r
    // Clip the intersection times to the cylinder's longitudinal boundaries [Z_MIN, Z_MAX]\r
    if (dir.z > 0.0) {\r
      t_min = max(t_min, (Z_MIN - camera.z) / dir.z);\r
      t_max = min(t_max, (Z_MAX - camera.z) / dir.z);\r
    } else {\r
      t_min = max(t_min, (Z_MAX - camera.z) / dir.z);\r
      t_max = min(t_max, (Z_MIN - camera.z) / dir.z);\r
    }\r
    \r
    // If the ray segment overlapping the cylinder volume is non-empty, perform numerical integration\r
    if (t_min < t_max) {\r
      const int N = 16;\r
      vec3 emitted = vec3(0.0);\r
      float dt = (t_max - t_min) / float(N);\r
      float t = t_min + 0.5 * dt; // Start at the midpoint of the first step\r
      \r
      // Perform Midpoint Riemann Sum to integrate emission along the ray segment\r
      for (int i = 0; i < N; ++i) {\r
        // Calculate r^2 at parameter t:\r
        // r^2 = (camera.x + t*dir.x)^2 + (camera.y + t*dir.y)^2\r
        //     = a*t^2 + 2*b*t + c (where a, b, c are the components computed above without the R^2 term)\r
        float r2 = ((a * t + 2.0 * b) * t) + c;\r
        \r
        // Calculate z at parameter t:\r
        float z = camera.z + t * dir.z;\r
        \r
        // Accumulate local emission: exp(-k_r * r^2 - k_z * (Z_MAX - z))\r
        emitted += exp(- k_r * r2 - k_z * (Z_MAX - z));\r
        \r
        // Move to the next step midpoint\r
        t += dt;\r
      }\r
      \r
      // The integrated color is scaled by intensity, the step size dt, and the accumulated density\r
      frag_color = vec4(intensity * emitted * dt, 0.0);\r
    }\r
  }\r
}\r
`,K=`/**\r
 * @file rocket_vertex_shader.glsl\r
 * @brief Vertex shader for the rocket 3D mesh rendering.\r
 *\r
 * Architecture & Mathematics:\r
 * - This shader prepares the geometry of the rocket mesh for Physically-Based Rendering (PBR)\r
 *   in the fragment shader.\r
 * - It takes vertex positions, normals, tangents, texture coordinates (uv), and pre-baked\r
 *   ambient occlusion values.\r
 * - It outputs these values in the object-space coordinate system of the rocket, which allows\r
 *   the fragment shader to compute local lighting (e.g. normal mapping, view-vector computation)\r
 *   without having to transform all calculations to world space.\r
 * - The vertex positions are projected to clip space using the Model-View-Projection matrix\r
 *   \`model_view_proj_matrix\` which defines the camera's perspective and translation.\r
 */\r
\r
// Model-View-Projection matrix to transform local coordinates to clip space\r
uniform mat4 model_view_proj_matrix;\r
\r
// Local object-space vertex position\r
layout(location = 0) in vec3 position_attribute;\r
\r
// Geometric vertex normal (perpendicular to surface) in object space\r
layout(location = 1) in vec3 normal_attribute;\r
\r
// Tangent vector used for constructing the local orthonormal tangent space basis (TBN)\r
layout(location = 2) in vec4 tangent_attribute;\r
\r
// Texture coordinates for base color, normal map, and roughness/metalness maps\r
layout(location = 3) in vec2 uv_attribute;\r
\r
// Precomputed ambient occlusion factor (0 = fully occluded/shadowed, 1 = unoccluded)\r
layout(location = 4) in float ambient_occlusion_attribute;\r
\r
// Output variables interpolated across polygons and received by the fragment shader\r
out vec3 position;\r
out vec3 normal;\r
out vec3 tangent;\r
out vec2 uv;\r
out float ambient_occlusion;\r
\r
void main() {\r
  // Pass object-space attributes directly. The fragment shader will interpolate these\r
  // vectors to compute view vectors, reflection directions, and tangent-space normal perturbations.\r
  position = position_attribute;\r
  normal = normal_attribute;\r
  \r
  // Tangent's w-component is used to determine bitangent sign, but here we extract xyz\r
  tangent = tangent_attribute.xyz;\r
  uv = uv_attribute;\r
  ambient_occlusion = ambient_occlusion_attribute;\r
  \r
  // Transform the local vertex coordinates to clip space for rasterization\r
  gl_Position = model_view_proj_matrix * vec4(position, 1.0);\r
}\r
`,J=`/**\r
 * @file rocket_fragment_shader.glsl\r
 * @brief Physically-Based Rendering (PBR) fragment shader for shading the rocket using the Cook-Torrance BRDF.\r
 *\r
 * Physics & Mathematics of the Cook-Torrance PBR Model:\r
 * - Surfaces are modeled as a collection of microscopic, perfectly reflective mirror-like facets (microfacets).\r
 * - The bidirectional reflectance distribution function (BRDF) f(l, v) describes how light from direction l\r
 *   reflects into viewing direction v:\r
 *     f(l, v) = f_diffuse + f_specular\r
 *\r
 * Diffuse Component (Lambertian):\r
 * - f_diffuse = (1 - F) * (albedo / \\pi)\r
 * - Under conservation of energy, the diffuse part represents light that penetrates the surface, scatters\r
 *   sub-surface, and re-emerges isotropically. The (1 - F) factor ensures that light reflected specularly is\r
 *   not also diffused.\r
 *\r
 * Specular Component (Microfacet Cook-Torrance):\r
 * - f_specular = D * F * G / (4 * (n \\cdot l) * (n \\cdot v))\r
 * - Let's define the terms:\r
 *   1. D: Microfacet Distribution Function (NDF). We use the Trowbridge-Reitz (GGX) distribution:\r
 *        D(h) = \\alpha^2 / (\\pi * ((n \\cdot h)^2 * (\\alpha^2 - 1) + 1)^2)\r
 *        where:\r
 *          - h = \\text{normalize}(v + l) is the half-vector between light and view directions.\r
 *          - \\alpha = \\text{roughness}^2 is the linear roughness squared.\r
 *          - D(h) measures the fraction of microfacets aligned with the half-vector h.\r
 *\r
 *   2. F: Fresnel Reflection Coefficient. We use the Fresnel-Schlick approximation:\r
 *        F(h, v) = F_0 + (1 - F_0) * (1 - (h \\cdot v))^5\r
 *        where:\r
 *          - F_0 is the specular reflectance at normal incidence.\r
 *          - For dielectrics, F_0 \\approx 0.04.\r
 *          - For metals, F_0 is equal to the base color of the metal, and the diffuse albedo becomes zero (metallic absorption).\r
 *\r
 *   3. G: Geometric Attenuation Factor. Combined with the 1 / (4 * (n \\cdot l) * (n \\cdot v)) denominator, we express it\r
 *      via the Visiblity function V = G / (4 * (n \\cdot l) * (n \\cdot v)). We use the Height-Correlated Smith Joint model:\r
 *        V(l, v) = 0.5 / (a + b)\r
 *        where:\r
 *          a = (n \\cdot l) * \\sqrt{(n \\cdot v)^2 * (1 - \\alpha^2) + \\alpha^2}\r
 *          b = (n \\cdot v) * \\sqrt{(n \\cdot l)^2 * (1 - \\alpha^2) + \\alpha^2}\r
 *          \\alpha^2 = \\text{roughness}^4.\r
 *\r
 * Image-Based Lighting (IBL) & Split-Sum Approximation:\r
 * - We integrate incoming light from the environment map texture (\`env_map_texture\`) over the hemisphere:\r
 *     L_{out}(v) = \\int f(l, v) * L_{in}(l) * (n \\cdot l) dl\r
 * - This is solved in two ways based on roughness:\r
 *   1. Large Roughness (Specular & Diffuse Integration):\r
 *      - We use numerical integration over a spherical grid of size N_Z * N_PHI = 24 samples.\r
 *      - The environment map is sampled at a low-resolution Mipmap level (LOD) representing the solid angle\r
 *        of the sample cone: LOD = 0.5 * log2(\\Omega_{sample} / \\Omega_{texel}).\r
 *   2. Small Roughness (Importance Specular Sampling):\r
 *      - When roughness is small (\\alpha^2 < 0.0625), uniform hemispherical sampling suffers from high variance (aliasing).\r
 *      - We use Quasi-Monte Carlo (QMC) Importance Sampling of the GGX NDF.\r
 *      - Points from the 1D Van der Corput low-discrepancy sequence (Hammersley sequence) are mapped to tangent-space\r
 *        half-vectors h distributed according to the GGX NDF:\r
 *          \\cos\\theta = \\sqrt{ (1 - u_1) / (u_1 * (\\alpha^2 - 1) + 1) }\r
 *          \\phi = 2 * \\pi * u_2\r
 *      - The reflection direction l = \\text{reflect}(-v, h) is computed, and the environment map is sampled.\r
 *      - The probability density function (PDF) of GGX is:\r
 *          pdf = D * (n \\cdot h) / (4 * (v \\cdot h))\r
 *      - To prevent aliasing, the Mipmap level (LOD) is selected dynamically using the inverse PDF:\r
 *          LOD = -0.5 * log2(pdf * SAMPLE_COUNT * \\Omega_{texel})\r
 */\r
\r
const float PI = 3.141592653589793;\r
\r
// First 32 terms of the 1D Van Der Corput low-discrepancy sequence (base 2).\r
// Used to construct Hammersley points on the unit square for low-variance Monte Carlo integration.\r
const float VAN_DER_CORPUT[32] = float[32](\r
  0.00000, 0.50000, 0.25000, 0.75000, 0.12500, 0.62500, 0.37500, 0.87500,\r
  0.06250, 0.56250, 0.31250, 0.81250, 0.18750, 0.68750, 0.43750, 0.93750,\r
  0.03125, 0.53125, 0.28125, 0.78125, 0.15625, 0.65625, 0.40625, 0.90625,\r
  0.09375, 0.59375, 0.34375, 0.84375, 0.21875, 0.71875, 0.46875, 0.96875\r
);\r
\r
// Camera/observer coordinate in rocket object space\r
uniform vec3 camera;\r
\r
// Textures mapping base color (albedo), occlusion/roughness/metallic factors, normals, and environment\r
uniform sampler2D base_color_texture;\r
uniform sampler2D occlusion_roughness_metallic_texture;\r
uniform sampler2D normal_map_texture;\r
uniform samplerCube env_map_texture;\r
\r
// Inputs interpolated from the vertex shader\r
in vec3 position;           // Fragment position in object space.\r
in vec3 normal;             // Geometric surface normal in object space.\r
in vec3 tangent;            // Geometric surface tangent in object space.\r
in vec2 uv;                 // Texture coordinate.\r
in float ambient_occlusion; // Precomputed ambient occlusion (0 = full shade, 1 = no shade).\r
\r
layout(location = 0) out vec4 frag_color;\r
\r
// Local surface properties structure\r
struct Surface {\r
  vec3 n;              // Perturbed normal vector in object space.\r
  vec3 tx;             // Perturbed tangent vector (x-axis of tangent space) in object space.\r
  vec3 ty;             // Perturbed bitangent vector (y-axis of tangent space) in object space.\r
  float occlusion;     // Combined ambient occlusion (texel occlusion * vertex occlusion).\r
  float alpha_sq;      // Fourth power of roughness (\\alpha^2 = roughness^4), used in GGX math.\r
  vec3 albedo;         // Diffuse albedo color.\r
  vec3 f0;             // Specular reflectance at normal incidence.\r
};\r
\r
/**\r
 * @brief Computes the perturbed normal in object space using tangent space normal mapping.\r
 * @return Normalized perturbed normal vector.\r
 */\r
vec3 ComputeNormal() {\r
  // Read tangent-space normal from normal map. The texture stores normal components in [0, 1].\r
  // We map them back to the [-1, 1] range.\r
  vec3 n = texture(normal_map_texture, uv).xyz * 2.0 - vec3(1.0);\r
  \r
  // Construct the geometric tangent space basis (TBN matrix) in object space.\r
  vec3 ez = normalize(normal);\r
  vec3 ex = normalize(tangent);\r
  vec3 ey = cross(ez, ex); // Bitangent\r
  \r
  // Transform the normal vector from tangent space to object space\r
  return normalize(n.x * ex + n.y * ey + n.z * ez);\r
}\r
\r
/**\r
 * @brief Populates the Surface struct with materials data read from PBR maps.\r
 * @return Surface properties.\r
 */\r
Surface ComputeSurface() {\r
  Surface surface;\r
  surface.n = ComputeNormal();\r
  \r
  // Create an orthonormal basis in object space aligned with the perturbed normal.\r
  // Using Gram-Schmidt-like orthogonalization:\r
  surface.ty = normalize(cross(surface.n, tangent));\r
  surface.tx = cross(surface.ty, surface.n);\r
\r
  // Read occlusion (Red channel), roughness (Green channel), and metallic (Blue channel) PBR values\r
  vec3 occlusion_roughness_metallic =\r
      texture(occlusion_roughness_metallic_texture, uv).rgb;\r
      \r
  // Combine texture-based ambient occlusion with geometry-based vertex occlusion\r
  surface.occlusion = occlusion_roughness_metallic.r * ambient_occlusion;\r
  \r
  float roughness = occlusion_roughness_metallic.g;\r
  float metallic = occlusion_roughness_metallic.b;\r
  \r
  // Compute linear roughness term alpha = roughness^2\r
  float alpha = roughness * roughness;\r
  // Store alpha_sq = roughness^4 for GGX equations\r
  surface.alpha_sq = alpha * alpha;\r
\r
  const float DIELECTRIC_F0 = 0.04; // Standard reflectance value for common dielectrics\r
  const vec3 METAL_ALBEDO = vec3(0.0); // Metals have no diffuse reflection\r
  \r
  vec3 color = texture(base_color_texture, uv).rgb;\r
  \r
  // Linear interpolation based on metalness:\r
  // - Pure dielectrics: albedo = color * (1.0 - 0.04), normal incidence reflection F0 = 0.04.\r
  // - Pure metals: albedo = 0, F0 = color.\r
  surface.albedo = mix(color * (1.0 - DIELECTRIC_F0), METAL_ALBEDO, metallic);\r
  surface.f0 = mix(vec3(DIELECTRIC_F0), color, metallic);\r
  \r
  return surface;\r
}\r
\r
/**\r
 * @brief Transforms spherical tangent-space coordinates to an object-space direction vector.\r
 * @param surface Surface basis reference.\r
 * @param cos_theta Cosine of polar angle theta.\r
 * @param sin_theta Sine of polar angle theta.\r
 * @param phi Azimuthal angle phi.\r
 * @return Normalized direction vector in object space.\r
 */\r
vec3 GetVector(Surface surface, float cos_theta, float sin_theta, float phi) {\r
  float vx = sin_theta * cos(phi);\r
  float vy = sin_theta * sin(phi);\r
  float vz = cos_theta;\r
  return vx * surface.tx + vy * surface.ty + vz * surface.n;\r
}\r
\r
/**\r
 * @brief Computes Fresnel reflection coefficient using Fresnel-Schlick approximation.\r
 * @param f0 Reflectance at normal incidence.\r
 * @param v_dot_h Dot product between view vector v and microfacet half-vector h.\r
 * @return Fresnel reflectance vector.\r
 */\r
vec3 Fresnel(vec3 f0, float v_dot_h) {\r
  return f0 + (vec3(1.0) - f0) * pow(1.0 - v_dot_h, 5.0);\r
}\r
\r
/**\r
 * @brief Computes the Height-Correlated Smith Joint visibility term.\r
 * @param alpha_sq Specular roughness squared (roughness^4).\r
 * @param n_dot_l Dot product between normal n and light vector l.\r
 * @param n_dot_v Dot product between normal n and view vector v.\r
 * @return Visiblity factor V = G / (4 * (n.l) * (n.v)).\r
 */\r
float MicroFacetVisibility(float alpha_sq, float n_dot_l, float n_dot_v) {\r
  float a = n_dot_l * sqrt(n_dot_v * n_dot_v * (1.0 - alpha_sq) + alpha_sq);\r
  float b = n_dot_v * sqrt(n_dot_l * n_dot_l * (1.0 - alpha_sq) + alpha_sq);\r
  return 0.5 / (a + b);\r
}\r
\r
/**\r
 * @brief Computes Trowbridge-Reitz GGX Normal Distribution Function.\r
 * @param alpha_sq Specular roughness squared (roughness^4).\r
 * @param n_dot_h Dot product between normal n and microfacet half-vector h.\r
 * @return Distribution value D.\r
 */\r
float MicroFacetDistribution(float alpha_sq, float n_dot_h) {\r
  float a = n_dot_h * n_dot_h * (alpha_sq - 1.0) + 1.0;\r
  return alpha_sq / (PI * a * a);\r
}\r
\r
/**\r
 * @brief Evaluates Image-Based-Lighting (IBL) for diffuse and specular reflections.\r
 * @param surface Surface properties.\r
 * @param v View/observer vector pointing towards camera.\r
 * @return Shaded color.\r
 */\r
vec3 ImageBasedLighting(Surface surface, vec3 v) {\r
  // --- Hemisphere Grid Sampling (Diffuse & Rough Specular) ---\r
  // We sample light directions uniformly over the hemisphere defined by the surface normal.\r
  const int N_Z = 3;   // Number of polar segments\r
  const int N_PHI = 8; // Number of azimuthal segments\r
  \r
  // Solid angle of a single hemispherical sample sector:\r
  const float OMEGA_SAMPLE = 2.0 * PI / float(N_Z * N_PHI);\r
  \r
  // Solid angle of a single pixel in the base environment map face (ENV_MAP_SIZE x ENV_MAP_SIZE):\r
  // Cubemap has 6 faces, total sphere area is 4*pi. A single face pixel has area approx 4*pi / (6 * w * h).\r
  const float OMEGA_TEXEL = 4.0 * PI / (6.0 * ENV_MAP_SIZE * ENV_MAP_SIZE);\r
  \r
  // Choose Mipmap LOD level based on sample area solid angle to prevent texture sampling aliasing.\r
  const float LOD = 0.5 * log2(OMEGA_SAMPLE / OMEGA_TEXEL);\r
  \r
  float n_dot_v = clamp(dot(surface.n, v), 0.0, 1.0);\r
  vec3 diffuse = vec3(0.0);\r
  vec3 specular = vec3(0.0);\r
  \r
  // Perform spherical coordinate integration\r
  for (int i = 0; i < N_Z; ++i) {\r
    // Polar angle theta mapping (cosine distributed):\r
    float cos_theta = (float(i) + 0.5) / float(N_Z);\r
    float sin_theta = sqrt(1.0 - cos_theta * cos_theta);\r
    \r
    for (int j = 0; j < N_PHI; ++j) {\r
      // Azimuthal angle phi mapping:\r
      float phi = float(j) * (2.0 * PI / float(N_PHI));\r
      \r
      // Transform angles to light direction l in object space\r
      vec3 l = GetVector(surface, cos_theta, sin_theta, phi);\r
      vec3 L = textureLod(env_map_texture, l, LOD).rgb;\r
      \r
      // Half-vector\r
      vec3 h = normalize(v + l);\r
      \r
      float n_dot_l = cos_theta;\r
      float n_dot_h = clamp(dot(surface.n, h), 0.0, 1.0);\r
      float v_dot_h = clamp(dot(v, h), 0.0, 1.0);\r
      \r
      // Compute PBR reflection factors:\r
      vec3 F = Fresnel(surface.f0, v_dot_h);\r
      float V = MicroFacetVisibility(surface.alpha_sq, n_dot_l, n_dot_v);\r
      float D = MicroFacetDistribution(surface.alpha_sq, n_dot_h);\r
      \r
      // Accumulate diffuse reflection: Lambertian diffuse scaled by (1 - F) (energy conservation)\r
      // and n_dot_l (Lambert's cosine law). The 1/pi factor is factored out at the end.\r
      diffuse += surface.albedo * L * (vec3(1.0) - F) * n_dot_l;\r
      \r
      // Accumulate specular reflection using Cook-Torrance model.\r
      // Denominator in Cook-Torrance (4 * n_dot_l * n_dot_v) is embedded in the Smith joint visibility V.\r
      specular += L * F * (V * D * n_dot_l);\r
    }\r
  }\r
  diffuse *= OMEGA_SAMPLE / PI;\r
  specular *= OMEGA_SAMPLE;\r
\r
  // --- QMC Importance Sampling (Smooth Specular) ---\r
  // For highly reflective/smooth surfaces (roughness^4 < 0.0625), diffuse grid sampling is too coarse.\r
  // We use importance sampling of the specular lobes (GGX NDF) with a 24-point Hammersley set.\r
  const int SAMPLE_COUNT = 24;\r
  vec3 importance_specular = vec3(0.0);\r
  \r
  for (int i = 0; i < SAMPLE_COUNT; ++i) {\r
    // Low-discrepancy coordinates (u_1, u_2) on unit square:\r
    float vdc = VAN_DER_CORPUT[i]; // u_1\r
    float u_2 = float(i) * (1.0 / float(SAMPLE_COUNT));\r
    \r
    // Inverse GGX NDF mapping: maps u_1 and u_2 to half-vector angles (theta, phi) distributed matching NDF\r
    float z_sq = (1.0 - vdc) / ((surface.alpha_sq - 1.0) * vdc + 1.0);\r
    float cos_theta = sqrt(z_sq);\r
    float sin_theta = sqrt(1.0 - z_sq);\r
    float phi = u_2 * (2.0 * PI);\r
    \r
    // Get half-vector h in object space\r
    vec3 h = GetVector(surface, cos_theta, sin_theta, phi);\r
    \r
    // Reflection direction: l = 2 * (v.h) * h - v\r
    vec3 l = reflect(-v, h);\r
    float n_dot_l = dot(surface.n, l);\r
    if (n_dot_l <= 0.0) continue; // Skip light rays coming from below the horizon\r
    \r
    float n_dot_h = clamp(dot(surface.n, h), 0.0, 1.0);\r
    float v_dot_h = clamp(dot(v, h), 0.0, 1.0);\r
    \r
    // PBR terms\r
    vec3 F = Fresnel(surface.f0, v_dot_h);\r
    float V = MicroFacetVisibility(surface.alpha_sq, n_dot_l, n_dot_v);\r
    float D = MicroFacetDistribution(surface.alpha_sq, n_dot_h);\r
    \r
    // Probability Density Function (PDF) of GGX distribution\r
    float pdf = D * n_dot_h / (4.0 * v_dot_h);\r
    \r
    // Choose environment map Mipmap LOD level based on sample probability density (inverse weighting)\r
    // Smooth areas (high PDF) sample low LODs (sharp reflections); rougher areas (low PDF) sample high LODs.\r
    float omega_sample_inverse = pdf * float(SAMPLE_COUNT);\r
    float lod = -0.5 * log2(omega_sample_inverse * OMEGA_TEXEL);\r
    \r
    vec3 L = textureLod(env_map_texture, l, lod).rgb;\r
    \r
    // Specular accumulation weighted by the probability (divided by PDF)\r
    importance_specular += L * F * (V * D * n_dot_l / pdf);\r
  }\r
  importance_specular *= (1.0 / float(SAMPLE_COUNT));\r
\r
  // Determine whether to use importance sampling or spherical grid sampling for specular reflections.\r
  // Cutoff is set to alpha_sq = 0.0625 (roughness = 0.5).\r
  return diffuse + (surface.alpha_sq < 0.0625 ? importance_specular : specular);\r
}\r
\r
void main() {\r
  // Read material properties (albedo, roughness, metallic, normal, occlusion)\r
  Surface surface = ComputeSurface();\r
  \r
  // Normalized view vector from fragment to camera\r
  vec3 v = normalize(camera - position);\r
  \r
  // Compute illumination from Image-Based-Lighting environment map, attenuated by ambient occlusion\r
  frag_color = vec4(ImageBasedLighting(surface, v) * surface.occlusion, 1.0);\r
}\r
`,ee=`/**\r
 * @file vertex_shader.glsl\r
 * @brief Screen-aligned quad vertex shader with view-ray direction computation.\r
 *\r
 * Architecture & Physics:\r
 * - This shader takes a full-screen viewport quad (NDC coordinates covering [-1, 1] on x and y axes).\r
 * - It projects each screen vertex into the camera's local coordinate system.\r
 * - By interpolating these camera-space coordinates across the fragment shader, each fragment\r
 *   receives an accurate view direction vector \`view_dir\`.\r
 * - This \`view_dir\` represents the initial wavevector or momentum direction of light rays traced\r
 *   backwards (from the camera/observer to the light source/universe) in the relativistic raytracer.\r
 *\r
 * Mathematical derivation:\r
 * - Let a vertex have coordinates (x, y) in the normalized device coordinate range [-1, 1]^2.\r
 * - The uniform \`camera_size\` contains:\r
 *     - camera_size.x: Half-width of the viewport (w / 2).\r
 *     - camera_size.y: Half-height of the viewport (h / 2).\r
 *     - camera_size.z: Camera focal length (f) related to Field of View (FOV) by:\r
 *                      f = (h / 2) / tan(FOV_y / 2).\r
 * - The view direction vector \`view_dir\` in camera-space is:\r
 *     \\vec{v}_{cam} = (x * (w/2), y * (h/2), -f)\r
 * - Under this setup, the ratio of the components matches the tangent of the ray angles, ensuring\r
 *   correct perspective mapping. The negative z-component is the standard forward/look-at direction\r
 *   in WebGL's right-handed coordinate frame.\r
 */\r
\r
// Camera dimensions: (half-width, half-height, focal length)\r
uniform vec3 camera_size;\r
\r
// Screen-space vertex position input (typically a screen-spanning triangle/quad in NDC [-1, 1])\r
layout(location = 0) in vec4 vertex;\r
\r
// Output camera-space view direction vector interpolated across the quad\r
out vec3 view_dir;\r
\r
void main() {\r
  // Map NDC xy to physical camera sensor coordinates, setting Z to the negative focal length.\r
  view_dir = vec3(vertex.xy * camera_size.xy, -camera_size.z);\r
  \r
  // Pass through the vertex position directly (screen quad)\r
  gl_Position = vertex;\r
}\r
`,re=`/**\r
 * @file fragment_shader.glsl\r
 * @brief Main entry point shader for rendering the black hole environment.\r
 *\r
 * Architecture & Physics:\r
 * - This shader coordinates the raymarching pipeline. It sets up the parameters, imports the\r
 *   Schwarzschild geodesic tracing logic from \`black_hole_shader.glsl\`, and resolves flat-space vs.\r
 *   curved-space calculations.\r
 * - It defines the Euclidean (flat-space) ray-disk intersection helper to be used when gravitational\r
 *   lensing is disabled.\r
 * - It handles texture cube-map sampling for background starfields and nebulae, applies the\r
 *   relativistic Doppler shifts, and generates the procedural/grid texture on the accretion disk.\r
 *\r
 * Euclidean Ray-Disk Intersection (Flat Space):\r
 * - A straight line ray in coordinates is: \\vec{p}(t) = \\vec{p}_{cam} + t \\vec{d}_{ray}.\r
 * - The accretion disk lies in the plane z = 0.\r
 * - The intersection parameters with the disk plane are solved to check if they lie within the disk's\r
 *   inner and outer radii boundaries.\r
 */\r
\r
// Camera position in Schwarzschild coordinate space: (t, r, \\theta, \\phi)\r
uniform vec4 camera_position;\r
\r
// Camera position in Cartesian-like coordinate space: (x, y, z)\r
uniform vec3 p;\r
\r
// Camera 4-velocity vector in Schwarzschild coordinates\r
uniform vec4 k_s;\r
\r
// Orthonormal basis vectors (tetrad) representing the camera's reference frame:\r
// e_tau is the temporal axis (4-velocity), e_w (horizontal width), e_h (vertical height), e_d (view depth)\r
uniform vec3 e_tau, e_w, e_h, e_d;\r
\r
// 2D precomputed geodesic deflection lookup table\r
uniform sampler2D ray_deflection_texture;\r
\r
// 2D precomputed geodesic inverse radius lookup table\r
uniform sampler2D ray_inverse_radius_texture;\r
\r
// Cube-map texture mapping background galaxy nebulae (radiance values)\r
uniform samplerCube galaxy_cube_texture;\r
\r
// Cube-map textures containing Gaia star catalog intensities and coordinates\r
uniform samplerCube star_cube_texture;\r
uniform samplerCube star_cube_texture2;\r
\r
// Orientation matrix representing the rotation of the background stars relative to the black hole\r
uniform mat3 stars_orientation;\r
\r
// Minimum LOD to prevent sampling artifacts at high scaling\r
uniform float min_stars_lod;\r
\r
// 1D black body spectrum lookup texture\r
uniform sampler2D black_body_texture;\r
\r
// 3D Doppler spectral shift lookup texture\r
uniform highp sampler3D doppler_texture;\r
\r
// 2D noise texture for procedural accretion disk dust rendering\r
uniform sampler2D noise_texture;\r
\r
// Accretion disk settings: (density, opacity, temperature)\r
uniform vec3 disc_params;\r
\r
// Interpolated camera-space view direction from the vertex shader\r
in vec3 view_dir;\r
\r
// Final output fragment color\r
layout(location = 0) out vec4 frag_color;\r
\r
/**\r
 * @brief Traces a straight ray in Euclidean space to find accretion disk plane intersections.\r
 * @details Used when LENSING=0. The ray is a straight line, ignoring space-time curvature.\r
 *          The intersection time t is computed relative to the disk's z=0 plane.\r
 * @param p_r Observer radial distance.\r
 * @param delta Angular coordinate of observer.\r
 * @param alpha Ray launch angle.\r
 * @param u_ic Inverse inner disc radius.\r
 * @param u_oc Inverse outer disc radius.\r
 * @param u0 Output: inverse radius of the first intersection.\r
 * @param phi0 Output: angle of the first intersection.\r
 * @param t0 Output: travel time to the intersection.\r
 * @param u1 Output: inverse radius of the second intersection (always -1 in flat space).\r
 * @param phi1 Output: angle of the second intersection (always -1 in flat space).\r
 * @param t1 Output: travel time of the second intersection (always -1 in flat space).\r
 * @return Deflection value (0 for straight paths, -1 if blocked).\r
 */\r
float TraceRayEuclidean(float p_r, float delta, float alpha, float u_ic,\r
                        float u_oc, out float u0, out float phi0, out float t0,\r
                        out float u1, out float phi1, out float t1) {\r
  float cos_delta = cos(delta);\r
  float sin_delta = sin(delta);\r
  float tan_alpha = tan(alpha);\r
  \r
  // Calculate ray-cylinder cylinder intersection discriminant\r
  float det = 1.0 - p_r * p_r * sin_delta * sin_delta;\r
  float deflection = det > 0.0 && cos_delta < 0.0 ? -1.0 : 0.0;\r
  u0 = -1.0;\r
  u1 = -1.0;\r
  \r
  // Straight line ray-plane intersection parameter t:\r
  float t = p_r / (sin_delta / tan_alpha - cos_delta);\r
  float r = length(vec2(p_r + t * cos_delta, t * sin_delta));\r
  \r
  // Check if intersection point lies within active disk radius bounds\r
  if (t >= 0.0 && r * u_oc <= 1.0 && r * u_ic >= 1.0 &&\r
      (deflection == 0.0 || t < p_r)) {\r
    u0 = 1.0 / r;\r
    phi0 = alpha;\r
    t0 = t;\r
  }\r
  return deflection;\r
}\r
\r
/**\r
 * @brief Selects and executes the curved (relativistic) or flat (Euclidean) raytracer.\r
 */\r
float RayTrace(float u, float u_dot, float e_square, float delta, float alpha,\r
               float u_ic, float u_oc, out float u0, out float phi0,\r
               out float t0, out float alpha0, out float u1, out float phi1,\r
               out float t1, out float alpha1) {\r
#if (LENSING == 1)\r
  // Call general relativity geodesic integration trace\r
  return TraceRay(ray_deflection_texture, ray_inverse_radius_texture, u,\r
                  u_dot, e_square, delta, alpha, u_ic, u_oc, u0, phi0, t0,\r
                  alpha0, u1, phi1, t1, alpha1);\r
#else\r
  // Call flat space trace\r
  alpha0 = 1.0;\r
  alpha1 = 1.0;\r
  return TraceRayEuclidean(1.0 / u, delta, alpha, u_ic, u_oc, u0, phi0, t0,\r
                           u1, phi1, t1);\r
#endif\r
}\r
\r
/**\r
 * @brief Samples the background galaxy nebulae cubemap.\r
 */\r
vec3 GalaxyColor(vec3 dir, vec3 dx_dir, vec3 dy_dir) {\r
  dir = stars_orientation * dir;\r
  dx_dir = stars_orientation * dx_dir;\r
  dy_dir = stars_orientation * dy_dir;\r
#if (GRID == 1)\r
  // Grid mode helper: render monochromatic intensity values\r
  return textureGrad(galaxy_cube_texture, dir, dx_dir, dy_dir).rrr;\r
#else\r
  // Sample nebula radiance and scale to correct physical units\r
  return textureGrad(galaxy_cube_texture, dir, dx_dir, dy_dir).rgb * 6.78494e-5;\r
#endif\r
}\r
\r
/**\r
 * @brief Samples the high-frequency background stars cubemap (LOD query fallback).\r
 */\r
vec3 StarTextureColor(vec3 dir, vec3 dx_dir, vec3 dy_dir) {\r
#if (GRID == 1)\r
  return vec3(0.8);\r
#else\r
  return textureGrad(star_cube_texture2, dir, dx_dir, dy_dir).rgb;\r
#endif\r
}\r
\r
/**\r
 * @brief Samples individual star intensity and decodes its sub-texel offset position.\r
 */\r
vec3 StarTextureColor(vec3 dir, float lod, out vec2 sub_position) {\r
#if (GRID == 1)\r
  sub_position = vec2(0.0);\r
  return vec3(100.0);\r
#else\r
  vec3 color = textureLod(star_cube_texture, dir, lod).rgb;\r
  ivec2 bits = floatBitsToInt(color.rb);\r
  // Decode sub-texel coordinates packed in bit representation\r
  sub_position = vec2((bits >> 8) % 257) / 257.0 - vec2(0.5);\r
  return color;\r
#endif\r
}\r
\r
/**\r
 * @brief Computes final background star contribution, multiplying by lensing magnification.\r
 */\r
vec3 StarColor(vec3 dir, vec3 dx_dir, vec3 dy_dir,\r
               float lensing_amplification_factor) {\r
#if (STARS == 1)\r
  dir = stars_orientation * dir;\r
  return DefaultStarColor(dir, stars_orientation * dx_dir, stars_orientation * dy_dir,\r
                          lensing_amplification_factor, min_stars_lod);\r
#else\r
  return vec3(0.0);\r
#endif\r
}\r
\r
/**\r
 * @brief Relativistically Doppler-shifts light spectra based on the relative frequency factor.\r
 */\r
vec3 Doppler(vec3 rgb, float doppler_factor) {\r
#if (DOPPLER == 1)\r
  return DefaultDoppler(doppler_texture, rgb, doppler_factor);\r
#else\r
  return rgb;\r
#endif\r
}\r
\r
/**\r
 * @brief Renders a clean grid pattern over the accretion disk for visual/calibration reference.\r
 * @param p Position coordinates on the disk plane.\r
 * @param t Elapsed time parameter for rotating pattern.\r
 * @param top_side Indicates whether ray hit the top or bottom of the disk.\r
 * @param doppler_factor Relativistic Doppler shift scale.\r
 * @param temperature Base disk temperature.\r
 * @param black_body_texture 1D black body table.\r
 * @return Gridded disk color and opacity.\r
 */\r
vec4 GridDiscColor(vec2 p, float t, bool top_side, float doppler_factor,\r
                   float temperature, sampler2D black_body_texture) {\r
  float p_r = length(p);\r
  if (p_r <= INNER_DISC_R || p_r >= OUTER_DISC_R) {\r
    return vec4(0.0);\r
  }\r
  \r
  // Keplerian orbit frequency parameter:\r
  const float u_avg = 1.0 / 6.0;\r
  const float dphi_dt = u_avg * sqrt(0.5 * u_avg) / (2.0 * pi);\r
  float p_phi = atan(p.y, p.x) - t * dphi_dt;\r
  \r
  // Calculate polar grid patterns\r
  float value_phi = mod(p_phi / pi * 16.0, 1.0) < 0.2 ? 0.0 : 1.0;\r
  float value_r = mod(p_r / 2.0, 1.0) < 0.2 ? 0.0 : 1.0;\r
  \r
  // Get black body spectrum from Doppler shifted temperature\r
  vec3 color = BlackBodyColor(black_body_texture, temperature * doppler_factor);\r
  float pattern = 0.2 + 0.8 * value_phi * value_r;\r
  return vec4(color * (top_side ? pattern : 1.2 - pattern), 1.0);\r
}\r
\r
/**\r
 * @brief Samples the noise texture to create gas turbulence.\r
 */\r
float Noise(vec2 uv) {\r
  return 3.0 * (texture(noise_texture, uv).r - 0.5) + 1.0;\r
}\r
\r
/**\r
 * @brief Computes final color and opacity of the accretion disk.\r
 */\r
vec4 DiscColor(vec2 p, float t, bool top_side, float doppler_factor) {\r
  float density = disc_params.x;\r
  float opacity = disc_params.y;\r
  float temperature = disc_params.z;\r
#if (DOPPLER == 0)\r
  doppler_factor = 1.0;\r
#endif\r
#if (GRID == 1)\r
  vec4 color = GridDiscColor(p, t, top_side, doppler_factor, temperature,\r
                             black_body_texture);\r
#else\r
  vec4 color = DefaultDiscColor(p, t, top_side, doppler_factor, temperature,\r
                                black_body_texture);\r
#endif\r
  return vec4(density * color.rgb, opacity * color.a);\r
}\r
\r
void main() {\r
  // Traces view rays through the space-time metrics and composites the final pixel color\r
  frag_color.rgb =\r
      SceneColor(camera_position, p, k_s, e_tau, e_w, e_h, e_d, view_dir);\r
  frag_color.a = 1.0;\r
}\r
`,te=`/**\r
 * @file black_hole_shader.glsl\r
 * @brief Core raymarching and gravitational lensing library for Schwarzschild space-time rendering.\r
 *\r
 * Physics & General Relativity Background:\r
 * - We model a static, spherically symmetric black hole using the Schwarzschild metric.\r
 *   In natural units where G = c = M = 1, the event horizon (Schwarzschild radius) is r_s = 2.\r
 * - The line element in Schwarzschild coordinates (t, r, \\theta, \\phi) is:\r
 *     ds^2 = -(1 - 2/r) dt^2 + (1 - 2/r)^-1 dr^2 + r^2 (d\\theta^2 + \\sin^2\\theta d\\phi^2)\r
 * - Light paths are null geodesics (ds^2 = 0). Under the metric symmetries, energy E and\r
 *   angular momentum L are conserved along the ray.\r
 * - In terms of inverse radius u = 1/r and deflection angle \\phi, the geodesic equation of motion is:\r
 *     (du/d\\phi)^2 = e^2 - u^2(1 - u)\r
 *   where:\r
 *     - e^2 = E^2 / L^2 is the energy-like parameter related to the impact parameter b by e^2 = 1 / b^2.\r
 *     - V(u) = u^2(1 - u) acts as an effective radial potential barrier.\r
 *\r
 * The Photon Sphere & Critical Impact Parameter:\r
 * - The potential V(u) has a maximum at V'(u) = 2u - 3u^2 = 0 \\implies u = 2/3 (or r = 3M = 1.5 in G=c=M=1).\r
 *   This is the photon sphere: the radius at which light can orbit the black hole in unstable circular orbits.\r
 * - The critical value of the potential is V(2/3) = (4/9)*(1/3) = 4/27 = \\mu \\approx 0.14815.\r
 * - Based on the impact parameter e^2:\r
 *     - e^2 < 4/27: The ray does not have enough energy to cross the photon sphere potential barrier.\r
 *                   If it comes from infinity (u \\to 0), it reaches a turning point (periapsis) at some u_apsis < 2/3,\r
 *                   then deflects back to infinity.\r
 *     - e^2 > 4/27: The ray crosses the photon sphere and falls into the event horizon (u \\to \\infty).\r
 *\r
 * Lookup Table (LUT) Architecture:\r
 * - To achieve real-time frame rates, we do not integrate the differential geodesic equations numerically\r
 *   per pixel. Instead, we precompute the solutions and store them in two 2D textures:\r
 *   1. \`ray_deflection_texture\`: Maps (e^2, u) to the accumulated deflection angle \\Delta\\phi and coordinate time \\Delta t.\r
 *   2. \`ray_inverse_radius_texture\`: Maps (e^2, \\phi) to the inverse radius u and coordinate time t.\r
 * - This file contains helper functions to map physical parameters (e^2, u, \\phi) to coordinate spaces [0, 1]\r
 *   optimized for texture sampling density around the chaotic region near the photon sphere.\r
 */\r
\r
// Angles and dimensionless quantities.\r
#define Angle float\r
#define Real float\r
\r
// An angle and a time (in the 1st and 2nd components, respectively).\r
#define TimedAngle vec2\r
\r
// An inverse distance and a time (in the 1st and 2nd components, respectively).\r
#define TimedInverseDistance vec2\r
\r
// A 2D texture with TimedAngle values.\r
#define RayDeflectionTexture sampler2D\r
\r
// A 2D texture with TimedInverseDistance values.\r
#define RayInverseRadiusTexture sampler2D\r
\r
// The critical value of the Schwarzschild radial potential barrier: V(2/3) = 4/27\r
const Real kMu = 4.0 / 27.0;\r
\r
/**\r
 * @brief Maps the conserved energy parameter e^2 to the U coordinate of the deflection texture.\r
 * @details Uses a logarithmic compression around the critical value e^2 = kMu (photon sphere)\r
 *          to allocate more texels to the chaotic deflection region.\r
 * @param e_square The energy-like parameter e^2 = 1 / b^2.\r
 * @return U coordinate in [0, 1].\r
 */\r
Real GetRayDeflectionTextureUFromEsquare(const Real e_square) {\r
  if (e_square < kMu) {\r
    // Map e^2 in [0, kMu) to [0, 0.5)\r
    return 0.5 - sqrt(-log(1.0 - e_square / kMu) * (1.0 / 50.0));\r
  } else {\r
    // Map e^2 in (kMu, \\infty) to (0.5, 1.0]\r
    return 0.5 + sqrt(-log(1.0 - kMu / e_square) * (1.0 / 50.0));\r
  }\r
}\r
\r
/**\r
 * @brief Computes the periapsis (closest approach radius) u_apsis analytically for deflected rays.\r
 * @details Finds the smallest positive root of the cubic equation u^3 - u^2 + e^2 = 0 using trigonometric identities.\r
 * @param e_square Conserved energy parameter e^2 (must be < kMu).\r
 * @return Inverse radius at closest approach.\r
 */\r
Real GetUapsisFromEsquare(const Real e_square) {\r
  Real x = (2.0 / kMu) * e_square - 1.0;\r
  return 1.0 / 3.0 + (2.0 / 3.0) * sin(asin(x) * (1.0 / 3.0));\r
}\r
\r
/**\r
 * @brief Maps the inverse radius u to the V coordinate of the deflection texture.\r
 * @details Distinguishes between captured rays (e^2 > kMu) and deflected rays (e^2 < kMu).\r
 * @param e_square Conserved energy parameter.\r
 * @param u Inverse radius 1/r.\r
 * @return V coordinate in [0, 1].\r
 */\r
Real GetRayDeflectionTextureVFromEsquareAndU(const Real e_square,\r
                                             const Real u) {\r
  if (e_square > kMu) {\r
    // Falling ray: u goes from 0 to infinity. Square-root scaling centers around the photon sphere u = 2/3.\r
    Real x = u < 2.0 / 3.0 ? -sqrt(2.0 / 3.0 - u) : sqrt(u - 2.0 / 3.0);\r
    return (sqrt(2.0 / 3.0) + x) / (sqrt(2.0 / 3.0) + sqrt(1.0 / 3.0));\r
  } else {\r
    // Deflected ray: u goes from 0 to u_apsis. Scale relative to u_apsis.\r
    return 1.0 - sqrt(max(1.0 - u / GetUapsisFromEsquare(e_square), 0.0));\r
  }\r
}\r
\r
/**\r
 * @brief Offsets a normalized coordinate [0, 1] to prevent edge-sampling artifacts in a texture.\r
 * @param x Normalized coordinate.\r
 * @param texture_size Width/height of the texture.\r
 * @return Coordinate centered on texel centers.\r
 */\r
Real GetTextureCoordFromUnitRange(const Real x, const int texture_size) {\r
  return 0.5 / Real(texture_size) + x * (1.0 - 1.0 / Real(texture_size));\r
}\r
\r
/**\r
 * @brief Samples the deflection texture to find the deflection angle and coordinate time.\r
 * @param ray_deflection_texture The 2D precomputed deflection lookup texture.\r
 * @param e_square Conserved energy parameter.\r
 * @param u Inverse radius 1/r.\r
 * @param deflection_apsis Output: the deflection and time at the closest approach point.\r
 * @return The deflection angle and time at the current coordinate u.\r
 */\r
TimedAngle LookupRayDeflection(IN(RayDeflectionTexture) ray_deflection_texture,\r
                               const Real e_square, const Real u,\r
                               OUT(TimedAngle) deflection_apsis) {\r
  Real tex_u = GetTextureCoordFromUnitRange(\r
      GetRayDeflectionTextureUFromEsquare(e_square),\r
      RAY_DEFLECTION_TEXTURE_WIDTH);\r
  Real tex_v = GetTextureCoordFromUnitRange(\r
      GetRayDeflectionTextureVFromEsquareAndU(e_square, u),\r
      RAY_DEFLECTION_TEXTURE_HEIGHT);\r
  Real tex_v_apsis =\r
      GetTextureCoordFromUnitRange(1.0, RAY_DEFLECTION_TEXTURE_HEIGHT);\r
  \r
  // Sample closest approach values (V = 1.0 corresponds to u_apsis)\r
  deflection_apsis =\r
      TimedAngle(texture(ray_deflection_texture, vec2(tex_u, tex_v_apsis)));\r
  \r
  // Sample current coordinate values\r
  return TimedAngle(texture(ray_deflection_texture, vec2(tex_u, tex_v)));\r
}\r
\r
/**\r
 * @brief Computes the asymptotic upper bound of the deflection angle \\phi_ub.\r
 * @details Restricts V coordinate lookup domain based on impact parameter.\r
 * @param e_square Conserved energy parameter.\r
 * @return Angle limit.\r
 */\r
Angle GetPhiUbFromEsquare(const Real e_square) {\r
  return (1.0 + e_square) / (1.0 / 3.0 + 2.0 * e_square * sqrt(e_square)) * rad;\r
}\r
\r
/**\r
 * @brief Maps e^2 to the U coordinate of the inverse radius texture.\r
 * @param e_square Conserved energy parameter.\r
 * @return U coordinate in [0, 1].\r
 */\r
Real GetRayInverseRadiusTextureUFromEsquare(const Real e_square) {\r
  return 1.0 / (1.0 + 6.0 * e_square);\r
}\r
\r
/**\r
 * @brief Samples the inverse radius texture to find the radial coordinate along the ray.\r
 * @param ray_inverse_radius_texture The 2D precomputed inverse radius lookup texture.\r
 * @param e_square Conserved energy parameter.\r
 * @param phi The angular coordinate.\r
 * @return TimedInverseDistance containing (inverse radius u, coordinate time t).\r
 */\r
TimedInverseDistance LookupRayInverseRadius(IN(RayInverseRadiusTexture)\r
                                                ray_inverse_radius_texture,\r
                                            const Real e_square,\r
                                            const Angle phi) {\r
  Real tex_u = GetTextureCoordFromUnitRange(\r
      GetRayInverseRadiusTextureUFromEsquare(e_square),\r
      RAY_INVERSE_RADIUS_TEXTURE_WIDTH);\r
  Real tex_v = GetTextureCoordFromUnitRange(phi / GetPhiUbFromEsquare(e_square),\r
                                            RAY_INVERSE_RADIUS_TEXTURE_HEIGHT);\r
  return TimedInverseDistance(\r
      texture(ray_inverse_radius_texture, vec2(tex_u, tex_v)));\r
}\r
\r
/**\r
 * @brief Anti-aliased 1D pulse/step function.\r
 * @details Integrates a step pulse over a screen-pixel footprint of width \`fw\` to prevent aliasing.\r
 * @param edge0 Left edge of the pulse.\r
 * @param edge1 Right edge of the pulse.\r
 * @param x Input coordinate.\r
 * @param fw Filter width (fwidth of the coordinate).\r
 * @return Filtered coverage value in [0, 1].\r
 */\r
Real FilteredPulse(Real edge0, Real edge1, Real x, Real fw) {\r
  fw = max(fw, 1e-6);\r
  Real x0 = x - fw * 0.5;\r
  Real x1 = x0 + fw;\r
  return max(0.0, (min(x1, edge1) - max(x0, edge0)) / fw);\r
}\r
\r
/**\r
 * @brief Traces a Schwarzschild geodesic to calculate path deflection and disk intersections.\r
 * @param ray_deflection_texture Geodesic deflection lookup texture.\r
 * @param ray_inverse_radius_texture Geodesic inverse radius lookup texture.\r
 * @param u Initial observer inverse radius (1 / observer_radius).\r
 * @param u_dot Radial velocity parameter du/d\\phi at observer.\r
 * @param e_square Conserved energy parameter e^2.\r
 * @param delta Angular coordinate of observer.\r
 * @param alpha Initial angle of view ray.\r
 * @param u_ic Inverse inner accretion disk radius (1 / R_inner).\r
 * @param u_oc Inverse outer accretion disk radius (1 / R_outer).\r
 * @param u0 Output: inverse radius of the first intersection with the disk.\r
 * @param phi0 Output: angle of the first disk intersection.\r
 * @param t0 Output: Schwarzschild coordinate time at the first intersection.\r
 * @param alpha0 Output: anti-aliasing opacity weight for the first intersection.\r
 * @param u1 Output: inverse radius of the second intersection (lensing-induced double image).\r
 * @param phi1 Output: angle of the second intersection.\r
 * @param t1 Output: Schwarzschild coordinate time at the second intersection.\r
 * @param alpha1 Output: anti-aliasing opacity weight for the second intersection.\r
 * @return Total accumulated angular deflection of the ray.\r
 */\r
Angle TraceRay(IN(RayDeflectionTexture) ray_deflection_texture,\r
               IN(RayInverseRadiusTexture) ray_inverse_radius_texture,\r
               const Real u, const Real u_dot, const Real e_square,\r
               const Angle delta, const Angle alpha, const Real u_ic,\r
               const Real u_oc, OUT(Real) u0, OUT(Angle) phi0, OUT(Real) t0,\r
               OUT(Real) alpha0, OUT(Real) u1, OUT(Angle) phi1, OUT(Real) t1,\r
               OUT(Real) alpha1) {\r
  u0 = -1.0;\r
  u1 = -1.0;\r
  \r
  // If the ray starts inside the photon sphere and is captured, it hits the horizon.\r
  if (e_square < kMu && u > 2.0 / 3.0) {\r
    return -1.0 * rad;\r
  }\r
  \r
  // Sample the deflection table for the current trajectory\r
  TimedAngle deflection_apsis;\r
  TimedAngle deflection = LookupRayDeflection(ray_deflection_texture, e_square,\r
                                               u, deflection_apsis);\r
  Angle ray_deflection = deflection.x;\r
  \r
  // If the ray is traveling away from the black hole (u_dot > 0), calculate the outgoing path deflection\r
  if (u_dot > 0.0) {\r
    ray_deflection =\r
        e_square < kMu ? 2.0 * deflection_apsis.x - ray_deflection : -1.0 * rad;\r
  }\r
  \r
  // Accretion disk intersection checks (solving where the ray plane crosses the disk z=0 plane)\r
  Real s = sign(u_dot);\r
  Angle phi = deflection.x + (s == 1.0 ? pi - delta : delta) + s * alpha;\r
  Angle phi_apsis = deflection_apsis.x + pi / 2.0;\r
  \r
  // --- First intersection point ---\r
  phi0 = mod(phi, pi);\r
  TimedInverseDistance ui0 =\r
      LookupRayInverseRadius(ray_inverse_radius_texture, e_square, phi0);\r
  if (phi0 < phi_apsis) {\r
    Real side = s * (ui0.x - u);\r
    if (side > 1e-3 || (side > -1e-3 && alpha < delta)) {\r
      u0 = ui0.x;\r
      phi0 = alpha + phi - phi0;\r
      t0 = s * (ui0.y - deflection.y);\r
    }\r
  }\r
  \r
  // --- Second (lensed) intersection point ---\r
  // Gravitational lensing causes the light beam to bend around the back of the black hole,\r
  // creating a secondary image of the accretion disk.\r
  phi = 2.0 * phi_apsis - phi;\r
  phi1 = mod(phi, pi);\r
  TimedInverseDistance ui1 =\r
      LookupRayInverseRadius(ray_inverse_radius_texture, e_square, phi1);\r
  if (e_square < kMu && s == 1.0 && phi1 < phi_apsis) {\r
    u1 = ui1.x;\r
    phi1 = alpha + phi - phi1;\r
    t1 = 2.0 * deflection_apsis.y - ui1.y - deflection.y;\r
  }\r
  \r
  // Calculate screen-space derivatives to filter the accretion disk boundaries (anti-aliasing)\r
  Real fw0 = min(fwidth(ui0.x), fwidth(u0 == -1.0 ? u1 : u0));\r
  Real fw1 = min(fwidth(ui1.x), fwidth(u1 == -1.0 ? u0 : u1));\r
  alpha0 = FilteredPulse(u_oc, u_ic, u0, fw0);\r
  alpha1 = FilteredPulse(u_oc, u_ic, u1, fw1);\r
  \r
  // Handle coordinate singularity around the critical photon orbit limit kMu\r
  if (s == 1.0 && abs(e_square - kMu) < min(fwidth(e_square), kMu)) {\r
    if (alpha0 < 0.99) u0 = 2.0 / (1.0 / u_ic + 1.0 / u_oc);\r
    if (alpha1 < 0.99) u1 = 2.0 / (1.0 / u_ic + 1.0 / u_oc);\r
  }\r
  \r
  return ray_deflection;\r
}\r
\r
/**\r
 * @brief Overloaded TraceRay function converting radial coordinate to inverse radius u.\r
 */\r
Angle TraceRay(IN(RayDeflectionTexture) ray_deflection_texture,\r
               IN(RayInverseRadiusTexture) ray_inverse_radius_texture,\r
               const Real p_r, const Angle delta, const Angle alpha,\r
               const Real u_ic, const Real u_oc, OUT(Real) u0,\r
               OUT(Angle) phi0, OUT(Real) t0, OUT(Real) alpha0, OUT(Real) u1,\r
               OUT(Angle) phi1, OUT(Real) t1, OUT(Real) alpha1) {\r
  Real u = 1.0 / p_r;\r
  Real u_dot = -u / tan(delta);\r
  Real e_square = u_dot * u_dot + u * u * (1.0 - u);\r
  return TraceRay(ray_deflection_texture, ray_inverse_radius_texture, u,\r
                  u_dot, e_square, delta, alpha, u_ic, u_oc, u0, phi0, t0,\r
                  alpha0, u1, phi1, t1, alpha1);\r
}\r
\r
// Forward declarations of abstract functions defined in the main shader files\r
Angle RayTrace(Real u, Real u_dot, Real e_square, Angle delta, Angle alpha,\r
               Real u_ic, Real u_oc, out Real u0, out Angle phi0, out Real t0,\r
               out Real alpha0, out Real u1, out Angle phi1, out Real t1,\r
               out Real alpha1);\r
vec3 Doppler(vec3 rgb, float doppler_factor);\r
vec3 GalaxyColor(vec3 dir, vec3 dx_dir, vec3 dy_dir);\r
vec3 StarTextureColor(vec3 dir, vec3 dx_dir, vec3 dy_dir);\r
vec3 StarTextureColor(vec3 dir, float lod, out vec2 sub_position);\r
vec3 StarColor(vec3 dir, vec3 dx_dir, vec3 dy_dir,\r
               float lensing_amplification_factor);\r
float Noise(vec2 uv);\r
vec4 DiscColor(vec2 p, float t, bool top_side, float doppler_factor);\r
\r
/**\r
 * @brief Relativistic Doppler shift function.\r
 * @details Shifts color spectra based on the ratio of emitted frequency to received frequency.\r
 *          Uses a 3D LUT containing shifted color templates indexed by chromaticity coordinates\r
 *          and log Doppler factors.\r
 * @param doppler_texture 3D color lookup table.\r
 * @param rgb Unshifted source color.\r
 * @param doppler_factor Relativistic Doppler factor g = \\nu_{receiver} / \\nu_{source}.\r
 * @return Relativistically Doppler-shifted RGB color.\r
 */\r
vec3 DefaultDoppler(highp sampler3D doppler_texture, vec3 rgb,\r
                    float doppler_factor) {\r
  float sum = rgb.r + rgb.g + rgb.b;\r
  if (sum == 0.0) {\r
    // If no light emitted, output black\r
    return vec3(0.0);\r
  }\r
  vec3 tex_coord;\r
  // Compute chromaticity coordinates:\r
  tex_coord.x = rgb.r / sum;\r
  tex_coord.y = 2.0 * rgb.g / sum;\r
  \r
  // Map log Doppler factor to texture coordinate z using an arc-tangent mapping to handle infinite range:\r
  tex_coord.z = (1.0 / 3.0) * atan((1.0 / 0.21) * log(doppler_factor)) + 0.5;\r
  \r
  // Sample shifted chromaticity and scale by original intensity (conserving photon energy scale)\r
  return sum * texture(doppler_texture, tex_coord).rgb;\r
}\r
\r
/**\r
 * @brief Computes lensed star radiance.\r
 * @details Gravitational lensing magnifies and distorts background stars. The magnification\r
 *          factor depends on the ratio of the solid angle of the pixel to the lensed solid angle:\r
 *            \\mu = \\Omega / \\Omega'\r
 *          Since stars are point sources, we resolve their intensity and select a cubemap LOD using\r
 *          partial screen-space derivatives (dFdx, dFdy) to determine the ray footprint deformation.\r
 * @param dir Deflected view ray direction in world space.\r
 * @param lensing_amplification_factor The solid angle ratio \\mu.\r
 * @param min_lod Minimum mipmap level.\r
 * @return Shaded star brightness.\r
 */\r
vec3 DefaultStarColor(vec3 dir, vec3 dx_dir, vec3 dy_dir,\r
                      float lensing_amplification_factor, float min_lod) {\r
  // Determine active cube face by finding the coordinate component with the largest magnitude\r
  vec3 abs_dir = abs(dir);\r
  float max_abs_dir_comp = max(abs_dir.x, max(abs_dir.y, abs_dir.z));\r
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
  // Calculate cubemap face coordinate derivatives (analytic perspective projection)\r
  float inv_dir_z = 1.0 / dir.z;\r
  vec2 uv = dir.xy * inv_dir_z;\r
  vec2 dx_uv = (dx_dir.xy - uv * dx_dir.z) * inv_dir_z;\r
  vec2 dy_uv = (dy_dir.xy - uv * dy_dir.z) * inv_dir_z;\r
\r
  // Calculate LOD level to query the star density map. Strong lensing stretching (high d_uv)\r
  // maps to higher LOD levels (aggregating more stars per pixel) to prevent aliasing.\r
  vec2 d_uv = max(abs(dx_uv + dy_uv), abs(dx_uv - dy_uv));\r
  vec2 fwidth = (0.5 * STARS_CUBE_MAP_SIZE / MAX_FOOTPRINT_SIZE) * d_uv;\r
  float lod = max(ceil(max(log2(fwidth.x), log2(fwidth.y))), min_lod);\r
  float lod_width = (0.5 * STARS_CUBE_MAP_SIZE) / pow(2.0, lod);\r
  \r
  if (lod > MAX_FOOTPRINT_LOD) {\r
    // If footprint is too large, fall back to aggregate background radiance\r
    return StarTextureColor(dir, dx_dir, dy_dir);\r
  }\r
\r
  // Map pixel boundaries to cubemap face texels, looping over the lensed ray footprint to sample stars\r
  mat2 to_screen_pixel_coords = inverse(mat2(dx_uv, dy_uv));\r
  ivec2 ij0 = ivec2(floor((uv - d_uv) * lod_width));\r
  ivec2 ij1 = ivec2(floor((uv + d_uv) * lod_width));\r
  vec3 color_sum = vec3(0.0);\r
  for (int j = ij0.y; j <= ij1.y; ++j) {\r
    for (int i = ij0.x; i <= ij1.x; ++i) {\r
      vec2 texel_uv = (vec2(i, j) + vec2(0.5)) / lod_width;\r
      vec3 texel_dir = vec3(texel_uv * dir.z, dir.z);\r
      if (max_abs_dir_comp == abs_dir.x) {\r
        texel_dir = texel_dir.zyx;\r
      } else if (max_abs_dir_comp == abs_dir.y) {\r
        texel_dir = texel_dir.xzy;\r
      }\r
      vec2 delta_uv;\r
      // Retrieve star intensity and its sub-texel offset position\r
      vec3 star_color = StarTextureColor(texel_dir, lod, delta_uv);\r
      vec2 star_uv = uv - texel_uv + delta_uv / lod_width;\r
      vec2 star_pixel_coords = to_screen_pixel_coords * star_uv;\r
      \r
      // Calculate intersection coverage of the star's pixel footprint with the screen pixel\r
      vec2 overlap = max(vec2(1.0) - abs(star_pixel_coords), 0.0);\r
      color_sum += star_color * overlap.x * overlap.y;\r
    }\r
  }\r
  \r
  // Scale total accumulated star color by the gravitational lensing magnification factor\r
  return color_sum * lensing_amplification_factor;\r
}\r
\r
/**\r
 * @brief Samples the precomputed black body radiation table.\r
 * @param black_body_texture 1D lookup table containing RGB values of Planck's radiation law.\r
 * @param temperature Temperature in Kelvin.\r
 * @return Emitted RGB color spectrum.\r
 */\r
vec3 BlackBodyColor(sampler2D black_body_texture, float temperature) {\r
  // Map temperature to logarithmic scale coordinate: U = log(T / 100) / 6\r
  float tex_u = (1.0 / 6.0) * log(temperature * (1.0 / 100.0));\r
  return texture(black_body_texture, vec2(tex_u, 0.5)).rgb;\r
}\r
\r
/**\r
 * @brief Computes accretion disk shading and relativistic temperature profile.\r
 *\r
 * Mathematical Accretion Disk Model:\r
 * - We model the accretion disk as a thin viscous fluid orbiting the black hole.\r
 * - The stable orbit region is bounded by the Innermost Stable Circular Orbit (ISCO).\r
 *   For Schwarzschild black holes, r_{ISCO} = 6M = 3.0 (under 2M = 1 normalization).\r
 * - According to the Novikov-Thorne general relativistic model, the radial temperature profile of\r
 *   the disk is described by:\r
 *     T(r) \\propto r^{-3/4} * (1 - \\sqrt{3 / r})^{1/4}\r
 *   which vanishes at the ISCO boundary r = 3 and reaches a peak near r = 4.08 (49/12).\r
 * - We evaluate the local temperature using this profile and map it to a black body spectrum,\r
 *   accounting for Doppler shift from orbit velocities.\r
 *\r
 * Procedural Disk Density:\r
 * - The disk structure is procedurally modeled using Keplerian orbiting dust particles with precessing orbits.\r
 * - For each particle, the density is accumulated based on distance from its precessing elliptic orbit.\r
 */\r
vec4 DefaultDiscColor(vec2 p, float p_t, bool top_side, float doppler_factor,\r
                      float disc_temperature, sampler2D black_body_texture) {\r
  float p_r = length(p);\r
  float p_phi = atan(p.y, p.x);\r
\r
  // Compute procedural density from orbiting precessing particles\r
  float density = 0.0;\r
  for (int i = 0; i < NUM_DISC_PARTICLES; ++i) {\r
    vec4 params = DISC_PARTICLE_PARAMS[i];\r
    float u1 = params.x; // Inverse maximum radius\r
    float u2 = params.y; // Inverse minimum radius\r
    float phi0 = params.z; // Initial orbital phase\r
    float dtheta_dphi = params.w; // Relativistic precession ratio\r
    \r
    float u_avg = (u1 + u2) * 0.5;\r
    // Keplerian orbital frequency \\omega = \\sqrt{M / r^3}\r
    float dphi_dt = u_avg * sqrt(0.5 * u_avg);\r
    float phi = dphi_dt * p_t + phi0;\r
    \r
    // Calculate orbital angle accounting for precession\r
    float a = mod(p_phi - phi, 2.0 * pi);\r
    float s = sin(dtheta_dphi * (a + phi));\r
    float r = 1.0 / (u1 + (u2 - u1) * s * s);\r
    vec2 d = vec2(a - pi, r - p_r) * vec2(1.0 / pi, 0.5);\r
    \r
    // Add procedural turbulence using a high-frequency noise texture\r
    float noise = Noise(d * vec2(p_r / OUTER_DISC_R, 1.0));\r
    density += smoothstep(1.0, 0.0, length(d)) * noise;\r
  }\r
\r
  // --- Novikov-Thorne Temperature Profile Calculation ---\r
  const float r_max = 49.0 / 12.0; // Point of peak temperature profile (approx 4.0833)\r
  const float temperature_profile_max =\r
      pow((1.0 - sqrt(3.0 / r_max)) / (r_max * r_max * r_max), 0.25);\r
  \r
  // Calculate temperature at current radius p_r: T(r) \\propto ((1 - \\sqrt{3/r}) / r^3)^0.25\r
  float temperature_profile =\r
      pow((1.0 - sqrt(3.0 / p_r)) / (p_r * p_r * p_r), 0.25);\r
  \r
  // Normalize and scale by baseline input temperature\r
  float temperature =\r
      disc_temperature * temperature_profile * (1.0 / temperature_profile_max);\r
\r
  // Shift emission temperature by the relativistic Doppler factor: T_{obs} = T_{emit} * g\r
  vec3 color = max(density, 0.0) *\r
      BlackBodyColor(black_body_texture, temperature * doppler_factor);\r
      \r
  // Smoothly fade out the disk density at the inner and outer radius boundaries\r
  float alpha = smoothstep(INNER_DISC_R, INNER_DISC_R * 1.2, p_r) *\r
      smoothstep(OUTER_DISC_R, OUTER_DISC_R / 1.2, p_r);\r
  return vec4(color * alpha, alpha);\r
}\r
\r
/**\r
 * @brief Computes final color for a pixel by raytracing null geodesics and shading components.\r
 *\r
 * Architecture & Coordinate Frames:\r
 * - View rays are defined in the camera's local coordinate frame (observer reference frame).\r
 * - The observer moves with a 4-velocity k_s relative to the Schwarzschild coordinates.\r
 * - We project the camera ray into a coordinate momentum vector l in Schwarzschild coordinates,\r
 *   taking into account the spatial basis vectors e_tau (temporal), e_w (horizontal), e_h (vertical),\r
 *   and e_d (depth/look direction).\r
 * - The relative frequency shift (Doppler factor) is computed using the scalar product of the light ray's\r
 *   4-momentum and the 4-velocity of the observer and emitter:\r
 *     g = (l \\cdot u_{receiver}) / (l \\cdot u_{emitter})\r
 * - We check for up to two intersections with the accretion disk plane (primary and lensed images).\r
 * - Finally, we sample the background celestial sphere (star map and galaxy nebulae), applying the\r
 *   gravitational lensing amplification factor and Doppler color shifting.\r
 */\r
vec3 SceneColor(vec4 camera_position, vec3 p, vec4 k_s, vec3 e_tau, vec3 e_w,\r
                vec3 e_h, vec3 e_d, vec3 view_dir) {\r
  // Construct the ray direction momentum in the observer's frame\r
  vec3 q = normalize(view_dir);\r
  vec3 d = -e_tau + q.x * e_w + q.y * e_h + q.z * e_d;\r
\r
  // Construct a coordinate basis centered on the black hole, aligned with the camera position\r
  vec3 e_x_prime = normalize(p);\r
  vec3 e_z_prime = normalize(cross(e_x_prime, d));\r
  vec3 e_y_prime = normalize(cross(e_z_prime, e_x_prime));\r
\r
  const vec3 e_z = vec3(0.0, 0.0, 1.0);\r
  vec3 t = normalize(cross(e_z, e_z_prime));\r
  if (dot(t, e_y_prime) < 0.0) {\r
    t = -t;\r
  }\r
\r
  // Calculate the ray angles in the orbital plane\r
  float alpha = acos(clamp(dot(e_x_prime, t), -1.0, 1.0));\r
  float delta = acos(clamp(dot(e_x_prime, normalize(d)), -1.0, 1.0));\r
\r
  // Determine the conserved geodesic parameters at the observer position\r
  float u = 1.0 / camera_position[1];\r
  float u_dot = -u / tan(delta);\r
  float e_square = u_dot * u_dot + u * u * (1.0 - u);\r
  float e = -sqrt(e_square);\r
\r
  const float U_IC = 1.0 / INNER_DISC_R;\r
  const float U_OC = 1.0 / OUTER_DISC_R;\r
  float u0, phi0, t0, alpha0, u1, phi1, t1, alpha1;\r
  \r
  // Trace the geodesic to find coordinates of potential accretion disk intersections\r
  float deflection = RayTrace(u, u_dot, e_square, delta, alpha, U_IC, U_OC,\r
                              u0, phi0, t0, alpha0, u1, phi1, t1, alpha1);\r
\r
  // Compute the scalar product of light momentum l and observer 4-velocity k_s in the metric\r
  vec4 l = vec4(e / (1.0 - u), -u_dot, 0.0, u * u);\r
  float g_k_l_receiver = k_s.x * l.x * (1.0 - u) - k_s.y * l.y / (1.0 - u) -\r
                         u * dot(e_tau, e_y_prime) * l.w / (u * u);\r
\r
  // Calculate the lensed deflection direction of the background view\r
  float delta_prime = delta + max(deflection, 0.0);\r
  vec3 d_prime = cos(delta_prime) * e_x_prime + sin(delta_prime) * e_y_prime;\r
\r
  // Screen-space derivatives must be taken here, before branching on whether the ray escapes.\r
  // Inside that branch they are undefined at the edge of the shadow, where neighboring pixels\r
  // disagree, and some GPU backends (Direct3D 11) then return a ring of extremely bright stars.\r
  vec3 dx_q = dFdx(q);\r
  vec3 dy_q = dFdy(q);\r
  vec3 dx_d_prime = dFdx(d_prime);\r
  vec3 dy_d_prime = dFdy(d_prime);\r
\r
  vec3 color = vec3(0.0, 0.0, 0.0);\r
  \r
  // If the ray escapes the black hole (deflection >= 0), sample the lensed background stars and galaxies\r
  if (deflection >= 0.0) {\r
    float g_k_l_source = e; // Background stars are assumed static at infinity\r
    float doppler_factor = g_k_l_receiver / g_k_l_source;\r
\r
    // Estimate the solid angle magnification factor of the lens:\r
    float omega = length(cross(dx_q, dy_q));\r
    float omega_prime = length(cross(dx_d_prime, dy_d_prime));\r
    float lensing_amplification_factor = omega / omega_prime;\r
    \r
    // Clamp the amplification factor to prevent numerical infinities on Einstein rings\r
    lensing_amplification_factor = min(lensing_amplification_factor, 1e6);\r
\r
    // Compute pixel footprint area on the celestial sphere to scale the point star intensities\r
    float pixel_area = max(omega * (1024.0 * 1024.0), 1.0);\r
\r
    color += GalaxyColor(d_prime, dx_d_prime, dy_d_prime);\r
    color += StarColor(d_prime, dx_d_prime, dy_d_prime,\r
                       lensing_amplification_factor / pixel_area);\r
    color = Doppler(color, doppler_factor);\r
  }\r
  \r
  // --- Composite the secondary (lensed) disk image if intersected ---\r
  if (u1 >= 0.0 && alpha1 > 0.0) {\r
    // Relativistic orbital velocity of disk particles at radius 1/u1:\r
    // Compute emitter 4-velocity scalar product:\r
    float g_k_l_source = e * sqrt(2.0 / (2.0 - 3.0 * u1)) -\r
                         u1 * sqrt(u1 / (2.0 - 3.0 * u1)) * dot(e_z, e_z_prime);\r
    float doppler_factor = g_k_l_receiver / g_k_l_source;\r
    \r
    // Determine whether the ray hits the top or bottom face of the disk\r
    bool top_side =\r
        (mod(abs(phi1 - alpha), 2.0 * pi) < 1e-3) == (e_x_prime.z > 0.0);\r
\r
    vec3 i1 = (e_x_prime * cos(phi1) + e_y_prime * sin(phi1)) / u1;\r
    vec4 disc_color =\r
        DiscColor(i1.xy, camera_position[0] - t1, top_side, doppler_factor);\r
        \r
    // Standard alpha blending: color = color * (1 - alpha_src) + color_src * alpha_src\r
    color = color * (1.0 - disc_color.a) + alpha1 * disc_color.rgb;\r
  }\r
  \r
  // --- Composite the primary disk image if intersected ---\r
  if (u0 >= 0.0 && alpha0 > 0.0) {\r
    // Relativistic orbital velocity of disk particles at radius 1/u0:\r
    float g_k_l_source = e * sqrt(2.0 / (2.0 - 3.0 * u0)) -\r
                         u0 * sqrt(u0 / (2.0 - 3.0 * u0)) * dot(e_z, e_z_prime);\r
    float doppler_factor = g_k_l_receiver / g_k_l_source;\r
    \r
    bool top_side =\r
        (mod(abs(phi0 - alpha), 2.0 * pi) < 1e-3) == (e_x_prime.z > 0.0);\r
\r
    vec3 i0 = (e_x_prime * cos(phi0) + e_y_prime * sin(phi0)) / u0;\r
    vec4 disc_color =\r
        DiscColor(i0.xy, camera_position[0] - t0, top_side, doppler_factor);\r
        \r
    color = color * (1.0 - disc_color.a) + alpha0 * disc_color.rgb;\r
  }\r
  \r
  return color;\r
}\r
`,M=[600,[[.537425,.0200663,.00720805,.00159719,907315e-9,275641e-9],[.102792,.0185013,.00291111,519003e-9,519003e-9,519003e-9],[.0704669,.0181097,.00232751,.00232751,.0015737,.0015737],[.0117432,.0117432,.00226476,.00154524,.00116041,.00116041],[.00746695,.00746695,.00171226,.00104832,766638e-9,766638e-9],[.00478257,.00478257,.00100513,818812e-9,397319e-9,397319e-9],[.0037712,.0037712,490892e-9,490892e-9,490892e-9,490892e-9],[.00108603,.00108603,924505e-9,924505e-9,141375e-9,0],[604275e-9,604275e-9,604275e-9,604275e-9,604275e-9,604275e-9]],800,[[.368483,.0216534,.00816305,.00188928,.00108659,3135e-7],[.136249,.0234538,.0044714,35596e-8,35596e-8,35596e-8],[.115467,.0273797,.00361202,.00361202,.0024381,.0024381],[.0185586,.0185586,.00364918,.00244913,.00186549,.00186549],[.0120676,.0120676,.00279834,.00169769,.00125113,.00125113],[.00782081,.00782081,.00165563,.00133947,653398e-9,653398e-9],[.00620986,.00620986,8107e-7,8107e-7,8107e-7,8107e-7],[.0017856,.0017856,.00153169,.00153169,231589e-9,0],[999842e-9,999842e-9,999842e-9,999842e-9,999842e-9,999842e-9]],1e3,[[.256172,.0203539,.00797156,.00192098,.00111651,302982e-9],[.153181,.0252457,.0056879,524724e-10,524724e-10,524724e-10],[.154089,.0348566,.00470551,.00470551,.00317819,.00317819],[.0246407,.0246407,.00494194,.00326092,.00251954,.00251954],[.0163845,.0163845,.00384115,.00230972,.00171517,.00171517],[.010743,.010743,.00229079,.00184054,902617e-9,902617e-9],[.00858938,.00858938,.00112463,.00112463,.00112463,.00112463],[.00246603,.00246603,.0021316,.0021316,318642e-9,0],[.00138965,.00138965,.00138965,.00138965,.00138965,.00138965]],1200,[[.183275,.0181576,.00737853,.00184847,.00110057,302961e-9],[.155444,.026573,.00631122,0,0,0],[.175386,.0406837,.00558637,.00558637,.00379344,.00379344],[.0298822,.0298822,.00611926,.00396558,.00310871,.00310871],[.0203221,.0203221,.00481554,.00287054,.00214781,.00214781],[.0134794,.0134794,.00289524,.00230992,.00113896,.00113896],[.0108519,.0108519,.00142504,.00142504,.00142504,.00142504],[.00311065,.00311065,.0027096,.0027096,400402e-9,0],[.00176416,.00176416,.00176416,.00176416,.00176416,.00176416]],1400,[[.13507,.015829,.00665188,.0017314,.00105678,303019e-9],[.150222,.0270593,.00654101,0,0,0],[.188342,.0450054,.00639373,.0062499,.00430739,.00430739],[.034393,.034393,.00718937,.00457886,.00363942,.00363942],[.0239205,.0239205,.00572745,.00338534,.00255211,.00255211],[.016048,.016048,.00347179,.00275076,.00136368,.00136368],[.013009,.013009,.00171332,.00171332,.00171332,.00171332],[.00372297,.00372297,.00326808,.00326808,477361e-9,0],[.00212503,.00212503,.00212503,.00212503,.00212503,.00212503]],1600,[[.102246,.013671,.00592138,.00159768,.00100127,299669e-9],[.14157,.026801,.00657111,0,0,0],[.19617,.0482116,.00708177,.0067665,.00473424,.00473424],[.0382986,.0382986,.00816852,.00511466,.00412131,.00412131],[.0272343,.0272343,.00658764,.00386174,.00293299,.00293299],[.0184784,.0184784,.00402643,.00316811,.00157908,.00157908],[.0150825,.0150825,.00199223,.00199223,.00199223,.00199223],[.00430923,.00430923,.00381212,.00381212,55036e-8,0],[.00247558,.00247558,.00247558,.00247558,.00247558,.00247558]]],S=9,X="6.55e4",ne=`#version 300 es
  layout(location=0) in vec4 vertex;
  void main() { gl_Position = vertex; }`,ae=`#version 300 es
  precision highp float;
  const vec4 WEIGHTS = vec4(1.0, 3.0, 3.0, 1.0) / 8.0;
  uniform sampler2D source;
  uniform vec2 source_delta_uv;
  layout(location=0) out vec4 frag_color;
  void main() { 
    vec2 ij = floor(gl_FragCoord.xy);
    vec2 source_ij = ij * 2.0 - vec2(1.5);
    vec2 source_uv = source_ij * source_delta_uv;
    vec3 color = vec3(0.0);
    for (int i = 0; i < 4; ++i) {
      float wi = WEIGHTS[i];
      for (int j = 0; j < 4; ++j) {
        float wj = WEIGHTS[j];
        vec2 delta_uv = vec2(i, j) * source_delta_uv;
        color += wi * wj * texture(source, source_uv + delta_uv).rgb;
      }
    }
    frag_color = vec4(min(color, ${X}), 1.0);
  }`,ie=`#version 300 es
  precision highp float;
  uniform sampler2D source;
  uniform vec2 source_delta_uv;
  uniform vec3 source_samples_uvw[SIZE];
  layout(location=0) out vec4 frag_color;
  void main() { 
    vec2 source_uv = (gl_FragCoord.xy + vec2(1.0)) * source_delta_uv;
    vec3 color = vec3(0.0);
    for (int i = 0; i < SIZE; ++i) {
      vec3 uvw = source_samples_uvw[i];
      color += uvw.z * texture(source, source_uv + uvw.xy).rgb;
    }
    frag_color = vec4(min(color, ${X}), 1.0);
  }`,oe=`#version 300 es
  precision highp float;
  const vec4 WEIGHTS[4] = vec4[4] (
    vec4(1.0, 3.0, 3.0, 9.0) / 16.0,
    vec4(3.0, 1.0, 9.0, 3.0) / 16.0,
    vec4(3.0, 9.0, 1.0, 3.0) / 16.0,
    vec4(9.0, 3.0, 3.0, 1.0) / 16.0
  );
  uniform sampler2D source;
  uniform vec2 source_delta_uv;
  layout(location=0) out vec4 frag_color;
  void main() {
    vec2 ij = floor(gl_FragCoord.xy);
    vec2 source_ij = floor((ij - vec2(1.0)) * 0.5) + vec2(0.5);
    vec2 source_uv = source_ij * source_delta_uv;
    vec3 c0 = texture(source, source_uv).rgb;
    vec3 c1 = texture(source, source_uv + vec2(source_delta_uv.x, 0.0)).rgb;
    vec3 c2 = texture(source, source_uv + vec2(0.0, source_delta_uv.y)).rgb;
    vec3 c3 = texture(source, source_uv + source_delta_uv).rgb;
    vec4 weight = WEIGHTS[int(mod(ij.x, 2.0) + 2.0 * mod(ij.y, 2.0))];
    vec3 color = weight.x * c0 + weight.y * c1 + weight.z * c2 + weight.w * c3;
    frag_color = vec4(min(color, ${X}), 1.0);
  }`,se=`#version 300 es
  precision highp float;
  uniform sampler2D source;
  uniform vec2 source_delta_uv;
  uniform vec3 source_samples_uvw[SIZE];
  uniform sampler2D bloom;
  uniform vec2 bloom_delta_uv;
  uniform float intensity;
  uniform float exposure;
  uniform bool high_contrast;
  layout(location=0) out vec4 frag_color;

  // Standard exponential tone mapping: T(x) = 1 - e^-x
  vec3 toneMap(vec3 color) {
    return pow(vec3(1.0) - exp(-color), vec3(1.0 / 2.2));
  }
  
  // ACES Filmic Tone Mapping approximation curve
  vec3 toneMapACES(vec3 color) {
    const float A = 2.51;
    const float B = 0.03;
    const float C = 2.43;
    const float D = 0.59;
    const float E = 0.14;
    color = (color * (A * color + B)) / (color * (C * color + D) + E);
    return pow(color, vec3(1.0 / 2.2));
  }

  void main() {
    vec2 source_uv = (gl_FragCoord.xy + vec2(1.0)) * source_delta_uv;
    vec3 color = texture(bloom, 0.5 * gl_FragCoord.xy * bloom_delta_uv).rgb;
    for (int i = 0; i < SIZE; ++i) {
      vec3 uvw = source_samples_uvw[i];
      color += uvw.z * texture(source, source_uv + uvw.xy).rgb;
    }
    color = mix(texture(source, source_uv).rgb, color, intensity) * exposure;
    color = min(color, 10.0);
    if (high_contrast) {
      color = toneMapACES(color);
    } else {
      color = toneMap(color);
    }
    frag_color = vec4(color, 1.0);
  }`,N=function(i,e,r){const t=i.createShader(e);if(!t)throw new Error("Could not create shader");return i.shaderSource(t,r),i.compileShader(t),t},B=function(i,e,r){const t=i.createTexture();if(!t)throw new Error("Could not create texture");return i.activeTexture(e),i.bindTexture(r,t),i.texParameteri(r,i.TEXTURE_MIN_FILTER,i.NEAREST),i.texParameteri(r,i.TEXTURE_MAG_FILTER,i.NEAREST),i.texParameteri(r,i.TEXTURE_WRAP_S,i.CLAMP_TO_EDGE),i.texParameteri(r,i.TEXTURE_WRAP_T,i.CLAMP_TO_EDGE),t};class ce{constructor(e,r,t){l(this,"gl");l(this,"width");l(this,"height");l(this,"vertexBuffer");l(this,"downsampleProgram");l(this,"bloomProgram");l(this,"upsampleProgram");l(this,"renderProgram");l(this,"numLevels",0);l(this,"mipmapTextures",[]);l(this,"filterTextures",[]);l(this,"bloomFilters",[]);l(this,"mipmapFbos",[]);l(this,"filterFbos",[]);l(this,"depthBuffer",null);this.gl=e,this.width=r,this.height=t,e.getExtension("OES_texture_float_linear"),e.getExtension("EXT_color_buffer_float"),e.getExtension("EXT_float_blend"),this.vertexBuffer=e.createBuffer(),e.bindBuffer(e.ARRAY_BUFFER,this.vertexBuffer),e.bufferData(e.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,1,1]),e.STATIC_DRAW);const n=N(e,e.VERTEX_SHADER,ne),o=a=>{const s=e.createProgram();if(!s)throw new Error("Could not create program");return e.attachShader(s,n),e.attachShader(s,N(e,e.FRAGMENT_SHADER,a)),e.linkProgram(s),s};this.downsampleProgram=o(ae),e.useProgram(this.downsampleProgram),e.uniform1i(e.getUniformLocation(this.downsampleProgram,"source"),0),this.downsampleProgram.sourceDeltaUvUniform=e.getUniformLocation(this.downsampleProgram,"source_delta_uv"),this.bloomProgram=o(ie.replace(/SIZE/g,"25")),e.useProgram(this.bloomProgram),e.uniform1i(e.getUniformLocation(this.bloomProgram,"source"),0),this.bloomProgram.sourceDeltaUvUniform=e.getUniformLocation(this.bloomProgram,"source_delta_uv"),this.upsampleProgram=o(oe),e.useProgram(this.upsampleProgram),e.uniform1i(e.getUniformLocation(this.upsampleProgram,"source"),0),this.upsampleProgram.sourceDeltaUvUniform=e.getUniformLocation(this.upsampleProgram,"source_delta_uv"),this.renderProgram=o(se.replace(/SIZE/g,"25")),e.useProgram(this.renderProgram),e.uniform1i(e.getUniformLocation(this.renderProgram,"source"),0),e.uniform1i(e.getUniformLocation(this.renderProgram,"bloom"),1),this.renderProgram.intensityUniform=e.getUniformLocation(this.renderProgram,"intensity"),this.renderProgram.exposureUniform=e.getUniformLocation(this.renderProgram,"exposure"),this.renderProgram.highContrastUniform=e.getUniformLocation(this.renderProgram,"high_contrast"),this.renderProgram.sourceDeltaUvUniform=e.getUniformLocation(this.renderProgram,"source_delta_uv"),this.renderProgram.bloomDeltaUvUniform=e.getUniformLocation(this.renderProgram,"bloom_delta_uv"),this.numLevels=0,this.mipmapTextures=[],this.filterTextures=[],this.bloomFilters=[];for(let a=0;a<S;++a){const s=B(e,e.TEXTURE0,e.TEXTURE_2D);if(this.mipmapTextures.push({texture:s,width:0,height:0}),a>0){const u=B(e,e.TEXTURE0,e.TEXTURE_2D);a==1&&(e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MIN_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MAG_FILTER,e.LINEAR)),this.filterTextures.push({texture:u,width:0,height:0})}else this.filterTextures.push(null)}this.mipmapFbos=[],this.filterFbos=[],this.depthBuffer=null;for(let a=0;a<S;++a){const s=e.createFramebuffer();if(!s)throw new Error("Could not create framebuffer");if(this.mipmapFbos.push(s),e.bindFramebuffer(e.FRAMEBUFFER,s),e.framebufferTexture2D(e.FRAMEBUFFER,e.COLOR_ATTACHMENT0,e.TEXTURE_2D,this.mipmapTextures[a].texture,0),a>0){const u=e.createFramebuffer();if(!u)throw new Error("Could not create framebuffer");this.filterFbos.push(u),e.bindFramebuffer(e.FRAMEBUFFER,u);const c=this.filterTextures[a];c&&e.framebufferTexture2D(e.FRAMEBUFFER,e.COLOR_ATTACHMENT0,e.TEXTURE_2D,c.texture,0)}else this.depthBuffer=e.createRenderbuffer(),e.bindRenderbuffer(e.RENDERBUFFER,this.depthBuffer),e.renderbufferStorage(e.RENDERBUFFER,e.DEPTH_COMPONENT16,this.mipmapTextures[0].width,this.mipmapTextures[0].height),e.framebufferRenderbuffer(e.FRAMEBUFFER,e.DEPTH_ATTACHMENT,e.RENDERBUFFER,this.depthBuffer),this.filterFbos.push(null)}e.bindFramebuffer(e.FRAMEBUFFER,null),this.resize(r,t)}resize(e,r){this.width=e,this.height=r;const t=this.gl;t.activeTexture(t.TEXTURE0);let n=0,o=e,a=r;for(;a>2&&n<S;){const d=this.mipmapTextures[n];t.bindTexture(t.TEXTURE_2D,d.texture),t.texImage2D(t.TEXTURE_2D,0,t.RGBA16F,o+2,a+2,0,t.RGBA,t.FLOAT,null),d.width=o+2,d.height=a+2;const _=this.filterTextures[n];n>0&&_?(t.bindTexture(t.TEXTURE_2D,_.texture),t.texImage2D(t.TEXTURE_2D,0,t.RGBA16F,o,a,0,t.RGBA,t.FLOAT,null),_.width=o,_.height=a):n===0&&(t.bindRenderbuffer(t.RENDERBUFFER,this.depthBuffer),t.renderbufferStorage(t.RENDERBUFFER,t.DEPTH_COMPONENT16,this.mipmapTextures[0].width,this.mipmapTextures[0].height)),n+=1,o=Math.ceil(o/2),a=Math.ceil(a/2)}this.numLevels=n,this.bloomFilters=[];let s=0,u=M[s];for(let d=2;d<M.length;d+=2){const _=M[d];Math.abs(_-r)<Math.abs(u-r)&&(s=d,u=_)}const c=M[s+1];for(let d=0;d<this.numLevels;++d){const _=[],h=this.mipmapTextures[d].width,m=this.mipmapTextures[d].height;for(let f=-2;f<=2;++f){const p=Math.abs(f);for(let T=-2;T<=2;++T){const R=Math.abs(T),A=R<p?p*(p+1)/2+R:R*(R+1)/2+p,v=c[d][A];_.push([T/h,f/m,v])}}this.bloomFilters.push(_)}}begin(){const e=this.gl;e.bindFramebuffer(e.FRAMEBUFFER,this.mipmapFbos[0]),e.viewport(1,1,this.mipmapTextures[0].width-2,this.mipmapTextures[0].height-2)}end(e,r,t){const n=this.gl;n.activeTexture(n.TEXTURE0);let o=this.downsampleProgram;n.useProgram(o);for(let s=1;s<this.numLevels;++s){const u=this.mipmapTextures[s];n.bindFramebuffer(n.FRAMEBUFFER,this.mipmapFbos[s]),n.viewport(1,1,u.width-2,u.height-2),n.bindTexture(n.TEXTURE_2D,this.mipmapTextures[s-1].texture),o.sourceDeltaUvUniform&&n.uniform2f(o.sourceDeltaUvUniform,1/this.mipmapTextures[s-1].width,1/this.mipmapTextures[s-1].height),this.drawQuad(o)}o=this.bloomProgram,n.useProgram(o);for(let s=1;s<this.numLevels;++s){const u=this.filterTextures[s];if(u){n.bindFramebuffer(n.FRAMEBUFFER,this.filterFbos[s]),n.viewport(0,0,u.width,u.height),n.bindTexture(n.TEXTURE_2D,this.mipmapTextures[s].texture),o.sourceDeltaUvUniform&&n.uniform2f(o.sourceDeltaUvUniform,1/this.mipmapTextures[s].width,1/this.mipmapTextures[s].height);for(let c=0;c<25;++c)n.uniform3f(n.getUniformLocation(o,`source_samples_uvw[${c}]`),this.bloomFilters[s][c][0],this.bloomFilters[s][c][1],this.bloomFilters[s][c][2]);this.drawQuad(o)}}o=this.upsampleProgram,n.activeTexture(n.TEXTURE0),n.enable(n.BLEND),n.blendEquation(n.FUNC_ADD),n.blendFunc(n.ONE,n.ONE),n.useProgram(o);for(let s=this.numLevels-2;s>=1;--s){const u=this.filterTextures[s];if(!u)continue;n.bindFramebuffer(n.FRAMEBUFFER,this.filterFbos[s]),n.viewport(0,0,u.width,u.height);const c=this.filterTextures[s+1];c&&(n.bindTexture(n.TEXTURE_2D,c.texture),o.sourceDeltaUvUniform&&n.uniform2f(o.sourceDeltaUvUniform,1/c.width,1/c.height)),this.drawQuad(o)}n.disable(n.BLEND),n.bindFramebuffer(n.FRAMEBUFFER,null),n.viewport(0,0,this.width,this.height),o=this.renderProgram,n.useProgram(o),n.activeTexture(n.TEXTURE0),n.bindTexture(n.TEXTURE_2D,this.mipmapTextures[0].texture),n.activeTexture(n.TEXTURE1);const a=this.filterTextures[1];if(a&&n.bindTexture(n.TEXTURE_2D,a.texture),o.sourceDeltaUvUniform&&n.uniform2f(o.sourceDeltaUvUniform,1/this.mipmapTextures[0].width,1/this.mipmapTextures[0].height),o.bloomDeltaUvUniform&&a&&n.uniform2f(o.bloomDeltaUvUniform,1/a.width,1/a.height),this.numLevels>0)for(let s=0;s<25;++s)n.uniform3f(n.getUniformLocation(o,`source_samples_uvw[${s}]`),this.bloomFilters[0][s][0],this.bloomFilters[0][s][1],this.bloomFilters[0][s][2]);o.intensityUniform&&n.uniform1f(o.intensityUniform,e),o.exposureUniform&&n.uniform1f(o.exposureUniform,r),o.highContrastUniform&&n.uniform1i(o.highContrastUniform,t?1:0),this.drawQuad(o)}drawQuad(e){const r=this.gl,t=r.getAttribLocation(e,"vertex");r.bindBuffer(r.ARRAY_BUFFER,this.vertexBuffer),r.vertexAttribPointer(t,2,r.FLOAT,!1,0,0),r.enableVertexAttribArray(t),r.drawArrays(r.TRIANGLE_STRIP,0,4)}}const E=6,O=function(i){return[i.TEXTURE_CUBE_MAP_POSITIVE_X,i.TEXTURE_CUBE_MAP_NEGATIVE_X,i.TEXTURE_CUBE_MAP_POSITIVE_Y,i.TEXTURE_CUBE_MAP_NEGATIVE_Y,i.TEXTURE_CUBE_MAP_POSITIVE_Z,i.TEXTURE_CUBE_MAP_NEGATIVE_Z]},b=function(i,e){const r=i.createTexture();if(!r)throw new Error("Could not create WebGL texture");return i.activeTexture(i.TEXTURE0),i.bindTexture(e,r),i.texParameteri(e,i.TEXTURE_MIN_FILTER,i.LINEAR),i.texParameteri(e,i.TEXTURE_MAG_FILTER,i.LINEAR),i.texParameteri(e,i.TEXTURE_WRAP_S,i.CLAMP_TO_EDGE),i.texParameteri(e,i.TEXTURE_WRAP_T,i.CLAMP_TO_EDGE),r},q=function(i){return i.startsWith("http://")||i.startsWith("https://")?i:"/black-hole/"+i},P=function(i,e){const r=new XMLHttpRequest;r.open("GET",q(i)),r.responseType="arraybuffer",r.onload=()=>{const t=new DataView(r.response),n=new Float32Array(t.byteLength/Float32Array.BYTES_PER_ELEMENT);for(let o=0;o<n.length;++o)n[o]=t.getFloat32(o*Float32Array.BYTES_PER_ELEMENT,!0);e(n)},r.send()},le=function(i,e){const r=new XMLHttpRequest;r.open("GET",q(i)),r.responseType="arraybuffer",r.onload=()=>{const t=new DataView(r.response),n=new Uint32Array(t.byteLength/Uint32Array.BYTES_PER_ELEMENT);for(let o=0;o<n.length;++o)n[o]=t.getUint32(o*Uint32Array.BYTES_PER_ELEMENT,!0);e(n)},r.send()},ue=function(i,e,r){const t=i.createTexture();if(!t)throw new Error("Could not create noise texture");i.activeTexture(i.TEXTURE0),i.bindTexture(i.TEXTURE_2D,t),i.texParameteri(i.TEXTURE_2D,i.TEXTURE_WRAP_S,i.REPEAT),i.texParameteri(i.TEXTURE_2D,i.TEXTURE_WRAP_T,i.REPEAT),i.texParameteri(i.TEXTURE_2D,i.TEXTURE_MIN_FILTER,i.LINEAR_MIPMAP_LINEAR),i.texParameteri(i.TEXTURE_2D,i.TEXTURE_MAG_FILTER,i.LINEAR),i.texParameterf(i.TEXTURE_2D,e.TEXTURE_MAX_ANISOTROPY_EXT,i.getParameter(e.MAX_TEXTURE_MAX_ANISOTROPY_EXT));const n=new Image;return n.addEventListener("load",function(){i.bindTexture(i.TEXTURE_2D,t),i.texImage2D(i.TEXTURE_2D,0,i.R8,i.RED,i.UNSIGNED_BYTE,n),i.generateMipmap(i.TEXTURE_2D)}),n.src="/black-hole/"+r,t};class de{constructor(e,r){l(this,"loadingPanel");l(this,"loadingBar");l(this,"gl");l(this,"rayDeflectionTexture",null);l(this,"rayInverseRadiusTexture",null);l(this,"blackbodyTexture",null);l(this,"dopplerTexture",null);l(this,"gridTexture",null);l(this,"galaxyTexture",null);l(this,"starTexture",null);l(this,"starTexture2",null);l(this,"noiseTexture",null);l(this,"tilesQueue",[]);l(this,"numTilesLoaded",0);l(this,"numTilesLoadedPerLevel",[0,0,0,0,0]);l(this,"numPendingRequests",0);const t=e.querySelector("#cv_loading_panel"),n=e.querySelector("#cv_loading_bar");if(!t)throw new Error("cv_loading_panel not found");if(!n)throw new Error("cv_loading_bar not found");this.loadingPanel=t,this.loadingBar=n,this.gl=r;const o=r.getExtension("EXT_texture_filter_anisotropic");this.loadTextures(o),this.loadStarTextures(o),this.noiseTexture=ue(r,o,"noise_texture.png"),document.body.addEventListener("keypress",a=>this.onKeyPress(a))}loadTextures(e){const r=this.gl;P("deflection.dat",n=>{this.rayDeflectionTexture=b(r,r.TEXTURE_2D),this.rayDeflectionTexture.width=n[0],this.rayDeflectionTexture.height=n[1],r.texImage2D(r.TEXTURE_2D,0,r.RG32F,n[0],n[1],0,r.RG,r.FLOAT,n.slice(2))}),P("inverse_radius.dat",n=>{this.rayInverseRadiusTexture=b(r,r.TEXTURE_2D),this.rayInverseRadiusTexture.width=n[0],this.rayInverseRadiusTexture.height=n[1],r.texImage2D(r.TEXTURE_2D,0,r.RG32F,n[0],n[1],0,r.RG,r.FLOAT,n.slice(2))}),this.dopplerTexture=b(r,r.TEXTURE_3D),r.texParameteri(r.TEXTURE_3D,r.TEXTURE_WRAP_S,r.CLAMP_TO_EDGE),r.texParameteri(r.TEXTURE_3D,r.TEXTURE_WRAP_T,r.CLAMP_TO_EDGE),r.texParameteri(r.TEXTURE_3D,r.TEXTURE_WRAP_R,r.CLAMP_TO_EDGE),P("doppler.dat",n=>{r.activeTexture(r.TEXTURE0),r.bindTexture(r.TEXTURE_3D,this.dopplerTexture),r.texImage3D(r.TEXTURE_3D,0,r.RGB32F,64,32,64,0,r.RGB,r.FLOAT,n)}),this.blackbodyTexture=b(r,r.TEXTURE_2D),r.texParameteri(r.TEXTURE_2D,r.TEXTURE_WRAP_S,r.CLAMP_TO_EDGE),r.texParameteri(r.TEXTURE_2D,r.TEXTURE_WRAP_T,r.CLAMP_TO_EDGE),P("black_body.dat",n=>{r.activeTexture(r.TEXTURE0),r.bindTexture(r.TEXTURE_2D,this.blackbodyTexture),r.texImage2D(r.TEXTURE_2D,0,r.RGB32F,128,1,0,r.RGB,r.FLOAT,n)}),this.gridTexture=b(r,r.TEXTURE_CUBE_MAP),r.texStorage2D(r.TEXTURE_CUBE_MAP,10,r.R8,512,512),r.texParameteri(r.TEXTURE_CUBE_MAP,r.TEXTURE_MIN_FILTER,r.LINEAR_MIPMAP_LINEAR),r.texParameteri(r.TEXTURE_CUBE_MAP,r.TEXTURE_MAG_FILTER,r.LINEAR),r.texParameterf(r.TEXTURE_CUBE_MAP,e.TEXTURE_MAX_ANISOTROPY_EXT,r.getParameter(e.MAX_TEXTURE_MAX_ANISOTROPY_EXT));const t=new Uint8Array(512*512);for(let n=0;n<512;++n){const o=(n+2)%32;for(let a=0;a<512;++a){const s=(a+2)%32;t[a+n*512]=s<4||o<4?255:0}}for(let n of O(r))r.texSubImage2D(n,0,0,0,512,512,r.RED,r.UNSIGNED_BYTE,t,0);r.generateMipmap(r.TEXTURE_CUBE_MAP)}loadStarTextures(e){const r=this.gl;this.galaxyTexture=b(r,r.TEXTURE_CUBE_MAP),r.bindTexture(r.TEXTURE_CUBE_MAP,this.galaxyTexture),r.texStorage2D(r.TEXTURE_CUBE_MAP,12,r.RGB9_E5,2048,2048),r.texParameteri(r.TEXTURE_CUBE_MAP,r.TEXTURE_MIN_FILTER,r.LINEAR_MIPMAP_LINEAR),r.texParameteri(r.TEXTURE_CUBE_MAP,r.TEXTURE_MAG_FILTER,r.LINEAR),r.texParameterf(r.TEXTURE_CUBE_MAP,e.TEXTURE_MAX_ANISOTROPY_EXT,r.getParameter(e.MAX_TEXTURE_MAX_ANISOTROPY_EXT)),this.starTexture=b(r,r.TEXTURE_CUBE_MAP),r.bindTexture(r.TEXTURE_CUBE_MAP,this.starTexture),r.texStorage2D(r.TEXTURE_CUBE_MAP,E+1,r.RGB9_E5,2048,2048),r.texParameteri(r.TEXTURE_CUBE_MAP,r.TEXTURE_MIN_FILTER,r.NEAREST_MIPMAP_NEAREST),r.texParameteri(r.TEXTURE_CUBE_MAP,r.TEXTURE_MAG_FILTER,r.NEAREST),r.texParameteri(r.TEXTURE_CUBE_MAP,r.TEXTURE_MAX_LOD,E),r.texParameteri(r.TEXTURE_CUBE_MAP,r.TEXTURE_MAX_LEVEL,E),this.starTexture2=b(r,r.TEXTURE_CUBE_MAP),r.bindTexture(r.TEXTURE_CUBE_MAP,this.starTexture2),r.texStorage2D(r.TEXTURE_CUBE_MAP,11-E,r.RGB9_E5,2048/(1<<E+1),2048/(1<<E+1)),r.texParameteri(r.TEXTURE_CUBE_MAP,r.TEXTURE_MIN_FILTER,r.LINEAR_MIPMAP_LINEAR),r.texParameteri(r.TEXTURE_CUBE_MAP,r.TEXTURE_MAG_FILTER,r.LINEAR),r.texParameterf(r.TEXTURE_CUBE_MAP,e.TEXTURE_MAX_ANISOTROPY_EXT,r.getParameter(e.MAX_TEXTURE_MAX_ANISOTROPY_EXT));const t="gaia_sky_map",n=["pos-x","neg-x","pos-y","neg-y","pos-z","neg-z"],o=O(r);for(let a=0;a<=4;++a)for(let s=0;s<6;++s){const u=2048/(1<<a),c=Math.min(256,u),d=u/c;for(let _=0;_<d;++_)for(let h=0;h<d;++h){const m=o[s],f=`${t}/${n[s]}-${a}-${h}-${_}.dat`;this.tilesQueue.push({l:a,ti:h,tj:_,i:s,target:m,url:f})}}this.updateLoadingBar(),this.loadStarTextureTiles()}loadStarTextureTiles(){for(;this.tilesQueue.length>0&&this.numPendingRequests<6;){const e=this.tilesQueue.pop();e&&this.loadStarTextureTile(e.l,e.ti,e.tj,e.i,e.target,e.url)}}loadStarTextureTile(e,r,t,n,o,a){const s=this.gl,u=2048/(1<<e);le(a,c=>{s.activeTexture(s.TEXTURE0);let d=0,_=e,h=Math.min(256,u);for(;d<c.length;)s.bindTexture(s.TEXTURE_CUBE_MAP,this.galaxyTexture),s.texSubImage2D(o,_,r*h,t*h,h,h,s.RGB,s.UNSIGNED_INT_5_9_9_9_REV,c.subarray(d,d+h*h),0),d+=h*h,_<=E?(s.bindTexture(s.TEXTURE_CUBE_MAP,this.starTexture),s.texSubImage2D(o,_,r*h,t*h,h,h,s.RGB,s.UNSIGNED_INT_5_9_9_9_REV,c.subarray(d,d+h*h),0)):(s.bindTexture(s.TEXTURE_CUBE_MAP,this.starTexture2),s.texSubImage2D(o,_-(E+1),r*h,t*h,h,h,s.RGB,s.UNSIGNED_INT_5_9_9_9_REV,c.subarray(d,d+h*h),0)),d+=h*h,_+=1,h/=2;this.numTilesLoaded+=1,e<=E&&(this.numTilesLoadedPerLevel[e]+=1),this.numPendingRequests-=1,this.updateLoadingBar(),this.loadStarTextureTiles()}),this.numPendingRequests+=1}updateLoadingBar(){this.loadingBar.style.width=`${this.numTilesLoaded/516*100}%`,this.numTilesLoaded==516&&this.loadingPanel.classList.toggle("cv-loaded",!0)}getMinLoadedStarTextureLod(){return this.numTilesLoadedPerLevel[0]==384?0:this.numTilesLoadedPerLevel[1]==96?1:this.numTilesLoadedPerLevel[2]==24?2:this.numTilesLoadedPerLevel[3]==6?3:4}onKeyPress(e){e.key==" "&&this.loadingPanel.classList.toggle("cv-hidden")}}const he=6,_e=function(){const r=function(o,a,s){const u=(a-o)/(s-o),c=1e5;let d=0;for(let _=0;_<c;++_){const h=1/c,m=(_+.5)/c;d+=h/Math.sqrt((1-m*m)*(1-u*m*m))}return Math.PI*Math.sqrt(s-o)/(4*d)};let t="",n=0;for(let o=3;o<12;o+=.75){const a=.1*Math.random(),u=1/(o*(1+a)/(1-a)),c=1/o,d=1-u-c,_=2*Math.PI*Math.random(),h=r(u,c,d),m=u.toPrecision(3),f=c.toPrecision(3),p=_.toPrecision(3),T=h.toPrecision(3);t+=`${n==0?"":`,
`}vec4(${m}, ${f}, ${p}, ${T})`,n+=1}return`
      const float INNER_DISC_R = ${3 .toPrecision(3)};
      const float OUTER_DISC_R = ${12 .toPrecision(3)};
      const int NUM_DISC_PARTICLES = ${n};
      const vec4 DISC_PARTICLE_PARAMS[${n}] = vec4[${n}] (
        ${t}
      );`},z=function(i,e,r){const t=i.createShader(e);if(!t)throw new Error("Could not create WebGL shader");if(i.shaderSource(t,r),i.compileShader(t),!i.getShaderParameter(t,i.COMPILE_STATUS)){const o=i.getShaderInfoLog(t);console.error("Shader compilation error:",o)}return t};class me{constructor(e,r,t){l(this,"model");l(this,"textureManager");l(this,"gl");l(this,"programs",{});l(this,"program",null);this.model=e,this.textureManager=r,this.gl=t,this.programs={},this.program=null}getProgram(){const e=`#define LENSING ${this.model.lensing.getValue()?1:0}
        #define DOPPLER ${this.model.doppler.getValue()?1:0}
        #define GRID ${this.model.grid.getValue()?1:0}
        #define STARS ${this.model.stars.getValue()?1:0}`;if(this.program=this.programs[e]||null,this.program||!this.textureManager.rayDeflectionTexture||!this.textureManager.rayInverseRadiusTexture)return this.program;const r=`#version 300 es
        precision highp float;
        #define IN(x) const in x
        #define OUT(x) out x
        ${e}
        const float pi = ${Math.PI};
        const float rad = 1.0;
        const int RAY_DEFLECTION_TEXTURE_WIDTH = 
            ${this.textureManager.rayDeflectionTexture.width};
        const int RAY_DEFLECTION_TEXTURE_HEIGHT =
            ${this.textureManager.rayDeflectionTexture.height};
        const int RAY_INVERSE_RADIUS_TEXTURE_WIDTH = 
            ${this.textureManager.rayInverseRadiusTexture.width};
        const int RAY_INVERSE_RADIUS_TEXTURE_HEIGHT = 
            ${this.textureManager.rayInverseRadiusTexture.height};
        const float STARS_CUBE_MAP_SIZE =
            float(${this.model.grid.getValue()?128:2048});
        const float MAX_FOOTPRINT_SIZE = float(4);
        const float MAX_FOOTPRINT_LOD =
            float(${this.model.grid.getValue()?0:he});
`,t=this.gl,n=document.querySelector("#vertex_shader"),o=document.querySelector("#black_hole_shader"),a=document.querySelector("#fragment_shader");if(!n||!o||!a)throw new Error("One or more required shaders are missing from the DOM");const s=z(t,t.VERTEX_SHADER,`#version 300 es
        precision highp float;
        ${n.innerHTML}`),u=z(t,t.FRAGMENT_SHADER,`${r}
        ${_e()} 
        ${o.innerHTML}
        ${a.innerHTML}`),c=t.createProgram();if(!c)throw new Error("Could not create WebGL program");if(t.attachShader(c,s),t.attachShader(c,u),t.linkProgram(c),!t.getProgramParameter(c,t.LINK_STATUS)){const _=t.getProgramInfoLog(c);console.error("Program link error:",_)}return c.vertexAttrib=t.getAttribLocation(c,"vertex"),c.cameraSize=t.getUniformLocation(c,"camera_size"),c.cameraPosition=t.getUniformLocation(c,"camera_position"),c.p=t.getUniformLocation(c,"p"),c.kS=t.getUniformLocation(c,"k_s"),c.eTau=t.getUniformLocation(c,"e_tau"),c.eW=t.getUniformLocation(c,"e_w"),c.eH=t.getUniformLocation(c,"e_h"),c.eD=t.getUniformLocation(c,"e_d"),c.rayDeflectionTexture=t.getUniformLocation(c,"ray_deflection_texture"),c.rayInverseRadiusTexture=t.getUniformLocation(c,"ray_inverse_radius_texture"),c.galaxyCubeTexture=t.getUniformLocation(c,"galaxy_cube_texture"),c.starCubeTexture=t.getUniformLocation(c,"star_cube_texture"),c.starCubeTexture2=t.getUniformLocation(c,"star_cube_texture2"),c.starsOrientation=t.getUniformLocation(c,"stars_orientation"),c.minStarsLod=t.getUniformLocation(c,"min_stars_lod"),c.blackBodyTexture=t.getUniformLocation(c,"black_body_texture"),c.dopplerTexture=t.getUniformLocation(c,"doppler_texture"),c.noiseTexture=t.getUniformLocation(c,"noise_texture"),c.discParams=t.getUniformLocation(c,"disc_params"),this.programs[e]=c,this.program=c,c}}const I=.1,F=100,G=7,g=1<<G-1,D=.514,L=-20,C=-2.1,w=function(i,e,r){const t=i.createShader(e);if(!t)throw new Error("Could not create WebGL shader");return i.shaderSource(t,r),i.compileShader(t),t},fe=function(i,e){const r=new XMLHttpRequest;r.open("GET","/black-hole/"+i),r.responseType="arraybuffer",r.onload=()=>{const t=new DataView(r.response),n=t.getUint32(0,!0),o=t.getUint32(Uint32Array.BYTES_PER_ELEMENT,!0);let a=2*Uint32Array.BYTES_PER_ELEMENT;const s=new Float32Array(n);for(let c=0;c<n;++c)s[c]=t.getFloat32(c*Float32Array.BYTES_PER_ELEMENT+a,!0);a+=n*Float32Array.BYTES_PER_ELEMENT;const u=new Uint32Array(o);for(let c=0;c<o;++c)u[c]=t.getUint32(c*Uint32Array.BYTES_PER_ELEMENT+a,!0);e(s,u)},r.send()},k=function(i,e){const r=i.getExtension("EXT_texture_filter_anisotropic"),t=i.createTexture();if(!t)throw new Error("Could not create WebGL texture");i.activeTexture(i.TEXTURE0),i.bindTexture(i.TEXTURE_2D,t),i.texParameteri(i.TEXTURE_2D,i.TEXTURE_WRAP_S,i.REPEAT),i.texParameteri(i.TEXTURE_2D,i.TEXTURE_WRAP_T,i.CLAMP_TO_EDGE),i.texParameteri(i.TEXTURE_2D,i.TEXTURE_MIN_FILTER,i.LINEAR_MIPMAP_LINEAR),i.texParameteri(i.TEXTURE_2D,i.TEXTURE_MAG_FILTER,i.LINEAR),r&&i.texParameterf(i.TEXTURE_2D,r.TEXTURE_MAX_ANISOTROPY_EXT,i.getParameter(r.MAX_TEXTURE_MAX_ANISOTROPY_EXT));const n=new Image;return n.addEventListener("load",function(){i.bindTexture(i.TEXTURE_2D,t),i.texImage2D(i.TEXTURE_2D,0,i.RGB,i.RGB,i.UNSIGNED_BYTE,n),i.generateMipmap(i.TEXTURE_2D)}),n.src="/black-hole/"+e,t};class pe{constructor(e,r){l(this,"model");l(this,"gl");l(this,"rocketProgram");l(this,"exhaustProgram");l(this,"envMapTexture");l(this,"envMapFbo");l(this,"rocketVertexBuffer",null);l(this,"rocketIndexBuffer",null);l(this,"exhaustVertexBuffer",null);l(this,"exhaustIndexBuffer",null);l(this,"baseColorTexture");l(this,"occlusionRoughnessMetallicTexture");l(this,"normalMapTexture");this.model=e,this.gl=r,this.baseColorTexture=k(r,"rocket_base_color.png"),this.occlusionRoughnessMetallicTexture=k(r,"rocket_occlusion_roughness_metallic.png"),this.normalMapTexture=k(r,"rocket_normal.png"),this.createRocketProgram(r),this.createExhaustProgram(r),this.createEnvMap(r),fe("rocket.dat",(t,n)=>this.createRocketBuffers(t,n)),this.createExhaustBuffers(r)}createEnvMap(e){const r=e.createTexture();if(!r)throw new Error("Could not create WebGL environment cube map");this.envMapTexture=r,e.activeTexture(e.TEXTURE0),e.bindTexture(e.TEXTURE_CUBE_MAP,this.envMapTexture),e.texStorage2D(e.TEXTURE_CUBE_MAP,G,e.RGBA16F,g,g),e.texParameteri(e.TEXTURE_CUBE_MAP,e.TEXTURE_MIN_FILTER,e.LINEAR_MIPMAP_LINEAR),e.texParameteri(e.TEXTURE_CUBE_MAP,e.TEXTURE_MAG_FILTER,e.LINEAR);const t=e.getExtension("EXT_texture_filter_anisotropic");t&&e.texParameterf(e.TEXTURE_CUBE_MAP,t.TEXTURE_MAX_ANISOTROPY_EXT,e.getParameter(t.MAX_TEXTURE_MAX_ANISOTROPY_EXT));const n=e.createFramebuffer();if(!n)throw new Error("Could not create WebGL framebuffer");this.envMapFbo=n,e.bindFramebuffer(e.FRAMEBUFFER,this.envMapFbo),e.framebufferTexture2D(e.FRAMEBUFFER,e.COLOR_ATTACHMENT0,e.TEXTURE_CUBE_MAP_POSITIVE_X,this.envMapTexture,0),e.bindFramebuffer(e.FRAMEBUFFER,null)}createRocketProgram(e){const r=document.querySelector("#rocket_vertex_shader"),t=document.querySelector("#rocket_fragment_shader");if(!r||!t)throw new Error("Missing rocket shader script elements");const n=w(e,e.VERTEX_SHADER,`#version 300 es
        precision highp float;
        ${r.innerHTML}`),o=w(e,e.FRAGMENT_SHADER,`#version 300 es
        precision highp float;
        const float ENV_MAP_SIZE = float(${g});
        ${t.innerHTML}`),a=e.createProgram();if(!a)throw new Error("Could not create WebGL program");e.attachShader(a,n),e.attachShader(a,o),e.linkProgram(a),a.positionAttrib=e.getAttribLocation(a,"position_attribute"),a.normalAttrib=e.getAttribLocation(a,"normal_attribute"),a.tangentAttrib=e.getAttribLocation(a,"tangent_attribute"),a.uvAttrib=e.getAttribLocation(a,"uv_attribute"),a.ambientOcclusionAttrib=e.getAttribLocation(a,"ambient_occlusion_attribute"),a.modelViewProjMatrix=e.getUniformLocation(a,"model_view_proj_matrix"),a.camera=e.getUniformLocation(a,"camera"),a.baseColorTexture=e.getUniformLocation(a,"base_color_texture"),a.occlusionRoughnessMetallicTexture=e.getUniformLocation(a,"occlusion_roughness_metallic_texture"),a.normalMapTexture=e.getUniformLocation(a,"normal_map_texture"),a.envMapTexture=e.getUniformLocation(a,"env_map_texture"),this.rocketProgram=a}createExhaustProgram(e){const r=document.querySelector("#exhaust_vertex_shader"),t=document.querySelector("#exhaust_fragment_shader");if(!r||!t)throw new Error("Missing exhaust shader script elements");const n=w(e,e.VERTEX_SHADER,`#version 300 es
        precision highp float;
        ${r.innerHTML}`),o=w(e,e.FRAGMENT_SHADER,`#version 300 es
        precision highp float;
        const float RADIUS = float(${D});
        const float Z_MIN = float(${L});
        const float Z_MAX = float(${C});
        ${t.innerHTML}`),a=e.createProgram();if(!a)throw new Error("Could not create WebGL program");e.attachShader(a,n),e.attachShader(a,o),e.linkProgram(a),a.positionAttrib=e.getAttribLocation(a,"position_attribute"),a.modelViewProjMatrix=e.getUniformLocation(a,"model_view_proj_matrix"),a.camera=e.getUniformLocation(a,"camera"),a.intensity=e.getUniformLocation(a,"intensity"),a.kZ=e.getUniformLocation(a,"k_z"),a.kR=e.getUniformLocation(a,"k_r"),this.exhaustProgram=a}createRocketBuffers(e,r){const t=this.gl;if(this.rocketVertexBuffer=t.createBuffer(),t.bindBuffer(t.ARRAY_BUFFER,this.rocketVertexBuffer),t.bufferData(t.ARRAY_BUFFER,e,t.STATIC_DRAW),this.rocketIndexBuffer=t.createBuffer(),!this.rocketIndexBuffer)throw new Error("Could not create index buffer");this.rocketIndexBuffer.size=r.length,t.bindBuffer(t.ELEMENT_ARRAY_BUFFER,this.rocketIndexBuffer),t.bufferData(t.ELEMENT_ARRAY_BUFFER,r,t.STATIC_DRAW)}createExhaustBuffers(e){const t=new Float32Array(198);for(let o=0;o<=32;++o){const a=o==0?0:D,s=2*Math.PI*o/32;t[6*o]=a*Math.cos(s),t[6*o+1]=a*Math.sin(s),t[6*o+2]=L,t[6*o+3]=a*Math.cos(s),t[6*o+4]=a*Math.sin(s),t[6*o+5]=C}this.exhaustVertexBuffer=e.createBuffer(),e.bindBuffer(e.ARRAY_BUFFER,this.exhaustVertexBuffer),e.bufferData(e.ARRAY_BUFFER,t,e.STATIC_DRAW);const n=new Uint32Array(384);for(let o=1;o<=32;++o){const a=o%32+1;n[12*o-12]=0,n[12*o-11]=2*a,n[12*o-10]=2*o,n[12*o-9]=2*o,n[12*o-8]=2*a,n[12*o-7]=2*a+1,n[12*o-6]=2*a+1,n[12*o-5]=2*o+1,n[12*o-4]=2*o,n[12*o-3]=1,n[12*o-2]=2*o+1,n[12*o-1]=2*a+1}if(this.exhaustIndexBuffer=e.createBuffer(),!this.exhaustIndexBuffer)throw new Error("Could not create index buffer");this.exhaustIndexBuffer.size=n.length,e.bindBuffer(e.ELEMENT_ARRAY_BUFFER,this.exhaustIndexBuffer),e.bufferData(e.ELEMENT_ARRAY_BUFFER,n,e.STATIC_DRAW)}renderEnvMap(e,r){const t=this.gl,n=this.model,o=t.getParameter(t.VIEWPORT),a=t.getParameter(t.FRAMEBUFFER_BINDING);t.bindFramebuffer(t.FRAMEBUFFER,this.envMapFbo),t.viewport(0,0,g,g),t.useProgram(e),t.uniform3f(e.cameraSize,g/2,g/2,g/2),t.uniform3f(e.eTau,n.rocketTau[1],n.rocketTau[2],n.rocketTau[3]),t.bindBuffer(t.ARRAY_BUFFER,r),t.vertexAttribPointer(e.vertexAttrib,2,t.FLOAT,!1,0,0),t.enableVertexAttribArray(e.vertexAttrib),t.framebufferTexture2D(t.FRAMEBUFFER,t.COLOR_ATTACHMENT0,t.TEXTURE_CUBE_MAP_POSITIVE_X,this.envMapTexture,0),t.uniform3f(e.eW,-n.rocketD[1],-n.rocketD[2],-n.rocketD[3]),t.uniform3f(e.eH,-n.rocketH[1],-n.rocketH[2],-n.rocketH[3]),t.uniform3f(e.eD,-n.rocketW[1],-n.rocketW[2],-n.rocketW[3]),t.drawArrays(t.TRIANGLE_STRIP,0,4),t.framebufferTexture2D(t.FRAMEBUFFER,t.COLOR_ATTACHMENT0,t.TEXTURE_CUBE_MAP_NEGATIVE_X,this.envMapTexture,0),t.uniform3f(e.eW,n.rocketD[1],n.rocketD[2],n.rocketD[3]),t.uniform3f(e.eH,-n.rocketH[1],-n.rocketH[2],-n.rocketH[3]),t.uniform3f(e.eD,n.rocketW[1],n.rocketW[2],n.rocketW[3]),t.drawArrays(t.TRIANGLE_STRIP,0,4),t.framebufferTexture2D(t.FRAMEBUFFER,t.COLOR_ATTACHMENT0,t.TEXTURE_CUBE_MAP_POSITIVE_Y,this.envMapTexture,0),t.uniform3f(e.eW,n.rocketW[1],n.rocketW[2],n.rocketW[3]),t.uniform3f(e.eH,n.rocketD[1],n.rocketD[2],n.rocketD[3]),t.uniform3f(e.eD,-n.rocketH[1],-n.rocketH[2],-n.rocketH[3]),t.drawArrays(t.TRIANGLE_STRIP,0,4),t.framebufferTexture2D(t.FRAMEBUFFER,t.COLOR_ATTACHMENT0,t.TEXTURE_CUBE_MAP_NEGATIVE_Y,this.envMapTexture,0),t.uniform3f(e.eW,n.rocketW[1],n.rocketW[2],n.rocketW[3]),t.uniform3f(e.eH,-n.rocketD[1],-n.rocketD[2],-n.rocketD[3]),t.uniform3f(e.eD,n.rocketH[1],n.rocketH[2],n.rocketH[3]),t.drawArrays(t.TRIANGLE_STRIP,0,4),t.framebufferTexture2D(t.FRAMEBUFFER,t.COLOR_ATTACHMENT0,t.TEXTURE_CUBE_MAP_POSITIVE_Z,this.envMapTexture,0),t.uniform3f(e.eW,n.rocketW[1],n.rocketW[2],n.rocketW[3]),t.uniform3f(e.eH,-n.rocketH[1],-n.rocketH[2],-n.rocketH[3]),t.uniform3f(e.eD,-n.rocketD[1],-n.rocketD[2],-n.rocketD[3]),t.drawArrays(t.TRIANGLE_STRIP,0,4),t.framebufferTexture2D(t.FRAMEBUFFER,t.COLOR_ATTACHMENT0,t.TEXTURE_CUBE_MAP_NEGATIVE_Z,this.envMapTexture,0),t.uniform3f(e.eW,-n.rocketW[1],-n.rocketW[2],-n.rocketW[3]),t.uniform3f(e.eH,-n.rocketH[1],-n.rocketH[2],-n.rocketH[3]),t.uniform3f(e.eD,n.rocketD[1],n.rocketD[2],n.rocketD[3]),t.drawArrays(t.TRIANGLE_STRIP,0,4),t.disableVertexAttribArray(e.vertexAttrib),t.bindFramebuffer(t.FRAMEBUFFER,a),t.viewport(o[0],o[1],o[2],o[3])}drawRocket(){var n;if(!this.rocketVertexBuffer||!((n=this.rocketIndexBuffer)!=null&&n.size))return;const e=this.gl;e.clear(e.DEPTH_BUFFER_BIT),e.enable(e.DEPTH_TEST),e.enable(e.CULL_FACE),e.activeTexture(e.TEXTURE0),e.bindTexture(e.TEXTURE_2D,this.baseColorTexture),e.activeTexture(e.TEXTURE1),e.bindTexture(e.TEXTURE_2D,this.occlusionRoughnessMetallicTexture),e.activeTexture(e.TEXTURE2),e.bindTexture(e.TEXTURE_2D,this.normalMapTexture),e.activeTexture(e.TEXTURE3),e.bindTexture(e.TEXTURE_CUBE_MAP,this.envMapTexture),e.generateMipmap(e.TEXTURE_CUBE_MAP);const r=this.rocketProgram;e.useProgram(r),r.baseColorTexture&&e.uniform1i(r.baseColorTexture,0),r.occlusionRoughnessMetallicTexture&&e.uniform1i(r.occlusionRoughnessMetallicTexture,1),r.normalMapTexture&&e.uniform1i(r.normalMapTexture,2),r.envMapTexture&&e.uniform1i(r.envMapTexture,3),this.setCameraUniforms(r),e.bindBuffer(e.ARRAY_BUFFER,this.rocketVertexBuffer),e.bindBuffer(e.ELEMENT_ARRAY_BUFFER,this.rocketIndexBuffer);const t=52;r.positionAttrib!==void 0&&r.positionAttrib>=0&&(e.vertexAttribPointer(r.positionAttrib,3,e.FLOAT,!1,t,0),e.enableVertexAttribArray(r.positionAttrib)),r.normalAttrib!==void 0&&r.normalAttrib>=0&&(e.vertexAttribPointer(r.normalAttrib,3,e.FLOAT,!1,t,12),e.enableVertexAttribArray(r.normalAttrib)),r.tangentAttrib!==void 0&&r.tangentAttrib>=0&&(e.vertexAttribPointer(r.tangentAttrib,4,e.FLOAT,!1,t,24),e.enableVertexAttribArray(r.tangentAttrib)),r.uvAttrib!==void 0&&r.uvAttrib>=0&&(e.vertexAttribPointer(r.uvAttrib,2,e.FLOAT,!1,t,40),e.enableVertexAttribArray(r.uvAttrib)),r.ambientOcclusionAttrib!==void 0&&r.ambientOcclusionAttrib>=0&&(e.vertexAttribPointer(r.ambientOcclusionAttrib,1,e.FLOAT,!1,t,48),e.enableVertexAttribArray(r.ambientOcclusionAttrib)),e.drawElements(e.TRIANGLES,this.rocketIndexBuffer.size,e.UNSIGNED_INT,0),r.positionAttrib!==void 0&&r.positionAttrib>=0&&e.disableVertexAttribArray(r.positionAttrib),r.normalAttrib!==void 0&&r.normalAttrib>=0&&e.disableVertexAttribArray(r.normalAttrib),r.tangentAttrib!==void 0&&r.tangentAttrib>=0&&e.disableVertexAttribArray(r.tangentAttrib),r.uvAttrib!==void 0&&r.uvAttrib>=0&&e.disableVertexAttribArray(r.uvAttrib),r.ambientOcclusionAttrib!==void 0&&r.ambientOcclusionAttrib>=0&&e.disableVertexAttribArray(r.ambientOcclusionAttrib),e.disable(e.DEPTH_TEST),e.disable(e.CULL_FACE)}drawExhaust(e,r){var f;if(!this.rocketVertexBuffer||!((f=this.exhaustIndexBuffer)!=null&&f.size))return;const t=this.gl;t.enable(t.DEPTH_TEST),t.enable(t.BLEND),t.blendEquation(t.FUNC_ADD),t.blendFunc(t.ONE,t.ONE),t.enable(t.CULL_FACE);const n=this.exhaustProgram;t.useProgram(n);const o=.1*Math.pow(r,.75);n.intensity&&t.uniform3f(n.intensity,46/255*o,176/255*o,o),e*=100;const a=6.75+.5*Math.cos(e),s=5.75+.5*Math.cos((e+1)/Math.sqrt(2)),u=4.75+.5*Math.cos((e+2)/Math.sqrt(3)),c=D*D;n.kR&&t.uniform3f(n.kR,a/c,s/c,u/c);const d=27+2*Math.cos((e+1)/Math.sqrt(2)),_=23+2*Math.cos((e+2)/Math.sqrt(3)),h=19+2*Math.cos(e),m=C-L;n.kZ&&t.uniform3f(n.kZ,d/m,_/m,h/m),this.setCameraUniforms(n),t.bindBuffer(t.ARRAY_BUFFER,this.exhaustVertexBuffer),t.bindBuffer(t.ELEMENT_ARRAY_BUFFER,this.exhaustIndexBuffer),n.positionAttrib!==void 0&&n.positionAttrib>=0&&(t.vertexAttribPointer(n.positionAttrib,3,t.FLOAT,!1,0,0),t.enableVertexAttribArray(n.positionAttrib)),t.cullFace(t.BACK),t.drawElements(t.TRIANGLES,this.exhaustIndexBuffer.size,t.UNSIGNED_INT,0),t.cullFace(t.FRONT),t.drawElements(t.TRIANGLES,this.exhaustIndexBuffer.size,t.UNSIGNED_INT,0),n.positionAttrib!==void 0&&n.positionAttrib>=0&&t.disableVertexAttribArray(n.positionAttrib),t.disable(t.DEPTH_TEST),t.disable(t.BLEND),t.disable(t.CULL_FACE),t.cullFace(t.BACK)}setCameraUniforms(e){const r=this.model.cameraYaw.getValue()+this.model.cameraYawOffset-this.model.rocketYaw,t=this.model.rocketDistance.getValue()/2,n=.4*t,o=-n*Math.sin(this.model.rocketYaw),a=n*Math.cos(this.model.rocketYaw),s=Math.cos(r),u=Math.sin(r),c=Math.cos(this.model.cameraPitch.getValue()),d=Math.sin(this.model.cameraPitch.getValue()),_=[[s,0,-u,s*o-u*a],[-u*d,c,-s*d,-u*d*o-s*d*a],[u*c,d,s*c,-t+u*c*o+s*c*a],[0,0,0,1]],h=1/Math.tan(this.model.fovY/2),m=document.body.clientWidth/document.body.clientHeight,f=-100.1/(F-I),p=-2*F*I/(F-I),T=[[h/m,0,0,0],[0,h,0,0],[0,0,f,p],[0,0,-1,0]],R=[0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0];for(let v=0;v<4;++v)for(let x=0;x<4;++x)for(let U=0;U<4;++U)R[v+4*x]+=T[v][U]*_[U][x];e.modelViewProjMatrix&&this.gl.uniformMatrix4fv(e.modelViewProjMatrix,!1,R);const A=[0,0,0,1];for(let v=0;v<3;++v)for(let x=0;x<3;++x)A[v]-=_[x][v]*_[x][3];e.camera&&this.gl.uniform3f(e.camera,A[0],A[1],A[2])}}const Te=function(i){const e=i.createBuffer();if(!e)throw new Error("Could not create quad vertex buffer");return i.bindBuffer(i.ARRAY_BUFFER,e),i.bufferData(i.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,1,1]),i.STATIC_DRAW),e};class ve{constructor(e,r){l(this,"model");l(this,"rootElement");l(this,"devicePixelRatio");l(this,"canvas");l(this,"errorPanel");l(this,"errorPanelShown");l(this,"gl");l(this,"vertexBuffer");l(this,"textureManager");l(this,"shaderManager");l(this,"rocketManager");l(this,"bloom");l(this,"lastTauSeconds");l(this,"lastFrameTime");l(this,"numFrames",0);l(this,"drag",!1);l(this,"previousMouseX");l(this,"previousMouseY");l(this,"hidden",!1);this.model=e,this.rootElement=r,this.devicePixelRatio=this.getDevicePixelRatio();const t=r.querySelector("#camera_view"),n=r.querySelector("#cv_error_panel");if(!t)throw new Error("camera_view canvas not found");if(!n)throw new Error("cv_error_panel not found");this.canvas=t,this.canvas.style.width=`${r.clientWidth}px`,this.canvas.style.height=`${r.clientHeight}px`,this.canvas.width=r.clientWidth*this.devicePixelRatio,this.canvas.height=r.clientHeight*this.devicePixelRatio,this.errorPanel=n,this.errorPanelShown=!1;const o=this.canvas.getContext("webgl2");if(!o)throw new Error("Could not get WebGL2 context");if(this.gl=o,!this.initGl())throw new Error("Failed to initialize WebGL2 extensions");this.vertexBuffer=Te(this.gl),this.textureManager=new de(r,this.gl),this.shaderManager=new me(e,this.textureManager,this.gl),this.rocketManager=new pe(e,this.gl),this.bloom=new ce(this.gl,this.canvas.width,this.canvas.height),this.lastTauSeconds=Date.now()/1e3,this.lastFrameTime=void 0,this.numFrames=0,this.drag=!1,this.previousMouseX=void 0,this.previousMouseY=void 0,this.hidden=!1,window.addEventListener("mousedown",a=>this.onMouseDown(a)),window.addEventListener("mousemove",a=>this.onMouseMove(a)),window.addEventListener("mouseup",()=>this.onMouseUp()),window.addEventListener("resize",()=>this.onResize()),document.addEventListener("visibilitychange",()=>{this.hidden=document.hidden,this.hidden||(this.lastFrameTime=void 0)}),requestAnimationFrame(()=>this.onRender())}initGl(){return!this.gl||!this.gl.getExtension("OES_texture_float_linear")||!this.gl.getExtension("EXT_texture_filter_anisotropic")||!this.gl.getExtension("EXT_color_buffer_float")||!this.gl.getExtension("EXT_float_blend")?(this.errorPanel.innerHTML="Unfortunately your browser doesn't support WebGL 2 or the WebGL 2 extensions required for this demo.",this.errorPanel.classList.toggle("cv-hidden",!1),!1):(this.errorPanel.addEventListener("click",()=>{this.errorPanel.classList.toggle("cv-hidden",!0)}),!0)}onRender(){if(this.hidden)return;const e=this.shaderManager.getProgram();if(!e){requestAnimationFrame(()=>this.onRender());return}this.devicePixelRatio!=this.getDevicePixelRatio()&&this.onResize();const r=Date.now()/1e3,t=r-this.lastTauSeconds;this.lastTauSeconds=r;const n=Math.tan(this.model.fovY/2),o=this.canvas.height/(2*n),a=this.gl,s=this.textureManager.rayDeflectionTexture,u=this.textureManager.rayInverseRadiusTexture,c=this.textureManager.galaxyTexture,d=this.textureManager.gridTexture,_=this.textureManager.starTexture,h=this.textureManager.starTexture2,m=this.textureManager.blackbodyTexture,f=this.textureManager.dopplerTexture,p=this.textureManager.noiseTexture;if(!s||!u||!_||!h||!m||!f||!p){requestAnimationFrame(()=>this.onRender());return}a.activeTexture(a.TEXTURE0),a.bindTexture(a.TEXTURE_2D,s),a.activeTexture(a.TEXTURE1),a.bindTexture(a.TEXTURE_2D,u),a.activeTexture(a.TEXTURE2),this.model.grid.getValue()?d&&a.bindTexture(a.TEXTURE_CUBE_MAP,d):c&&a.bindTexture(a.TEXTURE_CUBE_MAP,c);const T=this.model.grid.getValue()?0:this.textureManager.getMinLoadedStarTextureLod();a.texParameteri(a.TEXTURE_CUBE_MAP,a.TEXTURE_MIN_LOD,T),a.activeTexture(a.TEXTURE3),a.bindTexture(a.TEXTURE_CUBE_MAP,_),a.activeTexture(a.TEXTURE4),a.bindTexture(a.TEXTURE_CUBE_MAP,h),a.activeTexture(a.TEXTURE5),a.bindTexture(a.TEXTURE_2D,m),a.activeTexture(a.TEXTURE6),a.bindTexture(a.TEXTURE_3D,f),a.activeTexture(a.TEXTURE7),a.bindTexture(a.TEXTURE_2D,p),a.useProgram(e),e.cameraSize&&a.uniform3f(e.cameraSize,this.canvas.width/2,this.canvas.height/2,o),e.cameraPosition&&a.uniform4f(e.cameraPosition,this.model.t,this.model.r,this.model.worldTheta,this.model.worldPhi),e.p&&a.uniform3f(e.p,this.model.p[0],this.model.p[1],this.model.p[2]),e.kS&&a.uniform4f(e.kS,this.model.kS[0],this.model.kS[1],this.model.kS[2],this.model.kS[3]),e.eTau&&a.uniform3f(e.eTau,this.model.eTau[1],this.model.eTau[2],this.model.eTau[3]),e.eW&&a.uniform3f(e.eW,this.model.eW[1],this.model.eW[2],this.model.eW[3]),e.eH&&a.uniform3f(e.eH,this.model.eH[1],this.model.eH[2],this.model.eH[3]),e.eD&&a.uniform3f(e.eD,this.model.eD[1],this.model.eD[2],this.model.eD[3]),e.rayDeflectionTexture&&a.uniform1i(e.rayDeflectionTexture,0),e.rayInverseRadiusTexture&&a.uniform1i(e.rayInverseRadiusTexture,1),e.galaxyCubeTexture&&a.uniform1i(e.galaxyCubeTexture,2),e.starCubeTexture&&a.uniform1i(e.starCubeTexture,3),e.starCubeTexture2&&a.uniform1i(e.starCubeTexture2,4),e.starsOrientation&&a.uniformMatrix3fv(e.starsOrientation,!1,this.model.starsMatrix),e.minStarsLod&&a.uniform1f(e.minStarsLod,T),e.blackBodyTexture&&a.uniform1i(e.blackBodyTexture,5),e.dopplerTexture&&a.uniform1i(e.dopplerTexture,6),e.noiseTexture&&a.uniform1i(e.noiseTexture,7),e.discParams&&a.uniform3f(e.discParams,this.model.discDensity.getValue(),this.model.discOpacity.getValue(),this.model.discTemperature.getValue()),this.bloom.begin(),a.bindBuffer(a.ARRAY_BUFFER,this.vertexBuffer),e.vertexAttrib!==void 0&&e.vertexAttrib>=0&&(a.vertexAttribPointer(e.vertexAttrib,2,a.FLOAT,!1,0,0),a.enableVertexAttribArray(e.vertexAttrib)),a.drawArrays(a.TRIANGLE_STRIP,0,4),e.vertexAttrib!==void 0&&e.vertexAttrib>=0&&a.disableVertexAttribArray(e.vertexAttrib),this.model.rocket.getValue()&&(this.rocketManager.renderEnvMap(e,this.vertexBuffer),this.rocketManager.drawRocket(),this.model.gForce>0&&this.rocketManager.drawExhaust(r,this.model.gForce)),this.bloom.end(this.model.bloom.getValue(),this.model.exposure.getValue(),this.model.highContrast.getValue()),this.model.updateOrbit(t),requestAnimationFrame(()=>this.onRender()),this.checkFrameRate()}checkFrameRate(){this.numFrames+=1;const e=Date.now();this.lastFrameTime||(this.lastFrameTime=e,this.numFrames=0),e>this.lastFrameTime+1e3&&(this.numFrames<=10&&this.model.stars.getValue()&&!this.errorPanelShown&&(this.model.stars.setValue(!1),this.errorPanel.innerHTML="Stars have been automatically disabled to improve performance. You can re-enable them from the left hand side panel.",this.errorPanel.classList.toggle("cv-hidden",!1),this.errorPanel.classList.toggle("cv-warning",!0),this.errorPanelShown=!0),this.lastFrameTime=e,this.numFrames=0)}onMouseDown(e){this.previousMouseX=e.screenX,this.previousMouseY=e.screenY;const r=e.target;this.drag=r.tagName!="INPUT"&&!e.ctrlKey}onMouseMove(e){const r=e.screenX,t=e.screenY;if(this.drag){let o=this.model.cameraYaw.getValue(),a=this.model.cameraPitch.getValue();const s=this.previousMouseX??r,u=this.previousMouseY??t;o+=(s-r)/500,a-=(u-t)/500,this.model.cameraYaw.setValue(o-2*Math.PI*Math.floor(o/(2*Math.PI))),this.model.cameraPitch.setValue(a)}this.previousMouseX=r,this.previousMouseY=t}onMouseUp(){this.drag=!1}onResize(){const e=this.rootElement;this.devicePixelRatio=this.getDevicePixelRatio(),this.canvas.style.width=`${e.clientWidth}px`,this.canvas.style.height=`${e.clientHeight}px`,this.canvas.width=e.clientWidth*this.devicePixelRatio,this.canvas.height=e.clientHeight*this.devicePixelRatio,this.bloom.resize(this.canvas.width,this.canvas.height)}getDevicePixelRatio(){return this.model.highDefinition.getValue()?window.devicePixelRatio:1}}function y(i,e,r){let t=document.getElementById(i);t||(t=document.createElement("script"),t.id=i,t.setAttribute("type",e),document.body.appendChild(t)),t.textContent=r}y("exhaust_vertex_shader","x-shader/x-vertex",$);y("exhaust_fragment_shader","x-shader/x-fragment",Q);y("rocket_vertex_shader","x-shader/x-vertex",K);y("rocket_fragment_shader","x-shader/x-fragment",J);y("vertex_shader","x-shader/x-vertex",ee);y("fragment_shader","x-shader/x-fragment",re);y("black_hole_shader","x-shader/x-fragment",te);window.addEventListener("DOMContentLoaded",()=>{const i=new W;new j(i);const e=new URLSearchParams(window.location.search),r=e.has("hide_menu")&&e.get("hide_menu")!=="false"&&e.get("hide_menu")!=="0",t=e.has("hide_orbit")&&e.get("hide_orbit")!=="false"&&e.get("hide_orbit")!=="0",n=document.body.querySelector("#settings_panel");n&&new Y(n,i,r);const o=document.body.querySelector("#orbit_panel");o&&new Z(o,i,t),window.addEventListener("error",a=>{const s=document.querySelector("#cv_error_panel");s&&(s.innerHTML="JS Error: "+a.message,s.classList.toggle("cv-hidden",!1))}),window.addEventListener("unhandledrejection",a=>{const s=document.querySelector("#cv_error_panel");s&&(s.innerHTML="Promise Error: "+a.reason,s.classList.toggle("cv-hidden",!1))}),new ve(i,document.body)});
