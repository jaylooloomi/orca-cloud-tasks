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

/** Unknown, and nothing is pending, running or waiting for an answer. Only these may be archived as unknown.
 * A Claude task whose question is open is waiting for the person, so it is never one of these. */
export function unknownOf(row: TaskRow): boolean {
  return row.status === 'unknown' && !row.pendingDelivery && row.unknownKind !== 'waiting_answer' && group(row) === 'attention'
}

/** A stopped Antigravity whose answer is already in the chat: it needs nothing from the person. */
export function attention(row: TaskRow): boolean {
  return group(row) === 'attention' && !(row.stoppedAnswer && !row.pendingDelivery)
}

// A new turn (even one that finished while the sidebar was closed) resurfaces automatically.
// Only status and turn changes are in here: a plain check that changes nothing keeps the stamp.
export function stamp(row: TaskRow) {
  return JSON.stringify([row.id, row.provider, row.createdAt, row.updatedAt, row.turns, row.status])
}

/** Confirmation key for one batch: a change of the set, of either kind, cancels it. */
export function signature(kind: 'ended' | 'unknown', stamps: string[]) {
  return kind + JSON.stringify([...stamps].sort())
}

export function matches(row: TaskRow, filter: Filter, provider: ProviderId | null) {
  return (!provider || provider === row.provider) && (filter === 'all' ||
    (filter === 'failures' ? row.status === 'failed' : filter === 'attention' ? attention(row) : group(row) === filter))
}

export function history<T extends { task: TaskRow }>(ordered: T[], marks: string[], archived: boolean,
  filter: Filter, provider: ProviderId | null, limit: number) {
  const saved = new Set(marks)
  const filed = (r: TaskRow) => (group(r) === 'ended' || unknownOf(r)) && saved.has(stamp(r))
  const archivedCount = ordered.filter(({ task }) => filed(task)).length
  const pool = ordered.filter(({ task }) => archived === filed(task))
  const results = pool.filter(({ task }) => matches(task, filter, provider))
  // The archive restores everything it shows. The list archives finished tasks, and unknown ones in their own batch.
  const eligible = results.filter(({ task }) => archived || group(task) === 'ended').map(({ task }) => stamp(task))
  const unknown = archived ? [] : results.filter(({ task }) => unknownOf(task)).map(({ task }) => stamp(task))
  let ended = 0
  const visible = results.filter(({ task }) => group(task) !== 'ended' || ++ended <= limit)
  return { visible, eligible, unknown, count: results.length, more: results.length - visible.length, archivedCount,
    hiddenAttention: ordered.filter(({ task }) => attention(task) && !filed(task) &&
      (archived || !matches(task, filter, provider))).length }
}
