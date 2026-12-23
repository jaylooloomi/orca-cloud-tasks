// What the Claude and Antigravity providers need from Orca's terminals, and how a run starts in one.
import { LaunchError } from '../core/provider'
import type { TaskRecord } from '../core/types'
import { terminalCommand } from './runs'

/** Host API terminal.create, terminal.read and terminal.focus. */
export interface TerminalPort {
  create(input: { workspaceId: string; title: string; command: string }): Promise<string>
  /** Newest rows, or undefined when the terminal cannot be read any more. */
  read(terminalId: string, maxLines: number): Promise<readonly string[] | undefined>
  /** False when the terminal is gone or could not be shown. */
  focus(terminalId: string): Promise<boolean>
}

const ROWS = 400

/** Opens a terminal in the task's workspace that runs the launcher. */
export async function openTerminal(port: TerminalPort, task: TaskRecord, title: string, script: string, platform?: NodeJS.Platform): Promise<string> {
  const command = terminalCommand(script, platform)
  try {
    return await port.create({ workspaceId: task.workspace.id, title, command })
  } catch (err) {
    throw new LaunchError({ code: 'launch_failed', detail: String((err as Error).message ?? err) })
  }
}

export async function screenOf(port: TerminalPort, task: TaskRecord): Promise<readonly string[]> {
  if (task.terminalId === undefined) return []
  return (await port.read(task.terminalId, ROWS)) ?? []
}
