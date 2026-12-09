import * as THREE from 'three';
import { BlendFunction, Effect, EffectAttribute } from 'postprocessing';
import { GLSL_NOISE } from '../materials/glsl';

const FRAGMENT = /* glsl */ `
uniform mat4 uProjection;
uniform mat4 uInvProjection;
uniform mat4 uView;
uniform mat4 uInvView;
uniform float uWet;
uniform float uPuddles;
${GLSL_NOISE}

vec3 hcViewPos(vec2 uv, float depth) {
  vec4 v = uInvProjection * vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
  return v.xyz / v.w;
}

vec2 hcProject(vec3 p) {
  vec4 c = uProjection * vec4(p, 1.0);
  return c.xy / c.w * 0.5 + 0.5;
}

// True when the view-space point q lies behind the depth buffer within a thickness.
bool hcBehind(vec3 q, float thickness, out vec2 suv) {
  suv = hcProject(q);
  if (suv.x < 0.0 || suv.x > 1.0 || suv.y < 0.0 || suv.y > 1.0) return false;
  float sd = readDepth(suv);
  if (sd >= 0.99999) return false;
  float sz = getViewZ(sd);
  float diff = sz - q.z;
  return diff > 0.0 && diff < thickness;
}

void mainImage(const in vec4 inputColor, const in vec2 uv, const in float depth, out vec4 outputColor) {
  outputColor = inputColor;
  if (uWet < 0.02 || depth >= 0.99999) return;
  vec3 p = hcViewPos(uv, depth);
  vec3 up = normalize(mat3(uView) * vec3(0.0, 1.0, 0.0));
  vec3 n = normalize(cross(dFdx(p), dFdy(p)));
  if (abs(dot(n, up)) < 0.94) return;
  vec3 w = (uInvView * vec4(p, 1.0)).xyz;
  float puddle = hc_puddle(w.xz, uPuddles);
  float amount = uWet * 0.3 + puddle * 0.7;
  if (amount < 0.02) return;

  vec3 v = normalize(p);
  vec3 r = reflect(v, up);
  float stepLen = clamp(-p.z * 0.035, 0.12, 2.5);
  vec3 q = p + up * 0.03;
  vec2 hit = vec2(-1.0);
  vec2 suv;
  for (int i = 0; i < 28; i++) {
    q += r * stepLen;
    if (q.z > -cameraNear) break;
    if (hcBehind(q, stepLen * 2.0 + 0.25, suv)) {
      vec3 lo = q - r * stepLen;
      vec3 hi = q;
      for (int j = 0; j < 5; j++) {
        vec3 mid = (lo + hi) * 0.5;
        if (hcBehind(mid, stepLen * 2.0 + 0.25, suv)) hi = mid; else lo = mid;
      }
      hit = hcProject(hi);
      break;
    }
    stepLen *= 1.1;
  }
  if (hit.x < 0.0) return;
  vec2 edge = smoothstep(vec2(0.0), vec2(0.07), hit) * (1.0 - smoothstep(vec2(0.93), vec2(1.0), hit));
  float fresnel = 0.05 + 0.95 * pow(1.0 - max(dot(-v, up), 0.0), 5.0);
  vec3 reflected = texture2D(inputBuffer, hit).rgb;
  float k = clamp(amount * (0.25 + 0.75 * fresnel) * edge.x * edge.y, 0.0, 0.8);
  outputColor.rgb = mix(inputColor.rgb, reflected, k);
}`;

/**
 * Screen-space reflections on wet, upward-facing ground (High preset): a depth-buffer ray march
 * from every wet pixel along the mirrored view ray, refined by bisection, faded at the screen
 * edges and by Fresnel. Dry and vertical surfaces leave the pass at once; rays that leave the
 * screen keep the environment-map reflection the material already has.
 */
export class WetReflectionsEffect extends Effect {
  private readonly wet: THREE.Uniform<number>;
  private readonly puddles: THREE.Uniform<number>;
  private readonly projection: THREE.Uniform<THREE.Matrix4>;
  private readonly invProjection: THREE.Uniform<THREE.Matrix4>;
  private readonly view: THREE.Uniform<THREE.Matrix4>;
  private readonly invView: THREE.Uniform<THREE.Matrix4>;

  constructor(private readonly viewCamera: THREE.PerspectiveCamera) {
    const wet = new THREE.Uniform(0);
    const puddles = new THREE.Uniform(0);
    const projection = new THREE.Uniform(new THREE.Matrix4());
    const invProjection = new THREE.Uniform(new THREE.Matrix4());
    const view = new THREE.Uniform(new THREE.Matrix4());
    const invView = new THREE.Uniform(new THREE.Matrix4());
    super('WetReflectionsEffect', FRAGMENT, {
      blendFunction: BlendFunction.NORMAL,
      attributes: EffectAttribute.DEPTH | EffectAttribute.CONVOLUTION,
      uniforms: new Map<string, THREE.Uniform>([
        ['uWet', wet],
        ['uPuddles', puddles],
        ['uProjection', projection],
        ['uInvProjection', invProjection],
        ['uView', view],
        ['uInvView', invView],
      ]),
    });
    this.wet = wet;
    this.puddles = puddles;
    this.projection = projection;
    this.invProjection = invProjection;
    this.view = view;
    this.invView = invView;
  }

  set(wetness: number, puddles: number): void {
    this.wet.value = wetness;
    this.puddles.value = puddles;
  }

  override update(): void {
    const c = this.viewCamera;
    this.projection.value.copy(c.projectionMatrix);
    this.invProjection.value.copy(c.projectionMatrixInverse);
    this.view.value.copy(c.matrixWorldInverse);
    this.invView.value.copy(c.matrixWorld);
  }
}
