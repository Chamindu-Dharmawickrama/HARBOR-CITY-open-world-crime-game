/**
 * Mixer buses. Every sound plays on exactly one bus; each bus has its own volume and mute.
 * `world` buses fall silent while the game is paused; the radio ducks; UI keeps playing.
 */
export const AUDIO_BUSES = ['sfx', 'vehicles', 'voice', 'radio', 'ambience', 'ui'] as const;
export type AudioBusName = (typeof AUDIO_BUSES)[number];

/** Bus index (dense, for typed-array counters). */
export const BUS_INDEX: Readonly<Record<AudioBusName, number>> = {
  sfx: 0,
  vehicles: 1,
  voice: 2,
  radio: 3,
  ambience: 4,
  ui: 5,
};

export function isAudioBus(name: string): name is AudioBusName {
  return (AUDIO_BUSES as readonly string[]).includes(name);
}
