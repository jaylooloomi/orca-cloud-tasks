// The one key press the plugin makes to stop a task: Esc, into the Antigravity terminal that the plugin opened for it.
import { stopWay } from '../core/stop'
import type { TaskRecord } from '../core/types'
import { screenOf, type TerminalPort } from './terminal'

const ESC = '\u001b'
/** Shorter than this, the text cannot be told apart from the other rows of the screen. */
const MIN_PROMPT_CHARS = 8

/**
 * Presses Esc in the task's own terminal, and only when all of this holds: the task is a running Antigravity turn
 * of this same turn count, and its terminal shows the task's text as the agent's input line (`> <text>`). The
 * shell echo of the command also contains the text, so that line is not enough. Resolves true when the terminal
 * accepted the key. That does not prove the turn stopped: the status says so only when the CLI reports it.
 */
export async function interruptByEscape(port: TerminalPort, task: TaskRecord, after: number): Promise<boolean> {
  if (stopWay(task) !== 'escape' || task.turns !== after || task.terminalId === undefined || !port.send) return false
  const first = task.prompt.trim().split(/\r?\n/, 1)[0]!.trim().slice(0, 24)
  if (first.length < MIN_PROMPT_CHARS) return false
  const rows = await screenOf(port, task)
  if (!rows.some((row) => row.startsWith('> ' + first))) return false
  return port.send(task.terminalId, ESC)
}
