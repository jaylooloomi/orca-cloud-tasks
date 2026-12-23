// Concurrency rules as pure functions. The worker decides what to start; this decides whether it may.
import { isLive } from './state'
import type { TaskRecord } from './types'

export const DEFAULT_MAX_LIVE = 2
export const MIN_MAX_LIVE = 1
export const MAX_MAX_LIVE = 4

export function clampMaxLive(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) return DEFAULT_MAX_LIVE
  return Math.min(MAX_MAX_LIVE, Math.max(MIN_MAX_LIVE, value))
}

export function liveCount(tasks: readonly TaskRecord[]): number {
  return tasks.filter((t) => isLive(t.status)).length
}

/** The oldest confirmed task still waiting for a slot, or undefined. */
export function nextQueued(tasks: readonly TaskRecord[], maxLive: number): TaskRecord | undefined {
  if (liveCount(tasks) >= maxLive) return undefined
  return tasks
    .filter((t) => t.status === 'pending' && t.queued)
    .sort((a, b) => a.createdAt - b.createdAt)[0]
}
