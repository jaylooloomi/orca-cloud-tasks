// Looks that find nothing to say. A task must not hold its slot for ever because of that.
import type { Observation } from '../core/provider'
import { since } from '../core/schedule'
import { isLive } from '../core/state'
import type { ReasonCode, TaskRecord } from '../core/types'
import type { RunView } from './runs'

/** A slow shell profile can delay a terminal; after this the launcher is not coming. */
export const LAUNCH_DEADLINE_MS = 90_000

/** The turn is still being started after this time. */
export function isLate(task: TaskRecord, now: number): boolean {
  return task.status === 'starting' && since(task.startedAt ?? task.updatedAt, now) >= LAUNCH_DEADLINE_MS
}

/**
 * There is no record of a launcher. A task that has got further than its start had one, so its files have been
 * deleted, and nobody will find out here how it goes on.
 *
 * For a task that is starting: undefined while the launcher may still come. After the deadline the text is taken
 * back: if that works, nothing was sent and the task failed; if the launcher took it first, the outcome is unknown.
 * `node`: whether the plugin finds Node itself. A terminal can have another PATH, so this only explains.
 */
export function withoutLauncher(task: TaskRecord, now: number, run: RunView, withdraw: () => boolean, node = true): Observation | undefined {
  if (task.status !== 'starting') return isLive(task.status) && !run.unread ? { status: 'unknown', code: 'files_deleted' } : undefined
  if (!isLate(task, now)) return undefined
  if (!withdraw()) return { status: 'unknown', code: 'launch_unclear' }
  return { status: 'failed', code: node ? 'launcher_silent' : 'node_missing' }
}

/** For how long there was nothing to say about tasks that count as running or waiting for the person. */
export class Silence {
  private readonly from = new Map<string, number>()

  restore(id: string, since: number | undefined): void {
    if (since !== undefined && Number.isSafeInteger(since) && since > 0 && since <= Date.now()) this.from.set(id, since)
    else this.from.delete(id)
  }

  checkpoint(id: string) { return this.from.get(id) }

  /** What the task becomes when it has lasted too long. The computer has to be awake for that time. */
  after(task: TaskRecord, now: number, awakeSince: number, code: ReasonCode): Observation | undefined {
    if (task.status === 'starting') return isLate(task, now) ? { status: 'unknown', code } : undefined
    // One that is unknown keeps its reason, which says more.
    if (!isLive(task.status)) return undefined
    const from = this.from.get(task.id) ?? now
    this.from.set(task.id, from)
    return Math.min(since(from, now), since(awakeSince, now)) >= LAUNCH_DEADLINE_MS ? { status: 'unknown', code } : undefined
  }

  /** There was something to say, or the task is gone. */
  end(taskId: string): void {
    this.from.delete(taskId)
  }
}

