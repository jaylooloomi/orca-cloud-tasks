// How a task can be stopped, by service. Pure: the panel shows it, and the worker checks it before any key is pressed.
// No service has a stop that the plugin can confirm, so nothing here ever ends a task as "stopped".
import { mayRun } from './state'
import type { TaskRecord } from './types'

/**
 * `withdraw`: not sent yet, so it is removed from the list only. `escape`: Esc in the task's own Antigravity terminal
 * interrupts a running turn (measured, docs/verification-log.md). `terminal`: a waiting Antigravity question, which
 * the person answers or stops in its terminal; Esc would skip the question instead. `page`: the owner stops it on the
 * Claude page. `owner`: no way here.
 */
export type StopWay = 'withdraw' | 'escape' | 'terminal' | 'page' | 'owner'

export function stopWay(task: TaskRecord): StopWay | undefined {
  if (task.panel !== true) return undefined
  if (task.status === 'pending') return task.queued ? 'withdraw' : undefined
  // A stopped Antigravity turn has nothing left to stop: its answer is shown, and it is not called stopped by a key.
  if (task.provider === 'antigravity' && task.status === 'unknown' && task.evidence.at(-1)?.code === 'agy_stopped') return undefined
  if (!mayRun(task.status)) return undefined
  if (task.provider === 'antigravity' && task.terminalId !== undefined) {
    if (task.status === 'running') return 'escape'
    if (task.status === 'needs_input') return 'terminal'
  }
  if (task.provider === 'claude' && task.link !== undefined) return 'page'
  return 'owner'
}
