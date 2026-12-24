import * as THREE from 'three';
import type { SunLight } from 'three/examples/jsm/lights/SunLight.js';

/** The far cascade is drawn at once when the camera has moved (m) or turned (3.5°) this much since the last time. */
const FAR = { move: 1, turnCos: Math.cos(0.061) } as const;

/**
 * The far shadow cascade (about 50 m from the camera and beyond) is drawn every second frame. One of its texels is
 * about as wide as a car moves in one frame, so its shadows do not visibly lag; it costs as much as the near one.
 * three clears and draws both cascades of `SunLight` together, so for a frame of rest the near one is drawn
 * alone, into its own half of the map, and the far one keeps the matrix it was drawn with.
 */
export class FarCascade {
  /** Draws both cascades in every frame when off. */
  enabled = true;
  /** How often each was drawn (probe). */
  readonly drawn = { near: 0, far: 0 };
  private rest = false;
  private due = true;
  private turn = 0;
  private readonly matrix = new THREE.Matrix4();
  private readonly from = new THREE.Vector3(Infinity, 0, 0);
  private readonly toward = new THREE.Vector3();
  private readonly forward = new THREE.Vector3();

  constructor(private readonly shadow: SunLight['shadow']) {
    const count = shadow.getViewportCount();
    const updateMatrices = shadow.updateMatrices.bind(shadow);
    // The shadow pass asks for the number of cascades, then for their matrices. The lights ask later.
    shadow.getViewportCount = () => (this.rest ? 1 : count);
    shadow.updateMatrices = (light, camera) => {
      updateMatrices(light, camera);
      const { map, mapSize } = shadow;
      if (map) {
        map.scissorTest = this.rest;
        map.scissor.set(0, 0, mapSize.x, mapSize.y);
      }
      const far = shadow.getMatrix(1);
      this.drawn.near++;
      if (this.rest) far.copy(this.matrix);
      else {
        this.drawn.far++;
        this.matrix.copy(far);
        if (camera) this.from.setFromMatrixPosition(camera.matrixWorld);
        if (camera) camera.getWorldDirection(this.toward);
        this.due = false;
      }
      this.rest = false;
    };
  }

  /** The map is gone (a lost graphics context): draw all of it next time. */
  redraw(): void {
    this.due = true;
  }

  /** Before every frame: does the far cascade rest in this one? */
  prepare(camera: THREE.Camera): void {
    this.turn = 1 - this.turn;
    if (this.turn === 0) this.due = true;
    const { map, mapSize } = this.shadow;
    const calm =
      map !== null &&
      map.width === 2 * mapSize.x &&
      this.from.distanceToSquared(camera.position) < FAR.move ** 2 &&
      this.toward.dot(camera.getWorldDirection(this.forward)) > FAR.turnCos;
    this.rest = this.enabled && calm && !this.due;
  }
}
