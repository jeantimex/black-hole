import vertexSource from './shaders/fullscreen.vert?raw';
import plungeSource from './shaders/plunge.frag?raw';
import noiseSource from './shaders/disk_noise.frag?raw';
import presentSource from './shaders/present.frag?raw';
import { CameraState, cameraFrame } from './trajectory';

export const Projection = { EQUIRECTANGULAR: 0, OVAL: 1, NARROW: 2 } as const;

export interface View {
  projection: number;
  /** Half of the vertical field of view, radians. */
  halfHeight: number;
  /** Radians above the direction of travel. */
  pitch: number;
  /** The viewer's free look on top of that: yaw to the right and pitch up, radians. */
  look: [yaw: number, pitch: number];
  camera: CameraState;
}

export interface Inset {
  view: View;
  /** Size relative to the full picture. */
  scale: number;
  /** Height of its centre, -1 (bottom) to 1 (top). */
  y: number;
}

/** Brightness calibration, tuned against the film. Exposed for experiments. */
export const look = {
  skyGain: 1,
  skyBeaming: 1.2,
  diskContrast: 0.7,
  diskBeaming: 0.38,
};

interface Target {
  texture: WebGLTexture;
  framebuffer: WebGLFramebuffer;
  samples: number;
}

class Program {
  readonly handle: WebGLProgram;
  private readonly locations = new Map<string, WebGLUniformLocation | null>();

  constructor(private readonly gl: WebGL2RenderingContext, fragmentSource: string) {
    this.handle = gl.createProgram()!;
    for (const [type, source] of [
      [gl.VERTEX_SHADER, vertexSource], [gl.FRAGMENT_SHADER, fragmentSource]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(this.handle, shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) {
        throw new Error('Shader error: ' + gl.getShaderInfoLog(shader));
      }
    }
    gl.linkProgram(this.handle);
    if (!gl.getProgramParameter(this.handle, gl.LINK_STATUS) && !gl.isContextLost()) {
      throw new Error('Shader link error: ' + gl.getProgramInfoLog(this.handle));
    }
  }

  at(name: string): WebGLUniformLocation | null {
    if (!this.locations.has(name)) {
      this.locations.set(name, this.gl.getUniformLocation(this.handle, name));
    }
    return this.locations.get(name)!;
  }
}

/** R2 low-discrepancy sequence: any prefix of it covers the pixel evenly. */
function jitter(i: number): [number, number] {
  return [(0.5 + i * 0.7548776662) % 1 - 0.5, (0.5 + i * 0.5698402910) % 1 - 0.5];
}

/**
 * The film cancels most of the blueshift that the camera sees as it sinks, much as an
 * automatic exposure would. Fitted by eye inside the horizon.
 */
function skyExposure(r: number): number {
  return r > 1.11 ? Math.sqrt(1 - 1 / r) : 0.295 * Math.pow(r, 0.65);
}

export class Renderer {
  /** Extra time the gas has orbited while the fall was paused, units of r_s/c. */
  diskDrift = 0;
  private readonly gl: WebGL2RenderingContext;
  private readonly plunge: Program;
  private readonly present: Program;
  private readonly noise: WebGLTexture;
  private readonly sky: WebGLTexture;
  private main!: Target;
  private inset!: Target;
  private width = 0;
  private height = 0;

  constructor(readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', {
      alpha: false, antialias: false, powerPreference: 'high-performance',
    });
    if (!gl) throw new Error('This page needs WebGL 2, which this browser does not provide.');
    if (!gl.getExtension('EXT_color_buffer_float')) {
      throw new Error('This page needs floating-point render targets, which this GPU does not provide.');
    }
    this.gl = gl;
    gl.bindVertexArray(gl.createVertexArray());
    this.plunge = new Program(gl, plungeSource);
    this.present = new Program(gl, presentSource);
    this.noise = this.bakeNoise();
    this.sky = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.sky);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB8, 1, 1, 0, gl.RGB, gl.UNSIGNED_BYTE, new Uint8Array(3));
  }

  get maxTextureSize(): number {
    return this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE);
  }

  setSky(image: ImageBitmap): void {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.sky);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB8, gl.RGB, gl.UNSIGNED_BYTE, image);
    gl.generateMipmap(gl.TEXTURE_2D);
    this.sampling(gl.REPEAT, gl.LINEAR_MIPMAP_LINEAR);
  }

  resize(width: number, height: number): void {
    if (width === this.width && height === this.height) return;
    const gl = this.gl;
    this.width = this.canvas.width = width;
    this.height = this.canvas.height = height;
    for (const t of [this.main, this.inset]) {
      if (!t) continue;
      gl.deleteTexture(t.texture);
      gl.deleteFramebuffer(t.framebuffer);
    }
    const levels = Math.floor(Math.log2(Math.max(width, height))) + 1;
    this.main = this.createTarget(width, height, gl.RGBA16F, levels);
    this.inset = this.createTarget(width, height, gl.RGBA16F, levels);
  }

  /** Discards accumulated samples: call whenever the picture changes. */
  reset(): void {
    this.main.samples = 0;
    this.inset.samples = 0;
  }

  get samples(): number {
    // A full-size close-up leaves the main picture undrawn.
    return Math.max(this.main.samples, this.inset.samples);
  }

  render(view: View | null, inset: Inset | null, samples: number, brightness: number): void {
    const gl = this.gl;
    if (view && brightness > 0) {
      if (!inset || inset.scale < 1) this.accumulate(this.main, view, samples);
      if (inset) this.accumulate(this.inset, inset.view, samples);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.width, this.height);
    const p = this.present;
    gl.useProgram(p.handle);
    this.bind(p, 'accumulated', 0, this.main.texture);
    this.bind(p, 'inset_accumulated', 1, this.inset.texture);
    gl.uniform1f(p.at('brightness'), view ? brightness : 0);
    gl.uniform3f(p.at('inset'), 0, inset ? inset.y : 0, inset ? inset.scale : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  private accumulate(target: Target, view: View, samples: number): void {
    const gl = this.gl;
    const p = this.plunge;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
    gl.viewport(0, 0, this.width, this.height);
    if (target.samples === 0) {
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    gl.useProgram(p.handle);
    this.bind(p, 'sky_map', 0, this.sky);
    this.bind(p, 'disk_noise', 1, this.noise);
    const frame = cameraFrame(view.camera.r);
    gl.uniform2f(p.at('resolution'), this.width, this.height);
    gl.uniform1i(p.at('projection'), view.projection);
    gl.uniform1f(p.at('half_height'), view.halfHeight);
    gl.uniform1f(p.at('pitch'), view.pitch);
    gl.uniform2fv(p.at('look'), view.look);
    gl.uniform1f(p.at('camera_r'), view.camera.r);
    gl.uniform1f(p.at('camera_phi'), view.camera.phi % (2 * Math.PI));
    gl.uniform1f(p.at('camera_v'), view.camera.v + this.diskDrift);
    gl.uniform3fv(p.at('photon_energy'), frame.energy);
    gl.uniform3fv(p.at('photon_radial'), frame.radial);
    gl.uniform3fv(p.at('photon_tangential'), frame.tangential);
    gl.uniform1f(p.at('sky_gain'), look.skyGain);
    gl.uniform1f(p.at('sky_beaming'), look.skyBeaming);
    gl.uniform1f(p.at('sky_exposure'), skyExposure(view.camera.r));
    gl.uniform1f(p.at('disk_contrast'), look.diskContrast);
    gl.uniform1f(p.at('disk_beaming'), look.diskBeaming);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    for (let i = 0; i < samples; ++i) {
      gl.uniform2fv(p.at('jitter'), jitter(target.samples++));
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.disable(gl.BLEND);
    gl.bindTexture(gl.TEXTURE_2D, target.texture);
    gl.generateMipmap(gl.TEXTURE_2D);
  }

  private bakeNoise(): WebGLTexture {
    const gl = this.gl;
    const width = 2048;
    const height = 1024;
    const target = this.createTarget(width, height, gl.RGBA8, Math.floor(Math.log2(width)) + 1);
    const program = new Program(gl, noiseSource);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
    gl.viewport(0, 0, width, height);
    gl.useProgram(program.handle);
    gl.uniform2f(program.at('size'), width, height);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.deleteFramebuffer(target.framebuffer);
    gl.deleteProgram(program.handle);
    gl.bindTexture(gl.TEXTURE_2D, target.texture);
    gl.generateMipmap(gl.TEXTURE_2D);
    this.sampling(gl.REPEAT, gl.LINEAR_MIPMAP_LINEAR);
    return target.texture;
  }

  private createTarget(width: number, height: number, format: number, levels = 1): Target {
    const gl = this.gl;
    const texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, levels, format, width, height);
    this.sampling(gl.CLAMP_TO_EDGE, levels > 1 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    const framebuffer = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    return { texture, framebuffer, samples: 0 };
  }

  private sampling(wrapS: number, minFilter: number): void {
    const gl = this.gl;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrapS);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, minFilter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  }

  private bind(program: Program, name: string, unit: number, texture: WebGLTexture): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(program.at(name), unit);
  }
}
