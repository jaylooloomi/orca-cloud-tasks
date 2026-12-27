// State machine. Every status change goes through transition(), so an illegal move throws
// instead of silently marking a task done. See docs/PLAN.md section 4.
import { scrub } from './private'
import { clip, MAX_DETAIL_CHARS, MAX_EVIDENCE, type ReasonCode, type TaskRecord, type TaskStatus } from './types'

const NEXT: Record<TaskStatus, readonly TaskStatus[]> = {
  pending: ['starting'],
  starting: ['running', 'needs_input', 'done', 'failed', 'unknown'],
  running: ['needs_input', 'done', 'failed', 'unknown'],
  needs_input: ['running', 'done', 'failed', 'unknown'],
  // Never back to starting: an unclear task is looked at again, not sent again.
  unknown: ['running', 'needs_input', 'done', 'failed'],
  // starting: a follow-up. running / needs_input: the person went on in the terminal or the browser.
  done: ['starting', 'running', 'needs_input', 'failed'],
  // Only on new evidence from the vendor, such as a stopped session continued in the browser.
  failed: ['running', 'needs_input', 'done']
}

/** Something is going on, or waits for the person. */
export function isLive(status: TaskStatus): boolean {
  return status === 'starting' || status === 'running' || status === 'needs_input'
}

/** It was sent, or may have been, and nothing says that it has ended. */
export function mayRun(status: TaskStatus): boolean {
  return isLive(status) || status === 'unknown'
}

/** What a session says that has gone on after the end of a turn. Not that it could not be read. */
const WENT_ON: ReadonlySet<ReasonCode> = new Set<ReasonCode>(['claude_working', 'claude_question', 'claude_turn_error', 'claude_unclear_end', 'claude_no_answer'])

export function canTransition(from: TaskStatus, to: TaskStatus, code?: ReasonCode): boolean {
  const ended = from === 'done' || from === 'failed'
  // A new turn of a stopped task is sent only on the person's request for it (service.followUp), never as a retry.
  const continued = from === 'unknown' && to === 'starting' && code === 'follow_up'
  return NEXT[from].includes(to) || continued || (ended && to === 'unknown' && code !== undefined && WENT_ON.has(code))
}

export class IllegalTransition extends Error {
  constructor(from: TaskStatus, to: TaskStatus) {
    super(`cannot move a task from ${from} to ${to}`)
  }
}

export interface Reason {
  code: ReasonCode
  because?: ReasonCode
  detail?: string
}

/** A reason as it is kept and shown: a detail is often what a CLI printed. */
export function presentable({ code, because, detail }: Reason): Reason {
  return { code, ...(because ? { because } : {}), ...(detail ? { detail: clip(scrub(detail), MAX_DETAIL_CHARS) } : {}) }
}

/** Adds a reason to the history without changing the status. Returns a new record. */
export function withReason(task: TaskRecord, status: TaskStatus, reason: Reason, now: number): TaskRecord {
  const entry = { at: now, status, ...presentable(reason) }
  return { ...task, evidence: [...task.evidence, entry].slice(-MAX_EVIDENCE) }
}

/** Returns a new record; the input is not changed. */
export function transition(
  task: TaskRecord,
  to: TaskStatus,
  reason: Reason,
  now: number,
  patch: Partial<TaskRecord> = {}
): TaskRecord {
  if (!canTransition(task.status, to, reason.code)) throw new IllegalTransition(task.status, to)
  return { ...withReason(task, to, reason, now), ...patch, status: to, queued: false, updatedAt: now }
}
