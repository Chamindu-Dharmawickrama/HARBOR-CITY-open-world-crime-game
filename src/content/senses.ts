import type { StimulusTable } from '../ai/senses/stimulus';

/**
 * What people on the street can notice. Loudness and view are distances in metres in the open and in daylight;
 * threat and interest say how much danger there is and how much there is to see (0..1).
 */
export const STIMULI: StimulusTable = {
  shot: { loudness: 110, visible: 45, threat: 1, reach: 60, interest: 0.3, lasts: 1, height: 0 },
  explosion: {
    loudness: 220,
    visible: 150,
    glows: true,
    threat: 1,
    reach: 75,
    interest: 0.8,
    lasts: 3,
    height: 1,
  },
  /** The wrecks stay a sight after the noise. */
  crash: { loudness: 90, visible: 60, threat: 0.45, reach: 9, interest: 0.85, lasts: 25, height: 0.4 },
  /** Two cars that touched: a sound that turns heads. */
  bump: { loudness: 22, visible: 25, threat: 0.05, reach: 4, interest: 0.2, lasts: 2, height: 0.4 },
  /** Somebody is run over. */
  struck: { loudness: 25, visible: 50, threat: 0.3, reach: 12, interest: 0.8, lasts: 3, height: 0.8 },
  fight: { loudness: 14, visible: 35, threat: 0.35, reach: 10, interest: 0.7, lasts: 3, height: 1.2 },
  horn: { loudness: 45, visible: 25, threat: 0.1, reach: 6, interest: 0.12, lasts: 1, height: 1 },
  /** A firearm in the hand; `strength` tells whether it is pointed at somebody. */
  gun: {
    loudness: 0,
    visible: 40,
    threat: 0.85,
    reach: 30,
    cows: 0.9,
    interest: 0.3,
    lasts: 0.6,
    height: 1.3,
  },
  fire: {
    loudness: 14,
    visible: 80,
    glows: true,
    threat: 0.55,
    reach: 11,
    interest: 0.8,
    lasts: 0.6,
    height: 0.8,
  },
  /** Somebody hurt calls for help. */
  cry: { loudness: 30, visible: 0, threat: 0.05, reach: 3, interest: 0.75, lasts: 0.6, height: 0.4 },
  body: { loudness: 0, visible: 28, threat: 0.2, reach: 4, interest: 0.7, lasts: 0.6, height: 0.3 },
};
