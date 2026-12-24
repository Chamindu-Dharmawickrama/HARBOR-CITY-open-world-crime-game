import { Clip, type ClipDef } from './clip';
import { synthesizeFigure, type FigureSpec } from './figure';
import { synthesizeGait, type GaitSpec } from './gait';
import { synthesizeArmPose, synthesizeStance, type ArmPoseSpec, type StanceSpec } from './stance';

/** Clips built from specs at load (synthesised with IK rather than keyed). */
export interface ProceduralMotion {
  gaits: readonly GaitSpec[];
  stances: readonly StanceSpec[];
  armPoses: readonly ArmPoseSpec[];
  figures?: readonly FigureSpec[];
}

/** Clips from authored definitions plus the synthesised gaits, stances and idle arm poses. */
export function buildClipLibrary(
  defs: readonly ClipDef[],
  procedural: ProceduralMotion = { gaits: [], stances: [], armPoses: [] },
): Record<string, Clip> {
  const lib: Record<string, Clip> = {};
  const synthesised = [
    ...procedural.gaits.map((g) => synthesizeGait(g).clip),
    ...procedural.stances.map((s) => synthesizeStance(s).clip),
    ...procedural.armPoses.map((a) => synthesizeArmPose(a).clip),
    ...(procedural.figures ?? []).map((f) => synthesizeFigure(f).clip),
  ];
  for (const def of [...defs, ...synthesised]) {
    if (lib[def.name]) throw new Error(`Duplicate clip ${def.name}`);
    lib[def.name] = new Clip(def);
  }
  return lib;
}
