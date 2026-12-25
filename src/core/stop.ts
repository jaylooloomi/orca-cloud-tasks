// How a task can be stopped, by service. Pure: the panel shows it, and the worker checks it before any key is pressed.
// No service has a stop that the plugin can confirm, so nothing here ever ends a task as "stopped".
import { mayRun } from './state'
import type { TaskRecord } from './types'

/**
 * `withdraw`: not sent yet, so it is removed from the list only. `escape`: Esc in the task's own Antigravity terminal
 * interrupts the running turn (measured). `page`: the owner stops it on the Claude page. `owner`: no way here.
 */
export type StopWay = 'withdraw' | 'escape' | 'page' | 'owner'

export function stopWay(task: TaskRecord): StopWay | undefined {
  if (task.panel !== true) return undefined
  if (task.status === 'pending') return task.queued ? 'withdraw' : undefined
  if (!mayRun(task.status)) return undefined
  if (task.provider === 'antigravity' && task.terminalId !== undefined && (task.status === 'running' || task.status === 'needs_input')) {
    return 'escape'
  }
  if (task.provider === 'claude' && task.link !== undefined) return 'page'
  return 'owner'
}
