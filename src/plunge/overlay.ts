import { CAPTIONS, Caption, Moment } from './timeline';
import { L, TIME_UNIT, Trajectory, radialSpeed } from './trajectory';

const FONT = 'Outfit, "Segoe UI", sans-serif';
const FADE = 0.55;
/** Where the hole sits in the orbit map, in a 1920 x 1080 frame. */
const MAP = { x: 1725, y: 933, left: 1467, top: 812, width: 453, height: 241 };
/** Zoom of the orbit map: [film time, pixels per horizon radius]. */
const MAP_SCALE: [number, number][] = [
  [103, 5.25], [103.5, 5.75], [104, 6.25], [104.5, 7.5], [105, 9.5], [105.5, 12.75],
  [106, 18], [106.5, 27.5], [107, 42.25], [107.5, 52.5], [108, 52.75],
];

const clamp01 = (x: number) => Math.max(0, Math.min(x, 1));

/** Formats like the film's counters, with the seconds padded by a space. */
export function formatClock(seconds: number | null): string {
  if (seconds === null || seconds >= 359999) return '99:99:99.9999';
  const s = Math.max(seconds, 0);
  const pad = (x: number) => Math.floor(x).toString().padStart(2, '0');
  const rest = Math.min(Math.floor((s % 60) * 1e4) / 1e4, 59.9999);
  return `${pad(s / 3600)}:${pad(s / 60 % 60)}:${rest.toFixed(4).padStart(7, ' ')}`;
}

/** Draws captions, clocks and the orbit map over the picture. */
export class Overlay {
  private readonly context: CanvasRenderingContext2D;
  private readonly path: { tau: number; x: number; y: number }[] = [];

  constructor(readonly canvas: HTMLCanvasElement, trajectory: Trajectory) {
    this.context = canvas.getContext('2d')!;
    // Dots at equal intervals of the angle swept or distance fallen.
    let tau = trajectory.at(-1e9).tau;
    const end = trajectory.at(1e9).tau;
    while (tau < end - 1e-3) {
      const s = trajectory.at(tau);
      this.path.push({ tau, x: s.r * Math.cos(s.phi), y: s.r * Math.sin(s.phi) });
      const speed = Math.hypot(radialSpeed(1 / s.r), L / s.r);
      tau += TIME_UNIT * Math.min(0.0375 * Math.max(s.r / 2, 0.2), s.r * 0.25) / speed;
    }
  }

  resize(width: number, height: number): void {
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
  }

  draw(time: number, now: Moment, captions: boolean): void {
    const c = this.context;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, this.canvas.width, this.canvas.height);
    c.scale(this.canvas.width / 1920, this.canvas.height / 1080);
    if (!captions) return;
    if (now.annotated && now.view) {
      const alpha = clamp01((time - 94.2) / 0.7) * now.brightness;
      if (alpha > 0) {
        this.drawClocks(now, alpha);
        this.drawMap(time, now, alpha);
      }
    }
    for (const caption of CAPTIONS) {
      if (time > caption.start && time < caption.end) this.drawCaption(caption, time);
    }
  }

  private drawCaption(caption: Caption, time: number): void {
    const c = this.context;
    const { start, end, card } = caption;
    c.save();
    c.globalAlpha = Math.min(clamp01((time - start) / FADE), clamp01((end - time) / FADE));
    c.fillStyle = '#fff';
    c.textBaseline = 'middle';
    c.textAlign = 'left';
    if (!card) {
      c.shadowColor = 'rgba(0, 0, 0, 0.9)';
      c.shadowBlur = 6;
      c.shadowOffsetX = c.shadowOffsetY = 2 * this.canvas.width / 1920;
    }
    c.translate(caption.x, caption.y);
    if (card) {
      c.letterSpacing = '1.6px';
      const grow = 1 + 0.045 * (time - start) / (end - start);
      c.scale(grow, grow);
    }
    caption.lines.forEach((line, i) => {
      const parts = line.split('*').map((text, k) => ({
        text,
        font: k % 2 ? `700 ${caption.size * 1.2}px ${FONT}`
            : `${card ? 400 : 500} ${caption.size}px ${FONT}`,
      }));
      let width = 0;
      for (const p of parts) {
        c.font = p.font;
        width += c.measureText(p.text).width;
      }
      let x = -width / 2;
      for (const p of parts) {
        c.font = p.font;
        c.fillText(p.text, x, i * caption.leading);
        x += c.measureText(p.text).width;
      }
    });
    c.restore();
  }

  private drawClocks(now: Moment, alpha: number): void {
    const c = this.context;
    const camera = now.view!.camera;
    c.save();
    c.globalAlpha = alpha;
    c.textBaseline = 'middle';
    c.textAlign = 'left';
    [['Camera time', camera.tau], ['External time', camera.external]].forEach(([name, t], i) => {
      const y = 982 + 42 * i;
      c.font = `300 26px ${FONT}`;
      c.fillStyle = '#e8e8e8';
      c.fillText(name as string, 68, y);
      c.fillStyle = '#a4a4a4';
      let x = i ? 234 : 230;
      // Fixed-width digits, so that the counters do not shiver.
      for (const digit of formatClock(t as number | null)) {
        const w = digit === ':' || digit === '.' ? 7 : 14.6;
        c.fillText(digit, x + (w - c.measureText(digit).width) / 2, y + 1);
        x += w;
      }
    });
    c.restore();
  }

  private drawMap(time: number, now: Moment, alpha: number): void {
    const c = this.context;
    const camera = now.view!.camera;
    const scale = mapScale(time);
    c.save();
    c.globalAlpha = alpha;
    c.save();
    c.beginPath();
    c.rect(MAP.left, MAP.top, MAP.width, MAP.height);
    c.clip();
    c.translate(MAP.x, MAP.y);

    c.fillStyle = '#ff8c1a';
    c.shadowColor = '#ff6a00';
    c.shadowBlur = 5;
    for (const side of [-1, 1]) {
      const inner = side * 3 * scale;
      c.fillRect(inner, -1.6, side * 9.5 * scale, 3.2);
    }
    c.shadowBlur = 0;

    c.strokeStyle = '#fff4c2';
    c.lineWidth = scale > 20 ? 2.4 : 1.2;
    c.beginPath();
    c.arc(0, 0, 2 * scale, 0, 2 * Math.PI);
    c.stroke();
    c.strokeStyle = '#fff';
    c.lineWidth = 0.9;
    c.beginPath();
    c.arc(0, 0, scale, 0, 2 * Math.PI);
    c.stroke();

    c.fillStyle = 'rgba(255, 255, 255, 0.75)';
    for (const p of this.path) {
      if (p.tau > camera.tau) break;
      const x = p.x * scale;
      const y = -p.y * scale;
      if (x > -260 && x < 200 && Math.abs(y) < 125) c.fillRect(x - 0.55, y - 0.55, 1.1, 1.1);
    }

    c.restore();
    c.translate(MAP.x, MAP.y);

    const rings = Math.min(clamp01((time - 107.7) / 0.6), clamp01((115.4 - time) / 0.6));
    if (rings > 0) {
      c.globalAlpha = alpha * rings;
      c.fillStyle = '#fff0b8';
      this.arcText('Photon ring', 2 * scale + 14, false);
      c.globalAlpha = alpha * rings * clamp01((time - 108.6) / 0.6);
      c.fillStyle = '#fff';
      this.arcText('Event horizon', scale + 21, true);
      c.globalAlpha = alpha;
    }

    // The camera, pointing along its motion through (r, φ).
    const speed = -radialSpeed(1 / camera.r);
    const turn = L / camera.r;
    const cos = Math.cos(camera.phi);
    const sin = Math.sin(camera.phi);
    c.translate(camera.r * cos * scale, -camera.r * sin * scale);
    c.rotate(-Math.atan2(speed * sin + turn * cos, speed * cos - turn * sin));
    c.fillStyle = '#fff';
    c.fillRect(-15, -5, 24, 10);
    c.beginPath();
    c.moveTo(9, -1.5);
    c.lineTo(15, -5);
    c.lineTo(15, 5);
    c.lineTo(9, 1.5);
    c.fill();
    c.restore();
  }

  private arcText(text: string, radius: number, below: boolean): void {
    const c = this.context;
    c.save();
    c.font = `300 27px ${FONT}`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    const widths = [...text].map((x) => c.measureText(x).width);
    let angle = -widths.reduce((a, b) => a + b, 0) / 2 / radius;
    [...text].forEach((char, i) => {
      angle += widths[i] / 2 / radius;
      c.save();
      c.rotate(below ? -angle : angle);
      c.fillText(char, 0, below ? radius : -radius);
      c.restore();
      angle += widths[i] / 2 / radius;
    });
    c.restore();
  }
}

function mapScale(time: number): number {
  const s = MAP_SCALE;
  if (time <= s[0][0]) return s[0][1];
  for (let i = 1; i < s.length; ++i) {
    if (time < s[i][0]) {
      const f = (time - s[i - 1][0]) / (s[i][0] - s[i - 1][0]);
      return s[i - 1][1] * Math.pow(s[i][1] / s[i - 1][1], f);
    }
  }
  return s[s.length - 1][1];
}
