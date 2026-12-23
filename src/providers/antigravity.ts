// Antigravity: `agy --remote-agent` in an Orca terminal, with settings for this session only.
//
// Those settings add a status recorder (scripts.ts) and trust one folder: our own empty one, where
// the CLI always starts. Without the second part the CLI adds its start folder to the person's saved
// list of trusted folders without asking (measured), which would also trust it for later local work.
import { join } from 'node:path'
import { decideAntigravity } from '../core/agy-state'
import type { Observation, OpenResult, Provider } from '../core/provider'
import { agyQuestion, agyReply, agyResumeId } from '../core/screen'
import type { TaskRecord } from '../core/types'
import { quotePath, readRun, type RunFolders, type RunSpec } from './runs'
import { STATUSLINE_SCRIPT } from './scripts'
import { openTerminal, screenOf, type TerminalPort } from './terminal'
import { neverPickedUp, waitsInTerminal } from './waiting'

/**
 * Turns off a question that the CLI asks the terminal when it starts. The answer can arrive in pieces, and
 * then a part of it lies in the input box, in front of what the person types (seen live).
 */
const QUIET_START = { AGY_CLI_OSC7501: 'off' }
/** How long after its exit a finished task's terminal is still read for the id. */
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
      { cli: 'agy', args: ['--remote-agent', '--settings', join(dir, 'settings.json'), ...resume], env: QUIET_START, cwd: neutral, ...how },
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
    if (!run.launcher) return neverPickedUp(task, run, now, () => this.withdraw(task))
    const rows = await screenOf(this.options.port, task)
    const endedAt = run.exit?.at ?? run.goneAt
    const question = agyQuestion(rows)
    const seen = decideAntigravity({
      states: run.states,
      conversation: isResume(task) ? task.cloudId : undefined,
      endedAt,
      asks: question !== undefined,
      question: question?.question,
      reply: agyReply(rows, task.prompt),
      now
    })
    // The CLI prints the id that can be resumed when it exits, and only then.
    const cloudId = endedAt !== undefined ? agyResumeId(rows) : undefined
    const found = cloudId !== undefined && cloudId !== task.cloudId ? { cloudId } : undefined
    if (seen) return found ? { ...seen, patch: { ...seen.patch, ...found } } : seen
    return run.states.every((s) => s.conversation === undefined) ? waitsInTerminal(task, rows, now) : undefined
  }

  /** The person can go on in the terminal after a turn has ended, and its exit prints the id. */
  watchFinished(task: TaskRecord): boolean {
    const run = readRun(task.runDir, this.now())
    return run.alive || (run.exit !== undefined && task.cloudId === undefined && this.now() - run.exit.at < EXIT_WATCH_MS)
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
