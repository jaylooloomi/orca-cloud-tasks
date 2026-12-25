// The agent owns the work. These files are display data, never TaskStore records.
import { randomUUID } from 'node:crypto'
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, opendirSync, readSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PROVIDERS, STATUSES, type ProviderId } from './core/types'
import type { TaskRow } from './core/view'
import { SERVICE_NAMES } from './i18n'
import { publishSlots, slots } from './capacity'

export interface Policy {
  enabled: Record<ProviderId, boolean>
  maxLive: number
  autoCheck: boolean
}

const ENTRY = fileURLToPath(new URL('../scripts/agent.mjs', import.meta.url))

/** Resolve from the desktop or its bundled Bun host, never a project directory or PATH. */
function bundledCli(): string | undefined {
  const bin = dirname(process.execPath)
  const runtime = basename(bin) === 'bun-aot' && basename(dirname(bin)) === 'runtime'
  const resource = runtime ? dirname(dirname(bin))
    : process.platform === 'darwin' ? join(bin, '..', 'Resources') : join(bin, 'resources')
  if (basename(resource).toLowerCase() !== 'resources') return undefined
  const file = process.platform === 'win32' ? 'orca.exe' : process.platform === 'darwin' ? 'orca' : 'orca-ide'
  const cli = join(resource, 'bin', file)
  return lstatSync(cli, { throwIfNoEntry: false })?.isFile() ? cli : undefined
}
const MAX_BYTES = 2048
const FIELDS = new Set(['version', 'id', 'provider', 'createdAt', 'updatedAt', 'status', 'queued', 'turns', 'answeredTurn'])

function directory(path: string, create: boolean): boolean {
  if (create) {
    try { mkdirSync(path, { mode: 0o700 }) }
    catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e }
  }
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (!stat) return false
  if (!stat.isDirectory() || stat.isSymbolicLink() ||
    (process.getuid && (stat.uid !== process.getuid() || (stat.mode & 0o022) !== 0))) throw Error('Unsafe agent directory')
  return true
}

function read(path: string): string {
  const before = lstatSync(path)
  if (!before.isFile() || before.nlink !== 1 || before.size > MAX_BYTES) throw Error('Invalid status file')
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
  try {
    const after = fstatSync(fd)
    if (!after.isFile() || after.nlink !== 1 || before.dev !== after.dev || before.ino !== after.ino ||
        (process.getuid && after.uid !== process.getuid())) throw Error('Changed status file')
    const buf = Buffer.alloc(MAX_BYTES + 1)
    const length = readSync(fd, buf)
    if (length > MAX_BYTES || length !== after.size) throw Error('Invalid status size')
    return buf.toString('utf8', 0, length)
  } finally { closeSync(fd) }
}

function parse(name: string, source: string, now: number): TaskRow | undefined {
  const v = JSON.parse(source) as TaskRow & { version: number }
  if (!v || v.version !== 1 || Object.keys(v).some(k => !FIELDS.has(k)) ||
      v.id !== name.slice(0, 32) || !PROVIDERS.includes(v.provider) || !STATUSES.includes(v.status) ||
      typeof v.queued !== 'boolean' || (v.queued && v.status !== 'pending') ||
      !Number.isSafeInteger(v.createdAt) || !Number.isSafeInteger(v.updatedAt) ||
      v.createdAt <= 0 || v.updatedAt < v.createdAt || v.updatedAt > now + 60_000 ||
      now - v.updatedAt > 30 * 86400_000 ||
      !Number.isSafeInteger(v.turns) || v.turns < 0 ||
      (v.answeredTurn !== undefined && (!Number.isSafeInteger(v.answeredTurn) || v.answeredTurn < 1 || v.answeredTurn > v.turns))) return
  const { id, provider, createdAt, updatedAt, queued, turns, answeredTurn } = v
  const status = provider === 'antigravity' && v.status === 'done' ? 'unknown' : v.status
  return { id, provider, createdAt, updatedAt, status, queued, turns, answeredTurn,
    shortTitle: SERVICE_NAMES[provider] + ' #' + id.slice(0, 8) }
}

export class AgentFeed {
  private readonly base: string
  private readonly root: string
  private readonly lease: string
  private written?: string

  constructor(home: string) {
    this.base = join(home, '.orca-cloud-tasks')
    this.root = join(this.base, 'agent-v1')
    this.lease = join(this.root, 'host.json')
  }

  publish(policy: Policy, panelLive = 0): void {
    directory(this.base, true)
    directory(this.root, true)
    publishSlots(this.root, 'panel', panelLive)
    const file = lstatSync(this.lease, { throwIfNoEntry: false })
    if (file && (!file.isFile() || file.nlink !== 1)) throw Error('Unsafe lease')
    const scripts = lstatSync(dirname(ENTRY), { throwIfNoEntry: false })
    if (scripts && !scripts.isDirectory()) throw Error('Unsafe scripts folder')
    const entry = lstatSync(ENTRY, { throwIfNoEntry: false })
    if (entry && (!entry.isFile() || entry.nlink !== 1)) throw Error('Unsafe agent entry')
    const { codex, claude, antigravity } = policy.enabled
    const body = JSON.stringify({ version: 1, entry: ENTRY, cli: bundledCli(), updatedAt: Date.now(),
      enabled: { codex, claude, antigravity }, maxLive: policy.maxLive, autoCheck: policy.autoCheck })
    const tmp = join(this.root, randomUUID() + '.tmp')
    writeFileSync(tmp, body, { mode: 0o600, flag: 'wx' })
    try {
      renameSync(tmp, this.lease)
      this.written = body
    } catch (error) {
      unlinkSync(tmp)
      throw error
    }
  }

  setPanelLive(n: number): void { publishSlots(this.root, 'panel', n) }

  agentLive(): number { return slots(this.root, 'agent') }

  stop(): void {
    try {
      if (this.written && directory(this.base, false) && directory(this.root, false) &&
          read(this.lease) === this.written) unlinkSync(this.lease)
    } catch { /* If inaccessible, the lease still expires after 60 seconds. */ }
  }

  rows(now = Date.now()): TaskRow[] {
    const path = join(this.root, 'rows')
    if (!directory(this.base, false) || !directory(this.root, false) || !directory(path, false)) return []
    const rows: TaskRow[] = []
    const dir = opendirSync(path)
    try {
      for (let i = 0; i < 512; i++) {
        const item = dir.readSync()
        if (!item) break
        if (!item.isFile() || !/^[a-f0-9]{32}\.json$/.test(item.name)) continue
        try {
          const row = parse(item.name, read(join(path, item.name)), now)
          if (row) rows.push(row)
        } catch { /* One invalid or disappearing row must not hide its neighbours. */ }
      }
    } finally { dir.closeSync() }
    return rows.sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id)).slice(0, 100)
  }
}
