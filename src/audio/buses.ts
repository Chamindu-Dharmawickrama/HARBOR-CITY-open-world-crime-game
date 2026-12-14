/**
 * Mixer buses. Every sound plays on exactly one bus; each bus has its own volume and mute.
 * `world` buses fall silent while the game is paused; the radio and music duck; UI keeps playing.
 * `music` is the radio's songs and jingles, `radio` its DJs, ads and static.
 */
export const AUDIO_BUSES = ['sfx', 'vehicles', 'voice', 'radio', 'ambience', 'ui', 'music'] as const;
export type AudioBusName = (typeof AUDIO_BUSES)[number];

/** Bus index (dense, for typed-array counters). */
export const BUS_INDEX: Readonly<Record<AudioBusName, number>> = {
  sfx: 0,
  vehicles: 1,
  voice: 2,
  radio: 3,
  ambience: 4,
  ui: 5,
  music: 6,
};

export function isAudioBus(name: string): name is AudioBusName {
  return (AUDIO_BUSES as readonly string[]).includes(name);
}
