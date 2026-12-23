// Concurrency rules as pure functions. The worker decides what to start; this decides whether it may.
import { MAX_FAILURES } from './schedule'
import { isLive } from './state'
import type { TaskRecord } from './types'

export const DEFAULT_MAX_LIVE = 2
export const MIN_MAX_LIVE = 1
export const MAX_MAX_LIVE = 4

export function clampMaxLive(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) return DEFAULT_MAX_LIVE
  return Math.min(MAX_MAX_LIVE, Math.max(MIN_MAX_LIVE, value))
}

/**
 * Whether a task takes one of the slots: it is live, or it is looked at again soon because its state could
 * not be read once or twice, or because another turn may be beginning. A task that only hides for a moment
 * must not let another one start.
 */
export function holdsSlot({ status, checks, evidence }: TaskRecord): boolean {
  if (isLive(status)) return true
  if (status !== 'unknown' || checks?.nextAt === undefined) return false
  return (checks.failures > 0 && checks.failures < MAX_FAILURES) || evidence.at(-1)?.code === 'claude_unclear_end'
}

export function liveCount(tasks: readonly TaskRecord[]): number {
  return tasks.filter(holdsSlot).length
}

/** The oldest confirmed task still waiting for a slot, or undefined. */
export function nextQueued(tasks: readonly TaskRecord[], maxLive: number): TaskRecord | undefined {
  if (liveCount(tasks) >= maxLive) return undefined
  return tasks
    .filter((t) => t.status === 'pending' && t.queued)
    .sort((a, b) => a.createdAt - b.createdAt)[0]
}
