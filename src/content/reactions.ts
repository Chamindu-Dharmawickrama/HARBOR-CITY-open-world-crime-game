import type { ReactionTable } from '../ai/pedestrians/mind/reactions';

/**
 * How long people do what about something they have noticed, how it shows, and how many of them at one place do it.
 * Whoever ignores a thing glances at it, and that is all.
 */
export const REACTION_TABLE: ReactionTable = {
  ignore: { seconds: [0, 0], gestures: [] },
  look: { seconds: [1.5, 4], gestures: ['peer'] },
  watch: { seconds: [6, 16], room: 7, gestures: ['dismay', 'peer', 'handsOnHead'] },
  film: { seconds: [8, 18], room: 3, gestures: ['film'] },
  // On the phone first; then they wave others over.
  call: { seconds: [7, 12], room: 2, gestures: ['phone', 'wave'] },
  // Beside whoever lies there, helping them up, and calling people out of a wreck.
  help: { seconds: [10, 18], room: 2, gestures: ['examine', 'helpUp', 'beckon'] },
  // In turns.
  confront: { seconds: [4, 8], room: 1, gestures: ['argue', 'point'] },
  stepBack: { seconds: [1.6, 3], gestures: ['ward'] },
  freeze: { seconds: [1.5, 3.5], gestures: ['startle'] },
  hide: { seconds: [7, 14], gestures: ['duck'] },
  // Running, with a look over the shoulder; in safety they get their breath back.
  flee: { seconds: [10, 15], gestures: ['glanceBack', 'pant'] },
};
