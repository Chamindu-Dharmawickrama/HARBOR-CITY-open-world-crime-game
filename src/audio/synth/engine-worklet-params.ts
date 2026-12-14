/** Name and parameters of the engine AudioWorklet (shared by the processor and the main thread). */
export const ENGINE_PROCESSOR = 'harbor-engine';

/** [name, default, min, max] of each k-rate AudioParam. */
export const ENGINE_PARAMS = [
  ['rpm', 800, 0, 12000],
  ['cylinders', 4, 1, 12],
  ['strokes', 4, 2, 4],
  ['uneven', 0, 0, 1],
  ['exhaustHz', 120, 20, 2000],
  ['intake', 0.3, 0, 1],
  ['rough', 0.1, 0, 1],
  ['diesel', 0, 0, 1],
  ['crackle', 0, 0, 1],
  ['throttle', 0, 0, 1],
  ['load', 0, 0, 1],
  ['whine', 0, 0, 1],
  ['level', 0, 0, 2],
] as const;

export type EngineParamName = (typeof ENGINE_PARAMS)[number][0];
