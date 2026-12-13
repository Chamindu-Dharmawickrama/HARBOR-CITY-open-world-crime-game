import { Rng } from '../core/rng';

/** A model the dock crane takes, what it is worth, and its paint options. */
export interface ExportModel {
  readonly id: string;
  readonly value: number;
  readonly colours: readonly number[];
}

/** One line of the board: a model, a paint colour (or any) and the payout. */
export interface ExportWant {
  readonly model: string;
  /** Wanted paint (null: any colour). */
  readonly colour: number | null;
  readonly payout: number;
  done: boolean;
}

export const EXPORT = {
  /** Lines on the board per round. */
  slots: 4,
  /** Share of lines that want a particular colour, and what the colour adds. */
  colourChance: 0.5,
  colourBonus: 1.25,
  /** A delivered car must be at least this healthy (engine) to be accepted. */
  minHealth: 0.35,
} as const;

/**
 * The Export Board at the dock crane: a seeded list of cars wanted this round. Deliver a matching
 * car (model, and colour where asked) to the crane for its payout; when every line is done a new
 * round is posted. Pure: the round and the done lines are all that is saved.
 */
export class ExportBoard {
  round = 0;
  delivered = 0;
  wants: ExportWant[] = [];

  constructor(
    private readonly models: readonly ExportModel[],
    private readonly seed: number,
  ) {
    this.wants = this.post(0);
  }

  /** The open line a car of this model and paint fills (-1: none). Colour lines are tried first. */
  match(model: string, colour: number): number {
    let any = -1;
    for (let i = 0; i < this.wants.length; i++) {
      const w = this.wants[i];
      if (w.done || w.model !== model) continue;
      if (w.colour === colour) return i;
      if (w.colour === null && any < 0) any = i;
    }
    return any;
  }

  /** Marks a line done; returns its payout. A finished board posts the next round. */
  deliver(index: number): number {
    const w = this.wants[index];
    if (!w || w.done) return 0;
    w.done = true;
    this.delivered++;
    if (this.wants.every((x) => x.done)) {
      this.round++;
      this.wants = this.post(this.round);
    }
    return w.payout;
  }

  /** Back to a saved state. */
  restore(round: number, doneMask: number, delivered: number): void {
    this.round = Math.max(0, Math.floor(round));
    this.delivered = Math.max(0, Math.floor(delivered));
    this.wants = this.post(this.round);
    this.wants.forEach((w, i) => (w.done = (doneMask & (1 << i)) !== 0));
  }

  /** Done lines as a bitmask (saves). */
  get doneMask(): number {
    let m = 0;
    this.wants.forEach((w, i) => {
      if (w.done) m |= 1 << i;
    });
    return m;
  }

  private post(round: number): ExportWant[] {
    const rng = new Rng(`${this.seed}:export:${round}`);
    const pool = [...this.models];
    const out: ExportWant[] = [];
    for (let i = 0; i < EXPORT.slots && pool.length > 0; i++) {
      const m = pool.splice(rng.int(0, pool.length), 1)[0];
      const colour =
        m.colours.length > 0 && rng.chance(EXPORT.colourChance)
          ? m.colours[rng.int(0, m.colours.length)]
          : null;
      const payout = Math.round((m.value * (colour === null ? 1 : EXPORT.colourBonus)) / 10) * 10;
      out.push({ model: m.id, colour, payout, done: false });
    }
    return out;
  }
}

const COLOUR_NAMES: readonly (readonly [string, number, number, number])[] = [
  ['white', 240, 240, 240],
  ['silver', 180, 184, 190],
  ['grey', 110, 114, 120],
  ['black', 20, 20, 22],
  ['red', 200, 20, 40],
  ['maroon', 110, 20, 30],
  ['orange', 230, 120, 30],
  ['yellow', 230, 200, 40],
  ['green', 40, 140, 60],
  ['teal', 30, 130, 130],
  ['blue', 20, 70, 160],
  ['navy', 20, 30, 70],
  ['purple', 100, 40, 130],
  ['brown', 110, 70, 40],
  ['beige', 220, 205, 170],
];

/** A plain colour name for a paint (0xRRGGBB): the nearest of a short list. */
export function colourName(hex: number): string {
  const r = (hex >> 16) & 255;
  const g = (hex >> 8) & 255;
  const b = hex & 255;
  let best = 'grey';
  let bestD = Infinity;
  for (const [name, cr, cg, cb] of COLOUR_NAMES) {
    const d = (r - cr) ** 2 + (g - cg) ** 2 + (b - cb) ** 2;
    if (d < bestD) {
      bestD = d;
      best = name;
    }
  }
  return best;
}
