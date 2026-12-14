import * as THREE from 'three';
import { BlendFunction, Effect } from 'postprocessing';

/**
 * Colour grade after tone mapping (merged into the tone-mapping pass, no extra draw): white
 * balance, a soft S-curve in a perceptual (gamma 2.2) space that adds contrast to the mid tones
 * without clipping, saturation (AgX desaturates bright colours) and a gentle lens vignette.
 */
const FRAGMENT = /* glsl */ `
uniform vec3 uBalance;
uniform float uContrast;
uniform float uSaturation;
uniform float uVignette;
void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  vec3 c = max(inputColor.rgb * uBalance, 0.0);
  vec3 g = pow(min(c, vec3(1.0)), vec3(1.0 / 2.2));
  g = mix(g, g * g * (3.0 - 2.0 * g), uContrast);
  c = pow(g, vec3(2.2)) + max(c - 1.0, 0.0);
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = max(mix(vec3(l), c, uSaturation), 0.0);
  vec2 d = uv - 0.5;
  c *= 1.0 - uVignette * smoothstep(0.1, 0.5, dot(d, d));
  outputColor = vec4(c, inputColor.a);
}
`;

export interface GradeLook {
  /** Per-channel gain (white balance). */
  balance: THREE.Color;
  /** S-curve amount 0..1. */
  contrast: number;
  saturation: number;
  /** Darkening in the corners 0..1. */
  vignette: number;
}

export class GradeEffect extends Effect {
  private readonly balance: THREE.Uniform<THREE.Color>;
  private readonly contrast: THREE.Uniform<number>;
  private readonly saturation: THREE.Uniform<number>;
  private readonly vignette: THREE.Uniform<number>;

  constructor(look: GradeLook) {
    const balance = new THREE.Uniform(look.balance.clone());
    const contrast = new THREE.Uniform(look.contrast);
    const saturation = new THREE.Uniform(look.saturation);
    const vignette = new THREE.Uniform(look.vignette);
    super('GradeEffect', FRAGMENT, {
      blendFunction: BlendFunction.NORMAL,
      uniforms: new Map<string, THREE.Uniform>([
        ['uBalance', balance],
        ['uContrast', contrast],
        ['uSaturation', saturation],
        ['uVignette', vignette],
      ]),
    });
    this.balance = balance;
    this.contrast = contrast;
    this.saturation = saturation;
    this.vignette = vignette;
  }

  set(look: GradeLook): void {
    this.balance.value.copy(look.balance);
    this.contrast.value = look.contrast;
    this.saturation.value = look.saturation;
    this.vignette.value = look.vignette;
  }
}
