// Time: how long ago something was, and when a Claude session is checked again. Each check costs a
// little quota, so the gaps grow and the automatic ones end after a while; the person can always check by hand.
const MINUTE = 60_000
const DELAYS = [1, 1.5, 2, 3, 4, 6, 8, 10].map((m) => m * MINUTE)
const RARELY = 60 * MINUTE

/** After the clock was set back, a stored time lies in the future. As far away as that counts as long ago. */
export function since(then: number, now: number): number {
  return Math.abs(now - then)
}

/** Automatic checks for one task: about three and a half hours, when all of them can be read. */
export const MAX_CHECKS = 24
/** After this many checks in a row that could not be read, the next ones come about every hour. */
export const MAX_FAILURES = 3

/** Time until the next automatic check, after `made` of them. */
export function delayAfter(made: number, failures = 0): number {
  return failures >= MAX_FAILURES ? RARELY : DELAYS[Math.min(made, DELAYS.length - 1)]!
}

/** No check is planned more than an hour ahead: a later time was stored before the clock was set back. */
export function isDue(at: number, now: number): boolean {
  return at <= now || at > now + RARELY
}
