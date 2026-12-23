// What the Claude and Antigravity providers need from Orca's terminals, and how a run starts in one.
import { accessSync, constants, statSync } from 'node:fs'
import { delimiter, isAbsolute, join } from 'node:path'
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

export interface TerminalOptions {
  port: TerminalPort
  /** What Orca gives its plugins, unless a test says otherwise. */
  env?: NodeJS.ProcessEnv
}

const ROWS = 400

/** Opens a terminal in the task's workspace that runs the launcher. */
export async function openTerminal({ port, env = process.env }: TerminalOptions, task: TaskRecord, title: string, script: string): Promise<string> {
  const command = terminalCommand(script)
  // Without Node only the terminal would say so. The task would wait for its start and hold a slot.
  if (!hasNode(env)) throw new LaunchError({ code: 'node_missing' })
  try {
    return await port.create({ workspaceId: task.workspace.id, title, command })
  } catch (err) {
    throw new LaunchError({ code: 'launch_failed', detail: String((err as Error).message ?? err) })
  }
}

/** A relative folder on PATH is left out: it would mean one in the project. */
function hasNode(env: NodeJS.ProcessEnv): boolean {
  const names = process.platform === 'win32' ? ['node.exe', 'node.cmd', 'node.bat'] : ['node']
  const dirs = (env.PATH ?? '').split(delimiter).map((dir) => dir.replace(/^"(.*)"$/, '$1')).filter(isAbsolute)
  return dirs.some((dir) => names.some((name) => canRun(join(dir, name))))
}

function canRun(file: string): boolean {
  try {
    accessSync(file, constants.X_OK)
    return statSync(file).isFile()
  } catch {
    return false
  }
}

export async function screenOf(port: TerminalPort, task: TaskRecord): Promise<readonly string[]> {
  if (task.terminalId === undefined) return []
  return (await port.read(task.terminalId, ROWS)) ?? []
}
