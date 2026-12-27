// Run folders: one per turn, under ~/.orca-cloud-tasks/runs. A folder holds the launcher, the task
// text until the launcher takes it, what the launcher recorded, and the output. Everything a status
// is based on is in there, so a restarted worker sees exactly what the old one saw.
import {
  closeSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  rmdirSync,
  statSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import { uptime } from 'node:os'
import { dirname, isAbsolute, join, posix, win32 } from 'node:path'
import type { AgyState } from '../core/agy-state'
import { LaunchError } from '../core/provider'
import { since } from '../core/schedule'
import { REASONS, type ReasonCode } from '../core/types'
import { checkSource, type CliSource } from './clis'
import { RUN_SCRIPT } from './scripts'

/** What run.cjs starts. `args` never hold task text. */
export interface RunSpec {
  textOnly?: boolean
  /** The folder is one of ours for a GitHub project (checkout.ts): only Git's own data and no file of the project. */
  checkout?: boolean
  cli: 'codex' | 'claude' | 'agy'
  args: readonly string[]
  /** How the CLI gets the text: on stdin, as `<prefix><text>` in one argument, or not at all. */
  prompt: 'stdin' | 'argument' | 'none'
  prefix?: string
  /** Added to the environment of the CLI. */
  env?: Record<string, string>
  /** Folders of Orca's own PATH, searched after the launcher's PATH when a CLI is not found there. */
  hostPath?: readonly string[]
  cwd: string
}

export interface RunView {
  launcher?: { command: string; args: string[]; configDir?: string }
  /** The launcher ended before the CLI started. The text did not leave this computer. */
  notStarted?: { code: ReasonCode; detail?: string }
  /** The CLI ended. `code` is null when a signal ended it. */
  exit?: { at: number; code: number | null }
  /** When the launcher was last known to run, if it is gone without recording an exit. */
  goneAt?: number
  alive: boolean
  /** It may have ended: a process has its id, but its last sign of life is old. The next one tells. */
  unsure?: true
  /** What was recorded cannot be read now. Without this, what is not in here was not recorded, or was deleted. */
  unread?: true
  /** Since when it is known that the CLI could not be ended, if nothing was recorded after that. */
  notEndedAt?: number
  states: AgyState[]
}

/** What the record of a task says about its folder. It was stored, so it is only data, of whatever kind. */
export interface StoredRun {
  id: string
  runDir?: unknown
}

const TASK_ID = /^[A-Za-z0-9-]{1,64}$/
/** What follows the task id in the name of a run folder. */
const TURN = /^-\d{1,4}(-r[a-z0-9]{1,16})?$/
/** The launcher gives a sign of life every 10 s. One this old does not prove any more that it runs. */
const STALE_MS = 5 * 60_000
/** After a sleep of the computer the next sign comes within this time, or the launcher has ended. */
const NEXT_SIGN_MS = 30_000
const MAX_EVENTS_BYTES = 1024 * 1024
const PRIVATE_DIR = { recursive: true, mode: 0o700 } as const
const WITHDRAWN = 'withdrawn'

export class RunFolders {
  readonly runs: string
  /** An empty folder: Antigravity and the Claude check start here, never in a project. */
  readonly neutral: string

  constructor(
    readonly base: string,
    private readonly clis: CliSource
  ) {
    checkSource(clis)
    this.runs = join(base, 'runs')
    this.neutral = join(base, 'empty')
  }

  pathOf(taskId: string, turn: number, resume?: string): string {
    const suffix = `-${turn}${resume ? `-r${resume}` : ''}`
    if (!TASK_ID.test(taskId) || !TURN.test(suffix)) throw new Error('unexpected run folder name')
    return join(this.runs, taskId + suffix)
  }

  /**
   * The folder of a task's latest run, for everything that is read, written or deleted in it. Undefined
   * when the record names none, or one that cannot be used now.
   */
  dirOf(task: StoredRun): string | undefined {
    return this.access(task) === 'usable' ? this.named(task) : undefined
  }

  /**
   * Whether the folder that the record names can be used. 'unusable': it is not a run of this task, or a link
   * stands in its place or in the place of `runs`. So nothing is known of the run, and nobody will find out.
   * 'out of sight': the place where it is does not answer now, so nobody can tell.
   */
  access(task: StoredRun): 'usable' | 'unusable' | 'out of sight' {
    if (task.runDir === undefined) return 'usable'
    const dir = this.named(task)
    if (dir === undefined) return 'unusable'
    for (const folder of [this.runs, dir]) {
      const found = whatIsAt(folder)
      if (found === 'something else') return 'unusable'
      if (found === 'out of sight' || (found === 'nothing' && !this.inSight())) return 'out of sight'
    }
    return 'usable'
  }

  /**
   * Whether "nothing is there" can be believed. The person may have moved the folder of the plugin to another
   * drive and left a link. While that drive is away, everything behind the link looks as if it did not exist.
   */
  private inSight(): boolean {
    return isFolder(this.base) || (whatIsAt(this.base) === 'nothing' && isFolder(dirname(this.base)))
  }

  /** The stored path itself is not used: it is made again from the parts of its name. */
  private named({ id, runDir }: StoredRun): string | undefined {
    if (typeof runDir !== 'string' || !TASK_ID.test(id)) return undefined
    const start = join(this.runs, id)
    const stored = alike(runDir)
    const turn = stored.slice(alike(start).length)
    return stored.startsWith(alike(start)) && TURN.test(turn) ? start + turn : undefined
  }

  read(task: StoredRun, now: number): RunView {
    return readRun(this.dirOf(task), now)
  }

  ensureNeutral(): string {
    return ensurePlain(this.neutral)
  }

  /** No working tree, hidden files, or linked ancestors. The launcher checks again in its own process. */
  panelDirectory(): string {
    for (let dir = this.base; ; dir = dirname(dir)) {
      const info = lstatSync(dir, { throwIfNoEntry: false })
      if ((!info && dir !== this.base) || (info && !info.isDirectory()) ||
          lstatSync(join(dir, '.git'), { throwIfNoEntry: false })) throw new Error('Unsafe panel directory')
      if (dirname(dir) === dir) break
    }
    const dir = this.ensureNeutral()
    if (!lstatSync(dir).isDirectory() || readdirSync(dir).length) throw new Error('Panel directory is not empty')
    return dir
  }

  /** Creates the folder with everything the launcher needs. Refuses to reuse an existing one. */
  create(dir: string, spec: RunSpec, prompt?: string, files: Record<string, string> = {}): string {
    ensurePlain(this.runs)
    const write = (name: string, text: string): void =>
      writeFileSync(join(dir, name), text, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
    try {
      mkdirSync(dir, { mode: 0o700 })
      write('run.cjs', RUN_SCRIPT)
      write('run.json', JSON.stringify({ ...spec, clis: this.clis }))
      for (const [name, text] of Object.entries(files)) write(name, text)
      if (prompt !== undefined) write('prompt.txt', prompt)
    } catch (err) {
      // One that is there already may be from a start of this turn that the store has forgotten.
      throw (err as NodeJS.ErrnoException).code === 'EEXIST' ? err : notStarted(err)
    }
    return join(dir, 'run.cjs')
  }

  /**
   * Takes the text back. Whoever creates the file `taken` has the text, the launcher or the plugin,
   * and only one can create it: true proves that no CLI got the text and none will.
   */
  withdraw(task: StoredRun): boolean {
    const dir = this.dirOf(task)
    if (dir === undefined) return false
    const taken = join(dir, 'taken')
    try {
      // Without the folder there was nothing to take. But a start that Orca is still saving can come yet,
      // and it refuses a folder that is there.
      mkdirSync(dir, PRIVATE_DIR)
      writeFileSync(taken, WITHDRAWN, { mode: 0o600, flag: 'wx' })
    } catch {
      try {
        return readFileSync(taken, 'utf8') === WITHDRAWN
      } catch {
        return false
      }
    }
    unlinkQuietly(join(dir, 'prompt.txt'))
    return true
  }

  /**
   * Asks a launcher that has no terminal to end its CLI. The plugin ends no process itself: it knows only a
   * number, and after a restart of the computer that can belong to any program.
   */
  stop(task: StoredRun): void {
    const dir = this.dirOf(task)
    if (dir === undefined) return
    try {
      writeFileSync(join(dir, 'stop'), '', { mode: 0o600, flag: 'wx' })
    } catch {
      // It was told before, or there is no folder, and then no launcher either.
    }
  }

  /**
   * Deletes the folders of one task, for all its turns. False when one is left, because its launcher still
   * runs, because its CLI could not be ended, or because Windows keeps a file that is in use; and when nobody
   * can tell, because the place where they are does not answer.
   *
   * There is deliberately no "delete what no task uses": another copy of the plugin (a development
   * load, or `orca plugin check`) has its own storage and shares this folder.
   */
  removeTask(taskId: string): boolean {
    if (!TASK_ID.test(taskId)) return true
    const found = whatIsAt(this.runs)
    if (found !== 'folder') return found === 'nothing' && this.inSight()
    let names: string[]
    try {
      names = readdirSync(this.runs)
    } catch {
      return false
    }
    const now = Date.now()
    /** What ran before that has ended. */
    const computerStarted = now - uptime() * 1000
    let clean = true
    for (const name of names) {
      if (!name.startsWith(taskId) || !TURN.test(name.slice(taskId.length))) continue
      const dir = join(this.runs, name)
      try {
        // A link is never followed.
        const run = lstatSync(dir).isDirectory() ? readRun(dir, now) : undefined
        // An unread record can hide a live launcher that still needs its stop file.
        if (!run || run.unread || run.alive || (run.notEndedAt ?? 0) > computerStarted) clean = false
        else deleteFolder(dir)
      } catch {
        clean = false
      }
    }
    return clean
  }
}

/**
 * Deletes a run folder, which holds files only. Not with rmSync: for a path with letters like é or 王,
 * Node 24.13 on Windows deletes nothing and says nothing, or it ends the whole process.
 */
function deleteFolder(dir: string): void {
  for (const name of readdirSync(dir)) unlinkSync(join(dir, name))
  rmdirSync(dir)
}

/** Reads what the launcher and the status recorder wrote. A line that is cut short is skipped. */
export function readRun(dir: string | undefined, now: number): RunView {
  const view = lookAt(dir, now)
  // The launcher can have recorded the end and gone after the log was read. Now that it is gone, the log is complete.
  return view.goneAt === undefined ? view : lookAt(dir, now)
}

function lookAt(dir: string | undefined, now: number): RunView {
  const view: RunView = { alive: false, states: [] }
  const { head, tail, unread } = dir === undefined ? UNREAD : readEnds(join(dir, 'events.jsonl'), MAX_EVENTS_BYTES / 4, MAX_EVENTS_BYTES)
  if (unread) view.unread = true
  if (dir === undefined) return view
  let pid: number | undefined
  for (const line of `${head}\n${tail}`.split('\n')) {
    let e: Record<string, unknown>
    try {
      e = JSON.parse(line) as Record<string, unknown>
    } catch {
      continue
    }
    if (typeof e !== 'object' || e === null) continue
    const detail = typeof e.detail === 'string' ? e.detail : undefined
    if (e.type === 'state' && typeof e.s === 'number' && typeof e.state === 'string') {
      view.states.push(e as unknown as AgyState)
    } else if (e.type === 'refused') {
      const code = (REASONS as readonly unknown[]).includes(e.reason) ? (e.reason as ReasonCode) : 'launch_failed'
      view.notStarted = { code, detail }
    } else if (e.type === 'spawn_error') {
      view.notStarted = { code: 'cli_start_failed', detail: String(e.code) }
    } else if (e.type === 'launcher' && typeof e.command === 'string') {
      // A resumed conversation can be started again from its terminal; the newest start counts.
      view.exit = undefined
      view.notStarted = undefined
      view.states = []
      view.launcher = {
        command: e.command,
        args: Array.isArray(e.args) ? e.args.filter((a): a is string => typeof a === 'string') : [],
        ...(typeof e.configDir === 'string' ? { configDir: e.configDir } : {})
      }
      pid = typeof e.pid === 'number' ? e.pid : undefined
    } else if ((e.type === 'exit' || e.type === 'stopped') && typeof e.t === 'number') {
      view.exit = { at: e.t, code: typeof e.code === 'number' ? e.code : null }
      view.notEndedAt = undefined
    } else if (e.type === 'stop_failed' && typeof e.t === 'number') {
      view.notEndedAt = e.t
    }
  }
  if (pid !== undefined && !view.exit && !view.notStarted) {
    const sign = modifiedAt(join(dir, 'alive'))
    const running = isRunning(pid)
    // The process id alone is not enough: Windows gives it to another program soon.
    const oldFor = running && sign !== undefined ? timeSinceFoundOld(dir, sign, now) : undefined
    view.alive = running && (oldFor === undefined || oldFor < NEXT_SIGN_MS)
    if (!view.alive) view.goneAt = sign ?? now
    else if (oldFor !== undefined) view.unsure = true
  }
  return view
}

/** Signs of life that were found old, and when. They stay old, whatever the clock does. */
const oldSigns = new Map<string, { sign: number; foundAt: number }>()

function timeSinceFoundOld(dir: string, sign: number, now: number): number | undefined {
  const known = oldSigns.get(dir)
  if (known?.sign === sign) return since(known.foundAt, now)
  if (since(sign, now) < STALE_MS) return undefined
  oldSigns.set(dir, { sign, foundAt: now })
  return 0
}

interface Ends {
  head: string
  tail: string
  /** The file could not be opened, although it is there or may be. */
  unread?: true
}
const UNREAD: Ends = { head: '', tail: '', unread: true }

/** The start and the end of a file; `tail` is empty when `head` is all of it. */
export function readEnds(file: string, headBytes: number, tailBytes: number): Ends {
  let fd: number
  try {
    fd = openSync(file, 'r')
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'ENOENT' ? { head: '', tail: '' } : UNREAD
  }
  try {
    const size = fstatSync(fd).size
    const part = (from: number, length: number): string => {
      const buf = Buffer.alloc(length)
      return buf.toString('utf8', 0, readSync(fd, buf, 0, length, from))
    }
    if (size <= headBytes + tailBytes) return { head: part(0, size), tail: '' }
    return { head: part(0, headBytes), tail: part(size - tailBytes, tailBytes) }
  } finally {
    closeSync(fd)
  }
}

/**
 * The one line a terminal runs. It holds the launcher's path and nothing else.
 *
 * A terminal starts in the project, and a plain `node` could run a file that lies there: in every shell
 * when PATH has a relative entry, and on Windows without one. cmd.exe looks in the current folder first,
 * and so does a version manager that starts Node through cmd.exe, even when it is called by its full path
 * (Volta; measured). So another shell goes to the launcher's own folder before it starts Node, and the
 * person's own stays in the project.
 *
 * On Windows that is PowerShell, the one program that PowerShell, cmd.exe and Git Bash all start by the
 * same full path: there is never a space in it. It has two current folders: for a PATH entry such as
 * node_modules\.bin it looks in the one of its process, which Set-Location does not change. And it has not
 * loaded its own Set-Location yet: until then a Set-Location.cmd runs that lies on such a PATH, or for the
 * name with its module in front, in a folder of the project with the name of that module. Import-Module is
 * always loaded, and gets a full path (all measured, 5.1).
 */
export function terminalCommand(script: string, platform: NodeJS.Platform = process.platform): string {
  if (platform !== 'win32') return `/bin/sh -c 'cd "$1" && exec node run.cjs' sh ${quotePath(posix.dirname(script), platform)}`
  refuseUnsafe(script, platform)
  const systemRoot = /^[A-Za-z]:\\[\w.-]+$/.exec(process.env.SystemRoot ?? '')?.[0] ?? 'C:\\Windows'
  const literal = (path: string): string => `'${path.replace(/\\/g, '/').replace(/'/g, "''")}'`
  const psHome = `${systemRoot.replace('\\', '/')}/System32/WindowsPowerShell/v1.0`
  const folder = literal(win32.dirname(script))
  const go = [
    `[Environment]::CurrentDirectory = ${folder}`,
    `Import-Module ${psHome}/Modules/Microsoft.PowerShell.Management -ErrorAction Stop`,
    `Set-Location -LiteralPath ${folder} -ErrorAction Stop`,
    `node ${literal(script)}`
  ]
  return `${psHome}/powershell.exe -NoProfile -Command "${go.join('; ')}"`
}

/** Quotes a path for a command that a CLI runs for us, in the same way for every shell it may use. */
export function quotePath(path: string, platform: NodeJS.Platform = process.platform): string {
  refuseUnsafe(path, platform)
  return platform === 'win32' ? `"${path.replace(/\\/g, '/')}"` : `'${path.replace(/'/g, `'\\''`)}'`
}

/** Refuses what a shell would interpret inside quotes. PowerShell ends a string at curly quotes too. */
export function refuseUnsafe(path: string, platform: NodeJS.Platform = process.platform): void {
  const found = (platform === 'win32' ? /["`$%&^|<>!;\u2018-\u201e\r\n\0]/ : /[\r\n\0]/).exec(path)?.[0]
  if (found === undefined) return
  const code = `U+${found.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`
  // Only the character: the path holds the person's name. This comes before anything is started with it.
  throw new LaunchError({ code: 'unsafe_path', detail: found < ' ' ? code : `${found} (${code})` }, true)
}

/** Windows does not tell the two ways of writing it apart. */
function alike(path: string): string {
  return process.platform === 'win32' ? path.replace(/\//g, '\\').toLowerCase() : path
}

/** 'something else' is a file, or a link, which leads somewhere else. Only ENOENT means that nothing is there. */
function whatIsAt(path: string): 'folder' | 'nothing' | 'something else' | 'out of sight' {
  try {
    return lstatSync(path).isDirectory() ? 'folder' : 'something else'
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'ENOENT' ? 'nothing' : 'out of sight'
  }
}

function ensurePlain(folder: string): string {
  try {
    mkdirSync(folder, PRIVATE_DIR)
  } catch (err) {
    throw notStarted(err)
  }
  const found = whatIsAt(folder)
  if (found !== 'folder') throw notStarted(new Error(`${folder} is ${found === 'something else' ? 'a link' : 'not there'}`))
  return folder
}

/** The files come before every process and terminal. */
function notStarted(err: unknown): LaunchError {
  return new LaunchError({ code: 'launch_failed', detail: (err as Error).message }, true)
}

export function isFolder(path: string): boolean {
  try {
    return isAbsolute(path) && statSync(path).isDirectory()
  } catch {
    return false
  }
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}

function modifiedAt(file: string): number | undefined {
  try {
    return statSync(file).mtimeMs
  } catch {
    return undefined
  }
}

function unlinkQuietly(file: string): void {
  try {
    unlinkSync(file)
  } catch {
    // Removed with the folder later.
  }
}
