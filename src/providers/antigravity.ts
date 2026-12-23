// Antigravity: `agy --remote-agent` in an Orca terminal, with settings for this session only. What it
// reports never proves that a turn is finished (core/agy-state.ts), so no task here becomes `done`.
//
// Those settings add a status recorder (scripts.ts) and trust one folder: our own empty one, where
// the CLI always starts. Without the second part the CLI adds its start folder to the person's saved
// list of trusted folders without asking (measured), which would also trust it for later local work.
import { join } from 'node:path'
import { decideAntigravity } from '../core/agy-state'
import type { Observation, OpenResult, Provider } from '../core/provider'
import { AGY_ENDED, agyAsks, agyAtEnd, agyQuestion, agyReply, agyResumeId, lastWords } from '../core/screen'
import { since } from '../core/schedule'
import type { TaskRecord } from '../core/types'
import { quotePath, readRun, type RunFolders, type RunSpec } from './runs'
import { STATUSLINE_SCRIPT } from './scripts'
import { openTerminal, screenOf, type TerminalPort } from './terminal'
import { isLate, neverPickedUp } from './waiting'

/**
 * Turns off a question that the CLI asks the terminal when it starts. The answer can arrive in pieces, and
 * then a part of it lies in the input box, in front of what the person types (seen live).
 */
const QUIET_START = { AGY_CLI_OSC7501: 'off' }
/** How long after its exit the terminal is still read for the id. */
const EXIT_WATCH_MS = 120_000

export interface AntigravityOptions {
  runs: RunFolders
  port: TerminalPort
  platform?: NodeJS.Platform
  now?: () => number
}

export class AntigravityProvider implements Provider {
  readonly id = 'antigravity' as const
  /** The person goes on in the terminal, which stays open. */
  readonly supportsFollowUp = false
  private readonly now: () => number
  /** Tasks whose agent was idle at the last look. */
  private readonly idle = new Set<string>()

  constructor(private readonly options: AntigravityOptions) {
    this.now = options.now ?? Date.now
  }

  prepare(task: TaskRecord, turn: number): Partial<TaskRecord> {
    return { runDir: this.options.runs.pathOf(task.id, turn) }
  }

  launch(task: TaskRecord, prompt: string): Promise<Partial<TaskRecord>> {
    return this.start(task, task.runDir!, { prompt: 'argument', prefix: '-i=' }, prompt)
  }

  private async start(task: TaskRecord, dir: string, how: Pick<RunSpec, 'prompt' | 'prefix'>, prompt?: string): Promise<Partial<TaskRecord>> {
    const { runs, port, platform } = this.options
    const neutral = runs.ensureNeutral()
    const recorder = join(dir, 'statusline.cjs')
    const settings = {
      statusLine: { type: 'command', command: `node ${quotePath(recorder, platform)}`, stack_with_default: true },
      trustedWorkspaces: [neutral]
    }
    const resume = how.prompt === 'none' && task.cloudId ? [`--conversation=${task.cloudId}`] : []
    const script = runs.create(
      dir,
      { cli: 'agy', args: ['--remote-agent', '--settings', join(dir, 'settings.json'), ...resume], env: QUIET_START, farewell: AGY_ENDED, cwd: neutral, ...how },
      prompt,
      { 'statusline.cjs': STATUSLINE_SCRIPT, 'settings.json': JSON.stringify(settings) }
    )
    return { terminalId: await openTerminal(port, task, 'Cloud Tasks: Antigravity', script, platform) }
  }

  withdraw(task: TaskRecord): boolean {
    return this.options.runs.withdraw(task.runDir)
  }

  async observe(task: TaskRecord): Promise<Observation | undefined> {
    const now = this.now()
    const run = readRun(task.runDir, now)
    if (run.notStarted) return { status: 'failed', ...run.notStarted }
    if (!run.launcher) return neverPickedUp(task, now, () => this.withdraw(task))
    if (run.unsure) return undefined
    const ended = run.exit !== undefined || run.goneAt !== undefined
    const screen = await screenOf(this.options.port, task)
    const rows = ended ? agyAtEnd(screen) : screen
    const begun = run.states.some((s) => s.conversation !== undefined)
    const { seen, ours } = decideAntigravity({ states: run.states, resumed: isResume(task), ended, asks: agyQuestion(rows), now })
    if (!ended && seen?.status !== 'needs_input') {
      const asks = agyAsks(rows, task.prompt, begun)
      if (asks !== undefined) return { status: 'needs_input', code: 'terminal_asks', detail: asks }
    }
    if (!seen) return isLate(task, now) ? { status: 'unknown', code: 'agy_silent' } : undefined
    // One that does not know our options says so and ends.
    if (!begun) return { ...seen, detail: lastWords(rows) }

    // Between two steps an agent can be idle for a moment (0.3 s were recorded). So the next look decides.
    const idleBefore = this.idle.has(task.id)
    if (seen.code === 'agy_stopped') this.idle.add(task.id)
    else this.idle.delete(task.id)
    if (seen.code === 'agy_stopped' && !idleBefore && !ended) return undefined

    const reply = ours && seen.code === 'agy_stopped' ? agyReply(rows, task.prompt) : undefined
    const cloudId = ours && run.exit && task.cloudId === undefined ? agyResumeId(rows) : undefined
    // An answer that cannot be read takes the place of the one before it: that is no longer the newest.
    const patch = { ...(reply === undefined ? {} : { lastReply: reply || undefined }), ...(cloudId ? { cloudId } : {}) }
    return { ...seen, patch }
  }

  /** The person can go on in the terminal, and the exit of the CLI prints the id. */
  watches(task: TaskRecord): boolean {
    const run = readRun(task.runDir, this.now())
    return run.alive || (run.exit !== undefined && task.cloudId === undefined && since(run.exit.at, this.now()) < EXIT_WATCH_MS)
  }

  async open(task: TaskRecord): Promise<{ result: OpenResult; patch?: Partial<TaskRecord> }> {
    const { port, runs } = this.options
    const alive = readRun(task.runDir, this.now()).alive
    if ((alive || task.cloudId === undefined) && task.terminalId !== undefined && (await port.focus(task.terminalId))) {
      return { result: 'focused' }
    }
    if (task.cloudId === undefined) return { result: 'nothing' }
    // Opening a conversation again sends nothing and uses no quota.
    const runDir = runs.pathOf(task.id, task.turns, this.now().toString(36))
    const started = await this.start(task, runDir, { prompt: 'none' })
    return { result: 'resumed', patch: { runDir, ...started } }
  }
}

/** Run folders of a reopened conversation end in "-r<time>". */
function isResume(task: TaskRecord): boolean {
  return /-r[a-z0-9]+$/.test(task.runDir ?? '')
}
