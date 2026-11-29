/** Kinds of crime the player can commit (definitions in src/content/crimes.ts). */
export type CrimeId =
  | 'assault'
  | 'shotsFired'
  | 'shooting'
  | 'murder'
  | 'carTheft'
  | 'carjacking'
  | 'hitAndRun'
  | 'vehicularHomicide'
  | 'explosion'
  | 'arson'
  | 'assaultOfficer'
  | 'officerDown'
  | 'evading';

/** One entry of the crime catalogue. */
export interface CrimeDef {
  readonly id: CrimeId;
  /** Shown in the HUD when it is reported. */
  readonly label: string;
  /** Heat added when witnessed (see police/wanted.ts for the level thresholds). */
  readonly heat: number;
  /** Witnessed, it puts the player at no less than this level. */
  readonly minLevel: number;
  /**
   * Loud crimes (gunshots, blasts) make people look: any witness with a line of sight counts,
   * whichever way it was facing. Quiet ones must happen in front of the witness.
   */
  readonly loud: boolean;
}
