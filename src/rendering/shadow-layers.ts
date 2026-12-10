import type * as THREE from 'three';

/**
 * Layer of shadow-only proxies: meshes drawn into shadow maps but never by the view camera
 * (which sees layer 0 only). A multi-material mesh costs one shadow draw per material group;
 * its proxy draws the whole geometry with one material.
 */
export const SHADOW_PROXY_LAYER = 1;

/** Lets a light's shadow camera see the proxies (and everything on the default layer). */
export function enableShadowProxies(shadowCamera: THREE.Camera): void {
  shadowCamera.layers.enable(0);
  shadowCamera.layers.enable(SHADOW_PROXY_LAYER);
}
