// Helpers for the provider tests: a home folder, a PATH with fake CLIs, and Orca's terminals.
import { spawn, type ChildProcess } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { after } from 'node:test'
import { fileURLToPath } from 'node:url'
import type { TerminalPort } from '../terminal'

const FAKE_CLI = fileURLToPath(new URL('./fake-cli.cjs', import.meta.url))
export const WINDOWS = process.platform === 'win32'

const cleanups: Array<() => void> = []
after(() => {
  for (const clean of cleanups.reverse()) {
    try {
      clean()
    } catch {
      // Windows may still hold a file of a process that just ended; the folder is in the temp folder.
    }
  }
})

export function tempDir(name = 'cts-'): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), name)))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))
  return dir
}

let nodeDir: string | undefined

/** A folder with Node and nothing else. The folder of the real one can also hold real vendor CLIs. */
function nodeOnly(): string {
  if (nodeDir) return nodeDir
  nodeDir = tempDir('cts-node-')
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

/** A test must never be able to start a real CLI: that could send a task and use quota. */
function assertNoRealCli(dirs: readonly string[]): void {
  for (const dir of dirs) {
    const found = existsSync(dir) ? readdirSync(dir).find((n) => /^(claude|codex|agy|volta)(\.|$)/i.test(n)) : undefined
    if (found) throw new Error(`a real CLI is reachable in this test: ${join(dir, found)}`)
  }
}

export interface Call {
  name: string
  args: string[]
  cwd: string
  stdin?: string
  check?: boolean
  env?: string[]
  configDir?: string
  tools?: string[]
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

/** The npm shim, as cmd-shim writes it. */
export function npmShim(target: string): string {
  return [
    '@ECHO off', 'GOTO start', ':find_dp0', 'SET dp0=%~dp0', 'EXIT /b', ':start', 'SETLOCAL', 'CALL :find_dp0', '',
    'IF EXIST "%dp0%\\node.exe" (', '  SET "_prog=%dp0%\\node.exe"', ') ELSE (', '  SET "_prog=node"', '  SET PATHEXT=%PATHEXT:;.JS;=;%', ')', '',
    `endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\${target}" %*`, ''
  ].join('\r\n')
}

export function world(clis: readonly string[] = ['codex', 'claude', 'agy']): World {
  const dir = tempDir('cts-world-')
  const bin = join(dir, 'bin')
  mkdirSync(bin)
  const others = [nodeOnly(), ...(WINDOWS ? [join(process.env.SystemRoot!, 'System32')] : ['/usr/bin', '/bin'])]
  assertNoRealCli(others)
  const path = [bin, ...others].join(delimiter)
  const env: NodeJS.ProcessEnv = { FAKE_DIR: dir, CLAUDE_CONFIG_DIR: join(dir, 'claude-profile'), EXTRA_SECRET: 'must not be passed on' }
  for (const [k, v] of Object.entries(process.env)) if (!/^(path|claude.*|fake_.*)$/i.test(k)) env[k] = v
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
      const all = existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Call) : []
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
    cleanups.push(() => this.opened.forEach((_, i) => this.end(i, 'SIGKILL')))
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
    const script = /^node (?:"([^"]+)"|'([^']+)')$/.exec(terminal.command)
    if (!script) throw new Error(`unexpected command: ${terminal.command}`)
    // Outside Windows a terminal is a process group of its own, which is hung up as a whole.
    const child = spawn(process.execPath, [(script[1] ?? script[2])!], { env: this.env, stdio: ['ignore', 'pipe', 'pipe'], detached: !WINDOWS })
    terminal.child = child
    let text = ''
    const add = (d: string): void => {
      text += d
      terminal.rows = text.split(/\r?\n/)
    }
    child.stdout!.setEncoding('utf8').on('data', add)
    child.stderr!.setEncoding('utf8').on('data', add)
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

export async function until(check: () => boolean | Promise<boolean>, what: string, ms = 15000): Promise<void> {
  const end = Date.now() + ms
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await new Promise((r) => setTimeout(r, 25))
  }
}
