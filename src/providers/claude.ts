// Claude: `claude --cloud=<text>` needs a terminal, prints the address of the new session and exits.
// What the session does after that is read with the CLI's own session reader (claude-check.ts).
import { isSessionId } from '../core/claude-stream'
import { decideClaude, readTranscript, type ClaudeReading } from '../core/claude-transcript'
import { LaunchError, type Observation, type OpenResult, type Provider } from '../core/provider'
import { delayAfter, MAX_CHECKS, MAX_FAILURES } from '../core/schedule'
import { asksPerson, claudeSession, lastWords } from '../core/screen'
import type { TaskRecord } from '../core/types'
import { ClaudeChecks, type ClaudeCheck } from './claude-check'
import { isFolder, readRun, type RunFolders } from './runs'
import { openTerminal, screenOf, type TerminalPort } from './terminal'
import { neverPickedUp } from './waiting'

export interface ClaudeOptions {
  runs: RunFolders
  port: TerminalPort
  /** The person's setting: check finished or not without being asked. Each check uses some quota. */
  autoCheck: () => boolean | Promise<boolean>
  check?: ClaudeCheck
  platform?: NodeJS.Platform
  now?: () => number
}

/** The last rows can arrive a moment after the exit was recorded. */
const SCREEN_LAG_MS = 5000

export class ClaudeProvider implements Provider {
  readonly id = 'claude' as const
  /** `--cloud=<session id>` answers "not enabled for your account", so there is no second turn. */
  readonly supportsFollowUp = false
  private readonly now: () => number
  private readonly check: ClaudeCheck
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly options: ClaudeOptions) {
    this.now = options.now ?? Date.now
    this.check = options.check ?? new ClaudeChecks().run
  }

  prepare(task: TaskRecord, turn: number): Partial<TaskRecord> {
    return { runDir: this.options.runs.pathOf(task.id, turn) }
  }

  async launch(task: TaskRecord, prompt: string): Promise<Partial<TaskRecord>> {
    const { runs, port, platform } = this.options
    if (!isFolder(task.workspace.path)) throw new LaunchError({ code: 'folder_missing', detail: task.workspace.path })
    const script = runs.create(
      task.runDir!,
      { cli: 'claude', args: [], prompt: 'argument', prefix: '--cloud=', cwd: task.workspace.path },
      prompt
    )
    return { terminalId: await openTerminal(port, task, 'Cloud Tasks: Claude', script, platform) }
  }

  withdraw(task: TaskRecord): boolean {
    return this.options.runs.withdraw(task.runDir)
  }

  async observe(task: TaskRecord, { manual }: { manual: boolean }): Promise<Observation | undefined> {
    return task.cloudId === undefined ? this.observeStart(task) : this.observeSession(task, task.cloudId, manual)
  }

  /** From the terminal: was a session created? */
  private async observeStart(task: TaskRecord): Promise<Observation | undefined> {
    const now = this.now()
    const run = readRun(task.runDir, now)
    if (run.notStarted) return { status: 'failed', ...run.notStarted }
    if (!run.launcher) return neverPickedUp(task, run, now, () => this.withdraw(task))
    const rows = await screenOf(this.options.port, task)
    const session = claudeSession(rows)
    if (session) {
      const auto = await this.options.autoCheck()
      return {
        // Without automatic checks nobody would look again, so `running` would stay forever.
        status: auto ? 'running' : 'unknown',
        code: auto ? 'claude_created' : 'claude_checks_off',
        patch: {
          cloudId: session.id,
          link: session.link,
          checks: { count: 0, failures: 0, ...(auto ? { nextAt: now + delayAfter(0) } : {}) }
        }
      }
    }
    const endedAt = run.exit?.at ?? run.goneAt
    if (endedAt === undefined) {
      const asks = asksPerson(rows)
      return asks === undefined ? undefined : { status: 'needs_input', code: 'terminal_asks', detail: asks }
    }
    if (now - endedAt < SCREEN_LAG_MS) return undefined
    return { status: 'unknown', code: 'cli_no_session', detail: lastWords(rows) }
  }

  /** From the session's transcript, when a check is due or the person asked for one. */
  private async observeSession(task: TaskRecord, sessionId: string, manual: boolean): Promise<Observation | undefined> {
    const checks = task.checks ?? { count: 0, failures: 0 }
    const auto = await this.options.autoCheck()
    if (!manual) {
      // Nobody would look again, so `running` must not stay.
      if (!auto) return task.status === 'running' ? { status: 'unknown', code: 'claude_checks_off' } : undefined
      if (checks.nextAt === undefined || checks.nextAt > this.now()) return undefined
    }
    const reading = await this.read(task, sessionId)
    if (!reading) return undefined
    const seen = decideClaude(reading)
    const now = this.now()
    // A check by hand starts the automatic ones again after they have stopped.
    const fresh = manual && checks.nextAt === undefined
    const count = fresh ? 1 : checks.count + 1
    const failures = reading.state === 'unreadable' ? (fresh ? 1 : checks.failures + 1) : 0
    const over = reading.state === 'turn_ended' || reading.state === 'stopped'
    const again = auto && !over && count < MAX_CHECKS && failures < MAX_FAILURES
    const patch = {
      ...seen.patch,
      checks: { count, failures, lastAt: now, ...(again ? { nextAt: now + delayAfter(count) } : {}) }
    }
    if (reading.state === 'working' && !again) {
      return { status: 'unknown', code: auto ? 'claude_checks_over' : 'claude_working', patch }
    }
    return { ...seen, patch }
  }

  /** Undefined when the worker ended during the check. */
  private async read(task: TaskRecord, sessionId: string): Promise<ClaudeReading | undefined> {
    const unreadable = (why: string): ClaudeReading => ({ state: 'unreadable', why })
    if (!isSessionId(sessionId)) return unreadable('the session id has an unexpected shape')
    const cli = readRun(task.runDir, this.now()).launcher
    if (!cli) return unreadable('it is not known which Claude CLI started this task')
    const cwd = this.options.runs.ensureNeutral()
    // One at a time: every check starts a whole CLI.
    const turn = this.queue.then(() => this.check(cli, sessionId, cwd))
    this.queue = turn.catch(() => undefined)
    const outcome = await turn
    if (outcome.kind === 'stopped') return undefined
    if (outcome.kind === 'transcript') return readTranscript(outcome.text)
    return unreadable(outcome.kind === 'refused' ? outcome.why : 'the CLI offers tools that could not be turned off')
  }

  async open(task: TaskRecord): Promise<{ result: OpenResult }> {
    const shown = task.terminalId !== undefined && (await this.options.port.focus(task.terminalId))
    return { result: shown ? 'focused' : 'nothing' }
  }
}
