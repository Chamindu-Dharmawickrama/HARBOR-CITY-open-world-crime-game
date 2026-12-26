/** Driver inputs for one vehicle (player, AI or tests). */
export interface VehicleControls {
  /** 0..1 accelerator. */
  throttle: number;
  /** 0..1 brake pedal (also reverse throttle when stopped/reversing). */
  brake: number;
  /** −1..1, + = steer right. */
  steer: number;
  handbrake: boolean;
  /**
   * Holding the brake at a standstill engages reverse, where the brake pedal drives (arcade
   * controls), and a boat's brake backs it up. Only a driver's pedals do that: AI drivers and held
   * vehicles turn it off — the brake then only brakes, and a vehicle left in reverse gear shifts
   * back to first.
   */
  allowReverse: boolean;
  /**
   * An AI driver means to get on: `VehicleRecovery` counts how long the vehicle does not. (The player's pedals
   * say so themselves.)
   */
  wantsOn: boolean;
}

export function emptyControls(): VehicleControls {
  return { throttle: 0, brake: 0, steer: 0, handbrake: false, allowReverse: true, wantsOn: false };
}

/**
 * Parked or held (no driver, a waiting AI driver, someone getting in or out): brakes and handbrake
 * hold the vehicle; the engine, if it runs, idles. Never reverse: with the arcade rule the held
 * brake engaged reverse gear, and reverse drove at full throttle against the handbrake (engine at
 * the limiter, one rear wheel spinning, front-wheel-drive cars backing away).
 */
export function parkedControls(out: VehicleControls): VehicleControls {
  out.throttle = 0;
  out.brake = 1;
  out.steer = 0;
  out.handbrake = true;
  out.allowReverse = false;
  out.wantsOn = false;
  return out;
}
