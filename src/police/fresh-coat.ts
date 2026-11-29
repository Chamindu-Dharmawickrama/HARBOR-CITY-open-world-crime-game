/** Fresh Coat respray bays. */
export const FRESH_COAT = {
  /** Drive within this radius of the bay centre (m)… */
  radius: 5.5,
  /** …slower than this (m/s). */
  maxSpeed: 6,
} as const;

export type ResprayOutcome = 'cleared' | 'resprayed' | 'seen' | 'broke';

/**
 * What a respray does: it clears the heat only when the police did not see the player pull in,
 * and it always costs the fee (no money, no paint). Without heat it is just new paint.
 */
export function resprayOutcome(
  level: number,
  seenEntering: boolean,
  money: number,
  fee: number,
): ResprayOutcome {
  if (level > 0 && seenEntering) return 'seen';
  if (money < fee) return 'broke';
  return level > 0 ? 'cleared' : 'resprayed';
}
