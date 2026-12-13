import type { MissionDef } from '../../missions/mission-def';
import { M01_FRESH_OFF_THE_FERRY } from './m01-fresh-off-the-ferry';
import { M02_TAILGATE } from './m02-tailgate';
import { M03_PRECIOUS_CARGO } from './m03-precious-cargo';
import { M04_NIGHT_SHIFT } from './m04-night-shift';
import { M05_WHEELMAN } from './m05-wheelman';
import { M06_RIPTIDE } from './m06-riptide';
import { M07_CLEAN_SHOT } from './m07-clean-shot';
import { M08_HIGH_RISE } from './m08-high-rise';
import { M09_DOUBLE_CROSS } from './m09-double-cross';
import { M10_HARBOR_LIGHTS } from './m10-harbor-lights';

export { STORY_CHARACTERS } from './characters';
export { MISSION_PLACES } from './places';

/** Story missions in order. */
export const MISSIONS: readonly MissionDef[] = [
  M01_FRESH_OFF_THE_FERRY,
  M02_TAILGATE,
  M03_PRECIOUS_CARGO,
  M04_NIGHT_SHIFT,
  M05_WHEELMAN,
  M06_RIPTIDE,
  M07_CLEAN_SHOT,
  M08_HIGH_RISE,
  M09_DOUBLE_CROSS,
  M10_HARBOR_LIGHTS,
];

/** The end card after the last story mission. */
export const STORY_ENDING = {
  title: 'HARBOR CITY',
  subtitle: 'STORY COMPLETE',
  epilogue:
    "Krane's tower is dark and Halloran has left town. Cass came off the ferry with nothing; now the whole harbor knows the name.",
  freeRoam:
    'The city is still yours: fares, deliveries, Night Watch, street races, Mayhem, the Export Board and every Stash you have not found yet.',
} as const;
