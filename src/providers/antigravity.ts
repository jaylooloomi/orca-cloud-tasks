// Antigravity: `agy --remote-agent` in an Orca terminal, with settings for this session only. What it
// reports never proves that a turn is finished (core/agy-state.ts), so no task here becomes `done`.
//
// Those settings add a status recorder (scripts.ts) and trust one folder: our own empty one, where
// the CLI always starts. Without the second part the CLI adds its start folder to the person's saved
// list of trusted folders without asking (measured), which would also trust it for later local work.
import { join } from 'node:path'
import { decideAntigravity } from '../core/agy-state'
import type { LookOptions, Observation, OpenResult, Provider } from '../core/provider'
import { agyAsks, agyQuestion, agyReply, agyResumeId, atEnd, lastWords } from '../core/screen'
import { since } from '../core/schedule'
import { isLive } from '../core/state'
import type { TaskRecord } from '../core/types'
import { quotePath, type RunFolders, type RunSpec } from './runs'
import { STATUSLINE_SCRIPT } from './scripts'
import { hasNode, openTerminal, screenOf, type TerminalOptions } from './terminal'
import { LAUNCH_DEADLINE_MS, Silence, withoutLauncher } from './waiting'

/**
 * Turns off a question that the CLI asks the terminal when it starts. The answer can arrive in pieces, and
 * then a part of it lies in the input box, in front of what the person types (seen live).
 */
const QUIET_START = { AGY_CLI_OSC7501: 'off' }
/** How long after its exit the terminal is still read for the id. */
const EXIT_WATCH_MS = 120_000
/**
 * How long after a stop its answer is read. The person can go to another conversation in the same terminal,
 * and its answer can be on the screen before the status says so, if it says so at all.
 */
const READ_FOR_MS = 12_000

export interface AntigravityOptions extends TerminalOptions {
  runs: RunFolders
  now?: () => number
}

export class AntigravityProvider implements Provider {
  readonly id = 'antigravity' as const
  /** A new turn opens the same conversation again (core/followup.ts). The person may also go on in the terminal. */
  readonly supportsFollowUp = true
  private readonly now: () => number
  /** Tasks whose agent had stopped at the last look, after which work, and when that was reported first. */
  private readonly stops = new Map<string, { worked?: number; reportedAt?: number }>()
  readonly silence = new Silence()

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
    const { runs } = this.options
    const neutral = runs.ensureNeutral()
    const recorder = join(dir, 'statusline.cjs')
    const settings = {
      statusLine: { type: 'command', command: `node ${quotePath(recorder)}`, stack_with_default: true },
      trustedWorkspaces: [neutral]
    }
    // A follow-up is a turn sent to the conversation that was opened again, never a new one.
    const resume = (how.prompt === 'none' || task.followUp !== undefined) && task.cloudId ? [`--conversation=${task.cloudId}`] : []
    const script = runs.create(
      dir,
      { cli: 'agy', args: ['--remote-agent', '--settings', join(dir, 'settings.json'), ...resume], env: QUIET_START, cwd: neutral, textOnly: task.panel, ...how },
      prompt,
      { 'statusline.cjs': STATUSLINE_SCRIPT, 'settings.json': JSON.stringify(settings) }
    )
    return { terminalId: await openTerminal(this.options, task, 'Cloud Tasks: Antigravity', script) }
  }

  withdraw(task: TaskRecord): boolean {
    this.stops.delete(task.id)
    this.silence.end(task.id)
    return this.options.runs.withdraw(task)
  }

  async observe(task: TaskRecord, { awakeSince }: LookOptions): Promise<Observation | undefined> {
    const seen = await this.read(task, awakeSince)
    if (seen) this.silence.end(task.id)
    return seen
  }

  private async read(task: TaskRecord, awakeSince: number): Promise<Observation | undefined> {
    const now = this.now()
    const { runs } = this.options
    const access = runs.access(task)
    if (access !== 'usable') return access === 'unusable' ? { status: 'unknown', code: 'files_unusable' } : undefined
    const run = runs.read(task, now)
    // A follow-up runs in a conversation that was opened again, like a reopened one.
    const resumed = this.reopenedAt(task) !== undefined || task.followUp !== undefined
    const turnText = task.followUp ?? task.prompt
    // Its text was sent long ago, so a conversation that cannot be opened again has not failed.
    if (run.notStarted) return resumed ? { status: 'unknown', code: 'agy_not_reopened' } : { status: 'failed', ...run.notStarted }
    if (!run.launcher) {
      if (resumed) return this.silence.after(task, now, awakeSince, 'agy_not_reopened')
      return withoutLauncher(task, now, run, () => this.withdraw(task), hasNode(this.options.env))
    }
    if (run.unsure) return undefined
    const ended = run.exit !== undefined || run.goneAt !== undefined
    const screen = await screenOf(this.options.port, task)
    const rows = ended ? atEnd(screen) : screen
    const begun = run.states.some((s) => s.conversation !== undefined)
    const question = agyQuestion(rows)
    const { seen, ours, worked } = decideAntigravity({ states: run.states, resumed, ended, live: isLive(task.status), asks: question, now, awakeSince })
    if (!ended && question === undefined && seen?.status !== 'needs_input') {
      const asks = agyAsks(rows, turnText, { begun, resumed })
      if (asks !== undefined) return { status: 'needs_input', code: 'terminal_asks', detail: asks }
    }
    if (!seen) return this.silence.after(task, now, awakeSince, 'agy_silent')
    // One that does not know our options says so and ends.
    if (!begun) return ended ? { ...seen, detail: lastWords(rows) } : seen

    let reply: string | undefined
    if (seen.code !== 'agy_stopped') this.stops.delete(task.id)
    else {
      const before = this.stops.get(task.id)
      const stop = before !== undefined && before.worked === worked ? before : { worked }
      this.stops.set(task.id, stop)
      // Between two steps an agent can be idle for a moment (0.3 s were recorded). So the next look decides.
      if (stop !== before && !ended) return undefined
      stop.reportedAt ??= reportedAt(task, worked) ?? now
      // Not when it goes on, or shows another conversation, while the screen is read.
      const same = runs.read(task, now).states.at(-1)?.s === run.states.at(-1)?.s
      if (ours && worked !== undefined && since(stop.reportedAt, now) < READ_FOR_MS && same) reply = agyReply(rows, turnText)
    }
    // A follow-up must end in the conversation it continued. Another one means that its answer is not ours.
    const printed = ours && run.exit ? agyResumeId(rows) : undefined
    if (task.followUp !== undefined && task.cloudId !== undefined && printed !== undefined && printed !== task.cloudId)
      return { status: 'unknown', code: 'agy_other_conversation' }
    const cloudId = printed !== undefined && task.cloudId === undefined ? printed : undefined
    // An answer that cannot be read takes the place of the one before it: that is no longer the newest.
    const patch = { ...(reply === undefined ? {} : { lastReply: reply || undefined }), ...(cloudId ? { cloudId } : {}) }
    return { ...seen, patch }
  }

  /**
   * A second CLI on the same conversation would be started beside an open one. Counted busy also when the run
   * files cannot be read: then the CLI cannot be shown to be closed.
   */
  busy(task: TaskRecord): boolean {
    const now = this.now()
    const opened = this.reopenedAt(task)
    if (this.options.runs.access(task) !== 'usable') return true
    const run = this.options.runs.read(task, now)
    // Opened again, but its launcher has not reported yet: the CLI may be starting (as in open()).
    const starting = opened !== undefined && !run.launcher && !run.notStarted && since(opened, now) < LAUNCH_DEADLINE_MS
    // A record that is there but cannot be read hides whether its CLI runs. Without a folder there is no record to read.
    const unread = task.runDir !== undefined && run.unread === true
    return run.alive || unread || starting
  }

  /** The person can go on in the terminal, and the exit of the CLI prints the id. */
  watches(task: TaskRecord): boolean {
    const now = this.now()
    const run = this.options.runs.read(task, now)
    const opened = this.reopenedAt(task)
    if (run.alive || (opened !== undefined && since(opened, now) < LAUNCH_DEADLINE_MS)) return true
    // A follow-up's end is read too: its id must be the one that was continued.
    const wanted = task.cloudId === undefined || task.followUp !== undefined
    return run.exit !== undefined && wanted && since(run.exit.at, now) < EXIT_WATCH_MS
  }

  async open(task: TaskRecord): Promise<{ result: OpenResult; patch?: Partial<TaskRecord> }> {
    const { port, runs } = this.options
    const now = this.now()
    const run = runs.read(task, now)
    const opened = this.reopenedAt(task)
    // The launcher needs some seconds until it reports. A second press must not open a second terminal.
    const opening = opened !== undefined && !run.launcher && !run.notStarted && since(opened, now) < LAUNCH_DEADLINE_MS
    if ((run.alive || opening || task.cloudId === undefined) && task.terminalId !== undefined && (await port.focus(task.terminalId))) {
      return { result: 'focused' }
    }
    if (task.cloudId === undefined) return { result: 'nothing' }
    // Opening a conversation again sends nothing and uses no quota.
    const runDir = runs.pathOf(task.id, task.turns, now.toString(36))
    const started = await this.start(task, runDir, { prompt: 'none' })
    return { result: 'resumed', patch: { runDir, ...started } }
  }

  /** Run folders of a conversation that was opened again end in "-r<time>". */
  private reopenedAt(task: TaskRecord): number | undefined {
    const time = /-r([a-z0-9]+)$/.exec(this.options.runs.dirOf(task) ?? '')?.[1]
    return time === undefined ? undefined : parseInt(time, 36)
  }
}

/** When this stop was stored, if a worker before this one did it. */
function reportedAt(task: TaskRecord, worked: number | undefined): number | undefined {
  const last = task.evidence.at(-1)
  return last?.code === 'agy_stopped' && worked !== undefined && last.at >= worked ? last.at : undefined
}
