import type { MissionDef } from '../../missions/mission-def';
import { M01_FRESH_OFF_THE_FERRY } from './m01-fresh-off-the-ferry';
import { M02_TAILGATE } from './m02-tailgate';
import { M03_PRECIOUS_CARGO } from './m03-precious-cargo';

export { STORY_CHARACTERS } from './characters';
export { MISSION_PLACES } from './places';

/** Story missions in order. */
export const MISSIONS: readonly MissionDef[] = [M01_FRESH_OFF_THE_FERRY, M02_TAILGATE, M03_PRECIOUS_CARGO];
