import { LN_SECONDS_REMAINING, PACING_FIRST_FRAME, PACING_STEP } from './pacing';

/**
 * The camera's free fall, solved from the Schwarzschild geodesic equations.
 *
 * Units: G = c = 1 and horizon radius r_s = 1, as in the rest of this project.
 * u = 1/r.
 *
 *   (dr/dτ)² = E² - (1 - u)(1 + L²u²)      dφ/dτ = L u²      dt/dτ = E / (1 - u)
 *
 * E = 1 is a fall from rest at infinity. L just under 2 lets the camera whirl around
 * the unstable circular orbit at r = 2 before it goes over the edge.
 *
 * Schwarzschild time t diverges at the horizon, so the camera is propagated in
 * ingoing Eddington-Finkelstein time v = t + r + ln|r - 1|, which stays regular:
 *
 *   dv/dτ = (E + ṙ) / (1 - u) = (1 + L²u²) / (E - ṙ)
 *
 * L and TIME_UNIT were fitted to NASA's on-screen camera and external clocks.
 */
export const E = 1;
export const L = 1.9983968;
/** r_s / c in seconds. Corresponds to 4.33 million solar masses. */
export const TIME_UNIT = 42.6412;
/** Camera-clock reading at the singularity, in seconds. */
export const TAU_END = 11729.2641;
/** Offset of the external clock, in seconds. */
const EXTERNAL_OFFSET = -3455.636;
/** Orbital phase at r = R_START, so that the disk plane is at φ = 0. */
const PHI_START = 2.42 * Math.PI / 180;
const R_START = 60;
const R_FINAL = 1e-5;
const STEPS = 60000;

export interface CameraState {
  /** Camera proper time, seconds. */
  tau: number;
  r: number;
  phi: number;
  /** Ingoing Eddington-Finkelstein time, units of r_s/c. */
  v: number;
  /** Time of a distant observer in seconds, or null once inside the horizon. */
  external: number | null;
}

export class Trajectory {
  private readonly tau = new Float64Array(STEPS);
  private readonly r = new Float64Array(STEPS);
  private readonly phi = new Float64Array(STEPS);
  private readonly v = new Float64Array(STEPS);

  constructor() {
    const x0 = Math.log(R_START);
    const dx = (Math.log(R_FINAL) - x0) / STEPS;
    let tau = 0;
    let phi = PHI_START;
    let v = R_START + Math.log(R_START - 1);
    let previous = R_START;
    for (let i = 0; i < STEPS; ++i) {
      const next = Math.exp(x0 + (i + 1) * dx);
      const u = 1 / Math.exp(x0 + (i + 0.5) * dx);
      const speed = radialSpeed(u);
      const dTau = (previous - next) / speed;
      tau += dTau;
      phi += L * u * u * dTau;
      v += (1 + L * L * u * u) / (E + speed) * dTau;
      this.tau[i] = tau;
      this.r[i] = next;
      this.phi[i] = phi;
      this.v[i] = v;
      previous = next;
    }
    for (let i = 0; i < STEPS; ++i) {
      this.tau[i] = TAU_END - (tau - this.tau[i]) * TIME_UNIT;
    }
  }

  /** State of the camera when its own clock reads `tau` seconds. */
  at(tau: number): CameraState {
    let lo = 0;
    let hi = STEPS - 1;
    tau = Math.max(this.tau[0], Math.min(tau, this.tau[hi]));
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (this.tau[mid] <= tau) lo = mid; else hi = mid;
    }
    // The last steps before the singularity are too short to tell apart on this clock.
    const step = this.tau[hi] - this.tau[lo];
    const f = step > 0 ? (tau - this.tau[lo]) / step : 1;
    const mix = (a: Float64Array) => a[lo] + (a[hi] - a[lo]) * f;
    const r = mix(this.r);
    const v = mix(this.v);
    const t = r > 1 ? v - r - Math.log(r - 1) : 0;
    return {
      tau, r, v,
      phi: mix(this.phi),
      external: r > 1 ? t * TIME_UNIT + EXTERNAL_OFFSET : null,
    };
  }
}

/** |dr/dτ| of the camera at inverse radius u. */
export function radialSpeed(u: number): number {
  return Math.sqrt(Math.max(E * E - (1 - u) * (1 + L * L * u * u), 1e-14));
}

/** Camera clock at a (fractional) master film frame. */
export function cameraClock(frame: number): number {
  const q = LN_SECONDS_REMAINING;
  const x = Math.max(0, Math.min((frame - PACING_FIRST_FRAME) / PACING_STEP, q.length - 1));
  const i = Math.min(Math.floor(x), q.length - 2);
  const f = x - i;
  // Monotone cubic interpolation: smooth, and it cannot overshoot at the slow-down.
  const d = (k: number) => q[k + 1] - q[k];
  const slope = (k: number) => {
    if (k <= 0) return d(0);
    if (k >= q.length - 1) return d(q.length - 2);
    const a = d(k - 1);
    const b = d(k);
    return a * b <= 0 ? 0 : 2 * a * b / (a + b);
  };
  const m0 = slope(i);
  const m1 = slope(i + 1);
  const f2 = f * f;
  const f3 = f2 * f;
  const y = (2 * f3 - 3 * f2 + 1) * q[i] + (f3 - 2 * f2 + f) * m0 +
      (3 * f2 - 2 * f3) * q[i + 1] + (f3 - f2) * m1;
  return TAU_END - Math.exp(y);
}

/**
 * Coefficients that turn a view direction into a photon, for a camera in free fall.
 *
 * The camera's rest frame has three axes: forward (its direction of travel relative to
 * static observers), up (in the orbital plane, away from the hole) and right (normal to
 * the orbital plane). A photon of unit energy arriving from direction n has 4-momentum
 * k = U - n. Its conserved energy, radial momentum and angular momentum are then
 * linear in n = (forward, up, right):
 *
 *   energy     = energy[0]     + n_f energy[1]     + n_u energy[2]
 *   radial     = radial[0]     - n_f radial[1]     - n_u radial[2]
 *   tangential = tangential[0] - n_f tangential[1] - n_u tangential[2]
 *
 * All of it is built from regular Eddington-Finkelstein components, so nothing special
 * happens at the horizon.
 */
export interface CameraFrame {
  energy: [number, number, number];
  radial: [number, number, number];
  tangential: [number, number, number];
}

type Vec = [v: number, r: number, phi: number];

export function cameraFrame(r: number): CameraFrame {
  const u = 1 / r;
  const g = (a: Vec, b: Vec) =>
      -(1 - u) * a[0] * b[0] + a[0] * b[1] + a[1] * b[0] + r * r * a[2] * b[2];
  const speed = radialSpeed(u);
  const U: Vec = [(1 + L * L * u * u) / (E + speed), -speed, L * u * u];
  const xi: Vec = [1, 0, 0];

  // Direction of travel: the part of the static Killing vector seen by the camera, reversed.
  const n = Math.sqrt(E * E - (1 - u));
  const forward = U.map((x, i) => (E * x - xi[i]) / n) as Vec;

  // Gram-Schmidt on the ingoing radial null direction.
  const seed: Vec = [0, 1, 0];
  const a = g(seed, U);
  const b = g(seed, forward);
  const up = seed.map((x, i) => x + a * U[i] - b * forward[i]) as Vec;
  const norm = Math.sqrt(g(up, up));
  for (let i = 0; i < 3; ++i) up[i] /= norm;

  return {
    energy: [E, g(xi, forward), g(xi, up)],
    radial: [U[1], forward[1], up[1]],
    tangential: [r * r * U[2], r * r * forward[2], r * r * up[2]],
  };
}

/** Angle above the direction of travel, in radians, of the upper edge of the shadow. */
export function upperShadowEdge(r: number): number {
  const f = cameraFrame(r);
  const dark = (angle: number) => {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const energy = f.energy[0] + c * f.energy[1] + s * f.energy[2];
    if (energy <= 0) return true;
    const radial = f.radial[0] - c * f.radial[1] - s * f.radial[2];
    const tangential = f.tangential[0] - c * f.tangential[1] - s * f.tangential[2];
    const wide = tangential * tangential > 6.75 * energy * energy;
    // Outside the photon sphere the shadow is the inward rays with b < b_crit; inside
    // it, everything except the outward rays with b < b_crit.
    return r > 1.5 ? radial > 0 && !wide : radial > 0 || wide;
  };
  let lit = Math.PI / 2;
  while (dark(lit) && lit < Math.PI) lit += 0.01;
  let edge = lit;
  while (!dark(edge) && edge > -Math.PI) edge -= 0.005;
  let hi = edge + 0.005;
  for (let i = 0; i < 40; ++i) {
    const mid = (edge + hi) / 2;
    if (dark(mid)) edge = mid; else hi = mid;
  }
  return edge;
}
