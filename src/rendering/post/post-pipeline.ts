import * as THREE from 'three';
import {
  BloomEffect,
  type Effect,
  EffectComposer,
  EffectPass,
  RenderPass,
  SMAAEffect,
  SMAAPreset,
  ToneMappingEffect,
  ToneMappingMode,
} from 'postprocessing';
import { N8AOPostPass } from 'n8ao';
import type { QualitySettings } from '../quality';
import { GradeEffect, type GradeLook } from './grade-effect';
import { UnderwaterEffect } from './underwater-effect';
import { WetReflectionsEffect } from './wet-reflections-effect';

/** Look of the post effects that the time of day and weather change. */
export interface PostLook {
  /** Bloom starts at this linear luminance (higher by day so only lamps and glints glow). */
  bloomThreshold: number;
  bloomIntensity: number;
  /** Wetness of the ground for reflections 0..1 and puddle cover 0..1. */
  wetness: number;
  puddles: number;
  /** Camera under water 0..1 (image wobble, scattered-light vignette) and its animation clock (s). */
  underwater?: number;
  time?: number;
}

export const POST = {
  /** N8AO radius (m) and strength. */
  aoRadius: 2.2,
  aoFalloff: 1,
  aoIntensity: 2.4,
} as const;

/** Colour grade after AgX: a touch warmer, more mid-tone contrast and colour, soft vignette. */
export const GRADE: GradeLook = {
  balance: new THREE.Color(1.03, 1.0, 0.94),
  contrast: 0.32,
  saturation: 1.14,
  vignette: 0.24,
};

/**
 * Rendering after the scene: HDR (half float) → ambient occlusion (N8AO, half or full resolution)
 * → wet-ground reflections (High) → underwater view, bloom from bright emissives, AgX tone mapping
 * and colour grade (one pass) → SMAA. The
 * renderer itself no longer tone maps; `renderer.toneMappingExposure` still sets the exposure.
 */
export class PostPipeline {
  readonly composer: EffectComposer;
  private readonly renderPass: RenderPass;
  private wet: WetReflectionsEffect | null = null;
  private wetPass: EffectPass | null = null;
  private bloom: BloomEffect | null = null;
  private underwater: UnderwaterEffect | null = null;
  private underwaterStrength = 0;
  private underwaterTime = 0;
  private tonePass: EffectPass | null = null;
  private smaaPass: EffectPass | null = null;
  private quality: QualitySettings;
  private width = 1;
  private height = 1;

  constructor(
    renderer: THREE.WebGLRenderer,
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.PerspectiveCamera,
    quality: QualitySettings,
  ) {
    this.quality = quality;
    renderer.toneMapping = THREE.NoToneMapping;
    this.composer = new EffectComposer(renderer, {
      frameBufferType: THREE.HalfFloatType,
      stencilBuffer: false,
      multisampling: 0,
    });
    this.renderPass = new RenderPass(scene, camera);
    this.build();
  }

  /** Rebuilds the passes for a preset. */
  configure(quality: QualitySettings): void {
    this.quality = quality;
    this.build();
    this.setSize(this.width, this.height);
  }

  setSize(width: number, height: number): void {
    this.width = width;
    this.height = height;
    this.composer.setSize(width, height, false);
  }

  apply(look: PostLook): void {
    if (this.bloom) {
      this.bloom.luminanceMaterial.threshold = look.bloomThreshold;
      this.bloom.intensity = look.bloomIntensity;
    }
    if (this.wet) this.wet.set(look.wetness, look.puddles);
    this.underwaterStrength = look.underwater ?? 0;
    this.underwaterTime = look.time ?? 0;
    this.underwater?.set(this.underwaterStrength, this.underwaterTime);
  }

  render(dt: number): void {
    this.composer.render(dt);
  }

  get passes(): string[] {
    return this.composer.passes.map((p) => p.name);
  }

  dispose(): void {
    this.composer.dispose();
  }

  private build(): void {
    const q = this.quality;
    for (const pass of [...this.composer.passes]) {
      this.composer.removePass(pass);
      if (pass !== this.renderPass) pass.dispose();
    }
    this.wet = null;
    this.wetPass = null;
    this.bloom = null;
    this.tonePass = null;
    this.smaaPass = null;

    this.composer.addPass(this.renderPass);
    if (q.ssao !== 'off') {
      const ao = new N8AOPostPass(this.scene, this.camera, this.width, this.height);
      ao.configuration.aoRadius = POST.aoRadius;
      ao.configuration.distanceFalloff = POST.aoFalloff;
      ao.configuration.intensity = POST.aoIntensity;
      ao.configuration.halfRes = q.ssao === 'half';
      ao.configuration.depthAwareUpsampling = true;
      ao.configuration.gammaCorrection = false;
      // Transparency-aware AO re-renders the whole scene twice a frame (and traverses it three
      // times) as soon as any transparent material exists, which the city always has (water,
      // glass, rain, smoke, beams). Without it, AO behind those surfaces is not masked out.
      ao.autoDetectTransparency = false;
      ao.configuration.transparencyAware = false;
      ao.setQualityMode(q.ssao === 'half' ? 'Low' : 'Medium');
      this.composer.addPass(ao);
    }
    if (q.ssr) {
      this.wet = new WetReflectionsEffect(this.camera);
      this.wetPass = new EffectPass(this.camera, this.wet);
      this.composer.addPass(this.wetPass);
    }
    // First: it moves the UVs every later effect of the pass samples with.
    this.underwater = new UnderwaterEffect();
    this.underwater.set(this.underwaterStrength, this.underwaterTime);
    const effects: Effect[] = [this.underwater];
    if (q.bloom) {
      this.bloom = new BloomEffect({
        luminanceThreshold: 1,
        luminanceSmoothing: 0.25,
        intensity: 0.8,
        mipmapBlur: true,
        radius: 0.65,
        levels: q.name === 'low' ? 4 : 6,
      });
      effects.push(this.bloom);
    }
    effects.push(new ToneMappingEffect({ mode: ToneMappingMode.AGX }), new GradeEffect(GRADE));
    this.tonePass = new EffectPass(this.camera, ...effects);
    this.composer.addPass(this.tonePass);
    if (q.smaa) {
      this.smaaPass = new EffectPass(this.camera, new SMAAEffect({ preset: SMAAPreset.MEDIUM }));
      this.composer.addPass(this.smaaPass);
    }
  }
}
