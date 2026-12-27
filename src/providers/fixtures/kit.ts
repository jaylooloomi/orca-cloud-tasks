// Helpers for the provider tests: a home folder, a PATH with fake CLIs, and Orca's terminals.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import fs, {
  chmodSync,
  copyFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { rm } from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { after } from 'node:test'
import { fileURLToPath } from 'node:url'
import type { TerminalPort } from '../terminal'

const FAKE_CLI = fileURLToPath(new URL('./fake-cli.cjs', import.meta.url))
export const WINDOWS = process.platform === 'win32'

/** Everything a test process creates is in here, and it is the only place that CLIs may be started from. */
const ROOT = realpathSync(mkdtempSync(join(tmpdir(), 'cts-')))
export const TEST_CLIS = { within: ROOT }

const terminals: FakeTerminals[] = []
after(async () => {
  for (const t of terminals) t.endAll()
  // Windows keeps the folder of a process for a moment after its end.
  await rm(ROOT, { recursive: true, force: true, maxRetries: 10 })
})

export function tempDir(name = 'dir-'): string {
  return mkdtempSync(join(ROOT, name))
}

const FILE_CALLS = ['lstatSync', 'statSync', 'existsSync', 'openSync', 'readFileSync', 'readdirSync', 'mkdirSync', 'writeFileSync', 'unlinkSync', 'rmdirSync']

/**
 * From now on the code in this process reaches nothing in this folder, as with a home on a share that does
 * not answer: Windows says UNKNOWN then. Returns what ends it.
 */
export function outOfReach(folder: string, calls = FILE_CALLS): () => void {
  const all = fs as unknown as Record<string, (...args: unknown[]) => unknown>
  const real = Object.fromEntries(calls.map((name) => [name, all[name]!]))
  for (const name of calls) {
    all[name] = (path, ...more) => {
      if (typeof path !== 'string' || !path.startsWith(folder)) return real[name]!(path, ...more)
      if (name === 'existsSync') return false
      throw Object.assign(new Error(`UNKNOWN: unknown error, ${name}`), { code: 'UNKNOWN' })
    }
  }
  syncBuiltinESMExports()
  return () => {
    Object.assign(all, real)
    syncBuiltinESMExports()
  }
}

let nodeDir: string | undefined

/** A folder with Node and nothing else. The folder of the real one can also hold real vendor CLIs. */
export function nodeOnly(): string {
  if (nodeDir) return nodeDir
  nodeDir = tempDir('node-')
  const node = join(nodeDir, WINDOWS ? 'node.exe' : 'node')
  if (!WINDOWS) symlinkSync(process.execPath, node)
  else {
    try {
      linkSync(process.execPath, node)
    } catch {
      copyFileSync(process.execPath, node)
    }
  }
  return nodeDir
}

export interface Call {
  name: string
  args: string[]
  pid: number
  cwd: string
  /** The folder as a shell names it for the programs that it starts. */
  pwd?: string
  path: string
  stdin?: string
  /** Another program that it has started. */
  helper?: number
  check?: boolean
  env?: string[]
  configDir?: string
  tools?: string[]
  osc7501?: string
}

export interface World {
  dir: string
  bin: string
  env: NodeJS.ProcessEnv
  /** Installs a fake CLI the way npm does: a .cmd file on Windows, an executable elsewhere. */
  install(name: string): string
  set(name: string, setting: Record<string, unknown>): void
  signal(name: string): void
  transcript(text: string): void
  calls(name?: string): Call[]
}

/** Windows has this compiler on board. */
const CSC = join(process.env.SystemRoot ?? '', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')
export const CAN_COMPILE = WINDOWS && existsSync(CSC)

let shimDir: string | undefined

/** A folder whose node.exe starts another program through cmd.exe, as a version manager may do. */
export function nodeShim(): string {
  if (shimDir) return shimDir
  const dir = tempDir('shim-')
  const source = fileURLToPath(new URL('./node-shim.cs', import.meta.url))
  const r = spawnSync(CSC, ['/nologo', `/out:${join(dir, 'node.exe')}`, source], { encoding: 'utf8', windowsHide: true })
  if (r.status !== 0) throw new Error(`could not compile node-shim.cs: ${r.stdout}${r.stderr}`)
  return (shimDir = dir)
}

/** Puts that "node" on PATH. Returns the file in which it notes whether its console could be seen. */
export function versionManager(w: World, more: NodeJS.ProcessEnv = {}): string {
  const log = join(w.dir, 'windows.txt')
  const PATH = [w.bin, nodeShim(), join(process.env.SystemRoot!, 'System32')].join(';')
  Object.assign(w.env, { PATH, STARTS: process.execPath, WINDOW_PROBE: join(nodeShim(), 'node.exe'), WINDOW_LOG: log, ...more })
  return log
}

/** Programs in a project folder. cmd.exe looks there first, and so does every shell with a relative entry on PATH. */
export function plant(project: string, ...names: string[]): { ran(): string[] } {
  const log = join(project, 'planted.txt')
  for (const name of names) {
    const file = join(project, name)
    mkdirSync(dirname(file), { recursive: true })
    if (!WINDOWS) writeFileSync(file, `#!/bin/sh\necho ${name} >> '${log}'\n`, { mode: 0o755 })
    else for (const ext of ['.cmd', '.bat']) writeFileSync(file + ext, `@echo ${name}>>"${log}"\r\n`)
  }
  return { ran: () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split(/\r?\n/) : []) }
}

/** The npm shim, as cmd-shim writes it. */
export function npmShim(target: string): string {
  return [
    '@ECHO off', 'GOTO start', ':find_dp0', 'SET dp0=%~dp0', 'EXIT /b', ':start', 'SETLOCAL', 'CALL :find_dp0', '',
    'IF EXIST "%dp0%\\node.exe" (', '  SET "_prog=%dp0%\\node.exe"', ') ELSE (', '  SET "_prog=node"', '  SET PATHEXT=%PATHEXT:;.JS;=;%', ')', '',
    `endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\${target}" %*`, ''
  ].join('\r\n')
}

/** Makes a fake CLI one that only a shell can start: a .cmd file that hands over to another command, as Volta's do. */
export function forwarded(w: World, name: string): void {
  writeFileSync(join(w.bin, `${name}.cmd`), '@echo off\r\nforward run %~n0 %*\r\n')
  writeFileSync(join(w.bin, 'forward.cmd'), `@"${process.execPath}" "%~dp0node_modules\\%2\\cli.js" %3 %4 %5 %6 %7 %8 %9\r\n`)
}

export function world(clis: readonly string[] = ['codex', 'claude', 'agy']): World {
  const dir = tempDir('world-')
  const bin = join(dir, 'bin')
  mkdirSync(bin)
  const others = [nodeOnly(), ...(WINDOWS ? [join(process.env.SystemRoot!, 'System32')] : ['/usr/bin', '/bin'])]
  const path = [bin, ...others].join(delimiter)
  const env: NodeJS.ProcessEnv = { FAKE_DIR: dir, CLAUDE_CONFIG_DIR: join(dir, 'claude-profile'), EXTRA_SECRET: 'must not be passed on' }
  // Not passed on: NoDefaultCurrentDirectoryInExePath, which some coding agents set and which hides what
  // cmd.exe does everywhere else, and the folder for CLIs that `npm run verify` sets for Orca.
  for (const [k, v] of Object.entries(process.env)) if (!/^(path|claude.*|cloud_tasks_.*|fake_.*|nodefault.*)$/i.test(k)) env[k] = v
  env.PATH = path
  const w: World = {
    dir,
    bin,
    env,
    install(name) {
      const program = `process.env.FAKE_NAME = ${JSON.stringify(name)}\nprocess.env.FAKE_DIR = ${JSON.stringify(dir)}\nrequire(${JSON.stringify(FAKE_CLI)})\n`
      if (!WINDOWS) {
        writeFileSync(join(bin, name), `#!/usr/bin/env node\n${program}`)
        chmodSync(join(bin, name), 0o755)
        return join(bin, name)
      }
      const at = join('node_modules', name, 'cli.js')
      mkdirSync(dirname(join(bin, at)), { recursive: true })
      writeFileSync(join(bin, at), program)
      writeFileSync(join(bin, `${name}.cmd`), npmShim(at))
      return join(bin, `${name}.cmd`)
    },
    set: (name, setting) => writeFileSync(join(dir, `${name}.json`), JSON.stringify(setting)),
    signal: (name) => writeFileSync(join(dir, name), ''),
    transcript: (text) => writeFileSync(join(dir, 'transcript.txt'), text),
    calls(name) {
      const file = join(dir, 'calls.jsonl')
      // appendFileSync opens the file before writing. Only a newline commits a call.
      const rows = existsSync(file) ? readFileSync(file, 'utf8').split('\n') : []
      rows.pop() // empty after a newline, otherwise still being written
      const all = rows.map((line) => JSON.parse(line) as Call)
      return name === undefined ? all : all.filter((c) => c.name === name)
    }
  }
  clis.forEach((name) => w.install(name))
  return w
}

/** Orca's terminals: runs the script named in the command, as a shell would, and keeps the rows. */
export class FakeTerminals implements TerminalPort {
  readonly opened: Array<{ workspaceId: string; title: string; command: string; child?: ChildProcess; rows: string[] }> = []
  focused: string[] = []
  /** Set to make create() fail; 'late' fails after the terminal was opened. */
  fail: 'before' | 'late' | undefined
  /** Set to keep the terminal from running its command. */
  silent = false

  constructor(private readonly env: NodeJS.ProcessEnv) {
    terminals.push(this)
  }

  endAll(): void {
    this.opened.forEach((_, i) => this.end(i, 'SIGKILL'))
  }

  async create(input: { workspaceId: string; title: string; command: string }): Promise<string> {
    if (this.fail === 'before') throw new Error('no such workspace')
    const terminal: (typeof this.opened)[number] = { ...input, rows: [] }
    this.opened.push(terminal)
    if (!this.silent) this.run(this.opened.length - 1)
    if (this.fail === 'late') throw new Error('timed out')
    return `term-${this.opened.length - 1}`
  }

  /** Runs the terminal's command (again). */
  run(index: number): ChildProcess {
    const terminal = this.opened[index]!
    const path = /(?:; node| sh) '((?:[^']|'')+)'"?$/.exec(terminal.command)?.[1]
    if (path === undefined) throw new Error(`unexpected command: ${terminal.command}`)
    // Outside Windows a terminal is a process group of its own, which is hung up as a whole.
    const child = spawn(process.execPath, [WINDOWS ? path.replace(/''/g, "'") : join(path, 'run.cjs')], { env: this.env, stdio: ['ignore', 'pipe', 'pipe'], detached: !WINDOWS })
    terminal.child = child
    let text = ''
    const add = (d: string): void => {
      text += d
      terminal.rows = text.split(/\r?\n/)
    }
    child.stdout!.setEncoding('utf8').on('data', add)
    child.stderr!.setEncoding('utf8').on('data', add)
    // A terminal shows both together, and so does this.
    helpers.push({ name: `terminal ${index}`, child, said: () => text })
    return child
  }

  async read(terminalId: string): Promise<readonly string[] | undefined> {
    return this.opened[Number(terminalId.slice(5))]?.rows
  }

  async focus(terminalId: string): Promise<boolean> {
    this.focused.push(terminalId)
    return this.opened[Number(terminalId.slice(5))] !== undefined
  }

  close(terminalId: string): void {
    this.end(Number(terminalId.slice(5)), 'SIGHUP')
  }

  private end(index: number, signal: 'SIGHUP' | 'SIGKILL'): void {
    const child = this.opened[index]?.child
    if (child?.pid === undefined) return
    // Windows ends the children of a process together with it.
    if (WINDOWS) return void child.kill('SIGKILL')
    try {
      process.kill(-child.pid, signal)
    } catch {
      // Nothing runs in it any more.
    }
  }
}

export function isRunning(pid: number): boolean {
  try {
    return process.kill(pid, 0)
  } catch {
    return false
  }
}

/** The programs that the tests started, and what each wrote to stderr. */
const helpers: Array<{ name: string; child: ChildProcess; said: () => string }> = []

/** Keeps what a helper writes to stderr, for the message of a test that fails. Start it with stderr as a pipe. */
export function heard<T extends ChildProcess>(name: string, child: T): T {
  let said = ''
  child.stderr?.setEncoding('utf8').on('data', (d: string) => (said += d))
  child.on('error', (err) => (said += String(err)))
  helpers.push({ name, child, said: () => said })
  return child
}

/** The last helpers, how they ended, and the end of what they wrote. */
export function helpersSaid(): string {
  return helpers.slice(-5).map(({ name, child, said }) =>
    `\n[${name}: ${child.exitCode ?? child.signalCode ?? 'still running'}] ${said().trim().slice(-600) || 'wrote no error'}`).join('')
}

/** Waits for the end of a process. A test that waits without a limit hangs instead of failing. */
export async function ended(child: ChildProcess): Promise<number | null> {
  await until(() => child.exitCode !== null || child.signalCode !== null, 'the end of a process')
  return child.exitCode
}

/** Looks every 25 ms, so what lasts no longer than that can be missed. `what` can be a function, to say how it is when the time is over. */
export async function until(check: () => boolean | Promise<boolean>, what: string | (() => string), ms = 15000): Promise<void> {
  const end = Date.now() + ms
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${typeof what === 'string' ? what : what()}${helpersSaid()}`)
    await new Promise((r) => setTimeout(r, 25))
  }
}

/**
 * Moves or deletes a folder of a run. The launcher writes that it ends a moment before its process has ended, and
 * Windows lets nobody move or delete a folder that a process still uses.
 */
export async function onceUnused(work: () => void): Promise<void> {
  let refused: unknown
  const done = (): boolean => {
    try {
      work()
      return true
    } catch (err) {
      refused = err
      return false
    }
  }
  await until(done, () => `a folder that no process uses: ${String(refused)}`)
}
