// Codex: `codex exec --cloud --json`, started by a detached launcher that owns the files.
// The task text goes to the CLI's stdin from a file. The command line holds only constants, the
// environment id and a cloud id, and both ids are checked first.
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { decideCodex, isSafeCloudId, parseCodexJsonl } from '../core/codex-jsonl'
import { LaunchError, type Observation, type Provider } from '../core/provider'
import type { TaskRecord } from '../core/types'
import { readEnds, refuseUnsafe, type RunFolders } from './runs'
import { isLate, withoutLauncher } from './waiting'

/**
 * Without it Codex refuses folders that it does not trust, for a new task and for a follow-up (seen
 * live). It starts in our own empty folder: in a project its default cloud environment may take that
 * project's GitHub repository, and the person was told "None". (Not tried. The program of 0.179.0 has a text
 * that says so, for its own screen at least.)
 */
const ANY_FOLDER = '--skip-git-repo-check'
const HEAD_BYTES = 64 * 1024
const TAIL_BYTES = 4 * 1024 * 1024

export function startArgs(environment?: string): string[] {
  if (environment !== undefined && !isSafeCloudId(environment)) throw new Error('environment id has an unexpected shape')
  return ['exec', '--cloud', '--json', ANY_FOLDER, ...(environment ? ['--env', environment] : []), '-']
}

/** A new turn on an existing task. The CLI takes `--env` only when it starts one. */
export function resumeArgs(cloudId: string): string[] {
  if (!isSafeCloudId(cloudId)) throw new Error('cloud id has an unexpected shape')
  return ['exec', 'resume', '--cloud', '--json', ANY_FOLDER, cloudId, '-']
}

export interface CodexOptions {
  runs: RunFolders
  /** Starts Node. Looked up on PATH. */
  node?: string
  env?: NodeJS.ProcessEnv
  /**
   * For an Antigravity chat, which ends every process of its command: the running plugin builds the run folder and
   * starts the launcher (see agent-starts.ts). Resolves to false when no launcher has shown itself.
   */
  start?: (task: TaskRecord) => Promise<boolean>
  now?: () => number
}

export class CodexProvider implements Provider {
  readonly id = 'codex' as const
  readonly supportsFollowUp = true
  private readonly now: () => number

  constructor(private readonly options: CodexOptions) {
    this.now = options.now ?? Date.now
  }

  prepare(task: TaskRecord, turn: number): Partial<TaskRecord> {
    return { runDir: this.options.runs.pathOf(task.id, turn) }
  }

  async launch(task: TaskRecord, prompt: string): Promise<Partial<TaskRecord>> {
    const { runs, env = process.env } = this.options
    const args = task.cloudId ? resumeArgs(task.cloudId) : startArgs(task.environment)
    if (this.options.start) {
      // Nothing is written here. Taking the text back proves that nothing was sent; it fails when a launcher has it.
      if (!(await this.options.start(task)) && runs.withdraw(task)) {
        throw new LaunchError({ code: 'launch_failed', detail: 'the running Cloud Tasks plugin did not start it' }, true)
      }
      return {}
    }
    const dir = task.runDir!
    // No terminal here, but the "node" of a version manager can hand this path to cmd.exe without quotes.
    refuseUnsafe(dir)
    const script = runs.create(dir, { cli: 'codex', args, prompt: 'stdin', cwd: runs.ensureNeutral(), textOnly: task.panel }, prompt)
    // The Agent command knows its Node executable. Detach the launcher in the first spawn:
    // on Windows the command can exit and take a non-detached helper with it before it runs.
    // The desktop worker still needs the helper to resolve Node through version managers.
    const direct = this.options.node === process.execPath
    const child = spawn(this.options.node ?? 'node', [script, direct ? 'alone' : 'detach'], {
      cwd: dir, env, stdio: 'ignore', windowsHide: true, detached: direct
    })
    await new Promise<void>((resolve, reject) => {
      child.once('spawn', resolve)
      child.once('error', (err: NodeJS.ErrnoException) =>
        reject(new LaunchError(err.code === 'ENOENT' ? { code: 'node_missing' } : { code: 'launch_failed', detail: err.message }, true))
      )
    })
    child.unref()
    return {}
  }

  withdraw(task: TaskRecord): boolean {
    return this.options.runs.withdraw(task)
  }

  /** It has no terminal in which the person could end it. Once the CLI has named its cloud task, ending it changes nothing. */
  abandon(task: TaskRecord): void {
    const { runs } = this.options
    const dir = runs.dirOf(task)
    if (dir === undefined) return
    const { head, tail } = readEnds(join(dir, 'out.jsonl'), HEAD_BYTES, TAIL_BYTES)
    if (parseCodexJsonl(head, tail).threadId === undefined) runs.stop(task)
  }

  async observe(task: TaskRecord): Promise<Observation | undefined> {
    const now = this.now()
    const { runs } = this.options
    const access = runs.access(task)
    if (access !== 'usable') return access === 'unusable' ? { status: 'unknown', code: 'files_unusable' } : undefined
    const run = runs.read(task, now)
    if (run.notStarted) return { status: 'failed', ...run.notStarted }
    if (!run.launcher) return withoutLauncher(task, now, run, () => this.withdraw(task))
    if (run.unsure) return undefined
    const dir = runs.dirOf(task)!
    const output = readEnds(join(dir, 'out.jsonl'), HEAD_BYTES, TAIL_BYTES)
    const errors = readEnds(join(dir, 'err.txt'), 2048, 2048)
    const seen = decideCodex({
      parsed: parseCodexJsonl(output.head, output.tail),
      alive: run.alive,
      exit: run.exit,
      stderr: errors.head + errors.tail,
      knownId: task.cloudId
    })
    // Codex runs and names no cloud task: it must not hold a slot as "starting" for good.
    return seen ?? (isLate(task, now) ? { status: 'unknown', code: 'launch_unclear' } : undefined)
  }
}
