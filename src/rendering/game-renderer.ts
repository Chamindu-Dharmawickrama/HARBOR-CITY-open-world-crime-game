import * as THREE from 'three';
import { installHeightFog } from './environment/height-fog';
import { PostPipeline } from './post/post-pipeline';
import { assignShadowDepthMaterials } from './shadow-depth';
import { effectivePixelRatio, type QualitySettings } from './quality';

export type GpuPreference = 'default' | 'low-power' | 'high-performance';

export interface RenderStats {
  drawCalls: number;
  triangles: number;
  lines: number;
  geometries: number;
  textures: number;
  programs: number;
}

export interface ColorProbe {
  meanR: number;
  meanG: number;
  meanB: number;
  /** Variance of per-pixel luminance (0–1 scale). Near zero means a blank/flat image. */
  luminanceVariance: number;
}

const PROBE_WIDTH = 64;
const PROBE_HEIGHT = 36;

/** How program `i`'s cache key differs from the most alike older program ("#part: old → new"). */
function keyChange(programs: readonly unknown[], i: number): string {
  const parts = ((programs[i] as { cacheKey?: string }).cacheKey ?? '').split(',');
  let best: string[] | null = null;
  let bestSame = -1;
  for (let j = 0; j < i; j++) {
    const other = ((programs[j] as { cacheKey?: string }).cacheKey ?? '').split(',');
    if (other.length !== parts.length || other[0] !== parts[0]) continue;
    let same = 0;
    for (let k = 0; k < parts.length; k++) if (parts[k] === other[k]) same++;
    if (same > bestSame) {
      bestSame = same;
      best = other;
    }
  }
  if (!best) return '(new kind)';
  const changes: string[] = [];
  for (let k = 0; k < parts.length && changes.length < 4; k++)
    if (parts[k] !== best[k]) changes.push(`#${k}: ${best[k].slice(0, 24)} → ${parts[k].slice(0, 24)}`);
  return `(${changes.join('; ')})`;
}

/**
 * A shader warm-up: puts objects that the loaded scene does not show yet (effects, rare variants)
 * into the scene and returns how to take them away again.
 */
export type ShaderWarmUp = () => () => void;

/**
 * Owns the WebGL renderer, the main scene, the main camera and the post pipeline (every frame is
 * rendered into HDR targets, then ambient occlusion, bloom, tone mapping and SMAA).
 */
export class GameRenderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly gpuName: string;
  private quality: QualitySettings;
  private cssWidth = 1;
  private cssHeight = 1;
  /** Seconds until new shadow casters get their per-variant depth material (see shadow-depth). */
  private depthSweep = 0;
  private readonly warmUps: ShaderWarmUp[] = [];
  private probeTarget: THREE.WebGLRenderTarget | null = null;
  readonly post: PostPipeline;

  constructor(
    readonly canvas: HTMLCanvasElement,
    quality: QualitySettings,
    gpu: GpuPreference,
  ) {
    this.quality = quality;
    // Before anything compiles: every fogged material gets the height fog.
    installHeightFog();
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      // The canvas only receives the final post-processed image: anti-aliasing is SMAA.
      antialias: false,
      powerPreference: gpu,
      stencil: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    // AgX tone mapping runs in the post pipeline; the exposure below still applies there.
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.toneMappingExposure = 1;
    this.renderer.shadowMap.enabled = quality.shadows;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    // Shadow maps are drawn once per frame (render() asks for it): three would otherwise redraw
    // every cascade on each renderer.render() call, also for extra scene passes and probes.
    this.renderer.shadowMap.autoUpdate = false;
    // Stats are reset once per frame by beginFrame() so multi-pass frames are counted in full.
    this.renderer.info.autoReset = false;
    this.camera = new THREE.PerspectiveCamera(60, 1, 0.1, quality.drawDistance);
    this.gpuName = detectGpuName(this.renderer.getContext());
    this.post = new PostPipeline(this.renderer, this.scene, this.camera, quality);
  }

  get settings(): QualitySettings {
    return this.quality;
  }

  applyQuality(quality: QualitySettings): void {
    const shadowsChanged = quality.shadows !== this.quality.shadows;
    this.quality = quality;
    this.renderer.shadowMap.enabled = quality.shadows;
    this.camera.far = quality.drawDistance;
    this.camera.updateProjectionMatrix();
    this.post.configure(quality);
    if (shadowsChanged) {
      this.scene.traverse((object) => {
        const material = (object as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(material)) for (const m of material) m.needsUpdate = true;
        else if (material) material.needsUpdate = true;
      });
    }
    this.resize(this.cssWidth, this.cssHeight);
  }

  resize(cssWidth: number, cssHeight: number): void {
    this.cssWidth = Math.max(1, Math.floor(cssWidth));
    this.cssHeight = Math.max(1, Math.floor(cssHeight));
    this.renderer.setPixelRatio(effectivePixelRatio(window.devicePixelRatio || 1, this.quality));
    this.renderer.setSize(this.cssWidth, this.cssHeight, false);
    this.camera.aspect = this.cssWidth / this.cssHeight;
    this.camera.updateProjectionMatrix();
    this.post.setSize(this.cssWidth, this.cssHeight);
  }

  /** View size in CSS pixels (cached at resize: reading the DOM per frame would force a layout). */
  get viewWidth(): number {
    return this.cssWidth;
  }

  get viewHeight(): number {
    return this.cssHeight;
  }

  get drawingBufferSize(): { width: number; height: number; pixelRatio: number } {
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    return { width: size.x, height: size.y, pixelRatio: this.renderer.getPixelRatio() };
  }

  beginFrame(): void {
    this.renderer.info.reset();
  }

  /**
   * Registers a warm-up for `warmUpShaders`. Warm-ups run together at the end of loading, when
   * every light is in the scene: the light counts are part of each shader, so a warm-up compiled
   * before a later system adds its light (the helicopter searchlight, say) would miss the variant
   * the game draws with.
   */
  addWarmUp(warmUp: ShaderWarmUp): void {
    this.warmUps.push(warmUp);
  }

  /**
   * Runs every registered warm-up, compiles the scene's shaders for the HDR target and draws one
   * frame of it all, then removes the warm-up objects. The frame is drawn without frustum culling
   * (warm-up objects sit out of view) and with fresh shadow maps: shadow-depth programs compile
   * only when drawn.
   */
  warmUpShaders(): void {
    const undo = this.warmUps.splice(0).map((warmUp) => warmUp());
    assignShadowDepthMaterials(this.scene);
    // Compiled for the target frames really draw into: every scene render goes into the post
    // pipeline's linear HDR buffer, and a plain `renderer.compile` (made for the sRGB canvas)
    // would warm up programs nothing uses.
    const previous = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(this.post.composer.inputBuffer);
    this.renderer.compile(this.scene, this.camera);
    this.renderer.setRenderTarget(previous);
    const culled: THREE.Object3D[] = [];
    this.scene.traverse((o) => {
      if (o.frustumCulled) {
        o.frustumCulled = false;
        culled.push(o);
      }
    });
    this.render(0);
    for (const o of culled) o.frustumCulled = true;
    for (const u of undo) u();
  }

  render(dt?: number): void {
    this.depthSweep -= dt ?? 1 / 60;
    if (this.depthSweep <= 0) {
      this.depthSweep = 0.5;
      assignShadowDepthMaterials(this.scene);
    }
    // Consumed by the first scene render that has shadow-casting lights (the post RenderPass).
    this.renderer.shadowMap.needsUpdate = true;
    this.post.render(dt ?? 1 / 60);
  }

  stats(out: RenderStats): RenderStats {
    const info = this.renderer.info;
    out.drawCalls = info.render.calls;
    out.triangles = info.render.triangles;
    out.lines = info.render.lines;
    out.geometries = info.memory.geometries;
    out.textures = info.memory.textures;
    out.programs = info.programs?.length ?? 0;
    return out;
  }

  /**
   * Labels of the compiled shader programs from index `from` on (material name, else the start of
   * the program cache key): the benchmark lists shaders compiled after its warm-up.
   */
  programLabels(from: number, out: string[]): string[] {
    const programs = this.renderer.info.programs ?? [];
    for (let i = from; i < programs.length; i++) {
      const program = programs[i];
      const p = program as unknown as { name?: string; cacheKey?: string };
      // Which objects draw with it (a debug aid: one traversal per new program).
      const users = new Set<string>();
      this.scene.traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (!mesh.material || users.size >= 3) return;
        for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
          const props = this.renderer.properties.get(m) as { currentProgram?: unknown };
          if (props.currentProgram === program)
            users.add(`${object.name || object.type}/${m.name || m.type}`);
        }
      });
      const label = p.name ? p.name : (p.cacheKey ?? '?').slice(0, 24);
      out.push(
        `${label}${users.size > 0 ? ` [${[...users].join(', ')}]` : ''} ${keyChange(programs, i)}`.trimEnd(),
      );
    }
    return out;
  }

  /** Every compiled shader program, oldest first: name, cache key and the driver's info log (warnings). */
  programKeys(): { name: string; key: string; log: string }[] {
    const gl = this.renderer.getContext();
    return (this.renderer.info.programs ?? []).map((program) => {
      const p = program as unknown as { name?: string; cacheKey?: string; program?: WebGLProgram };
      const log = p.program ? (gl.getProgramInfoLog(p.program) ?? '').trim() : '';
      return { name: p.name ?? '', key: p.cacheKey ?? '', log };
    });
  }

  /** Renders the current view into a small offscreen target and summarises its colours. */
  probe(): ColorProbe {
    this.probeTarget ??= new THREE.WebGLRenderTarget(PROBE_WIDTH, PROBE_HEIGHT, { depthBuffer: true });
    const pixels = new Uint8Array(PROBE_WIDTH * PROBE_HEIGHT * 4);
    const previous = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(this.probeTarget);
    this.renderer.render(this.scene, this.camera);
    this.renderer.readRenderTargetPixels(this.probeTarget, 0, 0, PROBE_WIDTH, PROBE_HEIGHT, pixels);
    this.renderer.setRenderTarget(previous);
    return summarizePixels(pixels);
  }

  dispose(): void {
    this.probeTarget?.dispose();
    this.post.dispose();
    this.renderer.dispose();
  }
}

export function summarizePixels(rgba: Uint8Array): ColorProbe {
  const count = Math.floor(rgba.length / 4);
  if (count === 0) return { meanR: 0, meanG: 0, meanB: 0, luminanceVariance: 0 };
  let r = 0;
  let g = 0;
  let b = 0;
  let lum = 0;
  let lumSq = 0;
  for (let i = 0; i < count; i++) {
    const pr = rgba[i * 4] / 255;
    const pg = rgba[i * 4 + 1] / 255;
    const pb = rgba[i * 4 + 2] / 255;
    const l = 0.2126 * pr + 0.7152 * pg + 0.0722 * pb;
    r += pr;
    g += pg;
    b += pb;
    lum += l;
    lumSq += l * l;
  }
  const meanLum = lum / count;
  return {
    meanR: r / count,
    meanG: g / count,
    meanB: b / count,
    luminanceVariance: Math.max(0, lumSq / count - meanLum * meanLum),
  };
}

function detectGpuName(gl: WebGLRenderingContext | WebGL2RenderingContext): string {
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (ext) return String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL));
    return String(gl.getParameter(gl.RENDERER));
  } catch {
    return 'unknown';
  }
}
