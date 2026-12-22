import * as THREE from 'three';
import { BlendFunction, Effect } from 'postprocessing';

/**
 * The view from under water (merged into the tone-mapping pass, before the grade): a slow wobble
 * of the image (light bending through moving water between the eye and the scene), corners
 * darkened by the light scattered out of the view, and a little colour lost. Off (strength 0) it
 * leaves the image alone; UVs are transformed, so no convolution effect may share its pass.
 */
const FRAGMENT = /* glsl */ `
uniform float uStrength;
uniform float uPhase;
void mainUv(inout vec2 uv) {
  if (uStrength > 0.0) {
    vec2 w = vec2(sin(uv.y * 23.0 + uPhase * 1.7) + 0.5 * sin(uv.y * 61.0 - uPhase * 2.3),
                  cos(uv.x * 19.0 + uPhase * 1.3) + 0.5 * cos(uv.x * 53.0 + uPhase * 2.9));
    uv += w * (0.0022 * uStrength);
  }
}
void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  vec3 c = inputColor.rgb;
  if (uStrength > 0.0) {
    vec2 d = uv - 0.5;
    float edge = smoothstep(0.05, 0.42, dot(d, d));
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    c = mix(c, vec3(l), 0.2 * uStrength) * (1.0 - 0.5 * uStrength * edge);
  }
  outputColor = vec4(c, inputColor.a);
}
`;

export class UnderwaterEffect extends Effect {
  private readonly strength: THREE.Uniform<number>;
  private readonly phase: THREE.Uniform<number>;

  constructor() {
    const strength = new THREE.Uniform(0);
    const phase = new THREE.Uniform(0);
    super('UnderwaterEffect', FRAGMENT, {
      blendFunction: BlendFunction.NORMAL,
      uniforms: new Map<string, THREE.Uniform>([
        ['uStrength', strength],
        ['uPhase', phase],
      ]),
    });
    this.strength = strength;
    this.phase = phase;
  }

  /** `strength` 0..1 (0 = above water); `phase` = seconds, for the wobble. */
  set(strength: number, phase: number): void {
    this.strength.value = strength;
    this.phase.value = phase % 1000;
  }
}
