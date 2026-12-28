import './style.css';
import { Overlay } from './overlay';
import { Renderer, look } from './renderer';
import { CHAPTERS, DURATION, FPS, Moment, moment } from './timeline';
import { CameraState, E, L, TAU_END, TIME_UNIT, Trajectory, cameraFrame } from './trajectory';

const SPEED_OF_LIGHT = 299792.458;
/** Samples per pixel at which a paused picture is considered finished. */
const STILL_SAMPLES = 64;
const POSTER_TIME = 52;
/** Speed of the gas behind the title, in r_s/c per second. */
const POSTER_GAS_RATE = 4;
/** Pointer travel, in pixels, that turns a click into a drag. */
const DRAG_THRESHOLD = 4;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

function showError(text: string): void {
  $('message').textContent = text;
  $('message').hidden = false;
  $('loading').hidden = true;
}

class Player {
  private readonly trajectory = new Trajectory();
  private readonly renderer = new Renderer($<HTMLCanvasElement>('picture'));
  private readonly overlay = new Overlay($<HTMLCanvasElement>('overlay'), this.trajectory);
  private time = 0;
  private playing = false;
  /** Before the first play, a still from the film shows behind the title. */
  private intro = true;
  private captions = true;
  /** Whether the gas keeps orbiting while the fall is paused. */
  private swirl = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  /** The view swinging back to straight ahead: where it started, and progress 0..1. */
  private homing: { wide: number[]; close: number[]; duration: number; progress: number } | null =
      null;
  /** Free look, kept apart for the wide shots and for the narrow close-up. */
  private readonly look: { wide: [number, number]; close: [number, number] } =
      { wide: [0, 0], close: [0, 0] };
  private dirty = true;
  private lastTick = 0;
  /** Samples per pixel and resolution while playing, adapted to the GPU. */
  private samples = 2;
  private scale = 1;
  private pace = 1000 / 60;
  private lastChange = 0;
  private idleTimer = 0;

  constructor() {
    const start = parseFloat(new URLSearchParams(location.search).get('t') ?? '');
    if (start >= 0) {
      this.time = Math.min(start, DURATION);
      this.intro = false;
    }
    this.bindControls();
    const observer = new ResizeObserver(() => { this.dirty = true; });
    observer.observe($('stage'));
  }

  async load(): Promise<void> {
    const small = this.renderer.maxTextureSize < 8192 || matchMedia('(max-width: 720px)').matches;
    const [image] = await Promise.all([
      fetch(`${import.meta.env.BASE_URL}plunge/sky_${small ? 4 : 8}k.webp`).then(async (r) => {
        if (!r.ok) throw new Error(`The sky map could not be loaded (HTTP ${r.status}).`);
        return createImageBitmap(await r.blob(), { colorSpaceConversion: 'none' });
      }),
      this.loadFont(),
    ]);
    this.renderer.setSky(image);
    image.close();
    $('loading').hidden = true;
    $('intro').hidden = !this.intro;
    this.dirty = true;
    requestAnimationFrame((t) => this.tick(t));
  }

  private async loadFont(): Promise<void> {
    try {
      const url = `${import.meta.env.BASE_URL}plunge/outfit.woff2`;
      const font = new FontFace('Outfit', `url(${url})`, { weight: '100 900' });
      document.fonts.add(await font.load());
    } catch {
      // The fallback font is fine.
    }
  }

  private leaveIntro(): void {
    this.intro = false;
    $('intro').hidden = true;
  }

  setPlaying(playing: boolean): void {
    this.leaveIntro();
    if (playing && this.time >= DURATION - 0.05) this.time = 0;
    this.playing = playing;
    this.dirty = true;
    this.lastChange = performance.now();
    $('play').textContent = playing ? 'Pause' : 'Play';
    $('play').setAttribute('aria-label', playing ? 'Pause' : 'Play');
    this.wake();
  }

  seek(time: number): void {
    this.leaveIntro();
    this.renderer.diskDrift = 0;
    this.time = Math.max(0, Math.min(time, DURATION));
    this.dirty = true;
  }

  /** The moment on screen, seen in the direction the viewer has chosen. */
  private moment(time: number): Moment {
    const now = moment(time, this.trajectory);
    if (now.view) now.view.look = this.look.wide;
    if (now.inset) now.inset.view.look = this.look.close;
    return now;
  }

  /** Turns the view by a fraction of the picture's width and height. */
  private turn(x: number, y: number): void {
    const { view, inset } = this.moment(this.time);
    if (!view) return;
    this.homing = null; // The viewer takes over.
    const close = inset !== null && inset.scale > 0.5;
    const look = close ? this.look.close : this.look.wide;
    const height = 2 * (close ? inset.view.halfHeight : view.halfHeight);
    // The close-up is a square window; the other views have equal scales both ways.
    const yaw = look[0] + x * height * (close ? 1 : 16 / 9);
    look[0] = Math.atan2(Math.sin(yaw), Math.cos(yaw));
    look[1] = Math.max(-Math.PI / 2, Math.min(look[1] + y * height, Math.PI / 2));
    this.lookChanged();
  }

  /** Swings the view back to straight ahead, taking longer for larger turns. */
  private lookAhead(): void {
    if (this.homing) return;
    const { wide, close } = this.look;
    const angle = Math.max(Math.hypot(...wide), Math.hypot(...close));
    if (angle === 0) return;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const duration = still ? 0 : Math.min(500 + 350 * angle, 1400);
    this.homing = { wide: [...wide], close: [...close], duration, progress: 0 };
    this.lookChanged();
  }

  private swingBack(elapsed: number): void {
    const h = this.homing;
    if (!h) return;
    h.progress = h.duration > 0 ? Math.min(h.progress + elapsed / h.duration, 1) : 1;
    const x = h.progress;
    const left = 1 - x * x * x * (x * (6 * x - 15) + 10); // Starts and stops gently.
    for (const k of ['wide', 'close'] as const) {
      // At the end this is exactly zero, so the view is straight ahead again.
      for (const i of [0, 1]) this.look[k][i] = x < 1 ? h[k][i] * left : 0;
    }
    if (x === 1) this.homing = null;
    this.lookChanged();
  }

  private lookChanged(): void {
    $('recenter').hidden = this.homing !== null || [...this.look.wide, ...this.look.close].every((x) => x === 0);
    this.dirty = true;
  }

  private bindLook(click: () => void): void {
    const stage = $('stage');
    let last: PointerEvent | null = null;
    let travel = 0;
    stage.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || last) return;
      last = e;
      travel = 0;
      stage.setPointerCapture(e.pointerId);
    });
    stage.addEventListener('pointermove', (e) => {
      if (!last || e.pointerId !== last.pointerId) return;
      const dx = e.clientX - last.clientX;
      const dy = e.clientY - last.clientY;
      if (travel < DRAG_THRESHOLD) {
        travel = Math.hypot(dx, dy);
        if (travel < DRAG_THRESHOLD) return;
        stage.classList.add('dragging');
      }
      // The scene follows the pointer, so the view turns the other way.
      const box = stage.getBoundingClientRect();
      this.turn(-dx / box.width, dy / box.height);
      last = e;
    });
    for (const type of ['pointerup', 'pointercancel'] as const) {
      stage.addEventListener(type, (e) => {
        if (!last || e.pointerId !== last.pointerId) return;
        last = null;
        stage.classList.remove('dragging');
        if (type === 'pointerup' && travel < DRAG_THRESHOLD) click();
      });
    }
  }

  private tick(now: number): void {
    const elapsed = now - this.lastTick;
    this.lastTick = now;
    if (this.playing) {
      // A hidden tab or a stall must not skip part of the film.
      this.time += Math.min(elapsed, 100) / 1000;
      this.dirty = true;
      if (this.time >= DURATION) {
        this.time = DURATION;
        this.setPlaying(false);
      }
    }
    const drifting = !this.playing && this.swirl;
    if (drifting) {
      const rate = this.intro ? POSTER_GAS_RATE : this.moment(this.time).gasRate;
      this.renderer.diskDrift += Math.min(elapsed, 100) / 1000 * rate;
    }
    const moving = this.playing || drifting || this.homing !== null;
    this.swingBack(Math.min(elapsed, 100));
    if (moving) this.adapt(elapsed, now);
    this.draw(moving ? this.samples : 2, moving ? this.scale : 1, drifting);
    requestAnimationFrame((t) => this.tick(t));
  }

  /** Trades samples, then resolution, to hold a smooth frame rate. */
  private adapt(elapsed: number, now: number): void {
    if (elapsed > 250) return;
    this.pace += (elapsed - this.pace) * 0.08;
    if (now - this.lastChange < 900) return;
    if (this.pace > 24) {
      if (this.samples > 1) this.samples = Math.ceil(this.samples / 2);
      else if (this.scale > 0.5) this.scale = Math.max(this.scale * 0.8, 0.5);
      else return;
    } else if (this.pace < 17.6) {
      if (this.scale < 1) this.scale = Math.min(this.scale * 1.25, 1);
      else if (this.samples < 6) this.samples += 1;
      else return;
    } else {
      return;
    }
    this.lastChange = now;
  }

  private draw(samples: number, scale: number, drifting: boolean): void {
    const box = $('stage').getBoundingClientRect();
    const width = Math.max(Math.round(box.width * devicePixelRatio), 16);
    const height = Math.max(Math.round(box.height * devicePixelRatio), 9);
    const now = this.moment(this.intro ? POSTER_TIME : this.time);
    if (this.dirty) {
      this.renderer.resize(Math.round(width * scale), Math.round(height * scale));
      this.renderer.reset();
      this.overlay.resize(width, height);
      this.overlay.draw(this.time, now, this.captions && !this.intro);
      this.updatePanel(now.view?.camera ?? null);
      this.dirty = false;
    } else if (!now.view) {
      return;
    } else if (drifting) {
      this.renderer.resize(Math.round(width * scale), Math.round(height * scale));
      this.renderer.reset();
    } else if (this.renderer.samples >= STILL_SAMPLES) {
      return;
    }
    this.renderer.render(now.view, now.inset, samples, now.brightness);
  }

  private updatePanel(camera: CameraState | null): void {
    const clock = (s: number) =>
        `${Math.floor(s / 60)}:${Math.floor(s % 60).toString().padStart(2, '0')}`;
    $<HTMLInputElement>('scrub').value = this.time.toString();
    $('scrub').setAttribute('aria-valuetext', clock(this.time));
    $('time').textContent = `${clock(this.time)} / ${clock(DURATION)}`;
    CHAPTERS.forEach((chapter, i) => {
      const end = CHAPTERS[i + 1]?.start ?? DURATION;
      const fill = Math.max(0, Math.min((this.time - chapter.start) / (end - chapter.start), 1));
      ($('chapters').children[i] as HTMLElement).style.setProperty('--fill', `${fill * 100}%`);
      if (this.time >= chapter.start) $('chapter').textContent = chapter.title;
    });
    if (!$('readout').hidden) this.updateReadout(camera);
  }

  private updateReadout(camera: CameraState | null): void {
    const set = (id: string, text: string) => { $(id).textContent = text; };
    if (!camera) {
      for (const id of ['radius', 'speed', 'dilation', 'blueshift', 'left']) set(`ro_${id}`, '–');
      return;
    }
    const { r } = camera;
    const km = r * TIME_UNIT * SPEED_OF_LIGHT;
    set('ro_radius', km > 1e6 ? `${(km / 1e6).toFixed(1)} million km` : `${Math.round(km / 1e3)} thousand km`);
    const outside = r > 1;
    // Relative to an observer hovering at the same place, who only exists outside.
    set('ro_speed', outside ? `${(100 * Math.sqrt(1 - (1 - 1 / r) / (E * E))).toFixed(1)}% of light` : 'inside the horizon');
    set('ro_dilation', outside ? `${(E / (1 - 1 / r)).toFixed(2)} ×` : '∞');
    const { energy } = cameraFrame(r);
    set('ro_blueshift', `${(1 / (energy[0] - Math.hypot(energy[1], energy[2]))).toFixed(2)} ×`);
    const left = TAU_END - camera.tau;
    set('ro_left', left > 90 ? `${(left / 60).toFixed(1)} min` : `${left.toFixed(left > 1 ? 1 : 4)} s`);
  }

  private bindControls(): void {
    const scrub = $<HTMLInputElement>('scrub');
    scrub.max = DURATION.toString();
    scrub.addEventListener('input', () => this.seek(parseFloat(scrub.value)));
    CHAPTERS.forEach((chapter, i) => {
      const bar = document.createElement('div');
      bar.style.flex = `${(CHAPTERS[i + 1]?.start ?? DURATION) - chapter.start}`;
      $('chapters').append(bar);
    });
    const toggle = () => this.setPlaying(!this.playing);
    const captions = () => {
      this.captions = !this.captions;
      $('captions').setAttribute('aria-pressed', `${this.captions}`);
      this.dirty = true;
    };
    const data = () => {
      $('readout').hidden = !$('readout').hidden;
      $('data').setAttribute('aria-pressed', `${!$('readout').hidden}`);
      this.dirty = true;
    };
    const showSwirl = () => $('swirl').setAttribute('aria-pressed', `${this.swirl}`);
    const swirl = () => {
      this.swirl = !this.swirl;
      showSwirl();
      this.dirty = true;
    };
    showSwirl();
    const fullscreen = () => {
      if (document.fullscreenElement) document.exitFullscreen();
      else document.documentElement.requestFullscreen?.().catch(() => {});
    };
    $('play').addEventListener('click', toggle);
    $('begin').addEventListener('click', toggle);
    this.bindLook(toggle);
    $('recenter').addEventListener('click', () => this.lookAhead());
    $('captions').addEventListener('click', captions);
    $('swirl').addEventListener('click', swirl);
    $('data').addEventListener('click', data);
    $('fullscreen').addEventListener('click', fullscreen);
    window.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const onButton = (e.target as HTMLElement).closest?.('button, summary, a');
      const actions: Record<string, () => void> = {
        r: () => this.lookAhead(),
        ' ': toggle, k: toggle, c: captions, g: swirl, i: data, f: fullscreen,
        ArrowLeft: () => this.seek(this.time - 5),
        ArrowRight: () => this.seek(this.time + 5),
        ',': () => this.step(-1),
        '.': () => this.step(1),
        Home: () => this.seek(0),
        End: () => this.seek(DURATION),
      };
      CHAPTERS.forEach((chapter, i) => {
        actions[`${i + 1}`] = () => this.seek(chapter.start);
      });
      const turns: Record<string, () => void> = {
        ArrowLeft: () => this.turn(-0.03, 0),
        ArrowRight: () => this.turn(0.03, 0),
        ArrowUp: () => this.turn(0, 0.05),
        ArrowDown: () => this.turn(0, -0.05),
      };
      const action = (e.shiftKey && turns[e.key]) || actions[e.key];
      if (!action || (e.key === ' ' && onButton)) return;
      e.preventDefault();
      action();
      this.wake();
    });
    for (const type of ['pointermove', 'pointerdown', 'focusin']) {
      window.addEventListener(type, () => this.wake());
    }
  }

  private step(frames: number): void {
    this.setPlaying(false);
    this.seek((Math.round(this.time * FPS) + frames) / FPS);
  }

  /** Shows the controls, and hides them again after a while. */
  private wake(): void {
    document.body.classList.remove('idle');
    clearTimeout(this.idleTimer);
    this.idleTimer = window.setTimeout(() => {
      if (!this.intro) document.body.classList.add('idle');
    }, 2600);
  }

  /** Development aid: draws one finished frame at an exact size. */
  still(time: number, width: number, height: number, samples: number, captions: boolean): void {
    this.setPlaying(false);
    this.time = time;
    this.renderer.diskDrift = 0;
    const now = this.moment(time);
    this.renderer.resize(width, height);
    this.renderer.reset();
    this.renderer.render(now.view, now.inset, samples, now.brightness);
    this.overlay.resize(width, height);
    this.overlay.draw(time, now, captions);
  }
}

try {
  const player = new Player();
  player.load().catch((e: Error) => showError(e.message));
  if (import.meta.env.DEV) Object.assign(window, { player, look, Trajectory, L });
} catch (e) {
  showError((e as Error).message);
}
