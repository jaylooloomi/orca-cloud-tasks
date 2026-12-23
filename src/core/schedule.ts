// When a Claude session is checked again. Each check costs a little quota, so the gaps grow and the
// checks stop after a while; the person can always check by hand.
const MINUTE = 60_000
const DELAYS = [1, 1.5, 2, 3, 4, 6, 8, 10].map((m) => m * MINUTE)

/** About three and a half hours in total. */
export const MAX_CHECKS = 24
/** Checks that could not be read in a row before the automatic ones stop. */
export const MAX_FAILURES = 3

export function delayAfter(checksMade: number): number {
  return DELAYS[Math.min(checksMade, DELAYS.length - 1)]!
}
