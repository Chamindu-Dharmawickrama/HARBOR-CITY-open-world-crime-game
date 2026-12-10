// Minimal types for the parts of n8ao (screen-space ambient occlusion) the post pipeline uses;
// the package ships JavaScript only.
declare module 'n8ao' {
  import type { Camera, Color, Scene } from 'three';
  import type { Pass } from 'postprocessing';

  export interface N8AOConfiguration {
    aoRadius: number;
    distanceFalloff: number;
    intensity: number;
    color: Color;
    halfRes: boolean;
    gammaCorrection: boolean;
    screenSpaceRadius: boolean;
    depthAwareUpsampling: boolean;
    transparencyAware: boolean;
    accumulate: boolean;
  }

  export type N8AOQualityMode = 'Performance' | 'Low' | 'Medium' | 'High' | 'Ultra';

  export class N8AOPostPass extends Pass {
    constructor(scene: Scene, camera: Camera, width?: number, height?: number);
    configuration: N8AOConfiguration;
    /** When true (the default) every frame turns transparencyAware on if the scene has a transparent material. */
    autoDetectTransparency: boolean;
    setQualityMode(mode: N8AOQualityMode): void;
    setSize(width: number, height: number): void;
  }
}
