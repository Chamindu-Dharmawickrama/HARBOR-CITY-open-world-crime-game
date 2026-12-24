import type * as THREE from 'three';

/** Seconds in which somebody or something that comes into being far away in plain view becomes solid. */
export const FADE_SECONDS = 1.5;

/**
 * Turns a new material into one that can be partly there (`opacity`): grain by grain, so it needs no sorting, no
 * blending and no second pass. It has a shader variant of its own, which has to be in a warm-up; everything that
 * is wholly there keeps the plain one, whose pixels the graphics card can skip early.
 */
export function asFading<M extends THREE.Material>(material: M): M {
  material.name = `${material.name}Fading`;
  material.alphaHash = true;
  material.opacity = 0;
  return material;
}
