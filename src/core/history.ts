import type { ProviderId } from './types'
import type { TaskRow } from './view'

export const FILTERS = ['all', 'active', 'attention', 'ended', 'failures'] as const
export type Filter = typeof FILTERS[number]
export const PAGE = 10
export const MAX_MARKS = 200

export function group(row: TaskRow): 'attention' | 'active' | 'ended' {
  if (row.pendingDelivery) return 'attention'
  if (row.queued || row.status === 'starting' || row.status === 'running') return 'active'
  if (row.status === 'failed' || (row.status === 'done' && row.provider !== 'antigravity')) return 'ended'
  return 'attention'
}

// A new turn (even one that finished while the sidebar was closed) resurfaces automatically.
export function stamp(row: TaskRow) {
  return JSON.stringify([row.id, row.provider, row.createdAt, row.updatedAt, row.turns, row.status])
}

export function matches(row: TaskRow, filter: Filter, provider: ProviderId | null) {
  return (!provider || provider === row.provider) && (filter === 'all' ||
    (filter === 'failures' ? row.status === 'failed' : group(row) === filter))
}

export function history<T extends { task: TaskRow }>(ordered: T[], marks: string[], archived: boolean,
  filter: Filter, provider: ProviderId | null, limit: number) {
  const saved = new Set(marks)
  const filed = (r: TaskRow) => group(r) === 'ended' && saved.has(stamp(r))
  const archivedCount = ordered.filter(({ task }) => filed(task)).length
  const pool = ordered.filter(({ task }) => archived === filed(task))
  const results = pool.filter(({ task }) => matches(task, filter, provider))
  const eligible = results.filter(({ task }) => group(task) === 'ended').map(({ task }) => stamp(task))
  let ended = 0
  const visible = results.filter(({ task }) => group(task) !== 'ended' || ++ended <= limit)
  return { visible, eligible, count: results.length, more: results.length - visible.length, archivedCount,
    hiddenAttention: ordered.filter(({ task }) => group(task) === 'attention' &&
      (archived || !matches(task, filter, provider))).length }
}
