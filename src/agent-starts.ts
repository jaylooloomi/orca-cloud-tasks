// In an Antigravity chat, Codex's launcher for the agent command is started by the running plugin, not by the
// command. Antigravity runs a chat's command in a Windows job object, and ends every process in it when the
// command ends, detached ones too (measured). The plugin is not in that job. Other chats keep the direct start.
//
// A request names a task and a turn, and nothing else. The plugin starts it only when the task it finds stored
// is a new direct dispatch of an Antigravity chat, as Orca says now, and builds everything it runs itself: the
// script and the arguments from the code it ships, the CLI and Node from its own PATH, with its own environment.
//
// What this does not do: the stored task is written by the chat's command. A process that can write these files
// and knows the id of an Antigravity chat can make up a task and have its text sent with your Codex sign-in.
// It cannot choose the program, the arguments, the folder or the environment.
import { execFile, spawn as spawnProcess } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { directory, read } from './agent-files'
import { bundledCli, hostPath, nodeOnPath } from './agent-feed'
import type { TaskRecord } from './core/types'
import { cliSource } from './providers/clis'
import { resumeArgs, startArgs } from './providers/codex'
import { RunFolders } from './providers/runs'
import { RUN_SCRIPT } from './providers/scripts'

const ID = /^[a-f0-9]{32}$/
const REQUEST_LIMIT = 256
const DATABASE_LIMIT = 6 * 1024 * 1024
/** A task whose receipt is older than this is not started: its command has long given up. */
const RECENT_MS = 30_000
/** Files left in the request folder are removed after this. */
const STALE_MS = 60_000
export const START_WAIT_MS = 8_000
const LOOK_MS = 100
const NEVER = /^(ORCA_|GIT_|ELECTRON_|NODE_OPTIONS$|CODEX_HOME$)/i

const hash = (...parts: unknown[]): string => createHash('sha256').update(JSON.stringify(parts)).digest('hex')
/** What the receipt of a dispatch keeps of its text. */
export const textHash = (text: string): string => hash(text)

/** The agent command's copy of the launcher: the empty folder is pinned in it, apart from run.json. */
export function agentLauncher(empty: string): string {
  return "'use strict'\nconst agentCwd = " + JSON.stringify(empty) +
    "\nfor(const k of Object.keys(process.env))if(/^(ORCA_|GIT_|OLDPWD$|INIT_CWD$|NODE_OPTIONS$)/i.test(k))delete process.env[k]\n" + RUN_SCRIPT
}

const delay = (ms: number): Promise<void> => new Promise(done => setTimeout(done, ms))
const remove = (file: string): boolean => {
  try { unlinkSync(file); return true } catch { return false }
}

/**
 * Asks the plugin to start the turn and waits until the launcher has written its first record. False when it has
 * not: the caller then takes the text back, which fails when a launcher has it after all.
 */
export async function requestStart(root: string, task: Pick<TaskRecord, 'id' | 'turns' | 'runDir'>, waitMs = START_WAIT_MS): Promise<boolean> {
  const folder = join(root, 'starts')
  const begun = (): boolean => {
    try { return statSync(join(task.runDir!, 'events.jsonl')).size > 0 } catch { return false }
  }
  const file = join(folder, `${task.id}-${task.turns}.json`)
  try {
    directory(folder, true)
    const temp = join(folder, randomUUID() + '.tmp')
    writeFileSync(temp, JSON.stringify({ version: 1, id: task.id, turn: task.turns }), { mode: 0o600, flag: 'wx' })
    renameSync(temp, file)
  } catch {
    return false
  }
  for (const end = Date.now() + waitMs; Date.now() < end; await delay(LOOK_MS)) if (begun()) return true
  remove(file)
  return begun()
}

export interface Starter {
  /** The plugin's own setting, not the lease, which others can write. */
  enabled: () => boolean
  /** What Orca says about a chat. */
  show?: (session: string) => Promise<unknown>
  spawn?: typeof spawnProcess
  now?: () => number
}

async function showSession(session: string): Promise<unknown> {
  const cli = bundledCli()
  if (!cli) return
  // As the background helper runs it: without what a session of Orca's would have set.
  const env = { ...process.env }
  for (const name in env) if (/^(ORCA_|GIT_|NODE_OPTIONS$|NODE_PATH$)/i.test(name)) delete env[name]
  const { stdout } = await promisify(execFile)(cli, ['agent', 'show', 'orca_session_id:' + session, '--environment', 'local', '--json'],
    { env, windowsHide: true, timeout: 5000, maxBuffer: 1024 * 1024 })
  const answer = JSON.parse(stdout)
  return answer.ok ? answer.result : undefined
}

/** The stored task that this request may start, with its owner; undefined when it may not. */
function startable(root: string, id: string, turn: number, now: number): { task: TaskRecord; owner: string; text: string } | undefined {
  const db = JSON.parse(read(join(root, 'private.json'), DATABASE_LIMIT))
  const task = db.kv?.['task.' + id] as TaskRecord | undefined
  const owner = db.owners?.[id]
  const route = db.routes?.[id]
  if (!task || task.id !== id || task.provider !== 'codex' || task.status !== 'starting' || task.queued || task.panel ||
      task.environment !== undefined || task.turns !== turn || typeof owner !== 'string' || !ID.test(id) ||
      !/^[a-f0-9]{64}$/.test(owner) || task.workspace?.id !== owner ||
      route?.owner !== owner || route.provider !== 'codex' || route.turn !== turn) return
  const text = turn === 1 ? task.prompt : task.followUp
  if (typeof text !== 'string') return
  const receipts = Object.values(db.requests ?? {}) as { id?: string; turn?: number; direct?: boolean; smoke?: boolean; at?: number; text?: string }[]
  const receipt = receipts.find(r => r.id === id && r.turn === turn)
  if (!receipt || receipt.direct !== true || receipt.smoke === true || receipt.text !== textHash(text) ||
      !Number.isSafeInteger(receipt.at) || now - receipt.at! > RECENT_MS || receipt.at! > now + 5000) return
  return { task, owner, text }
}

/** Orca's own word, asked now: the chat that owns the task is an Antigravity chat on this computer. */
async function fromAntigravity(root: string, owner: string, show: (session: string) => Promise<unknown>): Promise<boolean> {
  const { session } = JSON.parse(read(join(root, 'addresses', owner + '.json'), 256))
  if (typeof session !== 'string' || !/^[a-f0-9-]{36}$/.test(session)) return false
  const shown = await show(session) as { orcaSessionId?: string; places?: { orcaSessionId?: string; hostId?: string; agent?: string; worktreeId?: string }[] } | undefined
  const place = shown?.places?.[0]
  return shown?.orcaSessionId === session && shown.places!.length === 1 && place?.orcaSessionId === session &&
    place.hostId === 'local' && place.agent === 'antigravity' && typeof place.worktreeId === 'string' &&
    hash(session, place.worktreeId) === owner
}

async function start(root: string, id: string, turn: number, starter: Starter): Promise<void> {
  const now = starter.now ?? Date.now
  const claimed = startable(root, id, turn, now())
  if (!claimed || !starter.enabled() || !(await fromAntigravity(root, claimed.owner, starter.show ?? showSession))) return
  // Asking Orca took a moment, in which the command can have given up.
  const found = startable(root, id, turn, now())
  const node = nodeOnPath()
  if (!found || !node || !starter.enabled()) return
  const { task, text } = found
  const base = join(root, 'jobs')
  const runs = new RunFolders(base, cliSource())
  const dir = runs.pathOf(id, turn)
  if (task.runDir !== dir) return
  const args = task.cloudId ? resumeArgs(task.cloudId) : startArgs()
  const empty = runs.ensureNeutral()
  if (!directory(empty, false) || readdirSync(empty).length) return
  // Fails when the folder is there: started before, withdrawn, or made by someone else. Nothing in it is run.
  runs.create(dir, { cli: 'codex', args, prompt: 'stdin', cwd: empty, textOnly: true, hostPath: hostPath() }, text)
  writeFileSync(join(dir, 'run.cjs'), agentLauncher(empty), { mode: 0o600 })
  // Withdrawn while the files were written: the text does not stay.
  if (statSync(join(dir, 'taken'), { throwIfNoEntry: false })) return void remove(join(dir, 'prompt.txt'))
  const env = { ...process.env }
  for (const name in env) if (NEVER.test(name)) delete env[name]
  const child = (starter.spawn ?? spawnProcess)(node, [join(dir, 'run.cjs'), 'detach'], { cwd: dir, env, stdio: 'ignore', windowsHide: true })
  // A launcher that could not be started writes nothing, and the command takes the text back.
  child.on('error', () => {})
  child.unref()
}

/** One look for requests. `root` is ~/.orca-cloud-tasks/agent-v1. Every request is removed, started or not. */
export async function startRequested(root: string, starter: Starter): Promise<void> {
  const now = (starter.now ?? Date.now)()
  const folder = join(root, 'starts')
  if (!directory(root, false) || !directory(folder, false)) return
  for (const name of readdirSync(folder)) {
    const file = join(folder, name)
    try {
      if (!name.endsWith('.json')) {
        if (now - statSync(file).mtimeMs > STALE_MS) remove(file)
        continue
      }
      let request
      try { request = JSON.parse(read(file, REQUEST_LIMIT)) } finally {
        // Only the one that removes it goes on.
        if (!remove(file)) request = undefined
      }
      const { version, id, turn, ...more } = request ?? {}
      if (version !== 1 || Object.keys(more).length || typeof id !== 'string' || !ID.test(id) ||
          !Number.isSafeInteger(turn) || turn < 1 || name !== `${id}-${turn}.json`) continue
      await start(root, id, turn, starter)
    } catch {
      // Refused. The command takes its text back.
    }
  }
}

/** For the plugin's process. Returns what ends it. */
export function serveStarts(root: string, starter: Starter, everyMs = 200): () => void {
  let looking = false
  const timer = setInterval(() => {
    if (looking) return
    looking = true
    startRequested(root, starter).catch(() => { /* An unsafe folder: the command takes its text back. */ })
      .finally(() => { looking = false })
  }, everyMs)
  // It keeps no process alive by itself.
  timer.unref()
  return () => clearInterval(timer)
}
