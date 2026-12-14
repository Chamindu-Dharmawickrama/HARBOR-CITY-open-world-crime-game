import { fadeEdges, normalize } from './dsp';
import { midiToHz } from '../music/theory';

export const UI_SOUNDS = [
  'blip',
  'select',
  'back',
  'missionStart',
  'passed',
  'failed',
  'objective',
  'checkpoint',
  'heatUp',
  'heatDown',
  'cash',
  'flatline',
  'music',
] as const;
export type UiSound = (typeof UI_SOUNDS)[number];

/** [midi, start s, length s, level] notes of each cue; `wave` picks the timbre. */
const CUES: Readonly<
  Record<
    UiSound,
    { wave: 'bell' | 'soft' | 'square'; notes: readonly (readonly [number, number, number, number])[] }
  >
> = {
  blip: { wave: 'soft', notes: [[84, 0, 0.06, 0.6]] },
  select: {
    wave: 'soft',
    notes: [
      [79, 0, 0.06, 0.5],
      [86, 0.05, 0.08, 0.5],
    ],
  },
  back: {
    wave: 'soft',
    notes: [
      [84, 0, 0.06, 0.5],
      [77, 0.05, 0.08, 0.5],
    ],
  },
  missionStart: {
    wave: 'bell',
    notes: [
      [62, 0, 0.5, 0.7],
      [69, 0.12, 0.5, 0.7],
      [74, 0.24, 0.9, 0.8],
    ],
  },
  passed: {
    wave: 'bell',
    notes: [
      [67, 0, 0.3, 0.6],
      [71, 0.1, 0.3, 0.6],
      [74, 0.2, 0.3, 0.6],
      [79, 0.3, 1.2, 0.9],
      [71, 0.3, 1.2, 0.5],
      [74, 0.3, 1.2, 0.5],
    ],
  },
  failed: {
    wave: 'bell',
    notes: [
      [69, 0, 0.35, 0.7],
      [65, 0.18, 0.35, 0.7],
      [62, 0.36, 1.1, 0.8],
      [58, 0.36, 1.1, 0.5],
    ],
  },
  objective: {
    wave: 'bell',
    notes: [
      [76, 0, 0.4, 0.5],
      [83, 0.09, 0.6, 0.5],
    ],
  },
  checkpoint: {
    wave: 'bell',
    notes: [
      [72, 0, 0.3, 0.5],
      [79, 0.08, 0.3, 0.5],
      [84, 0.16, 0.5, 0.5],
    ],
  },
  heatUp: {
    wave: 'square',
    notes: [
      [81, 0, 0.09, 0.5],
      [76, 0.11, 0.09, 0.5],
      [81, 0.22, 0.09, 0.5],
      [76, 0.33, 0.12, 0.5],
    ],
  },
  heatDown: {
    wave: 'soft',
    notes: [
      [76, 0, 0.18, 0.5],
      [72, 0.16, 0.18, 0.5],
      [67, 0.32, 0.4, 0.5],
    ],
  },
  cash: {
    wave: 'bell',
    notes: [
      [88, 0, 0.25, 0.5],
      [93, 0.07, 0.5, 0.5],
    ],
  },
  flatline: {
    wave: 'soft',
    notes: [
      [83, 0, 0.08, 0.6],
      [83, 0.7, 0.08, 0.6],
      [83, 1.4, 2.4, 0.55],
    ],
  },
  /** Preview of the music volume: a chord under a short rising phrase. */
  music: {
    wave: 'soft',
    notes: [
      [57, 0, 0.9, 0.3],
      [60, 0, 0.9, 0.28],
      [64, 0, 0.9, 0.28],
      [69, 0.14, 0.22, 0.45],
      [72, 0.28, 0.22, 0.45],
      [76, 0.42, 0.55, 0.5],
    ],
  },
};

function voice(wave: 'bell' | 'soft' | 'square', hz: number, t: number, length: number): number {
  const attack = Math.min(1, t / 0.004);
  switch (wave) {
    case 'bell':
      return (
        attack *
        Math.exp(-t / (length * 0.45)) *
        (Math.sin(2 * Math.PI * hz * t) + 0.35 * Math.sin(2 * Math.PI * hz * 2.76 * t) * Math.exp(-t / 0.08))
      );
    case 'soft': {
      const release = t > length ? Math.exp(-(t - length) / 0.015) : 1;
      return attack * release * (Math.sin(2 * Math.PI * hz * t) + 0.2 * Math.sin(4 * Math.PI * hz * t));
    }
    case 'square': {
      const release = t > length ? Math.exp(-(t - length) / 0.01) : 1;
      let y = 0;
      for (let h = 1; h <= 7; h += 2) y += Math.sin(2 * Math.PI * hz * h * t) / h;
      return attack * release * y * 0.8;
    }
  }
}

/** Renders a UI cue (deterministic, no randomness). */
export function renderUiSound(kind: UiSound, sampleRate: number): Float32Array {
  const cue = CUES[kind];
  let end = 0;
  for (const [, start, length] of cue.notes)
    end = Math.max(end, start + length * (cue.wave === 'bell' ? 2.2 : 1.3) + 0.05);
  const out = new Float32Array(Math.ceil(end * sampleRate));
  for (const [midi, start, length, level] of cue.notes) {
    const hz = midiToHz(midi);
    const s = Math.floor(start * sampleRate);
    for (let i = s; i < out.length; i++) out[i] += voice(cue.wave, hz, (i - s) / sampleRate, length) * level;
  }
  return fadeEdges(normalize(out, 0.7), sampleRate);
}
