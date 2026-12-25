import { clamp01 } from '../../../core/math';
import type { Traits } from './traits';

/** What people do about something they have noticed, from nothing at all to running for their lives. */
export const REACTIONS = [
  'ignore',
  'look',
  'watch',
  'film',
  'call',
  'help',
  'confront',
  'stepBack',
  'freeze',
  'hide',
  'flee',
] as const;
export type Reaction = (typeof REACTIONS)[number];

/** Reactions out of fear: they come at once, wherever somebody is. */
export const FEARFUL: ReadonlySet<Reaction> = new Set<Reaction>(['freeze', 'hide', 'flee']);

/** What a person makes of what they know (0..1 each). */
export interface Situation {
  /** How dangerous it is where they are. */
  danger: number;
  /** How much there is to see. */
  interest: number;
  /** It holds them in check: a weapon pointed at somebody. */
  cowed: number;
  /** They have already stepped back from it. */
  backedOff: boolean;
  /** They see it with their own eyes. */
  seen: boolean;
  /** Somebody is hurt, and they could get to them. */
  need: number;
  /** Somebody who can be told off: unarmed, near, and to blame. */
  blame: number;
  /** There is cover near by. */
  shelter: number;
  /** Others who already do the same about it. */
  watchers: number;
  filming: number;
  callers: number;
  helpers: number;
  confronting: number;
}

export function emptySituation(): Situation {
  return {
    danger: 0,
    cowed: 0,
    backedOff: false,
    interest: 0,
    seen: false,
    need: 0,
    blame: 0,
    shelter: 0,
    watchers: 0,
    filming: 0,
    callers: 0,
    helpers: 0,
    confronting: 0,
  };
}

/** How a reaction is weighed against the others (content data, `content/reactions.ts`). */
export interface ReactionDef {
  /** How long it takes (s). */
  readonly seconds: readonly [number, number];
  /** Clips it shows by: one of them, or as `Responses` says. */
  readonly gestures: readonly string[];
  /** So many at one place do it; for everybody after them it loses its appeal. */
  readonly room?: number;
}

export type ReactionTable = Readonly<Record<Reaction, ReactionDef>>;

/** 1 as long as there is room, falling to a third for the ones after that. */
const appeal = (others: number, room = Infinity): number =>
  others < room ? 1 : Math.max(0.33, 1 - 0.35 * (others - room + 1));

/** Highest at `middle`, gone at `middle` ± `width`. */
const around = (value: number, middle: number, width: number): number =>
  clamp01(1 - Math.abs(value - middle) / width);

/** How much sense a reaction makes for a person in a situation (about 0..1.3). */
export function appealOf(r: Reaction, s: Situation, t: Traits, table: ReactionTable): number {
  const calm = 1 - s.danger;
  const room = (others: number): number => appeal(others, table[r].room);
  switch (r) {
    case 'ignore':
      return 0.3 * calm + 0.1 * (1 - t.curious);
    case 'look':
      return (0.24 + 0.26 * s.interest) * calm;
    case 'watch':
      return s.seen ? s.interest * (0.3 + 0.7 * t.curious) * calm ** 2 * room(s.watchers) : 0;
    case 'film':
      return s.seen ? s.interest * (0.12 + 0.85 * t.curious) * calm ** 2 * room(s.filming) : 0;
    case 'call':
      // Whoever does not dare to go there calls; a fire or a crash is worth a call without anybody hurt.
      return (
        Math.max(0.75 * s.need, 0.6 * s.interest) *
        (0.35 + 0.45 * t.helpful + 0.4 * (1 - t.bold)) *
        clamp01(1.6 * calm) *
        room(s.callers)
      );
    case 'help':
      return s.need * (0.12 + 0.95 * t.helpful) * calm * room(s.helpers);
    case 'confront':
      return s.blame * (1.35 * t.bold - 0.25) * calm * room(s.confronting);
    case 'stepBack':
      return (
        around(s.danger, 0.33, 0.28) * (0.4 + 0.35 * t.nervous) * (s.backedOff ? 0.5 : 1) * (s.seen ? 1 : 0.3)
      );
    case 'freeze':
      return (s.danger ** 2 + 0.6 * s.cowed) * (0.3 + 0.85 * t.nervous);
    case 'hide':
      return s.danger * s.shelter * (0.75 + 0.45 * t.nervous);
    case 'flee':
      return clamp01((s.danger - 0.25) * 2.2) * (0.72 + 0.2 * (1 - t.bold));
  }
}
