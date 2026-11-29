import type { CrimeDef, CrimeId } from '../police/crime-def';

/**
 * The crime catalogue: heat per witnessed crime (level thresholds in police/wanted.ts — 1 heat
 * is level 1, 100 level 2, 250 level 3, 500 level 4, 900 level 5, 1500 level 6).
 */
export const CRIMES: readonly CrimeDef[] = [
  { id: 'assault', label: 'Assault', heat: 15, minLevel: 1, loud: false },
  { id: 'shotsFired', label: 'Shots fired', heat: 20, minLevel: 1, loud: true },
  { id: 'shooting', label: 'Shooting', heat: 45, minLevel: 1, loud: true },
  { id: 'murder', label: 'Murder', heat: 90, minLevel: 2, loud: false },
  { id: 'carTheft', label: 'Car theft', heat: 20, minLevel: 1, loud: false },
  { id: 'carjacking', label: 'Carjacking', heat: 35, minLevel: 1, loud: false },
  { id: 'hitAndRun', label: 'Hit and run', heat: 25, minLevel: 1, loud: false },
  { id: 'vehicularHomicide', label: 'Vehicular homicide', heat: 80, minLevel: 2, loud: false },
  { id: 'explosion', label: 'Explosion', heat: 60, minLevel: 2, loud: true },
  { id: 'arson', label: 'Arson', heat: 40, minLevel: 1, loud: false },
  { id: 'assaultOfficer', label: 'Assaulting an officer', heat: 110, minLevel: 2, loud: false },
  { id: 'officerDown', label: 'Officer down', heat: 220, minLevel: 3, loud: false },
  { id: 'evading', label: 'Evading the police', heat: 70, minLevel: 1, loud: false },
];

export function crimeById(id: CrimeId): CrimeDef {
  const def = CRIMES.find((c) => c.id === id);
  if (!def) throw new Error(`unknown crime ${id}`);
  return def;
}
