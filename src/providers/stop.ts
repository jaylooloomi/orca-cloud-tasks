// The one key press the plugin makes to stop a task: Esc, into the Antigravity terminal that the plugin opened for it.
import { agyQuestion } from '../core/screen'
import { stopWay } from '../core/stop'
import type { TaskRecord } from '../core/types'
import { screenOf, type TerminalPort } from './terminal'

const ESC = '\u001b'
/** Shorter than this, the text cannot be told apart from the other rows of the screen. */
const MIN_PROMPT_CHARS = 8

/**
 * Presses Esc in the task's own terminal, and only when all of this holds: the task is a running Antigravity turn
 * of this same turn count, and the newest input line on its terminal (`> <text>`) is this turn's text. The
 * shell echo of the command also contains the text, so that line is not enough. Resolves true when the terminal
 * accepted the key. That does not prove the turn stopped: the status changes only when the plugin next sees that it stopped.
 */
export async function interruptByEscape(port: TerminalPort, task: TaskRecord, after: number): Promise<boolean> {
  if (stopWay(task) !== 'escape' || task.turns !== after || task.terminalId === undefined || !port.send) return false
  // The text of this turn: a follow-up turn is sent to the same terminal, where an earlier turn's text stays visible.
  const first = (task.followUp ?? task.prompt).trim().split(/\r?\n/, 1)[0]!.trim().slice(0, 24)
  if (first.length < MIN_PROMPT_CHARS) return false
  // A fresh read, right before the key: a question that came after the stored status must not be skipped by Esc.
  const rows = await screenOf(port, task)
  if (agyQuestion(rows) !== undefined || rows.some((row) => /esc\s+Skip/i.test(row))) return false
  // The newest input line must be this turn's text. An older one on the screen says nothing about this turn.
  const newest = rows.filter((row) => row.startsWith('> ')).at(-1)
  if (newest === undefined || !newest.startsWith('> ' + first)) return false
  return port.send(task.terminalId, ESC)
}
