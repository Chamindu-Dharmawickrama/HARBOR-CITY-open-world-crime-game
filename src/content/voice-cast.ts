/**
 * Who speaks with which voice. Every scripted line (missions, radio DJs, idents, ads) is rendered
 * offline by `npm run voices` with Kokoro-82M (Apache-2.0) stock voices and shipped as audio files;
 * the game never synthesises speech at run time. A voice may blend a second stock voice into the
 * first to make a new one. Changing an entry marks that speaker's lines stale (the voice coverage
 * test fails) until they are rendered again.
 *
 * Voice ids: `af_`/`am_` American English female/male, `bf_`/`bm_` British English. Kokoro's
 * own quality grades: af_heart A, af_bella A-, af_nicole and bf_emma B-, am_fenrir/am_michael/
 * am_puck/af_sarah C+, bm_george/bm_fable C, the rest D. Story parts with many lines get the
 * better voices; voices follow the characters' bodies in `content/missions/characters.ts`.
 */
export interface VoiceCastEntry {
  /** Kokoro voice id. */
  readonly voice: string;
  /** A second voice blended in: `share` 0..1 of the style comes from it. */
  readonly blend?: { readonly voice: string; readonly share: number };
  /** Speaking rate (1 = the voice's own). */
  readonly speed: number;
}

/** Speaker ids: story character ids, `dj:<station id>`, `announcer:<station id>`. */
export const VOICE_CAST: Readonly<Record<string, VoiceCastEntry>> = {
  // ---- story ----------------------------------------------------------------------------------
  cass: { voice: 'am_puck', speed: 1 },
  dez: { voice: 'am_michael', speed: 1.02 },
  marla: { voice: 'af_heart', speed: 0.95 },
  nico: { voice: 'bm_fable', speed: 1.12 },
  // Soft and precise: he is never the one who raises his voice.
  brack: { voice: 'bm_lewis', blend: { voice: 'bm_george', share: 0.4 }, speed: 0.96 },
  lyle: { voice: 'am_adam', speed: 0.94 },
  ned: { voice: 'am_liam', speed: 1.04 },
  vendor: { voice: 'af_sarah', speed: 1 },
  benny: { voice: 'bm_george', speed: 0.95 },
  teo: { voice: 'am_fenrir', speed: 0.92 },
  jules: { voice: 'am_echo', speed: 1.02 },
  pike: { voice: 'am_onyx', speed: 1 },
  vesna: { voice: 'af_bella', speed: 1.05 },
  ruth: { voice: 'bf_emma', speed: 0.97 },
  fenn: { voice: 'bm_daniel', speed: 1 },
  // ---- radio ----------------------------------------------------------------------------------
  'dj:neon': { voice: 'am_puck', blend: { voice: 'am_fenrir', share: 0.45 }, speed: 1.04 },
  'dj:driftwood': { voice: 'af_nicole', speed: 0.94 },
  // Deep and slow; am_onyx reads short names far more clearly than the British voices tried (a
  // quarter of bm_lewis keeps the DJ apart from Pike, who also speaks with am_onyx).
  'dj:deepharbor': { voice: 'am_onyx', blend: { voice: 'bm_lewis', share: 0.25 }, speed: 0.9 },
  'announcer:neon': { voice: 'am_michael', speed: 1.08 },
  'announcer:driftwood': { voice: 'af_sarah', speed: 1.02 },
  'announcer:deepharbor': { voice: 'am_fenrir', speed: 1.05 },
};
