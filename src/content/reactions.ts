import type { ReactionTable } from '../ai/pedestrians/mind/reactions';

/** How long people do what about something they have noticed, and how many of them at one place. */
export const REACTION_TABLE: ReactionTable = {
  ignore: { seconds: [0, 0] },
  look: { seconds: [1.5, 4] },
  watch: { seconds: [6, 16], room: 7 },
  film: { seconds: [8, 18], room: 3 },
  call: { seconds: [7, 12], room: 2 },
  help: { seconds: [10, 18], room: 2 },
  confront: { seconds: [4, 8], room: 1 },
  stepBack: { seconds: [1.6, 3] },
  freeze: { seconds: [1.5, 3.5] },
  hide: { seconds: [7, 14] },
  flee: { seconds: [10, 15] },
};
