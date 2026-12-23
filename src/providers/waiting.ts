// A turn that has not shown a cloud task yet.
import type { Observation } from '../core/provider'
import { asksPerson } from '../core/screen'
import type { TaskRecord } from '../core/types'
import type { RunView } from './runs'

/** A slow shell profile can delay a terminal; after this the launcher is not coming. */
export const LAUNCH_DEADLINE_MS = 90_000

/** The turn is still being started after this time. */
export function isLate(task: TaskRecord, now: number): boolean {
  return task.status === 'starting' && now - (task.startedAt ?? task.updatedAt) >= LAUNCH_DEADLINE_MS
}

/**
 * Undefined while the launcher may still come. After the deadline the text is taken back: if that
 * works, nothing was sent and the task failed; if the launcher took it first, the outcome is unknown.
 */
export function neverPickedUp(task: TaskRecord, run: RunView, now: number, withdraw: () => boolean): Observation | undefined {
  if (!isLate(task, now)) return undefined
  return run.hasText && withdraw()
    ? { status: 'failed', code: 'launcher_silent' }
    : { status: 'unknown', code: 'launch_unclear' }
}

/** A CLI that runs in a terminal without a cloud task: it asks for something, or most likely waits for the person. */
export function waitsInTerminal(task: TaskRecord, rows: readonly string[], now: number): Observation | undefined {
  const asks = asksPerson(rows)
  if (asks !== undefined) return { status: 'needs_input', code: 'terminal_asks', detail: asks }
  return isLate(task, now) ? { status: 'needs_input', code: 'cli_waits' } : undefined
}
