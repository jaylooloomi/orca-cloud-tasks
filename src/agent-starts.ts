// Codex's launcher for the agent command is started by the running plugin, not by the command itself.
// Antigravity runs a chat's command in a Windows job object, and ends every process in it when the command
// ends, detached ones too (measured). The plugin is not in that job.
//
// The command writes the run folder and leaves a request here. The plugin checks that the folder holds exactly
// what the command writes, and starts it. Whether a run was started is decided by the launcher's `taken` file, as
// before, so a request can never lead to a second send.
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { directory, read } from './agent-files'
import { resumeArgs, startArgs } from './providers/codex'
import { RUN_SCRIPT } from './providers/scripts'

/** The installed tree that the command and the plugin both run from: its hash in a real install. */
const INSTALL = basename(fileURLToPath(new URL('..', import.meta.url)))
const RUN = /^[A-Za-z0-9-]{1,64}-\d{1,4}$/
const REQUEST_LIMIT = 65536
/** A request older than this is dropped: its command has long given up. */
const STALE_MS = 60_000
export const START_WAIT_MS = 8_000
const LOOK_MS = 100

/**
 * What the launcher takes from the chat's command. Everything else comes from the plugin's own environment, which
 * is Orca's. Not the whole environment: it would have to be written to disk, secrets included.
 */
const FROM_CALLER = new Set(['PATH', 'PATHEXT', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'VOLTA_HOME',
  'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'NODE_EXTRA_CA_CERTS', 'CODEX_CA_CERTIFICATE'])
const NEVER = /^(ORCA_|GIT_|ELECTRON_|NODE_OPTIONS$|CODEX_HOME$)/i

/** The agent command's copy of the launcher: the empty folder is pinned in it, apart from run.json. */
export function agentLauncher(empty: string): string {
  return "'use strict'\nconst agentCwd = " + JSON.stringify(empty) +
    "\nfor(const k of Object.keys(process.env))if(/^(ORCA_|GIT_|OLDPWD$|INIT_CWD$|NODE_OPTIONS$)/i.test(k))delete process.env[k]\n" + RUN_SCRIPT
}

function carried(env: NodeJS.ProcessEnv): Record<string, string> {
  const found: Record<string, string> = {}
  for (const [name, value] of Object.entries(env)) if (value !== undefined && FROM_CALLER.has(name.toUpperCase())) found[name] = value
  return found
}

const delay = (ms: number): Promise<void> => new Promise(done => setTimeout(done, ms))
const remove = (file: string): boolean => {
  try { unlinkSync(file); return true } catch { return false }
}
const begun = (dir: string): boolean => {
  try { return statSync(join(dir, 'events.jsonl')).size > 0 } catch { return false }
}

/**
 * Asks the plugin to start the launcher in `dir` and waits until it has written its first record. False when it has
 * not: the caller then takes the text back, which fails when a launcher has it after all.
 */
export async function requestStart(root: string, dir: string, env: NodeJS.ProcessEnv, waitMs = START_WAIT_MS): Promise<boolean> {
  const folder = join(root, 'starts')
  let file: string
  try {
    directory(folder, true)
    file = join(folder, basename(dir) + '.json')
    const temp = join(folder, randomUUID() + '.tmp')
    writeFileSync(temp, JSON.stringify({ version: 1, install: INSTALL, run: basename(dir), at: Date.now(),
      node: process.execPath, env: carried(env) }), { mode: 0o600, flag: 'wx' })
    renameSync(temp, file)
  } catch {
    return false
  }
  for (const end = Date.now() + waitMs; Date.now() < end; await delay(LOOK_MS)) if (begun(dir)) return true
  remove(file)
  return begun(dir)
}

/** The arguments Codex gets for a new task or a follow-up, and nothing else. */
function codexArgs(args: unknown): boolean {
  if (!Array.isArray(args) || !args.every(a => typeof a === 'string')) return false
  try {
    const expected = args[1] === 'resume' ? resumeArgs(args[5]) : startArgs(args[4] === '--env' ? args[5] : undefined)
    return JSON.stringify(args) === JSON.stringify(expected)
  } catch {
    return false
  }
}

/** A run folder that holds what the agent command writes for Codex: no other script or program is started. */
function ours(dir: string): boolean {
  if (!directory(dir, false)) return false
  const spec = JSON.parse(read(join(dir, 'run.json'), REQUEST_LIMIT))
  return spec.cli === 'codex' && spec.prompt === 'stdin' && codexArgs(spec.args) && typeof spec.cwd === 'string' &&
    isAbsolute(spec.cwd) && basename(spec.cwd) === 'empty' && read(join(dir, 'run.cjs'), REQUEST_LIMIT) === agentLauncher(spec.cwd)
}

function start(root: string, request: { run: string; node: string; env: Record<string, unknown> }): void {
  const dir = join(root, 'jobs', 'runs', request.run)
  const { node } = request
  if (!RUN.test(request.run) || !ours(dir)) return
  // The Node that runs the command, so the plugin need not find one, and no version manager's shim is in between.
  if (typeof node !== 'string' || !isAbsolute(node) || !/^node(js|-?\d+)?(\.exe)?$/i.test(basename(node)) || !statSync(node).isFile()) return
  const env: NodeJS.ProcessEnv = {}
  const given = carried(request.env as NodeJS.ProcessEnv)
  const replaced = new Set(Object.keys(given).map(name => name.toUpperCase()))
  // Windows calls it "Path": two keys of that name would be two variables.
  for (const [name, value] of Object.entries(process.env)) if (!NEVER.test(name) && !replaced.has(name.toUpperCase())) env[name] = value
  for (const [name, value] of Object.entries(given)) if (typeof value === 'string') env[name] = value
  const child = spawn(node, [join(dir, 'run.cjs'), 'alone'], { cwd: dir, env, stdio: 'ignore', windowsHide: true, detached: true })
  // A launcher that could not be started writes nothing, and the command takes the text back.
  child.on('error', () => {})
  child.unref()
}

/** One look for requests. `root` is ~/.orca-cloud-tasks/agent-v1. */
export function startRequested(root: string, now = Date.now()): void {
  const folder = join(root, 'starts')
  if (!directory(root, false) || !directory(folder, false)) return
  for (const name of readdirSync(folder)) {
    const file = join(folder, name)
    try {
      if (now - statSync(file).mtimeMs > STALE_MS) { remove(file); continue }
      if (!name.endsWith('.json')) continue
      const request = JSON.parse(read(file, REQUEST_LIMIT))
      // Another copy of the plugin shares this folder, and serves its own.
      if (request.version !== 1 || request.install !== INSTALL || request.run + '.json' !== name) continue
      // Only the one that removes it starts it.
      if (remove(file)) start(root, request)
    } catch {
      // A request that cannot be read is left until it is stale.
    }
  }
}

/** For the plugin's process. Returns what ends it. */
export function serveStarts(root: string, everyMs = 200): () => void {
  const timer = setInterval(() => {
    try { startRequested(root) } catch { /* An unsafe folder: the command takes its text back. */ }
  }, everyMs)
  // It keeps no process alive by itself.
  timer.unref()
  return () => clearInterval(timer)
}
