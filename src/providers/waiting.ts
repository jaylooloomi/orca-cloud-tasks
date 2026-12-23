// A turn that has not shown a cloud task yet.
import type { Observation } from '../core/provider'
import { since } from '../core/schedule'
import type { TaskRecord } from '../core/types'

/** A slow shell profile can delay a terminal; after this the launcher is not coming. */
export const LAUNCH_DEADLINE_MS = 90_000

/** The turn is still being started after this time. */
export function isLate(task: TaskRecord, now: number): boolean {
  return task.status === 'starting' && since(task.startedAt ?? task.updatedAt, now) >= LAUNCH_DEADLINE_MS
}

/**
 * Undefined while the launcher may still come. After the deadline the text is taken back: if that
 * works, nothing was sent and the task failed; if the launcher took it first, the outcome is unknown.
 */
export function neverPickedUp(task: TaskRecord, now: number, withdraw: () => boolean): Observation | undefined {
  if (!isLate(task, now)) return undefined
  return withdraw() ? { status: 'failed', code: 'launcher_silent' } : { status: 'unknown', code: 'launch_unclear' }
}

