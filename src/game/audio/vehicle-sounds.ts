import type { AudioEngine } from '../../audio/audio-engine';
import { approach, needsOcclusionTest } from '../../audio/spatial/attenuation';
import { dopplerFromMotion } from '../../audio/spatial/doppler';
import {
  createEngineVoiceParams,
  engineVoiceParams,
  type EngineInputs,
  type EngineSoundProfile,
} from '../../audio/synth/engine-model';
import { ENGINE_RANGE, type VehicleLayers } from '../../audio/voices/engine-voices';
import { SIREN_RANGE } from '../../audio/voices/siren-voices';
import { RaycastVehicle } from '../../vehicles/sim/raycast-vehicle';
import type { VehicleClass } from '../../vehicles/vehicle-def';
import type { VehicleInstance, VehicleManager } from '../../vehicles/vehicle-manager';
import type { AudioRays } from './audio-rays';

const MAX_VEHICLES = 1024;
/** A new car takes a voice from a voiced one only if it is this much closer (hysteresis). */
const STEAL_FACTOR = 0.75;
/** Share of the tyre squeal that is gone on a soaked road. */
const WET_SQUEAL = 0.7;

const inputs: EngineInputs = {
  rpm: 0,
  idleRpm: 800,
  redlineRpm: 6500,
  throttle: 0,
  accelG: 0,
  shifting: false,
  engineOn: false,
  health: 1,
  gear: 1,
};
const params = createEngineVoiceParams();
const layers: VehicleLayers = { squeal: 0, wash: 0, road: 0, speed: 0 };

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

/** Smoothed motion of one tracked source (interpolated position → velocity). */
interface Track {
  key: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  fresh: boolean;
}

function track(): Track {
  return { key: -1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, fresh: true };
}

function follow(t: Track, key: number, x: number, y: number, z: number, dt: number): void {
  if (t.key !== key || t.fresh || dt <= 0) {
    t.key = key;
    t.fresh = false;
    t.vx = 0;
    t.vy = 0;
    t.vz = 0;
  } else {
    const k = 1 - Math.exp(-dt / 0.12);
    t.vx += ((x - t.x) / dt - t.vx) * k;
    t.vy += ((y - t.y) / dt - t.vy) * k;
    t.vz += ((z - t.z) / dt - t.vz) * k;
  }
  t.x = x;
  t.y = y;
  t.z = z;
}

/**
 * Vehicle sound driver: picks which vehicles get one of the few full engine voices (nearest
 * running ones; the player's always), feeds them the drivetrain state, tyre slip and wake, sums
 * the rest into the traffic bed, and drives the siren voices with Doppler from the radial
 * velocities (positions are the interpolated render poses, so velocities are smooth). One
 * occlusion ray per frame, round-robin over the voiced vehicles and sirens.
 */
export class VehicleSounds {
  /** Vehicles counted into the traffic bed last frame (probe). */
  bedVehicles = 0;
  private readonly distances = new Float32Array(MAX_VEHICLES);
  private readonly engineBlocked: Float32Array;
  private readonly sirenBlocked: Float32Array;
  private readonly sirenTracks: Track[];
  private rayCursor = 0;
  private readonly listenerTrack = track();

  constructor(
    private readonly audio: AudioEngine,
    private readonly vehicles: VehicleManager,
    private readonly rays: AudioRays,
    private readonly profiles: Readonly<Record<VehicleClass, EngineSoundProfile>>,
    private readonly playerVehicle: () => VehicleInstance | null,
    private readonly bedRange: number,
  ) {
    this.engineBlocked = new Float32Array(audio.config.engineVoices);
    this.sirenBlocked = new Float32Array(audio.config.sirenVoices);
    this.sirenTracks = Array.from({ length: audio.config.sirenVoices }, track);
  }

  /** Listener velocity (smoothed, m/s) for Doppler. */
  get listenerVelocity(): Readonly<Track> {
    return this.listenerTrack;
  }

  update(dt: number, lx: number, ly: number, lz: number): void {
    follow(this.listenerTrack, 0, lx, ly, lz, dt);
    const list = this.vehicles.vehicles;
    const count = Math.min(list.length, MAX_VEHICLES);
    const player = this.playerVehicle();
    for (let i = 0; i < count; i++) {
      const v = list[i];
      const p = v.view.root.position;
      const dx = p.x - lx;
      const dy = p.y - ly;
      const dz = p.z - lz;
      this.distances[i] = Math.sqrt(dx * dx + dy * dy + dz * dz);
    }
    this.updateEngines(dt, lx, ly, lz, count, player);
    this.updateSirens(dt, lx, ly, lz, count);
  }

  private running(v: VehicleInstance): boolean {
    return v.sim.engineOn && !v.wrecked;
  }

  private indexOf(id: number, count: number): number {
    const list = this.vehicles.vehicles;
    for (let i = 0; i < count; i++) if (list[i].id === id) return i;
    return -1;
  }

  private updateEngines(
    dt: number,
    lx: number,
    ly: number,
    lz: number,
    count: number,
    player: VehicleInstance | null,
  ): void {
    const bank = this.audio.engines;
    if (!bank) return;
    const list = this.vehicles.vehicles;
    // Release voices whose vehicle is gone, stopped or out of range.
    for (let slot = 0; slot < bank.size; slot++) {
      const key = bank.keyOf(slot);
      if (key < 0) continue;
      const i = this.indexOf(key, count);
      if (
        i < 0 ||
        !this.running(list[i]) ||
        (list[i] !== player && this.distances[i] > ENGINE_RANGE * 1.15)
      ) {
        bank.release(slot);
        this.engineBlocked[slot] = 0;
      }
    }
    // Hand out voices: the player's vehicle first, then the nearest running ones.
    for (let round = 0; round < bank.size; round++) {
      let best = -1;
      let bestDistance = ENGINE_RANGE;
      for (let i = 0; i < count; i++) {
        const v = list[i];
        if (!this.running(v) || bank.slotOf(v.id) >= 0) continue;
        const d = v === player ? 0 : this.distances[i];
        if (d < bestDistance) {
          bestDistance = d;
          best = i;
        }
      }
      if (best < 0) break;
      let slot = -1;
      let farthest = -1;
      let farthestDistance = -1;
      for (let s = 0; s < bank.size; s++) {
        const key = bank.keyOf(s);
        if (key < 0) {
          slot = s;
          break;
        }
        const i = this.indexOf(key, count);
        const d = i >= 0 && list[i] !== player ? this.distances[i] : 0;
        if (d > farthestDistance) {
          farthestDistance = d;
          farthest = s;
        }
      }
      if (slot < 0) {
        if (farthest < 0 || bestDistance >= farthestDistance * STEAL_FACTOR) break;
        bank.release(farthest);
        slot = farthest;
      }
      const v = list[best];
      bank.assign(slot, v.id, this.profiles[v.def.class]);
      this.engineBlocked[slot] = 0;
    }
    // Feed the voiced vehicles; one occlusion ray per frame.
    const raySlot = this.rayCursor % (bank.size + this.sirenBlocked.length);
    this.rayCursor++;
    let bed = 0;
    for (let i = 0; i < count; i++) {
      const v = list[i];
      if (!this.running(v)) continue;
      const slot = bank.slotOf(v.id);
      const distance = this.distances[i];
      if (slot < 0) {
        if (distance < this.bedRange)
          bed += (1 - distance / this.bedRange) * (0.3 + Math.min(1, v.sim.speed / 20));
        continue;
      }
      const p = v.view.root.position;
      if (slot === raySlot && v !== player)
        this.engineBlocked[slot] = needsOcclusionTest(distance, ENGINE_RANGE)
          ? this.rays.blocked(lx, ly, lz, p.x, p.y, p.z)
          : 0;
      const sim = v.sim;
      const tel = sim.telemetry;
      const rv = sim instanceof RaycastVehicle ? sim : null;
      inputs.rpm = tel.rpm;
      inputs.idleRpm = v.def.engine.idleRpm;
      inputs.redlineRpm = v.def.engine.redlineRpm;
      inputs.throttle = rv?.kinematic ? clamp01(0.25 + tel.longitudinalG * 4) : tel.throttle;
      inputs.accelG = tel.longitudinalG;
      inputs.shifting = rv !== null && rv.drivetrain.shifting > 0;
      inputs.engineOn = sim.engineOn;
      inputs.health = v.engineHealth / v.def.durability;
      inputs.gear = tel.gear;
      engineVoiceParams(this.profiles[v.def.class], inputs, params);
      // Tyre squeal from the worst sliding wheel (rubber on something hard; water muffles it); boats churn a wake.
      let squeal = 0;
      if (rv && !rv.kinematic) {
        let slip = 0;
        for (const w of rv.wheels)
          if (w.grounded && w.slip > slip && w.surface.sound === 'hard') slip = w.slip;
        squeal = clamp01((slip - 0.75) / 0.8) * clamp01(tel.speed / 4) * (1 - WET_SQUEAL * rv.road.wetness);
      }
      const wash = v.def.kind === 'boat' ? clamp01(tel.speed / 18) : 0;
      // Tyres rolling on the road: the roar that dominates a car at speed.
      const road =
        v.def.kind === 'boat' || tel.groundedWheels === 0
          ? 0
          : clamp01(tel.speed / 32) ** 1.3 * (v.def.class === 'motorbike' ? 0.55 : 1);
      layers.squeal = squeal;
      layers.wash = wash;
      layers.road = road;
      layers.speed = tel.speed;
      bank.update(slot, p.x, p.y, p.z, distance, params, layers, this.engineBlocked[slot], dt);
    }
    this.bedVehicles = Math.round(bed);
    bank.setBed(Math.min(0.5, bed * 0.05));
  }

  private updateSirens(dt: number, lx: number, ly: number, lz: number, count: number): void {
    const parts = this.audio.parts;
    if (!parts) return;
    const bank = parts.sirens;
    const list = this.vehicles.vehicles;
    for (let slot = 0; slot < bank.size; slot++) {
      const key = bank.keyOf(slot);
      if (key < 0) continue;
      const i = this.indexOf(key, count);
      if (i < 0 || !list[i].siren || list[i].wrecked || this.distances[i] > SIREN_RANGE * 1.1) {
        bank.release(slot);
        this.sirenTracks[slot].fresh = true;
      }
    }
    for (let round = 0; round < bank.size; round++) {
      let best = -1;
      let bestDistance = SIREN_RANGE;
      for (let i = 0; i < count; i++) {
        const v = list[i];
        if (!v.siren || v.wrecked || bank.slotOf(v.id) >= 0) continue;
        if (this.distances[i] < bestDistance) {
          bestDistance = this.distances[i];
          best = i;
        }
      }
      if (best < 0) break;
      let slot = -1;
      for (let s = 0; s < bank.size; s++)
        if (bank.keyOf(s) < 0) {
          slot = s;
          break;
        }
      if (slot < 0) break;
      bank.assign(slot, list[best].id);
      this.sirenTracks[slot].fresh = true;
      this.sirenBlocked[slot] = 0;
    }
    const engineSlots = this.audio.engines?.size ?? 0;
    const raySlot = (this.rayCursor - 1) % (engineSlots + bank.size);
    const l = this.listenerTrack;
    for (let slot = 0; slot < bank.size; slot++) {
      const key = bank.keyOf(slot);
      if (key < 0) continue;
      const i = this.indexOf(key, count);
      if (i < 0) continue;
      const v = list[i];
      const p = v.view.root.position;
      const t = this.sirenTracks[slot];
      follow(t, key, p.x, p.y + 1.5, p.z, dt);
      const distance = this.distances[i];
      if (raySlot === engineSlots + slot)
        this.sirenBlocked[slot] = needsOcclusionTest(distance, SIREN_RANGE)
          ? this.rays.blocked(lx, ly, lz, t.x, t.y, t.z)
          : 0;
      const doppler = dopplerFromMotion(t.x, t.y, t.z, t.vx, t.vy, t.vz, lx, ly, lz, l.vx, l.vy, l.vz);
      bank.setMode(slot, v.sim.speed < 8 && distance < 80 ? 'yelp' : 'wail');
      bank.update(slot, t.x, t.y, t.z, distance, doppler, this.sirenBlocked[slot], dt);
    }
  }

  /** Smoothed listener speed (m/s). */
  listenerSpeed(): number {
    const l = this.listenerTrack;
    return Math.sqrt(l.vx * l.vx + l.vy * l.vy + l.vz * l.vz);
  }
}

/** Speed rush of air 0..1 for a listener moving at `speed` m/s. */
export function speedWind(current: number, speed: number, dt: number): number {
  const target = clamp01((speed - 8) / 40);
  return approach(current, target, 0.5, dt);
}
