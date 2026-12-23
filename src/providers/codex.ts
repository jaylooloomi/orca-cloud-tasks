// Codex provider: runs `codex exec --cloud --json` as a child process and reads its JSONL file.
// Safety: the task text is written to the child's stdin. The command line holds only constants
// and a cloud id that passed isSafeCloudId, so no user text is ever parsed by a shell.
import { spawn, type ChildProcess } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { decideCodex, isSafeCloudId, parseCodexJsonl } from '../core/codex-jsonl'
import type { Observation, Provider } from '../core/provider'
import type { TaskRecord } from '../core/types'

export interface CodexLaunch {
  command: string
  prefixArgs: readonly string[]
  /** Needed on Windows, where `codex` is a .cmd shim. Arguments are still constants. */
  shell: boolean
}

export const DEFAULT_CODEX_LAUNCH: CodexLaunch = { command: 'codex', prefixArgs: [], shell: true }

const MAX_READ_BYTES = 4 * 1024 * 1024

export function startArgs(): string[] {
  return ['exec', '--cloud', '--json', '--skip-git-repo-check', '-']
}

export function resumeArgs(cloudId: string): string[] {
  if (!isSafeCloudId(cloudId)) throw new Error('refusing to resume: cloud id has an unexpected shape')
  return ['exec', 'resume', '--cloud', '--json', cloudId, '-']
}

function readTail(file: string, max = MAX_READ_BYTES): string {
  if (!existsSync(file)) return ''
  const buf = readFileSync(file)
  return (buf.length > max ? buf.subarray(buf.length - max) : buf).toString('utf8')
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}

export interface CodexOptions {
  launch?: CodexLaunch
  /** Where JSONL and stderr files go. Outside the repository; never committed. */
  outputDir: string
  env?: NodeJS.ProcessEnv
}

export class CodexProvider implements Provider {
  readonly id = 'codex' as const
  readonly supportsFollowUp = true
  /** Exit codes seen by this worker session, keyed by task and turn. */
  private readonly exits = new Map<string, number>()
  private readonly spawnErrors = new Map<string, string>()
  /** Runs launched by this worker session; their exit is reported here, so a gap is a wait. */
  private readonly ownRuns = new Set<string>()
  private readonly listeners = new Set<(taskId: string) => void>()

  constructor(private readonly options: CodexOptions) {}

  prepare(task: TaskRecord, turn: number): Partial<TaskRecord> {
    return { outputFile: join(this.options.outputDir, `${task.id}-${turn}.jsonl`) }
  }

  async launch(task: TaskRecord, prompt: string): Promise<Partial<TaskRecord>> {
    if (!task.outputFile || !task.cwd) throw new Error('task is missing its folder or output file')
    const args = task.cloudId ? resumeArgs(task.cloudId) : startArgs()
    const launch = this.options.launch ?? DEFAULT_CODEX_LAUNCH
    mkdirSync(this.options.outputDir, { recursive: true })
    const errFile = errorFileOf(task.outputFile)
    const out = openSync(task.outputFile, 'w')
    const err = openSync(errFile, 'w')
    let child: ChildProcess
    try {
      child = spawn(launch.command, [...launch.prefixArgs, ...args], {
        cwd: task.cwd,
        shell: launch.shell,
        stdio: ['pipe', out, err],
        windowsHide: true,
        // Windows: detached children lose their stdio (measured: stderr came back empty and the
        // run ended silently). POSIX: own process group so the run is not killed with the worker.
        detached: process.platform !== 'win32',
        env: this.options.env ?? process.env
      })
    } finally {
      // The child keeps its own copies of these descriptors.
      closeSync(out)
      closeSync(err)
    }
    // shell: true is needed only to reach the codex.cmd shim on Windows. Every argument here is a
    // constant or a validated cloud id, so the Node deprecation warning about unescaped args is noise.
    const key = `${task.id}:${task.turns}`
    this.ownRuns.add(key)
    child.stdin?.on('error', () => undefined)
    child.stdin?.end(prompt, 'utf8')
    child.on('error', (e) => {
      this.spawnErrors.set(key, `spawn failed: ${e.message}`)
      this.exits.set(key, -1)
      this.emit(task.id)
    })
    child.on('exit', (code) => {
      this.exits.set(key, code ?? -1)
      this.emit(task.id)
    })
    child.unref()
    return { pid: child.pid }
  }

  async observe(task: TaskRecord): Promise<Observation | undefined> {
    if (!task.outputFile) return undefined
    const key = `${task.id}:${task.turns}`
    const parsed = parseCodexJsonl(readTail(task.outputFile))
    const stderr = [readTail(errorFileOf(task.outputFile), 4096), this.spawnErrors.get(key) ?? ''].join('\n')
    const exitCode = this.exits.get(key)
    const alive = exitCode === undefined && task.pid !== undefined && isAlive(task.pid)
    const decision = decideCodex({
      parsed,
      alive,
      exitCode,
      stderr,
      knownCloudId: task.cloudId !== undefined,
      ownRun: this.ownRuns.has(key)
    })
    const patch: Partial<TaskRecord> = {}
    if (parsed.threadId !== undefined && parsed.threadId !== task.cloudId) patch.cloudId = parsed.threadId
    if (parsed.reply !== undefined) patch.lastReply = parsed.reply
    if (decision.error !== undefined) patch.error = decision.error
    if (!alive && task.pid !== undefined) patch.pid = undefined
    if (decision.status === undefined) {
      return Object.keys(patch).length > 0 ? { status: task.status, source: decision.source, detail: decision.detail, patch } : undefined
    }
    return { status: decision.status, source: decision.source, detail: decision.detail, patch }
  }

  onSettled(listener: (taskId: string) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private emit(taskId: string): void {
    for (const l of this.listeners) l(taskId)
  }
}

function errorFileOf(outputFile: string): string {
  return outputFile.replace(/\.jsonl$/, '.err.txt')
}
