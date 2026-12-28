import { Inset, Projection, View } from './renderer';
import { L, TIME_UNIT, Trajectory, cameraClock, upperShadowEdge } from './trajectory';

/**
 * The edit of the film: which shot is on screen at each moment, and its captions.
 *
 * All shots show the same fall. Frame numbers are those of NASA's 29.97 fps film, and
 * `offset` converts them to master frames, the time base of the pacing table.
 */
export const FPS = 30000 / 1001;
export const DURATION = 259.5;

export interface Chapter {
  start: number;
  title: string;
}

export const CHAPTERS: Chapter[] = [
  { start: 0, title: 'The plunge' },
  { start: 66.6, title: 'What is happening?' },
  { start: 87.2, title: 'The entire sky' },
  { start: 144.8, title: 'Photon rings up close' },
  { start: 196, title: 'The plunge, wide view' },
];

interface Shot {
  first: number;
  last: number;
  fadeIn: [number, number];
  fadeOut: [number, number];
  offset: number;
  projection: number;
  /** For equirectangular crops: how much the full 360° picture is enlarged. */
  zoom: number;
  /** Camera tilt in degrees, every TILT_STEP frames from master frame TILT_FIRST_FRAME. */
  tilt?: number[];
}

/**
 * After the horizon the film tilts its cropped views upwards, so that the shrinking sky
 * stays in the picture. Measured from the height of the shadow's edge.
 */
const TILT_FIRST_FRAME = 3900;
const TILT_STEP = 25;

const SHOTS: Shot[] = [
  { first: 250, last: 1974, fadeIn: [252, 336], fadeOut: [1952, 1972], offset: 2363,
    projection: Projection.EQUIRECTANGULAR, zoom: 1.92,
    tilt: [0, 0.66, 1.99, 3.82, 5.9, 8.66, 11.67, 14.71, 17.86, 20.98, 24.07, 26.77, 28.79, 30.59, 32] },
  { first: 2612, last: 4334, fadeIn: [2612, 2650], fadeOut: [4314, 4334], offset: 0,
    projection: Projection.OVAL, zoom: 1 },
  { first: 4430, last: 5845, fadeIn: [4430, 4458], fadeOut: [5806, 5842], offset: -1585,
    projection: Projection.EQUIRECTANGULAR, zoom: 1.2 },
  { first: 5882, last: 7608, fadeIn: [5882, 5960], fadeOut: [7576, 7606], offset: -3264,
    projection: Projection.EQUIRECTANGULAR, zoom: 1.6,
    tilt: [0, 0.57, 1.65, 2.98, 4.55, 6.7, 9.02, 11.46, 13.95, 16.36, 18.75, 20.83, 22.38, 23.67, 24.8] },
];

/** The close-up window: opens over the third shot, then fills the frame. */
const CLOSE_UP_GROWS = [4692.5, 4725];
const CLOSE_UP_HALF_HEIGHT = Math.atan(Math.tan(5 * Math.PI / 180) * 9 / 16);

export interface Caption {
  start: number;
  end: number;
  /** Lines of text. *Asterisks* mark emphasis. */
  lines: string[];
  /** Centre of the first line, in a 1920 x 1080 frame. */
  x: number;
  y: number;
  size: number;
  leading: number;
  /** Title cards drift slowly larger. */
  card?: boolean;
}

const card = (start: number, end: number, y: number, ...lines: string[]): Caption =>
    ({ start, end, lines, x: 960, y, size: 53, leading: 76, card: true });
const label = (
    start: number, end: number, x: number, y: number, ...lines: string[]): Caption =>
    ({ start, end, lines, x, y, size: 31.5, leading: 42 });

export const CAPTIONS: Caption[] = [
  card(1.0, 7.6, 500, 'Have you ever *wondered* what it would', 'look like to fly into a *black hole*?'),
  card(67.0, 70.9, 500, 'So, *what* is happening here?'),
  card(71.3, 78.0, 500, 'This is a *simulation* of a flight into',
      'a *supermassive* black hole surrounded', 'by a hot, glowing *disk* of gas.'),
  card(78.7, 86.3, 500, 'The thin inner circle is called the *photon ring*.',
      'It’s an image produced by *light* that has orbited',
      'the *black hole* one or more times before escaping.'),

  { ...label(87.9, 92.3, 960, 116, 'This oval, centered on the camera’s direction',
      'of travel, shows the entire simulated sky.'), size: 40, leading: 56 },
  label(94.4, 102.0, 316, 888, 'For the camera, time slows compared', 'to that of a faraway observer.'),
  label(94.4, 102.0, 1658, 820, 'Camera position and orientation', 'relative to the black hole'),
  label(102.5, 108.0, 960, 120, 'The camera is aiming at the photon ring’s',
      'far side. It’s now moving so fast that', 'the simulation slows for a better view.'),
  label(110.8, 116.0, 960, 896, 'The camera’s speed causes light sources', 'directly ahead to brighten greatly.'),
  label(117.0, 123.0, 960, 896, 'The camera begins its 10-minute plunge', 'to the event horizon.'),
  label(126.7, 131.6, 960, 896, 'The camera hits the event horizon ...'),
  { ...label(129.75, 131.6, 960, 938, 'NOW.'), size: 44 },
  label(132.0, 137.6, 960, 896, 'Light from the outside universe', 'still shines in, but can never leave.'),
  label(139.0, 144.2, 960, 896, 'The camera is destroyed.', 'Microseconds later, it reaches the singularity.'),

  { ...label(145.7, 150.7, 960, 279, 'A closer view shows just how layered',
      'and intricate the photon ring is.'), size: 40, leading: 52 },
  label(164.9, 170.0, 960, 898, 'Each band is a distorted image of the gas disk', 'layered between the background sky.'),
  label(170.9, 176.1, 960, 898, 'Successive bands are thinner, produced by',
      'photons that have taken an additional trip around', 'the black hole before reaching the camera.'),
  label(186.9, 194.3, 960, 898, 'Due to the camera’s speed, the entire sky appears to shift',
      'progressively forward. The sky is shrinking before our eyes.'),

  label(205.8, 210.6, 960, 120, 'On a typical laptop, computing NASA’s original', 'would have taken more than a decade.'),
  label(210.9, 216.6, 960, 120, 'The Discover supercomputer at', 'NASA’s Goddard Space Flight Center',
      'performed the feat in 5 days ...'),
  label(217.4, 221.8, 960, 896, '... using only 0.3% of its processing power.'),

  { ...card(254.6, 259.3, 440, 'Recreated in real time from the *geodesic equations*',
      'after “Plunge Into a Black Hole”',
      'NASA’s Goddard Space Flight Center / J. Schnittman and B. Powell'), size: 40 },
];

/**
 * How fast the visible gas appears to run compared with the camera's own clock: the mean of
 * 1 / (energy - Ω × angular momentum) over the disk, weighted by brightness. It stays
 * between 1.24 and 1.72 from r = 43 down to the horizon.
 */
const GAS_CLOCK = 1.35;
/** Angular speed of the gas in the bright part of the disk, at r = 5. */
const GAS_OMEGA = 1 / Math.sqrt(2 * 5 ** 3);

/**
 * Speed at which paused gas looks as fast as it does during playback, in r_s/c per second
 * of film. Early on that is the orbital motion of the gas itself. Later the film slows
 * down and most of the flow on screen comes from the camera whirling around the hole, so
 * the camera's angular speed is added. That part is for the eye, not physics.
 */
function apparentGasRate(master: number, r: number): number {
  const secondsPerFrame = cameraClock(master + 0.5) - cameraClock(master - 0.5);
  const cameraOmega = L / (r * r);
  return (GAS_CLOCK + cameraOmega / GAS_OMEGA) * secondsPerFrame * FPS / TIME_UNIT;
}

export interface Moment {
  /** Speed of the gas while paused, in r_s/c per second. */
  gasRate: number;
  view: View | null;
  inset: Inset | null;
  brightness: number;
  /** Whether the annotated all-sky shot, with its clocks and orbit map, is showing. */
  annotated: boolean;
}

const ramp = (x: number, [a, b]: number[]) => Math.max(0, Math.min((x - a) / (b - a), 1));
const smooth = (x: number) => x * x * (3 - 2 * x);

function tilt(shot: Shot, master: number): number {
  if (!shot.tilt) return 0;
  const x = Math.max(0, Math.min((master - TILT_FIRST_FRAME) / TILT_STEP, shot.tilt.length - 1.001));
  const i = Math.floor(x);
  return (shot.tilt[i] + (shot.tilt[i + 1] - shot.tilt[i]) * (x - i)) * Math.PI / 180;
}

export function moment(seconds: number, trajectory: Trajectory): Moment {
  const frame = seconds * FPS;
  const shot = SHOTS.find((s) => frame >= s.first && frame < s.last);
  if (!shot) return { view: null, inset: null, brightness: 0, annotated: false, gasRate: 0 };
  const master = frame + shot.offset;
  const camera = trajectory.at(cameraClock(master));
  const view: View = {
    projection: shot.projection,
    halfHeight: Math.PI / shot.zoom * 9 / 16,
    pitch: tilt(shot, frame + shot.offset),
    look: [0, 0],
    camera,
  };
  let inset: Inset | null = null;
  if (shot === SHOTS[2] && frame > CLOSE_UP_GROWS[0]) {
    const edge = upperShadowEdge(camera.r);
    const scale = ramp(frame, CLOSE_UP_GROWS);
    inset = {
      view: {
        projection: Projection.NARROW,
        halfHeight: CLOSE_UP_HALF_HEIGHT,
        pitch: edge,
        look: [0, 0],
        camera,
      },
      scale,
      // It opens out of the top of the photon ring.
      y: edge / view.halfHeight * (1 - scale),
    };
  }
  return {
    view, inset,
    brightness: smooth(ramp(frame, shot.fadeIn)) * (1 - smooth(ramp(frame, shot.fadeOut))),
    annotated: shot === SHOTS[1],
    gasRate: apparentGasRate(master, camera.r),
  };
}
