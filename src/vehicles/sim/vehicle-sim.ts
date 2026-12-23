import type { Collider, RigidBody } from '@dimforge/rapier3d-compat';
import type { VehicleDef } from '../vehicle-def';
import type { VehicleControls } from './vehicle-controls';

/** A push that would speed the vehicle up by this much (m/s²) counts as a contact: also scraping along a wall. */
export const FELT = 0.5;

/** Live readout for HUD/telemetry/audio. */
export interface VehicleTelemetry {
  speed: number;
  forwardSpeed: number;
  rpm: number;
  gear: number;
  throttle: number;
  brake: number;
  steer: number;
  lateralG: number;
  longitudinalG: number;
  groundedWheels: number;
  /** Stability control intervention 0..1 (dashboard lamp). */
  stability: number;
  /** Traction control intervention 0..1 (throttle taken away; dashboard lamp). */
  traction: number;
}

export function createTelemetry(): VehicleTelemetry {
  return {
    speed: 0,
    forwardSpeed: 0,
    rpm: 0,
    gear: 1,
    throttle: 0,
    brake: 0,
    steer: 0,
    lateralG: 0,
    longitudinalG: 0,
    groundedWheels: 0,
    stability: 0,
    traction: 0,
  };
}

/** Open water lookup (the same shape the character motor uses). */
export interface WaterQuery {
  readonly waterLevel: number;
  isWater(x: number, z: number): boolean;
}

/** How a vehicle sits in the water (cars and bikes flood and sink; boats float). */
export interface WaterContact {
  /** Share of the hull below the surface, 0..1. */
  submerged: number;
  /** Share of the air inside that water has replaced, 0..1. */
  flooded: number;
  /** Seconds the top of the cabin has been under water (0 while any of it is above). */
  cabinUnder: number;
  /** Water reached the engine: it stops and will not start again. */
  drowned: boolean;
  /** Counts each time the vehicle hits the water from the air, and how fast (m/s) it last did. */
  entries: number;
  entrySpeed: number;
}

export function createWaterContact(): WaterContact {
  return { submerged: 0, flooded: 0, cabinUnder: 0, drowned: false, entries: 0, entrySpeed: 0 };
}

/** Common surface of every drivable simulation (cars, bikes, boats). */
export interface VehicleSim {
  readonly body: RigidBody;
  readonly colliders: readonly Collider[];
  readonly def: VehicleDef;
  readonly controls: VehicleControls;
  readonly telemetry: VehicleTelemetry;
  readonly water: WaterContact;
  /** The engine runs (hotwired / driven). */
  engineOn: boolean;
  /** Multiplies drive power (damage lowers it). */
  enginePower: number;
  readonly speed: number;
  /** Moved by poses instead of forces (far traffic, a vehicle being put back on its wheels): no `step`. */
  readonly kinematic: boolean;
  setKinematic(on: boolean): void;
  step(dt: number): void;
  teleport(x: number, y: number, z: number, yaw: number): void;
  /** Stands still from here on, whatever it was doing (it was just set down on its wheels). */
  settle(): void;
  dispose(): void;
}
