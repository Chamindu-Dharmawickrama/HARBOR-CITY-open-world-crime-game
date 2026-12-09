import * as THREE from 'three';

/**
 * The sky as a prefiltered environment map for PBR reflections and ambient, rebuilt in two
 * stages on request: one frame renders the sky into a small cube, the next filters it with PMREM
 * into the spare of two targets and swaps it in (the live map is never written while in use).
 */
export class SkyEnvironment {
  private readonly scene = new THREE.Scene();
  private readonly cubeTarget: THREE.WebGLCubeRenderTarget;
  private readonly cubeCamera: THREE.CubeCamera;
  private readonly pmrem: THREE.PMREMGenerator;
  private readonly targets: (THREE.WebGLRenderTarget | null)[] = [null, null];
  private live = 0;
  private stage: 'idle' | 'queued' | 'cube' = 'idle';
  /** Completed rebuilds (probes). */
  builds = 0;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    skyMaterial: THREE.Material,
    size: number,
  ) {
    const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), skyMaterial);
    dome.scale.setScalar(10);
    dome.frustumCulled = false;
    this.scene.add(dome);
    this.cubeTarget = new THREE.WebGLCubeRenderTarget(size, { type: THREE.HalfFloatType });
    this.cubeCamera = new THREE.CubeCamera(0.1, 100, this.cubeTarget);
    this.pmrem = new THREE.PMREMGenerator(renderer);
  }

  /** The current map (null until the first build finishes). */
  get texture(): THREE.Texture | null {
    return this.targets[this.live]?.texture ?? null;
  }

  /** Asks for a rebuild (ignored while one is under way). */
  request(): void {
    if (this.stage === 'idle') this.stage = 'queued';
  }

  /** Builds both stages now (loading screen, tests). */
  buildNow(): THREE.Texture {
    this.stage = 'queued';
    this.update();
    this.update();
    return this.texture as THREE.Texture;
  }

  /** Runs one stage; returns the new map when a rebuild has just finished. */
  update(): THREE.Texture | null {
    if (this.stage === 'queued') {
      this.cubeCamera.update(this.renderer, this.scene);
      this.stage = 'cube';
      return null;
    }
    if (this.stage === 'cube') {
      const next = 1 - this.live;
      // PMREM accepts its own (2D) target back; the typings only list cube targets.
      const reuse = this.targets[next] as unknown as THREE.WebGLCubeRenderTarget | null;
      const target = this.pmrem.fromCubemap(this.cubeTarget.texture, reuse);
      this.targets[next] = target;
      this.live = next;
      this.stage = 'idle';
      this.builds++;
      return target.texture;
    }
    return null;
  }

  dispose(): void {
    this.cubeTarget.dispose();
    for (const t of this.targets) t?.dispose();
    this.pmrem.dispose();
  }
}
