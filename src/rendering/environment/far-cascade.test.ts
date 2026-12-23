import * as THREE from 'three';
import { SunLight } from 'three/examples/jsm/lights/SunLight.js';
import { describe, expect, it } from 'vitest';
import { FarCascade } from './far-cascade';

/** A sun whose shadow maps are "drawn" the way three's shadow pass goes about it. */
function setup(): {
  cascade: FarCascade;
  camera: THREE.PerspectiveCamera;
  frame: () => { cascades: number; clears: 'all' | 'near'; far: THREE.Matrix4 };
} {
  const sun = new SunLight(0xffffff, 1);
  sun.position.set(30, 80, 20);
  sun.updateMatrixWorld();
  sun.shadow.mapSize.setScalar(512);
  sun.shadow.map = new THREE.WebGLRenderTarget(1024, 512);
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 500);
  const cascade = new FarCascade(sun.shadow);
  const frame = (): { cascades: number; clears: 'all' | 'near'; far: THREE.Matrix4 } => {
    cascade.prepare(camera);
    camera.updateMatrixWorld();
    const cascades = sun.shadow.getViewportCount();
    sun.shadow.updateMatrices(sun, camera);
    // The lights need both, whatever was drawn.
    expect(sun.shadow.getViewportCount()).toBe(2);
    return {
      cascades,
      clears: sun.shadow.map?.scissorTest ? 'near' : 'all',
      far: sun.shadow.getMatrix(1).clone(),
    };
  };
  return { cascade, camera, frame };
}

describe('the far shadow cascade', () => {
  it('is drawn every second frame and keeps its matrix in between', () => {
    const { camera, frame } = setup();
    frame();
    let last = frame();
    expect(last.cascades).toBe(2);
    for (let i = 0; i < 6; i++) {
      camera.position.x += 0.2;
      const next = frame();
      expect(next.cascades).toBe(last.cascades === 2 ? 1 : 2);
      expect(next.clears).toBe(next.cascades === 2 ? 'all' : 'near');
      if (next.cascades === 1) expect(next.far.equals(last.far)).toBe(true);
      last = next;
    }
  });

  it('is drawn at once after a jump and while the camera turns quickly', () => {
    const { camera, frame } = setup();
    for (let i = 0; i < 4; i++) frame();
    camera.position.set(200, 0, 0);
    expect([frame().cascades, frame().cascades]).toContain(2);
    for (let i = 0; i < 6; i++) {
      camera.rotation.y += 0.1;
      expect(frame().cascades).toBe(2);
    }
    for (let i = 0; i < 6; i++) {
      camera.position.x += 5;
      expect(frame().cascades).toBe(2);
    }
  });

  it('is drawn in every frame when switched off', () => {
    const { cascade, frame } = setup();
    cascade.enabled = false;
    for (let i = 0; i < 4; i++) expect(frame().cascades).toBe(2);
  });
});
