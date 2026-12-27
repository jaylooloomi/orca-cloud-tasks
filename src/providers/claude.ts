// Claude: `claude --cloud=<text>` needs a terminal, prints the address of the new session and exits.
// What the session does after that is read with the CLI's own session reader (claude-check.ts).
import { isSessionId } from '../core/claude-stream'
import { decideClaude, readTranscript, type ClaudeReading } from '../core/claude-transcript'
import { projectText, storedProject } from '../core/project'
import { LaunchError, type LookOptions, type Observation, type OpenResult, type Provider } from '../core/provider'
import { delayAfter, isDue, MAX_CHECKS, since } from '../core/schedule'
import { holdsSlot } from '../core/scheduler'
import { asksPerson, atEnd, claudeCodeNote, claudeSession, claudeStartedNothing, lastWords } from '../core/screen'
import type { ClaudeChecksMade, ReasonCode, TaskRecord } from '../core/types'
import type { ClaudeCheck } from './claude-check'
import { isFolder, type RunFolders } from './runs'
import { hasNode, openTerminal, screenOf, type TerminalOptions } from './terminal'
import { Silence, withoutLauncher } from './waiting'

export interface ClaudeOptions extends TerminalOptions {
  originalOnly?: boolean
  runs: RunFolders
  /** The person's settings allow checks without being asked. Each one uses some quota. `sure` as in ServiceDeps.options. */
  autoCheck: (sure?: boolean) => boolean | Promise<boolean>
  check: ClaudeCheck
  /** Gets the reason, in our words, when a session could not be read. */
  log?: (text: string) => void
  now?: () => number
}

/** The last rows can arrive a moment after the exit was recorded. */
const SCREEN_LAG_MS = 5000
/** A turn without an answer has ended when it still looks like that after this time. Another one may be beginning. */
const SECOND_LOOK_MS = 60_000
/** The turn has ended although it is not finished. */
const TURN_OVER: ReadonlySet<ReasonCode> = new Set<ReasonCode>(['claude_turn_error', 'claude_no_answer'])

export class ClaudeProvider implements Provider {
  readonly id = 'claude' as const
  /** `--cloud=<session id>` answers "not enabled for your account", so there is no second turn. */
  readonly supportsFollowUp = false
  private readonly now: () => number
  private queue: Promise<unknown> = Promise.resolve()
  /** What this worker knows of each task's checks. A stored record that goes back must not bring checks back. */
  private readonly spent = new Map<string, ClaudeChecksMade>()
  readonly silence = new Silence()

  constructor(private readonly options: ClaudeOptions) {
    this.now = options.now ?? Date.now
  }

  prepare(task: TaskRecord, turn: number): Partial<TaskRecord> {
    return { runDir: this.options.runs.pathOf(task.id, turn) }
  }

  async launch(task: TaskRecord, prompt: string): Promise<Partial<TaskRecord>> {
    const script = this.options.runs.create(
      task.runDir!,
      { cli: 'claude', args: [], prompt: 'argument', prefix: '--cloud=', cwd: task.workspace.path, ...(task.project ? { checkout: true } : { textOnly: task.panel }) },
      sentText(task, prompt)
    )
    // Only now: a folder that this turn has already can be from a start that sent the text.
    if (!isFolder(task.workspace.path)) throw new LaunchError({ code: 'folder_missing', detail: task.workspace.path })
    return { terminalId: await openTerminal(this.options, task, 'Cloud Tasks: Claude', script) }
  }

  withdraw(task: TaskRecord): boolean {
    this.spent.delete(task.id)
    this.silence.end(task.id)
    return this.options.runs.withdraw(task)
  }

  async observe(task: TaskRecord, look: LookOptions): Promise<Observation | undefined> {
    // Its files name the CLI that started the session, and that is the one that reads it.
    const access = this.options.runs.access(task)
    if (access === 'out of sight') return undefined
    if (access === 'unusable') {
      const seen = { status: 'unknown', code: 'files_unusable' } as const
      // Without a planned check nothing would take this reason back when the folder can be used again. The one
      // that is there says more, and when it is that the turn has ended, it keeps the checks from starting anew.
      if (task.cloudId !== undefined && !holdsSlot(task) && task.checks?.nextAt === undefined) return { ...seen, aside: true }
      return { ...seen, ...(task.checks ? { patch: { checks: { ...task.checks, nextAt: undefined } } } : {}) }
    }
    if (task.cloudId !== undefined) return this.observeSession(task, task.cloudId, look)
    const seen = await this.observeStart(task, look)
    if (seen) this.silence.end(task.id)
    return seen
  }

  /** While another check is planned, which can take longer than unknown tasks are looked at. */
  watches(task: TaskRecord): boolean {
    return task.checks?.nextAt !== undefined && !turnEnded(task)
  }

  /** Its files name the CLI that can read the session, and the person can ask for a check at any time. */
  needsFiles(task: TaskRecord): boolean {
    return task.cloudId !== undefined && !turnEnded(task)
  }

  /** From the terminal: was a session created? */
  private async observeStart(task: TaskRecord, { awakeSince }: LookOptions): Promise<Observation | undefined> {
    const now = this.now()
    const run = this.options.runs.read(task, now)
    if (run.notStarted) return { status: 'failed', ...run.notStarted }
    if (!run.launcher) return withoutLauncher(task, now, run, () => this.withdraw(task), hasNode(this.options.env))
    if (run.unsure) return undefined
    const rows = await screenOf(this.options.port, task)
    const session = claudeSession(rows)
    if (session) {
      const auto = await this.options.autoCheck()
      return {
        // Without automatic checks nobody would look again, so `running` would stay forever.
        status: auto ? 'running' : 'unknown',
        code: auto ? 'claude_created' : 'claude_checks_off',
        detail: claudeCodeNote(rows),
        patch: {
          cloudId: session.id,
          link: session.link,
          checks: { count: 0, failures: 0, ...(auto ? { nextAt: now + delayAfter(0) } : {}) }
        }
      }
    }
    const endedAt = run.exit?.at ?? run.goneAt
    if (endedAt === undefined) {
      const asks = asksPerson(rows, sentText(task))
      // Claude cannot read the project from GitHub then. Nobody answers this but the person, and the panel says what it means.
      const project = storedProject(task.project)
      if (project && asks !== undefined && /\bupload\b/i.test(asks.split(project.repository.split('/')[1]!).join(''))) return { status: 'needs_input', code: 'claude_wants_upload' }
      if (asks !== undefined) return { status: 'needs_input', code: 'terminal_asks', detail: asks }
      return this.silence.after(task, now, awakeSince, 'cli_waits')
    }
    if (since(endedAt, now) < SCREEN_LAG_MS) return undefined
    const ended = atEnd(rows)
    const nothing = claudeStartedNothing(ended, sentText(task))
    if (nothing !== undefined) return { status: 'failed', code: 'claude_not_started', detail: nothing }
    return { status: 'unknown', code: 'cli_no_session', detail: lastWords(ended) }
  }

  /** From the session's transcript, when a check is due or the person asked for one. */
  private async observeSession(task: TaskRecord, sessionId: string, { manual, save }: LookOptions): Promise<Observation | undefined> {
    const checks = task.checks ?? { count: 0, failures: 0 }
    const spent = this.spent.get(task.id)
    const made = Math.max(checks.count, spent?.count ?? 0)
    const auto = await this.options.autoCheck()
    if (!manual) {
      if (turnEnded(task)) return undefined
      if (!auto || made >= MAX_CHECKS) return notLookedAtAgain(task, { ...checks, count: made }, auto)
      const now = this.now()
      if (!isDue(checks.nextAt ?? now, now) || !isDue(spent?.nextAt ?? now, now)) return undefined
    }
    return this.oneAtATime(async () => {
      if (!manual && !(await this.options.autoCheck(true))) return undefined
      const count = made + (manual ? 0 : 1)
      const next = (failures: number): number | undefined =>
        auto && count < MAX_CHECKS ? this.now() + delayAfter(count, failures) : undefined
      // Saved before the quota is used, so a check counts whatever happens during it. Not saved, not checked.
      const reserved = { count, failures: checks.failures, lastAt: this.now(), nextAt: turnEnded(task) ? undefined : next(checks.failures) }
      await save({ checks: reserved })
      this.spent.set(task.id, reserved)

      const reading = await this.read(task, sessionId)
      if (!reading) return undefined
      const unread = reading.state === 'unreadable'
      if (unread) this.options.log?.(`a Claude session could not be read: ${reading.why}`)
      const failures = unread && auto ? checks.failures + 1 : 0
      const planned = next(failures)
      const seen = decideClaude(reading)
      if ((this.options.originalOnly || task.returnRoute) && seen.patch?.lastReply !== undefined) {
        seen.patch.originalTurn = reading.state === 'turn_ended' && reading.originalTurn === true
        if (this.options.originalOnly && !seen.patch.originalTurn) delete seen.patch.lastReply
      }
      if (reading.state === 'unanswered' && (wasUnanswered(task, this.now()) || (!manual && planned === undefined))) seen.code = 'claude_no_answer'
      const over = unread ? turnEnded(task) : seen.status === 'done' || seen.status === 'failed' || TURN_OVER.has(seen.code)
      const nextAt = over ? undefined : planned
      const patch = { ...seen.patch, checks: { ...reserved, failures, nextAt } }
      this.spent.set(task.id, patch.checks)
      // That the turn has ended says more than that it cannot be read now, and it keeps the checks from starting again.
      if (over && unread) return { ...seen, patch, aside: true }
      if (over || nextAt !== undefined) return { ...seen, patch }
      // Nobody looks again by itself. The person who asked is told what was seen, anybody else that it ends here.
      // A question keeps its code, as in a manual check: the person is told what waits, not that nobody looks.
      return { ...seen, status: 'unknown', ...(manual || seen.code === 'claude_question' ? {} : { code: 'claude_checks_over' }), patch }
    })
  }

  /** Every check starts a whole CLI. */
  private oneAtATime<T>(work: () => Promise<T>): Promise<T> {
    const turn = this.queue.then(work)
    this.queue = turn.catch(() => undefined)
    return turn
  }

  /** Undefined when the worker ended during the check. */
  private async read(task: TaskRecord, sessionId: string): Promise<ClaudeReading | undefined> {
    const unreadable = (why: string): ClaudeReading => ({ state: 'unreadable', why })
    if (!isSessionId(sessionId)) return unreadable('the session id has an unexpected shape')
    const cli = this.options.runs.read(task, this.now()).launcher
    if (!cli) return unreadable('it is not known which Claude CLI started this task')
    const outcome = await this.options.check(cli, sessionId, this.options.runs.ensureNeutral())
    switch (outcome.kind) {
      case 'transcript':
        return readTranscript(outcome.text, this.options.originalOnly || task.returnRoute ? task.prompt : undefined)
      case 'refused':
        return { state: 'unreadable', why: outcome.why, code: outcome.code, says: outcome.says }
      case 'extra_tools':
        return unreadable('the CLI offers tools that could not be turned off')
      case 'stopped':
        return undefined
    }
  }

  async open(task: TaskRecord): Promise<{ result: OpenResult }> {
    const shown = task.terminalId !== undefined && (await this.options.port.focus(task.terminalId))
    return { result: shown ? 'focused' : 'nothing' }
  }
}

/** What Claude gets: the person's text, and for a project the rules under it. */
function sentText(task: TaskRecord, prompt = task.prompt): string {
  return task.project ? projectText(task.project, prompt) : prompt
}

/** Nothing to look for any more, unless the person goes on in the browser: then they can ask for a check. */
function turnEnded(task: TaskRecord): boolean {
  const last = task.evidence.at(-1)
  return task.status === 'done' || task.status === 'failed' || (last !== undefined && TURN_OVER.has(last.code))
}

/** It looked like this before, long enough ago for a second look. */
function wasUnanswered(task: TaskRecord, now: number): boolean {
  const last = task.evidence.at(-1)
  return last?.code === 'claude_no_answer' || (last?.code === 'claude_unclear_end' && since(last.at, now) >= SECOND_LOOK_MS)
}

/**
 * No automatic check comes any more, so a status that takes a slot must not stay. An open question is kept as the
 * question: the person has to answer it in the browser, whatever the reason that nobody checks again.
 */
function notLookedAtAgain(task: TaskRecord, checks: ClaudeChecksMade, auto: boolean): Observation | undefined {
  if (!holdsSlot(task)) return undefined
  const last = task.evidence.at(-1)
  const asks = last?.code === 'claude_question'
  return {
    status: 'unknown',
    code: asks ? 'claude_question' : auto ? 'claude_checks_over' : 'claude_checks_off',
    ...(asks ? { detail: last.detail } : {}),
    patch: { checks: { ...checks, failures: 0, nextAt: undefined } }
  }
}
