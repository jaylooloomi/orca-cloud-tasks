// Claude and Antigravity: start the vendor CLI in an Orca terminal and read its screen.
// Status is never `done` here: the completion signal is not verified (see verification-log.md),
// so a started run becomes `unknown` with its link. Prompt text never reaches the command line.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Observation, Provider } from '../core/provider'
import type { TaskRecord } from '../core/types'
import { launchCommand, launcherSource, PRODUCTION_TABLE, type LaunchTable } from './launcher'
import { parseScreen } from './screen'

/** The two Orca terminal calls this provider needs (host API `terminal.create` and `terminal.read`). */
export interface TerminalPort {
  create(input: { workspaceId: string; title: string; command: string }): Promise<string>
  /** Newest lines, or undefined when the terminal cannot be read any more. */
  read(terminalId: string, maxLines: number): Promise<readonly string[] | undefined>
}

export interface TerminalProviderOptions {
  id: 'claude' | 'antigravity'
  port: TerminalPort
  /** Folder for the launcher script and the one-time prompt files. */
  dir: string
  platform?: NodeJS.Platform
  table?: LaunchTable
  /** Command that runs Node in the terminal. Requires Node.js on PATH. */
  nodeCommand?: string
}

const READ_LINES = 400
const MAX_DETAIL = 200

export class TerminalProvider implements Provider {
  readonly id: 'claude' | 'antigravity'
  readonly supportsFollowUp = false
  private readonly platform: NodeJS.Platform

  constructor(private readonly options: TerminalProviderOptions) {
    this.id = options.id
    this.platform = options.platform ?? process.platform
  }

  prepare(): Partial<TaskRecord> {
    return {}
  }

  async launch(task: TaskRecord, prompt: string): Promise<Partial<TaskRecord>> {
    if (!task.workspaceId) throw new Error('no workspace to open the terminal in')
    mkdirSync(this.options.dir, { recursive: true })
    const launcherPath = join(this.options.dir, 'launch.cjs')
    writeFileSync(launcherPath, launcherSource(this.options.table ?? PRODUCTION_TABLE), 'utf8')
    const promptPath = join(this.options.dir, `${task.id}-${task.turns}.prompt.txt`)
    writeFileSync(promptPath, prompt, { encoding: 'utf8', mode: 0o600 })
    const command = launchCommand({
      nodePath: this.options.nodeCommand ?? 'node',
      launcherPath,
      promptPath,
      key: this.id,
      platform: this.platform
    })
    const terminalId = await this.options.port.create({
      workspaceId: task.workspaceId,
      title: `Cloud Tasks: ${this.id}`,
      command
    })
    return { terminalId }
  }

  async observe(task: TaskRecord): Promise<Observation | undefined> {
    if (!task.terminalId) return undefined
    const lines = await this.options.port.read(task.terminalId, READ_LINES)
    if (lines === undefined) {
      return {
        status: 'unknown',
        source: 'terminal',
        detail: 'the terminal can no longer be read; check the vendor page before acting'
      }
    }
    const facts = parseScreen(lines, this.id)
    const patch: Partial<TaskRecord> = {}
    if (facts.link !== undefined) patch.link = facts.link
    if (facts.cloudId !== undefined) patch.cloudId = facts.cloudId

    if (facts.startFailed !== undefined) {
      const hasSession = task.cloudId !== undefined || facts.cloudId !== undefined
      return {
        status: hasSession ? 'unknown' : 'failed',
        source: 'terminal',
        detail: facts.startFailed.slice(0, MAX_DETAIL),
        patch: { ...patch, error: facts.startFailed.slice(0, MAX_DETAIL) }
      }
    }
    // A session that was created wins over an old prompt still in scrollback (a trust prompt
    // that was already answered stays on screen).
    if (facts.cloudId !== undefined) {
      return {
        status: 'unknown',
        source: 'terminal',
        detail: 'cloud session created; completion is not visible in the terminal, so open the link to check',
        patch
      }
    }
    if (facts.needsInput !== undefined) {
      return {
        status: 'needs_input',
        source: 'terminal',
        detail: `the CLI asks for input: ${facts.needsInput.slice(0, MAX_DETAIL)}`,
        patch
      }
    }
    if (facts.cliExited) {
      return {
        status: 'unknown',
        source: 'terminal',
        detail: 'the CLI exited without a session link; check the vendor page before acting',
        patch
      }
    }
    if (task.status === 'starting') {
      return { status: 'running', source: 'terminal', detail: 'the CLI is running in the terminal; no session link yet', patch }
    }
    return Object.keys(patch).length > 0 ? { status: task.status, source: 'terminal', detail: 'link seen', patch } : undefined
  }
}
