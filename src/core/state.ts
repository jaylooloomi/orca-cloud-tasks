// State machine. Every status change goes through transition(), so an illegal move throws
// instead of silently marking a task done. See docs/PLAN.md section 4.
import { MAX_EVIDENCE, type Evidence, type TaskRecord, type TaskStatus } from './types'

const NEXT: Record<TaskStatus, readonly TaskStatus[]> = {
  pending: ['starting'],
  starting: ['running', 'needs_input', 'done', 'failed', 'unknown'],
  running: ['needs_input', 'done', 'failed', 'unknown'],
  needs_input: ['running', 'done', 'failed', 'unknown'],
  unknown: ['running', 'needs_input', 'done', 'failed'],
  // Only Codex can continue a finished task (a new turn). Callers check the provider.
  done: ['running'],
  failed: []
}

/** Live tasks hold a concurrency slot. */
export function isLive(status: TaskStatus): boolean {
  return status === 'starting' || status === 'running' || status === 'needs_input'
}

export function canTransition(from: TaskStatus, to: TaskStatus): boolean {
  return NEXT[from].includes(to)
}

export class IllegalTransition extends Error {
  readonly code = 'illegal_transition'
  constructor(from: TaskStatus, to: TaskStatus) {
    super(`cannot move a task from ${from} to ${to}`)
  }
}

/** Returns a new record; the input is not changed. */
export function transition(
  task: TaskRecord,
  to: TaskStatus,
  evidence: Omit<Evidence, 'at'>,
  now: number,
  patch: Partial<TaskRecord> = {}
): TaskRecord {
  if (!canTransition(task.status, to)) throw new IllegalTransition(task.status, to)
  const entry: Evidence = { at: now, source: evidence.source, detail: evidence.detail }
  const evidenceList = [...task.evidence, entry].slice(-MAX_EVIDENCE)
  return { ...task, ...patch, status: to, queued: false, updatedAt: now, evidence: evidenceList }
}
