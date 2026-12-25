// A short-lived projection for the requesting chat. Only the worker publishes.
// The caller derives its path from the current session, workspace and ticket.
import { lstatSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { directory, read } from './agent-files'
import { PROVIDERS, STATUSES, type TaskRecord } from './core/types'

const DAY = 86400000
export const isRoute = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)

function folder(home: string, create: boolean) {
  const base = join(home, '.orca-cloud-tasks')
  const root = join(base, 'agent-v1')
  const path = join(root, 'results')
  if (directory(base, false) && directory(root, false) && directory(path, create)) return path
}

function visible(t: Pick<TaskRecord, 'provider' | 'status' | 'lastReply' | 'replyTurn'>) {
  const { provider, lastReply } = t
  const status = provider === 'antigravity' && t.status === 'done' ? 'unknown' : t.status
  const answer = status === 'done' && t.replyTurn === 1 && typeof lastReply === 'string' && lastReply.trim()
  return { provider, status, ...(answer ? { reply: lastReply } : {}) }
}

export function publishResults(home: string, tasks: TaskRecord[], owned: Set<string>, now = Date.now()): string[] {
  const rows = tasks.filter(t => t.returnRoute && t.panel && /^panel:agent-[a-f0-9]{32}$/.test(t.idempotencyKey) &&
    (t.turns === 1 || (t.turns === 0 && t.queued)) && now - t.updatedAt < DAY && t.updatedAt <= now)
  const root = folder(home, rows.length > 0)
  if (!root) return []
  const next = new Map<string, string>()
  for (const task of rows) {
    if (!isRoute(task.returnRoute)) continue
    const safe = task.provider === 'claude' && task.originalTurn !== true ? { ...task, lastReply: undefined } : task
    next.set(task.returnRoute, JSON.stringify({ ...visible(safe), updatedAt: task.updatedAt }))
  }
  // Other installations can share this directory. An empty task list does not
  // prove that a neighbour's files can be removed. Expired copies are inert.
  for (const name of readdirSync(root)) {
    if (!/^[a-f0-9]{64}(?:\.tmp)?$/.test(name) || next.has(name)) continue
    const path = join(root, name)
    try {
      const stat = lstatSync(path)
      if (stat.isFile() && (owned.has(name) || now - stat.mtimeMs >= DAY)) {
        unlinkSync(path)
        owned.delete(name)
      }
    } catch { /* Inaccessible copies are omitted from the lease. Retry next sync. */ }
  }
  const published: string[] = []
  for (const [route, data] of next) {
    const file = join(root, route)
    try {
      if (!lstatSync(file, { throwIfNoEntry: false }) || read(file, 262144) !== data) {
        const tmp = file + '.tmp'
        if (lstatSync(tmp, { throwIfNoEntry: false })?.isFile()) unlinkSync(tmp)
        try {
          writeFileSync(tmp, data, { mode: 0o600, flag: 'wx' })
          renameSync(tmp, file)
        } catch (e) {
          if (lstatSync(tmp, { throwIfNoEntry: false })?.isFile()) unlinkSync(tmp)
          throw e
        }
      }
      owned.add(route)
      published.push(route)
    } catch { /* One unreadable task must not prevent withdrawal of another. */ }
  }
  return published
}

export function readResult(home: string, route: string, now = Date.now()) {
  const root = folder(home, false)
  if (!root || !isRoute(route)) return
  const path = join(root, route)
  if (!lstatSync(path, { throwIfNoEntry: false })) return
  const v = JSON.parse(read(path, 262144))
  if (!v || !PROVIDERS.includes(v.provider) || !STATUSES.includes(v.status) ||
      !Number.isSafeInteger(v.updatedAt) || v.updatedAt > now || now - v.updatedAt >= DAY) return
  return visible({ provider: v.provider, status: v.status, lastReply: v.reply, replyTurn: 1 })
}
