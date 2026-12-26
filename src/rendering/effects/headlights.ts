import * as THREE from 'three';

export const HEADLIGHTS = {
  /** Cone length (m) and its radius at the far end. */
  coneLength: 15,
  coneRadius: 2.0,
  /** Ground pool: width, length, start ahead of the bumper (m). */
  poolWidth: 6,
  poolLength: 15,
  /** Most lamps drawn (two per car). */
  maxLamps: 64,
} as const;

const CONE_VERTEX = /* glsl */ `
varying float vAlong;
varying float vEdge;
varying float vDist;
varying float vRise;
void main() {
  vAlong = clamp(position.z / ${HEADLIGHTS.coneLength.toFixed(1)}, 0.0, 1.0);
  vec4 world = modelMatrix * instanceMatrix * vec4(position, 1.0);
  vec3 n = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
  vec3 v = normalize(cameraPosition - world.xyz);
  vEdge = abs(dot(n, v));
  vDist = length(cameraPosition - world.xyz);
  // Height above the lamp: the beam fades out before it reaches the road (no hard cut line).
  vRise = world.y - (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).y;
  gl_Position = projectionMatrix * viewMatrix * world;
}`;

const CONE_FRAGMENT = /* glsl */ `
uniform float uIntensity;
uniform vec3 uColor;
varying float vAlong;
varying float vEdge;
varying float vDist;
varying float vRise;
void main() {
  // Faded right next to the camera: from inside, a cone is just a flat veil.
  float a = pow(1.0 - vAlong, 1.6) * vEdge * vEdge * uIntensity * (1.0 - smoothstep(60.0, 140.0, vDist)) * smoothstep(2.5, 10.0, vDist) * smoothstep(-0.7, -0.1, vRise);
  if (a < 0.002) discard;
  gl_FragColor = vec4(uColor * a, 1.0);
}`;

const POOL_VERTEX = /* glsl */ `
varying vec2 vUv;
varying float vDist;
void main() {
  vUv = uv;
  vec4 world = modelMatrix * instanceMatrix * vec4(position, 1.0);
  vDist = length(cameraPosition - world.xyz);
  gl_Position = projectionMatrix * viewMatrix * world;
}`;

const POOL_FRAGMENT = /* glsl */ `
uniform float uIntensity;
uniform vec3 uColor;
varying vec2 vUv;
varying float vDist;
void main() {
  // v: 0 at the bumper, 1 at the far end; brightest a few metres out, spreading as it goes.
  float along = vUv.y;
  float width = mix(0.35, 1.0, along);
  float x = abs(vUv.x - 0.5) * 2.0 / width;
  float a = (1.0 - smoothstep(0.55, 1.0, x)) * smoothstep(0.0, 0.3, along) * pow(1.0 - along, 1.3);
  a *= uIntensity * (1.0 - smoothstep(60.0, 140.0, vDist));
  if (a < 0.002) discard;
  gl_FragColor = vec4(uColor * a, 1.0);
}`;

/**
 * Headlights at night, for every car near the camera: a soft additive cone per lamp (brightest
 * looking across it, fading along it) and a pool of light on the road ahead. Two instanced draws
 * for all cars; the caller adds lamps each frame between `begin` and `end`.
 */
export class Headlights {
  readonly cones: THREE.InstancedMesh;
  readonly pools: THREE.InstancedMesh;
  private readonly coneMaterial: THREE.ShaderMaterial;
  private readonly poolMaterial: THREE.ShaderMaterial;
  private readonly lamp = new THREE.Matrix4();
  private readonly local = new THREE.Matrix4();
  private lamps = 0;
  private pools_ = 0;
  /** How much the air scatters the beams: 0 clear … 1 rain or fog (the cones show more). */
  scatter = 0;

  constructor() {
    const cone = new THREE.CylinderGeometry(HEADLIGHTS.coneRadius, 0.12, HEADLIGHTS.coneLength, 14, 4, true)
      .rotateX(Math.PI / 2)
      .translate(0, 0, HEADLIGHTS.coneLength / 2);
    const additive = {
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    } as const;
    this.coneMaterial = new THREE.ShaderMaterial({
      vertexShader: CONE_VERTEX,
      fragmentShader: CONE_FRAGMENT,
      uniforms: { uIntensity: { value: 0 }, uColor: { value: new THREE.Color(1, 0.93, 0.8) } },
      side: THREE.DoubleSide,
      ...additive,
    });
    this.cones = new THREE.InstancedMesh(cone, this.coneMaterial, HEADLIGHTS.maxLamps);
    const pool = new THREE.PlaneGeometry(HEADLIGHTS.poolWidth, HEADLIGHTS.poolLength)
      .rotateX(-Math.PI / 2)
      .translate(0, 0, HEADLIGHTS.poolLength / 2);
    this.poolMaterial = new THREE.ShaderMaterial({
      vertexShader: POOL_VERTEX,
      fragmentShader: POOL_FRAGMENT,
      uniforms: { uIntensity: { value: 0 }, uColor: { value: new THREE.Color(1, 0.9, 0.72) } },
      polygonOffset: true,
      polygonOffsetFactor: -2,
      ...additive,
    });
    this.pools = new THREE.InstancedMesh(pool, this.poolMaterial, HEADLIGHTS.maxLamps / 2);
    for (const m of [this.cones, this.pools]) {
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled = false;
      m.count = 0;
    }
    this.cones.renderOrder = 12;
    this.pools.renderOrder = 11;
    this.cones.name = 'headlightCones';
    this.pools.name = 'headlightPools';
  }

  begin(): void {
    this.lamps = 0;
    this.pools_ = 0;
  }

  /**
   * One vehicle: its world matrix (origin on the ground, +Z forward), body length and width,
   * lamp height, whether it has one lamp (bikes) or two, and which of them (left: +X) still work.
   */
  add(
    pose: THREE.Matrix4,
    length: number,
    width: number,
    lampY: number,
    single: boolean,
    left = true,
    right = true,
  ): void {
    if (single ? !left : !left && !right) return;
    const front = length / 2;
    const sides = single ? 1 : 2;
    for (let s = 0; s < sides && this.lamps < HEADLIGHTS.maxLamps; s++) {
      if (!single && !(s === 0 ? right : left)) continue;
      const x = single ? 0 : (s === 0 ? -1 : 1) * width * 0.34;
      // Aim slightly down at the road.
      this.local.makeRotationX(0.03).setPosition(x, lampY, front);
      this.lamp.multiplyMatrices(pose, this.local);
      this.cones.setMatrixAt(this.lamps++, this.lamp);
    }
    if (this.pools_ < this.pools.instanceMatrix.count) {
      // With one lamp gone the light lies in front of the other.
      const x = single || left === right ? 0 : (left ? 1 : -1) * width * 0.34;
      this.local.makeTranslation(x, 0.03, front + 0.5);
      this.lamp.multiplyMatrices(pose, this.local);
      this.pools.setMatrixAt(this.pools_++, this.lamp);
    }
  }

  /** Finishes the frame; `intensity` is how dark it is (0 hides everything). */
  end(intensity: number): void {
    this.coneMaterial.uniforms['uIntensity'].value = (0.05 + 0.08 * this.scatter) * intensity;
    this.poolMaterial.uniforms['uIntensity'].value = 0.18 * intensity;
    const on = intensity > 0.01;
    this.cones.count = on ? this.lamps : 0;
    this.pools.count = on ? this.pools_ : 0;
    this.cones.visible = this.cones.count > 0;
    this.pools.visible = this.pools.count > 0;
    this.cones.instanceMatrix.needsUpdate = true;
    this.pools.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.cones.geometry.dispose();
    this.pools.geometry.dispose();
    this.coneMaterial.dispose();
    this.poolMaterial.dispose();
  }
}
