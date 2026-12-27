// The agent owns the work. These files are display data, never TaskStore records.
import { randomUUID } from 'node:crypto'
import { lstatSync, statSync, opendirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { directory, read } from './agent-files'
import { basename, dirname, join, delimiter, isAbsolute } from 'node:path'
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { PROVIDERS, REASONS, STATUSES, type ProviderId, type ReasonCode } from './core/types'
import { unknownKind } from './core/unknown'
import type { TaskRow } from './core/view'
import { SERVICE_NAMES } from './i18n'
import { publishSlots, slots } from './capacity'
import { fullFolder } from './host-path'

export interface Policy {
  enabled: Record<ProviderId, boolean>
  maxLive: number
  autoCheck: boolean
  results?: string[]
}

const ENTRY = fileURLToPath(new URL('../scripts/agent.mjs', import.meta.url))
/** The most that agent.mjs, run.mjs, the MCP server and the helper read of the lease. */
const LEASE_LIMIT = 16384

/**
 * The absolute folders of PATH in this process (Orca's own, which is the full one). A shell of a chat can have a
 * reduced PATH, which is why the helper gets these too. Short and checked: a relative entry means a project folder.
 */
export function hostPath(): string[] {
  const dirs: string[] = []
  let length = 0
  for (const raw of (process.env.PATH ?? '').split(delimiter)) {
    const dir = raw.replace(/^"(.*)"$/, '$1')
    if (!fullFolder(dir) || dirs.includes(dir)) continue
    if (dirs.length >= 64 || length + dir.length > 6000) break
    dirs.push(dir)
    length += dir.length
  }
  return dirs
}

/**
 * The lease as text, within the limit of its readers: a larger one they refuse, and then every cloud tool does.
 * Folders go first, the last one first, and only then results.
 */
function fitted<T extends { path?: string[]; results?: string[] }>(lease: T): string {
  let body = JSON.stringify(lease)
  while (Buffer.byteLength(body) > LEASE_LIMIT) {
    if (lease.path?.length) lease.path.pop()
    else if (lease.results?.length) lease.results.pop()
    else break
    body = JSON.stringify(lease)
  }
  return body
}

/** Node in a folder of this process's own PATH, never of a project. */
export function nodeOnPath(): string | undefined {
  const executable = process.platform === 'win32' ? 'node.exe' : 'node'
  return (process.env.PATH ?? '').split(delimiter).map(dir => dir.replace(/^"(.*)"$/, '$1'))
    .filter(isAbsolute).map(dir => join(dir, executable)).find(file => {
      try { return statSync(file).isFile() } catch { return false }
    })
}

/** Resolve from the desktop or its bundled Bun host, never a project directory or PATH. */
export function bundledCli(): string | undefined {
  const bin = dirname(process.execPath)
  const runtime = basename(bin) === 'bun-aot' && basename(dirname(bin)) === 'runtime'
  const resource = runtime ? dirname(dirname(bin))
    : process.platform === 'darwin' ? join(bin, '..', 'Resources') : join(bin, 'resources')
  if (basename(resource).toLowerCase() !== 'resources') return undefined
  const file = process.platform === 'win32' ? 'orca.exe' : process.platform === 'darwin' ? 'orca' : 'orca-ide'
  const cli = join(resource, 'bin', file)
  return lstatSync(cli, { throwIfNoEntry: false })?.isFile() ? cli : undefined
}
const FIELDS = new Set(['version', 'id', 'provider', 'createdAt', 'updatedAt', 'status', 'queued', 'turns', 'answeredTurn'])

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

/**
 * The one word that says why the helper failed: the refusal it printed (an enumerated name), a timeout, or that it
 * printed nothing usable. Anything else is reduced to `no_result`, so no path, ID or other text reaches the log.
 */
export function helperKind(error: { code?: unknown; killed?: unknown }, stdout: unknown): string {
  if (error.killed === true) return 'timeout'
  try {
    const word = JSON.parse(String(stdout)).error
    if (typeof word === 'string' && /^[a-z_]{1,48}$/.test(word)) return word
  } catch { /* Not a refusal the helper printed. */ }
  return 'no_result'
}

/** Folder of the reasons, next to rows/. A 1.3.0 reader rejects any extra field of a row, and stops after 512 rows. */
const REASONS_DIR = 'reasons'

/** A reason counts only for the turn and the update of the row it was written with; otherwise it is stale. */
function reasonOf(path: string, turns: number, updatedAt: number): { reason?: ReasonCode; current: boolean } {
  try {
    const why = JSON.parse(read(path, 4096))
    const current = why?.version === 2 && why.turns === turns && why.updatedAt === updatedAt
    const reason = current && REASONS.includes(why.reason) ? why.reason as ReasonCode : undefined
    return { reason, current }
  } catch {
    return { current: false }
  }
}

export class AgentFeed {
  private readonly base: string
  private readonly root: string
  private readonly lease: string
  private written?: string
  private pumping = false
  /** Unknown rows whose reason is missing or stale, keyed by row and turn. */
  private missingReason: string[] = []
  /** Requests made per key in this plugin run. A busy lock writes nothing, so a request may be repeated. */
  private asks = new Map<string, { tries: number; at: number }>()

  /** Told what stopped the helper, as one fixed word (never a path, ID or text), or undefined when a run was clean. */
  constructor(home: string, private readonly report: (kind: string | undefined) => void = () => {}) {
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
    const body = fitted({ version: 1, entry: ENTRY, cli: bundledCli(), updatedAt: Date.now(),
      results: policy.results?.length ? [...policy.results] : undefined,
      enabled: { codex, claude, antigravity }, maxLive: policy.maxLive, autoCheck: policy.autoCheck, path: hostPath() })
    this.writeLease(body)
  }

  // Revoke a stale receipt immediately without extending the settings lease.
  setResults(results: string[]): void {
    if (!this.written) return
    const lease = JSON.parse(this.written)
    if (JSON.stringify(lease.results ?? []) === JSON.stringify(results)) return
    if (read(this.lease, LEASE_LIMIT) !== this.written) return
    this.writeLease(fitted({ ...lease, results: results.length ? [...results] : undefined }))
  }

  private writeLease(body: string): void {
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
          read(this.lease, LEASE_LIMIT) === this.written) unlinkSync(this.lease)
    } catch { /* If inaccessible, the lease still expires after 60 seconds. */ }
  }

  // This process never reads private.json. Its metadata detects a missing
  // public projection after an interrupted write. Only the fixed installed
  // helper opens the database and verifies the original destination.
  private deliveries(now: number, installed: boolean): TaskRow[] {
    if (!directory(this.base, false) || !directory(this.root, false)) return []
    const db = lstatSync(join(this.root, 'private.json'), { throwIfNoEntry: false })
    if (!db?.isFile() || db.nlink !== 1 || db.size > 6 * 1024 * 1024) return []
    const rows: TaskRow[] = []
    let due = true
    try {
      const index = JSON.parse(read(join(this.root, 'delivery-index.json'), 256 * 1024))
      if (index.version !== 1 || !Array.isArray(index.rows) || index.rows.length > 512) throw Error()
      for (const entry of index.rows) {
        const { id, provider, status, createdAt, updatedAt, turns, pendingDelivery } = entry
        if (typeof id !== 'string' || !/^[0-9a-f]{32}$/.test(id) || !Number.isSafeInteger(pendingDelivery) ||
            pendingDelivery < 1 || pendingDelivery > 512 || !['failed','unknown','done'].includes(status)) continue
        // Unacknowledged results survive the 30-day history filter.
        if (!Number.isSafeInteger(updatedAt) || updatedAt > now + 60_000) continue
        const row = parse(id + '.json', JSON.stringify({ version: 1, id, provider, status,
          createdAt, updatedAt, turns, queued: false }), updatedAt)
        if (row) rows.push({ ...row, pendingDelivery })
      }
      due = index.size !== db.size || Math.abs(index.mtime - db.mtimeMs) >= 1 || index.live !== this.agentLive() ||
        (index.wake !== null && (!Number.isSafeInteger(index.wake) || index.wake <= now))
    } catch { /* Rebuild from the durable source. */ }
    if (installed && due && !this.pumping && this.written) this.pulse()
    return rows
  }

  private pulse(): void {
    const root = dirname(dirname(ENTRY))
    if (basename(dirname(root)) !== 'jaylooloomi.cloud-tasks' || !/^[a-f0-9]{64}$/.test(basename(root))) return
    const node = nodeOnPath()
    if (!node) return
    const env = { ...process.env }
    for (const key in env) if (/^(ORCA_|GIT_|NODE_OPTIONS$|NODE_PATH$|OLDPWD$|INIT_CWD$)/i.test(key)) delete env[key]
    this.pumping = true
    try {
      execFile(node, [ENTRY, '--delivery-pulse'], { env, cwd: this.root, windowsHide: true, timeout: 180000 },
        (error, stdout) => {
          this.pumping = false
          this.report(error ? helperKind(error, stdout) : undefined)
        })
    } catch { this.pumping = false }
  }

  rows(now = Date.now(), installed = false): TaskRow[] {
    const pending = this.deliveries(now, installed)
    const list = this.recent(now)
    // At most three requests per row and turn in this run, at least a minute apart. A request that wrote
    // nothing (busy lock, failed helper) is tried again; a current reason stops the requests (it is not missing).
    for (const key of [...this.asks.keys()]) if (!this.missingReason.includes(key)) this.asks.delete(key)
    const due = this.missingReason.filter(key => {
      const ask = this.asks.get(key)
      return !ask || (ask.tries < 3 && now - ask.at >= 60_000)
    })
    if (installed && due.length && !this.pumping && this.written) {
      for (const key of due) this.asks.set(key, { tries: (this.asks.get(key)?.tries ?? 0) + 1, at: now })
      this.pulse()
    }
    const byId = new Map(list.map(r => [r.id, r]))
    for (const row of pending) {
      const current = byId.get(row.id)
      if (current && current.provider === row.provider && current.turns >= row.turns && current.updatedAt >= row.updatedAt)
        current.pendingDelivery = row.pendingDelivery
      else byId.set(row.id, row)
    }
    return [...byId.values()]
  }

  private recent(now: number): TaskRow[] {
    const path = join(this.root, 'rows')
    if (!directory(this.base, false) || !directory(this.root, false) || !directory(path, false)) return []
    const rows: TaskRow[] = []
    this.missingReason = []
    const reasons = join(this.root, REASONS_DIR)
    const hasReasons = directory(reasons, false)
    const dir = opendirSync(path)
    try {
      for (let i = 0; i < 512; i++) {
        const item = dir.readSync()
        if (!item) break
        if (!item.isFile() || !/^[a-f0-9]{32}\.json$/.test(item.name)) continue
        try {
          const row = parse(item.name, read(join(path, item.name)), now)
          if (row && row.status === 'unknown') {
            const found = hasReasons ? reasonOf(join(reasons, item.name), row.turns, row.updatedAt) : { current: false }
            if (!found.current) this.missingReason.push(`${row.id}:${row.turns}:${row.updatedAt}`)
            const why = unknownKind(found.reason)
            // Antigravity stopped with its answer read: the same test as core/agy-answer.ts, from fields the row has.
            const stoppedAnswer = row.provider === 'antigravity' && found.reason === 'agy_stopped' && row.answeredTurn === row.turns
            rows.push({ ...row, ...(why ? { unknownKind: why } : {}), ...(stoppedAnswer ? { stoppedAnswer: true as const } : {}) })
          } else if (row) rows.push(row)
        } catch { /* One invalid or disappearing row must not hide its neighbours. */ }
      }
    } finally { dir.closeSync() }
    return rows.sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id)).slice(0, 100)
  }
}
