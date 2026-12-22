import type { HornKind } from '../audio/synth/call-sounds';
import type { EngineSoundProfile } from '../audio/synth/engine-model';
import type { GunshotRecipe } from '../audio/synth/weapon-sounds';
import type { VoiceProfile } from '../audio/voice/babble';
import type { VehicleClass } from '../vehicles/vehicle-def';

/** Mixer, voice and range tuning for the game's audio. */
export const AUDIO_TUNING = {
  /** Positional one-shots at once (priority limiter cap). */
  voices: 32,
  /** Vehicles with a full engine synth voice (the rest share the traffic bed). */
  engineVoices: 5,
  sirenVoices: 3,
  /** HRTF panning within this distance (m). */
  hrtfDistance: 12,
  /** Running vehicles inside this range feed the traffic bed (m). */
  bedRange: 260,
  /** Bullet impacts farther than this are not heard (m). */
  impactRange: 70,
  /** Bullets passing closer than this to the listener whizz (m). */
  whizzRange: 3,
  /** Gunshot audible range (m). */
  gunshotRange: 650,
  explosionRange: 1600,
  /** NPC footsteps are heard inside this range (m) for at most this many NPCs. */
  footstepRange: 16,
  footstepNpcs: 6,
  /** Footstep level by gait (× each sound's own loudness); NPC steps are scaled by `npc`. */
  footstepGain: { walk: 0.7, run: 0.95, sprint: 1.1, crouch: 0.35, swim: 0.65, npc: 0.55 },
  /** Ground speeds (m/s): no steps below `min`, the running set from `run`, sprint level from `sprint`. */
  footstepSpeeds: { min: 0.35, run: 3.2, sprint: 6 },
  /** Share of NPCs in hard-soled shoes (leather, heels); the player wears trainers. */
  hardSoles: 0.4,
  /**
   * Story dialogue: clip gain on the voice bus; a speaker farther than `phoneDistance` (m), or
   * not in the scene, is heard over the phone; the radio's music and talk while someone speaks.
   */
  dialogue: { gain: 1, phoneDistance: 30, radioMusic: 0.25, radioTalk: 0 },
} as const;

/** Default mix per settings channel (0..1). */
export const AUDIO_DEFAULT_VOLUMES = {
  master: 0.8,
  music: 0.65,
  sfx: 1,
  vehicles: 0.9,
  voice: 1,
  radio: 0.65,
  ambience: 0.8,
  ui: 0.7,
} as const;

const car = (p: Partial<EngineSoundProfile>): EngineSoundProfile => ({
  cylinders: 4,
  strokes: 4,
  uneven: 0,
  exhaustHz: 120,
  intake: 0.3,
  rough: 0.08,
  diesel: 0,
  crackle: 0.05,
  level: 0.85,
  ...p,
});

/** How each class of vehicle sounds (cylinders, firing order, exhaust, intake, diesel). */
export const ENGINE_SOUNDS: Readonly<Record<VehicleClass, EngineSoundProfile>> = {
  compact: car({ exhaustHz: 145, intake: 0.38, level: 0.75 }),
  sedan: car({ exhaustHz: 118, intake: 0.28 }),
  taxi: car({ exhaustHz: 112, rough: 0.14, level: 0.82 }),
  sports: car({ cylinders: 6, exhaustHz: 175, intake: 0.62, crackle: 0.55, level: 1.05 }),
  muscle: car({
    cylinders: 8,
    uneven: 0.55,
    exhaustHz: 92,
    intake: 0.5,
    rough: 0.12,
    crackle: 0.35,
    level: 1.15,
  }),
  pickup: car({ cylinders: 8, uneven: 0.4, exhaustHz: 86, intake: 0.35, rough: 0.12, level: 1.0 }),
  van: car({ exhaustHz: 98, diesel: 0.6, rough: 0.16, crackle: 0, level: 0.9 }),
  bus: car({ cylinders: 6, exhaustHz: 68, diesel: 0.9, rough: 0.14, intake: 0.4, crackle: 0, level: 1.1 }),
  motorbike: car({ cylinders: 2, uneven: 0.6, exhaustHz: 160, intake: 0.5, crackle: 0.45, level: 1.0 }),
  police: car({ cylinders: 8, uneven: 0.3, exhaustHz: 104, intake: 0.45, crackle: 0.2, level: 1.08 }),
  ambulance: car({ cylinders: 8, exhaustHz: 84, diesel: 0.5, crackle: 0, level: 1.02 }),
  swat: car({ cylinders: 8, exhaustHz: 78, diesel: 0.7, intake: 0.4, crackle: 0, level: 1.12 }),
  armored: car({ cylinders: 6, exhaustHz: 72, diesel: 0.9, rough: 0.18, crackle: 0, level: 1.12 }),
  speedboat: car({ cylinders: 8, uneven: 0.3, exhaustHz: 88, intake: 0.42, crackle: 0.15, level: 1.1 }),
  policeBoat: car({ cylinders: 8, exhaustHz: 78, diesel: 0.45, crackle: 0, level: 1.1 }),
};

/** Horn voice per class. */
export const HORNS: Readonly<Record<VehicleClass, HornKind>> = {
  compact: 'car',
  sedan: 'car',
  taxi: 'car',
  sports: 'car',
  muscle: 'car',
  pickup: 'truck',
  van: 'truck',
  bus: 'truck',
  motorbike: 'bike',
  police: 'car',
  ambulance: 'truck',
  swat: 'truck',
  armored: 'truck',
  speedboat: 'truck',
  policeBoat: 'truck',
};

/** Gunshot recipe per firearm (weapon ids from content/weapons.ts; melee and thrown have none). */
export const GUNSHOTS: Readonly<Record<string, GunshotRecipe>> = {
  pistol: { crack: 0.2, body: 1150, punch: 0.5, tail: 0.35, brightness: 4200, mech: 0.4 },
  smg: { crack: 0.25, body: 1350, punch: 0.35, tail: 0.3, brightness: 4600, mech: 0.3 },
  shotgun: { crack: 0.1, body: 620, punch: 1, tail: 0.6, brightness: 2600, mech: 0.6 },
  rifle: { crack: 0.8, body: 900, punch: 0.7, tail: 0.55, brightness: 5200, mech: 0.35 },
  sniper: { crack: 1, body: 720, punch: 0.9, tail: 0.9, brightness: 5600, mech: 0.7 },
};

/**
 * Babble voice tweaks for the story cast (anyone else gets a voice derived from their id). Only
 * heard for a line that has no rendered clip yet (see `content/voice-cast.ts`).
 */
export const CHARACTER_VOICES: Readonly<Record<string, Partial<VoiceProfile>>> = {
  cass: { pitch: 150, formant: 1.05, rate: 5.2, breath: 0.12, range: 4.5 },
  dez: { pitch: 96, formant: 0.93, rate: 4.6, breath: 0.18, range: 3.5 },
  marla: { pitch: 188, formant: 1.14, rate: 5.3, breath: 0.24, range: 5.5 },
  nico: { pitch: 128, formant: 1.0, rate: 6.0, breath: 0.08, range: 6 },
  benny: { pitch: 104, formant: 0.95, rate: 4.9, breath: 0.3, range: 4 },
};
